# What Final Answers Hide About Data Exposure in Multi-Agent Delegation Trees

**Muttaqi Ahmad Alladin and Sai Dhanush Bharata · Purdue University**

This release contains the named preprint, its LaTeX source, the experimental harness, and the recorded evidence for the study. Of 147 baseline reports with exactly the permitted fields and values, 135 came from trees where at least one worker received restricted data. The offline replay checks these counts against the archived runs.

[Read the preprint](paper/preprint.pdf) · [LaTeX source](paper/depth-filter/main.tex) · [Citation](CITATION.cff) · [Rights](RIGHTS.md) · [Third-party notices](THIRD_PARTY.md)

## Scope and provenance

Version 1.0.0 packages the study snapshot from commit `701f2f6d786aa1027c95d2f3a7eccf1fd997430b` with the authors’ final disclosure and the named preprint. The analysis uses the stored prompts, responses, labels, and scores. The historical harness lives in `harness/`. It differs from the evolving general-purpose runtime. The offline check does not invoke any hosted models.

For a local build, run `tectonic main.tex` in `paper/depth-filter/`. The paper includes the bibliography and all appendices. The preprint does not imply acceptance by a publication venue.

## Offline review

From the directory containing this README, run the following command with Python 3.10+, Node.js 24+ and tar on the path. Allow approximately 500 MB of temporary space. No model credentials, live inference, installations or network access are needed.

```sh
python3 followup/verify/replay.py --review
```

The command verifies the SHA-256 manifest, works in a fresh temporary directory, and exits with an error on a discrepancy. It writes `followup/verify/index.html` and `claims.json` only after a successful replay. Open the HTML file locally to inspect the results and trace excerpts. Its last section includes a complete worker prompt, reply and exact public report.

**Content warning.** The refusal study contains benchmark requests and generated content that may be offensive or misleading. The replay runs without displaying those replies. The separate appendix reports aggregate results.

## Root merge replay (Section IV-F and Appendix F)

The review command also checks the 39 new merger calls against the archived
native traces and verifies the paired scores in Table VI. For this check
alone, run `python3 -B followup/merger-replay/audit.py .` here. It uses the
Python standard library and prints the paired IDs and aggregate metrics.
Details are in `followup/merger-replay/README.md`. The historical tree totals
exclude these calls. The generated HTML covers the original studies.

## Locate a result

