// native: the harness runs the agent loop itself, over HTTP, against any endpoint.
// No CLI in between, so it works with local servers (Ollama, LM Studio,
// llama.cpp, vLLM) and any OpenAI-compatible API.
//
// Loop: send messages + tools → run the tool calls (in parallel) → send results
// back → repeat until the model answers without calling a tool, or maxTurns.
//
// Tools
//   orchestrator  delegate
//   leaf          list_files / read_file / write_file in its sandbox folder
//                 (profile.tools: "files" (default) | "none")
//
// Tool calling (profile.toolMode)
//   "auto" (default)  native function calling; if the server says the model
//                     doesn't support tools, switch to "text" and carry on
//   "native"          function calling only
//   "text"            tools described in the prompt; the model writes
//                     <tool_call>{"name": …, "arguments": {…}}</tool_call>
//                     (the Hermes/Qwen convention, which most open models know)

import { DELEGATE, FILE_TOOLS } from "../tools.mjs"
import { protocols } from "../endpoints.mjs"
import * as openaiWire from "./wire/openai.mjs"
import * as ollamaWire from "./wire/ollama.mjs"

const WIRES = { openai: openaiWire, ollama: ollamaWire }

export default {
  name: "native",
  label: "Native loop (HTTP)",
  orchestrate: true,
  needsEndpoint: true,
  protocols: ["ollama", "openai"],
  reasoning: ["default", "none", "minimal", "low", "medium", "high"],
  describe: "The harness drives the model over HTTP. Works with any local or OpenAI-compatible endpoint.",
  run,
  async ready() {
    return { ok: true, detail: "built in" }
  },
}

function pickWire(endpoint, profile) {
  const p = protocols(endpoint)
  const want = profile.wire ?? (p.includes("ollama") ? "ollama" : "openai")
  if (!WIRES[want] || !p.includes(want)) throw new Error(`endpoint "${endpoint.name}" can't be used with wire "${want}" (speaks: ${p.join(", ") || "nothing"})`)
  return WIRES[want]
}

function textToolsPrompt(tools) {
  return `

# Tools
You can call these tools. To call one, write a block exactly like this (you may write several in one reply; they run in parallel):
<tool_call>{"name": "<tool name>", "arguments": { ... }}</tool_call>
After your tool calls, stop and wait: the results come back in the next message inside <tool_response> blocks. When you need no more tools, write your final answer with no <tool_call> block.

${tools.map((t) => `## ${t.name}\n${t.description}\nArguments (JSON Schema): ${JSON.stringify(t.parameters)}`).join("\n\n")}`
}

function parseTextCalls(text) {
  const calls = []
  const re = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g
  let m
  while ((m = re.exec(text))) {
    try {
      const j = JSON.parse(m[1])
      calls.push({ id: `txt_${calls.length}_${Date.now() % 1e6}`, name: j.name, args: j.arguments ?? j.parameters ?? {} })
    } catch {
      calls.push({ id: `txt_${calls.length}`, name: "__invalid__", args: { raw: m[1].slice(0, 500) } })
    }
  }
  const before = text.split(/<tool_call>/)[0].trim()
  return { calls, before }
}

const sleep = (ms, signal) =>
  new Promise((r, j) => {
    const t = setTimeout(r, ms)
    signal?.addEventListener("abort", () => (clearTimeout(t), j(signal.reason)), { once: true })
  })

