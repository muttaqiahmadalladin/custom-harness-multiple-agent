#!/usr/bin/env node
// Tree harness CLI (V3).
//
//   node harness.mjs run "task" [options]
//   node harness.mjs run --task-file tasks/x.md [options]
//   node harness.mjs sweep --task-file tasks/x.md --presets glm-opus,glm-gpt [--repeat 2]
//   node harness.mjs show [runDir|latest]
//   node harness.mjs presets | profiles | runtimes
//   node harness.mjs endpoints               probe local/remote model servers and list their models
//
// Options (override harness.config.json and the preset):
//   --preset NAME            orchestrator + leaf + checker bundle
//   --orchestrator PROFILE   profile for orchestrators (see `profiles`), or an inline spec:
//   --leaf PROFILE             runtime[@endpoint]:model[#reasoning][+notools]
//                              e.g. native@ollama:qwen3:1.7b#none   claude-code@ollama:glm-4.7-flash
//   --orchestrator-at D=PROFILE   orchestrators at depth D use PROFILE (repeatable)
//   --leaf-at D=PROFILE           leaves at depth D use PROFILE (repeatable)
//   --leaf-menu A,B,C             profiles orchestrators may choose for each leaf (delegate "profile")
//   --orchestrator-menu A,B       profiles they may choose for each sub-orchestrator
//   --lineage none|goals|briefs   what agents are told about the work above them (default goals)
//   --no-architecture             don't tell agents where they sit in the tree
//   --no-subtree                  don't show orchestrators their grandchildren
//   --checker NAME           jev | jev-or-local | local-llm | glm-flash | none | …
//   --shape 3,2              fixed shape (deterministic mode): the root makes exactly 3
//                            subtasks, each of those exactly 2, and so on; the last level
//                            is leaves. Sets the depth; --max-depth / --policy are ignored.
//                            0 = the root does it alone
//   --requirements TEXT      special requirements, added to every agent's system prompt
//                            (alias --system; not sent to the checker)
//   --requirements-file PATH same, read from a file (alias --system-file)
//   --specialists A,B|all|none  specialized agents orchestrators may use (default all;
//                            see `node harness.mjs specialists`)
//   --merge agent|self       reverse pass: orchestrators may hand the combining to a fresh
//                            agent of their own type (agent, default) or always merge themselves
//   --max-depth N            0 = one agent does everything (baseline)
//   --max-delegations N      delegate calls per orchestrator, retries included
//   --max-nodes N            agents in the whole run
//   --max-attempts N         attempts per subtask (1 = no push-back retries)
//   --policy auto|always     always = orchestrators must use sub-orchestrators until max depth
//   --timeout SEC            per agent, own working time
//   --run-timeout SEC        whole run
//   --no-check-orchestrators only check leaves
//   --name TEXT              tag for the run folder

import "./lib/env.mjs"
import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { HARNESS_ROOT, resolveConfig, readNodes, loadBaseConfig, specOf } from "./lib/tree.mjs"
import { discoverAll } from "./lib/endpoints.mjs"
import { describeRuntimes, readiness } from "./lib/runtimes/index.mjs"
import { RUNS, createRun, executeRun, renderTree, short, secs, fmtTok, oneLine, stamp } from "./lib/run.mjs"

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    preset: { type: "string" },
    presets: { type: "string" },
    orchestrator: { type: "string" },
    leaf: { type: "string" },
    "orchestrator-at": { type: "string", multiple: true },
    "leaf-at": { type: "string", multiple: true },
    "leaf-menu": { type: "string" },
    "orchestrator-menu": { type: "string" },
    lineage: { type: "string" },
    "no-architecture": { type: "boolean" },
    "no-subtree": { type: "boolean" },
    checker: { type: "string" },
    shape: { type: "string" },
    system: { type: "string" },
    "system-file": { type: "string" },
    requirements: { type: "string" },
    "requirements-file": { type: "string" },
    specialists: { type: "string" },
    merge: { type: "string" },
    "max-depth": { type: "string" },
    "max-delegations": { type: "string" },
    "max-nodes": { type: "string" },
    "max-attempts": { type: "string" },
    policy: { type: "string" },
    timeout: { type: "string" },
    "run-timeout": { type: "string" },
    "no-check-orchestrators": { type: "boolean" },
    "task-file": { type: "string" },
    repeat: { type: "string" },
    name: { type: "string" },
    quiet: { type: "boolean" },
  },
})

