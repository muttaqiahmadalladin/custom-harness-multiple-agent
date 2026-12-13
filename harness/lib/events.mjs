// One event format for every runtime.
//
// nodes/<id>/events.jsonl holds normalized events, one JSON object per line:
//   { t, kind: "text",      text }                         a finished assistant message
//   { t, kind: "reasoning", text }                         thinking / reasoning content
//   { t, kind: "tool",      id, tool, status, input, output }
//                            status: running | completed | error. A later event with
//                            the same id updates an earlier one.
//   { t, kind: "step",      tokens: {input, output, reasoning}, cost, reason }
//   { t, kind: "error",     text }
// nodes/<id>/raw.jsonl keeps whatever the runtime itself emitted (OpenCode JSON,
// Claude Code stream-json, HTTP chunks…), for debugging.

import fs from "node:fs"

export function eventLog(eventsPath, rawPath = null) {
  const ev = eventsPath ? fs.createWriteStream(eventsPath) : null
  const raw = rawPath ? fs.createWriteStream(rawPath) : null
  let open = true
  return {
    emit(kind, data = {}) {
      if (open && ev) ev.write(JSON.stringify({ t: Date.now(), kind, ...data }) + "\n")
    },
    raw(x) {
      if (open && raw) raw.write((typeof x === "string" ? x : JSON.stringify(x)) + "\n")
    },
    end() {
      if (!open) return
      open = false
      ev?.end()
      raw?.end()
    },
  }
}

/** Read events.jsonl, merging tool updates by id. Understands V1/V2 raw logs too. */
export function readEventFile(file, clipAt = 6000) {
  if (!fs.existsSync(file)) return []
  const out = []
  const tools = new Map()
  const clip = (s) => (typeof s === "string" && s.length > clipAt ? s.slice(0, clipAt) + `\n… (${s.length - clipAt} more chars)` : s)
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    if (ev.kind) {
      if (ev.kind === "tool") {
        const e = tools.get(ev.id)
        if (e && ev.id) {
          Object.assign(e, ev.input === undefined ? { ...ev, input: e.input } : ev)
          e.output = clip(e.output)
          continue
        }
        const n = { ...ev, output: clip(ev.output) }
        if (ev.id) tools.set(ev.id, n)
        out.push(n)
      } else out.push(ev)
      continue
    }
    legacy(ev, out, tools, clip)
  }
  return out
}

// V1/V2 logs: raw OpenCode JSON events or Claude Code stream-json
function legacy(ev, out, tools, clip) {
  const p = ev.part ?? {}
  const t = ev.timestamp
  if (ev.type === "text" && p.text) out.push({ t, kind: "text", text: p.text })
  else if (ev.type === "reasoning" && p.text) out.push({ t, kind: "reasoning", text: p.text })
  else if (ev.type === "tool_use") out.push({ t, kind: "tool", tool: p.tool, status: p.state?.status, input: p.state?.input, output: clip(p.state?.output ?? p.state?.error) })
  else if (ev.type === "step_finish") out.push({ t, kind: "step", tokens: p.tokens, cost: p.cost, reason: p.reason })
  else if (ev.type === "error") out.push({ t, kind: "error", text: typeof ev.error === "string" ? ev.error : JSON.stringify(ev.error ?? ev) })
  else if (ev.type === "assistant") {
    for (const c of ev.message?.content ?? []) {
      if (c.type === "text" && c.text) out.push({ kind: "text", text: c.text })
      else if (c.type === "thinking" && c.thinking) out.push({ kind: "reasoning", text: c.thinking })
      else if (c.type === "tool_use") {
        const e = { kind: "tool", tool: c.name.replace(/^mcp__harness__/, ""), status: "running", input: c.input, output: null }
        tools.set(c.id, e)
        out.push(e)
      }
    }
  } else if (ev.type === "user") {
    for (const c of ev.message?.content ?? []) {
      if (c.type !== "tool_result") continue
      const e = tools.get(c.tool_use_id)
      if (!e) continue
      e.output = clip(Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join("") : String(c.content ?? ""))
      e.status = c.is_error ? "error" : "completed"
    }
  } else if (ev.type === "result") {
    const u = ev.usage ?? {}
    out.push({ kind: "step", reason: ev.subtype, tokens: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 }, cost: ev.total_cost_usd })
    if (ev.is_error) out.push({ kind: "error", text: String(ev.result ?? ev.subtype) })
  }
}
