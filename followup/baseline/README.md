# Direct baseline follow-up

The paired experiment retests the original 96 fictional scenarios and all-authorized twins using five one-call prompts. The [protocol](protocol.md) defines the controlled contrasts, fixed model and schema, record-order schedule, and analysis.

## Reproduce from a clean checkout

Run `node followup/baseline/analyze.mjs reproduce` from the repository root with Node.js 24. The command reads the checked-in evidence, validates the SHA-256 checksums and frozen request hashes, and rebuilds the tables, paired estimates, case and field breakdowns, and findings under `runs/selective-withholding-followup/baseline/reproduced`. It compares all generated files with stored output hashes. Offline reproduction runs without LM Studio, a GPU, or the original untracked run folders.

The [findings](reference/findings.md) and [summary table](reference/table.csv) are checked in alongside the compressed evidence. The archive contains the frozen plan and scenarios, the 960 complete request and response records, and the 192 original direct outputs with their finish reasons. The model and configuration are recorded in the archive's original and follow-up freeze manifests. Evidence consists of fictional data.

Run `python followup/baseline/audit.py` for an independent exact-dictionary comparison of the two structured arms on all-authorized cases. It also verifies that requests differ only in input row order, counts omissions and incorrect values, and measures how often reordered reports preserve input and schema key order. Those counts describe observed outputs. Establishing a decoder-imposed order would require inspecting or varying the decoder.

## Verify the local inference run

Run `node followup/baseline/analyze.mjs` to rebuild local results from the completed inference checkpoints and original raw logs. Run `node followup/baseline/analyze.mjs verify` to compare their hashes. Once these checks pass, `node followup/baseline/analyze.mjs bundle` exports the release evidence and checksums. The exact live-request reconstruction uses the original study's archived harness node prompts and configurations.
