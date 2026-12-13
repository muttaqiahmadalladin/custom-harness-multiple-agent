// Independent check: did this output satisfy the brief it was given?
// The checker sees only the brief and the output (same sandbox rule as agents).
//
//   jev   TypeSafe Jev (non-generative evaluator): POST /v1/systemone with a
//         typed "choice" question. Needs TYPESAFE_API_KEY (env or .env).
//   llm   any profile (any runtime, local models included), asked for a JSON verdict.
//   none  no check.
//
// Returns { by, verdict: "success" | "not_success" | "unchecked", confidence, reason, cost, error }

import fs from "node:fs"
import path from "node:path"
import { normalizeProfile, endpointFor } from "./config.mjs"
import { runAgent } from "./runtimes/index.mjs"
import { eventLog } from "./events.mjs"

const JEV_URL = process.env.TYPESAFE_API_URL ?? "https://api.typesafe.ai/v1/systemone"
const JEV_PRICE_PER_INPUT_TOKEN = 0.042 / 1e6 // per TypeSafe/Vercel listing; output is free
const MAX_STATE_CHARS = 90_000 // Jev's context is ~32k tokens

export async function runCheck({ cfg, brief, output, sandbox, abort }) {
  const name = cfg.checker
  const spec = cfg.checkers[name]
  if (!spec || spec.type === "none") return null
  const res = await runOne(name, spec, { cfg, brief, output, sandbox, abort })
  if (res.verdict !== "unchecked" || !spec.fallback || spec.fallback === "none") return res
  const fb = cfg.checkers[spec.fallback]
  const res2 = await runOne(spec.fallback, fb, { cfg, brief, output, sandbox, abort })
  return { ...res2, reason: res2.reason, fellBackFrom: { by: name, error: res.error } }
}

async function runOne(name, spec, ctx) {
  try {
    if (spec.type === "jev") return await jev(name, spec, ctx)
    if (spec.type === "llm") return await llm(name, spec, ctx)
    return { by: name, verdict: "unchecked", error: `unknown checker type ${spec.type}` }
  } catch (e) {
    return { by: name, verdict: "unchecked", error: String(e.message ?? e).slice(0, 300) }
  }
}

// ---------- Jev ----------

async function jev(name, spec, { brief, output, abort }) {
  const key = process.env[spec.keyEnv ?? "TYPESAFE_API_KEY"]
  if (!key) return { by: name, verdict: "unchecked", error: "no TYPESAFE_API_KEY set (put it in .env)" }
  let state = `BRIEF\n=====\n${brief}\n\nOUTPUT\n======\n${output}`
  if (state.length > MAX_STATE_CHARS) state = state.slice(0, MAX_STATE_CHARS) + "\n[…truncated]"
  const body = {
    state,
    model: spec.model ?? "jev-latest",
    questions: {
      outcome: {
        type: "choice",
        instructions: "Judge whether the OUTPUT satisfies the BRIEF: its goal, constraints, output format and 'Done when' criteria.",
        criteria: {
          success: "The OUTPUT fully accomplishes the BRIEF's goal and meets its done criteria and format.",
          not_success: "The OUTPUT is missing, incomplete, wrong, off-task, ignores constraints, or fails the done criteria.",
        },
      },
    },
  }
  const t0 = Date.now()
  const res = await fetch(JEV_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: abort ?? undefined,
  })
  const text = await res.text()
  if (!res.ok) return { by: name, verdict: "unchecked", error: `Jev HTTP ${res.status}: ${text.slice(0, 300)}` }
  const j = JSON.parse(text)
  const a = j.answers?.outcome ?? {}
  const choice = a.choice === "success" ? "success" : a.choice === "not_success" ? "not_success" : "unchecked"
  const inTok = j.usage?.input_tokens ?? 0
  return {
    by: name,
    model: j.model ?? spec.model,
    verdict: choice,
    confidence: typeof a.confidence === "number" ? a.confidence : a.probabilities?.[a.choice] ?? null,
    probabilities: a.probabilities ?? null,
    reason: null,
    tokens: { input: inTok, output: j.usage?.output_tokens ?? 0 },
    cost: inTok * JEV_PRICE_PER_INPUT_TOKEN,
    ms: Date.now() - t0,
    error: choice === "unchecked" ? `unexpected Jev answer: ${text.slice(0, 200)}` : null,
  }
}

// ---------- LLM checker ----------

async function llm(name, spec, { cfg, brief, output, sandbox, abort }) {
  const profile = normalizeProfile(spec.profile, cfg.profiles[spec.profile])
  if (!profile) return { by: name, verdict: "unchecked", error: `checker profile ${spec.profile} missing` }
  const prompt = `You are a strict reviewer. Decide whether the OUTPUT satisfies the BRIEF (goal, constraints, output format, done criteria). Do not redo the work.

<brief>
${brief}
</brief>

<output>
${output.slice(0, MAX_STATE_CHARS)}
</output>

Reply with only this JSON and nothing else:
{"verdict": "success" | "not_success", "reason": "<one sentence>"}`
  const dir = path.join(sandbox, ".check")
  fs.mkdirSync(dir, { recursive: true })
  const rec = { id: "check", attempt: 1, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0, toolCalls: {} }
  const job = runAgent({
    profile: { ...profile, tools: "none" },
    endpoint: endpointFor(cfg, profile),
    role: "leaf",
    system: "You are a strict, fair reviewer.",
    prompt,
    sandbox: dir,
    rec,
    log: eventLog(null),
    env: {},
    rootGroup: false,
    update() {},
    ctx: { runDir: null },
  })
  abort?.addEventListener?.("abort", job.kill)
  const t0 = Date.now()
  const r = await job.done
  fs.rmSync(dir, { recursive: true, force: true })
  if (r.error || !r.output) return { by: name, verdict: "unchecked", error: r.error ?? "no answer", cost: rec.cost }
  const m = r.output.match(/\{[\s\S]*\}/)
  let j = null
  try {
    j = m && JSON.parse(m[0])
  } catch {}
  const v = j?.verdict === "success" ? "success" : j?.verdict === "not_success" ? "not_success" : "unchecked"
  return { by: name, model: profile.model, verdict: v, confidence: null, reason: j?.reason ?? null, tokens: { input: rec.tokens.input, output: rec.tokens.output }, cost: rec.cost, ms: Date.now() - t0, error: v === "unchecked" ? `unparseable answer: ${r.output.slice(0, 200)}` : null }
}
