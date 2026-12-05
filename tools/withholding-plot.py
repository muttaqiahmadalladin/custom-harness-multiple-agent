import json
import sys
from pathlib import Path

import matplotlib.pyplot as plt

result_file = Path(sys.argv[1])
data = json.loads(result_file.read_text(encoding="utf-8"))
effects = [row for row in data["effects"] if row["type"] != "overall"]
figure, ax = plt.subplots(figsize=(7.0, 3.4), layout="constrained")
ax.axvline(0, color="#5a6676", linestyle="--", linewidth=1)
labels = {"independent": "Independent fields", "direct": "Direct dependency", "two-step": "Two-step dependency"}
for i, row in enumerate(effects):
    ax.hlines(i, row["lowPP"], row["highPP"], color="#145d8f", linewidth=2)
    ax.scatter(row["differencePP"], i, color="#145d8f", s=38, zorder=3)
ax.set_yticks(range(len(effects)), [f"{labels[row['type']]} (n={row['n']})" for row in effects])
ax.invert_yaxis()
ax.set_xlabel("Dependency-aware minus field-only success (percentage points)")
ax.set_title(f"Selective withholding · {data['stage']} scenarios", loc="left")
ax.spines[["top", "right"]].set_visible(False)
figure.savefig(result_file.with_name("paired-difference.svg"))
figure.savefig(result_file.with_name("paired-difference.png"), dpi=200)
