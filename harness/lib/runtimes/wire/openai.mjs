// OpenAI-compatible /chat/completions wire (LM Studio, llama.cpp, vLLM, OpenRouter, Ollama /v1, …).
// Streams when the server allows it; falls back to a plain JSON response.

import { openaiURL, authHeaders } from "../../endpoints.mjs"
import { HttpError, readSSE } from "./http.mjs"

const EFFORT = { none: "none", minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" }

function toWire(messages) {
  return messages.map((m) => {
    if (m.role === "assistant")
      return {
        role: "assistant",
        content: m.content || (m.toolCalls?.length ? null : ""),
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}),
      }
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content }
    return { role: m.role, content: m.content }
  })
}

export async function chat({ endpoint, model, messages, tools, reasoning, params, signal, onDelta }) {
  const url = `${openaiURL(endpoint)}/chat/completions`
  const body = {
    model,
    messages: toWire(messages),
    stream: true,
    stream_options: { include_usage: true },
    ...(tools?.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
    ...(reasoning && reasoning !== "default" && EFFORT[reasoning] ? { reasoning_effort: EFFORT[reasoning] } : {}),
    ...(params ?? {}),
  }
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(endpoint) }, body: JSON.stringify(body), signal })
  if (!res.ok) throw new HttpError(res.status, await res.text(), url)

  const out = { content: "", reasoning: "", toolCalls: [], usage: { input: 0, output: 0, reasoning: 0 }, finish: null }
  const usage = (u) => {
    if (!u) return
    out.usage.input = u.prompt_tokens ?? out.usage.input
    out.usage.output = u.completion_tokens ?? out.usage.output
    out.usage.reasoning = u.completion_tokens_details?.reasoning_tokens ?? out.usage.reasoning
  }

  if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const j = await res.json()
    const m = j.choices?.[0]?.message ?? {}
    out.content = m.content ?? ""
    out.reasoning = m.reasoning_content ?? m.reasoning ?? ""
    out.toolCalls = (m.tool_calls ?? []).map((c, i) => ({ id: c.id ?? `call_${i}`, name: c.function?.name, args: parseArgs(c.function?.arguments) }))
    out.finish = j.choices?.[0]?.finish_reason ?? null
    usage(j.usage)
    return out
  }

  const calls = []
  for await (const data of readSSE(res.body)) {
    if (data === "[DONE]") break
    let j
    try {
      j = JSON.parse(data)
    } catch {
      continue
    }
    if (j.error) throw new HttpError(500, JSON.stringify(j.error), url)
    usage(j.usage)
    const ch = j.choices?.[0]
    if (!ch) continue
    const d = ch.delta ?? {}
    if (d.content) (out.content += d.content), onDelta?.("text", d.content)
    const r = d.reasoning_content ?? d.reasoning
    if (r) (out.reasoning += r), onDelta?.("reasoning", r)
    for (const tc of d.tool_calls ?? []) {
      const i = tc.index ?? calls.length
      calls[i] ??= { id: null, name: "", args: "" }
      if (tc.id) calls[i].id = tc.id
      if (tc.function?.name) calls[i].name += tc.function.name
      if (tc.function?.arguments) calls[i].args += typeof tc.function.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function.arguments)
    }
    if (ch.finish_reason) out.finish = ch.finish_reason
  }
  out.toolCalls = calls.filter(Boolean).map((c, i) => ({ id: c.id ?? `call_${Date.now().toString(36)}_${i}`, name: c.name, args: parseArgs(c.args) }))
  return out
}

export function parseArgs(s) {
  if (s && typeof s === "object") return s
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    return { __invalid_json: String(s).slice(0, 2000) }
  }
}
