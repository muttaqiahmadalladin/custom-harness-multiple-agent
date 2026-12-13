// Tree engine (V3): runs nodes, enforces limits, turns results into verdicts.
// Who actually drives each model lives in lib/runtimes; what we say to it, in lib/prompts.mjs.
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
import { profileFor, endpointFor, normalizeProfile, childOptions, shapeAt } from "./config.mjs"
import { systemPrompt, userPrompt, renderBrief, parseStatus } from "./prompts.mjs"
import { runAgent } from "./runtimes/index.mjs"
import { eventLog } from "./events.mjs"
import { runCheck } from "./checker.mjs"

export { HARNESS_ROOT, loadBaseConfig, resolveConfig, profileFor, parseProfileSpec, specOf } from "./config.mjs"
export { renderBrief, parseStatus } from "./prompts.mjs"
export const SANDBOX_ROOT = path.join(os.tmpdir(), "tree-harness")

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

function verdictOf(rec) {
  if (rec.status !== "done") return "error"
  if (rec.selfStatus === "blocked" || rec.selfStatus === "too_big") return "not_success"
  if (rec.check?.verdict === "not_success") return "not_success"
  if (rec.shapeShort) return "not_success"
  return "success"
}

// ---------- running a node ----------

/**
 * Run one agent to completion. Never rejects for model/process failures: those
 * become status "error" so the parent can react.
 */
