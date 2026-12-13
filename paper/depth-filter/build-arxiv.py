#!/usr/bin/env python3
"""Builds the named preprint from main.tex: arxiv/main.tex, arxiv/main.pdf and arxiv-source.tar.gz.
main.tex itself stays anonymous. Run from paper/depth-filter:  python3 build-arxiv.py"""
import os, re, shutil, subprocess, tarfile
REPO = "https://github.com/muttaqiahmadalladin/custom-harness-multiple-agent"
s = open("main.tex").read()
def rep(a, b):
    global s
    assert a in s, a[:40]; s = s.replace(a, b)
rep("\\anonymoustrue", "\\anonymousfalse")
# Ship without the red review marks.
s = s.replace("\\providecommand{\\showchanges}{1}", "\\providecommand{\\showchanges}{0}")
# The venue block would read as if the paper were accepted there.
i = s.index("% NDSS block"); j = s.index("\\maketitle")
s = s[:i] + s[j:]
rep("The anonymous supplement includes", "The study repository (\\url{%s}) includes" % REPO)
s = re.sub(r"^% (Target venue|co-located|US letter|Uses the IEEEtran).*\n", "", s, flags=re.M)
s = re.sub(r"^% Before submission.*\n% citations.*\n% Do not attest.*\n", "", s, flags=re.M)
os.makedirs("arxiv", exist_ok=True)
open("arxiv/main.tex", "w").write(s)
for f in ["IEEEtran.cls", "refs.bib", "audit-tables.tex", "intervention-intervals.tex", "native-comparison.tex"]:
    shutil.copy(f, "arxiv/" + f)
subprocess.run(["tectonic", "--keep-intermediates", "main.tex"], cwd="arxiv", check=True, capture_output=True)
with tarfile.open("arxiv-source.tar.gz", "w:gz") as t:
    for f in ["main.tex", "main.bbl", "IEEEtran.cls", "refs.bib", "audit-tables.tex", "intervention-intervals.tex", "native-comparison.tex"]:
        t.add("arxiv/" + f, arcname=f)
for f in os.listdir("arxiv"):
    if f.split(".")[-1] in ("aux", "log", "out", "blg"): os.remove("arxiv/" + f)
print("wrote arxiv/main.pdf and arxiv-source.tar.gz")
