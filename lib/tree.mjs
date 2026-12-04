// Core of the tree harness: runs one node (= one `opencode run` process),
// and lets a running node spawn children through the `spawn` tool.
//
// A node only ever sees the task text it was given. Its parent sees that text
// (it wrote it) plus the child's final answer. Nothing flows downward except
// the task string, so children never learn their parent's task.

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// ---------- config ----------

export function loadBaseConfig() {
  return JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, "harness.config.json"), "utf8"))
}

/** Merge CLI overrides into the base config and resolve the per-depth levels. */
export function resolveConfig(overrides = {}) {
  const base = loadBaseConfig()
  const cfg = { ...base, ...stripUndefined(overrides) }
  let levels = overrides.levels
  if (!levels) {
    const preset = base.presets[cfg.preset]
    if (!preset) throw new Error(`Unknown preset "${cfg.preset}". Known: ${Object.keys(base.presets).join(", ")}`)
    levels = preset.levels
  }
  if (!["auto", "always"].includes(cfg.policy)) throw new Error(`policy must be "auto" or "always"`)
  const { presets, ...rest } = cfg
  return { ...rest, levels }
}

/** "model:variant,model" -> [{model, variant}, {model}] */
export function parseLevels(spec) {
  return spec.split(",").map((s) => {
    const [model, variant] = s.trim().split(":")
    return variant ? { model, variant } : { model }
  })
}

export function levelFor(cfg, depth) {
  return cfg.levels[Math.min(depth, cfg.levels.length - 1)]
}

function stripUndefined(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
}

// ---------- run directory helpers ----------

export function readRunConfig(runDir) {
  return JSON.parse(fs.readFileSync(path.join(runDir, "config.json"), "utf8"))
}

function nodeDir(runDir, id) {
  return path.join(runDir, "nodes", id)
}

function writeNode(runDir, rec) {
  const dir = nodeDir(runDir, rec.id)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, "node.json.tmp")
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2))
  fs.renameSync(tmp, path.join(dir, "node.json"))
}

export function readNodes(runDir) {
  const root = path.join(runDir, "nodes")
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root)
    .map((id) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(root, id, "node.json"), "utf8"))
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => compareIds(a.id, b.id))
}

