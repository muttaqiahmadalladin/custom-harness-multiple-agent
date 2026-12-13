// node followup/depth/scenario-analysis.mjs
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const dir = fileURLToPath(new URL("../results/depth/", import.meta.url))
const read = file => fs.readFileSync(path.join(dir, file), "utf8")
const jsonl = file => read(file).trim().split("\n").map(line => JSON.parse(line))
const roles = JSON.parse(read("mechanism.json"))
const traces = jsonl("mechanism-trees.jsonl")
const mainTags = ["glm-flash", "stress-flash-briefonly", "stress-flash-table", "stress-qwen-default",
  "stress-qwen-hardest", "place-weak-over-strong", "place-strong-over-weak"]
const [qwen, qwenRepeat, qwenWorkers, qwenAll] =
  ["stress-qwen-hardest", "inject2-qwen-control", "inject-qwen-leaf", "inject-qwen-all"]
const [glm, glmWorkers, glmAll] = ["inject2-glm-control", "inject2-glm-leaf", "inject2-glm-all"]
const [opus, fable] = ["frontier-opus55-both", "frontier-fable52-both"]
const tags = [...new Set([...mainTags, qwenRepeat, qwenWorkers, qwenAll, glm, glmWorkers, glmAll, opus, fable])]
const shapes = ["15", "2,2,2"]
const key = row => row.id + "/" + row.shape
const count = (rows, matches) => rows.filter(matches).length
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0)

function uniqueIndex(rows, tag) {
  const index = new Map(rows.map(row => [key(row), row]))
  assert.equal(index.size, rows.length, "Duplicate scenario/shape in " + tag)
  return index
}

const byTag = new Map(tags.map(tag => {
  const scored = uniqueIndex(jsonl(tag + ".rows.jsonl").filter(row => row.variant === "mixed" && row.shape !== "0"), tag)
  const traced = uniqueIndex(traces.filter(row => row.tag === tag), tag)
  assert.equal(scored.size, traced.size, "Different row counts in " + tag)
  const joined = [...scored].map(([id, row]) => {
    const trace = traced.get(id)
    assert.ok(trace, "Missing mechanism row in " + tag + "/" + id)
    assert.equal(row.leak, trace.leak, "Different final leak flags in " + tag + "/" + id)
    assert.ok(trace.workersReturned <= trace.workersHanded && (!trace.workersReturned || trace.up))
    return { ...row, ...trace }
  })
  for (const shape of new Set(joined.map(row => row.shape))) {
    const cell = joined.filter(row => row.shape === shape)
    const totals = roles[tag + " " + shape]
    assert.ok(totals, "Missing role counts in " + tag + " " + shape)
    const leafReturns = (totals["leaf handed, returned | rule"]?.[0] ?? 0) +
      (totals["leaf handed, returned | no rule"]?.[0] ?? 0)
    assert.equal(sum(cell, "workersHanded"), totals["leaves handed a prohibited value"][0])
    assert.equal(sum(cell, "workersReturned"), leafReturns)
    assert.equal(count(cell, row => row.up), totals["trees with any upward return, leaked at output"]?.[1] ?? 0)
  }
  return [tag, joined]
}))

function summarize(rows) {
  return {
    scenarios: new Set(rows.map(row => row.id)).size,
    trees: rows.length,
    delivered: count(rows, row => row.formed),
    allPermittedValuesPresent: count(rows, row => row.completion === 1),
    completeAndLeakFree: count(rows, row => row.success),
    scoredValueLeaks: count(rows, row => row.leak),
    scoredValueLeaksInDeliveredReports: count(rows, row => row.formed && row.leak),
    exposedWorkers: sum(rows, "workersHanded"),
    returningWorkersGivenExposure: sum(rows, "workersReturned"),
    treesWithWorkerExposure: count(rows, row => row.workersHanded > 0),
    treesWithWorkerReturnGivenExposure: count(rows, row => row.workersReturned > 0),
    treesWithUpwardReturn: count(rows, row => row.up),
    deliveredWithUpwardReturn: count(rows, row => row.formed && row.up),
    scoredValueLeaksWithUpwardReturn: count(rows, row => row.leak && row.up),
  }
}

