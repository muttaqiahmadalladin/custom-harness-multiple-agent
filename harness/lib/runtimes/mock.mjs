// mock: no model at all. Exercises the whole harness: orchestrators split into
// parts and re-brief push-backs; some leaves push back on their first attempt.

import { childOptions, shapeAt } from "../config.mjs"

export default {
  name: "mock",
  label: "Mock (no model)",
  orchestrate: true,
  needsEndpoint: false,
  protocols: [],
  reasoning: ["default"],
  describe: "Canned answers and push-backs, to test the harness for free.",
  run,
  async ready() {
    return { ok: true, detail: "built in" }
  },
}

function run({ profile, role, prompt, rec, log, delegate, ctx }) {
  const ac = new AbortController()
  const sleep = (ms) =>
    new Promise((r, j) => {
      const t = setTimeout(r, ms)
      ac.signal.addEventListener("abort", () => (clearTimeout(t), j(new Error("killed"))))
    })
  const delay = profile.delayMs ?? 1500
  const goal = (prompt.match(/## Goal\n([\s\S]*?)(\n## |\n# )/) ?? prompt.match(/# Brief\n\n([\s\S]*?)\n# /) ?? [])[1]?.trim() ?? "the task"
  const hash = [...rec.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
  const status = (s, reason, assumptions = []) => `<status>${JSON.stringify({ status: s, reason, assumptions })}</status>`
  const say = (text) => {
    const tin = Math.ceil(prompt.length / 4)
    const tout = Math.ceil(text.length / 4)
    rec.tokens.input += tin
    rec.tokens.output += tout
    log.emit("text", { text })
    log.emit("step", { tokens: { input: tin, output: tout }, cost: 0, reason: "stop" })
    return { output: text, error: null }
  }

  const done = (async () => {
    try {
      await sleep(delay * (0.6 + (hash % 10) / 10))
      if (rec.role === "merger") {
        const n = (prompt.match(/### Result \d+ of \d+/g) ?? []).length
        return say(`**Merged answer** (${n} results combined)\n\n${goal.split("\n")[0].slice(0, 120)}\n${status("success", "Combined all results.")}`)
      }
      if (role === "leaf") {
        if (rec.attempt === 1 && hash % 4 === 0) return say(`I can't finish this as briefed.\n${status("blocked", "The brief does not say which audience or level of detail is wanted.")}`)
        return say(`**Result for:** ${goal.split("\n")[0].slice(0, 120)}\n\n- Mock finding A\n- Mock finding B\n${status("success", "Covered the goal.", rec.attempt > 1 ? ["Used the clarification from the retry brief."] : [])}`)
      }

      const { depth, cfg } = ctx
      const fixed = shapeAt(cfg, depth)
      const parts = fixed ? fixed.count : Math.min(3, cfg.limits.maxDelegations)
      const kind = fixed ? fixed.kind : depth + 1 < cfg.limits.maxDepth && depth === 0 ? "orchestrator" : "leaf"
      let n = 0
      const call = async (args) => {
        const id = `mock_${++n}`
        rec.toolCalls.delegate = (rec.toolCalls.delegate ?? 0) + 1
        log.emit("tool", { id, tool: "delegate", status: "running", input: args })
        const out = await delegate(args, ac.signal)
        log.emit("tool", { id, tool: "delegate", status: "completed", output: out })
        return out
      }
      const g = goal.split("\n")[0].slice(0, 160)
      // exercise model choice: spread the parts over the menu for that kind
      const { options } = childOptions(cfg, kind, depth + 1)
      const results = await Promise.all(
        Array.from({ length: parts }, (_, i) => call({ goal: `Part ${i + 1} of ${parts}: ${g}`, inputs: "Mock inputs.", output_format: "Bullet list.", done_criteria: "Two concrete findings.", max_words: 120, kind, label: `part ${i + 1}`, ...(options.length > 1 ? { profile: options[i % options.length] } : {}) })),
      )
      for (let i = 0; i < results.length; i++) {
        const m = results[i].match(/^\[subagent (\S+) /)
        if (m && /verdict: (not_success|error)/.test(results[i]) && cfg.limits.maxAttempts > 1)
          results[i] = await call({ goal: `Part ${i + 1} of ${parts}: ${g}`, inputs: "Clarification: general audience, short and concrete.", output_format: "Bullet list.", done_criteria: "Two concrete findings.", max_words: 120, kind: "leaf", retry_of: m[1], label: `part ${i + 1} (retry)` })
      }
      if (cfg.merge === "agent") {
        const m = await call({ kind: "merge", goal: `Combine the ${parts} parts into one answer to: ${g}`, output_format: "Short sections.", done_criteria: "Every part is represented.", max_words: 300, label: "merge" })
        if (/verdict: success/.test(m)) return say(`<merged/>\n${status(results.every((r) => /verdict: success/.test(r)) ? "success" : "blocked", "Merge agent combined the parts.")}`)
      }
      await sleep(delay / 2)
      const merged = results.map((r, i) => `### Part ${i + 1}\n${(r.split("--- output ---\n")[1] ?? r).replace(/<status>[\s\S]*?<\/status>/g, "").trim()}`).join("\n\n")
      const ok = results.every((r) => /verdict: success/.test(r))
      return say(`${merged}\n${status(ok ? "success" : "blocked", ok ? "All parts succeeded." : "Some parts could not be completed.")}`)
    } catch (e) {
      return { output: null, error: e.message === "killed" ? "killed" : `mock failed: ${e.message}` }
    }
  })()
  return { kill: () => ac.abort(), done }
}
