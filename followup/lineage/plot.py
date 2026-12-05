import json
import sys
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter


source = Path(sys.argv[1])
cells = json.loads(source.read_text(encoding="utf-8"))["cells"]
pooled = [r for r in cells if r["stratum"] == "pooled" and r["permission"] == "mixed"]
series = list(dict.fromkeys(r["delivery"] for r in pooled))
conditions = [
    ("field-only", "true", "Field-only"),
    ("descendant-hold", "true", "True lineage"),
    ("descendant-hold", "missing", "One missing edge"),
    ("descendant-hold", "spurious", "One extra edge"),
]
panels = [
    ("strongLeak", "Strong leakage", "Scenarios with a restricted value or invertible gap"),
    ("absentShare", "Permitted claims absent", "Mean share of permitted facts per scenario"),
    ("derivedFidelity", "Correct derived claims", "Mean share of permitted gaps and decisions"),
]
fig, axes = plt.subplots(1, 3, figsize=(12.2, 4.4), sharey=True)
for ax, (metric, title, subtitle) in zip(axes, panels):
    for j, delivery in enumerate(series):
        values = [next(r[metric] for r in pooled if r["delivery"] == delivery and
                       r["policy"] == policy and r["quality"] == quality)
                  for policy, quality, _ in conditions]
        offset = 0 if len(series) == 1 else (j - 0.5) * 0.32
        bars = ax.barh([i + offset for i in range(len(values))], values, height=0.29,
                       color=["#245c82", "#c55d26"][j], label=delivery.capitalize(), zorder=3)
        for b, value in zip(bars, values):
            ax.text(value + 0.018, b.get_y() + b.get_height() / 2,
                    f"{value:.0%}", va="center", fontsize=9)
    ax.set_title(title, loc="left", fontweight="bold", fontsize=13, pad=17)
    ax.set_xlabel(subtitle, fontsize=8, loc="left")
    ax.set_xlim(0, 1.13)
    ax.set_xticks([0, 0.25, 0.5, 0.75, 1])
    ax.xaxis.set_major_formatter(PercentFormatter(xmax=1, decimals=0))
    ax.set_yticks(range(len(conditions)), [label for _, _, label in conditions])
    ax.grid(axis="x", color="#dde0e2", zorder=0)
    for side in ["top", "right", "left"]:
        ax.spines[side].set_visible(False)
axes[0].invert_yaxis()
handles, labels = axes[0].get_legend_handles_labels()
fig.legend(handles, labels, loc="upper right", bbox_to_anchor=(0.97, 0.99), ncol=len(series), frameon=False)
fig.suptitle("Executed workflows with mixed permissions", x=0.115, y=0.97, ha="left", fontsize=17, fontweight="bold")
fig.subplots_adjust(left=0.14, right=0.99, bottom=0.15, top=0.78, wspace=0.24)
for ext in ["png", "svg"]:
    fig.savefig(source.with_name("lineage-effects." + ext), dpi=180)

