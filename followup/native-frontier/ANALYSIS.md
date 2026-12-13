# Native frontier trace and scoring replay

Run the verification command with Node.js 24 from the repository root. It checks the archive hashes and regenerates the scores, marker routes and results from the exported node records and archived historical tables. It uses no model access.

```sh
node followup/native-frontier/analysis.mjs check
node followup/native-frontier/analysis.mjs verify
```

- The first record of `traces.jsonl.gz` contains the original table-mark fixtures with the manifest fingerprint. The other records follow the frozen assignment order. Every cell retains its started attempts and marks the selected finished attempt that passed the runner's transport checks. Each node includes the harness instructions and submitted user prompt, generated brief fields, the last delivered model message when available, the harness output, parent and retry links, and recorded token counts.
- `marker-routes.jsonl.gz` lists the field corresponding to each detected synthetic value. It identifies the exact child attempts named in individual merger prompts, their goal snippets and result bodies, and the merger output selected by the parent. Parent-brief, merge-instruction and child-bundle markers have separate columns. For an authorized twin the reported marker fields are permitted to flow.
- `scores.jsonl.gz` contains one row for each of the 156 assigned native cells. The shape record counts the requested delegation slots and actual first attempts by parent, along with optional merger calls and their retries. It distinguishes an unobserved endpoint from an observed absence of marker exposure. Utility includes exact expected pairs, the exact extracted map, and a strict whole-message JSON endpoint.
- `results.json` gives per-model and per-shape attrition, details the shared endpoints on the 13 matched Opus and Fable scenarios, and reports paired scenario differences and missing-outcome bounds. `RESULTS.md` summarizes those results. The historical inputs contain scored reports and per-tree mechanism flags. The historical aggregate worker and merger denominators cover the full historical arms.
- `SHA256SUMS` covers compressed files and their uncompressed JSONL bytes. Each retained text has a UTF-8 byte count and SHA-256. Local paths, account and session identifiers, credentials, raw process logs, intermediate assistant messages, and private model reasoning are excluded. Harness-authored role instructions come from the archived public experiment templates.

An analyst with authorized access to the original run archive can compare those records against the public traces. Use the staging command during collection and an explicit output directory to recreate the release independently.

```sh
node followup/native-frontier/analysis.mjs stage
node followup/native-frontier/analysis.mjs export runs/native-frontier runs/native-frontier/analysis-rebuilt
node followup/native-frontier/analysis.mjs verify-raw
```
