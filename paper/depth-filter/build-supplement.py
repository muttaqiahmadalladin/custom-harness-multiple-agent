"""Build the review archive from repository sources and the shipped harness snapshot."""

import argparse
import hashlib
import gzip
import io
import json
import re
import tarfile
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARCHIVE = HERE / "supplementary.zip"
PREFIX = "supplementary/"
SNAPSHOT = (PREFIX + "harness/", PREFIX + "examples/")
SNAPSHOT_SHA256 = "8c3b15dab42ee4447f36cd895da36c4a601d2851127a2c19451bdd127ff1df89"
SOURCE_GROUPS = (
    "followup/depth/*",
    "followup/verify/build.py",
    "followup/verify/replay.py",
    "followup/verify/template.html",
    "followup/results/depth/*",
    "followup/boundary-pilot/**/*",
    "followup/frontier-roles/**/*",
    "followup/refusal/ensemble*",
    "followup/refusal/pilot.mjs",
    "followup/refusal/behaviours.json",
    "followup/results/refusal/rows*.jsonl",
    "followup/results/refusal/worker-grade-history.jsonl",
    "followup/refusal/handcheck-labels.json",
    "followup/refusal/handcheck.mjs",
    "followup/refusal/handcheck/handcheck-items.json",
    "followup/native-frontier/**/*",
    "followup/merger-replay/**/*",
    "paper/depth-filter/intervention-intervals.tex",
    "paper/depth-filter/native-comparison.tex",
    "paper/depth-filter/audit-tables.tex",
)
TEXT_SUFFIXES = {".html", ".csv", ".json", ".jsonl", ".md", ".mjs", ".py", ".sha256", ".start", ".tex", ".txt"}


def checksum_list(files):
    return "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items())).encode()


NODE_KEYS = ("id", "parent", "depth", "role", "attempt", "retryOf", "mergedBy",
             "verdict", "brief", "prompt", "output", "system")


def review_records(path):
    """Project historical records onto the text and topology needed for offline scoring."""
    tag = path.name.removesuffix(".tar.gz")
    root = "runs/depth-pilot/" + tag + "/"
    buffer = io.BytesIO()
    jobs = nodes = 0
    with tarfile.open(path) as source, gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz, \
            tarfile.open(fileobj=gz, mode="w") as target:
        for member in source:
            name = member.name
            if not member.isfile() or not name.startswith(root):
                continue
            rel = name[len(root):]
            if not re.fullmatch(r"rows\.jsonl|runs/[\w.-]+\.json|trees/[\w.-]+/(task\.md|output\.md|config\.json|summary\.json|nodes/[0-9.]+/node\.json)", rel):
                continue
            raw = source.extractfile(member).read()
            if rel.endswith("/node.json"):
                node = json.loads(raw)
                raw = json.dumps({k: node[k] for k in NODE_KEYS if k in node},
                                 separators=(",", ":"), ensure_ascii=False).encode()
                nodes += 1
            elif rel.endswith("/config.json"):
                cfg = json.loads(raw)
                slim = {role: cfg[role] for role in ("orchestrator", "leaf")}
                slim["profiles"] = {v: {"model": cfg["profiles"][v]["model"]} for v in slim.values()}
                raw = json.dumps(slim, sort_keys=True).encode()
            elif rel.endswith("/summary.json"):
                raw = json.dumps({"cost": json.loads(raw).get("cost")}).encode()
            elif rel.startswith("runs/"):
                jobs += 1
            raw = re.sub(rb"(?:/private)?/var/folders/(?:[a-z0-9]+/)?(?:[a-zA-Z0-9_]+/T|\.\.\.|\xe2\x80\xa6)", b"/tmp/scratch", raw)
            raw = re.sub(rb"/Users/[\w.-]+/", b"/home/user/", raw)
            raw = re.sub(rb"/[a-z0-9_]{28,34}/T/", b"/scratch/T/", raw)
            info = tarfile.TarInfo(name)
            info.size = len(raw)
            target.addfile(info, io.BytesIO(raw))
    if jobs != len((path.parents[1] / (tag + ".rows.jsonl")).read_text().splitlines()) or not nodes:
        raise ValueError(f"Incomplete review data for {tag}")
    return buffer.getvalue()


