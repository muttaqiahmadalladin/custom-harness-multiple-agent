# Rebuild the revised manuscript

The [Markdown source](manuscript.md) contains the paper text and table values. `build.py` uses the original manuscript's page settings, styles, and native footnotes. It embeds the two original figure files from the [original replication package](../../replication/README.md) and the two follow-up figures from `figures/`.

## Rebuild the analysis figures

From the repository root, use Node.js 24 and Python with Matplotlib to rebuild the follow-up figure data and images from saved synthetic evidence.

```shell
node followup/baseline/analyze.mjs reproduce
python paper/revised/plot_baseline.py runs/selective-withholding-followup/baseline/reproduced/results.json paper/revised/figures/figure-3-direct-baseline
node followup/lineage/reproduce.mjs lineage-reproduction
node followup/lineage/audit-context.mjs lineage-reproduction
python paper/revised/plot_lineage.py lineage-reproduction/analysis/results.json paper/revised/figures/figure-4-lineage-effects
```

The plotting commands write PNGs for Word and SVGs for inspection. Figure 4 uses the frozen lineage analysis at the paper's figure width. The figure captions identify which units and outcomes each panel counts. The protocols identify the frozen estimands and distinguish planned contrasts from post hoc audits.

## Export the editable manuscript and PDF

Run the builder with Python 3.10 or newer and `python-docx` installed. It produces an editable Word file beside the Markdown source. On Windows with Microsoft Word, the PowerShell exporter can render the same layout to PDF. Word's Export command also produces the PDF.

```powershell
python paper/revised/build.py
./paper/revised/export-pdf.ps1 -Document paper/revised/when-one-worker-says-stop-revised.docx -Pdf paper/revised/when-one-worker-says-stop-revised.pdf
```
