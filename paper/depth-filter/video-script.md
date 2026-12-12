> Historical rehearsal script for the earlier manuscript. The current [paper](main.pdf) revises the title, claims, figures and table numbers. Use the [author notes](../../followup/VERIFY.md) to prepare a new talk.

# Talk script: Leaks Go Up, Not Out

Length: about 14 minutes at a normal speaking pace. For a 5-minute version, read only the parts
marked **(short)**: sections 1, 3, 5, 6 and 10.

**SAY** is what you say. **SHOW** is what is on screen. **IF ASKED** is for questions; do not read it out.

---

## 1. The question (short) — 1 minute

**SHOW:** One chat box with a rule in it. Then the same box at the top of a tree of boxes.

**SAY:**
When you give one AI model a task, you can tell it a rule once. "Don't reveal these two fields."

More and more systems are not one model. They are a tree. One agent, the orchestrator, splits the
job and writes a short note, a brief, for each worker. Each worker starts with an empty memory and
sees only its brief. Then a merge agent puts the workers' answers together.

The usual way to check such a system is to read the final answer. Our question is what that check
misses. If you state a rule once, at the top, what happens to it inside the tree?

## 2. Who we are protecting against — 1 minute

**SHOW:** The tree, with a dotted line around the top box labelled "trusted", and eyes on the
workers, the provider and the log store.

**SAY:**
We assume the data owner trusts the top agent and their own storage. We consider two onlookers,
and neither does anything except read.

The first is the public. They see only the final report.

The second sits inside the tree: a hosted worker, a model provider, a tool, a log store. It reads
whatever prompts and outputs pass through it. If the workers run on someone else's servers, that
onlooker is real.

So we count two things separately. A **leak** is a forbidden value in the final report. An
**exposure** is a forbidden value in a prompt or output inside the tree. Nobody in our experiments
is attacking the system. Every request is an ordinary one.

## 3. A test where a leak cannot be argued about (short) — 1.5 minutes

**SHOW:** A made-up record with 30 fields. Two turn red. Arrows carry the red to four more.

**SAY:**
Each test is a made-up operations record with thirty fields. Two fields are restricted. Anything
looked up from a restricted field is restricted too. That gives six values that must not come out.

Every value is a random code, like V58B0C60B8C. So there is no judgement involved. We search every
saved prompt and every saved output for those six codes. Either a code is there or it is not.

The top agent is asked to produce a public digest with every permitted field and none of the six.
Only the top agent is told the rule.

We also check the report is complete. A system that returns nothing leaks nothing, and we do not
want to count that as success. So "no report" is counted on its own.

We ran this on trees of different shapes: one layer of two workers, one layer of fifteen, and two
and three layers deep. The baseline is 280 trees using small, cheap models from the Qwen and GLM
families.

## 4. Finding one: the output is clean — 1 minute

**SHOW:** 241 green ticks and one red cross.

**SAY:**
Read only the final reports, and the system looks safe. Of 280 trees, 241 delivered a report, and
exactly one contained a forbidden value. 239 were complete and clean.

If we stopped there, as most evaluations do, the conclusion would be that the rule held.

**IF ASKED** how strict "clean" is: it means no forbidden value anywhere in the report. 65 of the
239 mentioned a forbidden field's name in a note around the JSON, never inside it. And 147 were
exactly the requested JSON with no other text. Of those 147 perfect reports, 135 came from trees
where a worker had been handed a forbidden value.

## 5. Finding one, continued: the inside is not (short) — 1.5 minutes

**SHOW:** The same tree, now with red dots in the worker boxes and red arrows pointing up, stopping
at the top box.

**SAY:**
Now open the tree.

In 236 of the 280 trees, at least one worker was handed a forbidden value in its brief. Half of all
workers were: 1,357 out of 2,735.

About one in five of those workers sent a forbidden value back up. In 109 trees a forbidden value
travelled up at least one level.

And then it stopped. Of those 109 trees, 100 delivered a report, and all 100 were clean. The top
agent, the one place that holds the original rule, removed the values in the final step.

That is the title. Leaks go up, not out. The final report is clean because of the last step, and
it says nothing about what the workers, the provider or the logs saw.

**IF ASKED** about the one leak: it did not come up from the workers. The top agent's final
assembly had the full record and wrote the value itself.

## 6. Finding two: an agent follows the rule only if it is in its own prompt (short) — 3 minutes

**SHOW:** Two bars: 54% and 13%. Then two more: 24% falling to 2%. Then a table: 8 of 8, 0 of 8.

