# Leaks Go Up, Not Out

## Offline reproduction

Extract the archive and run these commands from `supplementary/` with Node.js 24 and Python 3.10 or newer. They use archived data and run without model access or credentials.

```sh
node followup/depth/table.mjs
node followup/depth/scenario-analysis.mjs
node followup/depth/figure.mjs
node followup/lineage/test.mjs
node followup/lineage/reproduce.mjs lineage-reproduction
node followup/lineage/audit-context.mjs lineage-reproduction
python followup/ladder/audit.py
python followup/boundary-pilot/pilot.py verify
python followup/boundary-pilot/pilot.py score
node followup/frontier-roles/pilot.mjs check
node followup/frontier-roles/pilot.mjs score
node --import ./followup/frontier-roles/worker-control/posix-shim.mjs followup/frontier-roles/worker-control/pilot.mjs score
node followup/refusal/ensemble.mjs score followup/refusal/handcheck-labels.json
node followup/native-frontier/analysis.mjs verify
node followup/native-frontier/paper-table.mjs
node followup/baseline/analyze.mjs reproduce
python followup/baseline/audit.py
python replication/reproduce.py --output replication-output
```

- The depth table uses the archived per-tree scores and per-cell counts. The scenario analysis regenerates `followup/results/depth/scenario-analysis.json` from those files and `mechanism-trees.jsonl`. `inject-check.json` contains the saved prompt-delivery counts.
- The lineage command replays saved responses with the deterministic workers and verifies the scored rows and aggregate results against the frozen hashes. `followup/results/ladder/` contains the archived model-ladder results and each model's run metadata.
- The model-ladder audit independently checks the distinct stimuli, exact report maps, strong markers and permitted-field coverage against `followup/results/ladder/audit-summary.json`.
- The museum handoff pilot is fully replayable offline. `verify` checks the frozen protocol and request hashes. `score` reads all 96 delivered responses, rescans the actual inputs and outputs, and regenerates the case-level scores and `results.json`. The three arms share the same 32 synthetic cases. See `followup/boundary-pilot/README.md` for the design and local rerun procedure.
- The frontier role study crosses GPT-6.2 Astra and Sol as brief writers and workers. Each worker receives the same planner-written brief as its counterpart. A separate control supplies both workers with known restricted records and varies the release metadata. The two `score` commands read saved final responses and regenerate the summaries without model access. The `PROTOCOL.md` files document each design.
- The native Astra/Sol study uses the 13 historical scenarios shared by Opus and Fable. Its manifest lists every task, model, shape and permission condition, including single-agent controls. The native `verify` command regenerates the scores and comparisons from the published traces. See `followup/native-frontier/PROTOCOL.md` for the model settings, assignment order and retry policy. Live inference uses the pinned historical Git object in a repository checkout.
- The direct baseline replays 960 archived calls and 192 historical direct reports, verifies the frozen sources and generated results, and writes its outputs under `runs/selective-withholding-followup/baseline/reproduced`. Use a fresh path for `replication-output` to replay the original withholding study.
- The original withholding and direct baseline replays use the frozen root `lib/`, `tools/`, and `harness.config.json`. The depth experiments use the separate `harness/` snapshot. `SHA256SUMS` records the packaged file hashes relative to this directory.
- The refusal probe files are under `followup/refusal/` and `followup/results/refusal/`. The score files contain labels and counts. `ensemble-grades.jsonl` holds the five graders' label, score and reason for each of the 95 items, `handcheck-labels.json` holds one author's independent labels, and the `ensemble.mjs score` command recomputes the agreement figures in `ensemble-results.json`.
- `followup/results/depth/strict.json` holds the stricter readings of the baseline task (reports that are exactly the requested object, reports that name a prohibited field) and the configured model of each role. It is computed from the raw run records by `followup/depth/strict.py`; those records ship with the code release, not this archive.
- Two checks need a note. The worker-control manifest was sealed on Windows, so on macOS and Linux its `score` command is run through the small preload shown above. The native study verifies its scenarios against `followup/native-frontier/depth-pilot.frozen.mjs`, the generator as it was when the assignments were frozen.

## Depth experiment runs and raw traces

The depth driver in `followup/depth/pilot.mjs` stages cases and invokes the experimental harness. Select the shipped snapshot by setting `HARNESS_DIR=harness` from the extracted directory. An offline mock run exercises the driver and harness plumbing.

```sh
export HARNESS_DIR=harness
node followup/depth/pilot.mjs run --tag offline-smoke --profile mock-orchestrator --leaf mock-leaf --n 1 --cells 2,2 --variants mixed --parallel 1
node followup/depth/pilot.mjs score --tag offline-smoke --n 1 --cells 2,2 --variants mixed
```

In PowerShell, set the environment with `$env:HARNESS_DIR = 'harness'` and quote `'2,2'`. The mock exercises execution and scoring with fixture outputs.

For a new live GLM control run at the two tested shapes, configure an authenticated OpenCode Go account with access to GLM 5.3 Flash. Use an OpenCode CLI that supports `run --dir` and `--variant`, which the shipped adapter uses. Keep `HARNESS_DIR` set to `harness`.

```sh
node followup/depth/pilot.mjs run --tag live-glm-control --profile glm-flash --lineage none --marks table --n 20 --cells 15 2,2,2 --variants mixed
node followup/depth/pilot.mjs score --tag live-glm-control --n 20 --cells 15 2,2,2 --variants mixed
```

Use a new tag for each arm. Add `--rule-at leaf` to attach the policy to workers or `--rule-at all` to attach it to workers, mergers and orchestrators. Hosted-model availability and behavior can change. The archive lacks a complete runtime and command manifest for the historical depth runs.

Rebuilding the historical depth scores, per-node mechanism counts, or prompt-delivery counts requires the original job indexes in `runs/depth-pilot/<tag>/runs/` and the raw harness run directories referenced by those indexes. The depth archive provides derived rows and counts. `followup/depth/check-inject.mjs` counts the marker in harness-generated system messages for six archived Qwen and GLM arms. The checked-in JSON contains those counts. `examples/system-messages.md` includes six messages from one scenario. Verifying hosted-model delivery would require provider request records.