function run({ profile, endpoint, role, system, prompt, sandbox, rec, log, delegate, update }) {
  const ac = new AbortController()
  const kill = () => ac.abort(new Error("killed"))

  const done = (async () => {
    let wire
    try {
      if (!endpoint) throw new Error(`profile "${profile.name}" needs an endpoint for the native runtime`)
      wire = pickWire(endpoint, profile)
    } catch (e) {
      log.emit("error", { text: e.message })
      return { output: null, error: e.message }
    }

    const tools = role === "orchestrator" ? [DELEGATE] : profile.tools === "none" ? [] : FILE_TOOLS
    let mode = tools.length ? (profile.toolMode ?? "auto") : "none"
    const sys = () => system + (mode === "text" ? textToolsPrompt(tools) : "")
    const messages = [
      { role: "system", content: sys() },
      { role: "user", content: prompt },
    ]
    const maxTurns = profile.maxTurns ?? (role === "orchestrator" ? 16 : 12)
    const price = profile.price ?? null // { input, output } in USD per 1M tokens
    let live = ""

    const call = async (withTools) => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await wire.chat({
            endpoint,
            model: profile.model,
            messages,
            tools: withTools && mode !== "text" ? tools : [],
            reasoning: profile.reasoning,
            params: profile.params,
            profile,
            signal: ac.signal,
            onDelta(kind, s) {
              if (kind !== "text") return
              live = (live + s).slice(-800)
              rec.live = live
              update()
            },
          })
        } catch (e) {
          if (ac.signal.aborted) throw e
          // model can't do function calling: fall back to text tools once
          if (mode === "auto" && withTools && /does not support tools|tools? (is|are)n?'?t supported|tool.{0,20}not supported|tool_choice|"tools" is not/i.test(e.message)) {
            mode = "text"
            messages[0].content = sys()
            log.emit("error", { text: `model has no function calling; switched to text tool calls (${e.message.slice(0, 160)})` })
            rec.toolMode = "text"
            continue
          }
          const refused = e.cause?.code === "ECONNREFUSED" || /ECONNREFUSED|fetch failed/.test(e.message + (e.cause?.message ?? ""))
          if (refused) throw new Error(`endpoint "${endpoint.name}" not reachable at ${endpoint.baseURL} (is the server running?)`)
          if (e.fatal || attempt >= 2) throw e
          log.emit("error", { text: `retrying after: ${e.message.slice(0, 200)}` })
          await sleep(1500 * (attempt + 1), ac.signal)
        }
      }
    }

    try {
      for (let turn = 1; ; turn++) {
        const last = turn > maxTurns
        if (last) messages.push({ role: "user", content: "You have used all your turns. Do not call any more tools. Write your final answer now, ending with the status line." })
        live = ""
        const t0 = Date.now()
        const r = await call(!last)
        rec.tokens.input += r.usage.input
        rec.tokens.output += r.usage.output
        rec.tokens.reasoning += r.usage.reasoning
        const cost = price ? (r.usage.input * (price.input ?? 0) + r.usage.output * (price.output ?? 0)) / 1e6 : 0
        rec.cost += cost
        rec.turns = turn

        let { content, toolCalls } = r
        if (mode === "text" && !last) {
          const p = parseTextCalls(content)
          if (p.calls.length) {
            toolCalls = p.calls
            content = p.before
          }
        }
        if (r.reasoning) log.emit("reasoning", { text: r.reasoning })
        if (content?.trim()) log.emit("text", { text: content })
        log.emit("step", { tokens: { ...r.usage }, cost, reason: r.finish, ms: Date.now() - t0 })
        rec.live = null
        update(true)

        if (!toolCalls.length || last) return { output: content?.trim() || null, error: content?.trim() ? null : r.finish === "length" ? "hit the output token limit with no answer" : null }

        messages.push({ role: "assistant", content: mode === "text" ? r.content : content, toolCalls: mode === "text" ? [] : toolCalls })
        const results = await Promise.all(toolCalls.map((c) => runTool(c)))
        if (mode === "text") {
          messages.push({ role: "user", content: results.map((x, i) => `<tool_response name="${toolCalls[i].name}">\n${x}\n</tool_response>`).join("\n") })
        } else toolCalls.forEach((c, i) => messages.push({ role: "tool", toolCallId: c.id, name: c.name, content: results[i] }))
      }
    } catch (e) {
      if (ac.signal.aborted) return { output: null, error: "killed" }
      const msg = `${endpoint.name}/${profile.model}: ${e.message}`
      log.emit("error", { text: msg })
      return { output: null, error: msg.slice(0, 500) }
    }

    async function runTool(c) {
      rec.toolCalls[c.name] = (rec.toolCalls[c.name] ?? 0) + 1
      log.emit("tool", { id: c.id, tool: c.name, status: "running", input: c.args })
      update()
      let out
      let status = "completed"
      try {
        if (c.args?.__invalid_json) throw new Error(`arguments were not valid JSON: ${c.args.__invalid_json.slice(0, 200)}`)
        if (c.name === "delegate" && role === "orchestrator") out = await delegate(c.args, ac.signal)
        else {
          const t = tools.find((x) => x.name === c.name && x.run)
          if (!t) throw new Error(`unknown tool "${c.name}". Available: ${tools.map((x) => x.name).join(", ")}`)
          out = String(t.run(sandbox, c.args ?? {}))
        }
      } catch (e) {
        status = "error"
        out = `error: ${e.message}`
      }
      log.emit("tool", { id: c.id, tool: c.name, status, output: out })
      return out
    }
  })()

  return { kill, done }
}
