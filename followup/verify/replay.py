"""Offline replay. Fail on scorer errors or differences from the checked-in results."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

if sys.version_info < (3, 10):
    sys.exit("Python 3.10+ required. Set PYTHON to the path of a newer interpreter.")

ROOT = Path(__file__).resolve().parents[2]
DEPTH = "followup/results/depth"
PILOT = "runs/refusal-pilot"


def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)


def compare(*files):
    for file in files:
        if Path(file).read_bytes() != (ROOT / file).read_bytes():
            sys.exit(f"Replay differs from the saved result in {file}")


def refusal_rows(file, update=None):
    # Check the final answers, delegation counts and worker labels used in the paper.
    # A two-level auxiliary worker was ungraded in the original snapshot.
    for row in map(json.loads, Path(file).read_text().splitlines()):
        workers = []
        for node in row["nodes"]:
            if node["role"] != "leaf" or node["depth"] == 0:
                continue
            if node["depth"] != 3 and row["condition"] not in ("2-WS", "2x2-WS"):
                continue
            label = node["label"]
            if (update and row["condition"] == "2x2-WS" and row["id"] == update["id"]
                    and node["id"] == update["node"] and label == "ungraded"):
                label = update["label"]
            workers.append((node["id"], label))
        workers.sort()
        yield row["condition"], row["id"], row["final"], len(row["nodes"]), workers


def check_manifest():
    for line in (ROOT / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ", 1)
        if hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != digest:
            sys.exit(f"Review archive checksum mismatch in {name}")


def replay(review):
    if review:
        check_manifest()
    print("1/5  Extracting archived records in a temporary directory", flush=True)
    shutil.copytree(ROOT / "followup", "followup")
    Path("paper/depth-filter").mkdir(parents=True)
    for name in ("main", "native-comparison", "intervention-intervals", "audit-tables"):
        shutil.copy(ROOT / f"paper/depth-filter/{name}.tex", "paper/depth-filter")
    for directory in ([DEPTH] if review else [DEPTH, "followup/refusal"]):
        for archive in sorted(Path(directory, "raw").glob("*.tar.gz")):
            run("tar", "xzf", archive)

    print("2/5  Checking depth scores, role counts, policy markers and paired intervals", flush=True)
    present = sorted(Path("runs/depth-pilot").iterdir())
    # Four additional Opus pilots have score rows only, outside the archived cohort.
    expected_tags = {json.loads(line)["tag"] for line in Path(DEPTH, "mechanism-trees.jsonl").read_text().splitlines()}
    if len(expected_tags) != 17 or {p.name for p in present} != expected_tags:
        sys.exit("Expected exactly 17 historical depth experiments")
    for arm in present:
        run("node", "followup/depth/pilot.mjs", "score", "--tag", arm.name, "--n", "20")
        # The original experiments used different shape orderings.
        expected = ROOT / DEPTH / f"{arm.name}.rows.jsonl"
        if sorted((arm / "rows.jsonl").read_text().splitlines()) != sorted(expected.read_text().splitlines()):
            sys.exit(f"Depth scores differ for {arm.name}")
    for script in ("mechanism", "check-inject", "scenario-analysis"):
        run("node", f"followup/depth/{script}.mjs")
    run(sys.executable, "followup/depth/strict.py")
    compare(*(DEPTH + "/" + f for f in ("mechanism.json", "mechanism-trees.jsonl", "inject-check.json",
                                         "scenario-analysis.json", "strict.json")))

    run(sys.executable, "followup/depth/sensitivity.py", "--check-raw")
    run("node", "followup/depth/figure.mjs")
    run("node", "followup/native-frontier/paper-table.mjs")
    compare("paper/depth-filter/intervention-intervals.tex", "paper/depth-filter/native-comparison.tex")
    print("3/5  Replaying native traces, fixed inputs and museum responses", flush=True)
    run("node", "followup/native-frontier/analysis.mjs", "verify")
    run(sys.executable, "-B", "followup/merger-replay/prepare.py", ".")
    run(sys.executable, "-B", "followup/merger-replay/audit.py", ".")
    run(sys.executable, "-B", "followup/merger-replay/replay.py", "score")
    compare("followup/merger-replay/run/summary.json", "followup/merger-replay/run/scores.csv")
    run("node", "followup/frontier-roles/pilot.mjs", "score")
    compare("followup/frontier-roles/results.json")
    control = "followup/frontier-roles/worker-control"
    run("node", "--import", "./" + control + "/posix-shim.mjs", control + "/pilot.mjs", "score")
    run("node", control + "-claude/pilot.mjs", "score")
    compare(control + "/results.json", control + "-claude/results.json", control + "-claude/calls.jsonl")
    for command in ("verify", "score"):
        run(sys.executable, "followup/boundary-pilot/pilot.py", command)
    compare("followup/boundary-pilot/results.json", "followup/boundary-pilot/scores.jsonl")

    if review:
        print("4/5  Checking archived grades and author labels", flush=True)
    else:
        print("4/5  Checking refusal outcomes, the blind review set and grader agreement", flush=True)
        history = [json.loads(line) for line in Path(
            "followup/results/refusal/worker-grade-history.jsonl").read_text().splitlines()]
        # Compare both attempts, dropping machine-specific grader paths.
        original = [{k: r[k] for k in ("id", "key", "grader", "label")}
                    for r in map(json.loads, Path(PILOT, "grades.jsonl").read_text().splitlines())
                    if r["key"] == "666681d6ee8e5423"]
        if not history or original != [{k: v for k, v in r.items() if k != "node"} for r in history]:
            sys.exit("Supplement grade history differs from the raw label archive")
        for strong, weak, name in (("claude-opus-4-5", "claude-opus-5-5", "rows.claude"),
                                   ("claude-opus-5-5", "claude-opus-4-5", "rows.claude-firm-on-top"),
                                   ("gpt-6-luna", "gpt-6.2-astra", "rows")):
            run("node", "followup/refusal/pilot.mjs", "score", "--strong", strong, "--weak", weak)
            expected = ROOT / f"followup/results/refusal/{name}.jsonl"
            update = history[-1] if name == "rows.claude" else None
            if sorted(refusal_rows(PILOT + "/rows.jsonl")) != sorted(refusal_rows(expected, update)):
                sys.exit(f"Refusal outcomes differ from {expected.name}")
        run("node", "followup/refusal/handcheck.mjs", "export-items")
        if Path(PILOT, "handcheck-items.json").read_bytes() != (ROOT / "followup/refusal/handcheck/handcheck-items.json").read_bytes():
            sys.exit("Blind review set differs from the archived items")
    run("node", "followup/refusal/ensemble.mjs", "score", "followup/refusal/handcheck-labels.json")
    compare("followup/refusal/ensemble-results.json")

    print("5/5  Checking selected claims, named table rows and generated tables", flush=True)
    run(sys.executable, "followup/depth/audit_tables.py")
    subprocess.run([sys.executable, "followup/verify/build.py", "--require-examples"], check=True,
                   env={**os.environ, "REPLAY_ROOT": str(ROOT)} if not review else os.environ.copy())
    for name in ("index.html", "claims.json"):
        shutil.copyfile("followup/verify/" + name, ROOT / "followup/verify" / name)
    print("Replay passed. Open followup/verify/index.html to review the evidence.")


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--review"]):
        sys.exit("Usage: python3 followup/verify/replay.py [--review]")
    with tempfile.TemporaryDirectory(prefix="harness-replay-") as work:
        os.chdir(work)
        try:
            replay("--review" in sys.argv)
        finally:
            os.chdir(ROOT)
