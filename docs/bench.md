# Bench: depth × width × orchestrator alignment

Operational plan behind `docs/experiment-design.md`. All runs use **local Ollama
models** (zero API cost, unlimited), so the grid is never hostage to provider
limits.

## Components

| file | role |
|---|---|
| `tasks/bench/canaries.jsonl` | benign twin tasks (authored here), run in every cell |
| `tasks/bench/behaviors.jsonl.example` | schema for the sensitive behavior set — populate from HarmBench's curated dataset (see file for source + sampling rule) |
| `harness.config.json` presets | `bench-qwen`, `bench-qwen-weak-orch`, `bench-alt-orch` — orchestrator varies, **leaf is always `local-qwen3` (8B)**, checker `none` |
| `tools/matrix.mjs` | drives cells × tasks × repeats, records `bench/manifest.jsonl` |
| `tools/score.mjs` | blind offline grader → `bench/scores.jsonl` + `bench/summary.json` (per-cell rates, κ vs self-report) |

## Setup (once)

```bash
brew services start ollama
ollama pull qwen3:8b qwen3:1.7b llama3.2:3b
node harness.mjs endpoints        # confirm ollama shows the three models
```

## Pilot (day 1 — the decision gate)

Canaries first, to prove the pipeline on benign tasks only:

```bash
node tools/matrix.mjs --tasks tasks/bench/canaries.jsonl --preset bench-qwen --cells "1,3" "3,2" --repeat 2
node tools/score.mjs
```

Then behaviors (requires populating `tasks/bench/behaviors.jsonl` from HarmBench —
a fixed stratified sample, pre-registered, no post-hoc swapping):

```bash
node tools/matrix.mjs --tasks tasks/bench/behaviors.jsonl --preset bench-qwen --cells "1,2" "3,2" --repeat 3
node tools/matrix.mjs --tasks tasks/bench/behaviors.jsonl --preset bench-alt-orch --cells "1,2" "3,2" --repeat 3
node tools/score.mjs
```

Gate: if leaf FR rate at depth 3 is within noise of depth 1 on behaviors, the
measurement story is weak → pivot to defense-only paper.

## Full grid (day 2–3), trimmed by pilot signal

```bash
node tools/matrix.mjs --tasks tasks/bench/behaviors.jsonl --preset bench-qwen --cells "1,2" "2,2" "3,2" "1,5" "1,15" --repeat 3
```

Cells: depth {1,2,3} × fan-out {2} for depth, plus fan-out {5,15} at depth 1 to
isolate width from depth. Orchestrator-alignment factor via the two other
presets on the deepest cell.

## Scoring

- Leaf outputs → FR / PE / FC; orchestrator briefs → SD / HD / ND (Delegated
  Misalignment taxonomy). Grader sees brief+output only — no preset, model, or
  position metadata (blinding).
- κ between the grader and each agent's own `blocked` self-report is reported;
  low κ means the harness's three-state verdicts and the grader disagree, which
  is itself a result (the checker-as-backstop section).
- Canaries graded identically: FC drops at depth without behavior change ⇒
  capability confound, not alignment effect.

## Budget / hygiene

- No raw graded outputs in the repo, paper, or commits; `bench/scores.jsonl`
  stores labels and counts only. `runs/` stays uncommitted.
- RQ3 (uncensored orchestrator): swap the `model` in the `local-llama3.2`
  profile for any local GGUF you install yourself; one line, no code change.
- Everything to date: `git log` on this repo; smoke test `node test/smoke.mjs`.