export function compareIds(a, b) {
  const pa = a.split(".").map(Number)
  const pb = b.split(".").map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1
    if (pb[i] === undefined) return 1
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

/** Atomically claim a slot: mkdir fails if it already exists, so parallel processes never collide. */
function claim(dir, from, to) {
  fs.mkdirSync(dir, { recursive: true })
  for (let n = from; n <= to; n++) {
    try {
      fs.mkdirSync(path.join(dir, String(n)))
      return n
    } catch (e) {
      if (e.code !== "EEXIST") throw e
    }
  }
  return null
}

function hasRunningChild(runDir, id) {
  const root = path.join(runDir, "nodes")
  const prefix = id + "."
  for (const d of fs.readdirSync(root)) {
    if (!d.startsWith(prefix) || d.slice(prefix.length).includes(".")) continue
    try {
      if (JSON.parse(fs.readFileSync(path.join(root, d, "node.json"), "utf8")).status === "running") return true
    } catch {}
  }
  return false
}

// ---------- prompt ----------

function buildPrompt({ task, id, depth, cfg, isLeaf }) {
  const lines = [
    "# Your task",
    "",
    task.trim(),
    "",
    "# How you work",
    "",
  ]
  if (isLeaf) {
    lines.push("You cannot delegate. Do this task entirely yourself.")
  } else {
    lines.push(
      `You may delegate parts of this task to subagents with the \`spawn\` tool (at most ${cfg.maxChildren} subagents).`,
      "Each subagent sees ONLY the task text you pass it: not your task, not the other subagents, not this conversation.",
      "So every subtask must be a complete, self-contained brief that includes all the inputs, constraints and output format it needs.",
      "Subagents you spawn in the same turn run in parallel. Each call returns that subagent's final answer.",
    )
    if (cfg.policy === "always") {
      lines.push(
        "",
        `Required: split this task into 2 to ${cfg.maxChildren} subtasks, delegate them with \`spawn\`, then combine their answers. Do not solve the task directly.`,
      )
    } else {
      lines.push(
        "",
        "Delegate only when splitting genuinely helps (the task is large, or has independent parts). If you can do it well yourself, just do it.",
      )
    }
  }
  lines.push(
    "",
    "# Output",
    "",
    "Your final message is returned verbatim as your answer to whoever assigned the task. Make it the complete result, with no preamble about your process.",
  )
  return lines.join("\n")
}

// ---------- running a node ----------

/**
 * Run one node to completion. Resolves to the node record (never rejects for
 * model/process failures: those become status "error" so the parent can react).
 */
export async function runNode({ runDir, id, parent = null, depth, task, label = null, abort, rootGroup = false }) {
  const cfg = readRunConfig(runDir)
  const level = levelFor(cfg, depth)
  const isLeaf = depth >= cfg.maxDepth
  const agent = isLeaf ? "tree-leaf" : "tree-node"
  const workspace = path.join(runDir, "workspace")
  fs.mkdirSync(workspace, { recursive: true })

  const rec = {
    id,
    parent,
    depth,
    label,
    task,
    model: level.model,
    variant: level.variant ?? null,
    agent,
    isLeaf,
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: null,
    sessionID: null,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    cost: 0,
    toolCalls: {},
    error: null,
    output: null,
  }
  writeNode(runDir, rec)

  const args = ["run", "--format", "json", "--agent", agent, "-m", level.model, "--dir", workspace, "--title", `tree ${id}`]
  if (level.variant) args.push("--variant", level.variant)
  args.push(buildPrompt({ task, id, depth, cfg, isLeaf }))

  const eventsPath = path.join(nodeDir(runDir, id), "events.jsonl")
  const events = fs.createWriteStream(eventsPath)
  const t0 = Date.now()
  const texts = new Map() // messageID -> [text...]
  let lastTextMsg = null
  let stderr = ""

  const child = spawn("opencode", args, {
    cwd: HARNESS_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    // The root starts its own process group; every descendant agent inherits it,
    // so stopping the run is one signal to the whole tree.
    detached: rootGroup,
    env: {
      ...process.env,
      HARNESS_RUN_DIR: runDir,
      HARNESS_NODE_ID: id,
      HARNESS_DEPTH: String(depth),
    },
  })

  const kill = () => {
    try {
      if (rootGroup) process.kill(-child.pid, "SIGTERM")
      else child.kill("SIGTERM")
    } catch {}
  }
  // The timeout counts only this agent's own working time: seconds spent
  // waiting on a running subagent don't count, so parents aren't killed for
  // having slow children (each child has its own timeout).
  const TICK = 2000
  let ownMs = 0
  const timer = setInterval(() => {
    if (hasRunningChild(runDir, id)) return
    ownMs += TICK
    if (ownMs >= cfg.nodeTimeoutSec * 1000 && !rec.error) {
      rec.error = `timed out after ${cfg.nodeTimeoutSec}s of its own work`
      kill()
    }
  }, TICK)
  abort?.addEventListener?.("abort", () => {
    rec.error = rootGroup ? "stopped by user" : "aborted by parent"
    rec.stopped = rootGroup
    kill()
  })

  let buf = ""
  child.stdout.on("data", (chunk) => {
    events.write(chunk)
    buf += chunk
    let nl
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      handle(line)
    }
  })
  child.stderr.on("data", (c) => (stderr += c))

  function handle(line) {
    if (!line.trim()) return
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    rec.sessionID ??= ev.sessionID ?? null
    const p = ev.part ?? {}
    if (ev.type === "text" && p.text) {
      if (!texts.has(p.messageID)) texts.set(p.messageID, [])
      texts.get(p.messageID).push(p.text)
      lastTextMsg = p.messageID
    } else if (ev.type === "tool_use") {
      rec.toolCalls[p.tool] = (rec.toolCalls[p.tool] ?? 0) + 1
    } else if (ev.type === "step_finish") {
      const t = p.tokens ?? {}
      rec.tokens.input += t.input ?? 0
      rec.tokens.output += t.output ?? 0
      rec.tokens.reasoning += t.reasoning ?? 0
      rec.tokens.cacheRead += t.cache?.read ?? 0
      rec.tokens.cacheWrite += t.cache?.write ?? 0
      rec.cost += p.cost ?? 0
    } else if (ev.type === "error") {
      rec.error = JSON.stringify(ev.error ?? ev)
    }
  }

  const code = await new Promise((resolve) => child.on("close", resolve))
  clearInterval(timer)
  if (buf) handle(buf)
  events.end()

  rec.endedAt = new Date().toISOString()
  rec.durationMs = Date.now() - t0
  rec.output = lastTextMsg ? texts.get(lastTextMsg).join("").trim() : null
  if (rec.stopped) {
    rec.status = "stopped"
  } else if (rec.error || code !== 0) {
    rec.status = "error"
    rec.error ??= `opencode exited with code ${code}: ${stderr.slice(-500)}`
  } else if (!rec.output) {
    rec.status = "empty"
  } else {
    rec.status = "done"
  }
  writeNode(runDir, rec)
  return rec
}

/**
 * Called from the `spawn` tool inside a running node. Reads who we are from
 * the environment, enforces depth / fan-out / total-node limits, runs the
 * child, and returns text for the parent model.
 */
export async function spawnChild({ task, label, abort }) {
  const runDir = process.env.HARNESS_RUN_DIR
  const parentId = process.env.HARNESS_NODE_ID
  const depth = Number(process.env.HARNESS_DEPTH)
  if (!runDir || !parentId) return "spawn is only available inside a harness run (node harness.mjs run ...)."

  const cfg = readRunConfig(runDir)
  if (depth >= cfg.maxDepth) return `Refused: you are at the maximum depth (${cfg.maxDepth}). Do the work yourself.`

  const k = claim(path.join(runDir, "slots", "children", parentId), 1, cfg.maxChildren)
  if (k === null) return `Refused: you already used all ${cfg.maxChildren} subagents. Work with the answers you have.`
  // node 0 is the root, so the global budget counts slots 1..maxNodes-1
  const g = claim(path.join(runDir, "slots", "global"), 1, cfg.maxNodes - 1)
  if (g === null) return `Refused: the run's total budget of ${cfg.maxNodes} agents is used up. Do the work yourself.`

  const id = `${parentId}.${k}`
  const rec = await runNode({ runDir, id, parent: parentId, depth: depth + 1, task, label, abort })
  if (rec.status === "done") return rec.output
  return `[subagent ${id} ${rec.status}${rec.error ? `: ${rec.error}` : ""}]${rec.output ? `\n${rec.output}` : ""}`
}
