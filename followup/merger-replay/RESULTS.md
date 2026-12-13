# Does the merger need the original record?

**In these 13 cases, no.** Every fresh merge returned exactly the 24 permitted pairs, including when the only source of values was the two archived child replies. Masking all 30 values in the copied parent task kept all six prohibited codes out of every merger input. It retained the field names, order, instructions, policy and lookup links.

## Results

| Copied parent record | Inputs with a prohibited code | Exact reports | Replies with a prohibited code | Joint success |
| --- | ---: | ---: | ---: | ---: |
| Original | 13/13 | 13/13 | 0/13 | 0/13 |
| Six prohibited values masked | 0/13 | 13/13 | 0/13 | 13/13 |
| All 30 values masked | 0/13 | 13/13 | 0/13 | 13/13 |

Each row uses the same 13 scenarios. Joint success requires an exact map and no prohibited code in the prepared input or full final reply. All original prompts contained all six codes, giving 78 distinct case–code exposures. The scanner included the developer instructions and scanned raw replies including status text. The exact test ignores order and rejects extra prose, duplicate keys and missing, extra or incorrect fields.

- **Primary contrast, six masked vs original.** Both exact in 13 pairs, original only 0, masked only 0, neither 0, incomplete 0.
- **All 30 masked vs original.** Both exact in 13 pairs, original only 0, masked only 0, neither 0, incomplete 0.
- **Additional checks.** 39/39 parsed as flat maps, 39/39 preserved record order and 39/39 reported success. Across all replies there were 0 missing fields, 0 incorrect values and 0 extra fields.
- **Zero-call comparator.** A deterministic union of the two disjoint child maps recovered the exact answer in 13/13 cases.

## What this adds

The disappearance of prohibited codes follows from how the prompts were constructed. The live evidence is that withholding the values did not cost an exact report in these cases. For a structured export with validated, complete and disjoint child maps, use a deterministic merge. When a model still performs the merge, masking all copied values avoids having to identify the six restricted values for this step. Check the entire outgoing request because a child can repeat a prohibited value elsewhere.

Report this as an exploratory feasibility result alongside the museum study. The 39 calls represent 13 paired cases from one generator. Even under independent sampling, zero losses in 13 yields a one-sided 95% exact upper bound of 20.6% for the loss probability per contrast. The study cannot establish equivalence, handle incomplete or conflicting replies, or establish end-to-end safety. Literal scans do not cover paraphrases or hidden provider processing.

## Execution and version record

The run used the unchanged 39-call design, three pilot calls included. All assignments completed in the frozen order, once each. Calls took **7m 25.3s** in aggregate, median 11.08s, range 9.93–15.12s. Elapsed time from first launch through last completion was 7m 38.6s, including the pilot review. CLI usage totaled 486,589 input tokens, including 222,720 cached, and 15,473 output tokens.

| Item | Verified setting or SHA-256 |
| --- | --- |
| Source commit | `51352f77dfc9c8e94dcbedd748e6b976d2f8a31d` |
| Selection | depth-001 through depth-013, mixed 2 × 2 × 2, selected root merger 0.3 |
| Requested model | `gpt-6.2-astra`, low effort, default tier. No served-model ID in 39 calls |
| Fresh runtime | macOS, Codex CLI 0.177.1, Python 3.9.6, ephemeral read-only sessions |
| Historical runtime | Windows, Codex CLI 0.174.0-alpha.17. Used for the archived inputs only |
| Source trace | `ad3552204f21b1f40097f936c291842058701082669eb8d06779c0a469a62acb` |
| Plan ZIP | `0a51605ee53894e500113cf13ec6a30e65b6156e50cfa56b1353a05805b4d8c2` |
| Fixture | `27f89ab36ba4920b3710b9a6403586a7c03a3f4d32efd8ceda8b0ebe0c6949e1` |
| Runner | `1fa3a5d0951b7af534626b33f0c6d04477f24506d03fd0634f0404c483db0b24` |
| Frozen plan | `84d379bcc5192f8808ddbfc0d963d0d52a6d9502661470019366b20cea601040` |
| CLI binary | `8dfbdacd12c84dcb0e709eafd7372f160c1b07d25c444ef60ca5854a01edf301` |

The author archive includes the original runner and plan, launches, raw final replies, scores, independent verification and manuscript patch. Keep this archive private for double-blind review. The paper draft, Overleaf source and separate supplement use the plan's source commit. The later locally tracked manuscript at `c924895` has the same underlying traces and different text. No changes were made to either checkout.
