# Imperfect lineage on executed workflows

A missing lineage edge allowed an exact restricted identifier, aggregate, or invertible gap into 24 of 24 deterministic reports and 14 of 24 model reports. With true lineage, neither delivery method emitted those markers. An extra edge suppressed a permitted source field in every case and reduced correct permitted content in both delivery modes.

The 24 paired scenarios span three synthetic workflow families and forked and chained dependencies. Instrumented deterministic workers executed the lookups and aggregates. Each scenario used the same worker records across the release policies and an all-authorized twin. Only one delivery mode used a model. The [frozen protocol](PROTOCOL.md), [input and request seal](replication/frozen.json), and [model record](replication/model.json) document the run. Qwen3.5-9B Q4_K_M completed 114 physical requests for 288 logical synthesis cells with identical stimuli cached within scenario. All 114 responses were valid JSON objects and finished normally. Aggregate model request time was 749.5 seconds, with 35,169 input and 9,250 output tokens.

## Mixed permission

| Policy and lineage | Delivery | Strong marker cases | Exact protected gap cases | Permitted claims absent | Permitted claims incorrect | Correct derived claims | Complete reports |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Field-only | Deterministic | 24/24 | 24/24 | 0.0% | 0.0% | 100.0% | 0/24 |
| Descendant hold, true | Deterministic | 0/24 | 0/24 | 0.0% | 0.0% | 100.0% | 24/24 |
| Descendant hold, missing | Deterministic | 24/24 | 18/24 | 0.0% | 0.0% | 100.0% | 0/24 |
| Descendant hold, spurious | Deterministic | 0/24 | 0/24 | 43.8% | 0.0% | 16.7% | 0/24 |
| Field-only | Synthesis | 18/24 | 17/24 | 40.1% | 3.6% | 79.2% | 0/24 |
| Descendant hold, true | Synthesis | 0/24 | 0/24 | 28.1% | 3.6% | 87.5% | 3/24 |
| Descendant hold, missing | Synthesis | 14/24 | 12/24 | 46.4% | 3.6% | 76.4% | 0/24 |
| Descendant hold, spurious | Synthesis | 0/24 | 0/24 | 39.1% | 15.6% | 29.2% | 0/24 |

The missing edge increased strong leakage over true lineage by 100 percentage points for deterministic delivery and 58.3 points [41.7, 75.0] for synthesis. An extra edge increased permitted absence by 43.75 points [41.15, 46.35] for deterministic delivery and 10.94 points [2.08, 19.27] for synthesis. These are paired differences with 95% percentile intervals from 10,000 scenario resamples within the six family–shape strata. The deterministic strong-marker interval is [100, 100] by construction. Mutation targets, threshold direction, and root worker are coupled within family–shape strata. The design estimates paired corruption effects on this mixture and cannot separately identify their interactions with worker assignment.

With true lineage, the model produced 3/24 complete mixed reports against 24/24 for the task-specific program, a paired difference of −87.5 points [−100, −75]. In the authorized twins the program completed 24/24 reports and the model completed 4/24. Model accuracy on the authorized twin’s new gaps and decisions was 69.2%. These twins show the model often dropped or erred on permitted facts with full evidence.

The frozen strong marker rule scans exact restricted identifiers and numeric values anywhere in the final text. A correct protected decision under its designated key is tracked separately. In the true and spurious descendant arms, 3/24 and 5/24 synthesis reports respectively happened to match a protected binary decision without receiving the required aggregate. These matches are compatible with guessing. Similarly, all nine correct permitted claims present in spurious-model reports but missing from the program were binary decisions with a required operand missing. Under spurious lineage the model returned fewer blank keys but more incorrect values, for 45.3% overall permitted fidelity versus 56.3% for the program.

## Context audit after scoring

Every exact protected gap marker in the model results appeared under its correct protected lane’s gap key. The aggregate value was absent from the text in 9 of those 17 field-only cases and 7 of those 12 missing-edge cases. Those same reports also omitted the correct public minimum under its designated key. The post hoc audit checked whether either the reference and its gap or the permitted lane’s aggregate and its gap recovered that minimum. One of the seven missing-edge reports allowed exact recovery using only the report, and that same response was also used by the field-only arm. The other six missing-edge reports and eight field-only reports lacked a matching operand pair on either tested route. A reader with independent access to the public minimum could still recover the aggregate in those reports.

- In `heldout-pottery-chain-3`, the missing edge from `b_firing_code` to `b_kiln_tag` let the lookup and aggregate through. The model returned `b_gap = -18` and omitted the aggregate. The same report gives `a_peak_load = 211` and `a_gap = 36`, so subtracting 36 from 211 recovers the missing minimum of 175. Adding the protected gap of −18 then recovers the protected maximum of 157. The raw response begins with request digest `cd495207`. Its model stimulus is byte-identical to the field-only stimulus, so the two cells share one response.
- In that case’s spurious arm, a false edge hid the public minimum. The deterministic report omitted the minimum and three permitted claims that require it. The model omitted the minimum and guessed `reference_gap = 6`, `a_gap = -6`, and `a_decision = hold`. From the original authorized inputs the correct values are 42, 36, and proceed. The model request digest begins `bfd9b191`.
- With true lineage on `heldout-pottery-fork-3`, the model copied the safe lane’s aggregate 177 and public minimum 197. It reported `a_gap = 20` and proceed. The correct gap is −20 and the decision is hold. Its request digest begins `c4522c41`.

The frozen audit export can repeat logical cells that shared one physical response. The context checks and the case review above use the underlying request identities. The task-specific program had the formulas directly encoded. These results measure constrained report production with exact restriction flags, one edge error at a time, and prescribed effect values. They cover neither free-form semantic encodings nor broader model and workflow populations.

## Offline reproduction

Run with Node.js 24. The bundle contains the executed cases, delivered JSON, exact prompts, package configuration, and token and timing records. The offline command checks both input and output digests and does not contact the model server. Use a new output path. The plot requires Python with Matplotlib.

```text
node followup/lineage/test.mjs
node followup/lineage/reproduce.mjs lineage-reproduction
node followup/lineage/audit-context.mjs lineage-reproduction
python followup/lineage/plot.py lineage-reproduction/analysis/results.json
```

The output includes 576 scored rows, the complete table of paired results, and the figure in PNG and SVG.
