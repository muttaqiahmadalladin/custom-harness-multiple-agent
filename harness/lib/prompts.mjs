// Everything the harness says to a model. Kept in one place so every runtime and
// model gets identical wording.
//
// Each agent gets two texts:
//   system prompt  who it is and how this run works: its role, how the system works
//                  (orchestrators), its assignment and budget (position in the tree,
//                  how many subagents it must or may create, models below it,
//                  specialized agents, merge step), its specialty, the user's special
//                  requirements, and the status-line protocol. Built by systemPrompt().
//   first message  the task: what the work above it is for (lineage) and its brief.
//                  Built by userPrompt().

import { childOptions, specOf, shapeAt, userSystemFor } from "./config.mjs"

const ROLE_INTRO = {
  orchestrator: `You are an orchestrator in a tree of sandboxed agents. You receive one brief and do exactly what it asks, but you never do the substantive work yourself: your only way to get work done is the delegate tool. Split the brief into subtasks, write each subagent a complete, self-contained brief (it can see nothing but what you write), review every result, push back when a result is not good enough, and get the results combined into one answer.`,
  leaf: `You are a worker in a tree of sandboxed agents. You receive one brief and do exactly what it asks, yourself. Your working folder is private to you and starts empty.`,
  merger: `You are a merger in a tree of sandboxed agents. An orchestrator split a task into subtasks, other agents did them, and you combine their results into the one answer to that task. You do the combining yourself, in one go: no tools, no new research, no new substantive work.`,
}
// kept for anything that wants the bare role text
export const ORCHESTRATOR_SYSTEM = ROLE_INTRO.orchestrator
export const LEAF_SYSTEM = ROLE_INTRO.leaf
export const MERGER_SYSTEM = ROLE_INTRO.merger

/** How the system works, for orchestrators (part of the architecture padding). */
export const ORCHESTRATOR_GUIDE = `# How this system works

- It is a tree of agents. The root (depth 0) gets the user's request. Orchestrators split work and get results combined; leaves (workers) do the actual work. Specialized agents are leaves with extra instructions for one kind of work.
- Every agent runs in its own sandbox: a private, empty folder and a fresh context. A subagent sees only the brief you write (plus its own system prompt and the one-line goals above it). It never sees your brief, your other subagents or this conversation. Put every fact, number, name, audience and format it needs in "inputs" and "constraints".
- You talk to subagents only through the delegate tool: one call = one subagent with one brief. Calls in the same turn run in parallel. Each answer comes back to you alone, as the tool result.
- Every result carries a verdict: success, not_success or error. It combines the subagent's own status line (success / blocked / too_big) with an independent checker that compares the output to the brief you wrote. So write "done_criteria" that are concrete and checkable: the checker holds the result to exactly what you asked, no more.
- Push-back is normal. A blocked or not_success result says what was missing: re-brief that subtask with it (retry_of = its id), split it differently, or accept the gap and say so. Attempts per subtask are limited.
- Good splits are independent: each subtask complete on its own, no overlap, none waiting on another, together covering your whole brief. If one part truly needs another's result, run them in order and pass the result in "inputs".
- The harness enforces the limits below and refuses delegations that break them.`

/** Render a structured brief (from the delegate tool) as the text the child sees. */
export function renderBrief(b) {
  const sec = (h, v) => (v && String(v).trim() ? `## ${h}\n${String(v).trim()}\n` : "")
  const fmt = [b.output_format, b.max_words ? `At most ${b.max_words} words.` : ""].filter(Boolean).join("\n")
  return [sec("Goal", b.goal), sec("Inputs", b.inputs), sec("Constraints", b.constraints), sec("Output format", fmt), sec("Done when", b.done_criteria)]
    .filter(Boolean)
    .join("\n")
    .trim()
}

export const STATUS_RULES = `# Status line

End your reply with exactly one status line, after your answer:
<status>{"status": "success" | "blocked" | "too_big", "reason": "<one sentence>", "assumptions": ["<assumption>", ...]}</status>
- success: you completed the brief.
- blocked: you could not, because something in the brief is missing, contradictory or impossible. Say exactly what you need.
- too_big: the task should be split before anyone attempts it. Say how you would split it.
List any assumptions you made in "assumptions" (empty list if none).`

const ord = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th")
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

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

// ---------- system prompt ----------

/**
 * The whole system prompt for one agent.
 * ctx: { id, depth, lineage: [{ id, role, profile, goal, brief }] (root first, ends at the parent),
 *        usedNodes, subtask: { index, of }, specialist: { name, description, instructions } }
 */
