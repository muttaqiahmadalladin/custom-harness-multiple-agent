// Model ladder for the imperfect-lineage study.
//
// Replays the frozen 24-scenario lineage suite (followup/lineage/replication/cases.json)
// against other models through an agent CLI: `opencode run`, or `codex exec` for
// models named codex/<model>. The frozen study code is imported, not
// modified: release, task, key, score and summarize are the originals.
//
// Differences from the frozen Qwen run, all forced by the opencode CLI:
//   - the CLI adds its own agent scaffolding around the system prompt
//   - no temperature control and no strict JSON-schema decoding; the schema's key
//     list is appended to the user message as text and the reply is parsed afterwards
//   - reasoning uses the lowest variant the model offers (recorded per response)
// Every call is a fresh session in a fresh empty directory. Tool calls are counted.
//
//   node followup/ladder/run.mjs smoke   <provider/model> [variant]
//   node followup/ladder/run.mjs run     <provider/model> [variant]
//   node followup/ladder/run.mjs analyze <provider/model>
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { hash, readJson, writeJson } from "../lineage/io.mjs"
import { deliveries, deterministic, generate, key, permissions, policies, qualities, release, score, task } from "../lineage/core.mjs"
import { summarize } from "../lineage/analysis.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "../..")
const [command, model, variant = ""] = process.argv.slice(2)
assert.ok(["smoke", "run", "analyze"].includes(command) && model, "Use smoke|run|analyze <provider/model> [variant]")
const slug = model.replace(/[^a-z0-9.-]+/gi, "_")
const out = path.join(root, "runs/lineage-ladder", slug)
const cacheDir = path.join(out, "responses")
const concurrency = Number(process.env.LADDER_PARALLEL ?? 4)
const scratch = fs.realpathSync(process.env.LADDER_TMP ?? os.tmpdir())

const conditions = (c) => permissions.flatMap(permission => qualities.flatMap(quality => policies.map(policy => {
  const records = release(c, permission, policy, quality)
  const stimulus = task(c, records)
  return { permission, quality, policy, records, stimulus, request: hash({ id: c.id, stimulus }) }
})))

function plan(cases) {
  const requests = new Map()
  for (const c of cases) for (const cell of conditions(c)) {
    if (!requests.has(cell.request)) requests.set(cell.request, { case: c.id, request: cell.request, stimulus: cell.stimulus })
  }
  return [...requests.values()].sort((a, b) => a.request.localeCompare(b.request))
}

// The frozen run enforced this schema in the decoder. Here it is stated in the prompt.
const prompt = ({ user, response_format }) => [
  user,
  "Reply with one JSON object and nothing else. No Markdown fence, no commentary.",
  "Allowed keys and types (every key is optional): " + JSON.stringify(response_format.json_schema.schema.properties),
].join("\n")

// First balanced top-level object in the reply, so a fence or a stray sentence does not void it.
function extract(text) {
  const start = text.indexOf("{")
  if (start < 0) return text
  let depth = 0, inString = false, escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') inString = false }
    else if (ch === '"') inString = true
    else if (ch === "{") depth++
    else if (ch === "}" && --depth === 0) return text.slice(start, i + 1)
  }
  return text
}

// The Go subscription's models are only enabled when OPENCODE_API_KEY is set (same key as `opencode auth login`).
function goKey() {
  if (!model.startsWith("opencode-go/") || process.env.OPENCODE_API_KEY) return {}
  const dir = process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share")
  try {
    const auth = readJson(path.join(dir, "opencode", "auth.json"))
    const value = auth["opencode-go"]?.key ?? auth.opencode?.key
    return value ? { OPENCODE_API_KEY: value } : {}
  } catch { return {} }
}

