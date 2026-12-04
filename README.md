# Tree harness

An agent/sub-agent harness built on [OpenCode](https://opencode.ai). Every node in the tree is its own `opencode run` process. A node either does its task itself or splits it, hands the pieces to children with the `spawn` tool, and combines what they return.

- **Parents know their children's tasks; children never see their parent's task.** The only thing passed down is the task string the parent writes. The only thing passed up is the child's final answer.
- **Every limit is a global setting:** `maxDepth`, `maxChildren` per node, `maxNodes` for the whole run, a per-agent timeout and a whole-run time limit. The `spawn` tool enforces these limits itself, not just the prompt. Nodes at `maxDepth` run as the `tree-leaf` agent, which doesn't have the tool at all.
- **Each depth can use a different model and reasoning level.** `levels[d]` is the `{model, variant}` used at depth `d`, and the last entry repeats for deeper levels. This is how you run high→low, low→high, uniform or mixed-model trees.
- **Two delegation policies:** `auto` (each node decides whether splitting helps) and `always` (each node must split until it reaches `maxDepth`).

## Web UI

```bash
node server.mjs          # then open http://localhost:4317
```

- **New run:** type the prompt, pick a preset or set a model and reasoning level for each depth, set the tree limits and the delegation policy, then press ⌘/Ctrl+Enter.
- **Live tree:** each agent appears as a card when it starts. A card shows its id, status, model:reasoning (colored by depth), time and output tokens. Edges animate while a child is running. Drag the background to pan.
- **Click an agent** to see the exact task its parent gave it, its output, its subagents, and an activity timeline: messages, tool calls, and every `spawn` with the task sent and the answer that came back.
- **Stop** ends the whole tree. **Edit & rerun** copies the prompt and settings back into the composer. **Final output** shows the root's answer.

The UI and the CLI share the same `runs/` folder, so CLI runs show up in the UI too.

## CLI

```bash
node harness.mjs presets                                   # list presets
node harness.mjs run "your task"                           # defaults from harness.config.json
node harness.mjs run --task-file tasks/energy-briefing.md --preset low-to-high --max-depth 2
node harness.mjs run "task" --levels "opencode/flint-40b-free:max,opencode/big-pickle" --policy always
node harness.mjs sweep --task-file tasks/energy-briefing.md --presets high-to-low,low-to-high,uniform-high --repeat 2
node harness.mjs show latest
```

`--max-depth 0` gives a single agent with no delegation, which works as a baseline.

## What a run saves

Each run is saved to `runs/<time>-<preset>-d<depth>-<policy>/`:

| file | contents |
|---|---|
| `config.json` | the resolved settings used for this run |
| `task.md`, `output.md` | the root task and the final answer |
| `tree.txt` | the tree: each node's model:variant, time, tokens and task |
| `summary.json` | totals, plus agents / tokens / time per depth |
| `nodes/<id>/node.json` | one node: its task, output, model, variant, tokens, cost, tool calls, status |
| `nodes/<id>/events.jsonl` | OpenCode's raw event stream for that node |
| `workspace/` | a working folder shared by all nodes in the run |

Node ids show where a node sits in the tree: `0` is the root, `0.2` is its second child, `0.2.1` is that child's first child.

## Files

- `harness.config.json`: default limits, policy and presets. Add your own presets here.
- `server.mjs`, `ui/index.html`: the web UI (no dependencies).
- `lib/run.mjs`: creates and runs a run, writes summaries, lists runs.
- `lib/tree.mjs`: runs a node, builds its prompt, enforces the limits, records the node.
- `.opencode/tool/spawn.ts`: the `spawn` tool that nodes call.
- `.opencode/agent/tree-node.md`, `tree-leaf.md`: the system prompts and permissions for nodes. Bash and OpenCode's built-in `task` subagents are turned off.

## Notes

- **Timeouts:** `nodeTimeoutSec` counts only an agent's own working time. Time spent waiting on subagents doesn't count, so a parent isn't killed for having slow children. `runTimeoutSec` is a wall-clock limit for the whole tree.
- **Context leaks through the task text:** children never get the parent's task, but parents often paste context into the briefs they write (for example "You are helping plan a trip to Lisbon…"). That's the parent's choice, and you can see it in each agent's "Task it was given".

- The default presets use OpenCode's free models, because the OpenCode balance on this account is empty. To use paid models, put `anthropic/...`, `openai/...` or `azure/...` models in the presets once those providers are signed in (`opencode auth login -p anthropic`).
- `node harness.mjs show` lists a node's `spawn` count as the number of times it called the tool. That count includes calls refused by a limit.
