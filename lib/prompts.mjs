// Everything the harness says to a model: role system prompts, the brief
// template, the per-run instructions, and the status-line protocol.
// Kept in one place so every runtime and model gets identical wording.

import { childOptions, specOf } from "./config.mjs"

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

export function orchestratorPrompt(brief, cfg, depth) {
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

${subagentModels(cfg, childDepth, childCanOrchestrate && cfg.policy !== "always", childCanOrchestrate)}

${STATUS_RULES}`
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

export function leafPrompt(brief) {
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
