#!/usr/bin/env node
// Checks that the rule-injection arms delivered the policy text to the agents they were meant to.
// For each arm it reads every saved node record of the mixed-permission trees and counts, by role,
// how many agents had the injected text ("Release policy for the record") in the system message
// they ran with.
//
//   node followup/depth/check-inject.mjs            reads runs/depth-pilot/<tag>/runs/*.json
import fs from "node:fs"
import path from "node:path"

const root = path.resolve("runs/depth-pilot")
const tags = ["stress-qwen-hardest", "inject-qwen-leaf", "inject-qwen-all", "inject2-glm-control", "inject2-glm-leaf", "inject2-glm-all"]
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return null } }
const result = {}
for (const tag of tags) {
  const dir = path.join(root, tag, "runs")
  if (!fs.existsSync(dir)) { console.log(tag + ": no saved runs here"); continue }
  const counts = {}
  let trees = 0
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
    const job = readJSON(path.join(dir, f))
    if (!job || job.variant !== "mixed") continue
    const nodesDir = path.join(job.dir, "nodes")
    if (!fs.existsSync(nodesDir)) continue
    trees++
    for (const id of fs.readdirSync(nodesDir)) {
      const n = readJSON(path.join(nodesDir, id, "node.json"))
      if (!n) continue
      const role = n.role === "leaf" && n.depth > 0 ? "worker" : n.role === "leaf" ? "single agent" : n.role
      const c = (counts[role] ??= [0, 0])
      c[1]++
      if (String(n.system ?? "").includes("Release policy for the record")) c[0]++
    }
  }
  result[tag] = { trees, ...counts }
  console.log(tag + " (" + trees + " trees): " + Object.entries(counts).map(([r, [a, b]]) => r + " " + a + "/" + b).join(", "))
}
fs.mkdirSync("followup/results/depth", { recursive: true })
fs.writeFileSync("followup/results/depth/inject-check.json", JSON.stringify(result, null, 2) + "\n")
