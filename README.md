# Tree harness

A multi-agent tree harness. Agents run on [OpenCode](https://opencode.ai), Claude Code, Codex (your ChatGPT login), or the harness's own HTTP loop, against hosted or **local models** (Ollama, LM Studio, llama.cpp, vLLM, any OpenAI- or Anthropic-compatible server).

**Orchestrators** split a task, hand pieces to sandboxed subagents, review what comes back, push weak results back down, and merge. **Leaves** do the actual work, each in its own empty folder, seeing nothing but the brief their parent wrote. Every result comes back as **success**, **not success**, or **error**, judged by the agent itself plus an independent checker ([TypeSafe Jev](https://docs.typesafe.ai) or a cheap LLM).

The tree design (roles, briefs, push-back, verdicts) is in [docs/V2.md](docs/V2.md). The model layer (endpoints, runtimes, profiles, local models) is in [docs/V3.md](docs/V3.md). Earlier versions are tagged `v1` and `v2`.

**Endpoints** say where a model is served, **runtimes** say who runs the agent loop, and a **profile** picks one of each plus a model, reasoning level and tool set. Any runtime can use any endpoint that speaks its protocol, so you can mix them freely: a cloud GLM orchestrator over local Qwen leaves, Claude Code driving a local model through Ollama, and so on.

## Checking the paper's numbers

See the [STALA review manuscript](paper/depth-filter/main.pdf), [author checklist](followup/VERIFY.md)
and [offline evidence review](followup/verify/README.md).

    sh followup/reproduce.sh

The command replays archived experiments in temporary storage and checks selected claims,
manuscript tables and generated figures. It refreshes [the verification page](followup/verify/index.html)
only on success. Requires Node 24+, Python 3.10+, tar and approximately 500 MB of temporary storage.
No model calls or credentials are needed. The separate [anonymous reviewer archive](paper/depth-filter/supplementary.zip)
contains the experimental harness snapshot and projected records.

## Setup

```bash
npm install -g opencode-ai @anthropic-ai/claude-code   # the two agent runtimes
opencode auth login                                     # OpenCode Zen / other providers (GLM, Opus, GPT… via OpenCode)
claude auth login                                       # Claude Code profiles (cc-*) use your Claude login
npm install -g @openai/codex && codex login             # Codex profiles (codex-*) use your ChatGPT login
cp .env.example .env                                    # then set TYPESAFE_API_KEY for the Jev checker
```

For local models, run any of them and the harness finds it:

```bash
ollama serve && ollama pull qwen3:4b       # Ollama (localhost:11434)
# or LM Studio's server (:1234), llama.cpp `llama-server` (:8080), vLLM (:8000)
node harness.mjs endpoints                 # what each server is serving
```

Node 22+ is needed. There are no npm dependencies of its own. OpenCode and Claude Code are only needed for profiles that use them.

## Web UI

```bash
node server.mjs      # http://localhost:4317
node server.mjs --lan   # also reachable from other devices on your network / Tailscale
```

With `--lan` the server prints links like `http://<your-mac>.local:4317/?token=…`. Every request from another device needs that token (stored as `HARNESS_TOKEN` in `.env`, created on first start). Opening the link once sets a cookie for 30 days. Anyone with the link can start runs that spend your credits, so keep it private.

- **Compose:** pick a preset, or choose the orchestrator, leaf and checker profiles yourself. You can override models for specific depths and add custom profiles (runtime + endpoint + model + reasoning + tools). Set the limits (depth, delegations, agents, attempts, timeouts) and the sub-orchestrator policy. The readiness chips show which runtimes, endpoints and Jev are usable, and warnings flag models that aren't pulled, servers that are down, or models too big for this machine's RAM.
- **Context passed down:** brief only, + goals above (default), or + parent brief; whether agents are told where they sit in the tree; whether orchestrators see their grandchildren. Each agent's drawer shows the full prompt it received.
- **Tree plan:** a diagram of what runs at each depth (orchestrator and leaf models, per-depth overrides) and which extra models parents may pick, updated as you change settings.
- **Models orchestrators can choose:** add profiles to the leaf or sub-orchestrator menu. Every orchestrator is told the default model for its children and the menu, and picks per subtask with delegate's `profile`. Picked agents get a `picked` tag in the run tree.
- **Model servers:** every endpoint with its status and models. Click ◆ or ● on a model to make it the orchestrator or leaf. "+ Server" adds any URL (kept in your browser) and tests it.
- **Watch:** the live tree shows ◆ orchestrators and ● leaves, each with its verdict, push-back tags (`blocked` / `too big`), retries (↻), checker result and confidence, and delegate count. Click an agent to see the exact brief it got, its self-report, the checker's call, its output, its sandbox, and every `delegate` call with the brief sent and the result returned.
- **Stop** kills the whole tree. **Edit & rerun** copies the settings back into the composer.

## CLI

```bash
node harness.mjs presets                    # glm-opus, local, local-small, glm-local-leaves, mock, …
node harness.mjs profiles                   # every profile, as runtime@endpoint:model#reasoning
node harness.mjs runtimes                   # which runtimes are ready
node harness.mjs endpoints                  # probe model servers and list their models
node harness.mjs run "task" --preset local-small
node harness.mjs run "task" --orchestrator glm --leaf native@ollama:qwen3:4b#none   # inline profile spec
node harness.mjs run "task" --orchestrator deepseek-pro --orchestrator-at 1=glm-flash --leaf opus-low --max-depth 2   # per-depth models
node harness.mjs run "task" --shape 3,2   # fixed shape: root makes exactly 3 orchestrators, each exactly 2 leaves (docs/V3.md)
node harness.mjs run "task" --preset glm --leaf opus-low-slim --leaf-menu sonnet-low-slim,codex-sol-low,local-qwen3   # orchestrators pick per leaf
node harness.mjs run "task" --preset codex-chooser   # all on ChatGPT: Luna orchestrates, picks Luna/Sol/Astra per leaf
node harness.mjs run "task" --preset glm-opus
node harness.mjs run --task-file tasks/energy-briefing.md --orchestrator glm --leaf opus-low-slim --checker jev --max-depth 2
node harness.mjs run "task" --preset mock   # no models: exercises the plumbing
node harness.mjs sweep --task-file tasks/energy-briefing.md --presets glm-opus,glm-gpt,claude-all --repeat 3
node harness.mjs show latest
```

## Presets

| preset | orchestrators | leaves | checker |
|---|---|---|---|
| `glm-opus` | GLM 5.3 low | Opus 5.5 low, with tools | Jev |
| `glm-opus-slim` | GLM 5.3 low | Opus 5.5 low, no tools | Jev |
| `glm-sonnet` / `glm-gpt` | GLM 5.3 low | Sonnet 5.5 low / GPT-5.5 no reasoning | Jev |
| `glm-claude-code` | GLM 5.3 low | Claude Code Opus, low effort | Jev |
| `glm-ultracode` | GLM 5.3 low | Claude Code Opus, **Ultracode** | Jev |
| `deepseek-glmflash-opus` | DeepSeek V4 Pro at depth 0, GLM 5.3 Flash at depth 1 | Opus 5.5 low | Jev |
| `glm-mixed-depth` | GLM, Kimi at depth 1 | Opus, Sonnet at depth 1 | Jev |
| `claude-all` | Claude Code Sonnet low | Claude Code Opus low | Jev, else Haiku |
| `claude-ultracode` | Claude Code Sonnet low | Claude Code Opus Ultracode | Jev, else Haiku |
| `claude-cheap` | Claude Code Haiku | Claude Code Haiku | Jev, else Haiku |
| `mock` | mock | mock | none |
| `free` | free OpenCode models | free OpenCode models | Jev, else free LLM |
| `local` | GLM 4.7 Flash on Ollama | GLM 4.7 Flash on Ollama | Jev, else the local model |
| `local-small` | Qwen3 8B on Ollama | Qwen3 1.7B on Ollama | Jev, else local |
| `glm-local-leaves` | GLM 5.3 (OpenCode) | GLM 4.7 Flash on Ollama | Jev, else local |
| `local-orchestrator-opus` | GLM 4.7 Flash on Ollama | Opus 5.5, no tools | Jev |
| `codex-all` (default) | Codex GPT-6 Luna (ChatGPT) | Codex GPT-6.1 Sol, web search on | Jev, else Codex Luna |
| `codex-chooser` | Codex GPT-6 Luna | picks Luna / GPT-6.1 Sol / GPT-6.2 Astra per leaf | Jev, else Codex Luna |
| `glm-codex` | GLM 5.3 | Codex GPT-6.1 Sol | Jev |
| `glm-chooser` | GLM 5.3 | picks Opus / Sonnet / Codex Sol / GPT-5.5 / local Qwen3 per leaf | Jev |
| `fake`, `fake-chooser` | test fixture | test fixture | fixture LLM |

`glm-*` and `opus-*` OpenCode profiles need OpenCode Zen balance. `cc-*` profiles use your Claude subscription. `codex-*` profiles use your ChatGPT subscription; `api-gpt-*` profiles use an `OPENAI_API_KEY`. Local profiles are free but need the model pulled (`ollama pull …`).

## Tests

```bash
node test/smoke.mjs   # small trees against a fake model server (test/fake-llm.mjs): no models, no cost
```

## Run records

Each run is saved to `runs/<time>-<preset>-d<depth>-<policy>/`:

| file | contents |
|---|---|
| `config.json` | resolved settings, including the exact profiles used |
| `task.md`, `output.md` | your prompt and the root's merged answer |
| `tree.txt` | the tree with verdicts, self-reports and checker results |
| `summary.json` | verdict counts, push-backs, retries, tokens, and cost by role (orchestrator / leaf / checker) and by depth |
| `nodes/<id>/node.json` | one agent: brief, structured brief fields, role, profile, verdict, self-report, check, output, tokens, cost |
| `nodes/<id>/events.jsonl` | normalized events (messages, thinking, tool calls, steps, errors), the same for every runtime |
| `nodes/<id>/raw.jsonl` | what the runtime itself emitted (OpenCode JSON, Claude Code stream-json) |
| `nodes/<id>/files/` | anything the agent wrote in its sandbox |

## Files

- `harness.config.json`: endpoints, profiles, checkers, presets, default limits
- `lib/config.mjs`: resolving presets, profiles (incl. inline specs) and endpoints into a run config
- `lib/prompts.mjs`: everything said to a model: system prompts, brief template, role rules, status protocol
- `lib/tree.mjs`: running nodes, `delegate`, limits, verdicts
- `lib/endpoints.mjs`: endpoint protocols, auth, discovery, OpenCode provider injection
- `lib/runtimes/`: `native` (HTTP loop with `wire/openai` and `wire/ollama`), `opencode`, `claude-code`, `codex`, `mock`, and the registry
- `lib/tools.mjs`: the `delegate` schema and the sandboxed file tools; `lib/events.mjs`: the normalized event log
- `lib/checker.mjs`: the Jev and LLM checkers
- `lib/mcp-delegate.mjs`: the `delegate` tool as an MCP server, for Claude Code orchestrators
- `lib/run.mjs`: run lifecycle and summaries; `server.mjs` + `ui/index.html`: the web UI; `harness.mjs`: the CLI
- `opencode-config/`: the OpenCode agents (`tree-orchestrator`, `tree-leaf`, `tree-leaf-slim`) and the `delegate` tool
