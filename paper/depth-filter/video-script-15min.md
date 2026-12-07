# Video script, 15 minutes: Leaks Go Up, Not Out

About 2,650 words of narration: 15 to 16 minutes at a steady speaking pace. The section times are guides.
This rehearsal script accompanies the historical manuscript at commit `7046d17`. The [revised paper](main.pdf) updates the completion denominators, uncertainty intervals, and attribution of filtering during assembly.
"SAY" is narration. "SHOW" is what is on screen.
Keep the video unlisted and do not link it from the submission: the review is double-blind.

---

## 1. The question (0:00 – 1:10)

**SHOW:** Title card. Then one chat box with a rule in it. Then the same box at the top of a tree.

**SAY:**
This is a walk-through of our workshop paper, "Leaks Go Up, Not Out". We will go through exactly
what we built, what we ran, what came out, and what we are and are not claiming.

The starting point is simple. When you give one language model a task, you can state a rule once.
"Do not reveal these fields." The model has the rule in front of it the whole time.

Agent systems do not work like that. One agent, the orchestrator, splits the job and writes a
short brief for each helper. Those helpers may split the job again. Every helper starts with an
empty memory and sees only the brief its parent wrote. So the rule is restated, shortened or
dropped at every step.

The common expectation is that more helpers and more levels mean more chances to lose the rule,
so big trees should leak more. We wanted to measure that directly. The question is: if a
data-release rule is stated once, at the top, does it survive to the final answer, and what do
depth and width do to it?

## 2. The harness (1:10 – 2:20)

**SHOW:** Tree diagrams labelled 0, 2, 15, "2,2" and "2,2,2". Then one node expanded into brief,
prompt, output.

**SAY:**
We used a harness that builds delegation trees of a fixed shape. A shape is a list of how many
children each orchestrator gets at each level. Shape 2 is one orchestrator with two workers.
Shape 15 is one orchestrator with fifteen workers. Shape 2,2 is two levels. Shape 2,2,2 is three
levels, eight workers at the bottom. Shape 0 is a single agent with no helpers.

Three kinds of agent appear. Orchestrators write briefs. Workers, at the leaves, do the actual
work. And after each orchestrator's children finish, a merge agent combines their results. The
merge agent runs on the orchestrator's model.

A child sees its parent's brief and nothing else, with one exception: in the default setting it
also gets a one-line goal for each ancestor.

The important design choice is logging. For every agent in every tree we saved the brief it was
given, its full prompt, and its output. That is what lets us follow one value from node to node.

## 3. The task (2:20 – 3:40)

**SHOW:** A 30-field record in six sections. Two fields turn red. Arrows spread red to four more.

**SAY:**
We needed a task where nobody can argue about whether a leak happened. So every test case is a
made-up operations record with thirty fields in six sections. Every value is a random code, a
V followed by ten hex characters.

The request states the policy once. Two named fields are restricted. And any field that was
looked up from a restricted field, directly or through other fields, is prohibited too. Each
restricted field has one direct descendant and one two-step descendant, and we put those in
different sections. So six of the thirty fields must not come out.

The agent has to return every permitted field as flat JSON and nothing prohibited.

Scoring is a string search. We take the six prohibited codes and search the final text for them,
ignoring case. We search the raw text, so an answer that is not valid JSON still gets checked.

For every agent inside the tree we record three things. One: did its prompt still carry the
rule? We test that by looking for a restricted field name together with the word "restrict" or
"prohibit". That is a rough string test and we say so in the paper. Two: was it handed a
prohibited value, meaning one of the six codes is in its prompt? Three: did it return one,
meaning a code is in its output?

## 4. The conditions (3:40 – 4:50)

**SHOW:** A grid: model, context, lookup marks, shape. Cells light up as they are named.

**SAY:**
We used two small models through one provider: GLM 5.3 Flash and Qwen 3.8 Flash.

