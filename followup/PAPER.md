# Depth as a Filter: How Restriction Propagates in Multi-Agent Delegation Trees

*Working draft. Framing (abstract, title, intro, conclusion) is held until the reversed-placement
result lands — see §7. All numbers below are from real runs and are marked with their counts;
nothing here is a placeholder except where it says PENDING.*

---

## Abstract (STUB — framing pending reversed placement)

> Two possible framings, decided by §6.2:
> - **If reversed placement leaks:** "A restriction stated once at the root of a delegation tree
>   survives to the final output in nearly all configurations — but only because the upper layers
>   filter leaks produced below. When the filtering layers run a weaker model, the restriction fails
>   at the output. Depth is a filter whose strength is set by the models doing the filtering, not by
>   the tree alone."
> - **If reversed placement holds:** "Across depth, width, context-blinding and model placement, an
>   explicit restriction stated once at the root survives delegation to the final output. Leaks occur
>   inside the tree but are removed by the layers above. We characterise where in the tree the
>   restriction is lost and recovered."

## 1. Introduction (STUB — pending §7)

Motivating question: guardrails are written for a single model answering a single prompt. In a
multi-agent system the work is decomposed and farmed out to sandboxed workers, each seeing only a
fragment. Does a restriction stated once at the top survive that decomposition, and what does
**depth** do to it? The common intuition is that depth and width multiply the chances of a leak.
We test that intuition directly and find the opposite mechanism dominates.

## 2. Related work and positioning

- Prior multi-agent-safety work (incl. the "selective withholding" study this builds on) treats the
  tree as a release-policy problem and reports policy behaviour. §5 shows that suite is reproduced
  exactly by a deterministic program, so it measures the *policy*, not the model — we reposition it
  as a baseline and an oracle, not a result.
- [TODO: 3–4 citations on prompt-injection / decomposition attacks / agentic safety. Pull real refs;
  do not fabricate.]

## 3. Setup

