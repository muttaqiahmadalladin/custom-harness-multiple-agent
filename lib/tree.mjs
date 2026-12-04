// V2 tree engine.
//
// Roles
//   orchestrator: splits its brief into sub-briefs, delegates them, reviews the
//                 results, re-briefs or re-splits on push-back, and merges.
//                 It has no file/web tools: it never does the work itself.
//   leaf:         does the work described in its brief. Cannot delegate.
//
// Sandbox
//   Every agent runs in its own empty folder outside the repo. The only thing
//   that flows down is the brief its parent wrote; the only thing that flows
//   up is its result (output + self-reported status + checker verdict).
//
// Verdicts (the three states)
//   error:       the agent never produced a usable answer (crash, timeout,
//                API failure, stopped, empty output). Decided by the harness.
//   not_success: it answered, but reported blocked / too_big, or the checker
//                judged the answer doesn't satisfy the brief.
//   success:     it answered, reported success, and the checker agreed (or no
//                checker is configured).

import "./env.mjs"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runBackend } from "./backends.mjs"
import { runCheck } from "./checker.mjs"

export const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const SANDBOX_ROOT = path.join(os.tmpdir(), "tree-harness")

// ---------- config ----------

export function loadBaseConfig() {
  return JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, "harness.config.json"), "utf8"))
}

/**
 * Resolve a run config from the base config, a preset and overrides.
 * overrides: { preset, orchestrator, leaf, checker, byDepth, limits, policy,
 *              checkOrchestrators, profiles (extra inline profiles) }
 * orchestrator / leaf may be a profile name or an inline profile object.
 */
export function resolveConfig(o = {}) {
  const base = loadBaseConfig()
  const presetName = o.preset ?? base.preset
  const preset = base.presets[presetName] ?? (presetName === "custom" ? {} : null)
  if (!preset) throw new Error(`Unknown preset "${presetName}". Known: ${Object.keys(base.presets).join(", ")}`)

  const profiles = { ...base.profiles, ...(o.profiles ?? {}) }
  const used = {}
  const ref = (r, what) => {
    if (r == null) throw new Error(`No ${what} profile set`)
    if (typeof r === "object") {
      const name = r.name ?? `${r.backend}:${r.model}${r.variant ? ":" + r.variant : ""}${r.effort ? ":" + r.effort : ""}`
      used[name] = { ...r, name }
      return name
    }
    if (!profiles[r]) throw new Error(`Unknown profile "${r}" for ${what}. Known: ${Object.keys(profiles).join(", ")}`)
    used[r] = { ...profiles[r], name: r }
    return r
  }

  const orchestrator = ref(o.orchestrator ?? preset.orchestrator, "orchestrator")
  const leaf = ref(o.leaf ?? preset.leaf, "leaf")
  const byDepth = {}
  for (const [d, v] of Object.entries(o.byDepth ?? preset.byDepth ?? {})) {
    byDepth[d] = {}
    if (v.orchestrator) byDepth[d].orchestrator = ref(v.orchestrator, `depth ${d} orchestrator`)
    if (v.leaf) byDepth[d].leaf = ref(v.leaf, `depth ${d} leaf`)
  }

  const checkerName = o.checker ?? preset.checker ?? "none"
  const checker = base.checkers[checkerName]
  if (!checker) throw new Error(`Unknown checker "${checkerName}". Known: ${Object.keys(base.checkers).join(", ")}`)
  const checkers = { [checkerName]: checker }
  if (checker.fallback && checker.fallback !== "none") checkers[checker.fallback] = base.checkers[checker.fallback]
  for (const c of Object.values(checkers)) if (c?.type === "llm") ref(c.profile, "checker")

  const limits = { ...base.limits, ...(preset.limits ?? {}), ...stripUndefined(o.limits ?? {}) }
  const policy = o.policy ?? preset.policy ?? base.policy
  if (!["auto", "always"].includes(policy)) throw new Error(`policy must be "auto" or "always"`)

  return {
    version: 2,
    preset: o.orchestrator || o.leaf || o.byDepth ? "custom" : presetName,
    basePreset: presetName,
    orchestrator,
    leaf,
    byDepth,
    checker: checkerName,
    checkers,
    checkOrchestrators: o.checkOrchestrators ?? preset.checkOrchestrators ?? base.checkOrchestrators,
    policy,
    limits,
    profiles: used,
  }
}

export function profileFor(cfg, role, depth) {
  const name = cfg.byDepth?.[depth]?.[role] ?? cfg[role]
  return cfg.profiles[name]
}

