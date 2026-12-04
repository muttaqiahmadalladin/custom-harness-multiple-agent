#!/usr/bin/env node
// Tree harness CLI.
//
//   node harness.mjs run "task text" [options]
//   node harness.mjs run --task-file tasks/example.md [options]
//   node harness.mjs sweep --task-file tasks/example.md --presets high-to-low,low-to-high [--repeat 2] [options]
//   node harness.mjs show [runDir|latest]
//   node harness.mjs presets
//
// Options (override harness.config.json):
//   --preset NAME          per-depth model/reasoning preset
//   --levels SPEC          custom levels instead of a preset: "model:variant,model:variant,..." (index = depth; last repeats)
//   --max-depth N          0 = a single agent, no delegation
//   --max-children N       max subagents per node
//   --max-nodes N          max agents in the whole run (root included)
//   --policy auto|always   auto: node decides whether to delegate; always: must delegate until max depth
//   --timeout SEC          per-agent timeout (own working time; waiting on subagents does not count)
//   --run-timeout SEC      wall-clock limit for the whole run
//   --name TEXT            tag added to the run folder name

import fs from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { HARNESS_ROOT, resolveConfig, parseLevels, readNodes, loadBaseConfig } from "./lib/tree.mjs"
import { RUNS, createRun, executeRun, renderTree, short, secs, fmtTok, oneLine, stamp } from "./lib/run.mjs"

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    preset: { type: "string" },
    presets: { type: "string" },
    levels: { type: "string" },
    "max-depth": { type: "string" },
    "max-children": { type: "string" },
    "max-nodes": { type: "string" },
    policy: { type: "string" },
    timeout: { type: "string" },
    "run-timeout": { type: "string" },
    "task-file": { type: "string" },
    repeat: { type: "string" },
    name: { type: "string" },
    quiet: { type: "boolean" },
  },
})

const [cmd, ...rest] = positionals
const num = (v) => (v === undefined ? undefined : Number(v))

function overrides(extra = {}) {
  return {
    preset: opt.preset,
    levels: opt.levels ? parseLevels(opt.levels) : undefined,
    maxDepth: num(opt["max-depth"]),
    maxChildren: num(opt["max-children"]),
    maxNodes: num(opt["max-nodes"]),
    policy: opt.policy,
    nodeTimeoutSec: num(opt.timeout),
    runTimeoutSec: num(opt["run-timeout"]),
    ...extra,
  }
}

function readTask() {
  if (opt["task-file"]) return fs.readFileSync(opt["task-file"], "utf8")
  const t = rest.join(" ").trim()
  if (!t) die("Give a task: run \"task text\" or --task-file FILE")
  return t
}

function die(msg) {
  console.error(msg)
  process.exit(1)
}

// ---------- run ----------

async function runOnce(task, cfg, { quiet = false } = {}) {
  const runDir = createRun(task, cfg, { custom: !!opt.levels, name: opt.name })

  log(`run   ${path.relative(HARNESS_ROOT, runDir)}`)
  log(`tree  maxDepth=${cfg.maxDepth} maxChildren=${cfg.maxChildren} maxNodes=${cfg.maxNodes} policy=${cfg.policy}`)
  cfg.levels.forEach((l, i) => log(`  depth ${i}${i === cfg.levels.length - 1 ? "+" : " "}  ${l.model}${l.variant ? ` (${l.variant})` : ""}`))
  log("")

  // live progress: poll node files written by every process in the tree
  const seen = new Map()
  const tick = () => {
    for (const n of readNodes(runDir)) {
      if (seen.get(n.id) === n.status) continue
      seen.set(n.id, n.status)
      if (quiet) continue
      const pad = "  ".repeat(n.depth)
      const what = n.label ?? oneLine(n.task, 70)
      if (n.status === "running") log(`${pad}▶ ${n.id} [${short(n)}] ${what}`)
      else log(`${pad}${n.status === "done" ? "✓" : "✗"} ${n.id} ${n.status} ${secs(n.durationMs)} ${fmtTok(n.tokens)}${n.error ? `  ${oneLine(n.error, 80)}` : ""}`)
    }
  }
  const poll = setInterval(tick, 1000)

  // the tree runs in its own process group, so Ctrl-C has to be forwarded
  const ac = new AbortController()
  const onInt = () => {
    log("\nstopping the tree…")
    ac.abort()
  }
  process.once("SIGINT", onInt)
  const { root, summary } = await executeRun(runDir, { abort: ac.signal })
  process.off("SIGINT", onInt)
  clearInterval(poll)
  tick()
  return { runDir, root, summary }
}

