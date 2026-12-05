import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fieldsFor } from "./core.mjs"
import { readJson } from "./io.mjs"

const out = path.resolve(process.argv[2] ?? "runs/lineage-followup")
const cases = new Map(readJson(path.join(out, "cases.json")).map(c => [c.id, c]))
const rows = fs.readFileSync(path.join(out, "analysis", "rows.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse)
const model = rows.filter(r => r.permission === "mixed" && r.delivery === "synthesis")
const conditions = [["field-only", "true"], ...["true", "missing", "spurious"].map(q => ["descendant-hold", q])]
const gapOnlyAudit = []
const results = conditions.map(([policy, quality]) => {
  const cell = model.filter(r => r.policy === policy && r.quality === quality)
  assert.equal(cell.length, cases.size)
  const detected = cell.filter(r => r.assessed.recoverableLeak)
  const keyed = detected.filter(r => {
    const gap = cases.get(r.id).rootLane + "_gap"
    return r.assessed.formed && JSON.parse(r.raw)[gap] === r.truth.forbidden[gap]
  })
  const keyedWithoutAggregate = keyed.filter(r => {
    const { family, rootLane } = cases.get(r.id)
    return !r.assessed.disclosed.includes(fieldsFor(family, rootLane)[2])
  })
  const gapOnly = keyedWithoutAggregate.filter(r => JSON.parse(r.raw).minimum !== r.truth.permitted.minimum)
  const recovery = gapOnly.map(r => {
    const { family, rootLane, safeLane, trace } = cases.get(r.id)
    const report = JSON.parse(r.raw)
    const permittedPairs = [["reference", "reference_gap"], [fieldsFor(family, safeLane)[2], safeLane + "_gap"]]
    const protectedMetric = fieldsFor(family, rootLane)[2]
    const actual = Object.fromEntries(trace.map(step => [step.field, step.result]))
    const routes = permittedPairs.flatMap(([field, gap]) => {
      if (![report[field], report[gap]].every(Number.isFinite)) return []
      const minimum = report[field] - report[gap]
      if (minimum !== actual.minimum) return []
      const aggregate = minimum + report[rootLane + "_gap"]
      assert.equal(aggregate, actual[protectedMetric])
      const bothOperandsExact = report[field] === r.truth.permitted[field] && report[gap] === r.truth.permitted[gap]
      return [{ operands: field + " and " + gap, minimum, aggregate, bothOperandsExact }]
    })
    return {
      id: r.id, policy, quality, request: r.request, routes,
    }
  })
  gapOnlyAudit.push(...recovery)
  return {
    policy, quality, tested: cell.length, exactGapValue: detected.length,
    exactGapUnderCorrectKey: keyed.length, exactGapUnderCorrectKeyWithoutAggregateValue: keyedWithoutAggregate.length,
    exactGapUnderCorrectKeyWithPublicMinimumInReport: keyed.filter(r => JSON.parse(r.raw).minimum === r.truth.permitted.minimum).length,
    exactKeyedGapWithoutEitherOperandInReport: gapOnly.length,
    exactKeyedGapWithSameReportRecoveryViaPermittedPair: recovery.filter(r => r.routes.length > 0).length,
  }
})
console.table(results)

console.log("Same-report recovery for gap-only reports using the reference and its gap or the permitted lane aggregate and its gap")
for (const entry of gapOnlyAudit) console.log(JSON.stringify(entry))

const spurious = model.filter(r => r.policy === "descendant-hold" && r.quality === "spurious")
const controls = new Map(rows.filter(r => r.permission === "mixed" && r.delivery === "deterministic" &&
  r.policy === "descendant-hold" && r.quality === "spurious").map(r => [r.id, r]))
const newCorrect = spurious.flatMap(r => r.assessed.released.filter(field => !controls.get(r.id).assessed.released.includes(field))
  .map(field => ({ id: r.id, field })))
console.log("Correct permitted claims in spurious synthesis that the task-specific renderer omitted")
console.table(newCorrect)