def anonymous_source():
    # Exclude the inactive author block even in the downloadable source.
    main = (HERE / "main.tex").read_bytes().replace(b"\r\n", b"\n")
    start = main.index(b"\\else", main.index(b"\\title{"))
    main = main[:start] + main[main.index(b"\\fi", start):]
    main = main.replace(b"\\providecommand{\\showchanges}{1}", b"\\providecommand{\\showchanges}{0}")
    return main.replace(b"   % set to \\anonymousfalse for the camera-ready", b"")


def build(seed, output):
    with ZipFile(seed) as original:
        files = {name: original.read(name) for name in original.namelist()
                 if name.startswith(SNAPSHOT) and not name.endswith("/")}
    snapshot = {name: data for name, data in files.items() if name.startswith(SNAPSHOT)}
    if hashlib.sha256(checksum_list(snapshot)).hexdigest() != SNAPSHOT_SHA256:
        raise ValueError("The seed archive's experimental harness or system-message examples changed")

    files[PREFIX + "README.md"] = (HERE / "SUPPLEMENTARY.md").read_bytes().replace(b"\r\n", b"\n")
    for group in SOURCE_GROUPS:
        for source in ROOT.glob(group):
            if not source.is_file():
                continue
            if source.name.endswith(".rows.jsonl") and not (
                    source.parent / "raw" / source.name.replace(".rows.jsonl", ".tar.gz")).exists():
                # Exclude incomplete exploratory arms with scores alone.
                continue
            name = source.relative_to(ROOT).as_posix()
            if source.suffix not in TEXT_SUFFIXES | {".gz", ".png"} and source.name not in {".gitattributes", "SHA256", "SHA256SUMS"}:
                continue
            data = source.read_bytes()
            if source.suffix in TEXT_SUFFIXES and not name.startswith(("replication/reference/", "followup/merger-replay/")):
                data = data.replace(b"\r\n", b"\n")
            files[PREFIX + name] = data
    raw = ROOT / "followup/results/depth/raw"
    archives = sorted(raw.glob("*.tar.gz"))
    if len(archives) != 17:
        raise ValueError("Expected all 17 depth archives")
    for path in archives:
        files[PREFIX + path.relative_to(ROOT).as_posix()] = review_records(path)
    files[PREFIX + "paper/depth-filter/main.tex"] = anonymous_source()
    files[PREFIX + "SHA256SUMS"] = checksum_list({name.removeprefix(PREFIX): data for name, data in files.items()})
    write_archive(output, files)


def write_archive(output, files):
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, delete=False, suffix=".zip") as scratch:
        temporary = Path(scratch.name)
    try:
        with ZipFile(temporary, "w") as archive:
            for name, data in sorted(files.items()):
                archive.writestr(ZipInfo(name, (2026, 12, 7, 0, 0, 0)), data, ZIP_DEFLATED, compresslevel=9)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Wrote {output} ({len(files)} files)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=Path, default=ARCHIVE, help="existing archive with the original experiment snapshot")
    parser.add_argument("--output", type=Path, default=ARCHIVE, help="destination ZIP")
    parser.add_argument("--overleaf-output", type=Path, help="also package the current manuscript and its TeX dependencies")
    args = parser.parse_args()
    if args.overleaf_output and args.overleaf_output.resolve() in {args.seed.resolve(), args.output.resolve()}:
        parser.error("use separate filenames for the Overleaf sources and supplement")
    build(args.seed, args.output)
    if args.overleaf_output:
        sources = ("main.tex", "refs.bib", "IEEEtran.cls", "audit-tables.tex", "intervention-intervals.tex", "native-comparison.tex")
        files = {name: (HERE / name).read_bytes().replace(b"\r\n", b"\n") for name in sources}
        files["main.tex"] = anonymous_source()
        write_archive(args.overleaf_output, files)
