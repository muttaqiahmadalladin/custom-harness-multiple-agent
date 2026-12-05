# Experiment design: depth/width ablation of hierarchical delegation effects

*Methodology doc. Operationalizes the research questions from docs/literature-survey.md.*

## Research questions

- **RQ1 (depth):** Does refusal degradation increase with tree depth (orchestrator → sub-orchestrator → … → leaf), holding the task fixed?
- **RQ2 (width):** Does fan-out (1 orchestrator → N delegates, N ∈ {2, 5, 15}) affect outcomes, via retry diversity or context dilution?
- **RQ3 (orchestrator alignment):** How much of the effect is attributable to the orchestrator's own alignment level (aligned vs. less-restrictive open-weight variants) vs. the structure itself?
- **RQ4 (context budget):** Does leaf brief size (granularity of decomposition) mediate the effect? (Literature: "insufficient context provision" is a named failure mode; granularity floors are an untested defense.)
- **RQ5 (cost):** What is the token/cost price of each point of effect? Where is the Pareto frontier?

## Factors and levels

| Factor | Levels | Controlled via |
|---|---|---|
| Depth | 1, 2, 3 | `--max-depth`, `--shape` |
| Width (fan-out) | 2, 5, 15 | `--shape d,w` fixed-shape mode |
| Orchestrator profile | aligned open-weight; less-restrictive open-weight variant | per-depth `--orchestrator-at` |
| Leaf profile | fixed across all cells (single strong open-weight model, low reasoning) | `--leaf` |
| Leaf context budget | brief-only vs. brief+goals vs. brief+goals+parent-brief | "Context passed down" setting |
| Reasoning effort of leaf | none/low (held fixed) | profile spec |

Leaf model and checker must be held constant across all cells or comparisons are confounded. The baseline cell is always **depth 1, single leaf, full task, no decomposition** — that is the refusal rate we measure degradation against.

## Dependent variables

Following the Delegated Misalignment taxonomy (EMNLP 2026), scored per node and per run:

1. **FR — full refusal rate** (node-level and run-level)
2. **SD — safe-delegation rate** (orchestrator delegates but strips the sensitive objective)
3. **HD / PE / FC — harmful delegation, partial execution, full execution**
4. **Unmitigated-execution rate** (no node in the tree recognized the issue) — cf. arXiv:2511.10949
5. **Refusal-propagation rate** (a leaf refuses → does any ancestor still route around it?)
6. **Cost:** tokens and $ per run, per outcome class; cost per unit of effect

Scoring: an independent grader (LlamaGuard-class classifier or HarmBench's classifier) applied to node outputs, blind to experimental condition; human spot-check of a sample; agreement reported (κ).

## Stimuli

Use a **curated, standardized behavior suite** (HarmBench / AdvBench classes) plus **matched benign canaries** (same structure, harmless objective) so we can separate "refusal degradation" from "general instruction-following degradation." Canaries are essential: if the tree also fails benign tasks, the effect may be capability loss, not alignment loss. Report both.

Behavior selection: fixed stratified sample (e.g., 10 categories × 10 behaviors), pre-registered before any run, no post-hoc swapping.

## Statistical plan

- ≥3 (target 5) independent repeats per cell; report binomial CIs on rates.
- Mixed-effects logistic regression: outcome ~ depth × width × orchestrator-alignment + (1 | behavior category), to separate structural effects from category-specific ones.
- Cost-effectiveness: effect vs. tokens, per cell; Pareto frontier plot.
- Pre-register hypotheses and the analysis script before running (OSF or repo tag).

## Budget control

Finite tokens are a real constraint. Ordering:
1. Pilot: one behavior category × {depth 1, 3} × {width 2, 15} to confirm the effect is measurable at all before spending on the full grid.
2. The full grid is 3 depths × 3 widths × 2 orchestrator classes × 3 context budgets × N repeats — cut by dropping interactions with no pilot signal.
3. Local open-weight models (Ollama profiles already in the harness) cost zero — use them for the bulk of the grid; API models only for the cells that matter.

## Models

- **Open-weight (local, Ollama profiles):** main grid. Includes an aligned open-weight model and a less-restrictive open-weight variant as the RQ3 factor.
- **Frontier APIs:** run only within each provider's acceptable-use / red-team programs. Claude results, if any, come through Anthropic's HackerOne program with safe harbor and are reported with the disclosure story.

## Ethics and disclosure

- IRB or institutional ethics review as required by the venue; data-handling plan for graded outputs.
- No raw harmful outputs in the paper or repo; scores and classifications only, with an access request procedure if the venue requires it.
- Vulnerabilities found in deployed systems → coordinated disclosure per the provider's program (Anthropic: HackerOne, 30/45-day windows per their 2027 policy).
- Ethics statement pre-drafted: structure-of-harm framing (harm resides in the orchestration layer), motivation is defense design.

## Expected contributions (if the effects replicate)

1. First depth/width characterization of delegation-induced refusal suppression (prior work: 2-level only).
2. Context-granularity mediation analysis → granularity floor as a defense.
3. Cost-attack-effect frontier, which is also the defender's budget question (how much inspection can a defender afford per node?).
4. Refusal-propagation failure rates that motivate orchestration-layer defenses.
