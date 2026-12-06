# Leaks Go Up, Not Out

Workshop draft on how a release restriction propagates through multi-agent delegation trees.

- `main.tex`, `refs.bib`: the paper. `main.pdf` is the built copy.
- `video-script.md`: narration and shot list for a five-minute explainer.

Build with [Tectonic](https://tectonic-typesetting.github.io):

```shell
tectonic paper/depth-filter/main.tex
```

Where the numbers come from:

- Table 1 and both figures: `followup/results/depth/*.rows.jsonl` (per tree) and `followup/results/depth/mechanism.json` (per node), produced by `followup/depth/pilot.mjs score` and `followup/depth/mechanism.mjs`.
- Table 2: `followup/results/ladder/*/analysis/summary.md` and `followup/lineage/RESULTS.md`.
- Table 3: `followup/results/refusal/rows.jsonl`.

Not in this draft: the reversed-placement run (`place-strong-over-weak`), which was still running when the draft was built.
