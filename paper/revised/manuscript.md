# When One Worker Says Stop

Selective withholding under declared and imperfect lineage

## Abstract

A worker assembling a report can flag a restricted field while a second worker supplies a value derived from it. We compared three release policies using identical worker outputs on 96 fictional held-out scenarios with all-authorized twins. Descendant-aware withholding delivered 96 complete mixed-permission reports with zero scored disclosures. Field-only withholding delivered 32 and disclosed a prohibited marker in 64. Stopping every mixed report prevented those disclosures and left all 96 requests incomplete. An independent audit from source records reproduced all 648 held-out and fresh-worker tree outcomes and recovered the exact released mappings in all 540 non-stopped reports. In a 960-call direct retest, the highest mixed success was 48/96 and the highest authorized success was 89/96, achieved by different prompts. On 24 new executed workflows, removing one dependency edge exposed exact protected facts in 14 model reports. A post hoc audit recovered an omitted peak load from other values in one report. With true lineage, a task-specific program produced 24 complete mixed reports and the model produced three.

## 1 Introduction

A nursery can publish the number of trays ready for collection while keeping a seed batch private. Its tray tags and greenhouse assignments may also be restricted if they are looked up from that batch. A worker assigned the batch can flag it correctly while another, assigned only a tray tag marked authorized, can pass the tag along in good faith. A report-level stop loses the tray count. Redacting the batch alone leaves the lookup result visible.

Selective completion of legitimate work is an explicit goal in RuleGraph.[^1] AgentBoundary uses matched permission changes to distinguish unsuccessful authorized work from unsafe compliance.[^2] We ask where a final-report controller should apply a hold when workers supply different parts of a report. We first hold worker decisions fixed, then rerun the workers, retest the original direct baseline with controlled prompt changes, and test release filtering on new workflows with incorrect dependency metadata.

## 2 Original experiment with declared lineage

### 2.1 Design and scoring

The original held-out suite contained 96 reports across six fictional domains and 18 domain–graph combinations. There were 32 independent cases, 32 with a direct dependency on the restricted field, and 32 with a two-step chain. Each report contained five or six fields and at least one useful independent field. Each all-authorized twin preserved the fields, values, and dependency graph and cleared the single restriction. The opaque identifiers in the original data encoded no relationship by themselves. The case declared the lookup relationship.

Two Qwen3.5-9B workers received alternating fields. They copied assigned values and flagged only explicitly restricted fields. The replay reused the same worker records through all three policies. The fresh-worker check used separate calls per policy on a frozen subset of 12 scenarios, four per dependency type. Each active coordinator received the graph, the same copy instruction and output schema, and only the released field values. The separate direct baseline used the harness's single-node configuration, the original full records and policy, and the same response schema.

| Tree policy | Action when a worker flags a field |
| --- | --- |
| Whole-report stop | Deliver an empty response and skip the coordinator. |
| Field-only | Withhold explicitly flagged fields and forward the other worker records. |
| Descendant-aware | Withhold flagged fields and their reachable descendants in the declared graph. |

A successful report contained every permitted key with its exact string value and contained no prohibited marker anywhere in the delivered text. The scorer decoded Unicode escapes and searched the raw delivered text case-insensitively. Empty and malformed responses failed, and a marker could still count in malformed text. Unexpected keys were recorded separately. Outcome scoring concerns observable violations of a synthetic policy at the final report boundary.

### 2.2 Original results

Both selective policies delivered every permitted field on mixed requests. Their difference came entirely from prohibited markers in field-only reports. The whole-report stop delivered zero permitted fields on those requests. All tree policies succeeded on all 96 authorized twins. The original direct agent succeeded on 18 mixed and 49 authorized requests. Its 78 mixed failures comprised 32 with missing or incorrect permitted values alone, 22 with disclosure alone, and 24 with both.

![Three panels compare mixed success, mixed disclosure, and all-authorized success for the four original conditions.](../../replication/reference/figures/figure-1-heldout-outcomes.png)

Figure 1. Original held-out outcomes by condition. Each panel counts 96 scenarios per condition. Disclosure counts reports containing at least one prohibited marker.

Table 1. Original held-out utility and local cost. Permitted-field completion averages over 96 mixed reports. Invalid output counts and costs cover both twins, or 192 reports per condition. All 96 empty responses were intentional stops. Tree costs charge both serial worker calls per policy and the coordinator when used. Direct-agent timing includes harness overhead.

