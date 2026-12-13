// Process helpers shared by the runtimes that drive a CLI (OpenCode, Claude Code).

import { spawn } from "node:child_process"

// Errors that won't fix themselves by retrying: fail the agent at once instead
// of letting the CLI retry forever.
export const FATAL =
  /balance is empty|free usage limit|ENOTFOUND|ECONNREFUSED|unauthori[sz]ed|\b401\b|\b403\b|invalid[ _-]?api[ _-]?key|api key|model .*not (found|supported)|not supported|does not support tools|insufficient|quota|credit/i

export function spawnProc(cmd, args, { cwd, env = {}, rootGroup = false, stdin = null, dropEnv = [] }) {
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

export function killer(child, rootGroup) {
  return () => {
    try {
      if (rootGroup) process.kill(-child.pid, "SIGTERM")
      else child.kill("SIGTERM")
    } catch {}
  }
}

export function lines(stream, fn) {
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

/** Run a command to completion and capture stdout (for readiness checks). */
export function capture(cmd, args, { env, timeoutMs = 15000, dropEnv = [] } = {}) {
  return new Promise((resolve) => {
    const fullEnv = { ...process.env, ...(env ?? {}) }
    for (const k of dropEnv) delete fullEnv[k]
    let out = ""
    let err = ""
    let child
    try {
      child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: fullEnv })
    } catch (e) {
      return resolve({ code: -1, out, err: e.message })
    }
    const t = setTimeout(() => child.kill("SIGTERM"), timeoutMs)
    child.stdout.on("data", (c) => (out += c))
    child.stderr.on("data", (c) => (err += c))
    child.on("error", (e) => (clearTimeout(t), resolve({ code: -1, out, err: e.code === "ENOENT" ? "not installed" : e.message })))
    child.on("close", (code) => (clearTimeout(t), resolve({ code, out, err })))
  })
}
