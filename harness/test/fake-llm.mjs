#!/usr/bin/env node
// Deterministic fake model server, for testing the native runtime without
// downloading models. Speaks both the OpenAI API (/v1/models, /v1/chat/completions,
// streaming and not) and the Ollama API (/api/tags, /api/show, /api/chat).
//
//   node test/fake-llm.mjs [--port 4399]
//
// Models
//   fake-orchestrator  delegates two subtasks in parallel (one of them pushes back),
//                      re-briefs the push-back with retry_of, then merges
//   fake-leaf          writes a file with write_file, then answers. Pushes back
//                      ("blocked") when the brief says PUSHBACK and has no CLARIFIED
//   fake-notools       rejects function tools (like many small local models);
//                      uses <tool_call> text blocks instead
//   any model, when asked to review ("strict reviewer"), answers a JSON verdict

import http from "node:http"

const PORT = Number(process.argv[process.argv.indexOf("--port") + 1]) || 4399
const status = (s, reason) => `<status>{"status": "${s}", "reason": "${reason}", "assumptions": []}</status>`

function decide(model, messages, hasTools) {
  const sys = messages.find((m) => m.role === "system")?.content ?? ""
  const fullUser = messages.find((m) => m.role === "user")?.content ?? ""
  // decide on the brief only, not the padding above it (ancestor goals mention PUSHBACK too)
  const user = fullUser.includes("# Brief") ? fullUser.slice(fullUser.indexOf("# Brief")) : fullUser
  const toolMsgs = messages.filter((m) => m.role === "tool" || (m.role === "user" && String(m.content).includes("<tool_response")))
  const toolText = toolMsgs.map((m) => String(m.content)).join("\n")

  if (user.includes("strict reviewer")) {
    const bad = /<output>\s*<\/output>/.test(user) || user.includes("NOT GOOD")
    return { content: JSON.stringify({ verdict: bad ? "not_success" : "success", reason: bad ? "Output is empty." : "Output covers the brief." }) }
  }

  if (model === "fake-orchestrator") {
    // model choice: if the prompt offers other profiles, use the first one for the second subtask
    const offered = /You may instead pick[^\n]*\n\s+- `([^`]+)`/.exec(sys + "\n" + fullUser)?.[1]
    // specialized agents: if the system prompt lists any, use the first one for the first subtask
    const specialist = /# Specialized agents[\s\S]*?\n- `([^`]+)`/.exec(sys)?.[1]
    if (!toolMsgs.length)
      return {
        content: "Splitting into two parts.",
        toolCalls: [
          { name: "delegate", args: { goal: "List two facts about tides.", inputs: "Audience: kids.", output_format: "Two bullets.", done_criteria: "Two correct facts.", max_words: 60, kind: "leaf", label: "tides", ...(specialist ? { agent: specialist } : {}) } },
          { name: "delegate", args: { goal: "PUSHBACK: describe the moon's phases.", output_format: "One paragraph.", done_criteria: "Names the phases.", max_words: 80, kind: "leaf", label: "phases", ...(offered ? { profile: offered } : {}) } },
        ],
      }
    const lastBatch = messages.slice(messages.findLastIndex((m) => m.role === "assistant") + 1).map((m) => String(m.content)).join("\n")
    const blocked = /\[subagent (\S+) [^\]]*\]\nverdict: not_success/.exec(lastBatch)
    if (blocked && !toolText.includes("retry of"))
      return { content: "Re-briefing the push-back.", toolCalls: [{ name: "delegate", args: { goal: "PUSHBACK: describe the moon's phases.", inputs: "CLARIFIED: audience is kids, four main phases.", output_format: "One paragraph.", done_criteria: "Names the phases.", max_words: 80, kind: "leaf", retry_of: blocked[1], label: "phases (retry)" } }] }
    const outs = [...toolText.matchAll(/--- output ---\n([\s\S]*?)(?=\n\[subagent |$)/g)].map((m) => m[1].trim())
    return { content: `# Merged\n\n${outs.map((o, i) => `## Part ${i + 1}\n${o}`).join("\n\n")}\n${status("success", "Merged both parts.")}` }
  }

  // leaves
  if (user.includes("PUSHBACK") && !user.includes("CLARIFIED")) return { content: `I need to know the audience.\n${status("blocked", "Audience not given.")}` }
  const wrote = toolText.includes("wrote ")
  if (!wrote && (hasTools || sys.includes("<tool_call>")))
    return { content: "Saving notes first.", toolCalls: [{ name: "write_file", args: { path: "notes/answer.md", content: `# Notes\nmodel=${model}\n` } }] }
  return { content: `- Fact one (${model})\n- Fact two\n${status("success", "Done.")}` }
}

function body(req) {
  return new Promise((r) => {
    let s = ""
    req.on("data", (c) => (s += c))
    req.on("end", () => r(s ? JSON.parse(s) : {}))
  })
}

// neutral → which model rejects tools
const rejectsTools = (model) => model === "fake-notools"

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x")
  const json = (code, o) => (res.writeHead(code, { "content-type": "application/json" }), res.end(JSON.stringify(o)))
  try {
    // ---------- OpenAI ----------
    if (url.pathname === "/v1/models") return json(200, { object: "list", data: ["fake-orchestrator", "fake-leaf", "fake-notools"].map((id) => ({ id, object: "model" })) })
    if (url.pathname === "/v1/chat/completions") {
      const b = await body(req)
      if (b.tools?.length && rejectsTools(b.model)) return json(400, { error: { message: `${b.model} does not support tools`, type: "invalid_request_error" } })
      const messages = b.messages.map((m) => ({ ...m, content: m.content ?? "" }))
      const d = decide(b.model, messages, !!b.tools?.length)
      let content = d.content
      if (rejectsTools(b.model) && d.toolCalls) content += "\n" + d.toolCalls.map((c) => `<tool_call>${JSON.stringify({ name: c.name, arguments: c.args })}</tool_call>`).join("\n")
      const calls = rejectsTools(b.model) ? [] : (d.toolCalls ?? [])
      const usage = { prompt_tokens: JSON.stringify(b.messages).length >> 2, completion_tokens: content.length >> 2 }
      if (!b.stream) {
        return json(200, {
          choices: [{ index: 0, finish_reason: calls.length ? "tool_calls" : "stop", message: { role: "assistant", content, ...(calls.length ? { tool_calls: calls.map((c, i) => ({ id: `c${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }],
          usage,
        })
      }
      res.writeHead(200, { "content-type": "text/event-stream" })
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`)
      for (const piece of content.match(/[\s\S]{1,12}/g) ?? []) send({ choices: [{ index: 0, delta: { content: piece } }] })
      calls.forEach((c, i) => {
        const a = JSON.stringify(c.args)
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: `call_${i}_${Date.now()}`, type: "function", function: { name: c.name, arguments: "" } }] } }] })
        for (const piece of a.match(/[\s\S]{1,15}/g)) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: piece } }] } }] })
      })
      send({ choices: [{ index: 0, delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }] })
      send({ choices: [], usage })
      res.write("data: [DONE]\n\n")
      return res.end()
    }

    // ---------- Ollama ----------
    if (url.pathname === "/api/tags") return json(200, { models: ["fake-orchestrator", "fake-leaf", "fake-notools"].map((name) => ({ name, size: 1e9, details: { parameter_size: "1B", quantization_level: "Q4_K_M", family: "fake" } })) })
    if (url.pathname === "/api/show") {
      const b = await body(req)
      if (!["fake-orchestrator", "fake-leaf", "fake-notools"].includes(b.model)) return json(404, { error: `model '${b.model}' not found` })
      return json(200, { capabilities: rejectsTools(b.model) ? ["completion"] : ["completion", "tools", "thinking"], model_info: { "fake.context_length": 32768 } })
    }
    if (url.pathname === "/api/chat") {
      const b = await body(req)
      if (b.tools?.length && rejectsTools(b.model)) return json(400, { error: `${b.model} does not support tools` })
      const d = decide(b.model, b.messages, !!b.tools?.length)
      res.writeHead(200, { "content-type": "application/x-ndjson" })
      if (b.think) res.write(JSON.stringify({ message: { role: "assistant", content: "", thinking: "Thinking about it." }, done: false }) + "\n")
      for (const piece of d.content.match(/[\s\S]{1,12}/g) ?? []) res.write(JSON.stringify({ message: { role: "assistant", content: piece }, done: false }) + "\n")
      if (d.toolCalls?.length) res.write(JSON.stringify({ message: { role: "assistant", content: "", tool_calls: d.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args } })) }, done: false }) + "\n")
      res.write(JSON.stringify({ message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: JSON.stringify(b.messages).length >> 2, eval_count: d.content.length >> 2, options_seen: b.options }) + "\n")
      return res.end()
    }
    json(404, { error: "not found" })
  } catch (e) {
    json(500, { error: { message: String(e.stack ?? e) } })
  }
})

server.listen(PORT, "127.0.0.1", () => console.log(`fake LLM on http://127.0.0.1:${PORT} (OpenAI /v1, Ollama /api)`))
