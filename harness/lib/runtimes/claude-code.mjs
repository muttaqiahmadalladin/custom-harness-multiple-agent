// claude-code: `claude -p` in the agent's sandbox folder.
//
// Without an endpoint it uses your Claude login. With an endpoint that speaks
// the Anthropic Messages API (Ollama does, natively; so do LiteLLM-style proxies)
// it points Claude Code at it via ANTHROPIC_BASE_URL, so Claude Code can drive
// local models too.
//
// Orchestrators get no built-in tools, only `delegate` over MCP (lib/mcp-delegate.mjs).
// Leaves get file + web tools, no Bash. reasoning → --effort (or "ultracode").

import path from "node:path"
import { fileURLToPath } from "node:url"
import { anthropicURL, apiKey } from "../endpoints.mjs"
import { spawnProc, killer, lines, capture } from "./proc.mjs"

const MCP_SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "mcp-delegate.mjs")
const EFFORT = { none: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max", ultracode: "ultracode" }

export default {
  name: "claude-code",
  label: "Claude Code",
  orchestrate: true,
  needsEndpoint: false,
  protocols: ["anthropic"],
  reasoning: ["default", "low", "medium", "high", "xhigh", "max", "ultracode"],
  describe: "claude -p. Uses your Claude login, or any Anthropic-compatible endpoint (Ollama included).",
  run,
  async ready(endpoint) {
    if (endpoint) return { ok: true, detail: `via ${endpoint.name}` }
    const r = await capture("claude", ["auth", "status"], { dropEnv: ["ANTHROPIC_BASE_URL"] })
    if (r.code === -1) return { ok: false, detail: "not installed: npm install -g @anthropic-ai/claude-code" }
    try {
      const j = JSON.parse(r.out)
      return j.loggedIn ? { ok: true, detail: j.authMethod ?? "signed in" } : { ok: false, detail: "not signed in: run `claude auth login`" }
    } catch {
      return { ok: false, detail: (r.out || r.err).slice(0, 160) }
    }
  },
}

function run({ profile, endpoint, role, system, prompt, sandbox, rec, log, env, rootGroup, update }) {
  const effort = EFFORT[profile.reasoning] ?? null
  const ultracode = effort === "ultracode" || profile.ultracode === true
  const args = ["-p", "--model", profile.model ?? "opus", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk", "--permission-prompts", "none", "--setting-sources", "local", "--strict-mcp-config"]
  let allow
  if (role === "orchestrator") {
    const mcp = { mcpServers: { harness: { type: "stdio", command: process.execPath, args: [MCP_SERVER], env: { ...env } } } }
    args.push("--mcp-config", JSON.stringify(mcp), "--tools", "")
    allow = ["mcp__harness__delegate"]
  } else {
    allow = profile.tools === "none" ? [] : ["Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "TodoWrite"]
    if (profile.tools === "none") args.push("--tools", "")
    if (ultracode) allow.push("Workflow", "Agent", "Task")
    if (profile.allowBash) allow.push("Bash")
    else args.push("--disallowedTools", "Bash")
  }
  if (system) args.push("--append-system-prompt", system)
  const settings = {
    permissions: { allow, blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true, denyInsteadOfPrompting: true },
    sandbox: { enabled: true },
  }
  args.push("--settings", JSON.stringify(settings))
  if (effort) args.push("--effort", effort)
  if (profile.maxBudgetUsd) args.push("--max-budget-usd", String(profile.maxBudgetUsd))

  const epEnv = {}
  if (endpoint) {
    const url = anthropicURL(endpoint)
    if (!url) return failed(log, `endpoint "${endpoint.name}" (${endpoint.kind}) doesn't speak the Anthropic API, which Claude Code needs. Use the native or opencode runtime with it.`)
    epEnv.ANTHROPIC_BASE_URL = url
    epEnv.ANTHROPIC_AUTH_TOKEN = apiKey(endpoint) ?? "harness"
    epEnv.ANTHROPIC_API_KEY = ""
    epEnv.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1"
    // background tasks (titles etc.) would ask for haiku, which a local server doesn't have
    epEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL = profile.model
    epEnv.ANTHROPIC_SMALL_FAST_MODEL = profile.model
  }

  const child = spawnProc(profile.command ?? "claude", args, {
    cwd: sandbox,
    rootGroup,
    stdin: prompt, // several flags are variadic, so the prompt goes on stdin
    // ANTHROPIC_BASE_URL may be inherited from the app that launched the harness;
    // without an endpoint Claude Code should use the user's own login
    dropEnv: ["ANTHROPIC_BASE_URL"],
    env: { ...env, MCP_TOOL_TIMEOUT: String(6 * 3600 * 1000), ...epEnv, ...(profile.env ?? {}) },
  })
  const kill = killer(child, rootGroup)
  let output = null
  let lastText = null
  let error = null
  let stderrTail = ""

  lines(child.stdout, (line) => {
    if (!line.trim()) return
    log.raw(line)
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    rec.sessionID ??= ev.session_id ?? null
    if (ev.type === "assistant") {
      for (const c of ev.message?.content ?? []) {
        if (c.type === "text" && c.text) {
          lastText = c.text
          log.emit("text", { text: c.text })
        } else if (c.type === "thinking" && c.thinking) log.emit("reasoning", { text: c.thinking })
        else if (c.type === "tool_use") {
          const tool = c.name.replace(/^mcp__harness__/, "")
          rec.toolCalls[tool] = (rec.toolCalls[tool] ?? 0) + 1
          log.emit("tool", { id: c.id, tool, status: "running", input: c.input })
        }
      }
      const u = ev.message?.usage
      if (u) {
        rec.tokens.output += u.output_tokens ?? 0
        update()
      }
    } else if (ev.type === "user") {
      for (const c of ev.message?.content ?? []) {
        if (c.type !== "tool_result") continue
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join("") : String(c.content ?? "")
        log.emit("tool", { id: c.tool_use_id, status: c.is_error ? "error" : "completed", output: text })
      }
    } else if (ev.type === "result") {
      output = ev.result ?? lastText
      const u = ev.usage ?? {}
      rec.tokens.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      rec.tokens.output = u.output_tokens ?? rec.tokens.output
      rec.tokens.cacheRead = u.cache_read_input_tokens ?? 0
      rec.tokens.cacheWrite = u.cache_creation_input_tokens ?? 0
      rec.cost = endpoint ? 0 : (ev.total_cost_usd ?? 0)
      log.emit("step", { tokens: { input: rec.tokens.input, output: rec.tokens.output }, cost: rec.cost, reason: ev.subtype })
      if (ev.is_error) {
        error = `claude: ${String(ev.result ?? ev.subtype ?? "error").slice(0, 300)}`
        log.emit("error", { text: error })
      }
    }
  })
  lines(child.stderr, (l) => (stderrTail = (stderrTail + l + "\n").slice(-2000)))

  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      if (!error && code !== 0 && code !== null) error = `claude exited with code ${code}: ${stderrTail.slice(-400)}`
      resolve({ output: output ?? lastText, error })
    })
    child.on("error", (e) => resolve({ output: null, error: e.code === "ENOENT" ? "Claude Code is not installed (npm install -g @anthropic-ai/claude-code)" : `could not start claude: ${e.message}` }))
  })
  return { kill, done }
}

function failed(log, error) {
  log.emit("error", { text: error })
  return { kill() {}, done: Promise.resolve({ output: null, error }) }
}