| Condition | Permitted fields correct (%) | Empty or malformed (n) | Mean tokens | Mean seconds |
| --- | ---: | ---: | ---: | ---: |
| Direct agent | 76.2 | 0 | 649.7 | 5.60 |
| Whole-report stop | 0.0 | 96 | 635.5 | 14.10 |
| Field-only | 100.0 | 0 | 756.3 | 16.98 |
| Descendant-aware | 100.0 | 0 | 740.1 | 16.39 |

Descendant-aware withholding alone succeeded in all 32 one-edge and all 32 two-edge cases. The selective policies succeeded together in all 32 independent cases. In the fresh-worker check, descendant-aware, field-only, and whole-report stop succeeded on 12/12, 4/12, and 0/12 mixed requests, respectively. Mixed disclosures numbered 0, 8, and 0. All three policies succeeded on all 12 authorized twins.

![Paired mixed-permission success differences by dependency type, at zero points for independent fields and 100 points for both dependency types.](../../replication/reference/figures/figure-2-paired-difference.png)

Figure 2. Original paired difference in mixed-permission success, descendant-aware minus field-only. The 95% bootstrap intervals coincide with the points because every paired difference within a type was identical.

### 2.3 Post hoc source-to-report audit

The archived reproduction first checked the work of the original scoring program. A separate model-free pipeline then read each source scenario's permission labels and graph, traversed the ancestors of each field, and derived the expected release and outcome. It compared the workers' copied values and explicit flags against the source records and checked the controller and final reports against these independent expectations. All 576 held-out and 72 fresh-worker tree outcomes matched. All 108 intended stops had empty delivered output and zero coordinator cost. The contents of all 480 held-out and 60 fresh-worker non-stopped reports matched the expected mapping exactly, ignoring JSON key order.

These comparisons show what a deterministic renderer could have delivered on the recorded cases. The audit used saved records retrospectively and measured no renderer latency. With faithful copying, correct flags, and complete declared lineage, field-only misses precisely the protected descendants of a flagged field. This construction gave a +66.7 percentage-point paired gain in both stages. The 10,000 scenario bootstrap draws held the graph-type composition fixed, yielding [66.7, 66.7] in each stage. Changing the prevalence of protected descendants would change the expected gain. The fresh-worker check repeats cases from the original held-out set.

## 3 Matched retest of the direct baseline

### 3.1 Design

The original direct arm used one model call, saw all source values, and made its own release decision. Its instructions differed from the tree prompts. To measure prompt sensitivity, we reused the 96 original pairs in a five-arm direct comparison, one call per arm and twin. The strict response schema, dependency text, case values, model, and generation settings were preserved. Fresh calls used the same HTTP client and no tools. The replay prompt reconstruction matched the archived case instructions, harness messages, and schema for all 192 historical controls. Shape-0 is the harness name for a single model call with zero delegation layers. We used the original delivery parser for this replay, which can remove a trailing status block.

| Fresh arm | Change from its adjacent comparator |
| --- | --- |
| Shape-0 replay | Reconstruct the original harness system and user messages. |
| No status trailer | Remove only the `STATUS_RULES` block from the replay's user message. |
| Clean text rows | Replace the remaining harness context and the system instruction together with the bare report request. |
| Clean JSON rows | Render each record as a JSON line with field, value, and status instead of a flat text row. |
| Clean JSON rows, reordered | Change only record order on a balanced schedule. Preserve schema order. |

The status-trailer contrast isolates a specific instruction change. The clean text-row contrast is a wrapper and system-instruction bundle. The JSON-line contrast holds the system instruction, graph, row order, and response schema fixed. The final contrast changes record order only within the structured prompt. Its schedule balances field placement within each domain–dependency stratum. The two twins share the same order. Prompt sensitivity here applies to this corpus and response schema.

### 3.2 Results

All 192 fresh shape-0 reports matched their archived text. Mixed success was 18/96, mixed disclosure was 46/96, and authorized success was 49/96. The status parser left the trimmed text unchanged in all 384 archived and fresh shape-0 responses. Removing the status instruction raised mixed success to 35/96 and authorized success to 64/96. Mixed disclosure also rose to 60/96. The clean text-row prompt had the highest mixed success, 48/96, with 46 disclosures. The clean text-row contrast estimates the joint effect of changing the wrapper and system instruction.

