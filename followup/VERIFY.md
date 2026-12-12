# Final author review for STALA 2027

**Submit the [anonymous PDF](../paper/depth-filter/main.pdf).** Attach the [anonymous supplement](../paper/depth-filter/supplementary.zip) if the portal provides a supplementary field. The [HotCRP deadline](https://stala27.hotcrp.com/deadlines) is Monday, December 14 at 6:59:59 a.m. Indianapolis time, equivalent to Sunday, December 13 at 23:59:59 AoE. The [workshop](https://stala-workshop.github.io/) confirms the extension. Aim to finish Sunday evening locally.

## What I would defend to a reviewer

1. **The central result survives a perfect output score.** Of 147 exact reports, 135 followed worker exposure and 72 followed a worker returning the same prohibited value. These are trees, not independent worker trials. The 280 executions reuse 20 records.
2. **The harness itself supplies another route.** Follow Figure 1 through the two copies of the same code. In the Astra/Sol study, 140 of 156 lower merges received a restricted value in the copied brief. The copied brief was the sole source in 139 calls. In one call a selected child reply also had a marker. In the baseline, 390 prompts still contain markers outside the copied brief. A static rescan cannot establish the utility of removing that span.
3. **Lower relay is insufficient for an external worker.** Table IV scores both access and exact completion over every assigned tree. Adding a policy to all roles yielded 10/40 Qwen and 7/40 GLM joint successes. These are post hoc results, and the policy changes several things at once.
4. **The model comparison is conditional on the orchestration protocol.** Changing upper roles with workers held fixed gives an interpretable contrast. The separate two-brief pilot produced zero exposed briefs. Runtime, timing and task assignment differ, so avoid a claim that any model is inherently safer.
5. **The refusal result is exploratory.** Only eight requests produced the 65 worker replies. Two requests account for 14 of 15 majority-full replies. Keep this in Appendix A unless the scope of the submission changes.

The closest related papers are [AgentLeak](https://arxiv.org/abs/2602.11510) and [RECONS](https://arxiv.org/abs/2610.16039). The distinctive evidence is the combination of exact-report conditioning, paired local-policy comparisons, matched role placement and attribution to different parts of a merge prompt. Avoid claiming the first observation of internal exposure.

## Before pressing Submit

- [ ] Both authors should read the final PDF and confirm that the question, study design, analysis choices and conclusions reflect their own intellectual contributions. Verify the generative AI statement on page 8, including the earlier tool versions, scope of drafting, this Codex revision and one author's independent labels. The [NDSS policy](https://www.ndss-symposium.org/ndss2027/submissions/call-for-papers/) requires substantive AI use to be disclosed and the work to reflect the authors' own contributions. A disclosure alone cannot establish authorship.
- [ ] Confirm whether there was a formal ethics review, exemption or institutional determination and report its actual status if applicable. The draft describes the materials and risks without claiming any determination. Check that both authors agree to the distribution of the 95 response texts and benchmark items. The ZIP includes a content warning.
- [ ] Review the assigned model names and runtime details against the experiment logs. Codex did not return a served-model identifier for the native study. Keep model names as configured labels. Confirm any extra versions known to the authors.
- [ ] Read the last section of the [verification page](verify/index.html) and inspect at least one exact report and its corresponding prompt and reply. Compare Figures 1 and 2 and Tables I, IV, VII and VIII with the [reviewer guide](../paper/depth-filter/SUPPLEMENTARY.md). Figure 5 illustrates a proposed support workflow. It uses fictional identifiers and documented APIs. The automatic checks do not evaluate prose or certify entire citations.
- [ ] Use the [title and abstract](../paper/depth-filter/submission.txt) in HotCRP. Check author order, conflicts, originality, category and disclosure fields. Keep the named preprint, repository URL, local review notes and personal sign-offs out of the submission. Reopen the uploaded PDF and save the confirmation.

## Repository handoff

The submission merges the eight-page revision at `548c91f` with the December 12 review fixes at `5bfb492`. On December 11, all nine then-current GitHub branch heads were checked. The revision starts from `f0e64b1`, shared by `main`, `lineage-model-ladder` and `verify`. The tips of `bench-plan`, `selective-withholding-study`, `lineage-model-ladder-dhanush`, `opus55-injection-runs`, `paper/threat-model` and `refusal-handcheck` were already ancestors of that commit. Local `main` had one separate commit and uncommitted changes. Preserve those runtime changes separately from the submission.

The original and revised *When One Worker Says Stop* papers test a different filtering intervention and remain in the repository. Four further Opus pilots have score rows without matching raw archives here. They were excluded from the reported 17-archive replay. The original two-level worker snapshot had 22 partial or full replies among 31 graded and one missing grade. The later full grade raises that count to 23 of 32. This does not change any reported final-answer count or the 65 three-level worker labels. Retain the original records for provenance.

For public release, inspect the full historical archives separately. They contain more machine metadata than the reviewer ZIP. Use the projected ZIP for review. Do not upload the working directory or `.env`.
