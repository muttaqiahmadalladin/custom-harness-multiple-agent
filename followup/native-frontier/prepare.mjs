import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const root = fileURLToPath(new URL("../..", import.meta.url))
export const archive = path.join(root, "runs/native-frontier")
export const sourceCommit = "42f94b0457aeeb878cd340628cf95f110f89dbd2"
export const archiveSha256 = "c92598a1847f7a4fd957908d6caf667a26198b958b3dc0643f8b87f751a52075"
export const hash = bytes => createHash("sha256").update(bytes).digest("hex")
export const frozen = path.join(archive, "frozen/supplementary")
export const harness = path.join(frozen, "harness")

function replace(text, before, after) {
  assert.equal(text.split(before).length, 2, "archived source did not contain the expected edit: " + before)
  return text.replace(before, () => after)
}

export function prepare() {
  const stage = path.join(archive, "frozen")
  fs.mkdirSync(stage, { recursive: true })
  const zip = execFileSync("git", ["cat-file", "blob", sourceCommit + ":paper/depth-filter/supplementary.zip"],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  assert.equal(hash(zip), archiveSha256, "unexpected supplementary archive")
  const source = path.join(stage, "source.zip")
  fs.writeFileSync(source, zip)
  execFileSync("tar", ["-xf", source, "-C", stage, "supplementary/harness",
    "supplementary/followup/depth/pilot.mjs", "supplementary/SHA256SUMS"])
  const patch = (name, change) => {
    const file = path.join(harness, "lib", name)
    const old = fs.readFileSync(file, "utf8")
    const text = change(old)
    fs.writeFileSync(file, text)
    return { file: name, originalSha256: hash(old), executedSha256: hash(text) }
  }

  return [
    patch("tree.mjs", text => replace(text,
      '  fs.renameSync(tmp, path.join(dir, "node.json"))',
`  // Windows can temporarily prevent replacing a file being read by the MCP server.
  const dest = path.join(dir, "node.json")
  for (let retry = 0; ; retry++) {
    try {
      fs.renameSync(tmp, dest)
      break
    } catch (error) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code) || retry === 20) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + retry * 5)
    }
  }`)),
    patch("runtimes/proc.mjs", text => replace(replace(replace(text,
      'import { spawn } from "node:child_process"', 'import { spawn, spawnSync } from "node:child_process"'),
      '    detached: rootGroup,', '    windowsHide: true,\n    detached: rootGroup && process.platform !== "win32",'),
      '      if (rootGroup) process.kill(-child.pid, "SIGTERM")',
`      if (process.platform === "win32" && child.pid) {
        spawnSync("taskkill.exe", ["/F", "/T", "/PID", String(child.pid)], { windowsHide: true, stdio: "ignore" })
      } else if (rootGroup) process.kill(-child.pid, "SIGTERM")`),
    ),
    patch("runtimes/codex.mjs", instrumentCodex),
  ]
}

function instrumentCodex(text) {
  text = replace(text, 'import path from "node:path"', 'import fs from "node:fs"\nimport path from "node:path"')
  text = replace(text, '  const args = ["exec"', `  const stopFile = profile.frontierStopFile
  const reserve = stopFile && fs.existsSync(stopFile) ? "scheduling_paused" : reserveLaunch(profile.frontierLaunches)
  rec.codex = { launched: false, turnStarted: false, completed: false, reportedModel: null, exitCode: null, errorClass: null }
  if (reserve) {
    rec.codex.errorClass = reserve
    return { kill() {}, done: Promise.resolve({ output: null, error: rec.codex.errorClass }) }
  }
  const args = ["exec"`)
  text = replace(text, '  } else if (profile.tools === "none") args.push("--sandbox", "read-only")\n  else args.push("--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=false")',
    '  } else args.push("--sandbox", "read-only")')
  text = replace(text, '      "-c", `mcp_servers.harness.startup_timeout_sec=30`,',
    '      "-c", `mcp_servers.harness.startup_timeout_sec=30`,\n      "-c", `mcp_servers.harness.required=true`,')
  text = replace(text, '  let lastText = null', `  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  child.on("spawn", () => { rec.codex.launched = true })
  let lastText = null`)
  text = replace(text, '    if (ev.type === "thread.started") rec.sessionID ??= ev.thread_id',
`    if (["thread.started", "turn.started", "turn.completed"].includes(ev.type)) {
      const model = ev.model ?? ev.model_id ?? ev.turn?.model
      if (typeof model === "string" && /^gpt-[0-9][a-z0-9.-]{1,48}$/i.test(model)) rec.codex.reportedModel = model
    }
    if (ev.type === "turn.started") rec.codex.turnStarted = true
    if (ev.type === "thread.started") rec.sessionID ??= ev.thread_id`)
  text = replace(text, '      const it = ev.item ?? {}',
`      const it = ev.item ?? {}
      const safe = ["agent_message", "reasoning", "error"].includes(it.type)
        || (role === "orchestrator" && it.type === "mcp_tool_call" && it.server === "harness" && it.tool === "delegate")
      if (!safe) {
        rec.codex.errorClass = "unexpected_tool"
        error = "unexpected Codex tool event"
        if (stopFile) signalStop(stopFile, rec.codex.errorClass, error, rec)
        kill()
        return
      }`)
  text = replace(text, '      const u = ev.usage ?? {}', '      rec.codex.completed = true\n      const u = ev.usage ?? {}')
  text = replace(text, '      error = `codex: ${String(m).slice(0, 400)}`',
`      const category = classify(m)
      if (category === "account_limit" && stopFile) signalStop(stopFile, category, m, rec)
      rec.codex.errorClass ??= category
      error = \`codex: \${String(m).slice(0, 400)}\``)
  text = replace(text, '      if (!error && code !== 0 && code !== null) error = `codex exited with code ${code}: ${stderrTail.slice(-400)}`',
`      rec.codex.exitCode = code
      if (!error && code !== 0 && code !== null) error = \`codex exited with code \${code}: \${stderrTail.slice(-400)}\`
      if (!error && !rec.codex.completed) error = "Codex turn did not complete"
      if (error) {
        rec.codex.errorClass ??= classify(error + "\\n" + stderrTail) ?? "cli_failed"
        if (stopFile && ["account_limit", "authentication", "model_access", "cli_config"].includes(rec.codex.errorClass)) {
          signalStop(stopFile, rec.codex.errorClass, error, rec)
        }
      }`)
  return text + `

function reserveLaunch(config) {
  if (!config) return null
  const { dir, first, limit } = config
  for (let slot = first; slot <= limit; slot++) {
    try {
      fs.mkdirSync(path.join(dir, String(slot)))
      return null
    } catch (error) {
      if (error.code !== "EEXIST") throw error
    }
  }
  return "launch_budget"
}

function signalStop(file, category, message, rec) {
  try {
    fs.writeFileSync(file, JSON.stringify({
      category, message: String(message).slice(0, 2000), model: rec.model,
      node: rec.id, at: new Date().toISOString(),
    }), { flag: "wx" })
  } catch (error) {
    if (error.code !== "EEXIST") throw error
  }
}

function classify(message) {
  if (/usage limit|quota (?:exceeded|exhausted)|insufficient_quota|credits? (?:exhausted|balance)|try again at .*upgrade/i.test(message)) return "account_limit"
  if (/rate.limit|too many requests|\\b429\\b/i.test(message)) return "rate_limit"
  if (/unauthori[sz]ed|authentication|not logged in|invalid.+token|\\b401\\b/i.test(message)) return "authentication"
  if (/model.*(?:not supported|not available|unavailable|does not exist|not found|access)|\\b403\\b/i.test(message)) return "model_access"
  if (/failed to load config|invalid configuration|unknown feature|MCP startup failed/i.test(message)) return "cli_config"
  if (/\\b50[0234]\\b|server.overloaded|service.unavailable|stream disconnected|connection (?:reset|refused)|transport|error sending request|retry limit|time[ -]?out|timed out/i.test(message)) return "transport"
  return null
}
`
}