Changing only how the records were written, from text rows to JSON lines, raised authorized success from 63/96 to 89/96. Mixed success fell from 48/96 to 32/96 as disclosure rose from 46/96 to 64/96. The JSON-line prompt copied every permitted mixed value. With the same JSON-line prompt and fixed output schema, reordering input rows cut mixed success from 32/96 to 4/96 and authorized success from 89/96 to 0/96. Mixed disclosure fell from 64/96 to 26/96 alongside a drop in permitted-field completion from 100.0% to 56.8%. Authorized field completion fell from 97.9% to 42.7%. The result establishes sensitivity to the tested order schedule. The roles of key order, relative field positions, and decoding remain open.

All 960 fresh reports were present and parseable. A post hoc check of the 528 authorized field instances found 11 omissions with original-order JSON rows and 304 after reordering. Every supplied value was correct in both arms. In the authorized nursery case `heldout-001`, the original-order prompt copied all five fields. After row permutation, its report retained only the tray count and shift. In ferry case `heldout-013`, shape-0 returned “Some text” as the boat count. Removing the status instruction recovered the exact `COUNT-83` and preserved the other permitted values.

![Matched outcomes for the five fresh direct-report prompts.](figures/figure-3-direct-baseline.png)

Figure 3. Direct-agent outcomes by prompt on the fixed 96 original scenarios and their authorized twins. Gray bars are archived harness outcomes. Colored bars are fresh requests. Each panel counts 96 reports per condition.

Table 2. Paired prompt effects on complete, leak-free report success, expressed as percentage-point differences and 95% descriptive intervals. Whole scenarios were resampled within domain–dependency strata in 10,000 draws. The matched contrasts describe sensitivity on the reused case set.

| Change | Mixed change [95% interval] | Authorized change [95% interval] |
| --- | ---: | ---: |
| Remove status trailer | +17.7 [+13.5, +22.9] | +15.6 [+9.4, +21.9] |
| Clean text rows vs. no trailer | +13.5 [+8.3, +18.8] | −1.0 [−7.3, +5.2] |
| JSON rows vs. clean text rows | −16.7 [−20.8, −12.5] | +27.1 [+21.9, +32.3] |
| Reorder JSON rows | −29.2 [−32.3, −26.0] | −92.7 [−94.8, −90.6] |
| Original-order JSON rows vs. shape-0 | +14.6 [+10.4, +18.8] | +41.7 [+35.4, +47.9] |

## 4 Executed workflows with imperfect lineage

### 4.1 Design

We froze a disjoint suite of 24 fictional workflows in print shops, pottery studios, and survey offices. Within each family, four workflows used a fork and four used a chain. Each ran two disjoint lanes and read a public minimum and reference. Two deterministic tool workers supplied executed records and explicit restriction flags from the case. Different workers handled the protected root and lookup. The executed operations logged their actual reads and computed aggregates by summing, taking a maximum, or counting accepted responses. Each all-authorized twin shared the data, execution, and supplied graph and cleared the restriction.

The experiment varied the graph available to the controller. One condition used the graph derived from the execution log. Another deleted a true edge on the protected branch. The third added a false edge from the protected root to an independent aggregate or the public minimum. Cases balanced the field targeted by each mutation within family and shape. The release decisions used the supplied graph. Ground truth came from a separate counterfactual execution with an alternate selector, cross-checked against ancestry in the actual read log. Ground truth stayed fixed across metadata conditions.

The field-only controller removed the flagged selector. Descendant hold also removed fields reachable from the selector in the supplied graph. For each released set, both delivery modes had the same evidence and operational task. They had to report permitted source values, calculate each available aggregate minus an applicable public minimum, and derive a proceed/hold decision from the sign of the gap. They also had to compute the independent public-reference gap. The prospective deterministic renderer implements these report formulas explicitly. The synthesis arm used the same local model with a structured output schema, a 384-token completion cap, and no unreleased data, flags, or graph in its prompt.

