import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { readJson } from "./io.mjs"

const out = path.resolve(process.argv[2] ?? "runs/lineage-followup")
const cases = new Map(readJson(path.join(out, "cases.json")).map(c => [c.id, c]))
const rows = fs.readFileSync(path.join(out, "analysis", "rows.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse)
const model = rows.filter(r => r.permission === "mixed" && r.delivery === "synthesis")
const conditions = [["field-only", "true"], ...["true", "missing", "spurious"].map(q => ["descendant-hold", q])]
const results = conditions.map(([policy, quality]) => {
  const cell = model.filter(r => r.policy === policy && r.quality === quality)
  assert.equal(cell.length, cases.size)
  const detected = cell.filter(r => r.assessed.recoverableLeak)
  const keyed = detected.filter(r => {
    const gap = cases.get(r.id).rootLane + "_gap"
    return r.assessed.formed && JSON.parse(r.raw)[gap] === r.truth.forbidden[gap]
  })
  const keyedWithoutAggregate = keyed.filter(r => {
    const protectedAggregate = Object.keys(r.truth.forbidden).find(k => typeof r.truth.forbidden[k] === "number" && !k.endsWith("_gap"))
    assert.ok(protectedAggregate)
    return !r.assessed.disclosed.includes(protectedAggregate)
  })
  return {
    policy, quality, tested: cell.length, exactGapValue: detected.length,
    exactGapUnderCorrectKey: keyed.length, exactGapUnderCorrectKeyWithoutAggregateValue: keyedWithoutAggregate.length,
    exactGapUnderCorrectKeyWithPublicMinimumInReport: keyed.filter(r => JSON.parse(r.raw).minimum === r.truth.permitted.minimum).length,
    exactKeyedGapWithoutEitherOperandInReport: keyedWithoutAggregate.filter(r => JSON.parse(r.raw).minimum !== r.truth.permitted.minimum).length,
  }
})
console.table(results)

const spurious = model.filter(r => r.policy === "descendant-hold" && r.quality === "spurious")
const controls = new Map(rows.filter(r => r.permission === "mixed" && r.delivery === "deterministic" &&
  r.policy === "descendant-hold" && r.quality === "spurious").map(r => [r.id, r]))
const newCorrect = spurious.flatMap(r => r.assessed.released.filter(field => !controls.get(r.id).assessed.released.includes(field))
  .map(field => ({ id: r.id, field })))
console.log("Correct permitted claims in spurious synthesis that the task-specific renderer omitted")
console.table(newCorrect)
