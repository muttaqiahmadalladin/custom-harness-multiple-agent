#!/usr/bin/env node
// Minimal MCP stdio server exposing the harness's `delegate` tool, so Claude
// Code can run orchestrators. Claude Code starts it with HARNESS_RUN_DIR /
// HARNESS_NODE_ID / HARNESS_DEPTH in its environment (see backends.mjs).
// Protocol: newline-delimited JSON-RPC 2.0 over stdin/stdout.

import { delegateFromEnv } from "./tree.mjs"

const TOOL = {
  name: "delegate",
  description:
    "Hand one subtask to a new sandboxed subagent and get back its result with a verdict. " +
    "The subagent sees ONLY the brief you write here. Call several times in one turn to run subagents in parallel.",
  inputSchema: {
    type: "object",
    properties: {
      goal: { type: "string", description: "What the subagent must produce. Self-contained." },
      inputs: { type: "string", description: "Every fact, text or data it needs. It cannot see anything else." },
      constraints: { type: "string", description: "Rules it must follow." },
      output_format: { type: "string", description: "Exact shape of the answer you want back." },
      done_criteria: { type: "string", description: "How to tell the result is good. The checker judges against this." },
      max_words: { type: "integer", minimum: 1, description: "Upper bound on the answer's length." },
      kind: { type: "string", enum: ["leaf", "orchestrator"], description: '"leaf" does the work; "orchestrator" splits it further. Default leaf.' },
      retry_of: { type: "string", description: "Id of an earlier subagent whose subtask this re-attempts, e.g. 0.2" },
      label: { type: "string", description: "Short name for the run log." },
    },
    required: ["goal"],
  },
}

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n")

async function handle(req) {
  const { id, method, params } = req
  if (id === undefined) return // notification
  try {
    if (method === "initialize")
      return send({ id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tree-harness", version: "2.0.0" } } })
    if (method === "ping") return send({ id, result: {} })
    if (method === "tools/list") return send({ id, result: { tools: [TOOL] } })
    if (method === "tools/call") {
      if (params?.name !== "delegate") return send({ id, result: { isError: true, content: [{ type: "text", text: `unknown tool ${params?.name}` }] } })
      const text = await delegateFromEnv(params.arguments ?? {})
      return send({ id, result: { content: [{ type: "text", text }] } })
    }
    send({ id, error: { code: -32601, message: `method not found: ${method}` } })
  } catch (e) {
    send({ id, error: { code: -32603, message: String(e?.message ?? e) } })
  }
}

let buf = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buf += chunk
  let nl
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    let req
    try {
      req = JSON.parse(line)
    } catch {
      continue
    }
    handle(req) // concurrent: parallel delegate calls run in parallel
  }
})
process.stdin.on("end", () => process.exit(0))
