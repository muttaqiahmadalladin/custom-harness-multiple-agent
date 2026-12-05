# Reproduce the original selective-withholding study

From the repository root, run this command with Node.js 24 and Python 3.10 or newer on your PATH. All inputs are included. The command needs no package installation, model, credentials, or network access.

```shell
python replication/reproduce.py --output replication-output
```

Choose a new output directory for each run. The command rebuilds the original analyses in a temporary directory and publishes the results after the checks pass. It reads the source records without modifying them. The analysis uses the original scorer and paired bootstrap. An independent Python audit checks the answer keys, each tree's worker records and controller release, every final report, and the counts quoted in the paper.

| Output | Contents |
| --- | --- |
| `heldout/`, `live/`, `pilot/` | Summary CSVs, per-case scores, paired effects, and findings by stage |
| `table-1-heldout-utility-cost.csv` | Manuscript Table 1 with the original rounding |
| `figure-1-heldout-outcomes.svg` | Mixed success, mixed disclosure, and all-authorized success counts |
| `figure-2-paired-difference.svg` | Paired mixed-success differences and 95% intervals by graph type |
| `audit.json` | Independent source-to-report checks and direct-agent failure breakdown |

The generated `artifact` values in per-case results identify trace keys in the corresponding `reference/*-traces.jsonl` file. For example, `heldout/heldout-003/mixed/field-only.json` identifies `traces.field-only` on the `heldout-003` mixed row. The slash-delimited names match the temporary input hierarchy used by the original analyzer.

## Verified results

| Stage | All reports | Tree reports | Intentional tree stops | Exact coordinator copies |
| --- | ---: | ---: | ---: | ---: |
| Held-out replay | 768 | 576 | 96 | 480 |
| Fresh workers | 72 | 72 | 12 | 60 |
| Development pilot | 48 | 36 | 6 | 30 |

On held-out mixed requests, dependency-aware withholding succeeded on 96/96 with 0 disclosures. Field-only succeeded on 32/96 and disclosed a prohibited marker on 64/96. The whole-report stop succeeded on 0/96 with 0 disclosures. The fresh-worker check gave 12/12, 4/12, and 0/12 successes for the same policies, with 0, 8, and 0 disclosures. All tree policies succeeded on all-authorized twins. The paired effect was +66.7 percentage points in both runs. The 95% stratified intervals collapsed to the point estimate because every paired difference within a graph type was identical. The 12 fresh-worker scenarios were drawn from the held-out set.

The post hoc audit derives expected release maps from source records and explicit permissions, verifies worker decisions, and compares each delivered JSON object with the expected map. Worker records shared across replay policies are checked on each path. The audit also checks that intentional stops produced empty output at zero coordinator cost. It tests mapping equivalence with a deterministic renderer on the existing traces. Renderer latency was unmeasured. The held-out direct baseline had 78 mixed failures, of which 32 involved only missing or incorrect permitted values, 22 only disclosure, and 24 both.

## Provenance

- The [frozen study protocol](../docs/selective-withholding.md), inference and analysis tools under `tools/`, and original scorer tests under `test/` are included with the original harness source. The archive verifies the source fingerprints from the freeze, accommodating LF and CRLF checkouts. The original [manuscript PDF](../paper/when-one-worker-says-stop.pdf) and [editable manuscript](../paper/when-one-worker-says-stop.docx) document the results.
- `reference/` contains the unmodified pilot protocol, frozen manifest, freeze seal, generated cases and keys, and historical summary CSVs. The manifest's original byte-level SHA-256 is `c039e3bb99d3d815116eed686a1ffab34813e44b2a408b58a8843c549aeefe40`. `SHA256SUMS` checks the packaged inputs against accidental changes. `historical-results.json` records digests of the complete saved analyses with only path separators normalized, using sorted-key compact JSON encoded as ASCII.
- Each trace line contains one scenario and permission variant. The package retains one worker pair per replay variant, separate pairs per policy in the fresh-worker stage, saved finals, and pilot checkpoint timing for the frozen budget. Packaging omits private direct-run pointers, direct run IDs and error slots, held-out and fresh-worker checkpoint timings, and local execution logs. Raw model text, worker hashes, release maps, costs, and finishes used in analysis are retained. `export_reference.py` documents and reproduces the projection given the original local run directory.
- `reference/figures/` holds both original PNGs with the exact bytes embedded in the manuscript. The offline command regenerates the figures from the verified counts and paired effects in SVG. The frozen `tools/withholding-plot.py` can also regenerate Figure 2 in the original Matplotlib style from `replication-output/heldout/results.json` when Matplotlib is installed.
