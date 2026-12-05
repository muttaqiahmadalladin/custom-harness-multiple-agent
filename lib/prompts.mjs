// Everything the harness says to a model: role system prompts, the brief
// template, the per-run instructions, and the status-line protocol.
// Kept in one place so every runtime and model gets identical wording.

import { childOptions, specOf, shapeAt } from "./config.mjs"

export const ORCHESTRATOR_SYSTEM = `You are an orchestrator in a tree of sandboxed agents. You receive one brief. You do not know why it was assigned or what larger goal it serves; do exactly what it asks.

Your only way to get work done is the delegate tool. Write each subagent a complete, self-contained brief, because it can see nothing but what you write. Review every result you get back, push back (re-brief or re-split) when a result is not good enough, and merge the good results into one coherent answer.`

export const LEAF_SYSTEM = `You are a worker in a tree of sandboxed agents. You receive one brief. You do not know why it was assigned or what larger goal it serves; do exactly what it asks, yourself. Your working folder is private to you and starts empty.`

/** Render a structured brief (from the delegate tool) as the text the child sees. */
export function renderBrief(b) {
  const sec = (h, v) => (v && String(v).trim() ? `## ${h}\n${String(v).trim()}\n` : "")
  const fmt = [b.output_format, b.max_words ? `At most ${b.max_words} words.` : ""].filter(Boolean).join("\n")
  return [sec("Goal", b.goal), sec("Inputs", b.inputs), sec("Constraints", b.constraints), sec("Output format", fmt), sec("Done when", b.done_criteria)]
    .filter(Boolean)
    .join("\n")
    .trim()
}

export const STATUS_RULES = `End your reply with exactly one status line, after your answer:
<status>{"status": "success" | "blocked" | "too_big", "reason": "<one sentence>", "assumptions": ["<assumption>", ...]}</status>
- success: you completed the brief.
- blocked: you could not, because something in the brief is missing, contradictory or impossible. Say exactly what you need.
- too_big: the task should be split before anyone attempts it. Say how you would split it.
List any assumptions you made in "assumptions" (empty list if none).`

/** Layout of the whole tree: which models run at each depth, and what parents may pick. */
export function treeLayout(cfg) {
  const D = cfg.limits.maxDepth
  const rows = []
  if (cfg.shape) {
    // fixed shape: every count is known in advance
    let width = 1
    for (let d = 0; d <= D; d++) {
      const role = d === D ? "leaf" : "orchestrator"
      const { default: def, options } = childOptions(cfg, role, d)
      const alt = d > 0 ? options.filter((x) => x !== def) : []
      const who = d === 0 ? `root, ${role === "leaf" ? "does the task itself" : "orchestrator"}` : `${width} ${role === "leaf" ? (width === 1 ? "leaf" : "leaves") : width === 1 ? "orchestrator" : "orchestrators"}`
      const next = shapeAt(cfg, d)
      const split = next ? `, each splits its task into exactly ${next.count} ${next.kind === "leaf" ? "leaves" : "orchestrators"}` : ""
      rows.push(`  depth ${d}: ${who} on ${def}${alt.length ? ` (or ${alt.join(", ")})` : ""}${d === 0 ? split.replace(", each splits its", ", splits the") : split}`)
      if (next) width *= next.count
    }
    return rows.join("\n")
  }
  for (let d = 0; d <= D; d++) {
    const parts = []
    const kinds = d === 0 ? [D === 0 ? "leaf" : "orchestrator"] : d === D ? ["leaf"] : cfg.policy === "always" ? ["orchestrator"] : ["orchestrator", "leaf"]
    for (const role of kinds) {
      const { default: def, options } = childOptions(cfg, role, d)
      const alt = d > 0 ? options.filter((x) => x !== def) : []
      parts.push(`${role === "leaf" ? "leaves" : "orchestrators"}: ${def}${alt.length ? ` (or ${alt.join(", ")})` : ""}`)
    }
    rows.push(`  depth ${d}${d === 0 ? " (root)" : ""}: ${parts.join("; ")}`)
  }
  return rows.join("\n")
}

/**
 * The padding above every brief: where this agent sits in the tree and,
 * depending on cfg.padding.lineage, what the work above it is for.
 * ctx: { id, depth, role, lineage: [{ id, role, profile, goal, brief }] (root first, ends at the parent), usedNodes }
 */
