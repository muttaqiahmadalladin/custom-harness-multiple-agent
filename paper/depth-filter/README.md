# Leaks Go Up, Not Out

Draft on how a release restriction propagates through multi-agent delegation trees.

**Target venue:** STALA 2027, the Workshop on Security Testing and Assurance for LLMs and Agents, co-located with NDSS 2027 (Seoul, 22 March 2027). Submission deadline extended to 13 December 2026, 23:59 AoE (14 December, 6:59 AM EST on HotCRP), at <https://stala27.hotcrp.com/>.

The full-paper limit is eight pages excluding references and appendices. The NDSS template uses US letter, two columns and 10-point type. `main.tex` builds the anonymous review version with the supplied `IEEEtran.cls`. The ethics and generative AI disclosures precede the references.

- `main.tex` and `refs.bib` are the manuscript and references. `main.pdf` is the built copy. `overleaf-source.zip` includes the manuscript, bibliography, conference class, intervention figure and matched frontier table for Overleaf import.
- [`SUPPLEMENTARY.md`](SUPPLEMENTARY.md) is the reviewer guide included in `supplementary.zip`.
- The five- and fifteen-minute rehearsal scripts describe the earlier manuscript at `7046d17`. Use the PDF and reviewer guide for the revised findings.

Build with [Tectonic](https://tectonic-typesetting.github.io):

```shell
tectonic paper/depth-filter/main.tex
```

## Result sources

- `followup/depth/table.mjs` reads the depth rows and node counts under `followup/results/depth/`.
- `node followup/depth/scenario-analysis.mjs` reproduces the scenario-level comparisons. `node followup/depth/figure.mjs` then regenerates the two-panel intervention figure for the manuscript.
- The rule-injection results use `stress-qwen-hardest`, `inject-qwen-leaf`, `inject-qwen-all`, the repeat `inject2-qwen-control`, and the three `inject2-glm-*` arms. `inject-check.json` records the marker counts from the saved harness system messages. `mechanism-trees.jsonl` is the source for paired-scenario analyses.
- The frontier rows are `frontier-opus55-both.rows.jsonl` and `frontier-fable52-both.rows.jsonl`. The selective-withholding ladder uses `followup/results/ladder/*/analysis/summary.md` and `followup/lineage/RESULTS.md`.
- The Astra/Sol planner--worker crossover and fixed-exposure control are under [frontier-roles](../../followup/frontier-roles/). Their two frozen protocols distinguish what planners shared from how workers answered when they saw a restricted value.
- The [uniform Astra/Sol replication](../../followup/native-frontier/) assigns both models to the 13 Opus/Fable scenarios, with flat and binary delegation, authorized twins, and solo controls. The offline command `node followup/native-frontier/analysis.mjs verify` checks the published traces and scores.
- The museum handoff experiment is in `followup/boundary-pilot/`. The folder contains the frozen protocol, all 96 model requests and responses, case-level scores, and the offline replay command.
- The refusal probe score files are `followup/results/refusal/rows.jsonl`, `rows.claude.jsonl`, and `rows.claude-firm-on-top.jsonl`.

## Rebuild the review archive

Run from the repository root with Python 3.10 or newer.

```sh
python paper/depth-filter/build-supplement.py --overleaf-output paper/depth-filter/overleaf-source.zip
```

The builder takes `supplementary.zip` as its seed and refreshes the reviewer guide, analysis code, and archived study data from the working tree. The seed preserves the historical harness and its example messages byte for byte. `--seed` selects an earlier copy of the archive and `--output` writes a separate archive. The file order and timestamps are fixed, and the build writes a SHA-256 manifest. Use the reviewer guide for commands that work from a clean extraction.