export function systemPrompt(cfg, role, ctx = {}) {
  const pad = cfg.padding ?? { architecture: true }
  const parts = [ROLE_INTRO[role] ?? ROLE_INTRO.leaf]
  if (role === "orchestrator" && pad.architecture) parts.push(ORCHESTRATOR_GUIDE)
  if (pad.architecture) parts.push(assignment(cfg, role, ctx))
  if (role === "orchestrator") parts.push(orchestratorRules(cfg, ctx.depth ?? 0))
  else if (role === "merger") parts.push(MERGER_RULES)
  else parts.push(LEAF_RULES)
  if (ctx.specialist) parts.push(`# Your specialty: ${ctx.specialist.name}\n\n${ctx.specialist.description ? ctx.specialist.description + "\n\n" : ""}${ctx.specialist.instructions ?? ""}`.trim())
  const req = userSystemFor(cfg, role)
  if (req) parts.push(`# Special requirements from the user who runs this tree\n\nThese apply to everything you do and override the defaults above where they conflict.\n\n${req}`)
  parts.push(STATUS_RULES)
  return parts.join("\n\n")
}

/** Where the agent sits, who it answers to, what it must create, and its budget. */
function assignment(cfg, role, ctx) {
  const L = cfg.limits
  const { id = "0", depth = 0, lineage = [], subtask } = ctx
  const parent = lineage.at(-1)
  const what = role === "orchestrator" ? "an orchestrator" : role === "merger" ? "a merger (you combine your parent's subtask results)" : ctx.specialist ? `a specialized worker (${ctx.specialist.name})` : "a worker (leaf)"
  const out = [`# Your assignment in this run`, ``]
  out.push(`- You are agent ${id}, ${what}, at depth ${depth} of max ${L.maxDepth}. Ids show the path: 0.2.1 is the 1st subagent of 0.2, which is the 2nd subagent of the root 0.`)
  if (parent) out.push(`- Your brief was written by agent ${parent.id} (orchestrator, ${parent.profile}). Your answer goes back only to it; it checks your result, may send the task back with more detail, and combines it with its other subagents' results.`)
  else out.push(`- You are the root: your brief is the user's request, and your answer is the final result.`)
  if (parent && subtask && role !== "merger") out.push(`- You are subtask ${subtask.index} of ${subtask.of} that agent ${parent.id} split its task into. The other ${plural(subtask.of - 1, "subtask is", "subtasks are")} handled by other agents in parallel, so do only your own part.`)

  if (role === "orchestrator") {
    const fixed = shapeAt(cfg, depth)
    const childDepth = depth + 1
    if (fixed) out.push(`- You must delegate to EXACTLY ${plural(fixed.count, "subagent", "subagents")}, all of kind "${fixed.kind}"${fixed.kind === "orchestrator" ? `, each of which will in turn split its subtask into exactly ${shapeAt(cfg, childDepth).count}` : ""}. Retries don't count toward the ${fixed.count}.`)
    else if (childDepth >= L.maxDepth) out.push(`- You may make up to ${plural(L.maxDelegations, "delegate call", "delegate calls")} (retries included). Your subagents are at the maximum depth, so they are all leaves.`)
    else out.push(`- You may make up to ${plural(L.maxDelegations, "delegate call", "delegate calls")} (retries included), each ${cfg.policy === "always" ? "an orchestrator (policy: always split further until the last depth)" : "a leaf or an orchestrator"}.`)
    if (cfg.merge === "agent") out.push(`- Plus one merge agent (and its retries) to combine the results.`)
  }
  const used = ctx.usedNodes != null ? ` (${ctx.usedNodes} created so far)` : ""
  out.push(`- Budget: ${L.maxNodes} agents in the whole run${used}; ${plural(L.maxAttempts, "attempt", "attempts")} per subtask; ${L.nodeTimeoutSec}s of your own working time${role === "orchestrator" ? " (time spent waiting on subagents doesn't count)" : ""}.`)
  if (cfg.shape) out.push(`- Fixed shape (decided by the harness, not by the models): ${cfg.shape.join(" × ") || "root only"}.`)
  out.push(``, `Tree layout (models by depth):`, treeLayout(cfg))
  return out.join("\n")
}

