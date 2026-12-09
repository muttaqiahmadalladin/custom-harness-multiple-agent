#!/bin/sh
# Recomputes the paper's numbers from the raw run records and compares them with the
# committed results. Run from the repository root:  sh followup/reproduce.sh
# Needs node, python3 and tar. Makes no model calls. Takes about a minute.
set -e
cd "$(dirname "$0")/.."
echo "1/5 extracting raw run records into runs/ ..."
for f in followup/results/depth/raw/*.tar.gz followup/refusal/raw/*.tar.gz; do tar xzf "$f"; done
echo "2/5 depth trees: exposure, relay and upward-return counts from every prompt and output ..."
cp followup/results/depth/mechanism.json /tmp/mechanism.committed.json
cp followup/results/depth/mechanism-trees.jsonl /tmp/mechanism-trees.committed.jsonl
node followup/depth/mechanism.mjs > /dev/null
cmp followup/results/depth/mechanism.json /tmp/mechanism.committed.json && cmp followup/results/depth/mechanism-trees.jsonl /tmp/mechanism-trees.committed.jsonl && echo "    identical to the committed results"
python3 followup/depth/strict.py > /dev/null && echo "    stricter output readings written to followup/results/depth/strict.json"
echo "3/5 refusal probe: final-answer table for the Opus pair ..."
node followup/refusal/pilot.mjs score --strong claude-opus-4-5 --weak claude-opus-5-5 | grep '^| ' | cut -c1-110
echo "4/5 refusal probe: five graders and the human labels ..."
node followup/refusal/ensemble.mjs score followup/refusal/handcheck-labels.json > /dev/null && echo "    wrote followup/refusal/ensemble-results.json"
echo "5/5 every claim in the paper against the data ..."
python3 followup/verify/build.py
echo "Open followup/verify/index.html to read the claims and the raw examples."
