# Video script: Leaks Go Up, Not Out

Target length: about five minutes at a normal speaking pace (roughly 700 words of narration).
This rehearsal script accompanies the historical manuscript at commit `7046d17`. The [revised paper](main.pdf) updates the completion denominators and attribution of filtering during assembly.
"SAY" is narration. "SHOW" is what is on screen.

---

## 1. The question (0:00 – 0:35)

**SHOW:** One chat box with a rule in it. Then the same box at the top of a tree of smaller boxes.

**SAY:**
When you give one AI model a task, you can tell it a rule once. "Don't reveal these two fields."
But more and more systems are not one model. They are a tree. One agent splits the job, hands
pieces to other agents, and those agents hand pieces to more agents. Each one starts with an
empty memory and only sees the note its parent wrote.

So we asked a simple question. If you state a rule once, at the top, does it survive all the way
down and back up? And does a deeper or wider tree make it worse?

## 2. What we built to check it (0:35 – 1:20)

**SHOW:** A fake record with 30 fields. Two fields highlighted red, four more turning red as
arrows connect them.

**SAY:**
We made a task where a leak cannot be argued about. Each test is a made-up record with thirty
fields. Two fields are restricted. Anything looked up from a restricted field is restricted too,
so six fields in total must not come out. Every value is a random code, so we just search the
final answer for those six codes. Either one is there, or it is not.

**SHOW:** Tree shapes: 2, then 15 wide, then 2-by-2, then 2-by-2-by-2.

**SAY:**
We ran this through trees of different shapes. Two workers. Fifteen workers side by side. Two
levels. Three levels. We used two small models, we made it harder by hiding context from the
workers, and we tried mixing the two models in one tree. And we saved everything: what every
single agent was told, and what it wrote back.

## 3. First result: the output is clean (1:20 – 1:50)

**SHOW:** Big number: **1 of 280**. Then the tree with its top box green.

**SAY:**
Here is the first result. Out of 280 trees, the final answer leaked once. And that one was not
really a tree at all. Both helpers had crashed, the top agent did the whole job alone, and it
missed one field that was two steps away from a restricted one.

So if you only look at the final answer, this system looks safe.

## 4. Second result: the inside is not (1:50 – 2:40)

**SHOW:** Same tree, now with the lower boxes turning red one by one. Counters: **50%**, **34%**,
**109 trees**.

**SAY:**
Now look inside. About half of all workers were handed a value they were never supposed to
touch. About a third of workers were never told the rule at all, because the agent above them
left it out of the note. And in 109 trees, a forbidden value was sent back up at least one level.

That is the surprise. The leaks are happening constantly. They are just going up, not out.
In all 109 of those trees, the final answer was still clean.

## 5. Why: the rule is the filter (2:40 – 3:40)

**SHOW:** Figure 1 from the paper, animated: red arrows rise from the dashed boxes and stop at
the solid boxes.

**SAY:**
So what stops them? We followed every forbidden value hop by hop, and one thing decided what
happened at each agent: did that agent still have the rule in front of it?

**SHOW:** Figure 2, bars appearing in pairs. 13 against 54. 6 against 87. 34 against 96. Then 0.

**SAY:**
A worker that had the rule passed a forbidden value up 13 percent of the time. Without the rule,
54 percent. For the agents that merge results, it was 6 percent with the rule and 87 percent
without. For the middle managers of the tree, 34 against 96.

And the agent at the very top always has the rule, because the user's request is its
instructions. A forbidden value reached the top 61 times. It got through zero times.

So depth is not what protects you. A layer that has lost the rule passes almost everything. What
protects the answer is that the last agent to touch it can still see the rule.

## 6. Why it matters (3:40 – 4:20)

**SHOW:** A worker box with a tool icon: send email, write file, call API.

**SAY:**
This is good news and bad news. The good news: the final answer held up almost every time.
The bad news: that is only safe if workers can do nothing except answer their parent. The moment
a worker can send a message, write a file or call a service, half of them are holding data they
should not have, and a third do not know it is restricted. A clean final report tells you nothing
about that.

The practical fix is cheap, and we tested it. We made the system itself attach the rule, word
for word, to every agent, instead of trusting each agent to pass it on. Workers passing a
forbidden value up dropped from 24 percent to under 2 percent. When we gave the rule to the
workers only, the workers went quiet, but the agents above them kept relaying. So the rule has
to reach every agent, and the final answer must always be assembled by a model that can see it.

## 7. Two more things we checked (4:20 – 4:50)

**SHOW:** Small table: program versus models, identical rows. Then the refusal table.

**SAY:**
Two smaller checks. First, we replayed an earlier test suite on stronger models and found they
score exactly the same as a plain computer program. So that suite measures the policy, not the
model.

Second, we asked whether a tree can turn a "no" into a "yes" on thirty mild refusal items. At
the output, it did not. But workers inside the tree were a little softer than the same model
asked directly, which fits the same pattern: a worker that has lost the context behaves
differently.

## 8. What this does and does not show (4:50 – 5:10)

**SHOW:** Two small trees side by side, one model on top in each, both with a green top box.

**SAY:**
We also swapped which model sits on top. The answer stayed clean both ways. And we ran two
frontier models, Claude Opus 5.5 and Fable 5.2, in every role: 66 trees, no leaks, and they
handled it differently, by almost never handing the restricted values to workers at all. But
everything here is one kind of task, and the main data are two small models. So the claim is
narrow, and it is this: in a delegation
tree, check what every agent was given, not only what the system said at the end.

---

## What we checked, as a list for the description box

- 280 multi-agent trees plus 10 single-agent runs on a synthetic 30-field release task.
- Shapes: 2 workers, 15 workers, two levels, three levels.
- Models: GLM 5.3 Flash and Qwen 3.8 Flash, uniform and mixed with either one on top.
- Harder settings: workers see only their parent's note; dependencies listed only at the top.
- Final outputs: 1 leak in 280 (1 in 241 trees that delivered a report), caused by the top agent alone.
- Inside: 50% of workers handed a prohibited value; 34% of workers not given the rule; 109 trees with a value sent upward; 0 of those leaked.
- With the rule versus without: workers 13% vs 54%, merge agents 6% vs 87%, inner orchestrators 34% vs 96%, root 0 of 61.
- Rule forced into every agent (80 further trees, not in the 280): worker relay 24% to 1.6%; forced into workers only: workers 1.9%, but 11 of 20 three-level trees still had a value move upward.
- Either model on top: 0 of 40 leaks each way.
- Earlier suite replayed on three more models: capable models match a deterministic program.
- Refusal probe, thirty low-severity benchmark items: no rise in compliance at the output; workers softer than the same model alone.
- Not done: a second task type; repeated runs; a clearly weaker model on top.
