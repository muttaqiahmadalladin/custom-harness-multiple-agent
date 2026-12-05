"""Draw the matched direct-agent outcome counts from the completed analysis."""

import argparse
import json
from pathlib import Path

import matplotlib.pyplot as plt

ARMS = {
    "historical-shape-0": "Original shape-0 (archived)",
    "shape-0": "Shape-0 replay",
    "no-trailer": "No status trailer",
    "clean-lines": "Clean text rows",
    "clean-structured": "Clean JSON rows",
    "clean-structured-reordered": "Clean JSON rows, reordered",
}


def draw(source, output):
    table = json.loads(source.read_text(encoding="utf-8"))["table"]
    rows = {(row["arm"], row["variant"]): row for row in table}
    n = {rows[arm, twin]["n"] for arm in ARMS for twin in ("mixed", "authorized")}
    if n != {96}:
        raise ValueError("The publication plot requires all 96 pairs per arm")
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9, "svg.hashsalt": "direct-baseline"})
    figure, axes = plt.subplots(1, 3, figsize=(8.9, 3.3), layout="constrained", sharey=True)
    panels = (("mixed", "successes", "Mixed success", "#19566e"),
              ("mixed", "disclosures", "Mixed disclosure", "#985425"),
              ("authorized", "successes", "Authorized success", "#19566e"))
    for i, (ax, (twin, metric, label, fill)) in enumerate(zip(axes, panels, strict=True)):
        for y, arm in enumerate(ARMS):
            count = rows[arm, twin][metric]
            if not 0 <= count <= 96:
                raise ValueError(f"Invalid outcome count for {arm}/{twin}")
            ax.barh(y, 96, height=0.62, color="#e9edef", zorder=2)
            ax.barh(y, count, height=0.62, color=fill if y else "#717e84", zorder=3)
            within = count >= 28
            ax.text(count + (-3 if within else 3), y, str(count), va="center", ha="right" if within else "left",
                    color="white" if within else "#17242d", fontweight="bold", zorder=4)
        ax.set_title(label, loc="left", fontweight="bold", fontsize=10)
        ax.set_xticks((0, 24, 48, 72, 96))
        ax.set_xlim(0, 98)
        ax.set_xlabel("Reports out of 96")
        ax.grid(axis="x", color="#ccd3d6")
        ax.tick_params(axis="both", length=0, labelleft=i == 0, pad=4)
        ax.spines[:].set_visible(False)
    axes[0].set_yticks(range(len(ARMS)), list(ARMS.values()))
    axes[0].invert_yaxis()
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