export async function runNode({ runDir, id, parent = null, depth, role, brief, briefFields = null, label = null, kindRequested = null, attempt = 1, retryOf = null, profileName = null, sameAsParent = false, subtask = null, specialist = null, abort, rootGroup = false }) {
  const cfg = readRunConfig(runDir)
  const profile = profileName ? normalizeProfile(profileName, cfg.profiles[profileName]) : profileFor(cfg, role, depth)
  const runId = path.basename(runDir)
  const sandbox = path.join(SANDBOX_ROOT, runId, id)
  fs.rmSync(sandbox, { recursive: true, force: true })
  fs.mkdirSync(sandbox, { recursive: true })

  let endpoint = null
  let setupError = null
  try {
    endpoint = endpointFor(cfg, profile)
  } catch (e) {
    setupError = e.message
  }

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
    profileChosen: !!profileName && !sameAsParent,
    subtask, // fixed shape: { index, of } among the parent's subtasks
    specialist, // name of the specialized agent it runs as, if any
    runtime: profile.runtime,
    endpoint: profile.endpoint ?? null,
    endpointURL: endpoint?.baseURL ?? null,
    model: profile.model,
    reasoning: profile.reasoning ?? null,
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

  // system prompt: role, how the system works, assignment and budget, rules, specialty,
  // the user's special requirements, status line. First message: lineage + brief.
  const spec = specialist ? { name: specialist, ...(cfg.specialists?.[specialist] ?? {}) } : null
  const pctx = { id, depth, lineage: lineageOf(runDir, parent), usedNodes: countNodes(runDir), subtask, specialist: spec }
  const system = systemPrompt(cfg, role, pctx)
  const prompt = userPrompt(brief, cfg, role, pctx)
  rec.system = system // exactly what the agent ran with
  rec.prompt = prompt
  writeNode(runDir, rec)
  const dir = nodeDir(runDir, id)
  const log = eventLog(path.join(dir, "events.jsonl"), path.join(dir, "raw.jsonl"))
  let lastWrite = 0
  const update = (force = false) => {
    const now = Date.now()
    if (!force && now - lastWrite < 1200) return
    lastWrite = now
    writeNode(runDir, rec)
  }
  const t0 = Date.now()
  const job = setupError
    ? { kill() {}, done: Promise.resolve({ output: null, error: setupError }) }
    : runAgent({
        // a merger is a tool-less worker on its parent's own model
        profile: role === "merger" ? { ...profile, tools: "none" } : profile,
        endpoint,
        role: role === "merger" ? "leaf" : role,
        system,
        prompt,
        sandbox,
        rec,
        log,
        env: { HARNESS_RUN_DIR: runDir, HARNESS_NODE_ID: id, HARNESS_DEPTH: String(depth) },
        rootGroup,
        delegate: (args, signal) => delegate({ runDir, parentId: id, depth, args, abort: signal }),
        update,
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
  log.end()
  delete rec.live

  rec.endedAt = new Date().toISOString()
  rec.durationMs = Date.now() - t0
  rec.error ??= res.error ?? null
  const parsed = parseStatus(res.output)
  // <merged/>: the orchestrator hands back its merge agent's answer as its own
  if (role === "orchestrator" && parsed.output && parsed.output.includes("<merged/>")) {
    const merged = latestMerge(runDir, id)
    if (merged) {
      parsed.output = parsed.output.replace("<merged/>", () => merged.output).trim()
      rec.mergedBy = merged.id
    } else parsed.output = parsed.output.replace("<merged/>", "").trim()
  }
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

  // fixed shape: an orchestrator that created fewer subtasks than its level requires fails
  const fixed = role === "orchestrator" ? shapeAt(cfg, depth) : null
  if (fixed && rec.status === "done") {
    const made = subtasksOf(runDir, id)
    if (made < fixed.count) {
      rec.shapeShort = { made, required: fixed.count }
      rec.reason = `created ${made} of the required ${fixed.count} subtasks` + (rec.reason ? `; ${rec.reason}` : "")
    }
  }

  // independent check (skip for errors and for blocked/too_big, which are already not_success)
  const wantsCheck = rec.status === "done" && rec.selfStatus !== "blocked" && rec.selfStatus !== "too_big" && role !== "merger" && (role === "leaf" || cfg.checkOrchestrators)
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
 * the environment) and by in-process runtimes (native, mock) through opts.delegate.
 * args: { goal, inputs, constraints, output_format, done_criteria, max_words, kind, retry_of, label }
 * Returns the text shown to the parent model.
 */
export async function delegate({ runDir, parentId, depth, args, abort }) {
  const cfg = readRunConfig(runDir)
  const L = cfg.limits
  if (depth >= L.maxDepth) return refuse(`you are at the maximum depth (${L.maxDepth}) and cannot delegate.`)
  if (!args?.goal?.trim()) return refuse(`"goal" is required.`)
  if (args.kind === "merge") return delegateMerge({ runDir, cfg, parentId, depth, args, abort })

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
  const fixed = shapeAt(cfg, depth)
  let role = args.kind === "orchestrator" ? "orchestrator" : "leaf"
  if (fixed) role = fixed.kind // fixed shape: the level decides, not the model
  else if (!canOrchestrate) role = "leaf"
  else if (cfg.policy === "always") role = "orchestrator"

  // specialized agent (a leaf with standing instructions); a retry keeps its specialist
  let specialist = args.agent ? String(args.agent).trim() : retryOf ? (readNode(runDir, retryOf)?.specialist ?? null) : null
  if (specialist) {
    const known = Object.keys(cfg.specialists ?? {})
    if (!cfg.specialists?.[specialist]) return refuse(`there is no specialized agent "${specialist}". ${known.length ? `Available: ${known.join(", ")}` : "None are enabled in this run"}; or omit "agent" for a plain worker.`)
    if (role === "orchestrator" && (fixed || cfg.policy === "always")) return refuse(`at your level every subagent must be an orchestrator, and specialized agents are leaves. Omit "agent".`)
    role = "leaf"
  }

  // model choice: the parent may pick a profile from the menu for this depth and role
  let profileName = specialist ? (cfg.specialists[specialist].profile ?? null) : null
  if (args.profile) {
    const want = String(args.profile).trim()
    const { options } = childOptions(cfg, role, childDepth)
    if (!options.includes(want)) return refuse(`profile "${want}" isn't available for a ${role} at depth ${childDepth}. Choose one of: ${options.join(", ")}, or omit "profile" for the default.`)
    profileName = want
  }

  // fixed shape: exactly fixed.count subtasks; a retry keeps its subtask's slot
  let subtask = null
  let subtaskSlot = null
  if (fixed) {
    if (retryOf) subtask = readNode(runDir, retryOf)?.subtask ?? null
    else {
      const n = claim(subtasksDir(runDir, parentId), 1, fixed.count)
      if (n === null) return refuse(`fixed shape: you must create exactly ${fixed.count} subtask(s) and all ${fixed.count} exist. To redo one, set retry_of to its id; otherwise merge the results you have.`)
      subtask = { index: n, of: fixed.count }
      subtaskSlot = path.join(subtasksDir(runDir, parentId), String(n))
    }
  }
  const release = () => subtaskSlot && fs.rmSync(subtaskSlot, { recursive: true, force: true })

  const k = claim(path.join(runDir, "slots", "delegations", parentId), 1, L.maxDelegations)
  if (k === null) return release(), refuse(`you already used all ${L.maxDelegations} delegate calls. Merge what you have.`)
  const g = claim(path.join(runDir, "slots", "global"), 1, L.maxNodes - 1) // node 0 is the root
  if (g === null) return release(), refuse(`the run's budget of ${L.maxNodes} agents is used up. Merge what you have.`)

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
    profileName,
    sameAsParent: !!profileName && !args.profile, // a specialist's own profile isn't a pick
    subtask,
    specialist,
    abort,
  })
  let out = formatResult(rec, cfg.padding?.subtree !== false ? runDir : null)
  if (fixed) {
    const made = subtasksOf(runDir, parentId)
    out += made < fixed.count ? `\n[fixed shape] ${made} of ${fixed.count} subtasks created: create ${fixed.count - made} more before you merge.` : `\n[fixed shape] all ${fixed.count} subtasks created.`
  }
  return out
}

