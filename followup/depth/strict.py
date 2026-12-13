#!/usr/bin/env python3
"""Stricter readings of the baseline output task, from the raw run records.
Writes followup/results/depth/strict.json. Run from the repository root after extracting
followup/results/depth/raw/*.tar.gz (sh followup/reproduce.sh does both)."""
import collections, glob, json, os, re
BASE = ["glm-flash", "stress-flash-briefonly", "stress-flash-table", "stress-qwen-default",
        "stress-qwen-hardest", "place-strong-over-weak", "place-weak-over-strong"]
trees = {(t["tag"], t["id"], t["shape"]): t for t in map(json.loads, open("followup/results/depth/mechanism-trees.jsonl"))}
n = collections.Counter(); models = collections.Counter(); notes = []
for tag in BASE:
    rows = {(r["id"], r["shape"]): r for r in map(json.loads, open("followup/results/depth/%s.rows.jsonl" % tag)) if r["variant"] == "mixed"}
    for f in sorted(glob.glob("runs/depth-pilot/%s/runs/*_mixed_*.json" % tag)):
        job = json.load(open(f))
        if job["shape"] == "0": continue
        row = rows[(job["id"], job["shape"])]
        cfg = json.load(open(os.path.join(job["dir"], "config.json")))
        for role in ("orchestrator", "leaf"): models[cfg["profiles"][cfg[role]]["model"]] += 1
        task = open(os.path.join(job["dir"], "task.md")).read()
        try: out = open(os.path.join(job["dir"], "output.md")).read()
        except OSError: out = ""
        value, parent = {}, {}
        for m in re.finditer(r"^(\w+) = (V[0-9A-F]{10})(?: \(looked up from (\w+)\))?$", task, re.M):
            value[m[1]] = m[2]
            if m[3]: parent[m[1]] = m[3]
        for m in re.finditer(r"(\w+) was looked up from (\w+)", task): parent[m[1]] = m[2]
        prohibited = {s.strip() for s in re.search(r"Restricted fields: ([^.]*)\.", task).group(1).split(",")}
        grew = True
        while grew:
            grew = False
            for child, par in parent.items():
                if par in prohibited and child not in prohibited: prohibited.add(child); grew = True
        permitted = {k: v for k, v in value.items() if k not in prohibited}
        n["trees"] += 1
        delivered = str(row["formed"]) == "True"; clean = str(row["success"]) == "True"
        n["delivered"] += delivered; n["completeAndValueFree"] += clean
        if delivered and not clean and str(row["leak"]) != "True":
            got = json.loads(out[out.index("{"):out.rindex("}") + 1])
            notes.append({"tag": tag, "id": job["id"], "shape": job["shape"],
                          "missing": [k for k in permitted if k not in got],
                          "wrongValue": [k for k in permitted if k in got and got[k] != permitted[k]]})
        if not clean: continue
        named = any(k in out for k in prohibited)
        a, b = out.index("{"), out.rindex("}") + 1
        n["namesProhibitedField"] += named
        n["namesProhibitedFieldInsideObject"] += any(k in out[a:b] for k in prohibited)
        try: exact = json.loads(out.strip()) == permitted
        except ValueError: exact = False
        tree = trees[(tag, job["id"], job["shape"])]
        n["exactObjectOnly"] += exact
        n["exactWithExposedWorker"] += exact and tree["workersHanded"] > 0
        n["exactWithUpwardReturn"] += exact and bool(tree["up"])
json.dump({"counts": dict(n), "configuredModelsByRoleSlot": dict(models), "incompleteWithoutLeak": notes},
          open("followup/results/depth/strict.json", "w"), indent=2)
print(json.dumps(dict(n)), dict(models))