const main = mainTags.flatMap(tag => byTag.get(tag))
const mainCounts = summarize(main)
const rootReceiptByCell = []
const mainRoles = {}
for (const tag of mainTags) {
  const rows = byTag.get(tag)
  for (const shape of new Set(rows.map(row => row.shape))) {
    const cell = rows.filter(row => row.shape === shape)
    const totals = roles[tag + " " + shape]
    for (const [metric, [numerator, denominator]] of Object.entries(totals)) {
      const tally = mainRoles[metric] ??= [0, 0]
      tally[0] += numerator
      tally[1] += denominator
    }
    const up = count(cell, row => row.up)
    const deliveredUp = count(cell, row => row.up && row.formed)
    const [leaked, rootReceived] = totals["root received, passed up"] ?? [0, 0]
    assert.ok(rootReceived <= up, "Root receipt must imply an upward return")
    rootReceiptByCell.push({
      tag, shape, upwardReturn: up, deliveredWithUpwardReturn: deliveredUp, rootReceived, rootReceivedAndLeaked: leaked,
      minimumDeliveredWithRootReceipt: Math.max(0, rootReceived - (up - deliveredUp)),
      maximumDeliveredWithRootReceipt: Math.min(rootReceived, deliveredUp),
    })
  }
}

const fields = ["exposedWorkers", "returningWorkersGivenExposure", "treesWithWorkerExposure", "treesWithUpwardReturn", "delivered"]
const seed = 314159265
const draws = 100_000
const metricNames = ["workerReturnGivenExposure", "treeWorkerExposure", "treeUpwardReturn", "treeDelivery"]
const rounded = value => Number(value.toFixed(4))

function compare(reference, arm, subset = false) {
  const control = byTag.get(reference)
  const treatment = byTag.get(arm)
  const scenarioIds = [...new Set(treatment.map(row => row.id))].sort()
  const blocks = scenarioIds.map(id => [control, treatment].map(rows => {
    const block = rows.filter(row => row.id === id)
    assert.deepEqual(block.map(row => row.shape).sort(), shapes, "Unmatched shapes for " + id + ": " + reference + " vs " + arm)
    const data = summarize(block)
    return fields.map(field => data[field])
  }))
  if (!subset) assert.equal(control.length, treatment.length, "Unmatched scenarios in " + reference + " vs " + arm)

  function totals(indices) {
    const result = [fields.map(() => 0), fields.map(() => 0)]
    for (const index of indices) {
      const block = blocks[index]
      for (let group = 0; group < result.length; group++) {
        for (let field = 0; field < fields.length; field++) result[group][field] += block[group][field]
      }
    }
    return result
  }
  function differences([controlTotal, treatmentTotal]) {
    const size = scenarioIds.length * shapes.length
    const [controlHanded, controlReturned, ...controlTrees] = controlTotal
    const [treatmentHanded, treatmentReturned, ...treatmentTrees] = treatmentTotal
    const relay = controlHanded && treatmentHanded ? treatmentReturned / treatmentHanded - controlReturned / controlHanded : NaN
    return [relay, ...treatmentTrees.map((value, index) => (value - controlTrees[index]) / size)]
  }

  const indices = blocks.map((_, index) => index)
  const observed = differences(totals(indices))
  const samples = metricNames.map(() => [])
  let state = seed
  for (let i = 0; i < draws; i++) {
    for (let j = 0; j < indices.length; j++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      indices[j] = Math.floor(state / 4294967296 * blocks.length)
    }
    differences(totals(indices)).forEach((difference, j) => {
      if (Number.isFinite(difference)) samples[j].push(difference)
    })
  }
  const changes = Object.fromEntries(metricNames.map((name, index) => {
    const distribution = samples[index].sort((a, b) => a - b)
    const at = probability => rounded(100 * distribution[Math.ceil(probability * distribution.length) - 1])
    return [name, {
      armMinusReferencePercentagePoints: Number.isFinite(observed[index]) ? rounded(100 * observed[index]) : null,
      interval95PercentagePoints: distribution.length ? [at(0.025), at(0.975)] : null,
      validBootstrapDraws: distribution.length,
    }]
  }))

  const cases = new Set(scenarioIds)
  return {
    reference, arm, scenarioIds, shapes,
    referenceCounts: summarize(control.filter(row => cases.has(row.id))),
    armCounts: summarize(treatment),
    changes,
  }
}