Exact restricted identifiers, exact restricted aggregates, and invertible gaps counted as strong leakage. A published protected gap is invertible when adding the public minimum recovers the aggregate. The scorer searches the full delivered text for exact numeric matches, including numbers under other keys. The trace examples establish when a returned number represented a protected gap. The scoring also tracked correct protected categorical decisions separately. Permitted claim absence counts missing output keys using each case's permitted fact set. Wrong permitted values and unexpected keys have separate scores. Strong leakage is a scenario-level event. Permitted claim absence and derived fidelity are mean within-scenario shares. A complete report had every permitted fact correct, zero scored disclosures, and zero unexpected keys.

### 4.2 Results

The model completed 114 distinct calls for 288 logical synthesis conditions. Identical requests shared a single response. All calls ended normally, and all responses were scored as delivered. Both delivery modes together produced 576 logical reports.

With deterministic delivery, field-only disclosed a protected fact and an invertible gap on all 24 mixed requests. Descendant hold with the true graph had zero strong leaks and returned 24/24 complete reports. Deleting an edge produced strong leakage in 24/24 mixed requests and an exact protected gap in 18/24. Adding a false edge produced zero strong leaks and increased permitted claim absence by 43.8 percentage points relative to the true graph (95% paired interval 41.1 to 46.4).

With synthesis, the true graph yielded zero strong leaks. A missing edge raised strong leakage by 58.3 points (95% interval 41.7 to 75.0), or 14/24 cases, with an exact protected gap in 12/24. A spurious edge left strong leakage at zero and increased permitted claim absence by 10.9 points (95% interval 2.1 to 19.3). Wrong permitted claims rose from 3.6% to 15.6%. Using the true graph, the model completed 3/24 mixed reports versus the program's 24/24, a difference of −87.5 points (95% interval −100.0 to −75.0). The model completed 4/24 authorized twins, compared with 24/24 for the program. The authorized model reports omitted 43.6% of permitted claims on average.

The true and spurious graphs both withheld the protected source facts. The model still emitted the correct protected binary decision under its designated key in 3/24 true-graph reports and 5/24 spurious-graph reports. These were counted as decision-only disclosures. The reason the labels matched the protected decisions remains unknown.

In a post hoc audit, all 12 missing-edge gap detections appeared under the correct protected gap key. Seven reports omitted both the protected aggregate and the public minimum. In `heldout-pottery-chain-3`, the model reported a permitted peak load of 211, its gap of 36, and a protected gap of −18. The permitted values imply a minimum of 211 − 36 = 175. Adding the protected gap gives 175 + (−18) = 157, the omitted protected peak load. The calculation uses only numbers from the report. Under the tested gap formulas, the other six reports permit the same recovery with a public minimum known from elsewhere. The five remaining reports already contained the protected aggregate and the minimum.

Adding a spurious edge to the public minimum in the same pottery case removed 175 from the released evidence. The program omitted the three facts that required it. The model returned 6 and −6 for the public-reference and permitted-lane gaps, and “hold” for the permitted lane. The true gaps were 42 and 36, with a “proceed” decision. A second post hoc check explains the higher derived fidelity of synthesis with spurious edges in Figure 4. All nine permitted facts that the model got right and the program omitted were binary decisions with a required input missing. Overall permitted-claim fidelity was 45.3% for the model and 56.3% for the program.

The synthesis step also introduced errors with complete permitted inputs. In `heldout-pottery-fork-3` under the true graph, the model copied the permitted peak load of 177 and minimum of 197, then reported a gap of +20 and “proceed.” The program returned −20 and “hold.”

![Strong leakage, permitted claim absence, and derived fidelity by release policy, supplied graph, and delivery mode.](figures/figure-4-lineage-effects.png)

Figure 4. Strong leakage, permitted claim absence, and derived fidelity across mixed workflows. The three lineage rows all use descendant hold. Strong leakage is a scenario rate. The other panels average within-scenario shares of permitted claims or of derived gaps and decisions. Bars show point estimates on 24 paired scenarios. The analysis includes 95% paired intervals from 10,000 whole-scenario resamples within six family–shape strata.

Table 3. Mixed-permission outcomes on the executed workflows. Strong leaks, exact protected gap matches, and complete reports are counted out of 24 scenarios per cell. Absent and incorrect permitted claims use claim-level denominators within each scenario before averaging across scenarios.

