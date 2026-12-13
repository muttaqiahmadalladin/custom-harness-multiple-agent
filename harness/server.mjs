#!/usr/bin/env node
// Web UI for the tree harness (V3).  node server.mjs [--port 4317] [--lan | --host ADDR]
// No dependencies: node:http + one static page in ui/.

import "./lib/env.mjs"
import http from "node:http"
import fs from "node:fs"
import os from "node:os"
import crypto from "node:crypto"
import path from "node:path"
import { spawn } from "node:child_process"
import { HARNESS_ROOT, loadBaseConfig, resolveConfig } from "./lib/config.mjs"
import { systemPrompt } from "./lib/prompts.mjs"
import { readEventFile } from "./lib/events.mjs"
import { discover, discoverAll } from "./lib/endpoints.mjs"
import { describeRuntimes, readiness as runtimeReadiness } from "./lib/runtimes/index.mjs"
import { RUNS, createRun, executeRun, listRuns, readRun } from "./lib/run.mjs"

const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined)
const PORT = Number(arg("--port")) || Number(process.env.PORT) || 4317
// --lan (or --host 0.0.0.0) lets other devices on your network open the UI.
// Anyone who can open it can start runs that spend your credits, so off
// localhost every request needs the access token (HARNESS_TOKEN, or a random one
// printed at start). Opening the printed link once sets a cookie.
const HOST = arg("--host") ?? (process.argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1")
const LOCAL_ONLY = ["127.0.0.1", "localhost", "::1"].includes(HOST)
const TOKEN = LOCAL_ONLY ? null : process.env.HARNESS_TOKEN || newToken()
function newToken() {
  // keep it in .env (gitignored) so the link stays the same across restarts
  const t = crypto.randomBytes(12).toString("base64url")
  fs.appendFileSync(path.join(HARNESS_ROOT, ".env"), `${fs.existsSync(path.join(HARNESS_ROOT, ".env")) ? "\n" : ""}HARNESS_TOKEN=${t}\n`, { mode: 0o600 })
  return t
}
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

// ---------- readiness: runtimes, Jev, endpoints ----------

let readiness = { jev: !!process.env.TYPESAFE_API_KEY, runtimes: {}, claude: null, claudeDetail: null }
// OpenCode Zen has no balance API: remember the last "balance is empty" error from a run
function zenState() {
  for (const id of listRuns().slice(0, 15)) { // newest first
    const r = readRun(id)
    const hit = r?.nodes?.find((n) => /balance is empty/i.test(n.error ?? ""))
    if (hit) return { ok: false, detail: "OpenCode Zen balance is empty (seen in run " + id + "). Add credit or pick Codex / Claude Code / local profiles.", at: hit.endedAt }
    if (r?.nodes?.some((n) => n.runtime === "opencode" && !n.endpoint && String(n.model).startsWith("opencode/") && n.verdict && n.verdict !== "error")) return { ok: true }
  }
  return { ok: null }
}

async function checkReady() {
  readiness.zen = zenState()
  readiness.runtimes = await runtimeReadiness()
  const cc = readiness.runtimes["claude-code"]
  readiness.claude = !!cc?.ok
  readiness.claudeDetail = cc?.detail ?? null
}
checkReady()
setInterval(checkReady, 30000)

let endpointCache = { at: 0, list: null }
async function endpointStatus(force = false) {
  if (!force && endpointCache.list && Date.now() - endpointCache.at < 8000) return endpointCache.list
  const list = await discoverAll(loadBaseConfig().endpoints ?? {})
  // hosted catalogs are huge: keep the count, drop the list
  for (const e of list) if (!e.local && e.models.length > 50) (e.modelCount = e.models.length), (e.models = [])
  endpointCache = { at: Date.now(), list }
  return list
}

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
  if (TOKEN) {
    const cookie = /(?:^|;\s*)th_token=([^;]+)/.exec(req.headers.cookie ?? "")?.[1]
    const given = url.searchParams.get("token")
    const remote = req.socket.remoteAddress ?? ""
    const isLoopback = /^(::1|127\.|::ffff:127\.)/.test(remote)
    if (given && safeEq(given, TOKEN)) {
      res.writeHead(302, { "set-cookie": `th_token=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`, location: "/" })
      return res.end()
    }
    if (!isLoopback && !(cookie && safeEq(cookie, TOKEN))) {
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" })
      return res.end("Tree harness: open the link with ?token=… that the server printed when it started.")
    }
  }
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return send(res, 200, fs.readFileSync(path.join(UI, "index.html")), "text/html; charset=utf-8")
    }
    if (parts[0] !== "api") return send(res, 404, { error: "not found" })

    if (req.method === "GET" && parts[1] === "meta") {
      readiness.jev = !!process.env.TYPESAFE_API_KEY
      return send(res, 200, { defaults: loadBaseConfig(), models, readiness, runtimes: describeRuntimes(), system: { totalMem: os.totalmem(), platform: process.platform, arch: process.arch } })
    }

    // GET /api/endpoints[?refresh]: what each configured model server is serving
    if (req.method === "GET" && parts[1] === "endpoints") return send(res, 200, await endpointStatus(url.searchParams.has("refresh")))

    // POST /api/endpoints/probe { name, kind, baseURL, apiKey?, apiKeyEnv? }: test an endpoint before using it
    if (req.method === "POST" && parts[1] === "endpoints" && parts[2] === "probe") {
      const b = await body(req)
      if (!["ollama", "openai", "anthropic"].includes(b.kind) || !/^https?:\/\//.test(b.baseURL ?? "")) return send(res, 400, { error: "need kind (ollama|openai|anthropic) and an http(s) baseURL" })
      return send(res, 200, await discover(b.name ?? "custom", b))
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

    // POST /api/system-preview  same body as /api/runs → the system prompts its agents would get
    if (req.method === "POST" && url.pathname === "/api/system-preview") {
      const b = await body(req)
      try {
        const cfg = resolveConfig({ preset: b.preset, orchestrator: b.orchestrator, leaf: b.leaf, checker: b.checker, byDepth: b.byDepth, limits: b.limits, policy: b.policy, shape: b.shape || undefined, merge: b.merge || undefined, system: b.system, specialists: b.specialists, specialistDefs: b.specialistDefs, checkOrchestrators: b.checkOrchestrators, profiles: b.profiles, endpoints: b.endpoints, menu: b.menu, padding: b.padding })
        const D = cfg.limits.maxDepth
        const out = { root: systemPrompt(cfg, D === 0 ? "leaf" : "orchestrator", { id: "0", depth: 0, lineage: [], usedNodes: 1 }) }
        if (D > 1) {
          // an orchestrator just above the leaves (the level that can hand work to specialists)
          const id = ["0", ...Array(D - 1).fill("1")].join(".")
          const lineage = Array.from({ length: D - 1 }, (_, i) => ({ id: ["0", ...Array(i).fill("1")].join("."), role: "orchestrator", profile: cfg.byDepth?.[i]?.orchestrator ?? cfg.orchestrator, goal: i ? "(its parent's subtask)" : "(the user's request)" }))
          out.mid = systemPrompt(cfg, "orchestrator", { id, depth: D - 1, lineage, subtask: cfg.shape ? { index: 1, of: cfg.shape[D - 2] } : null })
        }
        if (D > 0) {
          const parent = [{ id: "0", role: "orchestrator", profile: cfg.orchestrator, goal: "(the user's request)" }]
          const sub = cfg.shape ? { index: 1, of: cfg.shape[0] } : null
          out.leaf = systemPrompt(cfg, "leaf", { id: D === 1 ? "0.1" : "0.1…", depth: D, lineage: parent, subtask: D === 1 ? sub : null })
        }
        return send(res, 200, out)
      } catch (e) {
        return send(res, 400, { error: e.message })
      }
    }

    // POST /api/runs  { task, preset, orchestrator?, leaf?, checker?, byDepth?, limits?, policy?, shape?, checkOrchestrators?, profiles?, endpoints?, name? }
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
        shape: b.shape || undefined,
        merge: b.merge || undefined,
        system: b.system, // special requirements; "" = none
        specialists: b.specialists,
        specialistDefs: b.specialistDefs,
        checkOrchestrators: b.checkOrchestrators,
        profiles: b.profiles,
        endpoints: b.endpoints,
        menu: b.menu,
        padding: b.padding,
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
      return send(res, 200, readEventFile(path.join(RUNS, parts[2], "nodes", parts[4], "events.jsonl")))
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

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

server.listen(PORT, HOST, () => {
  console.log(`tree harness UI: http://localhost:${PORT}`)
  if (!LOCAL_ONLY) {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address)
    const host = os.hostname().replace(/\.local$/, "") + ".local"
    console.log(`other devices on your network (token required):`)
    for (const h of [host, ...ips]) console.log(`  http://${h}:${PORT}/?token=${TOKEN}`)
  }
})
