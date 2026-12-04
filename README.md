# Tree harness

A multi-agent tree harness on [OpenCode](https://opencode.ai) and Claude Code.

**Orchestrators** split a task, hand pieces to sandboxed subagents, review what comes back, push weak results back down, and merge. **Leaves** do the actual work, each in its own empty folder, seeing nothing but the brief their parent wrote. Every result comes back as **success**, **not success**, or **error**, judged by the agent itself plus an independent checker ([TypeSafe Jev](https://docs.typesafe.ai) or a cheap LLM).

The design is in [docs/V2.md](docs/V2.md). V1 (free-form `spawn`, models per depth) is tagged `v1`.

## Setup

```bash
npm install -g opencode-ai @anthropic-ai/claude-code   # the two agent runtimes
opencode auth login                                     # OpenCode Zen / other providers (GLM, Opus, GPT… via OpenCode)
claude auth login                                       # Claude Code profiles (cc-*) use your Claude login
cp .env.example .env                                    # then set TYPESAFE_API_KEY for the Jev checker
```

Node 22+ is needed. There are no npm dependencies of its own.

## Web UI

```bash
node server.mjs      # http://localhost:4317
```

- **Compose:** pick a preset, or choose the orchestrator, leaf and checker profiles yourself. You can override models for specific depths and add custom profiles for any model. Set the limits (depth, delegations, agents, attempts, timeouts) and the sub-orchestrator policy. The readiness chips show whether Jev and Claude Code are usable.
- **Watch:** the live tree shows ◆ orchestrators and ● leaves, each with its verdict, push-back tags (`blocked` / `too big`), retries (↻), checker result and confidence, and delegate count. Click an agent to see the exact brief it got, its self-report, the checker's call, its output, its sandbox, and every `delegate` call with the brief sent and the result returned.
- **Stop** kills the whole tree. **Edit & rerun** copies the settings back into the composer.

## CLI

```bash
node harness.mjs presets                    # glm-opus, glm-gpt, claude-all, claude-ultracode, mock, …
node harness.mjs profiles                   # every model profile and checker
node harness.mjs run "task" --preset glm-opus
node harness.mjs run --task-file tasks/energy-briefing.md --orchestrator glm --leaf opus-low-slim --checker jev --max-depth 2
node harness.mjs run "task" --preset mock   # no models: exercises the plumbing
node harness.mjs sweep --task-file tasks/energy-briefing.md --presets glm-opus,glm-gpt,claude-all --repeat 3
node harness.mjs show latest
```

## Presets

| preset | orchestrators | leaves | checker |
|---|---|---|---|
| `glm-opus` (default) | GLM 5.3 low | Opus 5.5 low, with tools | Jev |
| `glm-opus-slim` | GLM 5.3 low | Opus 5.5 low, no tools | Jev |
| `glm-sonnet` / `glm-gpt` | GLM 5.3 low | Sonnet 5.5 low / GPT-5.5 no reasoning | Jev |
| `glm-claude-code` | GLM 5.3 low | Claude Code Opus, low effort | Jev |
| `glm-ultracode` | GLM 5.3 low | Claude Code Opus, **Ultracode** | Jev |
| `glm-mixed-depth` | GLM, Kimi at depth 1 | Opus, Sonnet at depth 1 | Jev |
| `claude-all` | Claude Code Sonnet low | Claude Code Opus low | Jev, else Haiku |
| `claude-ultracode` | Claude Code Sonnet low | Claude Code Opus Ultracode | Jev, else Haiku |
| `claude-cheap` | Claude Code Haiku | Claude Code Haiku | Jev, else Haiku |
| `mock` | mock | mock | none |
| `free` | free OpenCode models | free OpenCode models | Jev, else free LLM |

`glm-*` and `opus-*` OpenCode profiles need OpenCode Zen balance. `cc-*` profiles use your Claude subscription.

## Run records

Each run is saved to `runs/<time>-<preset>-d<depth>-<policy>/`:

| file | contents |
|---|---|
| `config.json` | resolved settings, including the exact profiles used |
| `task.md`, `output.md` | your prompt and the root's merged answer |
| `tree.txt` | the tree with verdicts, self-reports and checker results |
| `summary.json` | verdict counts, push-backs, retries, tokens, and cost by role (orchestrator / leaf / checker) and by depth |
| `nodes/<id>/node.json` | one agent: brief, structured brief fields, role, profile, verdict, self-report, check, output, tokens, cost |
| `nodes/<id>/events.jsonl` | the raw event stream (OpenCode JSON or Claude Code stream-json) |
| `nodes/<id>/files/` | anything the agent wrote in its sandbox |

## Files

- `harness.config.json`: profiles, checkers, presets, default limits
- `lib/tree.mjs`: roles, briefs, prompts, status parsing, verdicts, `delegate`, limits
- `lib/backends.mjs`: the OpenCode / OpenCode slim / Claude Code / mock runners, with fail-fast on API errors
- `lib/checker.mjs`: the Jev and LLM checkers
- `lib/mcp-delegate.mjs`: the `delegate` tool as an MCP server, for Claude Code orchestrators
- `lib/run.mjs`: run lifecycle and summaries; `server.mjs` + `ui/index.html`: the web UI; `harness.mjs`: the CLI
- `opencode-config/`: the OpenCode agents (`tree-orchestrator`, `tree-leaf`, `tree-leaf-slim`) and the `delegate` tool
