import { tool } from "@opencode-ai/plugin"
// @ts-ignore - plain JS module shared with the CLI
import { spawnChild } from "../../lib/tree.mjs"

export default tool({
  description:
    "Delegate a subtask to a new subagent and get back its final answer. " +
    "The subagent sees ONLY the `task` text: write it as a complete, self-contained brief. " +
    "Call it several times in one turn to run subagents in parallel.",
  args: {
    task: tool.schema.string().describe("Complete, self-contained instructions for the subagent, including all inputs and the output format you want back."),
    label: tool.schema.string().optional().describe("Short name for this subtask, for the run log."),
  },
  async execute(args, ctx) {
    return await spawnChild({ task: args.task, label: args.label ?? null, abort: ctx.abort })
  },
})
