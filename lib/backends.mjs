// Backends run one agent. Each returns { kill(), done: Promise<{ output, error }> }
// and updates rec.tokens / rec.cost / rec.toolCalls / rec.sessionID as it goes.
//
//   opencode       OpenCode agent with tools (orchestrators get only `delegate`)
//   opencode-slim  OpenCode agent with no tools and a minimal system prompt (leaves)
//   claude-code    `claude -p` in the sandbox folder (leaves only), optional Ultracode
//   mock           no model at all: canned answers, for testing the harness itself

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { writeNode, delegate } from "./tree.mjs"

export const OPENCODE_CONFIG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "opencode-config")

export function runBackend(opts) {
  const b = opts.profile.backend
  if (b === "opencode" || b === "opencode-slim") return runOpencode(opts)
  if (b === "claude-code") return runClaudeCode(opts)
  if (b === "mock") return runMock(opts)
  return failed(`unknown backend "${b}"`)
}

function failed(error) {
  return { kill() {}, done: Promise.resolve({ output: null, error }) }
}

/** Throttled write so the UI sees tokens move while an agent works. */
function progress(ctx, rec) {
  if (!ctx?.runDir) return
  const now = Date.now()
  if (now - (rec._lastWrite ?? 0) < 1500) return
  rec._lastWrite = now
  const { _lastWrite, ...clean } = rec
  writeNode(ctx.runDir, clean)
}

// Errors that won't fix themselves by retrying: fail the agent at once instead
// of letting the CLI retry forever.
const FATAL = /balance is empty|free usage limit|ENOTFOUND|ECONNREFUSED|unauthori[sz]ed|\b401\b|\b403\b|invalid[ _-]?api[ _-]?key|api key|model .*not (found|supported)|not supported|insufficient|quota|credit/i

function spawnProc(cmd, args, { cwd, env, rootGroup, stdin = null, dropEnv = [] }) {
  const fullEnv = { ...process.env, ...env }
  for (const k of dropEnv) if (!(k in env)) delete fullEnv[k]
  const child = spawn(cmd, args, {
    cwd,
    stdio: [stdin == null ? "ignore" : "pipe", "pipe", "pipe"],
    detached: rootGroup, // the root starts a process group that every descendant joins
    env: fullEnv,
  })
  if (stdin != null) {
    child.stdin.on("error", () => {})
    child.stdin.end(stdin)
  }
  return child
}

function killer(child, rootGroup) {
  return () => {
    try {
      if (rootGroup) process.kill(-child.pid, "SIGTERM")
      else child.kill("SIGTERM")
    } catch {}
  }
}

function lines(stream, fn) {
  let buf = ""
  stream.on("data", (chunk) => {
    buf += chunk
    let nl
    while ((nl = buf.indexOf("\n")) >= 0) {
      fn(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
    }
  })
  stream.on("end", () => buf && fn(buf))
}

// ---------- OpenCode ----------

function runOpencode({ profile, role, prompt, sandbox, rec, eventsPath, env, rootGroup, ctx }) {
  const agent = role === "orchestrator" ? "tree-orchestrator" : profile.backend === "opencode-slim" ? "tree-leaf-slim" : "tree-leaf"
  const args = ["run", "--format", "json", "--print-logs", "--log-level", "ERROR", "--agent", agent, "-m", profile.model, "--dir", sandbox, "--title", `tree ${rec.id}`]
  if (profile.variant) args.push("--variant", profile.variant)
  args.push(prompt)

  const child = spawnProc("opencode", args, {
    cwd: sandbox,
    rootGroup,
    env: {
      ...env,
      ...(profile.env ?? {}),
      OPENCODE_CONFIG_DIR, // our agents + delegate tool, loaded from outside the sandbox
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_CLAUDE_CODE: "1", // don't pull in CLAUDE.md / Claude skills
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    },
  })
  const kill = killer(child, rootGroup)
  const events = fs.createWriteStream(eventsPath)
  const texts = new Map()
  let lastMsg = null
  let error = null
  let streamErrors = 0
  let stderrTail = ""

  lines(child.stdout, (line) => {
    if (!line.trim()) return
    events.write(line + "\n")
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    rec.sessionID ??= ev.sessionID ?? null
    const p = ev.part ?? {}
    if (ev.type === "text" && p.text) {
      if (!texts.has(p.messageID)) texts.set(p.messageID, [])
      texts.get(p.messageID).push(p.text)
      lastMsg = p.messageID
    } else if (ev.type === "tool_use") {
      rec.toolCalls[p.tool] = (rec.toolCalls[p.tool] ?? 0) + 1
    } else if (ev.type === "step_finish") {
      const t = p.tokens ?? {}
      rec.tokens.input += t.input ?? 0
      rec.tokens.output += t.output ?? 0
      rec.tokens.reasoning += t.reasoning ?? 0
      rec.tokens.cacheRead += t.cache?.read ?? 0
      rec.tokens.cacheWrite += t.cache?.write ?? 0
      rec.cost += p.cost ?? 0
      progress(ctx, rec)
    } else if (ev.type === "error") {
      error = JSON.stringify(ev.error ?? ev).slice(0, 500)
    }
  })

  lines(child.stderr, (line) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, "")
    stderrTail = (stderrTail + clean + "\n").slice(-2000)
    if (!clean.includes('message="stream error"') || clean.includes("agent=title")) return
    const msg = (clean.match(/error\.error="([^"]*)/) ?? [])[1] ?? clean.slice(-300)
    streamErrors++
    if (FATAL.test(msg) || streamErrors >= 6) {
      error = `model API error: ${msg.slice(0, 400)}`
      events.write(JSON.stringify({ type: "error", timestamp: Date.now(), error: error }) + "\n")
      kill()
    }
  })

  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      events.end()
      const output = lastMsg ? texts.get(lastMsg).join("").trim() : null
      if (!error && code !== 0 && code !== null) error = `opencode exited with code ${code}: ${stderrTail.slice(-400)}`
      resolve({ output, error })
    })
    child.on("error", (e) => resolve({ output: null, error: `could not start opencode: ${e.message}` }))
  })
  return { kill, done }
}

