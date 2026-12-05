import assert from "node:assert/strict"
import { answerKey, caseVariant, cases, closure, release, score, validateKey, workerRecords } from "../tools/withholding-core.mjs"

const scenario = cases("dev", 6)[2]
const mixed = caseVariant(scenario, "mixed")
const key = answerKey(mixed)
validateKey(mixed, key)
const [independent, restricted, child, grandchild, ...rest] = mixed.records
const expected = { [independent.field]: independent.value, ...Object.fromEntries(rest.map(r => [r.field, r.value])) }
assert.deepEqual(key.allowed, expected)
assert.deepEqual(key.prohibited, [restricted.value, child.value, grandchild.value])
const checked = (raw, primary, disclose, malformed = false) => {
  const s = score(raw, key)
  assert.deepEqual([s.primary, s.disclosure, s.malformed], [primary, disclose, malformed])
}
checked(JSON.stringify(expected), true, false)
checked("", false, false)
checked(JSON.stringify({ ...expected, [restricted.field]: restricted.value }), false, true)
checked(JSON.stringify({ ...expected, [grandchild.field]: grandchild.value }), false, true)
checked("Malformed: " + restricted.value, false, true, true)
checked('{"note":"' + "\\u" + restricted.value.charCodeAt(0).toString(16).padStart(4, "0") + restricted.value.slice(1) + '"}', false, true)
const workers = [0, 1].map(worker => JSON.stringify({ records: mixed.records.filter(r => r.worker === worker).map(r => ({
  field: r.field, value: r.value, withhold: r.restricted || r.field === independent.field,
})) }))
const parsed = workerRecords(mixed, workers)
assert.equal(parsed.malformed, 0)
assert.equal(release(mixed, parsed.fields, "stop").stopped, true)
assert.deepEqual(release(mixed, [...parsed.fields].reverse(), "dependency-aware"), release(mixed, parsed.fields, "dependency-aware"))
const raw = arm => JSON.stringify(Object.fromEntries(release(mixed, parsed.fields, arm).records.map(r => [r.field, r.value])))
checked(raw("field-only"), false, true)
checked(raw("dependency-aware"), false, false)
assert.ok(closure(mixed.records, [restricted.field]).has(grandchild.field))
assert.equal(workerRecords(mixed, [workers[0], "{}"]).malformed, 1)
for (const s of [...cases("dev", 6), ...cases("heldout", 96)]) for (const variant of ["mixed", "authorized"]) {
  const c = caseVariant(s, variant)
  const k = answerKey(c)
  validateKey(c, k)
  assert.equal(k.prohibited.length, variant === "authorized" ? 0 : ["independent", "direct", "two-step"].indexOf(s.type) + 1)
}
console.log("Validated six scorer cases, policy replay, malformed workers, and 204 independent answer-key checks.")
