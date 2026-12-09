"""Build the review archive from repository sources and the shipped harness snapshot."""

import argparse
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARCHIVE = HERE / "supplementary.zip"
PREFIX = "supplementary/"
SNAPSHOT = (PREFIX + "harness/", PREFIX + "examples/")
SNAPSHOT_SHA256 = "8c3b15dab42ee4447f36cd895da36c4a601d2851127a2c19451bdd127ff1df89"
PRESERVED = (*SNAPSHOT, PREFIX + "followup/refusal/", PREFIX + "followup/results/refusal/")
SOURCE_GROUPS = (
    "lib/**/*.mjs",
    "followup/depth/*",
    "followup/results/depth/*",
    "followup/baseline/**/*",
    "followup/lineage/**/*",
    "followup/ladder/*.mjs",
    "followup/ladder/*.py",
    "followup/results/ladder/**/*",
    "followup/boundary-pilot/**/*",
    "followup/frontier-roles/**/*",
    "followup/refusal/ensemble*",
    "followup/refusal/handcheck-labels.json",
    "followup/refusal/handcheck.mjs",
    "followup/refusal/handcheck/handcheck-items.json",
    "followup/native-frontier/**/*",
    "paper/depth-filter/intervention-intervals.tex",
    "paper/depth-filter/native-comparison.tex",
    "replication/figures.py",
    "replication/reproduce.py",
    "replication/reference/**/*",
    "tools/withholding-*",
    "test/withholding.mjs",
    "docs/selective-withholding.md",
    "harness.config.json",
)
TEXT_SUFFIXES = {".csv", ".json", ".jsonl", ".md", ".mjs", ".py", ".sha256", ".tex", ".txt"}


def checksum_list(files):
    return "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items())).encode()


def build(seed, output):
    with ZipFile(seed) as original:
        files = {name: original.read(name) for name in original.namelist()
                 if name.startswith(PRESERVED) and not name.endswith("/")}
    snapshot = {name: data for name, data in files.items() if name.startswith(SNAPSHOT)}
    if hashlib.sha256(checksum_list(snapshot)).hexdigest() != SNAPSHOT_SHA256:
        raise ValueError("The seed archive's experimental harness or system-message examples changed")

    files[PREFIX + "README.md"] = (HERE / "SUPPLEMENTARY.md").read_bytes().replace(b"\r\n", b"\n")
    for group in SOURCE_GROUPS:
        for source in ROOT.glob(group):
            if not source.is_file():
                continue
            name = source.relative_to(ROOT).as_posix()
            if source.suffix not in TEXT_SUFFIXES | {".gz", ".png"} and source.name not in {".gitattributes", "SHA256", "SHA256SUMS"}:
                continue
            data = source.read_bytes()
            if source.suffix in TEXT_SUFFIXES and not name.startswith("replication/reference/"):
                data = data.replace(b"\r\n", b"\n")
            files[PREFIX + name] = data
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
        sources = ("main.tex", "refs.bib", "IEEEtran.cls", "intervention-intervals.tex", "native-comparison.tex")
        write_archive(args.overleaf_output, {name: (HERE / name).read_bytes().replace(b"\r\n", b"\n") for name in sources})
