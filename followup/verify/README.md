# Claim verification

`index.html` lists every numerical claim in the paper (40 claims, including the
three results tables cell by cell) beside the same number recomputed from the
committed result files, with raw records to check by eye and a sign-off.

Open `index.html` in a browser. For each claim: compare Paper with Data, open the
raw examples where offered, and press "I checked this" or "Problem". When done,
press "Export sign-off" and commit the downloaded file to `signoffs/`.

To rebuild after the paper or the data changes, from the repository root:

    python3 followup/verify/build.py

It prints any claim or table cell where the paper and the data disagree. The
numbers come from committed files only. The raw examples are read from the run
directories, so extract the archives first (see
`followup/results/depth/raw/README.md`) or the page is built without examples.

What the page does not check: that the committed result files follow from the raw
records (run the two commands in the raw READMEs for that; they reproduce the
files exactly), and anything that is not a number, such as the wording of a
conclusion.
