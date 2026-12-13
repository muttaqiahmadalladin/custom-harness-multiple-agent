// Runtime registry. A runtime is whatever drives one agent's loop.
//
// Each runtime module exports a default object:
//   name, label, describe
//   orchestrate     can it run orchestrators (i.e. offer the `delegate` tool)?
//   needsEndpoint   must the profile name an endpoint?
//   protocols       endpoint protocols it can use: "ollama" | "openai" | "anthropic"
//   reasoning       reasoning levels it understands
//   run(opts)       → { kill(), done: Promise<{ output, error }> }
//   ready(endpoint) → Promise<{ ok, detail }>
//
// run(opts):
//   profile    normalized profile (runtime, model, endpoint, reasoning, tools, …)
//   endpoint   resolved endpoint object or null
//   role       "orchestrator" | "leaf"
//   system     role system prompt (lib/prompts.mjs)
//   prompt     the brief + role rules + status rules
//   sandbox    the agent's private folder (cwd)
//   rec        the node record: update rec.tokens / cost / toolCalls / sessionID
//   log        eventLog(): emit normalized events, keep raw ones
//   env        HARNESS_* variables, for tools running in child processes
//   rootGroup  true for the root (process-group kill)
//   delegate   (args, signal) → Promise<string>: create a child (orchestrators)
//   update     () → persist rec (throttled) so the UI sees progress
//   ctx        { runDir, id, depth, cfg }
//
// Adding a runtime = one file here + one line in RUNTIMES.

import { protocols } from "../endpoints.mjs"
import native from "./native.mjs"
import opencode from "./opencode.mjs"
import claudeCode from "./claude-code.mjs"
import codex from "./codex.mjs"
import mock from "./mock.mjs"

export const RUNTIMES = { native, opencode, "claude-code": claudeCode, codex, mock }

export function getRuntime(name) {
  return RUNTIMES[name] ?? null
}

/** Why this profile can't run in this role, or null if it can. */
export function validate(profile, endpoint, role) {
  const rt = RUNTIMES[profile?.runtime]
  if (!rt) return `unknown runtime "${profile?.runtime}". Known: ${Object.keys(RUNTIMES).join(", ")}`
  if (role === "orchestrator" && !rt.orchestrate) return `runtime ${rt.name} can't run orchestrators`
  if (role === "orchestrator" && profile.tools === "none" && profile.runtime !== "mock") return `profile "${profile.name}" has tools "none", so it can't delegate`
  if (rt.needsEndpoint && !endpoint) return `runtime ${rt.name} needs an endpoint (profile "${profile.name}")`
  if (endpoint) {
    const p = protocols(endpoint)
    if (!rt.protocols.some((x) => p.includes(x))) return `runtime ${rt.name} can't use endpoint "${endpoint.name}" (${endpoint.kind}: speaks ${p.join(", ") || "nothing"}, needs ${rt.protocols.join(" or ")})`
  }
  if (!profile.model && profile.runtime !== "mock") return `profile "${profile.name}" has no model`
  return null
}

export function runAgent(opts) {
  const why = validate(opts.profile, opts.endpoint, opts.role)
  if (why) {
    opts.log?.emit("error", { text: why })
    return { kill() {}, done: Promise.resolve({ output: null, error: why }) }
  }
  return RUNTIMES[opts.profile.runtime].run(opts)
}

export function describeRuntimes() {
  return Object.fromEntries(Object.values(RUNTIMES).map((r) => [r.name, { label: r.label, describe: r.describe, orchestrate: r.orchestrate, needsEndpoint: r.needsEndpoint, protocols: r.protocols, reasoning: r.reasoning }]))
}

export async function readiness() {
  const entries = await Promise.all(Object.values(RUNTIMES).map(async (r) => [r.name, await r.ready(null).catch((e) => ({ ok: false, detail: e.message }))]))
  return Object.fromEntries(entries)
}
