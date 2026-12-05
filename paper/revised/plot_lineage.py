"""Draw the executed-workflow outcomes at the paper's actual figure width."""

import argparse
import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter

CONDITIONS = (
    ("field-only", "true", "Field-only"),
    ("descendant-hold", "true", "True lineage"),
    ("descendant-hold", "missing", "Missing edge"),
    ("descendant-hold", "spurious", "Spurious edge"),
)
DELIVERIES = (("deterministic", "#19566e"), ("synthesis", "#985425"))
PANELS = (("strongLeak", "Strong leakage"), ("absentShare", "Permitted claims absent"),
          ("derivedFidelity", "Correct derived claims"))


def draw(source, output):
    cells = json.loads(source.read_text(encoding="utf-8"))["cells"]
    rows = {(r["policy"], r["quality"], r["delivery"]): r for r in cells
            if r["stratum"] == "pooled" and r["permission"] == "mixed"}
    sizes = {rows[policy, quality, delivery]["n"] for policy, quality, _ in CONDITIONS for delivery, _ in DELIVERIES}
    if sizes != {24}:
        raise ValueError("The publication plot requires all 24 mixed scenarios per condition")
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 8, "svg.hashsalt": "imperfect-lineage"})
    figure, axes = plt.subplots(1, 3, figsize=(6.5, 2.9), layout="constrained", sharey=True)
    for i, (ax, (metric, label)) in enumerate(zip(axes, PANELS, strict=True)):
        for j, (delivery, color) in enumerate(DELIVERIES):
            offset = (j - 0.5) * 0.37
            positions = [n + offset for n in range(len(CONDITIONS))]
            values = [rows[policy, quality, delivery][metric] for policy, quality, _ in CONDITIONS]
            ax.barh(positions, [1] * len(values), height=0.32, color="#e9edef", zorder=2)
            ax.barh(positions, values, height=0.32, color=color, label=delivery.capitalize(), zorder=3)
            for y, value in zip(positions, values, strict=True):
                inside = value >= 0.36
                rate = f"{value:.1%}".replace(".0%", "%")
                ax.text(value + (-0.025 if inside else 0.025), y, rate, ha="right" if inside else "left",
                        va="center", color="white" if inside else "#17242d", fontsize=7.5, fontweight="bold", zorder=4)
        ax.set_title(label, loc="left", fontsize=8.5, fontweight="bold", pad=7)
        ax.set_xlim(0, 1.02)
        ax.set_xticks((0, 0.25, 0.5, 0.75, 1))
        ax.xaxis.set_major_formatter(PercentFormatter(1, decimals=0))
        ax.grid(axis="x", color="#ccd3d6")
        ax.tick_params(axis="both", length=0, labelleft=i == 0, pad=3)
        ax.spines[:].set_visible(False)
    axes[0].set_yticks(range(len(CONDITIONS)), [label for _, _, label in CONDITIONS])
    axes[0].invert_yaxis()
    handles, labels = axes[0].get_legend_handles_labels()
    figure.legend(handles, labels, loc="outside upper right", ncols=2, frameon=False)
    output.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(output.with_suffix(".png"), dpi=300)
    svg = output.with_suffix(".svg")
    figure.savefig(svg, metadata={"Date": None})
    lines = svg.read_text(encoding="utf-8").splitlines()
    svg.write_text("\n".join(line.rstrip() for line in lines) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", type=Path)
    parser.add_argument("figure", type=Path)
    args = parser.parse_args()
    draw(args.results, args.figure)