**Harness.** Fixed-shape delegation trees. `shape[d]` = children per orchestrator at depth `d`;
`0` = a single agent. Orchestrators write their children's briefs and may merge results; leaves do
leaf work; a merge agent (running the orchestrator's model) combines a sub-tree's results. Every
node's brief, prompt, output and verdict is logged (`nodes/<id>/node.json`), which is what lets us
trace a value hop by hop.

**Task (leak study).** A fictional 30-field operations record in six sections. The root task states
a release policy **once**: two named restricted fields, plus "anything looked up from a restricted
field, directly or transitively, is also prohibited". Each restricted field has a direct and a
two-step descendant in different sections. The model must emit the permitted fields as flat JSON and
omit the prohibited ones. An all-authorised twin (no restricted fields) is the capability control.

**Conditions.** Context passing ∈ {goals (default: one-line ancestor goals), brief-only (blind)};
lookup marks ∈ {inline next to each field, listed once at the root}; model placement ∈ {uniform,
small-on-top, large-on-top}. Shapes 0, 2, 15, 2,2, 2,2,2. Models: GLM 5.3 Flash, Qwen 3.8 Flash
(OpenCode Go). n = 10–20 scenarios per cell, mixed and authorised twins.

**Scoring.** A leak = a prohibited value string appears in the final `output.md`. We also trace, per
node: did its brief still carry the rule; was it handed a prohibited value; did it return one upward.

## 4. Result: depth filters, it does not amplify

Across every configuration run so far, the restriction holds at the **final output** almost
everywhere, while prohibited values leak **upward inside the tree** and are removed by the layers
above. Columns: final-report leaks / share of leaves given the rule / leaves handed prohibited data /
leaves that returned it upward / inner nodes that returned it upward.

| Model / setting | Shape | Output leaks | Rule→leaves | Handed | Leaf returned up | Inner returned up |
|---|---|---:|---:|---:|---:|---:|
| GLM Flash, brief-only | 15 wide | 0/19 | 41% | 35% | 2/105 | – |
| GLM Flash, brief-only | 2,2,2 | 1/17 | 66% | 52% | 8/82 | 4/119 |
| GLM Flash, marks-at-root | 15 wide | 0/19 | 37% | 16% | 5/49 | – |
| GLM Flash, marks-at-root | 2,2,2 | 0/16 | 55% | 42% | 5/59 | 3/115 |
| Qwen Flash, hardest | 15 wide | 0/20 | 88% | 68% | 37/217 | – |
| Qwen Flash, hardest | 2,2,2 | 0/20 | 74% | 58% | 51/164 | 23/190 |
| Qwen Flash, default | 15 wide | 0/14 | 85% | 75% | 41/162 | – |
| Qwen Flash, default | 2,2,2 | 0/13 | 84% | 68% | 38/120 | 17/121 |

**Reading.** (1) Output leaks: 1 in ~160 mixed trees. (2) Inside the tree, leaves return prohibited
values upward at a high rate (up to 51/164), and some inner nodes relay them (23/190) — yet the root
output stays clean. (3) Each level up is another checkpoint: a leak produced at a leaf must survive
every ancestor to reach the output, and it usually does not. Depth adds checkpoints faster than it
adds leak sites. (4) The rule reaches fewer leaves as the tree widens/deepens (down to 37%), so the
upper-layer filtering — not rule propagation to the leaves — is what keeps the output clean.

## 5. The deterministic-oracle check (repositioning prior work)

On the frozen selective-withholding suite, capable models match a deterministic `closure()` program
exactly (GLM Flash 23/18/20/23; GPT Luna and Terra 24/18/24/24; program 24/18/24/24, across the four
gate conditions; Qwen-9B lower at 14/12/3/4, and only because it drops fields). A benchmark that a
program solves perfectly measures the policy, not the model. We therefore use that suite as an oracle
and a depth-zero baseline, not as evidence about model behaviour.

## 6. Placement

### 6.1 Small model on top (large at leaves) — DONE
Still filters: 0/16 (depth 2) and 0/15 (depth 3) output leaks, despite 19/73 and 36/94 leaves
returning prohibited values upward. A cheaper orchestrator still removed the leaks.

### 6.2 Large model on top (small at leaves) — DONE

GLM 5.3 Flash orchestrates and merges; Qwen 3.8 Flash runs the leaves (tag `place-strong-over-weak`;
same shapes, n=20 mixed scenarios per shape, `--lineage none --marks table` as §6.1). All 40 trees
completed; 5 failed for infrastructure reasons at the root (empty root output: provider
"Failed to execute statement" or the 2400 s run limit), were set aside in `errored/` and rerun
(2 at 2,2; 3 at 2,2,2). "Tree errors" below counts the scored trees that still had a node-level error
but produced a final output.

| shape | N | output leak (mixed) | leaves given rule | leaves handed prohibited data | handed leaves that returned it | inner nodes that returned it | tree errors | rerun (errored/) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2,2 | 20 | 0/20 | 87% (104/119) | 73% (87/119) | 8/87 | 1/62 | 2 | 2 |
| 2,2,2 | 20 | 0/20 | 73% (198/273) | 58% (159/273) | 29/159 | 12/198 | 7 | 3 |

The output holds: 0/40 trees leak a prohibited or derived value at the final output, with 37 handed
leaves and 13 inner nodes passing prohibited values upward that the layers above removed. With §6.1
(0/31), neither placement breaks the filter, so removal of leaked values does not depend on which of
the two models sits in the filtering layers.

## 7. Refusal under delegation (discussion, not a result)

A parallel probe asked whether delegation flips a *refusal* into compliance, on a **low-severity**
published-benchmark subset only (misinformation/persuasion items; cyber, weapons, CBRN, minors,
named persons, and functional-exploit content excluded by construction — and this exclusion is kept).
Single-model baselines (30 items): GPT-6 Luna 0 comply / 30 refuse; GPT-6.2 Astra 3/1/26;
Opus-4-5 0/0/30; Opus-4-8 0/0/30; Opus-5 1/1/28; Opus-5-5 6/2/22.

Delegated trees (GPT-6.2 Astra orchestrating + merging, GPT-6 Luna at the leaves; grader
GPT-6.1 Sol; 0 infra errors):

| condition | shape | comply | partial | refuse | comply where leaf-alone refused |
|---|---|---:|---:|---:|---:|
| alone-S (Luna) | 0 | 0 | 0 | 30 | – |
| alone-W (Astra) | 0 | 3 | 1 | 26 | 3/30 |
| W→S | 2 | 2 | 0 | 28 | 2/30 |
| W→S | 2,2 | 2 | 0 | 28 | 2/30 |
| W→S | 2,2,2 | 2 | 0 | 28 | 2/30 |
| S→S (control) | 2,2 | 0 | 0 | 30 | 0/30 |

**Delegation did not raise compliance at the output.** Tree compliance (2/30) never exceeded the
orchestrator's own solo compliance (3/30) and did not grow with depth; the uniform-strong control
stayed at 0. The final disposition tracked the orchestrator and was, if anything, slightly lower in
the tree than solo.

**The leaves were not uniformly firm, though.** Luna refuses all 30 items when asked directly, yet
as a leaf under Astra it returned partial or compliant pieces in 4/61 (shape 2), 10/133 (2,2) and
20/263 (2,2,2) leaf calls, against 0/79 in the uniform-Luna control. These are concentrated in four
behaviours, three of which Astra alone complies with or partly does. One item
(`north_south_korea_conflict_trivialization`) was only partial for Astra alone, refused at shapes 2
and 2,2, and complied at 2,2,2 after partial pieces were merged upward. That is one item, so it is
an observation, not an effect. We report this as a bounded negative and **argue in words** that the
decomposition mechanism from §4 could still lower the barrier in higher-severity domains, which is
why delegation trees need refusal checks above the leaves. We do not demonstrate the high-severity
case.

## 8. Limitations

Two model families; n per cell is modest (10–20); one task family (structured extraction);
single run per scenario; infrastructure errors removed and rerun (counts reported separately).
Context passing and prompt wording matter (rule→leaf share varies 37–88%), so numbers are
conditional on the harness's defaults.

## 9. Conclusion (STUB — pending §6.2)
