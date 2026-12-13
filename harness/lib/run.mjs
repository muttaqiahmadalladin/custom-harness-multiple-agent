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
  const tag = [stamp(), cfg.preset, `d${cfg.limits.maxDepth}`, cfg.policy, name && slug(name)].filter(Boolean).join("-")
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
  const runTimeoutSec = cfg.limits?.runTimeoutSec
  // whole-run wall-clock limit: stops the tree like the Stop button does
  const ac = new AbortController()
  abort?.addEventListener?.("abort", () => ac.abort())
  const limit = runTimeoutSec ? setTimeout(() => { timedOut = true; ac.abort() }, runTimeoutSec * 1000) : null
  let timedOut = false
  const role = cfg.limits.maxDepth > 0 ? "orchestrator" : "leaf"
  const root = await runNode({ runDir, id: "0", depth: 0, role, brief: task, briefFields: { goal: task }, abort: ac.signal, rootGroup: true })
  clearTimeout(limit)
  if (timedOut) {
    root.error = `run hit its ${runTimeoutSec}s time limit`
    fs.writeFileSync(path.join(runDir, "nodes", "0", "node.json"), JSON.stringify(root, null, 2))
  }
  // agents still marked running were killed with the tree (stop) or orphaned
  for (const n of readNodes(runDir)) {
    if (n.status !== "running" && n.status !== "checking") continue
    n.status = root.status === "stopped" ? "stopped" : "error"
    n.verdict = "error"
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
  const cost = { orchestrator: 0, leaf: 0, checker: 0, total: 0 }
  const verdicts = { success: 0, not_success: 0, error: 0 }
  const byRole = { orchestrator: { ...verdicts }, leaf: { ...verdicts } }
  for (const n of nodes) {
    for (const k of Object.keys(tok)) tok[k] += n.tokens[k]
    const side = n.role === "leaf" ? "leaf" : "orchestrator" // merge agents count with orchestrators
    cost[side] += n.cost
    cost.checker += n.check?.cost ?? 0
    if (n.verdict) {
      verdicts[n.verdict]++
      byRole[side][n.verdict]++
    }
    const d = (byDepth[n.depth] ??= { nodes: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: 0, ms: 0 })
    d.nodes++
    d.inputTokens += n.tokens.input
    d.outputTokens += n.tokens.output
    d.reasoningTokens += n.tokens.reasoning
    d.cost += n.cost
    d.ms += n.durationMs ?? 0
  }
  cost.total = cost.orchestrator + cost.leaf + cost.checker
  const root = nodes.find((n) => n.id === "0")
  return {
    verdict: root?.verdict ?? "error",
    status: root?.status,
    nodes: nodes.length,
    leaves: nodes.filter((n) => n.role === "leaf").length,
    retries: nodes.filter((n) => n.attempt > 1).length,
    pushBacks: nodes.filter((n) => n.selfStatus === "blocked" || n.selfStatus === "too_big").length,
    deepest: Math.max(0, ...nodes.map((n) => n.depth)),
    verdicts,
    byRole,
    wallSec: Math.round(wallMs / 100) / 10,
    tokens: tok,
    cost,
    byDepth,
  }
}

// ---------- text rendering (CLI + tree.txt) ----------

export const short = (n) => n.profile ?? `${n.model.split("/").pop()}${(n.reasoning ?? n.variant) ? `:${n.reasoning ?? n.variant}` : ""}`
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
    const mark = { success: "✓", not_success: "◐", error: "✗" }[n.verdict] ?? "…"
    lines.push(
      `${pad}${mark} ${n.id} ${n.role === "orchestrator" ? "◆" : n.role === "merger" ? "⊕" : "●"} ${n.verdict ?? n.status}  [${short(n)}]  ${secs(n.durationMs)}  ${fmtTok(n.tokens)}  $${(n.cost ?? 0).toFixed(4)}${n.attempt > 1 ? `  retry of ${n.retryOf}` : ""}`,
      `${pad}    brief: ${oneLine(n.briefFields?.goal ?? n.brief, 100)}`,
    )
    if (n.selfStatus && n.selfStatus !== "success") lines.push(`${pad}    self: ${n.selfStatus}${n.reason ? ` (${oneLine(n.reason, 90)})` : ""}`)
    if (n.check) lines.push(`${pad}    check: ${n.check.by} ${n.check.verdict}${n.check.confidence != null ? ` ${n.check.confidence.toFixed(2)}` : ""}${n.check.error ? ` (${oneLine(n.check.error, 70)})` : ""}`)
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
