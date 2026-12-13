// codex: `codex exec` (OpenAI Codex CLI) in the agent's sandbox folder, on your
// ChatGPT login (or an OpenAI API key, whatever `codex login` set up).
//
// Isolation: --ignore-user-config / --ignore-rules / --ephemeral, so your own
// Codex config, plugins, MCP servers and history stay out. Leaves run with
// --sandbox workspace-write (writes only inside their folder, no network);
// orchestrators and "tools: none" profiles with --sandbox read-only.
// Note: Codex's OS sandbox limits writes and network, not reads.
//
// Orchestrators get `delegate` through the harness MCP server (lib/mcp-delegate.mjs).
// reasoning → model_reasoning_effort (low … max, and "ultra" on models that have it).

import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnProc, killer, lines, capture } from "./proc.mjs"

const MCP_SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "mcp-delegate.mjs")
const EFFORT = { none: "low", minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max", ultra: "ultra" }
const toml = (v) => JSON.stringify(v) // JSON strings/arrays are valid TOML values

export default {
  name: "codex",
  label: "Codex (ChatGPT)",
  orchestrate: true,
  needsEndpoint: false,
  protocols: [],
  reasoning: ["default", "low", "medium", "high", "xhigh", "max", "ultra"],
  describe: "codex exec on your ChatGPT login (OpenAI Codex CLI).",
  run,
  async ready() {
    const r = await capture("codex", ["login", "status"], { timeoutMs: 15000 })
    const out = (r.out + r.err).trim()
    if (r.code === -1 || /ENOENT/.test(out)) return { ok: false, detail: "not installed: npm install -g @openai/codex" }
    return /logged in/i.test(out) ? { ok: true, detail: out.split("\n")[0] } : { ok: false, detail: "not signed in: run `codex login`" }
  },
}

function run({ profile, role, system, prompt, sandbox, rec, log, env, rootGroup, update }) {
  const args = ["exec", "--json", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--color", "never", "-C", sandbox]
  if (profile.model) args.push("-m", profile.model)
  const effort = EFFORT[profile.reasoning]
  if (effort) args.push("-c", `model_reasoning_effort=${toml(effort)}`)
  args.push("-c", `approval_policy="never"`, "-c", `web_search=${toml(profile.web ? "live" : "disabled")}`)
  if (system) args.push("-c", `developer_instructions=${toml(system)}`)
  // Codex's own extras bypass the tree and the sandbox: its own subagents (an
  // orchestrator would use them instead of `delegate`), apps, plugins, browser,
  // computer use, image generation, goals. profile.codexSubagents keeps its subagents
  // inside a leaf (like Ultracode for Claude Code).
  const off = ["apps", "plugins", "remote_plugin", "plugin_sharing", "browser_use", "browser_use_external", "in_app_browser", "computer_use", "image_generation", "goals", "memories"]
  if (!(profile.codexSubagents && role === "leaf")) off.push("multi_agent", "multi_agent_v2")
  for (const f of off) args.push("--disable", f)

  if (role === "orchestrator") {
    args.push("--sandbox", "read-only")
    const envTable = `{${Object.entries(env).map(([k, v]) => `${k}=${toml(v)}`).join(", ")}}`
    args.push(
      "-c", `mcp_servers.harness.command=${toml(process.execPath)}`,
      "-c", `mcp_servers.harness.args=${toml([MCP_SERVER])}`,
      "-c", `mcp_servers.harness.env=${envTable}`,
      "-c", `mcp_servers.harness.tool_timeout_sec=21600`,
      "-c", `mcp_servers.harness.startup_timeout_sec=30`,
      // only the harness's own delegate tool, pre-approved (exec mode can't ask)
      "-c", `mcp_servers.harness.default_tools_approval_mode="approve"`,
      "-c", `mcp_servers.harness.enabled_tools=["delegate"]`,
    )
  } else if (profile.tools === "none") args.push("--sandbox", "read-only")
  else args.push("--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=false")
  for (const c of profile.config ?? []) args.push("-c", c) // escape hatch: raw codex -c overrides
  args.push("-") // prompt on stdin

  const child = spawnProc(profile.command ?? "codex", args, { cwd: sandbox, rootGroup, stdin: prompt, env: { ...env, ...(profile.env ?? {}) } })
  const kill = killer(child, rootGroup)
  let lastText = null
  let error = null
  let stderrTail = ""

  const toolOf = (it) => {
    if (it.type === "command_execution") return { tool: "shell", input: { command: it.command }, output: it.aggregated_output }
    if (it.type === "mcp_tool_call") {
      const out = it.result?.content?.map((c) => c.text ?? "").join("") ?? it.error?.message ?? null
      return { tool: it.server === "harness" ? it.tool : `${it.server}.${it.tool}`, input: it.arguments, output: out }
    }
    if (it.type === "file_change") return { tool: "edit", input: { changes: it.changes }, output: null }
    if (it.type === "web_search") return { tool: "web_search", input: { query: it.query }, output: null }
    return null
  }

  lines(child.stdout, (line) => {
    if (!line.trim()) return
    log.raw(line)
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    if (ev.type === "thread.started") rec.sessionID ??= ev.thread_id
    else if (ev.type === "item.started" || ev.type === "item.completed") {
      const it = ev.item ?? {}
      if (it.type === "agent_message" && ev.type === "item.completed") {
        lastText = it.text
        log.emit("text", { text: it.text })
      } else if (it.type === "reasoning" && ev.type === "item.completed" && it.text) log.emit("reasoning", { text: it.text })
      else {
        const t = toolOf(it)
        if (!t) return
        if (ev.type === "item.started") rec.toolCalls[t.tool] = (rec.toolCalls[t.tool] ?? 0) + 1
        log.emit("tool", { id: it.id, tool: t.tool, status: ev.type === "item.started" ? "running" : it.status === "failed" ? "error" : "completed", input: t.input, output: ev.type === "item.completed" ? t.output : undefined })
        update()
      }
    } else if (ev.type === "turn.completed") {
      const u = ev.usage ?? {}
      rec.tokens.input += u.input_tokens ?? 0
      rec.tokens.output += u.output_tokens ?? 0
      rec.tokens.reasoning += u.reasoning_output_tokens ?? 0
      rec.tokens.cacheRead += u.cached_input_tokens ?? 0
      log.emit("step", { tokens: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, reasoning: u.reasoning_output_tokens ?? 0 }, cost: 0, reason: "turn completed" })
      update()
    } else if (ev.type === "turn.failed" || ev.type === "error") {
      const m = ev.error?.message ?? ev.message ?? JSON.stringify(ev)
      if (/reconnecting|retrying/i.test(m) && ev.type === "error") return log.emit("error", { text: m })
      error = `codex: ${String(m).slice(0, 400)}`
      log.emit("error", { text: error })
    }
  })
  lines(child.stderr, (l) => (stderrTail = (stderrTail + l + "\n").slice(-2000)))

  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      if (!error && code !== 0 && code !== null) error = `codex exited with code ${code}: ${stderrTail.slice(-400)}`
      resolve({ output: lastText, error })
    })
    child.on("error", (e) => resolve({ output: null, error: e.code === "ENOENT" ? "Codex is not installed (npm install -g @openai/codex)" : `could not start codex: ${e.message}` }))
  })
  return { kill, done }
}