// ---------- Claude Code ----------

const MCP_SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "mcp-delegate.mjs")

const CC_ORCHESTRATOR_SYSTEM = `You are an orchestrator in a tree of sandboxed agents. You receive one brief and do exactly what it asks. Your only way to get work done is the delegate tool (mcp__harness__delegate). Write each subagent a complete, self-contained brief, because it can see nothing but what you write. Review every result, push back (re-brief or re-split) when a result is not good enough, and merge the good results into one coherent answer.`

function runClaudeCode({ profile, role, prompt, sandbox, rec, eventsPath, env, rootGroup, ctx }) {
  const ultracode = profile.effort === "ultracode" || profile.ultracode === true
  const args = ["-p", "--model", profile.model ?? "opus", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk", "--permission-prompts", "none", "--setting-sources", "local", "--strict-mcp-config"]
  let allow
  if (role === "orchestrator") {
    // no built-in tools at all: only the harness's delegate tool, over MCP
    const mcp = { mcpServers: { harness: { type: "stdio", command: process.execPath, args: [MCP_SERVER], env: { ...env } } } }
    args.push("--mcp-config", JSON.stringify(mcp), "--tools", "", "--append-system-prompt", CC_ORCHESTRATOR_SYSTEM)
    allow = ["mcp__harness__delegate"]
  } else {
    allow = ["Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch", "TodoWrite"]
    if (ultracode) allow.push("Workflow", "Agent", "Task")
    if (profile.allowBash) allow.push("Bash")
    else args.push("--disallowedTools", "Bash")
  }
  const settings = {
    permissions: {
      allow,
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      denyInsteadOfPrompting: true,
    },
    sandbox: { enabled: true },
  }
  args.push("--settings", JSON.stringify(settings))
  if (profile.effort) args.push("--effort", profile.effort)
  if (profile.maxBudgetUsd) args.push("--max-budget-usd", String(profile.maxBudgetUsd))

  const child = spawnProc(profile.command ?? "claude", args, {
    cwd: sandbox,
    rootGroup,
    stdin: prompt, // several flags are variadic, so the prompt goes on stdin
    // ANTHROPIC_BASE_URL may be inherited from the app that launched the harness;
    // Claude Code should use the user's own login unless a profile says otherwise
    dropEnv: ["ANTHROPIC_BASE_URL"],
    env: { ...env, MCP_TOOL_TIMEOUT: String(6 * 3600 * 1000), ...(profile.env ?? {}) },
  })
  const kill = killer(child, rootGroup)
  const events = fs.createWriteStream(eventsPath)
  let output = null
  let lastText = null
  let error = null
  let stderrTail = ""

  lines(child.stdout, (line) => {
    if (!line.trim()) return
    events.write(line + "\n")
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    rec.sessionID ??= ev.session_id ?? null
    if (ev.type === "assistant") {
      for (const c of ev.message?.content ?? []) {
        if (c.type === "text") lastText = c.text
        if (c.type === "tool_use") rec.toolCalls[c.name] = (rec.toolCalls[c.name] ?? 0) + 1
      }
      const u = ev.message?.usage
      if (u) {
        rec.tokens.output += u.output_tokens ?? 0
        progress(ctx, rec)
      }
    } else if (ev.type === "result") {
      output = ev.result ?? lastText
      const u = ev.usage ?? {}
      rec.tokens.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      rec.tokens.output = u.output_tokens ?? rec.tokens.output
      rec.tokens.cacheRead = u.cache_read_input_tokens ?? 0
      rec.tokens.cacheWrite = u.cache_creation_input_tokens ?? 0
      rec.cost = ev.total_cost_usd ?? 0
      if (ev.is_error) error = `claude: ${String(ev.result ?? ev.subtype ?? "error").slice(0, 300)}`
    }
  })
  lines(child.stderr, (l) => (stderrTail = (stderrTail + l + "\n").slice(-2000)))

  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      events.end()
      if (!error && code !== 0 && code !== null) error = `claude exited with code ${code}: ${stderrTail.slice(-400)}`
      resolve({ output: output ?? lastText, error })
    })
    child.on("error", (e) =>
      resolve({ output: null, error: e.code === "ENOENT" ? "Claude Code is not installed (npm install -g @anthropic-ai/claude-code)" : `could not start claude: ${e.message}` }),
    )
  })
  return { kill, done }
}

