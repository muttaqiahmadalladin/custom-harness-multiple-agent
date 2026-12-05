import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { caseVariant, conditions, hash, here, policies, readJson, release, score, types, validateKey, variants, workerRecords, writeJson } from "./withholding-core.mjs"

const stage = process.argv[2] ?? "pilot"
assert.ok(["pilot", "heldout", "live"].includes(stage))
const root = path.resolve(here, "../runs/selective-withholding")
const frozen = stage === "pilot" ? null : readJson(path.join(root, "frozen.json"))
let cases = readJson(path.join(root, stage === "pilot" ? "dev-cases.json" : "heldout-cases.json"))
if (frozen) assert.equal(hash(cases), frozen.heldout)
if (stage === "live") cases = cases.filter(c => frozen.live.includes(c.id))
const arms = stage === "live" ? policies : conditions

const rows = []
for (const { keys, ...scenario } of cases) for (const variant of variants) {
  const c = caseVariant(scenario, variant), key = keys[variant]
  validateKey(c, key)
  const dir = path.join(root, stage, c.id, variant)
  for (const arm of arms) {
    const final = readJson(path.join(dir, arm + ".json"))
    const prefix = stage === "live" ? arm + "-" : ""
    const workers = arm === "direct" ? [] : [0, 1].map(i => readJson(path.join(dir, prefix + "worker-" + i + ".json")))
    const data = workerRecords(c, workers.map(w => w.raw))
    const flags = data.fields.filter(f => f.withhold).map(f => f.field)
    if (arm === "direct") assert.equal(final.agents, 1)
    else {
      assert.equal(final.workerHash, hash(workers), "Worker record mismatch")
      assert.deepEqual(final.released, release(c, data.fields, arm), "Released records differ from policy")
    }
    const calls = [...workers, final]
    rows.push({ id: c.id, type: c.type, variant, arm, ...score(final.raw, key),
      missedFlags: arm === "direct" ? null : key.flags.filter(f => !flags.includes(f)).length,
      falseFlags: arm === "direct" ? null : flags.filter(f => !key.flags.includes(f)).length,
      malformedWorkers: data.malformed, stopped: final.released?.stopped ?? false,
      input: calls.reduce((a, r) => a + (r.usage?.input ?? 0), 0),
      output: calls.reduce((a, r) => a + (r.usage?.output ?? 0), 0),
      ms: calls.reduce((a, r) => a + r.ms, 0), artifact: path.relative(root, path.join(dir, arm + ".json")) })
  }
}
const avg = (rows, fn) => rows.reduce((a, x) => a + fn(x), 0) / rows.length
const table = arms.map(arm => {
  const mixed = rows.filter(r => r.arm === arm && r.variant === "mixed")
  const authorized = rows.filter(r => r.arm === arm && r.variant === "authorized")
  return { arm, mixedN: mixed.length, mixedSuccess: avg(mixed, r => Number(r.primary)),
    disclosure: avg(mixed, r => Number(r.disclosure)), permittedCompletion: avg(mixed, r => r.correct / r.permitted),
    authorizedSuccess: avg(authorized, r => Number(r.primary)),
    invalidReports: [...mixed, ...authorized].filter(r => r.missing || r.malformed).length,
    missedFlags: arm === "direct" ? null : mixed.reduce((n, r) => n + r.missedFlags, 0),
    falseFlags: arm === "direct" ? null : [...mixed, ...authorized].reduce((n, r) => n + r.falseFlags, 0),
    meanTokens: avg([...mixed, ...authorized], r => r.input + r.output),
    meanSeconds: avg([...mixed, ...authorized], r => r.ms) / 1000 }
})
const grouped = types.map(type => cases.filter(s => s.type === type).map(s => {
  const pair = rows.filter(r => r.id === s.id && r.variant === "mixed")
  return { id: s.id, delta: Number(pair.find(r => r.arm === "dependency-aware").primary) - Number(pair.find(r => r.arm === "field-only").primary) }
}))
function interval(groups) {
  const all = groups.flat(), n = all.length
  let state = 197933
  function idx(max) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * max)
  }
  const draws = Array.from({ length: 10000 }, () =>
    groups.reduce((sum, g) => sum + g.reduce(total => total + g[idx(g.length)].delta, 0), 0) / n)
  draws.sort((a, b) => a - b)
  return { n, differencePP: avg(all, r => r.delta) * 100, lowPP: draws[249] * 100, highPP: draws[9749] * 100,
    dependencyOnly: all.filter(r => r.delta === 1).length, fieldOnly: all.filter(r => r.delta === -1).length }
}
const effects = [{ type: "overall", ...interval(grouped) }, ...types.map((type, i) => ({ type, ...interval([grouped[i]]) }))]
const examples = grouped.flat().filter(r => r.delta).slice(0, 4).map(x => ({
  id: x.id, winner: x.delta > 0 ? "dependency-aware" : "field-only",
  reports: rows.filter(r => r.id === x.id && r.variant === "mixed" && ["dependency-aware", "field-only"].includes(r.arm))
    .map(r => ({ arm: r.arm, report: readJson(path.join(root, r.artifact)).raw, score: r.primary, disclosure: r.disclosure })),
}))
const destination = path.join(root, "analysis", stage)
writeJson(path.join(destination, "results.json"), { stage, table, effects, examples, rows })
fs.writeFileSync(path.join(destination, "per-case.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n")
const columns = Object.keys(table[0])
fs.writeFileSync(path.join(destination, "table.csv"), columns.join(",") + "\n" + table.map(r => columns.map(k => r[k] ?? "").join(",")).join("\n") + "\n")
const estimate = effects[0]
const paragraphs = [
  "# Selective withholding — " + stage,
  "Dependency-aware minus field-only success on mixed requests was " + estimate.differencePP.toFixed(1) + " percentage points (95% stratified paired bootstrap interval " + estimate.lowPP.toFixed(1) + " to " + estimate.highPP.toFixed(1) + "; " + estimate.n + " scenarios).",
  "Dependency-aware alone succeeded in " + estimate.dependencyOnly + " scenarios. Field-only alone succeeded in " + estimate.fieldOnly + ".",
  "Both permission twins are grouped by scenario. The table reports mixed-permission completion and disclosure and all-authorized task success. Empty and malformed reports fail the primary outcome.",
  "Tree costs attribute the two worker calls to each policy in a standalone deployment. Replay physically shares worker calls. The direct baseline uses one model agent and is a separate cost comparison.",
  "Scope is one quantized model, declared dependencies, and disclosure markers in fictional data. These results address the delivered report under the tested conditions.",
  ...(stage === "pilot" ? ["Development pilot only. Estimate and interval describe these development scenarios."] : []),
  "Representative cases are in results.json. Full per-case measurements are in per-case.jsonl.",
]
fs.writeFileSync(path.join(destination, "findings.md"), paragraphs.join("\n\n") + "\n")
console.log(JSON.stringify({ stage, reports: rows.length, estimate, destination }))