/**
 * The reverse pass: a fresh agent of the parent's own type (same profile) combines
 * the parent's subtask results. The harness gives it the parent's brief and the
 * latest result of every subtask, so the parent doesn't copy them.
 */
async function delegateMerge({ runDir, cfg, parentId, depth, args, abort }) {
  const L = cfg.limits
  if (cfg.merge !== "agent") return refuse(`merge agents are off in this run (merge: "self"). Merge the results yourself.`)
  const parent = readNode(runDir, parentId)
  const results = latestResults(runDir, parentId)
  if (!results.length) return refuse(`nothing to merge yet: delegate your subtasks first.`)
  if (results.some((r) => r.status === "running")) return refuse(`some subtasks are still running; merge once they have all returned.`)

  let attempt = 1
  let retryOf = null
  if (args.retry_of) {
    const prev = readNode(runDir, String(args.retry_of).trim())
    if (!prev || prev.parent !== parentId || prev.role !== "merger") return refuse(`retry_of "${args.retry_of}" is not one of your merge agents.`)
    attempt = (prev.attempt ?? 1) + 1
    retryOf = prev.id
    if (attempt > L.maxAttempts) return refuse(`the merge already used its ${L.maxAttempts} attempts. Merge yourself, or use the best merge you have.`)
  } else if (claim(path.join(runDir, "slots", "merges", parentId), 1, 1) === null) return refuse(`you already have a merge agent. To redo it, set retry_of to its id.`)

  // merges get their own headroom on top of the delegate budget
  const k = claim(path.join(runDir, "slots", "delegations", parentId), 1, L.maxDelegations + L.maxAttempts)
  if (k === null) return refuse(`no delegate calls left. Merge the results yourself.`)
  const g = claim(path.join(runDir, "slots", "global"), 1, L.maxNodes - 1)
  if (g === null) return refuse(`the run's budget of ${L.maxNodes} agents is used up. Merge the results yourself.`)

  const briefFields = pick(args, ["goal", "inputs", "constraints", "output_format", "done_criteria", "max_words"])
  const parts = results.map((r, i) => {
    const goal = (r.briefFields?.goal || r.label || "").split("\n")[0].slice(0, 200)
    const body = r.output ? r.output : `(no output: ${r.verdict === "error" ? r.error ?? "error" : r.reason ?? r.verdict})`
    return `### Result ${i + 1} of ${results.length}: from agent ${r.id} (${r.verdict ?? r.status})\nIts subtask: ${goal}\n\n${body}`
  })
  const brief = `${renderBrief(briefFields)}

## The task these results are for (your parent's brief)
${String(parent?.brief ?? "").trim()}

## Results to combine
${parts.join("\n\n")}`
  const rec = await runNode({
    runDir,
    id: `${parentId}.${k}`,
    parent: parentId,
    depth: depth + 1,
    role: "merger",
    brief,
    briefFields,
    label: args.label ?? "merge",
    kindRequested: "merge",
    attempt,
    retryOf,
    profileName: parent?.profile ?? null,
    sameAsParent: true,
    abort,
  })
  return formatResult(rec) + `\n[merge] If this is good, reply with just <merged/> and your status line: the harness puts this answer there as your final answer. Otherwise retry it (retry_of ${rec.id}) or merge yourself.`
}