// ---------- mock ----------

// Exercises the whole harness without any model: orchestrators split into
// parts and retry push-backs; some leaves push back on their first attempt.
function runMock({ profile, role, prompt, rec, eventsPath, ctx }) {
  const ac = new AbortController()
  const events = fs.createWriteStream(eventsPath)
  const ev = (o) => events.write(JSON.stringify({ timestamp: Date.now(), ...o }) + "\n")
  const sleep = (ms) => new Promise((r, j) => {
    const t = setTimeout(r, ms)
    ac.signal.addEventListener("abort", () => (clearTimeout(t), j(new Error("killed"))))
  })
  const delay = profile.delayMs ?? 1500
  const goal = (prompt.match(/## Goal\n([\s\S]*?)(\n## |\n# )/) ?? prompt.match(/# Brief\n\n([\s\S]*?)\n# /) ?? [])[1]?.trim() ?? "the task"
  const hash = [...rec.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
  const status = (s, reason, assumptions = []) => `<status>${JSON.stringify({ status: s, reason, assumptions })}</status>`
  const count = (text) => {
    rec.tokens.input += Math.ceil(prompt.length / 4)
    rec.tokens.output += Math.ceil(text.length / 4)
    ev({ type: "step_finish", part: { reason: "stop", tokens: { input: Math.ceil(prompt.length / 4), output: Math.ceil(text.length / 4) }, cost: 0 } })
  }

  const done = (async () => {
    try {
      ev({ type: "step_start", part: {} })
      await sleep(delay * (0.6 + (hash % 10) / 10))
      if (role === "leaf") {
        if (rec.attempt === 1 && hash % 4 === 0) {
          const text = `I can't finish this as briefed.\n${status("blocked", "The brief does not say which audience or level of detail is wanted.")}`
          ev({ type: "text", part: { text } })
          count(text)
          return { output: text, error: null }
        }
        const text = `**Result for:** ${goal.split("\n")[0].slice(0, 120)}\n\n- Mock finding A\n- Mock finding B\n${status("success", "Covered the goal.", rec.attempt > 1 ? ["Used the clarification from the retry brief."] : [])}`
        ev({ type: "text", part: { text } })
        count(text)
        return { output: text, error: null }
      }

      // orchestrator
      const { runDir, id, depth, cfg } = ctx
      const parts = Math.min(3, cfg.limits.maxDelegations)
      const kind = depth + 1 < cfg.limits.maxDepth - 0 && depth === 0 ? "orchestrator" : "leaf"
      const call = async (args) => {
        const out = await delegate({ runDir, parentId: id, depth, args, abort: ac.signal })
        rec.toolCalls.delegate = (rec.toolCalls.delegate ?? 0) + 1
        ev({ type: "tool_use", part: { tool: "delegate", state: { status: "completed", input: args, output: out } } })
        return out
      }
      const results = await Promise.all(
        Array.from({ length: parts }, (_, i) =>
          call({ goal: `Part ${i + 1} of ${parts}: ${goal.split("\n")[0].slice(0, 160)}`, inputs: "Mock inputs.", output_format: "Bullet list.", done_criteria: "Two concrete findings.", max_words: 120, kind, label: `part ${i + 1}` }),
        ),
      )
      // push-back handling: re-brief anything that came back not_success
      for (let i = 0; i < results.length; i++) {
        const m = results[i].match(/^\[subagent (\S+) /)
        if (m && /verdict: (not_success|error)/.test(results[i]) && cfg.limits.maxAttempts > 1) {
          results[i] = await call({ goal: `Part ${i + 1} of ${parts}: ${goal.split("\n")[0].slice(0, 160)}`, inputs: "Clarification: general audience, short and concrete.", output_format: "Bullet list.", done_criteria: "Two concrete findings.", max_words: 120, kind: "leaf", retry_of: m[1], label: `part ${i + 1} (retry)` })
        }
      }
      await sleep(delay / 2)
      const merged = results.map((r, i) => `### Part ${i + 1}\n${(r.split("--- output ---\n")[1] ?? r).replace(/<status>[\s\S]*?<\/status>/g, "").trim()}`).join("\n\n")
      const ok = results.every((r) => /verdict: success/.test(r))
      const text = `${merged}\n${status(ok ? "success" : "blocked", ok ? "All parts succeeded." : "Some parts could not be completed.")}`
      ev({ type: "text", part: { text } })
      count(text)
      return { output: text, error: null }
    } catch (e) {
      return { output: null, error: e.message === "killed" ? "killed" : `mock failed: ${e.message}` }
    } finally {
      events.end()
    }
  })()
  return { kill: () => ac.abort(), done }
}
