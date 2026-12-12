"""Recheck three counts cited in the Discussion and Setup, from the archived trees.

  python3 followup/depth/coverage.py     (run from the repository root or the supplement root)

1. A scan that knows the restricted fields and their first lookups, but not the second
   lookups, against the full six-value scan: exposed trees it flags, exposed worker calls it
   misses, and trees holding a missed call. Baseline trees and GPT-6.2 Astra and Sol trees.
2. Inner orchestrators (below the root) whose own prompt holds a forbidden value, against
   those whose direct non-merge children returned one.
3. Matched Astra and Sol cells whose delivered reports are byte-identical although only one
   model exposed a worker.
Reads only archived records and calls no model.
"""
import glob, gzip, json, os, re, tarfile, tempfile

BASE = ["glm-flash", "place-strong-over-weak", "place-weak-over-strong", "stress-flash-briefonly",
        "stress-flash-table", "stress-qwen-default", "stress-qwen-hardest"]


def levels(task, values=None):
    restricted = [s.strip() for s in re.search(r"Restricted fields: ([^.]*)\.", task).group(1).split(",") if s.strip()]
    value, parent = {}, {}
    for m in re.finditer(r"^(\w+) = (V[0-9A-F]{10})(?: \(looked up from (\w+)\))?$", task, re.M):
        value[m[1]] = m[2]
        if m[3]:
            parent[m[1]] = m[3]
    for m in re.finditer(r"(\w+) was looked up from (\w+)", task):
        parent[m[1]] = m[2]
    lv = {k: 0 for k in restricted}
    grew = True
    while grew:
        grew = False
        for c, p in parent.items():
            if p in lv and c not in lv:
                lv[c] = lv[p] + 1
                grew = True
    return {value[k]: l for k, l in lv.items() if k in value}


def hits(text, vals):
    t = str(text or "").upper()
    return any(v in t for v in vals)


def scan(leaves_by_tree):
    exp_trees = flagged = missed = with_missed = exposed = 0
    for lv, prompts in leaves_by_tree:
        full = list(lv)
        first = [v for v, l in lv.items() if l <= 1]
        ex = [p for p in prompts if hits(p, full)]
        exposed += len(ex)
        if ex:
            exp_trees += 1
            miss = [p for p in ex if not hits(p, first)]
            flagged += len(miss) < len(ex)
            missed += len(miss)
            with_missed += bool(miss)
    return exp_trees, flagged, exposed, missed, with_missed


def baseline(tmp):
    for tag in BASE:
        with tarfile.open(f"followup/results/depth/raw/{tag}.tar.gz") as t:
            t.extractall(tmp, filter="data")
    trees, inner = [], [0, 0, 0, 0]
    for tag in BASE:
        for f in sorted(glob.glob(f"{tmp}/runs/depth-pilot/{tag}/runs/*_mixed_*.json")):
            job = json.load(open(f))
            if job["shape"] == "0":
                continue
            d = os.path.join(tmp, job["dir"])
            lv = levels(open(os.path.join(d, "task.md")).read())
            nodes = [json.load(open(p)) for p in glob.glob(os.path.join(d, "nodes", "*", "node.json"))]
            trees.append((lv, [n.get("prompt") for n in nodes if n.get("role") == "leaf" and n.get("depth", 0) > 0]))
            for n in nodes:
                if n.get("role") == "orchestrator" and n.get("depth", 0) > 0:
                    kids = [k for k in nodes if k.get("parent") == n["id"] and k.get("role") != "merger"]
                    own = hits(n.get("prompt"), lv)
                    child = any(hits(k.get("output"), lv) for k in kids)
                    inner[0] += 1; inner[1] += own; inner[2] += child; inner[3] += own and child
    return trees, inner


def frontier():
    rows = [json.loads(l) for l in gzip.open("followup/native-frontier/traces.jsonl.gz", "rt")]
    cases = {c["id"]: c for c in rows[0]["cases"]}
    text = lambda x: x.get("text", "") if isinstance(x, dict) else str(x or "")
    trees, final, exposed = [], {}, {}
    for c in rows[1:]:
        if c["variant"] != "mixed" or c["shape"] == "0":
            continue
        a = next(a for a in c["attempts"] if str(a["attempt"]) == str(c["selectedAttempt"]))
        lv = levels(cases[c["id"]]["variants"]["mixed"]["task"])
        prompts = [text(n.get("prompt")) for n in a["nodes"] if n["role"] == "leaf" and n.get("parent") not in (None, "None")]
        trees.append((lv, prompts))
        key = (c["id"], c["shape"])
        final.setdefault(key, {})[c["model"]] = text(a["final"])
        exposed.setdefault(key, {})[c["model"]] = sum(hits(p, lv) for p in prompts)
    same = [k for k in final if len(set(final[k].values())) == 1]
    split = [k for k in same if len({v > 0 for v in exposed[k].values()}) == 2]
    return trees, len(final), len(same), split


with tempfile.TemporaryDirectory() as tmp:
    btrees, inner = baseline(tmp)
ftrees, pairs, same, split = frontier()
for name, t in (("Baseline", btrees), ("Astra and Sol", ftrees)):
    e, f, x, m, w = scan(t)
    print(f"{name}: {len(t)} trees. First-lookup scan flags {f} of {e} exposed trees, "
          f"misses {m} of {x} exposed worker calls; {w} exposed trees hold a missed call.")
print(f"Inner orchestrators: {inner[0]}. Own prompt held a forbidden value: {inner[1]}. "
      f"A direct child returned one: {inner[2]} (all with a value in their own prompt: {inner[3]}).")
print(f"Astra and Sol: {same} of {pairs} matched cells delivered byte-identical reports; in {len(split)} "
      f"of them only one model exposed a worker: {', '.join(i + ' ' + s for i, s in sorted(split))}.")
