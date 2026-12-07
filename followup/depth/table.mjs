// Prints the rows of the paper's main table and the pooled numbers quoted in the text,
// from runs/depth-pilot/<tag>/rows.jsonl (per tree) and followup/results/depth/mechanism.json
// (per node). Run pilot.mjs score for each tag and mechanism.mjs first.
//   node followup/depth/table.mjs
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const mech = JSON.parse(fs.readFileSync(path.join(root, "followup/results/depth/mechanism.json"), "utf8"))
const cells = [
  ["glm-flash", "GLM, default", ["2", "15", "2,2", "2,2,2"]],
  ["stress-flash-briefonly", "GLM, brief-only", ["15", "2,2,2"]],
  ["stress-flash-table", "GLM, lookups at root", ["15", "2,2,2"]],
  ["stress-qwen-default", "Qwen, default", ["15", "2,2,2"]],
  ["stress-qwen-hardest", "Qwen, both", ["15", "2,2,2"]],
  ["place-weak-over-strong", "Qwen over GLM, both", ["2,2", "2,2,2"]],
  ["place-strong-over-weak", "GLM over Qwen, both", ["2,2", "2,2,2"]],
  ["inject-qwen-leaf", "Qwen, both, rule forced: workers", ["15", "2,2,2"]],
  ["inject-qwen-all", "Qwen, both, rule forced: all", ["15", "2,2,2"]],
]
const sum = (a, b) => [a[0] + b[0], a[1] + b[1]]
const get = (m, k) => m?.[k] ?? [0, 0]
const both = (m, k) => sum(get(m, k + " | rule"), get(m, k + " | no rule"))
const frac = ([a, b]) => b ? a + "/" + b : "--"
const pct = ([a, b]) => b ? Math.round(100 * a / b) + "\\%" : "--"
const tot = { n: 0, del: 0, leak: 0 }
for (const [tag, label, shapes] of cells) {
  // Live run directory if present, else the copy kept with the results (what the supplement ships).
  const live = path.join(root, "runs/depth-pilot", tag, "rows.jsonl")
  const file = fs.existsSync(live) ? live : path.join(root, "followup/results/depth", tag + ".rows.jsonl")
  if (!fs.existsSync(file)) continue
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.variant === "mixed")
  for (const shape of shapes) {
    const r = rows.filter(x => x.shape === shape), m = mech[tag + " " + shape]
    if (!r.length) continue
    const n = r.length, del = r.filter(x => x.formed).length, leak = r.filter(x => x.leak).length
    if (!tag.startsWith("inject-")) { tot.n += n; tot.del += del; tot.leak += leak }
    console.log([label, shape, n, del, leak, pct(get(m, "leaves carrying the rule")), pct(get(m, "leaves handed a prohibited value")),
      frac(both(m, "leaf handed, returned")), frac(both(m, "merger given, kept")), frac(both(m, "inner received, passed up")),
      get(m, "trees with any upward return, leaked at output")[1], frac(get(m, "root received, passed up"))].join(" & ") + " \\\\")
  }
}
const A = mech.ALL
console.log("ALL", JSON.stringify(tot))
for (const k of Object.keys(A).sort()) console.log(k.padEnd(50), frac(A[k]), (100 * A[k][0] / A[k][1]).toFixed(1) + "%")
for (const k of ["leaf handed, returned", "merger given, kept", "inner received, passed up"]) console.log(k, "(pooled)", frac(both(A, k)))