const log = (...a) => console.log(...a)

function resolveRunDir(arg) {
  if (arg && arg !== "latest") return path.resolve(arg)
  const all = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => fs.existsSync(path.join(RUNS, d, "config.json"))).sort() : []
  if (!all.length) die("No runs yet.")
  return path.join(RUNS, all.at(-1))
}

// ---------- commands ----------

if (cmd === "run") {
  const cfg = resolveConfig(overrides())
  const { runDir, root, summary } = await runOnce(readTask(), cfg)
  log("\n──────── tree ────────")
  log(fs.readFileSync(path.join(runDir, "tree.txt"), "utf8"))
  log("──────── output ────────")
  log(root.output ?? `(no output: ${root.status}${root.error ? ` ${root.error}` : ""})`)
  log("\n──────── summary ────────")
  log(`${summary.nodes} agents, deepest level ${summary.deepest}, ${summary.failed} not done, ${summary.wallSec}s, ${fmtTok(summary.tokens)}, $${summary.cost.toFixed(4)}`)
  log(`saved to ${path.relative(HARNESS_ROOT, runDir)}`)
} else if (cmd === "sweep") {
  const task = readTask()
  const presets = (opt.presets ?? Object.keys(loadBaseConfig().presets).join(",")).split(",").map((s) => s.trim())
  const repeat = num(opt.repeat) ?? 1
  const rows = []
  for (const preset of presets) {
    for (let r = 1; r <= repeat; r++) {
      log(`\n===== ${preset}  (${r}/${repeat}) =====`)
      const cfg = resolveConfig(overrides({ preset, levels: undefined }))
      const { runDir, summary } = await runOnce(task, cfg, { quiet: opt.quiet })
      rows.push({ preset, rep: r, run: path.relative(HARNESS_ROOT, runDir), ...summary })
    }
  }
  const out = path.join(RUNS, `sweep-${stamp()}.json`)
  fs.writeFileSync(out, JSON.stringify(rows, null, 2))
  log("\n──────── sweep ────────")
  console.table(
    rows.map((r) => ({
      preset: r.preset,
      rep: r.rep,
      status: r.status,
      agents: r.nodes,
      deepest: r.deepest,
      failed: r.failed,
      sec: r.wallSec,
      outTok: r.tokens.output,
      thinkTok: r.tokens.reasoning,
      cost: Number(r.cost.toFixed(4)),
    })),
  )
  log(`outputs are in each run's output.md; table saved to ${path.relative(HARNESS_ROOT, out)}`)
} else if (cmd === "show") {
  const runDir = resolveRunDir(rest[0])
  log(path.relative(HARNESS_ROOT, runDir) + "\n")
  log(renderTree(readNodes(runDir)))
  const s = path.join(runDir, "summary.json")
  if (fs.existsSync(s)) log(JSON.stringify(JSON.parse(fs.readFileSync(s, "utf8")), null, 2))
} else if (cmd === "presets") {
  const base = loadBaseConfig()
  for (const [name, p] of Object.entries(base.presets)) {
    log(`${name}${name === base.preset ? "  (default)" : ""}  ${p.description ?? ""}`)
    p.levels.forEach((l, i) => log(`  depth ${i}${i === p.levels.length - 1 ? "+" : " "}  ${l.model}${l.variant ? ` (${l.variant})` : ""}`))
  }
} else {
  log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 20).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"))
}
