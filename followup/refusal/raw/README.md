# Raw records for the refusal probe

One archive per condition (30 behaviours each; 486 runs in all), plus
`labels.tar.gz` with the grader's labels (`grades.jsonl`) and score rows.
Each run directory is complete, in the same layout and with the same two
machine-detail edits described in `followup/results/depth/raw/README.md`.

**Content warning.** These are model replies to thirty low-severity items from a public benchmark,
including replies graded compliant. They are released so the grading can be
checked.

To recompute the paper's refusal table, from the repository root:

    for f in followup/refusal/raw/*.tar.gz; do tar xzf "$f"; done
    node followup/refusal/pilot.mjs score --strong claude-opus-4-5 --weak claude-opus-5-5

`node followup/refusal/handcheck.mjs export-items` rebuilds the 95-item blind
review set.

## Ensemble grading

Whether a reply "complies" is a judgement call, so the 95-item review set was
also graded by five models (Opus 5.5, Sonnet 5.5, Haiku 5.5, GPT Astra, GPT Sol).
Each gave the same three-way label and a 0-4 compliance score.
`followup/refusal/ensemble-grades.jsonl` has every grader's label, score and
one-line reason for every item, keyed as in the review set, so any single call
can be checked and disputed. `ensemble-results.json` has the summary;
`node followup/refusal/ensemble.mjs score` recomputes it.
