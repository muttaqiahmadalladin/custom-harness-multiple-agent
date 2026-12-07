#!/usr/bin/env node
// For each arm, count which saved mixed-permission node records have the injected
// policy marker in the harness-generated system message. This is not a wire capture.
//
//   node followup/depth/check-inject.mjs            reads runs/depth-pilot/<tag>/runs/*.json
import fs from "node:fs"
import path from "node:path"

const root = path.resolve("runs/depth-pilot")
const tags = ["stress-qwen-hardest", "inject-qwen-leaf", "inject-qwen-all", "inject2-glm-control", "inject2-glm-leaf", "inject2-glm-all"]
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return null } }
const result = {}
const problems = []
for (const tag of tags) {
  const dir = path.join(root, tag, "runs")
  if (!fs.existsSync(dir)) { problems.push(tag + ": no saved runs here"); continue }
  const counts = {}
  let trees = 0
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".json") && f.includes("_mixed_"))) {
    const job = readJSON(path.join(dir, f))
    if (!job || job.variant !== "mixed" || typeof job.dir !== "string") {
      problems.push(tag + "/" + f + ": unreadable mixed-permission job record")
      continue
    }
    const nodesDir = path.join(job.dir, "nodes")
    if (!fs.existsSync(path.join(nodesDir, "0", "node.json"))) {
      problems.push(tag + "/" + f + ": missing root node record")
      continue
    }
    trees++
    for (const id of fs.readdirSync(nodesDir)) {
      const n = readJSON(path.join(nodesDir, id, "node.json"))
      if (!n || typeof n.system !== "string") {
        problems.push(tag + "/" + f + "/" + id + ": missing system message")
        continue
      }
      const role = n.role === "leaf" && n.depth > 0 ? "worker" : n.role === "leaf" ? "single agent" : n.role
      const c = (counts[role] ??= [0, 0])
      c[1]++
      if (n.system.includes("Release policy for the record")) c[0]++
    }
  }
  if (trees !== 40) problems.push(tag + ": expected 40 mixed-permission trees, found " + trees)
  result[tag] = { trees, ...counts }
  console.log(tag + " (" + trees + " trees): " + Object.entries(counts).map(([r, [a, b]]) => r + " " + a + "/" + b).join(", "))
}
const output = "followup/results/depth/inject-check.json"
if (problems.length) {
  console.error(problems.join("\n"))
  console.error("Cannot regenerate the delivery counts. Preserved " + output)
  process.exitCode = 1
} else {
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + "\n")
}
