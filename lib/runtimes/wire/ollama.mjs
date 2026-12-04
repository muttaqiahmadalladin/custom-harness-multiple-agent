// Ollama native /api/chat wire. Used instead of /v1 because it lets us set the
// context window (num_ctx: Ollama's default is small and silently truncates long
// orchestrator conversations) and control thinking (think: false/true/level).

import { ollamaURL, authHeaders } from "../../endpoints.mjs"
import { HttpError, readNDJSON } from "./http.mjs"

const caps = new Map() // "url model" -> Promise<string[]>

function capabilities(endpoint, model, signal) {
  const key = `${ollamaURL(endpoint)} ${model}`
  if (!caps.has(key))
    caps.set(
      key,
      fetch(`${ollamaURL(endpoint)}/api/show`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(endpoint) }, body: JSON.stringify({ model }), signal })
        .then(async (r) => {
          if (r.status === 404) throw new HttpError(404, `model "${model}" is not pulled on this Ollama (run: ollama pull ${model})`)
          return r.ok ? ((await r.json()).capabilities ?? []) : []
        })
        .catch((e) => {
          caps.delete(key)
          throw e
        }),
    )
  return caps.get(key)
}

function toWire(messages) {
  return messages.map((m) => {
    if (m.role === "assistant")
      return { role: "assistant", content: m.content ?? "", ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.args ?? {} } })) } : {}) }
    if (m.role === "tool") return { role: "tool", content: m.content, tool_name: m.name }
    return { role: m.role, content: m.content }
  })
}

function think(reasoning, profile) {
  if (!reasoning || reasoning === "default") return undefined
  if (reasoning === "none" || reasoning === "minimal") return false
  if (profile?.thinkLevels) return { low: "low", medium: "medium" }[reasoning] ?? "high"
  return true
}

export async function chat({ endpoint, model, messages, tools, reasoning, params, profile, signal, onDelta }) {
  const url = `${ollamaURL(endpoint)}/api/chat`
  const c = await capabilities(endpoint, model, signal)
  if (tools?.length && c.length && !c.includes("tools")) throw new HttpError(400, `${model} does not support tools`, url)
  const t = c.includes("thinking") ? think(reasoning, profile) : undefined
  const { options, keep_alive, ...rest } = params ?? {}
  const body = {
    model,
    messages: toWire(messages),
    stream: true,
    ...(tools?.length ? { tools: tools.map((x) => ({ type: "function", function: { name: x.name, description: x.description, parameters: x.parameters } })) } : {}),
    ...(t !== undefined ? { think: t } : {}),
    options: { num_ctx: profile?.contextLength ?? 8192, ...(options ?? {}) },
    ...(keep_alive ? { keep_alive } : {}),
    ...rest,
  }
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(endpoint) }, body: JSON.stringify(body), signal })
  if (!res.ok) throw new HttpError(res.status, await res.text(), url)

  const out = { content: "", reasoning: "", toolCalls: [], usage: { input: 0, output: 0, reasoning: 0 }, finish: null }
  for await (const j of readNDJSON(res.body)) {
    if (j.error) throw new HttpError(500, String(j.error), url)
    const m = j.message ?? {}
    if (m.content) (out.content += m.content), onDelta?.("text", m.content)
    if (m.thinking) (out.reasoning += m.thinking), onDelta?.("reasoning", m.thinking)
    for (const tc of m.tool_calls ?? []) out.toolCalls.push({ id: tc.id ?? `call_${Date.now().toString(36)}_${out.toolCalls.length}`, name: tc.function?.name, args: tc.function?.arguments ?? {} })
    if (j.done) {
      out.usage.input = j.prompt_eval_count ?? 0
      out.usage.output = j.eval_count ?? 0
      out.finish = j.done_reason ?? "stop"
    }
  }
  return out
}