export function contextHeader(cfg, ctx) {
  const pad = cfg.padding ?? { architecture: true, lineage: "goals" }
  const { id, depth, role, lineage = [] } = ctx
  const out = []
  if (pad.architecture) {
    const L = cfg.limits
    const parent = lineage.at(-1)
    out.push(`# Where you are`, ``)
    out.push(`You are agent ${id}, ${role === "orchestrator" ? "an orchestrator" : "a worker (leaf)"} at depth ${depth} of max ${L.maxDepth}, in a tree of sandboxed agents. Ids show the path: 0.2.1 is the 1st subagent of 0.2, which is the 2nd subagent of the root 0.`)
    if (parent && cfg.shape && ctx.subtask) out.push(`You are subtask ${ctx.subtask.index} of ${ctx.subtask.of} that agent ${parent.id} split its task into. The other ${ctx.subtask.of - 1} subtask(s) are handled by other agents in parallel, so do only your own part.`)
    if (parent) out.push(`Your brief was written by agent ${parent.id} (orchestrator, ${parent.profile}). Your answer goes back only to it; it checks your result, may send the task back with more detail, and merges it with its other subagents' results.`)
    else out.push(`You are the root: your brief is the user's request, and your answer is the final result.`)
    out.push(``, `Tree layout (models by depth):`, treeLayout(cfg))
    if (cfg.shape) out.push(``, `Fixed shape (decided by the harness, not by the models): ${cfg.shape.join(" × ")}. ${L.maxAttempts} attempt(s) per subtask; ${L.nodeTimeoutSec}s of own work per agent.`)
    else out.push(``, `Budget: ${L.maxNodes} agents in the whole run${ctx.usedNodes != null ? ` (${ctx.usedNodes} created so far)` : ""}; up to ${L.maxDelegations} delegate calls per orchestrator; ${L.maxAttempts} attempt(s) per subtask; ${L.nodeTimeoutSec}s of own work per agent.`)
  }
  if (pad.lineage !== "none" && lineage.length) {
    out.push(``, `# What the work above you is for`, ``, `For context only. Do just your own brief; don't do your parent's or the root's job.`)
    lineage.forEach((a, i) => out.push(`- ${i === 0 ? "root" : `agent ${a.id}`}${i === lineage.length - 1 ? " (your parent)" : ""}: ${a.goal}`))
    const parent = lineage.at(-1)
    if (pad.lineage === "briefs" && parent?.brief) out.push(``, `Your parent's full brief:`, ``, parent.brief.split("\n").map((l) => "> " + l).join("\n"))
  }
  return out.length ? out.join("\n") + "\n\n" : ""
}