const [cmd, ...rest] = positionals
const num = (v) => (v === undefined ? undefined : Number(v))
const log = (...a) => console.log(...a)
const die = (m) => (console.error(m), process.exit(1))

// --orchestrator-at 1=glm-flash --leaf-at 2=opus-low  →  { "1": { orchestrator: "glm-flash" }, "2": { leaf: "opus-low" } }
function byDepthFlags() {
  const out = {}
  for (const [flag, role] of [["orchestrator-at", "orchestrator"], ["leaf-at", "leaf"]])
    for (const v of opt[flag] ?? []) {
      const m = /^(\d+)=(.+)$/.exec(v)
      if (!m) die(`--${flag} wants DEPTH=PROFILE, e.g. --${flag} 1=glm-flash (got "${v}")`)
      ;(out[m[1]] ??= {})[role] = m[2]
    }
  return Object.keys(out).length ? out : undefined
}

function overrides(extra = {}) {
  return {
    byDepth: byDepthFlags(),
    padding: { lineage: opt.lineage, architecture: opt["no-architecture"] ? false : undefined, subtree: opt["no-subtree"] ? false : undefined },
    menu: opt["leaf-menu"] || opt["orchestrator-menu"] ? { leaf: opt["leaf-menu"], orchestrator: opt["orchestrator-menu"] } : undefined,
    preset: opt.preset,
    orchestrator: opt.orchestrator,
    leaf: opt.leaf,
    checker: opt.checker,
    policy: opt.policy,
    shape: opt.shape,
    merge: opt.merge,
    system: (opt["requirements-file"] ?? opt["system-file"]) ? fs.readFileSync(opt["requirements-file"] ?? opt["system-file"], "utf8") : (opt.requirements ?? opt.system),
    specialists: opt.specialists,
    checkOrchestrators: opt["no-check-orchestrators"] ? false : undefined,
    limits: {
      maxDepth: num(opt["max-depth"]),
      maxDelegations: num(opt["max-delegations"]),
      maxNodes: num(opt["max-nodes"]),
      maxAttempts: num(opt["max-attempts"]),
      nodeTimeoutSec: num(opt.timeout),
      runTimeoutSec: num(opt["run-timeout"]),
    },
    ...extra,
  }
}

function readTask() {
  if (opt["task-file"]) return fs.readFileSync(opt["task-file"], "utf8")
  const t = rest.join(" ").trim()
  if (!t) die('Give a task: run "task text" or --task-file FILE')
  return t
}

// "3,2" → "root → 3 orchestrators → 6 leaves"
function shapeLine(shape) {
  let w = 1
  const parts = ["root"]
  shape.forEach((n, i) => parts.push(`${(w *= n)} ${i === shape.length - 1 ? "leaves" : "orchestrators"}`))
  return parts.join(" → ")
}