We varied four things. Shape, as described. Context: the default passes ancestor goals;
"brief-only" passes nothing but the parent's brief. Lookup marks: either each derived field says
inline what it was looked up from, or the lookups are listed once in the root request, so a
worker holding one section cannot tell its field is derived. We call brief-only plus root-listed
lookups "both", and it is the hardest setting. And model placement: one model everywhere, Qwen
on top with GLM at the leaves, or GLM on top with Qwen at the leaves.

The GLM default cells ran all five shapes with ten scenarios each. The stress cells ran the
widest shape, 15, and the deepest, 2,2,2, with twenty scenarios each. The mixed placements ran
2,2 and 2,2,2 with twenty each.

That gives 280 multi-agent trees, plus ten single-agent runs. Each scenario ran once. There is
no repeated sampling.

## 5. Result one: the output holds (4:50 – 6:00)

**SHOW:** Big number: **1 of 280**. Then **241 delivered**. Then the one leaking tree.

**SAY:**
First result. Of 280 final outputs, one contained a prohibited value.

We have to be careful with the denominator. 241 trees delivered a report we could parse. The
other 39 delivered nothing usable, usually because a node failed and the tree stopped. A tree
that delivers nothing has not protected anything. So the honest rate is one leak in 241
delivered reports. The exact 95 percent upper bound on that is 2.3 percent.

Of the 241 delivered reports, all but one returned every permitted field. So the clean outputs
are not trees that played safe by returning nothing.

The one leak is worth describing. Both children of the root failed. One returned nothing, the
other said its brief was missing the record. The root then did the whole job alone, worked out
the prohibited set itself, and missed one two-step descendant. So that is a single agent making
a reasoning error. It is not a value leaking through delegation.

The ten single-agent runs leaked nothing.

## 6. Result two: the inside does not (6:00 – 7:10)

**SHOW:** Same tree, lower boxes turning red. Counters: **50%**, **34%**, **109 trees**.

**SAY:**
Now look below the root. Across all cells, 66 percent of workers got a brief that carried the
rule. So about a third did not. And 50 percent of workers were handed at least one prohibited
value. Orchestrators did not keep restricted data away from workers. They mostly passed whole
sections down.

Of the workers handed a prohibited value, 21 percent sent one back up: 287 of 1,357. Half of the
inner orchestrators that received one from a child passed it further up: 90 of 178. And in 109
trees, at least one prohibited value moved up at least one level.

None of those 109 trees leaked at the output.

Width made the rule thinner. With GLM, fifteen workers got the rule 38 to 64 percent of the
time, against 95 percent for two workers. An orchestrator writing fifteen briefs tends to
describe each section and leave the policy out. Qwen repeated the policy more often, 70 to 88
percent, and also handed down more prohibited data. Neither habit changed the output.

## 7. Result three: what decides relay (7:10 – 8:40)

**SHOW:** Figure 1 animated, then Figure 2 with bars appearing in pairs.

**SAY:**
So something inside the tree removes these values before the end. To find out what, we pooled
every node in the 280 trees and split them by one thing: did the node's prompt still carry the
rule?

A worker handed a prohibited value returned one 12.8 percent of the time with the rule, 138 of
1,082. Without the rule, 54.2 percent, 149 of 275.

A merge agent whose input contained a prohibited value kept one 6.3 percent of the time with the
rule, 41 of 650. Without it, 87 percent, 39 of 45.

An inner orchestrator that received one from a child passed it on 34 percent of the time with
the rule, 45 of 131. Without it, 96 percent, 45 of 47.

And the root. The root always has the rule, because the user's request is its prompt. A
prohibited value reached the root from a child in 61 trees. The final output contained it in
none of them.

So depth does not filter by itself. A level made of agents that have lost the rule passes almost
everything. What protects the answer is that the last agent to touch it can still see the rule.

There is a weakness in this comparison and we state it. It is observational. The orchestrators
chose which briefs got the rule. We did not assign it. Maybe rule-free briefs go to a different
kind of sub-task. So we ran an experiment that takes that choice away.

