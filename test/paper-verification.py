from pathlib import Path
from tempfile import TemporaryDirectory
import shutil, subprocess, sys
# Every mutation is made in a throwaway copy of the manuscript or derived scores.
with TemporaryDirectory() as td:
    wd=Path(td)
    shutil.copytree("followup",wd/"followup", ignore=shutil.ignore_patterns("raw"))
    (wd/"paper/depth-filter").mkdir(parents=True)
    tex=wd/"paper/depth-filter/main.tex"
    src=Path("paper/depth-filter/main.tex").read_text()
    def check(case, s, expected):
        tex.write_text(s)
        out=subprocess.run([sys.executable,"followup/verify/build.py"],cwd=wd,capture_output=True,text=True)
        print(case, out.returncode, (out.stderr or out.stdout).splitlines()[0][:150])
        assert out.returncode == expected
    check("unmodified",src,0)
    check("baseline number",src.replace('GLM, default & 2 & 10', 'GLM, default & 2 & 11'),1)
    check("baseline duplicate",src.replace('GLM, default & 2 & 10','GLM, default & 15 & 10'),1)
    check("missing arm", '\n'.join(l for l in src.splitlines() if 'Qwen & None & 39' not in l), 1)
    check("arm changed",src.replace('Qwen & None & 39', 'Qwen & All roles & 39'),1)
    check("swapped refusal outcomes",src.replace('Luna alone & 0 & 0 & 0 & 30','Luna alone & 0 & 3 & 1 & 26').replace('Astra alone & 0 & 3 & 1 & 26','Astra alone & 0 & 0 & 0 & 30'),1)
    check("swapped refusal names",src.replace('Luna alone','XXX alone').replace('Astra alone','Luna alone').replace('XXX alone','Astra alone'),1)
    check("deleted refusal table body",src[:src.index('Luna alone & 0 &')]+src[src.index('\\bottomrule',src.index('Luna alone & 0 &')):],1)
    history=wd/"followup/results/refusal/worker-grade-history.jsonl"
    original=history.read_text()
    history.write_text(original.replace('"comply"', '"refuse"'))
    check('changed later worker grade',src,1)
    history.write_text(original)
    scores=wd/"followup/results/depth/strict.json"
    scores.write_text(scores.read_text().replace('147','148'))
    check('strict output mismatch',src,1)