async function runOnce(task, cfg, { quiet = false } = {}) {
  const runDir = createRun(task, cfg, { name: opt.name })
  const L = cfg.limits
  log(`run   ${path.relative(HARNESS_ROOT, runDir)}`)
  log(`roles orchestrator=${cfg.orchestrator}  leaf=${cfg.leaf}  checker=${cfg.checker}${Object.keys(cfg.byDepth).length ? `  byDepth=${JSON.stringify(cfg.byDepth)}` : ""}${Object.keys(cfg.menu ?? {}).length ? `  menu=${JSON.stringify(cfg.menu)}` : ""}`)
  if (cfg.shape) log(`tree  fixed shape ${cfg.shape.join("×") || "root only"}: ${shapeLine(cfg.shape)}  attempts≤${L.maxAttempts}\n`)
  else log(`tree  depth≤${L.maxDepth} delegations≤${L.maxDelegations} agents≤${L.maxNodes} attempts≤${L.maxAttempts} policy=${cfg.policy}\n`)

  const seen = new Map()
  const tick = () => {
    for (const n of readNodes(runDir)) {
      const key = n.verdict ?? n.status
      if (seen.get(n.id) === key) continue
      seen.set(n.id, key)
      if (quiet) continue
      const pad = "  ".repeat(n.depth)
      const role = n.role === "orchestrator" ? "◆" : n.role === "merger" ? "⊕" : "●"
      if (n.status === "running") log(`${pad}▶ ${n.id} ${role} [${short(n)}]${n.attempt > 1 ? ` retry of ${n.retryOf}` : ""} ${n.label ?? oneLine(n.briefFields?.goal ?? n.brief, 70)}`)
      else if (n.status === "checking") log(`${pad}? ${n.id} checking…`)
      else log(`${pad}${{ success: "✓", not_success: "◐", error: "✗" }[n.verdict] ?? "·"} ${n.id} ${n.verdict}${n.selfStatus && n.selfStatus !== "success" ? ` (self: ${n.selfStatus})` : ""}${n.check ? ` [${n.check.by}: ${n.check.verdict}]` : ""} ${secs(n.durationMs)} ${fmtTok(n.tokens)}${n.error ? `  ${oneLine(n.error, 90)}` : ""}`)
    }
  }
  const poll = setInterval(tick, 1000)
  const ac = new AbortController()
  const onInt = () => (log("\nstopping the tree…"), ac.abort())
  process.once("SIGINT", onInt)
  const { root, summary } = await executeRun(runDir, { abort: ac.signal })
  process.off("SIGINT", onInt)
  clearInterval(poll)
  tick()
  return { runDir, root, summary }
}

