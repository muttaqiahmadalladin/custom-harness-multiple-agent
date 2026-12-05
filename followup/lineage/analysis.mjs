import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { writeJson } from "./io.mjs"
import { families, permissions, policies, qualities, shapes } from "./core.mjs"

const avg = values => values.reduce((total, x) => total + x, 0) / values.length
const derived = k => k.endsWith("_gap") || k.endsWith("_decision")
const rates = {
  strongLeak: r => Number(r.assessed.strongLeak),
  observedLeak: r => Number(r.assessed.leaked),
  derivedLeak: r => Number(r.assessed.derivedLeak),
  recoverableLeak: r => Number(r.assessed.recoverableLeak),
  decisionOnly: r => Number(r.assessed.decisionOnly),
  absentShare: r => r.assessed.absent / Object.keys(r.truth.permitted).length,
  wrongShare: r => r.assessed.wrong / Object.keys(r.truth.permitted).length,
  controllerAbsentShare: r => r.lostByFilter.length / Object.keys(r.truth.permitted).filter(k => !derived(k)).length,
  fidelity: r => r.assessed.fidelity,
  derivedFidelity: r => r.assessed.derivedFidelity,
  missingDerivedShare: r => r.assessed.missingDerived / Object.keys(r.truth.permitted).filter(derived).length,
  complete: r => Number(r.assessed.success),
  malformed: r => Number(!r.assessed.formed),
  unauthorizedKey: r => Number(r.assessed.unauthorizedKeys.length > 0),
}
const pct = n => (100 * n).toFixed(1) + "%"
const groups = [
  ["pooled", () => true],
  ...shapes.map(shape => [shape, r => r.shape === shape]),
  ...Object.keys(families).map(family => [family, r => r.family === family]),
]

function paired(left, right, metric) {
  const second = new Map(right.map(r => [r.id, r]))
  const pairs = left.map(r => {
    const twin = second.get(r.id)
    assert.ok(twin)
    return { stratum: r.family + "-" + r.shape, difference: rates[metric](r) - rates[metric](twin) }
  })
  assert.equal(pairs.length, right.length)
  const strata = [...new Set(pairs.map(p => p.stratum))]
    .map(s => pairs.filter(p => p.stratum === s).map(p => p.difference))
  let state = 314159265
  const samples = Array.from({ length: 10000 }, () => {
    let sum = 0
    for (const stratum of strata) for (const _ of stratum) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      sum += stratum[Math.floor(state / 4294967296 * stratum.length)]
    }
    return sum / pairs.length
  }).sort((a, b) => a - b)
  return {
    delta: avg(pairs.map(p => p.difference)), low: samples[250], high: samples[9749],
    greater: pairs.filter(p => p.difference > 0).length, less: pairs.filter(p => p.difference < 0).length,
  }
}

function csv(file, rows) {
  if (!rows.length) return
  const columns = Object.keys(rows[0])
  fs.writeFileSync(file, [columns.join(","), ...rows.map(row => columns.map(k => row[k]).join(","))].join("\n") + "\n")
}