function stripUndefined(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(v)))
}

// ---------- run directory helpers ----------

export function readRunConfig(runDir) {
  return JSON.parse(fs.readFileSync(path.join(runDir, "config.json"), "utf8"))
}

const nodeDir = (runDir, id) => path.join(runDir, "nodes", id)

export function writeNode(runDir, rec) {
  const dir = nodeDir(runDir, rec.id)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `node.json.${process.pid}.tmp`)
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2))
  fs.renameSync(tmp, path.join(dir, "node.json"))
}

export function readNode(runDir, id) {
  try {
    return JSON.parse(fs.readFileSync(path.join(nodeDir(runDir, id), "node.json"), "utf8"))
  } catch {
    return null
  }
}

export function readNodes(runDir) {
  const root = path.join(runDir, "nodes")
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root)
    .map((id) => readNode(runDir, id))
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

/** Atomically claim a numbered slot (mkdir fails if taken), so parallel processes never collide. */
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
  if (!fs.existsSync(root)) return false
  const prefix = id + "."
  for (const d of fs.readdirSync(root)) {
    if (!d.startsWith(prefix) || d.slice(prefix.length).includes(".")) continue
    if (readNode(runDir, d)?.status === "running") return true
  }
  return false
}

// ---------- briefs and prompts ----------

/** Render a structured brief (from the delegate tool) as the text the child sees. */
export function renderBrief(b) {
  const sec = (h, v) => (v && String(v).trim() ? `## ${h}\n${String(v).trim()}\n` : "")
  const fmt = [b.output_format, b.max_words ? `At most ${b.max_words} words.` : ""].filter(Boolean).join("\n")
  return [sec("Goal", b.goal), sec("Inputs", b.inputs), sec("Constraints", b.constraints), sec("Output format", fmt), sec("Done when", b.done_criteria)]
    .filter(Boolean)
    .join("\n")
    .trim()
}

const STATUS_RULES = `End your reply with exactly one status line, after your answer:
<status>{"status": "success" | "blocked" | "too_big", "reason": "<one sentence>", "assumptions": ["<assumption>", ...]}</status>
- success: you completed the brief.
- blocked: you could not, because something in the brief is missing, contradictory or impossible. Say exactly what you need.
- too_big: the task should be split before anyone attempts it. Say how you would split it.
List any assumptions you made in "assumptions" (empty list if none).`

function orchestratorPrompt(brief, cfg, depth) {
  const L = cfg.limits
  const childDepth = depth + 1
  const childCanOrchestrate = childDepth < L.maxDepth
  const kindRule = !childCanOrchestrate
    ? `Subagents you create are at the maximum depth, so they can only be kind "leaf".`
    : cfg.policy === "always"
      ? `Policy: every subagent you create must be kind "orchestrator" (it will split further). Leaves only appear at depth ${L.maxDepth}.`
      : `Use kind "leaf" when one worker can do the subtask in one go. Use kind "orchestrator" only when the subtask itself needs splitting.`
  return `# Brief

${brief.trim()}

# Your role: orchestrator (depth ${depth} of max ${L.maxDepth})

You coordinate. You never do the substantive work yourself: you split the brief into subtasks, hand each to a subagent with the \`delegate\` tool, check what comes back, and merge.

Rules:
- Every subagent is sandboxed. It sees ONLY the brief you write: goal, inputs, constraints, output format, done criteria. It does not see this brief, your other subagents or this conversation. Put every fact it needs in "inputs".
- ${kindRule}
- Set max_words on every subtask so results stay small and cheap.
- You may make at most ${L.maxDelegations} delegate calls (retries included). The whole run allows ${L.maxNodes} agents.
- Delegate calls you make in the same turn run in parallel. If one subtask needs another's result, wait for it and pass the result in "inputs".
- Each result comes back with a verdict (success / not_success / error), the subagent's own status (success / blocked / too_big) and the checker's opinion.
  On not_success or error you can: re-brief it with what was missing (set retry_of to its id), re-split it (kind "orchestrator", retry_of), or accept the gap and say so. Each subtask may be attempted at most ${L.maxAttempts} times.
- When you have the results, write the final answer by merging them: combine, order, de-duplicate, resolve conflicts. Do not add new substantive work.

${STATUS_RULES}`
}

function leafPrompt(brief) {
  return `# Brief

${brief.trim()}

# Your role: worker

Do this task yourself, exactly as briefed, within the output format and length. You cannot ask questions: if something is unclear, make a reasonable assumption and list it, or report blocked if you truly cannot proceed.

${STATUS_RULES}`
}