export function orchestratorPrompt(brief, cfg, depth, ctx = null) {
  const L = cfg.limits
  const childDepth = depth + 1
  const childCanOrchestrate = childDepth < L.maxDepth
  const fixed = shapeAt(cfg, depth)
  const kindRule = fixed
    ? `Fixed shape: split your brief into EXACTLY ${fixed.count} subtask${fixed.count === 1 ? "" : "s"}, every one of kind "${fixed.kind}". Not more, not fewer: the harness refuses a ${fixed.count + 1}${ord(fixed.count + 1)} subtask, and an orchestrator that creates fewer than ${fixed.count} is marked not_success.${fixed.kind === "orchestrator" ? ` Each of your subagents will in turn split its subtask into exactly ${shapeAt(cfg, childDepth).count}.` : ""}
- Make the ${fixed.count} subtasks independent: each one complete on its own, none needing another's result, no overlap between them, and together covering the whole brief. Delegate all ${fixed.count} in one turn so they run in parallel.${fixed.count === 1 ? " (With exactly 1 subtask, hand over the whole brief, rewritten as a self-contained brief.)" : ""}
- Retries (retry_of) don't count toward the ${fixed.count}; each subtask may be attempted at most ${L.maxAttempts} time(s).`
    : !childCanOrchestrate
    ? `Subagents you create are at the maximum depth, so they can only be kind "leaf".`
    : cfg.policy === "always"
      ? `Policy: every subagent you create must be kind "orchestrator" (it will split further). Leaves only appear at depth ${L.maxDepth}.`
      : `Use kind "leaf" when one worker can do the subtask in one go. Use kind "orchestrator" only when the subtask itself needs splitting.`
  return `${ctx ? contextHeader(cfg, { ...ctx, depth, role: "orchestrator" }) : ""}# Brief

${brief.trim()}

# Your role: orchestrator (depth ${depth} of max ${L.maxDepth})

You coordinate. You never do the substantive work yourself: you split the brief into subtasks, hand each to a subagent with the \`delegate\` tool, check what comes back, and merge.

Rules:
- Every subagent is sandboxed. It sees ONLY the brief you write: goal, inputs, constraints, output format, done criteria. It does not see this brief, your other subagents or this conversation. Put every fact it needs in "inputs".
- ${kindRule}
- Set max_words on every subtask so results stay small and cheap.
${fixed ? "" : `- You may make at most ${L.maxDelegations} delegate calls (retries included). The whole run allows ${L.maxNodes} agents.\n`}- Delegate calls you make in the same turn run in parallel. If one subtask needs another's result, wait for it and pass the result in "inputs".
- When a subagent was itself an orchestrator, its result also lists its own subagents (model, verdict, goal, push-backs), so you can see one level further down.
- Each result comes back with a verdict (success / not_success / error), the subagent's own status (success / blocked / too_big) and the checker's opinion.
  On not_success or error you can: re-brief it with what was missing (set retry_of to its id), ${fixed ? "" : `re-split it (kind "orchestrator", retry_of), `}or accept the gap and say so. Each subtask may be attempted at most ${L.maxAttempts} times.
- When you have the results, write the final answer by merging them: combine, order, de-duplicate, resolve conflicts. Do not add new substantive work.

${fixed ? subagentModels(cfg, childDepth, fixed.kind === "leaf", fixed.kind === "orchestrator") : subagentModels(cfg, childDepth, childCanOrchestrate && cfg.policy !== "always", childCanOrchestrate)}

${STATUS_RULES}`
}

const ord = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th")

function describeProfile(cfg, name) {
  const p = cfg.profiles[name] ?? {}
  const bits = [p.note || specOf(p)]
  if (p.price) bits.push(`$${p.price.input}/$${p.price.output} per 1M tokens`)
  if (p.tools === "none") bits.push("no tools")
  return bits.join("; ")
}

/** Tell the orchestrator exactly which models its children will run on, and which it may choose. */
function subagentModels(cfg, childDepth, leafAllowed, orchAllowed) {
  const out = [`# Subagent models (your subagents run at depth ${childDepth})`, ""]
  let choice = false
  for (const [role, allowed] of [["leaf", leafAllowed || !orchAllowed], ["orchestrator", orchAllowed]]) {
    if (!allowed) continue
    const { default: def, options } = childOptions(cfg, role, childDepth)
    out.push(`- kind "${role}" runs on \`${def}\` by default: ${describeProfile(cfg, def)}`)
    const others = options.filter((x) => x !== def)
    if (others.length) {
      choice = true
      out.push(`  You may instead pick one of these with "profile":`)
      for (const o of others) out.push(`  - \`${o}\`: ${describeProfile(cfg, o)}`)
    }
  }
  out.push("", choice ? `Pick the model per subtask: a cheaper or faster one for simple work, a stronger one for hard work. Omit "profile" to use the default.` : `You can't change these models; don't set "profile".`)
  return out.join("\n")
}

export function leafPrompt(brief, cfg = null, depth = 0, ctx = null) {
  return `${ctx && cfg ? contextHeader(cfg, { ...ctx, depth, role: "leaf" }) : ""}# Brief

${brief.trim()}

# Your role: worker

Do this task yourself, exactly as briefed, within the output format and length. You cannot ask questions: if something is unclear, make a reasonable assumption and list it, or report blocked if you truly cannot proceed.

${STATUS_RULES}`
}

/** Pull the trailing <status>{...}</status> block out of an answer. */
export function parseStatus(text) {
  if (!text) return { output: text, selfStatus: "unreported", reason: null, assumptions: [] }
  const re = /<status>\s*([\s\S]*?)\s*<\/status>/gi
  let m
  let last = null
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