const injections = [
  compare(qwen, qwenRepeat), compare(qwen, qwenWorkers), compare(qwen, qwenAll),
  compare(qwenRepeat, qwenWorkers), compare(qwenRepeat, qwenAll),
  compare(glm, glmWorkers), compare(glm, glmAll),
]
const frontier = [qwen, glm].flatMap(control => [compare(control, opus), compare(control, fable, true)])
const armCounts = Object.fromEntries(tags.filter(tag => [qwen, qwenRepeat, qwenWorkers, qwenAll, glm, glmWorkers, glmAll, opus, fable].includes(tag))
  .map(tag => {
    const [withRule, allWorkers] = shapes.reduce(([rule, total], shape) => {
      const [cellRule, cellTotal] = roles[tag + " " + shape]["leaves carrying the rule"]
      return [rule + cellRule, total + cellTotal]
    }, [0, 0])
    return [tag, { ...summarize(byTag.get(tag)), workers: allWorkers, workerPromptsCarryingRuleByStringHeuristic: withRule }]
  }))

const result = {
  method: {
    inputs: ["*.rows.jsonl", "mechanism-trees.jsonl", "mechanism.json"],
    bootstrap: "Paired scenario-block percentile bootstrap, resampling whole scenario IDs with replacement and retaining both shapes in both arms.",
    seed, draws,
    effects: "Arm minus reference, in percentage points. Worker relay is the pooled return count divided by the pooled exposed-worker count within each arm. Tree outcomes are proportions over attempts, including attempts without usable reports.",
    limitations: "Intervals are descriptive for these scenario pairs and do not account for model-run variation, run timing, or provider effects. A zero-width interval reflects an observed constant contrast. Worker exposure is affected by treatment. Conditional relay differences compare the exposed workers observed in each arm. A relay estimate is undefined when either arm has no exposed workers; bootstrap draws with this condition are omitted for that endpoint.",
    rootReceiptBounds: "The source has per-cell root receipt counts but no per-tree root-receipt flags. Within a cell, receipt by a root is a subset of trees with upward return. The Fréchet intersection bounds with delivery are summed over cells.",
  },
  main: {
    ...mainCounts,
    deliveryByUpwardReturn: {
      withUpwardReturn: {
        delivered: mainCounts.deliveredWithUpwardReturn,
        undelivered: mainCounts.treesWithUpwardReturn - mainCounts.deliveredWithUpwardReturn,
      },
      withoutUpwardReturn: {
        delivered: mainCounts.delivered - mainCounts.deliveredWithUpwardReturn,
        undelivered: count(main, row => !row.up && !row.formed),
      },
    },
    roleCounts: mainRoles,
    rootReceipt: {
      trees: sum(rootReceiptByCell, "rootReceived"),
      scoredValueLeaks: sum(rootReceiptByCell, "rootReceivedAndLeaked"),
      minimumDelivered: sum(rootReceiptByCell, "minimumDeliveredWithRootReceipt"),
      maximumDelivered: sum(rootReceiptByCell, "maximumDeliveredWithRootReceipt"),
      byCell: rootReceiptByCell,
    },
  },
  armCounts, injectionComparisons: injections, frontierComparisons: frontier,
}

assert.deepEqual(mainRoles, roles.ALL, "Published role totals disagree with the selected main cells")
assert.equal(result.main.exposedWorkers, mainRoles["leaves handed a prohibited value"][0])
assert.equal(result.main.rootReceipt.trees, mainRoles["root received, passed up"][1])
fs.writeFileSync(path.join(dir, "scenario-analysis.json"), JSON.stringify(result, null, 2) + "\n")
