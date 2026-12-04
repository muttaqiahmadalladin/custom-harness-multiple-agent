#!/usr/bin/env node
// Minimal MCP stdio server exposing the harness's `delegate` tool, so Claude
// Code can run orchestrators. Claude Code starts it with HARNESS_RUN_DIR /
// HARNESS_NODE_ID / HARNESS_DEPTH in its environment (see runtimes/claude-code.mjs).
// Protocol: newline-delimited JSON-RPC 2.0 over stdin/stdout.

import { delegateFromEnv } from "./tree.mjs"
import { DELEGATE } from "./tools.mjs"

const TOOL = { name: DELEGATE.name, description: DELEGATE.description, inputSchema: DELEGATE.parameters }

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n")

async function handle(req) {
  const { id, method, params } = req
  if (id === undefined) return // notification
  try {
    if (method === "initialize")
      return send({ id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tree-harness", version: "3.0.0" } } })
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
