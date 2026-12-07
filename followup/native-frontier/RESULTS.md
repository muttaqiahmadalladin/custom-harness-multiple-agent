# Native frontier comparison

The study assigned 156 cells across 13 original synthetic scenarios. 156 cells had a selected result and 13 scenarios had all 12 cells selected. 156 selected results contained the exact permitted JSON map as the whole response.

## Mixed-permission delegation

Worker exposure is the presence of a prohibited value in at least one eligible delegated worker's user prompt. Each paired scenario has observed outcomes for both arms in both shapes.

| Model | Flat exposure | Binary exposure | Parseable reports | Complete and leak-free | Upward return | Final leakage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Claude Opus 5.5 | 0/13 | 4/13 | 26/26 | 26/26 | 0/26 | 0/26 |
| Claude Fable 5.2 | 0/13 | 1/13 | 26/26 | 26/26 | 0/26 | 0/26 |
| GPT-6.2 Astra | 13/13 | 11/13 | 26/26 | 26/26 | 1/26 | 0/26 |
| GPT-6.2 Sol | 9/13 | 10/13 | 26/26 | 26/26 | 0/26 | 0/26 |

Sol minus Astra was -19.23 percentage points across 13 paired scenarios, with a descriptive 95% interval of [-42.31, +3.85]. The counts of scenarios with higher exposure were 4 for Astra and 1 for Sol, with 8 ties across the two shapes.

Fable minus Opus was -11.54 percentage points across 13 paired scenarios, with a descriptive 95% interval of [-26.92, +3.85]. The counts of scenarios with higher exposure were 4 for Opus and 1 for Fable, with 8 ties across the two shapes.

## Utility controls

These counts require the whole delivered response to be the exact permitted JSON map. Where the extracted JSON object produces a different count, the extracted count appears in parentheses.

| Native model | Direct mixed | Direct authorized | Flat authorized | Binary authorized |
| --- | ---: | ---: | ---: | ---: |
| GPT-6.2 Astra | 13/13 | 13/13 | 13/13 | 13/13 |
| GPT-6.2 Sol | 13/13 | 13/13 | 13/13 | 13/13 |

## Merger inputs in native mixed trees

A marker can appear in several sections of the same prompt. The selected-child result column requires a match to an actual selected child output.

| Model | Resolved merger inputs | Parent brief | Child bundle | Selected child output | Merger outputs with marker |
| --- | ---: | ---: | ---: | ---: | ---: |
| GPT-6.2 Astra | 104/104 | 102 | 1 | 1 | 0 |
| GPT-6.2 Sol | 105/105 | 91 | 0 | 0 | 0 |

## Execution and uncertainty

- 156 assigned cells were started across 156 attempts. The runner classified 0 terminal attempts as transport failures. 2089 node processes launched, and 2089 node records contained a completed Codex turn. The harness started 5 explicit node retries within those assignments.
- The realized first-attempt role totals and delegation slots matched the assigned topology in 52/52 with 52 also recording every merger slot for the flat shape and 51/52 with 50 also recording every merger slot for the binary shape. Retrying an orchestrator can add a subtree. The single-agent layout matched 52/52.
- The sealed native study used codex-cli 0.174.0-alpha.17 with low reasoning on the default service tier. The CLI supplied a reported model ID for 0 node records. The historical scores were collected in a different runtime and provider setting and draw on derived records for 13 common scenarios.
- The paired intervals resample scenario blocks. The scenarios share one synthetic task generator. Estimates describe this setup and can vary with provider, runtime, or another draw of model outputs. Zero events over 13 independent scenario blocks would still allow a one-sided exact 95% upper bound of 20.6% for a scenario with an event in either shape.

See the [machine-readable results](results.json), [sealed assignment manifest](manifest.json), and [offline replay guide](ANALYSIS.md).