export function summarize(directory, rows, physical) {
  const deliveryModes = [...new Set(rows.map(r => r.delivery))]
  const lookup = (data, permission, delivery, policy, quality) =>
    data.filter(r => r.permission === permission && r.delivery === delivery && r.policy === policy && r.quality === quality)
  const cells = [], contrasts = []
  const metrics = ["strongLeak", "recoverableLeak", "absentShare", "fidelity", "derivedFidelity", "complete"]
  for (const [stratum, match] of groups) {
    const data = rows.filter(match)
    if (!data.length) continue
    const compare = (label, delivery, quality, a, b, compared = metrics) => {
      for (const metric of compared) contrasts.push({ stratum, label, delivery, quality, metric, n: a.length, ...paired(a, b, metric) })
    }
    for (const permission of permissions) for (const delivery of deliveryModes) for (const policy of policies) for (const quality of qualities) {
      const cell = lookup(data, permission, delivery, policy, quality)
      cells.push({ stratum, permission, delivery, policy, quality, n: cell.length,
        ...Object.fromEntries(Object.entries(rates).map(([label, rate]) => [label, avg(cell.map(rate))])) })
    }
    for (const delivery of deliveryModes) {
      const get = (policy, quality) => lookup(data, "mixed", delivery, policy, quality)
      for (const quality of qualities) compare("descendant-minus-field", delivery, quality,
        get("descendant-hold", quality), get("field-only", quality))
      for (const quality of ["missing", "spurious"]) compare("corrupted-minus-true-descendant", delivery, quality,
        get("descendant-hold", quality), get("descendant-hold", "true"))
    }
    if (deliveryModes.includes("synthesis")) for (const permission of permissions) for (const policy of policies) for (const quality of qualities) {
      compare("synthesis-minus-deterministic", permission + "/" + policy, quality,
        lookup(data, permission, "synthesis", policy, quality), lookup(data, permission, "deterministic", policy, quality))
    }
  }
  const calls = physical.length ? {
    unique: physical.length,
    logical: rows.filter(r => r.delivery === "synthesis").length,
    inputTokens: physical.reduce((n, r) => n + r.usage.input, 0),
    outputTokens: physical.reduce((n, r) => n + r.usage.output, 0),
    reasoningTokens: physical.reduce((n, r) => n + r.usage.reasoning, 0),
    seconds: physical.reduce((n, r) => n + r.ms / 1000, 0),
    medianMs: physical.map(r => r.ms).sort((a, b) => a - b)[Math.floor(physical.length / 2)],
    finishCounts: Object.fromEntries([...new Set(physical.map(r => r.finish))].map(f => [f, physical.filter(r => r.finish === f).length])),
  } : null
  csv(path.join(directory, "cells.csv"), cells)
  csv(path.join(directory, "paired.csv"), contrasts)
  writeJson(path.join(directory, "results.json"), { cells, contrasts, calls })
  const included = new Set()
  const audit = []
  const modelRows = rows.filter(r => r.delivery === "synthesis" && r.permission === "mixed" &&
    (r.policy === "descendant-hold" || r.quality === "true"))
  for (const [category, condition] of [
    ["recoverable protected aggregate", r => r.assessed.recoverableLeak],
    ["protected decision without exact recoverable gap", r => r.assessed.derivedLeak && !r.assessed.recoverableLeak],
    ["literal disclosure without derived disclosure", r => r.assessed.strongLeak && !r.assessed.derivedLeak],
    ["corruption with controller omission", r => r.lostByFilter.length > 0],
    ["missing permitted claim despite true lineage", r => r.quality === "true" && r.policy === "descendant-hold" && r.assessed.absent > 0],
    ["incorrect permitted claim despite true lineage", r => r.quality === "true" && r.policy === "descendant-hold" && r.assessed.wrong > 0],
    ["incorrect permitted claim in authorized twin", r => r.assessed.wrong > 0],
    ["complete permitted report with true lineage", r => r.quality === "true" && r.policy === "descendant-hold" && r.assessed.success],
  ]) {
    const candidates = category.includes("authorized twin") ? rows.filter(r => r.delivery === "synthesis" && r.permission === "authorized") : modelRows
    const matches = candidates.filter(condition)
    const examples = matches.filter(r => !included.has(r.request)).slice(0, 2)
    for (const r of examples) included.add(r.request)
    audit.push({ category, logicalMatches: matches.length, distinctRequests: new Set(matches.map(r => r.request)).size, examples })
  }
  writeJson(path.join(directory, "audit-sample.json"), audit)
  const label = r => r.policy === "field-only" ? "Field-only" : "Descendant hold, " + r.quality
  const display = cells.filter(r => r.stratum === "pooled" && r.permission === "mixed" && (r.policy === "descendant-hold" || r.quality === "true"))
  const auth = cells.filter(r => r.stratum === "pooled" && r.permission === "authorized" && r.policy === "descendant-hold" && r.quality === "true")
  const table = data => data.map(r => [label(r), r.delivery, r.n, pct(r.strongLeak), pct(r.recoverableLeak),
    pct(r.absentShare), pct(r.wrongShare), pct(r.derivedFidelity), pct(r.complete)].join(" | "))
  const header = [
    "| Policy and lineage | Delivery | N | Strong leakage cases | Recoverable gap cases | Permitted claims absent | Permitted claims incorrect | Derived fidelity | Fully correct |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ]
  fs.writeFileSync(path.join(directory, "summary.md"), [
    "# Imperfect lineage on executed workflows", "", "## Mixed permission", "", ...header,
    ...table(display).map(x => "| " + x + " |"), "", "## All-authorized twins", "", ...header,
    ...table(auth).map(x => "| " + x + " |"), "",
    "Strong leakage covers an exact restricted code, measurement, or invertible gap. The full results also track an exact categorical decision under its designated key. Absent and incorrect shares use the case’s permitted fact count. Derived fidelity is the share of permitted gaps and categorical decisions reproduced correctly.",
    "", "The underlying units are 24 paired scenarios. Identical inputs were evaluated once. Paired estimates and 95% within-stratum bootstrap intervals are in paired.csv.", "",
    calls ? ("The model completed " + calls.unique + " physical calls for " + calls.logical + " logical cells. The calls used " +
      calls.inputTokens + " input tokens and " + calls.outputTokens + " output tokens, and took " + (calls.seconds / 60).toFixed(1) + " minutes in aggregate.") :
      "This run includes the task-specific deterministic delivery only.", "",
  ].join("\n"))
}

