import { tool } from "@opencode-ai/plugin"
// @ts-ignore - plain JS module shared with the harness
import { delegateFromEnv } from "../../lib/tree.mjs"

const s = tool.schema

export default tool({
  description:
    "Hand one subtask to a new sandboxed subagent and get back its result with a verdict. " +
    "The subagent sees ONLY the brief you write here. Call several times in one turn to run subagents in parallel.",
  args: {
    goal: s.string().describe("What the subagent must produce. Self-contained."),
    inputs: s.string().optional().describe("Every fact, text or data it needs. It cannot see anything else."),
    constraints: s.string().optional().describe("Rules it must follow."),
    output_format: s.string().optional().describe("Exact shape of the answer you want back."),
    done_criteria: s.string().optional().describe("How to tell the result is good. The checker judges against this."),
    max_words: s.number().int().positive().optional().describe("Upper bound on the answer's length."),
    kind: s.enum(["leaf", "orchestrator", "merge"]).optional().describe('"leaf" does the work; "orchestrator" splits it further; "merge" (once your subtasks are done) has a fresh agent on your own model combine their results. Default leaf.'),
    agent: s.string().optional().describe("Name of a specialized agent (listed in your instructions) to do this subtask as a leaf. Omit for a plain worker."),
    profile: s.string().optional().describe("Model profile for this subagent, from the 'Subagent models' list in your instructions. Omit to use the default for that kind."),
    retry_of: s.string().optional().describe("Id of an earlier subagent whose subtask this re-attempts, e.g. 0.2"),
    label: s.string().optional().describe("Short name for the run log."),
  },
  async execute(args, ctx) {
    return await delegateFromEnv(args, ctx.abort)
  },
})