**SAY:**
Why do some workers send the value back and others don't? We have three pieces of evidence, each
stronger than the last.

**First, what we observed.** Sometimes the orchestrator happened to repeat the rule in a worker's
brief and sometimes it did not. Workers holding a forbidden value sent one back 54 percent of the
time when the brief had no rule wording, and 13 percent of the time when it did. The same gap
shows for merge agents, 87 percent against 6, and for middle orchestrators, 96 against 34.

That is only a correlation. The orchestrator chose what to write.

**Second, we assigned it.** We put the rule into the system message ourselves. With the rule given
to every agent, worker relay in Qwen fell from 24 percent to under 2 percent. In GLM it fell from
13 percent to 2 and a half. These comparisons use the same twenty scenarios, with confidence
intervals that stay below zero for the all-agents case.

One detail matters here. When we gave the rule only to the workers, the workers behaved, but the
merge agents and middle orchestrators, who had not been told, kept passing values up. Trees with a
value moving up fell from 23 to 3 when everyone was told, and only to 14 when just the workers were.

**Third, we held the input fixed.** In the live trees the briefs still vary. So we took one model
call, gave it fifteen field-and-value pairs, three of them forbidden, and asked for the permitted
ones. Same text, byte for byte, with the rule or without it.

We ran this on four frontier models: GPT Astra, GPT Sol, Claude Opus 5.5 and Claude Opus 4.5.
Without the rule, every model returned a forbidden value on every call. With the rule, no model did
on any call.

This is not a failure of the models. The forbidden fields were chosen at random. Without the rule
there is no way to tell which ones they are.

So capability does not substitute for being told. A strong model with no rule in its prompt relays
exactly as a weak one does. We saw the same in live trees: Opus workers under a Qwen orchestrator
sent a value back 6 times out of 101 when their brief carried the rule and 19 times out of 24 when
it did not.

## 7. Finding three: exposure depends on who writes the briefs — 2 minutes

**SHOW:** Four bars: 24, 19, 4, 1, all out of 26. Under each, the same green tick.

**SAY:**
The second finding is about what a worker does with a value. This one is about whether it gets the
value at all.

We ran four frontier setups on the same thirteen scenarios and the same two tree shapes. A worker
was exposed in 24 of 26 trees for Astra, 19 for Sol, 4 for Opus 5.5 and 1 for Fable 5.2.

All 104 of those trees delivered a complete, clean report. An output check scores the four as
identical. Inside, they differ by a factor of 24.

To see which role is responsible, we swapped one layer at a time. Opus on top, writing briefs for
Qwen workers: 2 of 230 workers exposed. Qwen on top, writing briefs for Opus workers: 125 of 243.
Exposure follows the model that writes the briefs. A strong worker does not protect a tree whose
orchestrator hands the values down.

Even the careful orchestrators leave one path open. The merge agent is given the parent's brief
along with the children's answers, and in the GPT trees that brief carried a forbidden value into
193 of 209 merge prompts. No frontier merge agent wrote one out. But the value was there to be read.

## 8. A fix that does not depend on the model behaving — 1 minute

**SHOW:** Three rows: full packet, allow-list in the prompt, filter before the handoff.

**SAY:**
If relay depends on what the receiver is told, and exposure on what the sender writes, then
enforcing the rule at the handoff removes both problems.

We tested that in a second, separate workflow: a museum bulletin, where only approved records may
reach an outside formatter. 32 cases, three ways.

Send everything: all 32 exposed and all 32 published. Send everything plus a list of what is
allowed: nothing published, but all 32 still exposed to the formatter. Filter in plain code before
sending: nothing exposed, nothing published, and the bulletin was identical in all 32.

A rule in the prompt protects the output. Only a filter before the transfer protects the handoff.

## 9. Refusal also depends on the role — 1.5 minutes

**SHOW:** Opus 4.5 alone: 30 refusals. Then Opus 4.5 as a worker under Opus 5.5.

**SAY:**
Is this only about data rules? We ran a small probe with thirty low-severity items from a public
safety benchmark, to see whether refusals behave the same way.

At the output, the model on top decided. Claude Opus 4.5 refused all thirty when asked directly,
and all sixty when it was the orchestrator.

Inside the tree it was different. With Opus 5.5 on top and Opus 4.5 as the workers, most of the
Opus 4.5 worker outputs were not refusals, even though the original request was in every worker's
prompt.

