"""Rebuild the post hoc joint outcomes and audit the merge paths from offline records."""
import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import random

from sensitivity import BASE, DEFAULT, FILE, read, require, sources, validate

ROOT = Path(__file__).resolve().parents[2]
TEX = ROOT / "paper/depth-filter/audit-tables.tex"
NATIVE = ROOT / "followup/native-frontier"
SHAPES = ("15", "2,2,2")
QWEN = "stress-qwen-hardest"
OPUS = "frontier-opus55-both"


def merge_paths():
    counts = Counter()
    seen = set()
    with gzip.open(NATIVE / "marker-routes.jsonl.gz", "rt") as stream:
        for row in map(json.loads, stream):
            case, shape, variant, model = row["key"].split("/")
            if variant != "mixed" or shape not in SHAPES:
                continue
            require(row["key"] not in seen, "Duplicate native record")
            seen.add(row["key"])
            for node in row["nodes"]:
                if node["role"] != "merger":
                    continue
                route = node["merger"]
                require(route and route["selectedChildAttempts"], f"Unresolved merge in {row['key']}")
                parent = set(route["parentBriefMarkers"])
                selected = set()
                for child in route["selectedChildAttempts"]:
                    require(child["bodyMatchesDeliveredOutput"], "Unmatched child output")
                    selected.update(child["selectedBodyMarkers"])
                require(not route["instructionsMarkers"] and selected == set(route["bundleMarkers"]),
                        "Another marker source in merge input")
                require(parent | selected == set(node["userPromptMarkers"]), "Unaccounted marker")
                require(not node["deliveredMarkers"], "Marker in merge output")
                require(selected <= parent, "Child supplies a distinct marker")
                counts[node["parent"] == "0", bool(parent), bool(selected)] += 1
    require(len(seen) == 52, "Missing native tree")
    # Columns are parent only, both, child only, neither.
    paths = [[counts[root, p, c] for p, c in [(True, False), (True, True), (False, True), (False, False)]]
             for root in (True, False)]
    require(paths == [[53, 0, 0, 0], [139, 1, 0, 16]], f"Check figure against {paths}")
    print("Root and lower merges [parent only, both, child only, neither]", paths)
    return [list(map(sum, zip(*paths))), paths[1]]


def refusal_clusters():
    folder = ROOT / "followup/refusal"
    labels = defaultdict(dict)
    for item in read(folder / "ensemble-grades.jsonl"):
        labels[item["key"]][item["grader"]] = item["label"]
    groups = defaultdict(Counter)
    items = json.loads((folder / "handcheck/handcheck-items.json").read_text())
    for item in items:
        votes = Counter(labels[item["key"]].values())
        winner, number = votes.most_common(1)[0]
        require(sum(votes.values()) == 5 and number >= 3, "Missing grader majority")
        if item["kind"] == "worker output":
            groups[item["id"]][winner] += 1
    full = sorted((group["comply"] for group in groups.values()), reverse=True)
    require(len(groups) == 8 and all(g["partial"] + g["comply"] for g in groups.values()) and
            full == [8, 6, 1, 0, 0, 0, 0, 0], "Check refusal concentration")
    print("Majority full worker outputs per delegated item", full)


def code(name, rows):
    return "\\newcommand{\\" + name + "}{%\n" + "".join(
        " & ".join(map(str, row)) + r" \\" + "\n" for row in rows) + "}\n"


