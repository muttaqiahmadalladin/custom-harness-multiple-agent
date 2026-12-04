#!/usr/bin/env node
// Web UI for the tree harness.  node server.mjs [--port 4317]
// No dependencies: node:http + one static page in ui/.

import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { HARNESS_ROOT, loadBaseConfig, resolveConfig } from "./lib/tree.mjs"
import { RUNS, createRun, executeRun, listRuns, readRun } from "./lib/run.mjs"

const PORT = Number(process.argv[process.argv.indexOf("--port") + 1]) || Number(process.env.PORT) || 4317
const UI = path.join(HARNESS_ROOT, "ui")

const active = new Map() // runId -> AbortController

// ---------- models (for the level pickers) ----------

let models = []
function loadModels() {
  const p = spawn("opencode", ["models", "--verbose"], { cwd: HARNESS_ROOT, stdio: ["ignore", "pipe", "ignore"] })
  let out = ""
  p.stdout.on("data", (c) => (out += c))
  p.on("close", () => {
    const parts = out.replace(/\x1b\[[0-9;]*m/g, "").split(/^(\S+\/\S+)\n/m)
    const list = []
    for (let i = 1; i < parts.length; i += 2) {
      try {
        const d = JSON.parse(parts[i + 1])
        list.push({
          id: parts[i],
          name: d.name,
          variants: Object.keys(d.variants ?? {}),
          free: (d.cost?.input ?? 0) === 0 && (d.cost?.output ?? 0) === 0,
          reasoning: !!d.capabilities?.reasoning,
          toolcall: d.capabilities?.toolcall !== false,
        })
      } catch {}
    }
    models = list.filter((m) => m.toolcall)
    console.log(`loaded ${models.length} models`)
  })
}
loadModels()

// ---------- events ----------

function readEvents(runId, nodeId) {
  const file = path.join(RUNS, runId, "nodes", nodeId, "events.jsonl")
  if (!fs.existsSync(file)) return []
  const out = []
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
    if (ev.type === "text" && p.text) out.push({ t, kind: "text", text: p.text })
    else if (ev.type === "reasoning" && p.text) out.push({ t, kind: "reasoning", text: p.text })
    else if (ev.type === "tool_use")
      out.push({
        t,
        kind: "tool",
        tool: p.tool,
        status: p.state?.status,
        input: p.state?.input,
        output: clip(p.state?.output ?? p.state?.error, 6000),
      })
    else if (ev.type === "step_finish") out.push({ t, kind: "step", tokens: p.tokens, cost: p.cost, reason: p.reason })
    else if (ev.type === "error") out.push({ t, kind: "error", text: JSON.stringify(ev.error ?? ev) })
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

    // GET /api/meta
    if (req.method === "GET" && parts[1] === "meta") {
      const base = loadBaseConfig()
      return send(res, 200, { defaults: base, models })
    }

    // GET /api/runs
    if (req.method === "GET" && parts[1] === "runs" && !parts[2]) {
      const runs = listRuns().map((id) => {
        const r = readRun(id)
        const status = active.has(id) ? "running" : r.summary?.status ?? "incomplete"
        return { id, task: r.task?.slice(0, 200), status, preset: r.config.custom ? "custom" : r.config.preset, maxDepth: r.config.maxDepth, policy: r.config.policy, summary: r.summary, nodes: r.nodes.length }
      })
      return send(res, 200, runs)
    }

    // POST /api/runs  {task, preset?, levels?, maxDepth, maxChildren, maxNodes, policy, nodeTimeoutSec, name?}
    if (req.method === "POST" && parts[1] === "runs" && !parts[2]) {
      const b = await body(req)
      if (!b.task?.trim()) return send(res, 400, { error: "task is empty" })
      const cfg = resolveConfig({
        preset: b.levels ? undefined : b.preset,
        levels: b.levels,
        maxDepth: b.maxDepth,
        maxChildren: b.maxChildren,
        maxNodes: b.maxNodes,
        policy: b.policy,
        nodeTimeoutSec: b.nodeTimeoutSec,
        runTimeoutSec: b.runTimeoutSec,
      })
      if (b.levels) cfg.preset = b.preset ?? "custom"
      const runDir = createRun(b.task, cfg, { custom: !!b.levels, name: b.name })
      const id = path.basename(runDir)
      const ac = new AbortController()
      active.set(id, ac)
      executeRun(runDir, { abort: ac.signal })
        .catch((e) => console.error(`run ${id} failed:`, e))
        .finally(() => active.delete(id))
      return send(res, 200, { id })
    }

    // GET /api/runs/:id
    if (req.method === "GET" && parts[1] === "runs" && parts[2] && !parts[3]) {
      const r = readRun(parts[2])
      if (!r) return send(res, 404, { error: "no such run" })
      const { dir, ...rest } = r
      return send(res, 200, { ...rest, active: active.has(r.id) })
    }

    // POST /api/runs/:id/stop
    if (req.method === "POST" && parts[1] === "runs" && parts[3] === "stop") {
      const ac = active.get(parts[2])
      if (!ac) return send(res, 409, { error: "run is not active" })
      ac.abort()
      return send(res, 200, { ok: true })
    }

    // GET /api/runs/:id/nodes/:node/events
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
  setTimeout(() => process.exit(0), 500)
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

server.listen(PORT, "127.0.0.1", () => console.log(`tree harness UI: http://localhost:${PORT}`))