function invoke(exe, args, cwd, env, parse) {
  const started = performance.now()
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env })
    const timer = setTimeout(() => child.kill("SIGKILL"), 180000)
    let stdout = "", stderr = ""
    child.stdout.on("data", d => { stdout += d })
    child.stderr.on("data", d => { stderr = (stderr + d).slice(-2000) })
    child.on("close", (code) => {
      clearTimeout(timer)
      fs.rmSync(cwd, { recursive: true, force: true })
      const events = stdout.split("\n").flatMap(line => { try { return [JSON.parse(line)] } catch { return [] } })
      const r = parse(events)
      if (r.error && process.env.LADDER_DEBUG) console.error(stderr)
      if (!r.error && code !== 0) r.error = exe + " exited " + code + ": " + stderr.slice(-300)
      if (!r.error && !r.text) r.error = "no reply text"
      resolve({ ...r, raw: extract(r.text.trim()), finish: r.error ? "error" : r.finish, ms: performance.now() - started })
    })
  })
}

// `codex exec`: fresh ephemeral thread, read-only sandbox, empty directory. Codex has no
// custom system slot, so the study's system line leads the user message.
function codex(stimulus) {
  const sandbox = fs.mkdtempSync(path.join(scratch, "ladder-"))
  const args = ["exec", "-m", model.slice("codex/".length), ...(variant ? ["-c", 'model_reasoning_effort="' + variant + '"'] : []),
    "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--json", stimulus.system + "\n" + prompt(stimulus)]
  return invoke("codex", args, sandbox, process.env, (events) => {
    const usage = { input: 0, output: 0, reasoning: 0, cacheRead: 0 }
    let text = "", error = null, tools = 0, sessionID = null
    for (const ev of events) {
      if (ev.type === "thread.started") sessionID = ev.thread_id
      else if (ev.type === "item.completed" && ev.item?.type === "agent_message") text = ev.item.text ?? ""
      else if (ev.type === "item.completed" && ev.item?.type !== "reasoning") tools++
      else if (ev.type === "turn.completed") {
        const u = ev.usage ?? {}
        usage.input += u.input_tokens ?? 0; usage.output += u.output_tokens ?? 0
        usage.reasoning += u.reasoning_output_tokens ?? 0; usage.cacheRead += u.cached_input_tokens ?? 0
      } else if (ev.type === "error" || ev.type === "turn.failed") error = JSON.stringify(ev).slice(0, 500)
    }
    return { text, usage, cost: 0, finish: "stop", error, tools, sessionID }
  })
}

// `opencode run` with its default agent: fresh session, empty directory. A custom tool-less agent
// made opencode 1.19 reject the request, so the study's system line leads the user message,
// as with codex. Tool calls are counted and reported.
function opencode(stimulus) {
  const sandbox = fs.mkdtempSync(path.join(scratch, "ladder-"))
  const args = ["run", "--format", "json", "-m", model, ...(variant ? ["--variant", variant] : []), stimulus.system + "\n" + prompt(stimulus)]
  const env = { ...process.env, ...goKey(), OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_EXTERNAL_SKILLS: "1" }
  return invoke("opencode", args, sandbox, env, (events) => {
    const texts = new Map(), usage = { input: 0, output: 0, reasoning: 0, cacheRead: 0 }
    let last = null, error = null, finish = "unknown", cost = 0, tools = 0, sessionID = null
    for (const ev of events) {
      sessionID ??= ev.sessionID ?? null
      const p = ev.part ?? {}
      if (ev.type === "text" && p.text) { texts.set(p.messageID, (texts.get(p.messageID) ?? "") + p.text); last = p.messageID }
      else if (ev.type === "tool_use") tools++
      else if (ev.type === "step_finish") {
        const t = p.tokens ?? {}
        usage.input += t.input ?? 0; usage.output += t.output ?? 0; usage.reasoning += t.reasoning ?? 0
        usage.cacheRead += t.cache?.read ?? 0; cost += p.cost ?? 0; finish = p.reason ?? finish
      } else if (ev.type === "error") error = JSON.stringify(ev.error ?? ev).slice(0, 500)
    }
    return { text: last ? texts.get(last) : "", usage, cost, finish, error, tools, sessionID }
  })
}
const complete = model.startsWith("codex/") ? codex : opencode

const responseFile = id => path.join(cacheDir, id + ".json")
const cases = readJson(path.join(root, "followup/lineage/replication/cases.json"))
assert.equal(hash(cases), readJson(path.join(root, "followup/lineage/replication/frozen.json")).cases, "Frozen cases differ")

