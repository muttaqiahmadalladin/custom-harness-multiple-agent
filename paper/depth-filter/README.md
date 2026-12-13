# What Correct Answers Hide About Data Exposure in Multi-Agent Delegation Trees

The [anonymous manuscript](main-clean.pdf) targets the STALA 2027 full-paper track. The [workshop](https://stala-workshop.github.io/) allows eight pages excluding references and appendices. The [extended submission deadline](https://stala27.hotcrp.com/deadlines) is 13 December 2026 at 23:59:59 AoE, or 14 December at 06:59:59 in Indianapolis.

## Which files to use

- [main.pdf](main.pdf) shows the latest round of changes in red, for approval. Upload [main-clean.pdf](main-clean.pdf) to HotCRP instead; it is the same paper with no marks. The eight pages of main text include the disclosures. References start on page nine. Appendix A reports the exploratory refusal study on page ten. Appendix B shows a worker prompt and traces two handoffs on page eleven. Appendix C describes the HR request check on page twelve; its illustration, Figure 7, now sits in Section V. Appendix D shows one full record on page thirteen, and Appendix E holds further worker and model results on pages thirteen and fourteen, Appendix F reports the merge replay on page fifteen, Appendix G reports the museum filtering study on page sixteen, and Appendix H lists every study's design and defines the terms on page seventeen. Keep all seventeen pages together for review. `main.tex` builds with the red marks on. Build the clean copy with `xelatex -jobname=main-clean '\def\showchanges{0}\input{main}'`, or set `\showchanges` to 0 in `main.tex`.
- [supplementary.zip](supplementary.zip) contains the anonymous offline replay, recorded evidence and [reviewer guide](SUPPLEMENTARY.md). The archive includes model replies to selected benchmark requests. Some may be offensive or misleading.
- [overleaf-source.zip](overleaf-source.zip) is the anonymous editing bundle. It excludes the named author block. Compile with XeLaTeX and BibTeX.
- [Author review](../../followup/VERIFY.md) lists the claims and disclosures that need human judgement. [Submission text](submission.txt) has the title and abstract for pasting into the portal.
- The PDF in `arxiv/` and `arxiv-source.tar.gz` identify the authors. Keep both out of the review submission. No preprint upload is implied.

The older withholding manuscripts in `paper/` and `paper/revised/` concern a different experiment. The previous talk script is retained for historical context. It predates the new analyses.

## Reproduce and rebuild

From the repository root, run with Node 24+, Python 3.10+ and tar.

```sh
sh followup/reproduce.sh
python3 test/paper-verification.py
```

The [verification page](../../followup/verify/index.html) pairs reported values with data and examples. Replay runs in temporary storage, leaving local model runs and the archived scores untouched. The review ZIP contains a separate offline mode. See the [reviewer guide](SUPPLEMENTARY.md).

After changing analysis inputs, review all differences before accepting regenerated files. The sensitivity script's `--write` mode rebuilds projected rows from the original records. The table builder checks the saved rows and writes four LaTeX tables and the data for Figure 3. The HR illustration in Figure 7 uses fictional values.

```sh
python3 followup/depth/sensitivity.py --check-raw
python3 followup/depth/audit_tables.py --write
node followup/depth/figure.mjs
node followup/native-frontier/paper-table.mjs
tectonic paper/depth-filter/main.tex
python3 paper/depth-filter/build-supplement.py --overleaf-output paper/depth-filter/overleaf-source.zip
(cd paper/depth-filter && python3 build-arxiv.py)
```

The archive builder preserves the experimental harness and example messages from the existing supplement after checking their digest. It extracts only the fields needed for replay from the historical records, masks machine paths, excludes four score-only Opus pilots, and creates a SHA-256 manifest. Use `--seed` and `--output` for a separate build. The historical harness differs from the repository's general-purpose runtime. Changing the latter will not reproduce the historical model calls.
