"""Project the local study records into a release directory without altering the originals."""

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from reproduce import POLICIES, STAGES, VARIANTS, digest, read_json, require, results_digest, write_json

PRIVATE = re.compile(r"[a-z]:[\\/]|/(?:Users|home)/|sk-[\w-]{16,}|(?:api[-_ ]?key|authorization)\s*[:=]|Bearer\s+[\w.-]+", re.I)


def trace_for_release(file):
    data = read_json(file)
    name = file.stem
    if name == "completed":
        require(set(data) == {"elapsedMs"}, f"Unexpected timing fields in {file.name}")
    else:
        call = {"raw", "usage", "ms"}
        if name == "direct":
            require(set(data) == call | {"run", "agents", "error"}, "Unexpected direct trace fields")
            data = {key: value for key, value in data.items() if key not in {"run", "error"}}
        elif name.endswith(("worker-0", "worker-1")):
            require(set(data) == call | {"finish"}, "Unexpected worker trace fields")
        else:
            policy = call | {"workerHash", "released", "workersMalformed"}
            expected = policy if data["released"]["stopped"] else policy | {"finish"}
            require(set(data) == expected, "Unexpected policy trace fields")
    require(not PRIVATE.search(json.dumps(data)), f"Private data candidate in {file.name}")
    return data


def export(source, output):
    require(not output.exists() and not output.is_relative_to(source), "Choose a new destination outside the original run")
    output.mkdir(parents=True)
    (output / ".gitattributes").write_text("* -text\nfreeze-seal.json whitespace=cr-at-eol\n", encoding="utf-8", newline="\n")
    names = ("frozen.json", "freeze-seal.json", "pilot-protocol.json", "dev-cases.json", "heldout-cases.json")
    for name in names:
        require(not PRIVATE.search((source / name).read_text(encoding="utf-8")), f"Private data candidate in {name}")
        shutil.copyfile(source / name, output / name)
    baseline = {}
    for stage in STAGES:
        arms = POLICIES if stage == "live" else ("direct", *POLICIES)
        prefixes = tuple(f"{arm}-" for arm in POLICIES) if stage == "live" else ("",)
        workers = [f"{prefix}worker-{i}" for prefix in prefixes for i in (0, 1)]
        stems = (*workers, *arms, "completed") if stage == "pilot" else (*workers, *arms)
        cases = read_json(source / ("dev-cases.json" if stage == "pilot" else "heldout-cases.json"))
        if stage == "live":
            ids = read_json(source / "frozen.json")["live"]
            cases = [case for case in cases if case["id"] in ids]
        with (output / f"{stage}-traces.jsonl").open("w", encoding="utf-8", newline="\n") as handle:
            for case in cases:
                for variant in VARIANTS:
                    directory = source / stage / case["id"] / variant
                    traces = {name: trace_for_release(directory / f"{name}.json") for name in stems}
                    row = {"id": case["id"], "variant": variant, "traces": traces}
                    handle.write(json.dumps(row, separators=(",", ":"), ensure_ascii=False) + "\n")
        analysis = source / "analysis" / stage
        baseline[stage] = results_digest(read_json(analysis / "results.json"))
        shutil.copyfile(analysis / "table.csv", output / f"{stage}-table.csv")
    write_json(output / "historical-results.json", baseline)
    figures = output / "figures"
    figures.mkdir()
    shutil.copyfile(source / "paper/figures/heldout-outcomes.png", figures / "figure-1-heldout-outcomes.png")
    shutil.copyfile(source / "analysis/heldout/paired-difference.png", figures / "figure-2-paired-difference.png")
    checksums = [f"{digest(file.read_bytes())}  {file.relative_to(output).as_posix()}" for file in sorted(output.rglob("*"))
                 if file.is_file() and file.name != ".gitattributes"]
    (output / "SHA256SUMS").write_text("\n".join(checksums) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original_run", type=Path)
    parser.add_argument("new_reference_directory", type=Path)
    args = parser.parse_args()
    export(args.original_run.resolve(), args.new_reference_directory.resolve())
