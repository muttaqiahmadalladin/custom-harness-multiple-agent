#!/usr/bin/env node
// Web UI for the tree harness (V2).  node server.mjs [--port 4317]
// No dependencies: node:http + one static page in ui/.

import "./lib/env.mjs"
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { spawn, execFile } from "node:child_process"
import { HARNESS_ROOT, loadBaseConfig, resolveConfig } from "./lib/tree.mjs"
import { RUNS, createRun, executeRun, listRuns, readRun } from "./lib/run.mjs"

const PORT = Number(process.argv[process.argv.indexOf("--port") + 1]) || Number(process.env.PORT) || 4317
const UI = path.join(HARNESS_ROOT, "ui")
const active = new Map() // runId -> AbortController

// ---------- OpenCode models (for custom profiles) ----------

let models = []
function loadModels() {
  const p = spawn("opencode", ["models", "--verbose"], { cwd: HARNESS_ROOT, stdio: ["ignore", "pipe", "ignore"] })
  let out = ""
  p.stdout.on("data", (c) => (out += c))
  p.on("error", () => {})
  p.on("close", () => {
    const parts = out.replace(/\x1b\[[0-9;]*m/g, "").split(/^(\S+\/\S+)\n/m)
    const list = []
    for (let i = 1; i < parts.length; i += 2) {
      try {
        const d = JSON.parse(parts[i + 1])
        if (d.capabilities?.toolcall === false) continue
        list.push({ id: parts[i], name: d.name, variants: Object.keys(d.variants ?? {}), free: (d.cost?.input ?? 0) === 0 && (d.cost?.output ?? 0) === 0, cost: d.cost })
      } catch {}
    }
    models = list
    console.log(`loaded ${models.length} OpenCode models`)
  })
}
loadModels()

// ---------- readiness (what can actually run right now) ----------

let readiness = { jev: !!process.env.TYPESAFE_API_KEY, claude: null, claudeDetail: null }
function checkClaude() {
  const env = { ...process.env }
  delete env.ANTHROPIC_BASE_URL
  execFile("claude", ["auth", "status"], { env, timeout: 15000 }, (err, stdout) => {
    if (err && !stdout) return (readiness.claude = false), (readiness.claudeDetail = "Claude Code not installed")
    try {
      const j = JSON.parse(stdout)
      readiness.claude = !!j.loggedIn
      readiness.claudeDetail = j.loggedIn ? j.authMethod : "not signed in: run `claude auth login`"
    } catch {
      readiness.claude = false
      readiness.claudeDetail = stdout.slice(0, 120)
    }
  })
}
checkClaude()
setInterval(checkClaude, 30000)

// ---------- events (OpenCode JSON events, Claude Code stream-json, mock) ----------

function readEvents(runId, nodeId) {
  const file = path.join(RUNS, runId, "nodes", nodeId, "events.jsonl")
  if (!fs.existsSync(file)) return []
  const out = []
  const ccTools = new Map() // tool_use_id -> event (Claude Code)
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    const p = ev.part ?? {}
    const t = ev.timestamp
    // OpenCode / mock
    if (ev.type === "text" && p.text) out.push({ t, kind: "text", text: p.text })
    else if (ev.type === "reasoning" && p.text) out.push({ t, kind: "reasoning", text: p.text })
    else if (ev.type === "tool_use") out.push({ t, kind: "tool", tool: p.tool, status: p.state?.status, input: p.state?.input, output: clip(p.state?.output ?? p.state?.error, 6000) })
    else if (ev.type === "step_finish") out.push({ t, kind: "step", tokens: p.tokens, cost: p.cost, reason: p.reason })
    else if (ev.type === "error") out.push({ t, kind: "error", text: typeof ev.error === "string" ? ev.error : JSON.stringify(ev.error ?? ev) })
    // Claude Code stream-json
    else if (ev.type === "assistant") {
      for (const c of ev.message?.content ?? []) {
        if (c.type === "text" && c.text) out.push({ kind: "text", text: c.text })
        else if (c.type === "thinking" && c.thinking) out.push({ kind: "reasoning", text: c.thinking })
        else if (c.type === "tool_use") {
          const e = { kind: "tool", tool: c.name.replace(/^mcp__harness__/, ""), status: "running", input: c.input, output: null }
          ccTools.set(c.id, e)
          out.push(e)
        }
      }
    } else if (ev.type === "user") {
      for (const c of ev.message?.content ?? []) {
        if (c.type !== "tool_result") continue
        const e = ccTools.get(c.tool_use_id)
        if (!e) continue
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join("") : String(c.content ?? "")
        e.output = clip(text, 6000)
        e.status = c.is_error ? "error" : "completed"
      }
    } else if (ev.type === "result") {
      const u = ev.usage ?? {}
      out.push({ kind: "step", reason: ev.subtype, tokens: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 }, cost: ev.total_cost_usd })
      if (ev.is_error) out.push({ kind: "error", text: String(ev.result ?? ev.subtype) })
    }
  }
  return out
}
const clip = (s, n) => (typeof s === "string" && s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more chars)` : s)

// ---------- http ----------

function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" })
  res.end(type === "application/json" ? JSON.stringify(body) : body)
}

async function body(req) {
  let s = ""
  for await (const c of req) s += c
  return s ? JSON.parse(s) : {}
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x")
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return send(res, 200, fs.readFileSync(path.join(UI, "index.html")), "text/html; charset=utf-8")
    }
    if (parts[0] !== "api") return send(res, 404, { error: "not found" })

    if (req.method === "GET" && parts[1] === "meta") {
      readiness.jev = !!process.env.TYPESAFE_API_KEY
      return send(res, 200, { defaults: loadBaseConfig(), models, readiness })
    }

    if (req.method === "GET" && parts[1] === "runs" && !parts[2]) {
      const runs = listRuns().map((id) => {
        const r = readRun(id)
        const v1 = { done: "success", error: "error", empty: "error", stopped: "stopped" }
        const status = active.has(id) ? "running" : r.summary?.verdict ?? v1[r.summary?.status] ?? "incomplete"
        const c = r.config
        return { id, task: r.task?.slice(0, 200), status, version: c.version ?? 1, preset: c.preset, orchestrator: c.orchestrator, leaf: c.leaf, maxDepth: c.limits?.maxDepth ?? c.maxDepth, summary: r.summary, nodes: r.nodes.length }
      })
      return send(res, 200, runs)
    }

    // POST /api/runs  { task, preset, orchestrator?, leaf?, checker?, byDepth?, limits?, policy?, checkOrchestrators?, profiles?, name? }
    if (req.method === "POST" && parts[1] === "runs" && !parts[2]) {
      const b = await body(req)
      if (!b.task?.trim()) return send(res, 400, { error: "task is empty" })
      const cfg = resolveConfig({
        preset: b.preset,
        orchestrator: b.orchestrator,
        leaf: b.leaf,
        checker: b.checker,
        byDepth: b.byDepth,
        limits: b.limits,
        policy: b.policy,
        checkOrchestrators: b.checkOrchestrators,
        profiles: b.profiles,
      })
      const runDir = createRun(b.task, cfg, { name: b.name })
      const id = path.basename(runDir)
      const ac = new AbortController()
      active.set(id, ac)
      executeRun(runDir, { abort: ac.signal })
        .catch((e) => console.error(`run ${id} failed:`, e))
        .finally(() => active.delete(id))
      return send(res, 200, { id })
    }

    if (req.method === "GET" && parts[1] === "runs" && parts[2] && !parts[3]) {
      const r = readRun(parts[2])
      if (!r) return send(res, 404, { error: "no such run" })
      const { dir, ...rest } = r
      return send(res, 200, { ...rest, active: active.has(r.id) })
    }

    if (req.method === "POST" && parts[1] === "runs" && parts[3] === "stop") {
      const ac = active.get(parts[2])
      if (!ac) return send(res, 409, { error: "run is not active" })
      ac.abort()
      return send(res, 200, { ok: true })
    }

    if (req.method === "GET" && parts[1] === "runs" && parts[3] === "nodes" && parts[5] === "events") {
      if (parts[2].includes("..") || parts[4].includes("..")) return send(res, 400, { error: "bad id" })
      return send(res, 200, readEvents(parts[2], parts[4]))
    }

    send(res, 404, { error: "not found" })
  } catch (e) {
    send(res, 500, { error: String(e.message ?? e) })
  }
})

function shutdown() {
  for (const ac of active.values()) ac.abort()
  setTimeout(() => process.exit(0), 800)
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

server.listen(PORT, "127.0.0.1", () => console.log(`tree harness UI: http://localhost:${PORT}`))