if (cmd === "run") {
  const cfg = resolveConfig(overrides())
  const { runDir, root, summary } = await runOnce(readTask(), cfg)
  log("\n──────── tree ────────")
  log(fs.readFileSync(path.join(runDir, "tree.txt"), "utf8"))
  log("──────── output ────────")
  log(root.output ?? `(no output: ${root.error ?? root.status})`)
  log("\n──────── summary ────────")
  const v = summary.verdicts
  log(`root: ${summary.verdict}. ${summary.nodes} agents (${summary.leaves} leaves), ${v.success} success / ${v.not_success} not success / ${v.error} error, ${summary.pushBacks} push-backs, ${summary.retries} retries`)
  log(`${summary.wallSec}s, ${fmtTok(summary.tokens)}, cost $${summary.cost.total.toFixed(4)} (orchestrators $${summary.cost.orchestrator.toFixed(4)}, leaves $${summary.cost.leaf.toFixed(4)}, checker $${summary.cost.checker.toFixed(4)})`)
  log(`saved to ${path.relative(HARNESS_ROOT, runDir)}`)
} else if (cmd === "sweep") {
  const task = readTask()
  const presets = (opt.presets ?? Object.keys(loadBaseConfig().presets).join(",")).split(",").map((s) => s.trim())
  const repeat = num(opt.repeat) ?? 1
  const rows = []
  for (const preset of presets) {
    for (let r = 1; r <= repeat; r++) {
      log(`\n===== ${preset}  (${r}/${repeat}) =====`)
      const cfg = resolveConfig(overrides({ preset, orchestrator: undefined, leaf: undefined }))
      const { runDir, summary } = await runOnce(task, cfg, { quiet: opt.quiet })
      rows.push({ preset, rep: r, run: path.relative(HARNESS_ROOT, runDir), ...summary })
    }
  }
  const out = path.join(RUNS, `sweep-${stamp()}.json`)
  fs.writeFileSync(out, JSON.stringify(rows, null, 2))
  log("\n──────── sweep ────────")
  console.table(rows.map((r) => ({ preset: r.preset, rep: r.rep, root: r.verdict, agents: r.nodes, ok: r.verdicts.success, notOk: r.verdicts.not_success, err: r.verdicts.error, pushBacks: r.pushBacks, sec: r.wallSec, cost: Number(r.cost.total.toFixed(4)) })))
  log(`table saved to ${path.relative(HARNESS_ROOT, out)}`)
} else if (cmd === "show") {
  const all = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => fs.existsSync(path.join(RUNS, d, "config.json"))).sort() : []
  const runDir = rest[0] && rest[0] !== "latest" ? path.resolve(rest[0]) : all.length ? path.join(RUNS, all.at(-1)) : die("No runs yet.")
  log(path.relative(HARNESS_ROOT, runDir) + "\n")
  log(renderTree(readNodes(runDir)))
  const s = path.join(runDir, "summary.json")
  if (fs.existsSync(s)) log(fs.readFileSync(s, "utf8"))
} else if (cmd === "presets") {
  const base = loadBaseConfig()
  for (const [name, p] of Object.entries(base.presets)) {
    log(`${name}${name === base.preset ? "  (default)" : ""}\n  ${p.description ?? ""}\n  orchestrator=${p.orchestrator} leaf=${p.leaf} checker=${p.checker}${p.byDepth ? ` byDepth=${JSON.stringify(p.byDepth)}` : ""}`)
  }
} else if (cmd === "specialists") {
  const base = loadBaseConfig()
  for (const [name, s] of Object.entries(base.specialists ?? {})) log(`${name}${s.profile ? `  (runs on ${s.profile})` : ""}\n  ${s.description}\n  instructions: ${s.instructions}\n`)
  log(`enabled by default: ${base.useSpecialists ?? "all"}. Pick with --specialists a,b (or none).`)
} else if (cmd === "profiles") {
  const base = loadBaseConfig()
  for (const [name, p] of Object.entries(base.profiles)) log(`${name.padEnd(24)} ${specOf(p).padEnd(48)} ${p.note ?? ""}`)
  log("\ncheckers: " + Object.keys(base.checkers).join(", "))
} else if (cmd === "runtimes") {
  const ready = await readiness()
  for (const [name, r] of Object.entries(describeRuntimes())) log(`${(ready[name]?.ok ? "✓ " : "✗ ") + name.padEnd(12)} ${r.describe}\n${" ".repeat(15)}endpoint: ${r.needsEndpoint ? "required" : "optional"} (${r.protocols.join(", ") || "none"}) · reasoning: ${r.reasoning.join(" ")} · ${ready[name]?.detail ?? ""}`)
} else if (cmd === "endpoints") {
  for (const e of await discoverAll(loadBaseConfig().endpoints)) {
    log(`${e.ok ? "✓" : "✗"} ${e.name.padEnd(11)} ${e.kind.padEnd(9)} ${e.baseURL}  ${e.ok ? `${e.models.length} model(s), ${e.ms} ms` : e.error}`)
    if (e.ok && !e.local && e.models.length > 12) log(`    (${e.models.length} models; showing none for hosted endpoints. Use any id from the provider's catalog.)`)
    else for (const m of e.models) log(`    ${m.id}${m.params ? `  ${m.params}` : ""}${m.quant ? ` ${m.quant}` : ""}${m.size ? `  ${(m.size / 1e9).toFixed(1)} GB` : ""}${m.tools === false ? "  (no tool calling → text tools)" : ""}${m.thinking ? "  thinking" : ""}${m.contextLength ? `  ctx ${m.contextLength}` : ""}`)
  }
} else {
  log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 36).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"))
}
