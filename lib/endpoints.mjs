// Endpoints: where a model is served, independent of who drives the agent loop.
//
//   { kind: "ollama",    baseURL: "http://localhost:11434" }           Ollama (native API, /v1 and /v1/messages)
//   { kind: "openai",    baseURL: "http://localhost:1234/v1" }         any OpenAI-compatible server
//   { kind: "anthropic", baseURL: "https://api.anthropic.com" }        any Anthropic-compatible server
//   optional: apiKeyEnv (name of an env var), apiKey (literal, for local servers),
//             headers {..}, anthropicBaseURL (an openai endpoint that also speaks Anthropic,
//             e.g. a LiteLLM proxy), note
//
// Each runtime asks the endpoint for the protocol it speaks:
//   native      → openaiURL() or the Ollama native API
//   opencode    → openaiURL(), injected as an OpenCode provider
//   claude-code → anthropicURL(), passed as ANTHROPIC_BASE_URL

const trim = (u) => String(u ?? "").replace(/\/+$/, "")

export function apiKey(ep) {
  if (!ep) return null
  if (ep.apiKeyEnv && process.env[ep.apiKeyEnv]) return process.env[ep.apiKeyEnv]
  if (ep.apiKey) return ep.apiKey
  return ep.kind === "ollama" ? "ollama" : null
}

export function openaiURL(ep) {
  if (ep.kind === "ollama") return trim(ep.baseURL ?? "http://localhost:11434") + "/v1"
  if (ep.kind === "openai") return trim(ep.baseURL)
  return ep.openaiBaseURL ? trim(ep.openaiBaseURL) : null
}

export function anthropicURL(ep) {
  if (ep.kind === "ollama") return trim(ep.baseURL ?? "http://localhost:11434")
  if (ep.kind === "anthropic") return trim(ep.baseURL ?? "https://api.anthropic.com")
  return ep.anthropicBaseURL ? trim(ep.anthropicBaseURL) : null
}

export function ollamaURL(ep) {
  return ep.kind === "ollama" ? trim(ep.baseURL ?? "http://localhost:11434") : null
}

/** Protocols this endpoint speaks. */
export function protocols(ep) {
  const p = []
  if (ollamaURL(ep)) p.push("ollama")
  if (openaiURL(ep)) p.push("openai")
  if (anthropicURL(ep)) p.push("anthropic")
  return p
}

export function authHeaders(ep, style = "openai") {
  const key = apiKey(ep)
  const h = { ...(ep.headers ?? {}) }
  if (!key) return h
  if (style === "anthropic") {
    h["x-api-key"] = key
    h["anthropic-version"] ??= "2023-06-01"
  } else h.Authorization = `Bearer ${key}`
  return h
}

export const isLocal = (ep) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|[^/]*\.local\b|10\.|192\.168\.)/.test(ep?.baseURL ?? "")

async function getJSON(url, headers, timeoutMs) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  const text = await r.text()
  if (!r.ok) {
    let m = text
    try {
      const j = JSON.parse(text)
      m = j.error?.message ?? j.error ?? j.message ?? text
    } catch {}
    throw new Error(`HTTP ${r.status}: ${String(typeof m === "string" ? m : JSON.stringify(m)).slice(0, 200)}`)
  }
  return JSON.parse(text)
}

/**
 * Ask an endpoint what it serves.
 * → { name, kind, ok, ms, models: [{ id, size?, params?, quant?, tools?, thinking?, contextLength? }], error? }
 */
export async function discover(name, ep, { timeoutMs = 2500, details = true } = {}) {
  const t0 = Date.now()
  const base = { name, kind: ep.kind, baseURL: ep.baseURL, local: isLocal(ep), note: ep.note ?? null, protocols: protocols(ep) }
  try {
    let models = []
    if (ep.kind === "ollama") {
      const u = ollamaURL(ep)
      const j = await getJSON(`${u}/api/tags`, authHeaders(ep), timeoutMs)
      models = (j.models ?? []).map((m) => ({ id: m.name, size: m.size, params: m.details?.parameter_size, quant: m.details?.quantization_level, family: m.details?.family }))
      if (details)
        await Promise.all(
          models.map(async (m) => {
            try {
              const r = await fetch(`${u}/api/show`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders(ep) }, body: JSON.stringify({ model: m.id }), signal: AbortSignal.timeout(timeoutMs) })
              const s = await r.json()
              const caps = s.capabilities ?? []
              m.tools = caps.includes("tools")
              m.thinking = caps.includes("thinking")
              const ctxKey = Object.keys(s.model_info ?? {}).find((k) => k.endsWith(".context_length"))
              if (ctxKey) m.contextLength = s.model_info[ctxKey]
            } catch {}
          }),
        )
    } else if (ep.kind === "openai") {
      const j = await getJSON(`${openaiURL(ep)}/models`, authHeaders(ep), timeoutMs)
      models = (j.data ?? j.models ?? []).map((m) => ({ id: m.id ?? m.name, contextLength: m.context_length ?? m.max_model_len ?? undefined }))
    } else if (ep.kind === "anthropic") {
      const j = await getJSON(`${anthropicURL(ep)}/v1/models`, authHeaders(ep, "anthropic"), timeoutMs)
      models = (j.data ?? []).map((m) => ({ id: m.id }))
    } else throw new Error(`unknown endpoint kind "${ep.kind}"`)
    return { ...base, ok: true, ms: Date.now() - t0, models }
  } catch (e) {
    const noKey = ep.apiKeyEnv && !apiKey(ep) ? `no API key (set ${ep.apiKeyEnv} in .env)` : null
    const msg = e.name === "TimeoutError" ? "no answer (is the server running?)" : e.cause?.code === "ECONNREFUSED" ? "connection refused (server not running)" : (noKey ?? String(e.message ?? e))
    return { ...base, ok: false, ms: Date.now() - t0, models: [], error: msg.slice(0, 300) }
  }
}

export async function discoverAll(endpoints, opts) {
  return Promise.all(Object.entries(endpoints ?? {}).map(([n, ep]) => discover(n, ep, opts)))
}

/**
 * OpenCode provider entry for an endpoint, for OPENCODE_CONFIG_CONTENT.
 * Returns { id, model, config } where model is the "provider/model" ref to pass to -m.
 */
export function opencodeProvider(name, ep, model, { tools = true, contextLength } = {}) {
  const base = openaiURL(ep)
  if (!base) throw new Error(`endpoint "${name}" (${ep.kind}) has no OpenAI-compatible URL for OpenCode`)
  const id = `harness-${name}`
  const key = apiKey(ep)
  return {
    id,
    model: `${id}/${model}`,
    config: {
      provider: {
        [id]: {
          npm: "@ai-sdk/openai-compatible",
          name: `${name} (harness endpoint)`,
          options: { baseURL: base, ...(key ? { apiKey: key } : {}), ...(ep.headers ? { headers: ep.headers } : {}) },
          models: { [model]: { name: model, tool_call: tools, ...(contextLength ? { limit: { context: contextLength, output: Math.min(8192, contextLength) } } : {}) } },
        },
      },
    },
  }
}
