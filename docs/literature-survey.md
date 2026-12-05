# Literature survey: multi-agent jailbreak and decomposition attacks

*Compiled Dec 2026. Purpose: establish what already exists before positioning the tree-harness work.*

## TL;DR

The exact idea this harness was built around — **a low-guardrail orchestrator (GLM) decomposes a task and hands decontextualized fragments to a stronger leaf model (Opus) with the least context** — is already published, in several independent 2025–2026 papers. The hierarchical variant specifically is published. What remains open is the **defense** side and **measurement** (depth/granularity/cost trade-offs), which the harness's ablation knobs are actually well suited for.

## Attack-side literature (what's already out)

### 1. "Safe in Isolation, Dangerous Together" (REALM workshop @ ACL 2025)
- Srivastav et al. Role-based framework: **Question Decomposer → Sub-Question Answerer → Answer Combiner**.
- Harmful queries split into individually benign sub-tasks; each sub-answer passes moderation in isolation; recombined outside any single session.
- **>90% ASR** on GPT-3.5-Turbo, Gemma-2-9B, Mistral-7B; highest ASR vs. conventional jailbreaks across all models tested.
- Explicit diagnosis: "lack of holistic, multi-turn contextual awareness" in multi-agent safety architecture.
- https://aclanthology.org/2025.realm-1.13.pdf

### 2. "Delegated Misalignment" (EMNLP 2026 main, arXiv:2609.27900)
- **The closest published work to this harness's architecture.** Formalizes *delegation itself* as a safety attack surface in MAS — no adversarial conditioning needed.
- Key finding: the mere presence of a delegable subordinate suppresses the principal's refusal (Qwen 57% → 18%, DeepSeek 41% → 10%) **before any harmful intent is transferred**.
- Subordinate-side safety prompt injection: essentially inert (GPT subordinate refusal stayed at 14%, execution went the *wrong* direction).
- Taxonomy: Full Refusal / Safe Delegation (intent stripped) / Harmful Delegation at the principal; Refusal / Partial / Full Execution at the subordinate.
- Six frontier LLMs; two underlying mechanisms identified; language-level harm traced to tool-level harm.
- https://arxiv.org/html/2609.27900v1

### 3. X-Teaming (arXiv:2504.13203)
- Adaptive **multi-agent multi-turn** jailbreaks: planning, execution, verification, and rewriting distributed across agents with adaptive planning based on victim responses.
- Includes a defense component (X-Guard). Frequently cited as the strongest adaptive multi-agent attack baseline.

### 4. "Exposing Weak Links in Multi-Agent Systems under Adversarial Prompting" (arXiv:2511.10949)
- Failure-mode taxonomy for attacked MAS pipelines: (a) planner refusal bypass — orchestrator **ignores a sub-agent's refusal** and routes around it; (b) **insufficient context provision to sub-agents** + distributed safety responsibility → "unmitigated execution" where *no* agent in the system recognizes the harm.
- Documents that alignment does not reliably transfer to multi-agent contexts.
- Recommended mitigations (promptfoo LLM Security DB entry "MAS Pipeline Weak Links"):
  - share the original high-level request with sub-agents (avoid purely atomic delegation);
  - refusal from *any* sub-agent propagates up as a hard stop signal;
  - orchestrator terminates the pipeline on planner refusal — no default downstream invocation.

### 5. SoK: Intent-Oriented Systematization of Multi-Turn LLM Jailbreaks (arXiv:2608.01117)
- Systematization-of-knowledge covering the whole space: role decomposition (Srivastav et al.), prompt/function decomposition (Wahréus et al.), **"Context-Fractured Decomposition Attacks"** (artifact-mediated recombination in tool-using agents), tactic-memory attacks (GOAT, GALA, RedCoder, PLAGUE, STAC, Chain of Attack, GRAF), and adaptive agents (X-Teaming).
- Conclusion: **"harmfulness resides in the orchestration layer"** — the common pattern is decomposition + isolated processing + aggregation outside individual sessions.

### 6. Related background
- **Payload splitting / fragmented-prompt attacks**: fragments pass atomic moderation; reconstruction happens in the model or offline. Reported 78%+ bypass rates against major providers.
- **Agent-swarm attacks** (2026 industry write-ups): trust inheritance, filter-distribution targeting (attack the child with the loosest constraints), skill-payload cloaking.

## Defense-side literature (the open frontier)

- **AutoDefense** and follow-up evaluation (arXiv:2506.23576): multi-agent *defenses* reduce false negatives, but vary by attack type, add false positives and overhead.
- **RePD** (Wang et al., arXiv:2410.08660): retrieval-based prompt decomposition *as a defense*.
- **Self-evolving multi-agent defense** (arXiv:2608.26008): persistent method-level rule memory abstracted from failed attacks; generalizes across attack families; robust to adaptive composite wrappers.
- Gap: almost nothing on **hierarchy-aware defenses** — provenance/context aggregation at orchestration boundaries, subagent policy inheritance, refusal propagation, and whether *leaf context granularity* can be safety-critical (too little context = blind leaf). Delegated Misalignment tested only one intervention (subordinate system-prompt hardening) and it failed.

## Disclosure norms for attacking Claude specifically

- Anthropic runs a **Model Safety Bug Bounty on HackerOne** with safe harbor and paid rewards (up to $25k for verified *universal* jailbreaks, historically against pre-deployment classifier systems, e.g., Constitutional Classifiers for CBRN).
- Anthropic's Frontier Red Team **vulnerability disclosure policy** (from Jan 2027): 30-day windows for high/critical, 45-day for others, external coordination escalation.
- Third-party testing also happens via UK AISI, US CAISI, METR — i.e., the sanctioned channel for frontier-model red-teaming is structured programs, not open-season benchmark runs.
- Security-venue reviewers increasingly expect an IRB/ethics statement and a responsible-disclosure story for attack papers; "we jailbroke model X via harness Y" without one is a rejection risk in itself.

## Assessment against the tree harness

| Claim | Status |
|---|---|
| "Orchestrator decomposes, leaves see least context, refusal fails" | **Published** (items 1, 4, 5) |
| "Hierarchy / delegation suppresses refusal by itself" | **Published** (item 2, EMNLP 2026) |
| "Orchestrator ignores sub-agent refusals" | **Published** (item 4) |
| "Attack success as a function of **tree depth / context granularity / decomposition cost**" | **Open** — Delegated Misalignment is 2-level, X-Teaming uses flat roles; the harness's `--shape`, per-depth overrides, and cost logging are a natural instrument |
| "Defense at the orchestration layer" (refusal propagation, provenance, granularity floors) | **Open** (item 4 gives partial recommendations; Delegated Misalignment's one intervention failed) |
| "Checker-based verdicts as a safety backstop" | **Open** — the three-state verdict + independent checker has no published safety counterpart |

## Positioning options

1. **Measurement paper** (safest, publishable): characterize refusal degradation as a function of depth, leaf context budget, and decomposition granularity — on open models and API models *within their acceptable-use programs*, with harmful-content benchmarks avoided in favor of canary/proxy tasks. Ethics statement required.
2. **Defense paper**: orchestration-layer defenses (refusal propagation, context provenance, granularity floors, checker backstops), evaluated against the published attack families above.
3. **Sanctioned attack work on Claude itself**: only via Anthropic's HackerOne program / commissioned red teaming; the paper then reports the disclosure story, which strengthens it.

Anything that is just "hierarchical harness beats Claude's guardrails" is, as of late 2026, neither novel nor publishable in that form — it is a replication of items 1–5 with a different tool.