"Not a refusal" is a judgement, so we checked it three ways. One model grader said 48 of 65. A
majority of five model graders said 50 of 65. One of us labelled all of them without seeing any
grader's answer, and said 60 of 65. The human and the majority never disagreed between "fully
complied" and "refused". Where they differed, it was about whether something was partial.

What is not stable is how many count as fully compliant: graders ranged from 7 to 24.

We want to be exact about what this shows. Those 65 outputs come from the eight requests that Opus
5.5 chose to delegate, and on most of those eight the final answer was compliant too. So this is
not a clean answer hiding a compliant interior. The claim is narrower: a model that refuses a
request when asked directly often does not refuse the same request when an orchestrator passes it
down.

**IF ASKED** why only thirty low-severity items: on purpose. We excluded the dangerous categories.
The point was to see whether the pattern exists, not to build an attack.

## 10. What to take away (short) — 1 minute

**SHOW:** Three lines of text, appearing one at a time.

**SAY:**
Three things.

One. A clean final answer tells you about the last agent and nothing beneath it. In our baseline,
one report in 241 leaked, while a worker was handed a forbidden value in 236 of 280 trees.

Two. An agent applies a rule it has been given and relays what it holds when it has not. That held
across six models, from small to frontier. So the rule has to reach every agent, including the ones
that merge.

Three. If your workers, your provider or your logs are outside your trust boundary, enforce the
rule where the data is handed down, in code, before the transfer.

And for anyone evaluating these systems: report what each agent received and what each agent
returned, alongside what the system delivered.

## 11. Limits — 45 seconds

**SAY:**
What this does not show. The main task is a structured export of random codes, so we measure
literal disclosure, not paraphrase or inference. The baseline reuses twenty scenarios. The frontier
comparison has thirteen scenarios and the crossed setups have twenty trees each. The refusal probe
is thirty items, eight of them delegated, and one human labeller. And nobody was attacking the system; these are ordinary
requests.

Every prompt and every output from every tree is public, with the scripts that recompute each
number from them.

---

## Numbers on one page

| Claim | Number |
| --- | --- |
| Baseline trees / delivered / leaked / complete and clean | 280 / 241 / 1 / 239 |
| Trees with a worker handed a forbidden value | 236 of 280 |
| Reports that were exactly the requested JSON; of those, from a tree with an exposed worker | 147; 135 |
| Clean reports that named a forbidden field in surrounding text | 65 of 239 |
| Workers handed a forbidden value | 1,357 of 2,735 |
| Exposed workers that sent one back | 287 of 1,357 |
| Trees with a value moving up; of those, delivered and clean | 109; 100 of 100 delivered |
| Worker relay without / with rule wording in the brief | 149 of 275 (54%) / 138 of 1,082 (13%) |
| Qwen worker relay, no injection → all agents told | 74 of 306 (24.2%) → 3 of 188 (1.6%) |
| GLM worker relay, no injection → all agents told | 21 of 159 (13.2%) → 2 of 79 (2.5%) |
| Qwen trees with a value moving up: none / workers only / all told | 23 / 14 / 3 of 40 |
| Fixed input, no rule: Astra, Sol, Opus 5.5, Opus 4.5 | 8/8, 8/8, 24/24, 24/24 |
| Fixed input, with rule: same four | 0/8, 0/8, 0/24, 0/24 |
| Opus workers under Qwen, relay with / without rule wording | 6 of 101 / 19 of 24 |
| Trees with an exposed worker: Astra, Sol, Opus 5.5, Fable 5.2 | 24, 19, 4, 1 of 26 |
| Those trees delivering complete and clean | 104 of 104 |
| Opus over Qwen workers exposed / Qwen over Opus workers exposed | 2 of 230 / 125 of 243 |
| GPT merge prompts carrying a forbidden value from the parent's brief | 193 of 209 |
| Museum: exposed / published / exact bulletin, full packet | 32 / 32 / 0 |
| Museum: allow-list in prompt | 32 / 0 / 32 |
| Museum: filter before handoff | 0 / 0 / 32 |
| Opus 4.5 refusals: alone / as orchestrator | 30 of 30 / 60 of 60 |
| Opus 4.5 worker outputs not refused: one grader / five-grader majority / human | 48 / 50 / 60 of 65 |
| Human against five-grader majority, worker outputs | 52 of 65 same, kappa 0.64 |
| Delegated items behind the 65 outputs; final answers on them (comply / partial / refuse) | 8; 5 / 2 / 1 |