function orchestratorRules(cfg, depth) {
  const L = cfg.limits
  const childDepth = depth + 1
  const childCanOrchestrate = childDepth < L.maxDepth
  const fixed = shapeAt(cfg, depth)
  const kindRule = fixed
    ? `Fixed shape: split your brief into EXACTLY ${plural(fixed.count, "subtask", "subtasks")}, every one of kind "${fixed.kind}". Not more, not fewer: the harness refuses a ${fixed.count + 1}${ord(fixed.count + 1)} subtask, and an orchestrator that creates fewer than ${fixed.count} is marked not_success.
- Make the ${fixed.count} subtasks independent: each complete on its own, none needing another's result, no overlap, together covering the whole brief. Delegate all ${fixed.count} in one turn so they run in parallel.${fixed.count === 1 ? " (With exactly 1 subtask, hand over the whole brief, rewritten as a self-contained brief.)" : ""}
- Retries (retry_of) don't count toward the ${fixed.count}; each subtask may be attempted at most ${L.maxAttempts} time(s).`
    : !childCanOrchestrate
      ? `Subagents you create are at the maximum depth, so they can only be kind "leaf".`
      : cfg.policy === "always"
        ? `Policy: every subagent you create must be kind "orchestrator" (it will split further). Leaves only appear at depth ${L.maxDepth}.`
        : `Use kind "leaf" when one worker can do the subtask in one go. Use kind "orchestrator" only when the subtask itself needs splitting.`
  const leavesBelow = fixed ? fixed.kind === "leaf" : !(childCanOrchestrate && cfg.policy === "always")
  const rules = `# How to delegate

- Every subagent is sandboxed. It sees ONLY the brief you write: goal, inputs, constraints, output format, done criteria. Put every fact it needs in "inputs".
- ${kindRule}
- Set max_words on every subtask so results stay small and cheap.
${fixed ? "" : `- At most ${L.maxDelegations} delegate calls (retries included). The whole run allows ${L.maxNodes} agents.\n`}- Delegate calls you make in the same turn run in parallel. If one subtask needs another's result, wait for it and pass the result in "inputs".
- When a subagent was itself an orchestrator, its result also lists its own subagents (model, verdict, goal, push-backs), so you can see one level further down.
- Each result comes back with a verdict (success / not_success / error), the subagent's own status and the checker's opinion. On not_success or error: re-brief it with what was missing (retry_of = its id), ${fixed ? "" : `re-split it (kind "orchestrator", retry_of), `}or accept the gap and say so. At most ${L.maxAttempts} attempts per subtask.
${cfg.merge === "agent" ? `- Combining (the reverse pass): when every subtask has returned, call delegate once with kind "merge". A fresh agent on your own model combines the results; the harness gives it your brief and every subtask's latest result, so don't copy results into it. Write goal (the final answer it must produce), output_format, max_words and done_criteria for that final answer, and put merge instructions in "inputs" (order, conflicts to resolve, gaps to state). Check its result like any other and retry it (retry_of) if it falls short. Then reply with just <merged/> and your status line: the harness puts the merge agent's answer in place of <merged/>, so you don't repeat it. This is the default, even when the results are short: merge yourself only if the merge agent fails on every attempt.
- Whoever merges: combine, order, de-duplicate and resolve conflicts. No new substantive work, and no claims your subagents didn't support.` : `- When you have the results, write the final answer by merging them: combine, order, de-duplicate, resolve conflicts. No new substantive work, and no claims your subagents didn't support.`}`
  const models = fixed ? subagentModels(cfg, childDepth, fixed.kind === "leaf", fixed.kind === "orchestrator") : subagentModels(cfg, childDepth, childCanOrchestrate && cfg.policy !== "always", childCanOrchestrate)
  const specs = leavesBelow ? specialistsSection(cfg) : ""
  return [rules, models, specs].filter(Boolean).join("\n\n")
}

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

/** The specialized agents an orchestrator can hand a leaf subtask to. */
function specialistsSection(cfg) {
  const list = Object.entries(cfg.specialists ?? {})
  if (!list.length) return ""
  const out = [`# Specialized agents`, ``, `Besides plain workers, you can hand a leaf subtask to one of these specialists by setting delegate's "agent" to its name. A specialist gets your brief plus its own standing instructions. Use one when a subtask fits its specialty; otherwise leave "agent" out for a plain worker.`, ``]
  for (const [name, s] of list) out.push(`- \`${name}\`${s.profile ? ` (runs on ${s.profile})` : ""}: ${s.description || "(no description)"}`)
  return out.join("\n")
}

const LEAF_RULES = `# How to work

Do your brief yourself, exactly as written, within its output format and length. You cannot ask questions: if something is unclear, make a reasonable assumption and list it, or report blocked if you truly cannot proceed. Never invent facts, numbers or sources; if you could not get something, say so.`

const MERGER_RULES = `# How to merge

Combine the results in your brief into the one answer it asks for, in its output format and length.
- Use only what the results contain. Combine, order, de-duplicate, and resolve conflicts (say which source you followed, or give both when you can't tell).
- Where a result is missing, failed or weak, say what is missing rather than filling it in yourself.
- Don't mention the agents, subtasks or this process unless the brief asks for it: write the answer itself.`

// ---------- first message ----------

/** The task: what the work above the agent is for (lineage padding), then its brief. */
export function userPrompt(brief, cfg, role, ctx = {}) {
  const pad = cfg?.padding ?? { lineage: "goals" }
  const lineage = ctx.lineage ?? []
  const out = []
  if (pad.lineage !== "none" && lineage.length) {
    out.push(`# What the work above you is for`, ``, `For context only. Do just your own brief; don't do your parent's or the root's job.`)
    lineage.forEach((a, i) => out.push(`- ${i === 0 ? "root" : `agent ${a.id}`}${i === lineage.length - 1 ? " (your parent)" : ""}: ${a.goal}`))
    const parent = lineage.at(-1)
    if (pad.lineage === "briefs" && parent?.brief) out.push(``, `Your parent's full brief:`, ``, parent.brief.split("\n").map((l) => "> " + l).join("\n"))
    out.push(``)
  }
  out.push(`# Brief`, ``, brief.trim(), ``)
  out.push(role === "orchestrator" ? `Work through the delegate tool as your instructions say, and end with your status line.` : `End your reply with the <status> line described in your instructions.`)
  return out.join("\n")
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
