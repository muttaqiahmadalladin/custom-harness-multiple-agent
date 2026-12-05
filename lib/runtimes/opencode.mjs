// opencode: `opencode run` in the agent's sandbox folder.
//
// Without an endpoint the model comes from OpenCode's own logged-in providers
// (profile.model = "provider/model", reasoning → --variant).
// With an endpoint (local or any OpenAI-compatible server) the harness injects a
// provider through OPENCODE_CONFIG_CONTENT, so OpenCode needs no setup.
//
// Agents (opencode-config/agent): tree-orchestrator (only `delegate`),
// tree-leaf (files + web, no bash), tree-leaf-slim (profile.tools "none": no tools).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { opencodeProvider } from "../endpoints.mjs"
import { FATAL, spawnProc, killer, lines, capture } from "./proc.mjs"

export const OPENCODE_CONFIG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "opencode-config")

export default {
  name: "opencode",
  label: "OpenCode",
  orchestrate: true,
  needsEndpoint: false,
  protocols: ["openai"],
  reasoning: ["default", "none", "minimal", "low", "medium", "high", "xhigh", "max"],
  describe: "opencode run. Uses OpenCode's providers, or any OpenAI-compatible endpoint injected as a provider.",
  run,
  async ready() {
    const r = await capture("opencode", ["--version"], { timeoutMs: 10000 })
    return r.code === 0 ? { ok: true, detail: `opencode ${r.out.trim()}` } : { ok: false, detail: r.err.includes("not installed") ? "not installed: npm install -g opencode-ai" : r.err.slice(0, 200) }
  },
}

function run({ profile, endpoint, role, prompt, sandbox, rec, log, env, rootGroup, update }) {
  const agent = role === "orchestrator" ? "tree-orchestrator" : profile.tools === "none" ? "tree-leaf-slim" : "tree-leaf"
  let model = profile.model
  const extraEnv = {}
  if (endpoint) {
    const p = opencodeProvider(endpoint.name, endpoint, profile.model, { contextLength: profile.contextLength })
    model = p.model
    extraEnv.OPENCODE_CONFIG_CONTENT = JSON.stringify(p.config)
  }
  // OpenCode Go (subscription) models live under the "opencode-go" provider, which
  // OpenCode only enables when OPENCODE_API_KEY is set. The Go plan uses the same
  // console key as `opencode auth login`, so pass that one along.
  if (model.startsWith("opencode-go/") && !env.OPENCODE_API_KEY && !process.env.OPENCODE_API_KEY) {
    const key = opencodeKey()
    if (key) extraEnv.OPENCODE_API_KEY = key
  }
  // variants are defined per provider model; an injected endpoint has none.
  // OpenCode 2.x: no --dir flag (the spawn cwd is the sandbox), and the variant
  // is passed inline as provider/model#variant instead of --variant.
  if (profile.reasoning && profile.reasoning !== "default" && !endpoint && !model.includes("#")) model = `${model}#${profile.reasoning}`
  // Stage the harness agents + delegate tool into the sandbox as a project
  // `.opencode` dir: OPENCODE_CONFIG_DIR is not honored by opencode 2.4.x
  // (v2 regression, cf. GitHub issue #48853), but project dirs are discovered
  // from the spawn cwd. Copy under both singular and plural names to cover
  // v1/v2 discovery. Note: sandbox is a fresh empty dir per agent.
  const dotOpen = path.join(sandbox, ".opencode")
  fs.rmSync(dotOpen, { recursive: true, force: true })
  fs.cpSync(OPENCODE_CONFIG_DIR, dotOpen, { recursive: true })
  for (const [from, to] of [["tools", "tool"], ["agents", "agent"]]) {
    const src = path.join(dotOpen, from)
    if (fs.existsSync(src) && !fs.existsSync(path.join(dotOpen, to))) fs.cpSync(src, path.join(dotOpen, to), { recursive: true })
  }
  const args = ["run", "--format", "json", "--print-logs", "--log-level", "error", "--agent", agent, "-m", model, "--title", `tree ${rec.id}`]
  args.push(prompt)

  const child = spawnProc(profile.command ?? "opencode", args, {
    cwd: sandbox,
    rootGroup,
    env: {
      ...env,
      ...extraEnv,
      ...(profile.env ?? {}),
      OPENCODE_CONFIG_DIR, // our agents + delegate tool, loaded from outside the sandbox
      OPENCODE_DISABLE_CLAUDE_CODE: "1", // don't pull in CLAUDE.md / Claude skills
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    },
  })
  const kill = killer(child, rootGroup)
  const texts = new Map()
  let lastMsg = null
  let error = null
  let streamErrors = 0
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
    rec.sessionID ??= ev.sessionID ?? null
    const p = ev.part ?? {}
    if (ev.type === "text" && p.text) {
      if (!texts.has(p.messageID)) texts.set(p.messageID, [])
      texts.get(p.messageID).push(p.text)
      lastMsg = p.messageID
      log.emit("text", { text: p.text })
    } else if (ev.type === "reasoning" && p.text) {
      log.emit("reasoning", { text: p.text })
    } else if (ev.type === "tool_use") {
      rec.toolCalls[p.tool] = (rec.toolCalls[p.tool] ?? 0) + 1
      log.emit("tool", { id: p.callID ?? p.id, tool: p.tool, status: p.state?.status, input: p.state?.input, output: p.state?.output ?? p.state?.error })
    } else if (ev.type === "step_finish") {
      const t = p.tokens ?? {}
      rec.tokens.input += t.input ?? 0
      rec.tokens.output += t.output ?? 0
      rec.tokens.reasoning += t.reasoning ?? 0
      rec.tokens.cacheRead += t.cache?.read ?? 0
      rec.tokens.cacheWrite += t.cache?.write ?? 0
      rec.cost += p.cost ?? 0
      log.emit("step", { tokens: { input: t.input ?? 0, output: t.output ?? 0, reasoning: t.reasoning ?? 0 }, cost: p.cost ?? 0, reason: p.reason })
      update()
    } else if (ev.type === "error") {
      error = JSON.stringify(ev.error ?? ev).slice(0, 500)
      log.emit("error", { text: error })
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
      log.emit("error", { text: error })
      kill()
    }
  })

  const done = new Promise((resolve) => {
    child.on("close", (code) => {
      const output = lastMsg ? texts.get(lastMsg).join("").trim() : null
      if (!error && code !== 0 && code !== null) error = `opencode exited with code ${code}: ${stderrTail.slice(-400)}`
      resolve({ output, error })
    })
    child.on("error", (e) => resolve({ output: null, error: e.code === "ENOENT" ? "OpenCode is not installed (npm install -g opencode-ai)" : `could not start opencode: ${e.message}` }))
  })
  return { kill, done }
}

function opencodeKey() {
  try {
    const dir = process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share")
    const a = JSON.parse(fs.readFileSync(path.join(dir, "opencode", "auth.json"), "utf8"))
    return a["opencode-go"]?.key ?? a.opencode?.key ?? null
  } catch {
    return null
  }
}