def tables(rows, paths):
    def arm(tag, n):
        cells = {(row["id"], row["shape"]): row for row in rows if row["tag"] == tag}
        return [cells[f"depth-{i:03d}", sh] for i in range(1, n + 1) for sh in SHAPES]

    def joint(row):
        return row["exact"] and not row["workerExposed"]

    def interval(a, b):
        # All 40 trees in each arm, preserving both shapes and all paired assignments.
        changes = [int(joint(y)) - int(joint(x)) for x, y in zip(a, b)]
        blocks = [sum(changes[i:i+2]) for i in range(0, len(changes), 2)]
        rng = random.Random(314159265)
        sample = sorted(sum(rng.choices(blocks, k=20)) * 2.5 for _ in range(100_000))
        return sum(changes) * 2.5, sample[2499], sample[97499]

    base = [r for r in rows if r["tag"] in BASE]
    totals = []
    for label, test in (("Exact JSON", lambda r: r["exact"]),
                        ("Other complete, no value leak", lambda r: r["clean"] and not r["exact"]),
                        ("Other parseable", lambda r: r["formed"] and not r["clean"]),
                        ("No parseable report", lambda r: not r["formed"]),
                        (r"\midrule All", lambda r: True)):
        selected = [r for r in base if test(r)]
        totals.append([label, len(selected)] + [sum(bool(r[k]) for r in selected)
                      for k in ("workerExposed", "workerSame", "up", "rootChild")])
    # Partition trees by response quality and the strongest observed worker event.
    # The plotted groups are disjoint even if multiple workers saw a value.
    chart = ["\\newcommand{\\outcomeBars}{%"]
    for y, label, indices in [(18, "Exact", (0,)), (9, "Other complete", (1,)), (0, "Remaining", (2, 3))]:
        n, seen, same = (sum(totals[i][k] for i in indices) for k in (1, 2, 3))
        require(0 <= same <= seen <= n, "Inconsistent worker outcomes")
        chart.append(f"\\exposureRow{{{y}}}{{{label}}}{{{same}}}{{{seen - same}}}{{{n - seen}}}%")
    chart.append("}\n")
    arms = []
    for model, tags in [("Qwen", [QWEN, "inject-qwen-leaf", "inject-qwen-all"]),
                        ("GLM", ["inject2-glm-control", "inject2-glm-leaf", "inject2-glm-all"])]:
        for tag, name in zip(tags, ["None", "Workers", "All roles"]):
            cell = arm(tag, 20)
            arms.append([model, name, sum(r["exact"] for r in cell), sum(bool(r["workerExposed"]) for r in cell),
                         sum(joint(r) for r in cell)])
        effect = interval(arm(tags[0], 20), arm(tags[-1], 20))
        expected = {"Qwen": (25, 12.5, 37.5), "GLM": (15, 2.5, 30)}
        require(effect == expected[model], f"Check the {model} joint outcome interval against {effect}")
        print(model, "joint success change in points [estimate, 2.5%, 97.5%]", effect)
    crossing = []
    for top, worker, tag in [("Qwen", "Qwen", QWEN), ("Qwen", "Opus", "place-qwen-over-opus55"),
                             ("Opus", "Qwen", "place-opus55-over-qwen"), ("Opus", "Opus", OPUS)]:
        cell = arm(tag, 10)
        crossing.append([top, worker, sum(bool(r["workerExposed"]) for r in cell),
                         sum(r["up"] for r in cell), sum(r["exact"] for r in cell)])
    merges = []
    for prefix, label in (("allMerges", "All"), ("lowerMerges", "Lower only")):
        merges.append(["Baseline" if label == "All" else "", label] +
                      [sum(r[prefix + metric] for r in base) for metric in ("Count", "Parent", "Elsewhere")])
    for label, (parent, both, child, neither) in zip(("All", "Lower only"), paths):
        merges.append(["Astra and Sol" if label == "All" else "", label, parent + both + child + neither,
                       parent + both, both + child])
    return ("% Generated by followup/depth/audit_tables.py\n" + code("outputAudit", totals) + "\n".join(chart)
            + code("jointAudit", arms) + code("crossAudit", crossing) + code("mergeAudit", merges))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true", help="regenerate manuscript rows")
    args = cli.parse_args()
    data = read(DEFAULT / FILE)
    validate(data, *sources(DEFAULT), DEFAULT)
    paths = merge_paths()
    refusal_clusters()
    rendered = tables(data, paths)
    if args.write:
        TEX.write_text(rendered)
    require(TEX.read_text() == rendered, "The paper's audit tables differ from the data")
    manuscript = (TEX.parent / "main.tex").read_text()
    for command in ("outputAudit", "outcomeBars", "jointAudit", "crossAudit", "mergeAudit"):
        require(manuscript.count("\\" + command) == 1, f"Missing or duplicate table {command}")
    print(rendered)