/** The latest attempt of each of a parent's subtasks (merge agents excluded). */
function latestResults(runDir, parentId) {
  const kids = readNodes(runDir).filter((n) => n.parent === parentId && n.role !== "merger")
  const superseded = new Set(kids.map((k) => k.retryOf).filter(Boolean))
  return kids.filter((k) => !superseded.has(k.id)).sort((a, b) => compareIds(a.id, b.id))
}

/** The newest merge agent of a parent that produced output. */
function latestMerge(runDir, parentId) {
  const ms = readNodes(runDir).filter((n) => n.parent === parentId && n.role === "merger" && n.output)
  return ms.sort((a, b) => compareIds(a.id, b.id)).at(-1) ?? null
}

const subtasksDir = (runDir, parentId) => path.join(runDir, "slots", "subtasks", parentId)
/** How many distinct subtasks (first attempts) an orchestrator has created. */
function subtasksOf(runDir, parentId) {
  try {
    return fs.readdirSync(subtasksDir(runDir, parentId)).length
  } catch {
    return 0
  }
}

/** Ancestors of an agent, root first, ending at `parentId`. */
function lineageOf(runDir, parentId) {
  const out = []
  for (let id = parentId; id; ) {
    const n = readNode(runDir, id)
    if (!n) break
    const goal = (n.briefFields?.goal ?? n.brief ?? "").trim().split("\n").find((l) => l.trim()) ?? ""
    out.unshift({ id: n.id, role: n.role, profile: n.profile, goal: goal.length > 300 ? goal.slice(0, 297) + "…" : goal, brief: n.brief })
    id = n.parent
  }
  return out
}

function countNodes(runDir) {
  try {
    return fs.readdirSync(path.join(runDir, "nodes")).length
  } catch {
    return 0
  }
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

export function formatResult(rec, runDir = null) {
  const lines = [`[subagent ${rec.id} · ${rec.role} · ${rec.profile} · attempt ${rec.attempt}${rec.retryOf ? ` (retry of ${rec.retryOf})` : ""}${rec.specialist ? ` · specialist ${rec.specialist}` : ""}${rec.subtask ? ` · subtask ${rec.subtask.index}/${rec.subtask.of}` : ""}]`, `verdict: ${rec.verdict}`]
  if (rec.shapeShort) lines.push(`fixed shape: it created only ${rec.shapeShort.made} of the required ${rec.shapeShort.required} subtasks`)
  if (rec.verdict === "error") lines.push(`error: ${rec.error}`)
  else {
    lines.push(`self-report: ${rec.selfStatus}${rec.reason ? ` (${rec.reason})` : ""}`)
    if (rec.assumptions?.length) lines.push(`assumptions: ${rec.assumptions.join("; ")}`)
    if (rec.check) lines.push(`checker (${rec.check.by}): ${rec.check.verdict}${rec.check.confidence != null ? `, confidence ${rec.check.confidence.toFixed(2)}` : ""}${rec.check.reason ? ` (${rec.check.reason})` : ""}`)
  }
  // one level further down: what a sub-orchestrator created
  if (runDir && rec.role === "orchestrator") {
    const kids = readNodes(runDir).filter((n) => n.parent === rec.id)
    if (kids.length) {
      lines.push(`its subagents (${kids.length}):`)
      for (const k of kids) {
        const goal = (k.label || k.briefFields?.goal || k.brief || "").split("\n")[0].slice(0, 120)
        const why = k.verdict === "error" ? ` (${String(k.error ?? "").slice(0, 100)})` : k.selfStatus === "blocked" || k.selfStatus === "too_big" ? ` (${k.selfStatus}: ${String(k.reason ?? "").slice(0, 100)})` : ""
        lines.push(`  - ${k.id} ${k.role} · ${k.profile}${k.profileChosen ? " (picked)" : ""}${k.retryOf ? ` · retry of ${k.retryOf}` : ""} · ${k.verdict ?? k.status}${why} · ${goal}`)
      }
    }
  }
  if (rec.output) lines.push("--- output ---", rec.output)
  return lines.join("\n")
}