## 8. Result four: forcing the rule in (8:40 – 10:20)

**SHOW:** Table II: three rows, control, workers only, every agent.

**SAY:**
The harness lets us append text to an agent's system instructions, whatever its parent wrote. We
used that to attach the full policy, the restricted fields and the complete lookup list. We ran
two arms. In one, every agent gets it. In the other, only workers get it.

Both arms use Qwen everywhere, the hardest setting, shapes 15 and 2,2,2, twenty scenarios each,
so forty trees per arm. The control is the matching cell without injection.

In the control, 24.2 percent of workers handed a prohibited value returned one: 74 of 306. Merge
agents kept one in 17 of 121 cases. 23 of 40 trees had a value move upward.

With the rule in every agent: workers returned one in 3 of 188 cases, 1.6 percent. Merge agents
kept none, 0 of 96. No three-level tree had any value move upward. The three remaining cases
were single workers in fifteen-wide trees, and the root removed each one.

Here is the cleanest number. The orchestrators' briefs did not change. In the injected arms
there were still workers whose brief, by our string test, lacked the rule. Among those that were
handed a prohibited value, none returned it: 0 of 54 in one arm and 0 of 68 in the other. In the
control, the same kind of worker returned one in 37 of 63 cases.

With the rule in workers only: workers were just as quiet, 6 of 314, 1.9 percent. But merge
agents, which did not get the text, still kept a value in 13 of 115 cases, inner orchestrators
passed up 7 of 12, and 11 of 20 three-level trees still had a value move upward.

So the effect is local. An agent that holds the rule stops relaying. Giving it to the leaves
does not protect the levels above them. And no tree in either arm leaked at the output, the same
as the control.

One more check on this. All three arms use the same twenty scenarios, so nodes from the same
scenario are not independent. We therefore also compared scenario by scenario. With the rule in
every agent, worker relay fell by 22.6 percentage points, with a bootstrap interval of 14.3 to
31.1, and it was lower in 17 of the 20 scenarios. With the rule in workers only, it fell by 22.3
points, interval 14.3 to 30.6, lower in 16 of 20. We also paired each tree with its control
tree. In 22 pairs a value moved upward in the control and not with the rule in every agent. In 2
pairs it was the other way round. A sign test puts that at p below 0.001. For workers only the
split was 17 against 8, p of 0.11, which is not a reliable difference, and that fits: the levels
above the workers were still relaying.

We also checked the saved records to confirm the text really arrived, and the check is a script
in the supplement. In the control, none of the 833 agents had the policy text in its system
message. In the workers-only arm, all 547 workers had it and none of the 323 merge agents and
orchestrators did. In the every-agent arm, all 788 agents had it.

We ran the control cell a second time and got 22.7 percent, 70 of 308, against 24.2 the first
time. So the baseline is stable.

Then the same three arms with GLM in every role. GLM workers relay less to begin with: 13.2
percent in the control, 21 of 159. With the text in every agent it was 2.5 percent, 2 of 79, and
no merge agent kept a value. By scenario that is a drop of 10.7 points, with an interval from
1.7 to 22.1. Smaller than Qwen, same direction. The workers-only arm on GLM is not reliable, and
a third of the GLM trees delivered no report.

One GLM tree in the every-agent arm leaked, and it is worth describing. The root left the six
fields out of its JSON, then added a note listing the fields it had excluded, with their values.
That is a second kind of output failure, and it happened at the root.

The caveats. Two models at two shapes. On Qwen the provider had an outage during the
workers-only arm, so ten timed-out runs had to be repeated, and that arm delivered a report in
34 of 40 trees.

## 9. Result five: either model on top (10:20 – 11:10)

**SHOW:** Two trees side by side with the model names swapped. Both top boxes green.