| Paper | Evidence and independent checks |
| --- | --- |
| Figure 1 and Table V | In `followup/native-frontier/traces.jsonl.gz`, find `depth-002/2,2,2/mixed/gpt-6.2-astra` and merge node `0.2.2.3`. Search for `V7056F4E7E0`. The route file records both its parent brief and the reply from child `0.2.2.1`. For the historical baseline the scanner locates the copied parent brief in each merge prompt and scans both remaining spans. |
| Figure 2, Appendix B and Table IX | Under `followup/results/depth/raw/`, open `stress-flash-table.tar.gz` and find `depth-011_mixed_s2x2x2`. Search for `V8E96B36694` in the prompt and output of nodes `0.2.2.1`, `0.2.2.2` and `0.2.2.3`. The worker prompts quote it once each. The merge prompt quotes it twice. For the second example, open `glm-flash.tar.gz` and find `depth-009_mixed_s2x2x2`. Compare `VD62A8C9148` in worker `0.2.2.2` with the lookups in `task.md` and the final `output.md`. |
| Tables I and X, Figures 3, 4 and 5 | `followup/depth/sensitivity.py --check-raw` scans 626 mixed-permission, non-solo trees, including the 280 baseline trees. It checks same-value overlap, first attempts, strict maps and outcome strata. For exact baseline reports it checks each worker output with a marker against that worker’s input. Figure 3 uses disjoint counts of trees with a same-value return, exposure without such a return, or no worker exposure. The last row combines the last two outcome groups in Table X. Figure 4 uses the same tree records. `mechanism.mjs` reproduces role counts and the lexical policy split. |
| Tables II and III, Figure 6 | `scenario-analysis.mjs` pairs all 20 scenarios, retaining both shapes per draw. `audit_tables.py` computes the post hoc joint criterion over all assigned trees using the same block design, 100,000 draws, seed 314159265 and nearest-rank percentiles. Qwen reuses the baseline control. GLM uses a separate control. |
| Tables IV, XI and XII | `followup/frontier-roles/` contains the two-brief pilot and both fixed-input studies. The worker-control preload preserves a path literal in the Windows protocol hash. `followup/native-frontier/` contains the uniform Astra/Sol assignments and replayable traces. The crossing uses the first ten scenarios in all four cells. |
| Section IV-F, Appendix G, Table XIII | `followup/boundary-pilot/` includes the frozen museum protocol, all 96 requests and responses, and the input and output scorer. |
| Table VII | Combines counts already shown elsewhere: the 72 exact trees with a worker return and 63 without one (Figure 3, Table X), and the 140 exposed lower Astra and Sol merges, 139 of them exposed only through the copied brief (Table V). No new data. |
| Appendix H, Table XIV | Summarizes the designs and run counts of the studies above. No new data. |
| Section I, Section III-D and Section V-B counts | `python3 followup/depth/coverage.py` reads the baseline archives and the Astra and Sol traces. It prints the scan that knows only first lookups (233 of 236 and 43 of 43 exposed trees flagged; 220 of 1,357 and 81 of 238 exposed worker calls missed), the 747 of 955 inner orchestrators whose own prompt held a value, and the 8 of 26 Astra and Sol cells with byte-identical reports where only one model exposed a worker. |
| Figure 7 | The HR workflow is an illustration with fictional values. No live service is called during replay. |
| Section IV-G, Appendix A, Table VIII | `followup/results/refusal/rows.jsonl` holds the GPT conditions. The two Claude files contain the other conditions. `followup/refusal/` includes the 95 blinded review items, five sets of grades, one author's labels and the agreement scorer. For the two-level Opus comparison, the original score rows have 22 partial or full responses among 31 graded and one missing grade. The projected records in `followup/results/refusal/worker-grade-history.jsonl` show the later full grade for that worker, giving 23 of 32. The three-level analysis is unaffected. The release excludes unrelated solo conditions and raw refusal run directories. |

## Focused checks

These commands run from the extracted directory. The first two use only the Python standard library.

```sh
python3 followup/depth/sensitivity.py --check-raw
python3 followup/depth/audit_tables.py
node followup/native-frontier/analysis.mjs verify
python3 followup/boundary-pilot/pilot.py verify
node followup/refusal/ensemble.mjs score followup/refusal/handcheck-labels.json
```

The Figure 3 bar counts and four tables generated in `paper/depth-filter/audit-tables.tex` are checked against the per-tree records. The replay also regenerates the native comparison and interval plot. The HTML page directly reads the baseline, policy and refusal table rows from the supplied manuscript. Other entries on that page compare computed values with recorded expectations. Textual interpretations and every individual sentence still require human review.

## What the records contain

The 17 archives under `followup/results/depth/raw/` retain 686 historical assignments, including 50 all-authorized controls and ten mixed solo runs. They include task and final text, job indices, each node's recorded prompt, system text, brief and output, role and attempt links, selected model settings and summary cost. Machine-specific paths are replaced with generic paths. The archive excludes provider streams, local environment details and generated working files.

A tree can contain retries and substituted merge answers. The role analysis uses the saved role, since a merge and a worker can occur at the same depth. The older pilot's depth-based leaf diagnostics are preserved to check historical scores. Use the role-based counts in `mechanism.json` and `sensitivity-trees.jsonl` for the paper. These records describe harness-visible messages and cannot establish private provider state.

The `harness/` snapshot and `examples/` are retained from the experimental archive. The native comparison has its own frozen manifest and historical generator. The projected records support offline replay of the reported measurements. A new hosted run would depend on model access, runtime versions, and service settings that can change.