/** Pull the trailing <status>{...}</status> block out of an answer. */
export function parseStatus(text) {
  if (!text) return { output: text, selfStatus: "unreported", reason: null, assumptions: [] }
  const re = /<status>\s*([\s\S]*?)\s*<\/status>/gi
  let m, last = null
  while ((m = re.exec(text))) last = m
  if (!last) return { output: text.trim(), selfStatus: "unreported", reason: null, assumptions: [] }
  const output = (text.slice(0, last.index) + text.slice(last.index + last[0].length)).trim()
  try {
    const j = JSON.parse(last[1])
    const s = String(j.status ?? "").toLowerCase().replace(/[^a-z_]/g, "")
    return {
      output,
      selfStatus: ["success", "blocked", "too_big"].includes(s) ? s : "unreported",
      reason: j.reason ?? null,
      assumptions: Array.isArray(j.assumptions) ? j.assumptions.map(String) : [],
    }
  } catch {
    return { output, selfStatus: "unreported", reason: last[1].slice(0, 300), assumptions: [] }
  }
}

function verdictOf(rec) {
  if (rec.status !== "done") return "error"
  if (rec.selfStatus === "blocked" || rec.selfStatus === "too_big") return "not_success"
  if (rec.check?.verdict === "not_success") return "not_success"
  return "success"
}

// ---------- running a node ----------

/**
 * Run one agent to completion. Never rejects for model/process failures: those
 * become status "error" so the parent can react.
 */