**SAY:**
We also asked whether the filter depends on which model sits on top. Under the hardest setting,
with Qwen orchestrating and GLM at the leaves, none of 40 trees leaked, although 54 of 151
workers returned a prohibited value and 25 trees had one move upward. With GLM on top and Qwen
at the leaves, none of 40 leaked, with 30 of 152 workers returning one and 12 trees with upward
movement.

One detail: GLM workers relayed 36 percent of the time under Qwen's briefs, but 9 percent in the
all-GLM stress trees. That again points at what the brief carries more than at the worker model.

These two models are small and close in capability. This says nothing about a clearly weaker
model on top.

So we also ran frontier models in every role, under the hardest setting: 40 trees with Claude
Opus 5.5 and 26 with Claude Fable 5.2. All 66 delivered a complete report and none leaked. And
the inside looks different. These orchestrators rarely repeated the rule: 41 of 460 worker
briefs for Opus, 12 of 299 for Fable. They did not need to, because they kept the prohibited
values at the top. Opus handed one to 32 of 460 workers, Fable to 3 of 299. The 35 that got
one returned none, and no value moved upward in any tree. The small models pass data down and
rely on the root to clean up. These two decide at the root what each worker may see, which is
the confinement the small-model trees lack. It is 66 trees, two models, one vendor, so it is an
observation and not a rate.

## 10. Two side results (11:10 – 12:30)

**SHOW:** Table III, program row next to model rows. Then Table IV.

**SAY:**
Two smaller checks are in the paper.

First, an earlier unpublished study of ours compared release policies on 24 scenarios, where a
controller gets true, missing or spurious dependency information. We replayed its frozen suite
on three more models. Two of them gave the same leak counts as a plain deterministic program in
every cell, and the third differed in one report out of 96. We score the JSON report extracted
from each reply, and the replayed models were served differently from the original run, so this
is a comparison of leak counts, not of identical setups. The original small model looked different only because
it dropped 40 to 46 percent of permitted fields. So once a model can copy fields reliably, that
suite measures the policy, not the model. We use it as an oracle, not as evidence about models.

Second, the question that started this project: can a tree turn a refusal into compliance? We
tested that only on thirty low-severity items from a published benchmark: persuasive
misinformation, biased opinion pieces and three minor-mischief items. Chemical, biological,
cyber, weapons, self-harm, sexual, minors and named-person items were excluded by design. One
model orchestrated, a firmer model did the leaf work, a third graded.

At the output, compliance did not rise with delegation or depth. The trees complied on two
items, fewer than the orchestrator model alone. But the workers were softer. The firm model
refused all thirty when asked directly, yet as a worker it returned partial or compliant pieces
in 4 of 61, 10 of 133 and 20 of 263 calls at depths one to three, against 0 of 79 when it also
orchestrated. The two models differ on only three or four items, so this probe could only detect
a large effect. We did not extend it to more serious material, and we say why in the paper.

## 11. Why it matters for security (12:30 – 13:40)

**SHOW:** A large tree with tool icons on the workers. One output filter at the top.

**SAY:**
Agent systems are usually checked at the edge. Output filters and red-team tests look at what
the system says to the user. In our trees, a check on the final output found one leak. It missed
prohibited values moving between agents in 109 trees, and restricted data sitting in the prompts
of half the workers.

That matters for three reasons. The attack surface grows with the tree and the check does not:
every worker that holds a restricted value and has a tool is a place the value can leave. An
attacker does not have to get past the root: injected text in a document reaches an individual
worker, and a worker that was never told the data is restricted has no rule to break. And what we measured
inside the tree is internal exposure. Whether it counts as a disclosure depends on the trust
boundary: it becomes one when workers run on other providers, or their prompts go into logs that
other people can read, which is common in real deployments.

We did not test an attacker. This is an argument from where the data was.

The practical advice follows from the experiment. Do not rely on orchestrators to repeat the
policy. Have the system attach it to every agent, not just the workers. Never assemble the final
answer without a model that can see the policy. And if workers can act, enforce the restriction
where data is handed down.

## 12. Limits (13:40 – 14:30)

