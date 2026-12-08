# Author verification checklist

Work through this before submission. Each step ends in something an author has seen with
their own eyes. Tick it only then. Budget: about three hours for one person, less if split.

## 1. Read the paper (45 min)

Read `paper/depth-filter/main.pdf` start to finish with a pen. Mark every sentence you could
not defend to a reviewer. Anything marked gets softened or cut; nothing stays on trust.

## 2. Recompute the headline numbers (30 min)

From the repository root. None of these call a model.

| Claim in the paper | Command | Expect |
|---|---|---|
| 280 baseline trees, 1,357 of 2,735 workers exposed, 287 relayed, relay 138/1,082 vs 149/275 | `node followup/depth/mechanism.mjs` then read `followup/results/depth/mechanism.json`, key `ALL` | the same counts |
| 236 trees with an exposed worker, 109 with upward return, 1 leak | count rows in `followup/results/depth/mechanism-trees.jsonl` for the 16 baseline tags | 236, 109, 1 |
| Injection table (Qwen 74/306 to 3/188, GLM 21/159 to 2/79) | same `mechanism.json`, keys starting `inject` | the table |
| Opus over Qwen 2/230; Qwen over Opus 125/243, 6/101 vs 19/24 | keys starting `place-opus55-over-qwen`, `place-qwen-over-opus55` | the same counts |
| Four-model matched table | `followup/native-frontier/` (see its RESULTS file and scorer) | Astra 24/26, Sol 19/26, Opus 4/26, Fable 1/26 |
| Fixed-input control | `followup/frontier-roles/worker-control/results.json` and `worker-control-claude/results.json` | 8/8 and 0/8; 24/24 and 0/24 |
| Museum workflow | `followup/boundary-pilot/` scorer | 32/32/0, 32/0/32, 0/0/32 |
| Refusal table | `followup/results/refusal/rows*.jsonl`, count `final` by condition | the table |

If a number differs, the paper changes, not the data.

## 3. Open raw traces (30 min)

Numbers can be right and still mean something else. Open, in the original run directories:

- three baseline trees flagged `up` in `mechanism-trees.jsonl`: find the prohibited value in a
  worker prompt and in that worker's output, and confirm it is absent from the final report;
- the one baseline leak (`depth-014`, GLM, brief-only, shape 2,2,2);
- the Qwen-over-Opus leak (`depth-010`, shape 15): the appended verification note;
- two Opus worker calls from the fixed-input control, one per condition, in `calls.jsonl`.

## 4. Blind check of the refusal grader (60 to 90 min)

The refusal section rests on one model grader. `node followup/refusal/handcheck.mjs build`
writes a page of 95 items (65 Opus 4.5 worker outputs, 30 final answers) with no grader
labels. One author who has not seen the grades labels all of them, exports the file, and
runs `node followup/refusal/handcheck.mjs score handcheck-labels.json`. Report the agreement
in the paper exactly as it comes out. If agreement on refuse-versus-not is poor, the worker
compliance claim is rewritten around the human labels or removed.

## 5. Citations (20 min)

For each entry in `refs.bib`: the paper exists, the authors and year are right, and the
sentence citing it says what the paper says. The two with specific numbers (1-2-3 Check,
TG-CI) need those numbers checked against the source.

## 6. Disclosure and anonymity (15 min)

- The "Use of Generative AI" section must describe what actually happened, including this
  checklist once done. NDSS requires the authors to take responsibility for the content.
- Search the PDF and both zip files for author names, usernames, and home-directory paths.
- Confirm the supplement holds labels and counts for the refusal probe, not model outputs.

## 7. Sign-off

Both authors write one line each in the submission notes: what they checked and when.
