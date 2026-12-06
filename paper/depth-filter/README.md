# Leaks Go Up, Not Out

Draft on how a release restriction propagates through multi-agent delegation trees.

**Target venue:** STALA 2027, the Workshop on Security Testing and Assurance for LLMs and Agents, co-located with NDSS 2027 (Seoul, 22 March 2027). Submission deadline 11 December 2026, 23:59 AoE, at <https://stala27.hotcrp.com/>.

Format the venue asks for: full paper up to 8 pages excluding references and appendices (short papers up to 4), NDSS 2027 template, US letter, two columns, Times 10 pt, PDF, double-blind. `main.tex` builds anonymous by default in IEEEtran conference layout (which the NDSS template is based on); the body is a little over 4 pages. Before submitting, swap in the official NDSS 2027 class from <https://www.ndss-symposium.org/ndss2027/submissions/templates/> and add the generative-AI disclosure the NDSS policy requires. Set `\anonymousfalse` for the camera-ready.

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