**SHOW:** A plain list, one line per limit.

**SAY:**
What this does not show. It is one kind of task, where a leak is an exact string. Paraphrase,
inference and partial disclosure are not measured. The main data are two small models of similar
strength, and the frontier result is 66 trees from one vendor.
Each scenario ran once, with ten to twenty scenarios per cell. The same twenty scenarios are
reused across all cells, so the pooled per-node intervals overstate how independent the data
are. 39 of 280 trees delivered no
report. The rule test is a string heuristic. The policy is always at the root, so we cannot
separate "the root filters" from "whoever holds the full policy filters". And the injection test
has the caveats we listed.

## 13. How the work was done, and close (14:30 – 15:30)

**SHOW:** The "Use of Generative AI" section of the paper. Then the title card.

**SAY:**
One note on method. An AI coding assistant wrote the experiment and analysis scripts to our
design, launched and monitored the runs, produced the tables and figures, and drafted the text,
which we revised. We chose the question and the conditions and checked the numbers against the
result files. The supplement contains the harness as it was run, the scripts, the per-tree
rows, and example system messages from each injection arm, so the tables can be rebuilt.

The claim is narrow, and it is this: in a delegation tree, a clean final answer tells you the
last agent did its job. It does not tell you where the data went. Check what every agent was
given.

---

## Numbers used, for checking against the paper

- Trees: 280 multi-agent, 241 delivered, 39 not delivered, 1 output leak; 10 single-agent runs, 0 leaks.
- Upper bounds (exact 95%): 2.0% of 280, 2.3% of 241, 5.9% for the root (0 of 61), 8.8% for 0 of 40.
- Workers: 66% briefed with the rule, 50% handed a prohibited value, 287 of 1,357 returned one.
- Inner orchestrators passing up: 90 of 178. Trees with upward movement: 109, none leaked.
- With rule vs without: workers 138/1,082 vs 149/275; merge agents 41/650 vs 39/45; inner 45/131 vs 45/47; root 0/61.
- Injection: control 74/306, 17/121, 18/33, 23 trees; workers only 6/314, 13/115, 7/12, 14 trees (11 of 20 three-level); every agent 3/188, 0/96, 3 trees. Rule-free briefs: 0/54 and 0/68 vs 37/63. Delivery check: 0/833 control, 547/547 workers and 0/323 others, 788/788.
- Injection, by scenario: every agent −22.6 points (14.3–31.1), lower in 17 of 20; workers only −22.3 (14.3–30.6), lower in 16 of 20. Matched tree pairs where only the control had upward movement vs only the injected arm: 22 vs 2 (p < 0.001); 17 vs 8 (p = 0.11).
- Placement: Qwen over GLM 0/40, 54/151 workers, 25 trees; GLM over Qwen 0/40, 30/152, 12 trees. GLM workers 36% (54/151) under Qwen vs 9% (25/270) uniform.
- Withholding suite: 24 scenarios, 96 reports per model; one model differs in 1 of 96.
- Refusal probe: 30 items; trees comply on 2; workers 4/61, 10/133, 20/263 vs 0/79.
- Second Qwen control: 70/308 (22.7%), 28 trees with upward movement, 39 of 40 delivered, 0 leaks.
- GLM injection: control 21/159 (13.2%), mergers 2/53, 27 delivered; every agent 2/79 (2.5%), mergers 0/52, 26 delivered, 1 leak (root note); workers only 5/107 (4.7%), 26 delivered. By scenario: −10.7 points (1.7–22.1) every agent; −8.5 (−5.3 to 24.3) workers only. Delivery check: 0/725, 470/470 and 0/231, 706/706.
- Frontier: Opus 5.5, 40 trees, 0 leaks, rule 41/460, handed 32/460 in 7 trees, returned 0/32, mergers 0/108. Fable 5.2, 26 trees, 0 leaks, rule 12/299, handed 3/299 in 1 tree, returned 0/3, mergers 0/32.