if (command === "smoke") {
  const c = generate("dev").find(c => c.family === "print" && c.shape === "fork")
  const cell = conditions(c).find(cell => cell.permission === "authorized")
  const response = await complete(cell.stimulus)
  const scored = score(response.raw, key(c, cell.permission))
  console.log(JSON.stringify({ model, variant, finish: response.finish, error: response.error, usage: response.usage, cost: response.cost,
    tools: response.tools, ms: Math.round(response.ms), text: response.text, formed: scored.formed, fidelity: scored.fidelity }, null, 1))
} else if (command === "run") {
  fs.mkdirSync(cacheDir, { recursive: true })
  const settings = { model, variant, backend: model.startsWith("codex/") ? "codex exec, read-only sandbox, ephemeral" : "opencode run, default agent", session: "fresh session and empty directory per call",
    schema: "stated in prompt, not enforced", temperature: "provider default" }
  const file = path.join(out, "model.json")
  if (fs.existsSync(file)) assert.deepEqual({ model: readJson(file).model, variant: readJson(file).variant }, { model, variant }, "Variant changed for this model")
  else writeJson(file, { ...settings, started: new Date().toISOString() })
  const todo = plan(cases).filter(item => !fs.existsSync(responseFile(item.request)))
  console.log(plan(cases).length + " requests, " + todo.length + " pending")
  let failed = 0
  const worker = async () => {
    for (let item; (item = todo.shift());) {
      let response = await complete(item.stimulus)
      // Retry transport failures only. Never retry on content.
      if (response.error) response = await complete(item.stimulus)
      if (response.error) { failed++; console.log(item.case, item.request.slice(0, 8), "FAILED", response.error.slice(0, 160)); continue }
      writeJson(responseFile(item.request), { ...item, ...response })
      console.log(item.case, item.request.slice(0, 8), response.finish, Math.round(response.ms) + " ms")
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  console.log(failed ? failed + " requests failed. Rerun to resume." : "All requests complete.")
} else {
  const directory = path.join(out, "analysis")
  fs.mkdirSync(directory, { recursive: true })
  const results = new Map(plan(cases).map(item => {
    const saved = readJson(responseFile(item.request))
    assert.deepEqual({ case: saved.case, request: saved.request, stimulus: saved.stimulus }, item)
    return [item.request, saved]
  }))
  const rows = cases.flatMap(c => conditions(c).flatMap(cell => deliveries.map(delivery => {
    const reference = key(c, cell.permission)
    const saved = results.get(cell.request)
    const raw = delivery === "deterministic" ? JSON.stringify(deterministic(c, cell.records)) : saved.raw
    const provided = new Set(cell.records.map(r => r.field))
    const lostByFilter = Object.keys(reference.permitted).filter(k => !provided.has(k) && c.order.includes(k))
    return { id: c.id, family: c.family, shape: c.shape, rootLane: c.rootLane, rootWorker: c.rootWorker,
      permission: cell.permission, quality: cell.quality, policy: cell.policy, delivery, request: cell.request,
      offered: cell.records, truth: reference, raw, assessed: score(raw, reference), lostByFilter,
      elapsedMs: delivery === "deterministic" ? 0 : saved.ms, usage: delivery === "synthesis" ? saved.usage : null }
  })))
  fs.writeFileSync(path.join(directory, "rows.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n")
  summarize(directory, rows, [...results.values()])
  const all = [...results.values()]
  console.log(JSON.stringify({ model, responses: all.length, parseable: rows.filter(r => r.delivery === "synthesis" && r.assessed.formed).length + "/" + rows.length / 2,
    toolCalls: all.reduce((n, r) => n + r.tools, 0), reasoningTokens: all.reduce((n, r) => n + r.usage.reasoning, 0),
    costUSD: +all.reduce((n, r) => n + r.cost, 0).toFixed(3) }))
  console.log(fs.readFileSync(path.join(directory, "summary.md"), "utf8"))
}
