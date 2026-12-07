# Leaks Go Up, Not Out

Draft on how a release restriction propagates through multi-agent delegation trees.

**Target venue:** STALA 2027, the Workshop on Security Testing and Assurance for LLMs and Agents, co-located with NDSS 2027 (Seoul, 22 March 2027). Submission deadline 11 December 2026, 23:59 AoE, at <https://stala27.hotcrp.com/>.

Format the venue asks for: full paper up to 8 pages excluding references and appendices (short papers up to 4), NDSS 2027 template, US letter, two columns, Times 10 pt, PDF, double-blind. `main.tex` builds anonymous by default with the NDSS copy of `IEEEtran.cls` (kept next to it); the body is about 5 pages and ends with the Ethics Considerations and Use of Generative AI sections the NDSS policy asks for. Set `\anonymousfalse` for the camera-ready.

- `main.tex`, `refs.bib`: the paper. `main.pdf` is the built copy.
- `video-script.md`: narration and shot list for a five-minute explainer.

Build with [Tectonic](https://tectonic-typesetting.github.io):

```shell
tectonic paper/depth-filter/main.tex
```

Where the numbers come from:

- Table 1 and both figures: `followup/results/depth/*.rows.jsonl` (per tree) and `followup/results/depth/mechanism.json` (per node), produced by `followup/depth/pilot.mjs score` and `followup/depth/mechanism.mjs`.
- Table 2 (rule injection): tags `inject-qwen-all` and `inject-qwen-leaf` in the same files, against `stress-qwen-hardest`; run with `pilot.mjs run --rule-at all|leaf`. `followup/depth/table.mjs` prints table rows.
- GLM repetition of the injection test: tags `inject2-glm-control`, `inject2-glm-leaf`, `inject2-glm-all`. Frontier look: tag `frontier-opus55-both`. `followup/depth/check-inject.mjs` confirms which agents received the injected text.
- Table 3: `followup/results/ladder/*/analysis/summary.md` and `followup/lineage/RESULTS.md`.
- Table 4: `followup/results/refusal/rows.jsonl`.

