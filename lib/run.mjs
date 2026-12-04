// Run lifecycle shared by the CLI and the web server:
// create a run folder, execute the root node, write summary files, list runs.

import fs from "node:fs"
import path from "node:path"
import { HARNESS_ROOT, runNode, readNodes } from "./tree.mjs"

export const RUNS = path.join(HARNESS_ROOT, "runs")

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
export { stamp }

/** Make runs/<id>/ with config.json and task.md. Returns the run folder. */
export function createRun(task, cfg, { custom = false, name } = {}) {
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30)
  const tag = [stamp(), custom ? "custom" : cfg.preset, `d${cfg.maxDepth}`, cfg.policy, name && slug(name)].filter(Boolean).join("-")
  let runDir = path.join(RUNS, tag)
  for (let i = 2; fs.existsSync(runDir); i++) runDir = path.join(RUNS, `${tag}-${i}`)
  fs.mkdirSync(runDir, { recursive: true })
  fs.writeFileSync(path.join(runDir, "config.json"), JSON.stringify({ ...cfg, custom }, null, 2))
  fs.writeFileSync(path.join(runDir, "task.md"), task)
  return runDir
}

/** Run the root node to completion and write output.md, tree.txt, summary.json. */
export async function executeRun(runDir, { abort } = {}) {
  const task = fs.readFileSync(path.join(runDir, "task.md"), "utf8")
  const t0 = Date.now()
  const cfg = JSON.parse(fs.readFileSync(path.join(runDir, "config.json"), "utf8"))
  // whole-run wall-clock limit: stops the tree like the Stop button does
  const ac = new AbortController()
  abort?.addEventListener?.("abort", () => ac.abort())
  const limit = cfg.runTimeoutSec ? setTimeout(() => { timedOut = true; ac.abort() }, cfg.runTimeoutSec * 1000) : null
  let timedOut = false
  const root = await runNode({ runDir, id: "0", depth: 0, task, abort: ac.signal, rootGroup: true })
  clearTimeout(limit)
  if (timedOut) {
    root.error = `run hit its ${cfg.runTimeoutSec}s time limit`
    fs.writeFileSync(path.join(runDir, "nodes", "0", "node.json"), JSON.stringify(root, null, 2))
  }
  // agents still marked running were killed with the tree (stop) or orphaned
  for (const n of readNodes(runDir)) {
    if (n.status !== "running") continue
    n.status = root.status === "stopped" ? "stopped" : "error"
    n.error ??= root.status === "stopped" ? "stopped by user" : "parent finished first"
    n.endedAt = new Date().toISOString()
    n.durationMs = Date.now() - Date.parse(n.startedAt)
    fs.writeFileSync(path.join(runDir, "nodes", n.id, "node.json"), JSON.stringify(n, null, 2))
  }
  const summary = summarize(runDir, Date.now() - t0)
  fs.writeFileSync(path.join(runDir, "summary.json"), JSON.stringify(summary, null, 2))
  fs.writeFileSync(path.join(runDir, "tree.txt"), renderTree(readNodes(runDir)))
  fs.writeFileSync(path.join(runDir, "output.md"), root.output ?? "")
  return { root, summary }
}

export function summarize(runDir, wallMs) {
  const nodes = readNodes(runDir)
  const tok = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
  const byDepth = {}
  let cost = 0
  for (const n of nodes) {
    for (const k of Object.keys(tok)) tok[k] += n.tokens[k]
    cost += n.cost
    const d = (byDepth[n.depth] ??= { nodes: 0, outputTokens: 0, reasoningTokens: 0, ms: 0 })
    d.nodes++
    d.outputTokens += n.tokens.output
    d.reasoningTokens += n.tokens.reasoning
    d.ms += n.durationMs ?? 0
  }
  const root = nodes.find((n) => n.id === "0")
  return {
    status: root?.status,
    nodes: nodes.length,
    deepest: Math.max(0, ...nodes.map((n) => n.depth)),
    failed: nodes.filter((n) => n.status !== "done").length,
    wallSec: Math.round(wallMs / 100) / 10,
    tokens: tok,
    cost,
    byDepth,
  }
}

// ---------- text rendering (CLI + tree.txt) ----------

export const short = (n) => `${n.model.split("/").pop()}${n.variant ? `:${n.variant}` : ""}`
export const secs = (ms) => (ms == null ? "" : `${(ms / 1000).toFixed(1)}s`)
export const fmtTok = (t) => (t ? `in ${t.input} out ${t.output}${t.reasoning ? ` think ${t.reasoning}` : ""}` : "")
export const oneLine = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  return t.length > n ? t.slice(0, n - 1) + "…" : t
}

export function renderTree(nodes) {
  const lines = []
  for (const n of nodes) {
    const pad = "  ".repeat(n.depth)
    const mark = n.status === "done" ? "✓" : n.status === "running" ? "…" : "✗"
    lines.push(
      `${pad}${mark} ${n.id}  [${short(n)}]  ${secs(n.durationMs)}  ${fmtTok(n.tokens)}${n.toolCalls?.spawn ? `  spawned ${n.toolCalls.spawn}` : ""}`,
      `${pad}    task: ${oneLine(n.task, 100)}`,
    )
    if (n.error) lines.push(`${pad}    error: ${oneLine(n.error, 100)}`)
  }
  return lines.join("\n") + "\n"
}

// ---------- reading runs ----------

export function listRuns() {
  if (!fs.existsSync(RUNS)) return []
  return fs
    .readdirSync(RUNS)
    .filter((d) => fs.existsSync(path.join(RUNS, d, "config.json")))
    .sort()
    .reverse()
}

export function readRun(id) {
  const dir = path.join(RUNS, id)
  if (!id || id.includes("..") || !fs.existsSync(path.join(dir, "config.json"))) return null
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : null)
  const summary = read("summary.json")
  return {
    id,
    dir,
    config: JSON.parse(read("config.json")),
    task: read("task.md"),
    output: read("output.md"),
    summary: summary ? JSON.parse(summary) : null,
    nodes: readNodes(dir),
  }
}