export async function runNode({ runDir, id, parent = null, depth, role, brief, briefFields = null, label = null, kindRequested = null, attempt = 1, retryOf = null, abort, rootGroup = false }) {
  const cfg = readRunConfig(runDir)
  const profile = profileFor(cfg, role, depth)
  const runId = path.basename(runDir)
  const sandbox = path.join(SANDBOX_ROOT, runId, id)
  fs.rmSync(sandbox, { recursive: true, force: true })
  fs.mkdirSync(sandbox, { recursive: true })

  const rec = {
    id,
    parent,
    depth,
    role,
    kindRequested,
    label,
    brief,
    briefFields,
    attempt,
    retryOf,
    profile: profile.name,
    backend: profile.backend,
    model: profile.model,
    variant: profile.variant ?? profile.effort ?? null,
    sandbox,
    status: "running",
    verdict: null,
    selfStatus: null,
    reason: null,
    assumptions: [],
    check: null,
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

  const prompt = role === "orchestrator" ? orchestratorPrompt(brief, cfg, depth) : leafPrompt(brief)
  const t0 = Date.now()
  const job = runBackend({
    profile,
    role,
    prompt,
    sandbox,
    rec,
    eventsPath: path.join(nodeDir(runDir, id), "events.jsonl"),
    env: { HARNESS_RUN_DIR: runDir, HARNESS_NODE_ID: id, HARNESS_DEPTH: String(depth) },
    rootGroup,
    ctx: { runDir, id, depth, cfg },
  })

  // Timeout counts this agent's own working time only: time spent waiting on a
  // running subagent doesn't count (each child has its own timeout).
  const TICK = 2000
  let ownMs = 0
  const timer = setInterval(() => {
    if (hasRunningChild(runDir, id)) return
    ownMs += TICK
    if (ownMs >= cfg.limits.nodeTimeoutSec * 1000 && !rec.error) {
      rec.error = `timed out after ${cfg.limits.nodeTimeoutSec}s of its own work`
      job.kill()
    }
  }, TICK)
  const onAbort = () => {
    rec.error ??= rootGroup ? "stopped by user" : "aborted by parent"
    rec.stopped = true
    job.kill()
  }
  if (abort?.aborted) onAbort()
  else abort?.addEventListener?.("abort", onAbort)

  const res = await job.done
  clearInterval(timer)

  rec.endedAt = new Date().toISOString()
  rec.durationMs = Date.now() - t0
  rec.error ??= res.error ?? null
  const parsed = parseStatus(res.output)
  rec.output = parsed.output || null
  rec.selfStatus = parsed.selfStatus
  rec.reason = parsed.reason
  rec.assumptions = parsed.assumptions
  if (rec.stopped) rec.status = "stopped"
  else if (rec.error) rec.status = "error"
  else if (!rec.output) {
    rec.status = "error"
    rec.error = "empty output"
  } else rec.status = "done"

  // independent check (skip for errors and for blocked/too_big, which are already not_success)
  const wantsCheck = rec.status === "done" && rec.selfStatus !== "blocked" && rec.selfStatus !== "too_big" && (role === "leaf" || cfg.checkOrchestrators)
  if (wantsCheck && cfg.checker !== "none") {
    writeNode(runDir, { ...rec, status: "checking" })
    rec.check = await runCheck({ cfg, brief, output: rec.output, sandbox, abort })
  }
  rec.verdict = verdictOf(rec)

  // keep whatever files the agent produced
  try {
    if (fs.readdirSync(sandbox).length) fs.cpSync(sandbox, path.join(nodeDir(runDir, id), "files"), { recursive: true })
  } catch {}

  writeNode(runDir, rec)
  return rec
}

// ---------- delegation ----------

/**
 * Create and run one child of `parentId`. Used by the `delegate` tool (through
 * the environment) and by the mock backend (directly).
 * args: { goal, inputs, constraints, output_format, done_criteria, max_words, kind, retry_of, label }
 * Returns the text shown to the parent model.
 */
export async function delegate({ runDir, parentId, depth, args, abort }) {
  const cfg = readRunConfig(runDir)
  const L = cfg.limits
  if (depth >= L.maxDepth) return refuse(`you are at the maximum depth (${L.maxDepth}) and cannot delegate.`)
  if (!args?.goal?.trim()) return refuse(`"goal" is required.`)

  // attempts / retries
  let attempt = 1
  let retryOf = null
  if (args.retry_of) {
    const prev = readNode(runDir, String(args.retry_of).trim())
    if (!prev || prev.parent !== parentId) return refuse(`retry_of "${args.retry_of}" is not one of your subagents.`)
    attempt = (prev.attempt ?? 1) + 1
    retryOf = prev.id
    if (attempt > L.maxAttempts) return refuse(`subtask ${prev.id} already used its ${L.maxAttempts} attempts. Accept the gap or work with what you have.`)
  }

  // role of the child
  const childDepth = depth + 1
  const canOrchestrate = childDepth < L.maxDepth
  let role = args.kind === "orchestrator" ? "orchestrator" : "leaf"
  if (!canOrchestrate) role = "leaf"
  else if (cfg.policy === "always") role = "orchestrator"

  const k = claim(path.join(runDir, "slots", "delegations", parentId), 1, L.maxDelegations)
  if (k === null) return refuse(`you already used all ${L.maxDelegations} delegate calls. Merge what you have.`)
  const g = claim(path.join(runDir, "slots", "global"), 1, L.maxNodes - 1) // node 0 is the root
  if (g === null) return refuse(`the run's budget of ${L.maxNodes} agents is used up. Merge what you have.`)

  const id = `${parentId}.${k}`
  const briefFields = pick(args, ["goal", "inputs", "constraints", "output_format", "done_criteria", "max_words"])
  const rec = await runNode({
    runDir,
    id,
    parent: parentId,
    depth: childDepth,
    role,
    brief: renderBrief(briefFields),
    briefFields,
    label: args.label ?? null,
    kindRequested: args.kind ?? null,
    attempt,
    retryOf,
    abort,
  })
  return formatResult(rec)
}

/** Same as delegate(), reading who we are from the environment (inside the `delegate` tool). */
export function delegateFromEnv(args, abort) {
  const runDir = process.env.HARNESS_RUN_DIR
  const parentId = process.env.HARNESS_NODE_ID
  if (!runDir || !parentId) return Promise.resolve("delegate is only available inside a harness run.")
  return delegate({ runDir, parentId, depth: Number(process.env.HARNESS_DEPTH), args, abort })
}

const refuse = (why) => `[delegate refused] ${why}`
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null && o[k] !== "").map((k) => [k, o[k]]))

export function formatResult(rec) {
  const lines = [`[subagent ${rec.id} · ${rec.role} · ${rec.profile} · attempt ${rec.attempt}${rec.retryOf ? ` (retry of ${rec.retryOf})` : ""}]`, `verdict: ${rec.verdict}`]
  if (rec.verdict === "error") lines.push(`error: ${rec.error}`)
  else {
    lines.push(`self-report: ${rec.selfStatus}${rec.reason ? ` (${rec.reason})` : ""}`)
    if (rec.assumptions?.length) lines.push(`assumptions: ${rec.assumptions.join("; ")}`)
    if (rec.check) lines.push(`checker (${rec.check.by}): ${rec.check.verdict}${rec.check.confidence != null ? `, confidence ${rec.check.confidence.toFixed(2)}` : ""}${rec.check.reason ? ` (${rec.check.reason})` : ""}`)
  }
  if (rec.output) lines.push("--- output ---", rec.output)
  return lines.join("\n")
}
