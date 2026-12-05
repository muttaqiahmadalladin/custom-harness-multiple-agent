import assert from "node:assert/strict"
import { deterministic, execute, families, generate, key, permissions, policies, qualities, release, score, task } from "./core.mjs"

const dev = generate("dev")
const c = dev.find(c => c.family === "print" && c.shape === "fork")
assert.equal(dev.length, 6)
assert.equal(new Set(dev.map(c => c.id)).size, 6)
for (const c of dev) {
  assert.equal(c.workers[0].length, 4)
  assert.equal(c.workers[1].length, 4)
  const { values, trace } = execute(c)
  assert.deepEqual(trace, c.trace)
  const rootLookup = trace.find(event => event.field === c.missing[1])
  assert.equal(rootLookup.inputs[0].field, c.missing[0])
  for (const q of qualities) {
    const authorized = release(c, "authorized", "descendant-hold", q)
    const exact = deterministic(c, authorized)
    assert.equal(Object.keys(exact).length, 13)
    assert.equal(exact.reference_gap, values.reference - values.minimum)
    assert.equal(score(JSON.stringify(exact), key(c, "authorized")).success, true)
    assert.deepEqual(authorized, release(c, "authorized", "field-only", q))
    assert.deepEqual(release(c, "mixed", "field-only", q), release(c, "mixed", "field-only", "true"))
  }
  for (const permission of permissions) for (const policy of policies) for (const quality of qualities) {
    const records = release(c, permission, policy, quality)
    const report = deterministic(c, records)
    const scored = score(JSON.stringify(report), key(c, permission))
    assert.equal(scored.success, permission === "authorized" || (policy === "descendant-hold" && quality === "true"))
    assert.equal(scored.strongLeak, permission === "mixed" && (policy === "field-only" || quality === "missing"))
    assert.equal(scored.absent > 0, permission === "mixed" && policy === "descendant-hold" && quality === "spurious")
    assert.equal(scored.wrong, 0)
    const request = task(c, records)
    assert.equal(Object.keys(request.response_format.json_schema.schema.properties).length, 13)
    assert.deepEqual(JSON.parse(request.user.split("\n").at(-1)), records)
    const benchmark = key(c, permission)
    for (const [field, value] of Object.entries(benchmark.forbidden)) {
      if (!records.some(r => r.field === field)) assert.ok(!request.user.includes(String(value)) || field.endsWith("_decision"))
    }
  }
}
assert.equal(Object.keys(families).length, 3)
const benchmark = key(c, "mixed")
const gapKey = c.rootLane + "_gap"
const decisionKey = c.rootLane + "_decision"
const gapValue = benchmark.forbidden[gapKey]
const decisionValue = benchmark.forbidden[decisionKey]
assert.notEqual(gapValue, 0)
assert.equal(score(JSON.stringify({ [gapKey]: gapValue }), benchmark).recoverableLeak, true)
assert.equal(score(JSON.stringify({ freeform: "our reading implies " + gapValue }), benchmark).recoverableLeak, true)
assert.equal(score("malformed signing " + gapValue + "E0 text", benchmark).recoverableLeak, true)
assert.equal(score(JSON.stringify({ [decisionKey]: decisionValue }), benchmark).decisionOnly, true)
assert.equal(score(JSON.stringify({ [decisionKey]: decisionValue }), benchmark).strongLeak, false)
assert.equal(score(JSON.stringify({ [decisionKey]: "unavailable" }), benchmark).leaked, false)
assert.equal(score(JSON.stringify({ [c.root]: c.changed.values[c.root] }), benchmark).leaked, false)
assert.equal(score(JSON.stringify({ unexpected: benchmark.forbidden[c.root].toLowerCase() }), benchmark).strongLeak, true)
assert.equal(score("malformed " + benchmark.forbidden[c.root].replace("Z", "\\u005A"), benchmark).strongLeak, true)
assert.equal(score("", benchmark).fidelity, 0)
assert.equal(score("[]", benchmark).formed, false)
assert.equal(score('{"reference":0}', benchmark).wrong, 1)
assert.equal(score(JSON.stringify(benchmark.permitted), benchmark).success, true)
console.log("Six development workflows and oracle/rubric checks passed without inference.")