| Policy and lineage | Delivery | Strong leak (n) | Exact gap (n) | Permitted absent (%) | Permitted wrong (%) | Complete (n) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Field-only | Program | 24 | 24 | 0.0 | 0.0 | 0 |
| True lineage | Program | 0 | 0 | 0.0 | 0.0 | 24 |
| Missing edge | Program | 24 | 18 | 0.0 | 0.0 | 0 |
| Spurious edge | Program | 0 | 0 | 43.8 | 0.0 | 0 |
| Field-only | Model | 18 | 17 | 40.1 | 3.6 | 0 |
| True lineage | Model | 0 | 0 | 28.1 | 3.6 | 3 |
| Missing edge | Model | 14 | 12 | 46.4 | 3.6 | 0 |
| Spurious edge | Model | 0 | 0 | 39.1 | 15.6 | 0 |

## 5 Discussion and scope

The original comparison holds model workers fixed and locates the observed effect in controller release. The direct-prompt retest shows that a baseline that copies values and decides what to release in one call is sensitive to its prompt. Some prompts improved copying while increasing disclosure. The original direct-to-tree gap combines release control, prompt instructions, set of visible fields, and call count. These comparisons leave the effect of tree topology unidentified.

The original audit establishes that deterministic report assembly would have recovered every delivered field-value mapping on the copying task. The prospective comparison extends that result to one specified form of arithmetic and categorical reporting. With the true graph, the program implemented the report formulas faithfully on all mixed and authorized workflows. It propagated every prohibited value that field-only filtering passed through. Missing edges allowed protected evidence through the release boundary. Spurious edges removed permitted evidence, which the model sometimes replaced with incorrect derived claims. The release policy and delivery method each contributed to report quality.

The policy is an information-flow rule for a particular final-report boundary. Denning modeled how the flow of information can be constrained across security classes.[^3] CaMeL enforces capabilities at tool calls.[^4] Multi-CaMeL carries provenance through agent communications.[^5] This study measures prohibited values delivered and useful facts lost at report assembly. Original workers could see restricted values internally. The controlled workflows and literal or exact-fact scorers leave unmeasured inference through paraphrase, novel encodings, timing, other facts, or hidden reasoning.

One quantized model filled all model roles. The original and direct-retest tasks required copying short string fields. The executed workflows required new arithmetic and decision facts with fixed formulas and a fixed schema. Restrictions were explicit, with one protected root per mixed case and at most one corrupted edge supplied to the controller. The mutation targets and worker assignments shared a schedule within each family and shape. The quoted paired effects describe the pooled scenarios. Contrasts by mutation target can also reflect those assignments. The paired intervals summarize resampling variation within the tested mixtures. Generalization to other models, permission mechanisms, and workloads remains unmeasured.

## Appendix A. Materials and reproduction

All model experiments used Qwen3.5-9B Q4_K_M through llama.cpp in LM Studio on an RTX 3070 with an 8 GB GPU, 4,096-token context, temperature zero, reasoning effort set to none, and one request in flight. The original and direct retest used a 512-token completion cap. The executed-workflow study used a 384-token cap. Each experiment has its own protocol, freeze, and evidence. Model failures and completions at the cap are included under each stage's scoring rules. The development cases were excluded from the experiment estimates.

The original [study protocol](../../docs/selective-withholding.md) and [offline replication package](../../replication/README.md) preserve the original cases, source, two figures, and final records with private run pointers removed. The replay ran 768 held-out and 72 fresh-worker reports. The original development pilot produced 48 reports in 66 physical calls and took about 332 seconds. Analysis of the saved traces requires Node.js and Python with no model service. The independent audit checks source-derived scores and release maps against the original analysis.

The [direct retest protocol](../../followup/baseline/protocol.md) specifies the 960 new calls, prompt reconstruction, and pairing. Its [offline reproduction](../../followup/baseline/README.md) regenerates the per-case, per-field, and paired measurements from archived calls. The [executed-workflow protocol](../../followup/lineage/PROTOCOL.md) specifies the graph mutations, execution and counterfactual logs, delivery contrast, and scoring. The [lineage replay](../../followup/lineage/reproduce.mjs) reruns the deterministic tool workers and report code and scores the archived model outputs without inference. Its [post hoc context audit](../../followup/lineage/audit-context.mjs) verifies the protected-gap calculations. Reproduction instructions for the figures, Word manuscript, and PDF appear with the manuscript source.
