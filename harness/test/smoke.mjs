#!/usr/bin/env node
// Smoke test: runs small trees against the fake model server (test/fake-llm.mjs)
// through every wire and tool mode, plus the mock runtime. No real models, no cost.
//
//   node test/smoke.mjs            (add --opencode to also test OpenCode against the fake endpoint)

import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { resolveConfig } from "../lib/config.mjs"
import { createRun, executeRun } from "../lib/run.mjs"
import { readNodes } from "../lib/tree.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
// start the fake server, or reuse one that is already listening on 4399
const fake = spawn(process.execPath, [path.join(here, "fake-llm.mjs"), "--port", "4399"], { stdio: ["ignore", "pipe", "ignore"] })
await new Promise((r) => (fake.stdout.once("data", r), fake.once("exit", r)))

const cases = [
  { name: "native · OpenAI wire · function calls", o: { preset: "fake", limits: { maxDepth: 1 } } },
  { name: "native · OpenAI wire · text tool fallback", o: { preset: "fake", leaf: "fake-leaf-text", limits: { maxDepth: 1 } } },
  { name: "native · Ollama wire", o: { preset: "fake", orchestrator: "native@fake-ollama:fake-orchestrator", leaf: "fake-ollama-leaf", limits: { maxDepth: 1 } } },
  { name: "native · depth 2, policy always", o: { preset: "fake", policy: "always", limits: { maxDepth: 2 } }, nodes: 9, pushBacks: 2 },
  { name: "model choice: orchestrator picks a menu profile", o: { preset: "fake-chooser" }, picked: { "0.2": "fake-ollama-leaf" } },
  { name: "specialized agent picked by the orchestrator", o: { preset: "fake", specialists: "writer,coder", limits: { maxDepth: 1 } }, specialist: { "0.1": "writer" } },
  { name: "no specialists enabled", o: { preset: "fake", specialists: "none", limits: { maxDepth: 1 } }, specialist: { "0.1": null } },
  { name: "mock runtime · merge agent", o: { preset: "mock", limits: { maxDepth: 1 } }, nodes: 6, pushBacks: 1 },
  { name: "mock runtime · merge self", o: { preset: "mock", merge: "self", limits: { maxDepth: 1 } }, nodes: 5, pushBacks: 1 },
  { name: "mock runtime · fixed shape 2,2", o: { preset: "mock", shape: "2,2", checker: "none" }, nodes: 12, pushBacks: 2, shape: [2, 2] },
  { name: "unreachable endpoint → error verdict", o: { preset: "fake", orchestrator: "native@lmstudio:nothing", limits: { maxDepth: 1 } }, expect: "error", nodes: 1, pushBacks: 0 },
]
if (process.argv.includes("--opencode")) cases.push({ name: "opencode · injected endpoint (orchestrator + slim leaf)", o: { preset: "fake", orchestrator: "opencode@fake:fake-orchestrator", leaf: "opencode@fake:fake-leaf+notools", checker: "none", limits: { maxDepth: 1 } } })

let failed = 0
for (const c of cases) {
  const t0 = Date.now()
  let msg
  try {
    const runDir = createRun("Explain tides and moon phases for kids.", resolveConfig(c.o), { name: "smoke" })
    const { summary } = await executeRun(runDir)
    const nodes = readNodes(runDir)
    const want = c.expect ?? "success"
    const wantNodes = c.nodes ?? 4
    const wantPB = c.pushBacks ?? (want === "success" ? 1 : 0)
    const pb = nodes.filter((n) => n.selfStatus === "blocked" || n.selfStatus === "too_big").length
    const problems = []
    if (summary.verdict !== want) problems.push(`root ${summary.verdict} (want ${want}): ${nodes[0]?.error ?? ""}`)
    if (nodes.length !== wantNodes) problems.push(`${nodes.length} agents (want ${wantNodes})`)
    if (pb !== wantPB) problems.push(`${pb} push-backs (want ${wantPB})`)
    for (const [id, prof] of Object.entries(c.picked ?? {})) {
      const n = nodes.find((x) => x.id === id)
      if (n?.profile !== prof || !n.profileChosen) problems.push(`${id} ran ${n?.profile} (want ${prof}, picked by parent)`)
    }
    for (const [id, want] of Object.entries(c.specialist ?? {})) {
      const n = nodes.find((x) => x.id === id)
      if ((n?.specialist ?? null) !== want) problems.push(`${id} ran as ${n?.specialist ?? "a plain worker"} (want ${want ?? "a plain worker"})`)
      if (want && !n?.system?.includes(`# Your specialty: ${want}`)) problems.push(`${id}'s system prompt lacks its specialty`)
    }
    // fixed shape: every orchestrator at depth d made exactly shape[d] subtasks (retries and merge agents aside)
    for (const o of c.shape ? nodes.filter((n) => n.role === "orchestrator") : []) {
      const made = nodes.filter((n) => n.parent === o.id && n.role !== "merger" && !n.retryOf).length
      if (made !== c.shape[o.depth]) problems.push(`${o.id} made ${made} subtasks (want ${c.shape[o.depth]})`)
    }
    msg = problems.length ? `✗ ${problems.join("; ")}` : "✓"
    if (problems.length) failed++
  } catch (e) {
    failed++
    msg = `✗ threw: ${e.stack}`
  }
  console.log(`${msg.startsWith("✓") ? "✓" : "✗"} ${c.name}  (${Date.now() - t0} ms)${msg.startsWith("✓") ? "" : "\n    " + msg.slice(2)}`)
}
fake.kill()
console.log(failed ? `\n${failed} failed` : "\nall passed")
process.exit(failed ? 1 : 0)
