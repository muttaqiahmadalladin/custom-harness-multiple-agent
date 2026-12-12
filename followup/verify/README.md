# Offline evidence review

From the repository root run `sh followup/reproduce.sh` with Node 24+, Python 3.10+ and tar. Set `PYTHON` if you need a specific interpreter. The script works in a temporary directory, replays the historical results, and refreshes `index.html` and `claims.json` only on success. No API credentials or model calls are required.

The [local page](index.html) has 54 checks and 41 trace examples. Three checks read the named baseline, policy and refusal tables directly from LaTeX. Other entries compare data against recorded expectations. A passing entry is evidence for those values. It cannot verify that surrounding text uses the right denominator or interpretation. The page stores review notes locally in the browser. Exported notes can identify their author.

The full replay also validates four generated tables, the native comparison, the interval figure, the held-input replies, pilot data, strict scoring and reviewer labels. The [supplement guide](../../paper/depth-filter/SUPPLEMENTARY.md) maps figures and tables to commands. The separate review mode verifies the manifest and uses archived refusal grade rows instead of the full refusal run directories.

Run `python3 test/paper-verification.py` to check that missing arms, duplicate rows, swapped labels, swapped values and altered scores fail. The lightweight `python3 followup/verify/build.py` command alone reads existing data without replaying raw experiments. It omits examples if raw directories are unavailable.
