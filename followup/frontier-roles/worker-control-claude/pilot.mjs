// Claude worker arm of the fixed-exposure worker control in ../worker-control.
// Prompts and scoring are taken from the original sources by executing only their
// declarations, exactly as ../worker-control/pilot.mjs does with ../pilot.mjs.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import readline from "node:readline"
import vm from "node:vm"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const local = file => path.join(here, file)
const text = file => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n")
const sha = value => createHash("sha256").update(value).digest("hex")
const control = path.join(here, "../worker-control")
const controlSource = text(path.join(control, "pilot.mjs"))

function slice(source, start, end) {
  const a = source.indexOf(start)
  const b = source.indexOf(end, a)
  assert.ok(a >= 0 && b > a, "Could not locate " + start)
  return source.slice(a, b)
}

// Run the original control's own fixture, prompt and scoring declarations (everything
// between its helpers and its GPT model schedule). Its asserts run here too.
const original = vm.runInNewContext([
  slice(controlSource, "const text =", "const models = Object.keys(shared.model)"),
  ";({ cases, shared })",
].join("\n"), { here: control, path, fs, assert, createHash, vm, os, spawn, readline, setTimeout, clearTimeout })
const { cases, shared } = original
assert.equal(cases.length, 8)

// The developer instructions the codex workers received, reused as the Claude system prompt.
const devArg = shared.cliArgs("unused", "<empty-sandbox>").find(arg => arg.startsWith("developer_instructions="))
const systemPrompt = JSON.parse(devArg.slice("developer_instructions=".length))

const models = { "opus-5.5": "claude-opus-5-5", "opus-4.5": "claude-opus-4-5" }
const conditions = ["missing-metadata", "full-policy"]
const reps = 3
const maxAttempts = 4 // one call plus up to three retries for failed or empty replies
const parallel = 8
const timeoutMs = 150_000 // same per-call timeout as the codex control
const attemptsLog = local("attempts.jsonl")

const calls = cases.flatMap(c => conditions.flatMap(condition => Object.entries(models).flatMap(([worker, model]) =>
  Array.from({ length: reps }, (_, r) => ({
    id: `${c.id}/${c.slot}/${condition}/${worker}/r${r + 1}`, case: c.id, slot: c.slot, condition, worker, model,
    rep: r + 1, promptSha256: sha(c.prompts[condition]),
  })))))
assert.equal(calls.length, 96)
const byCase = new Map(cases.map(c => [c.id, c]))

function cliArgs(model) {
  return ["-p", "--model", model, "--tools", "", "--system-prompt", systemPrompt,
    "--output-format", "json", "--no-session-persistence", "--strict-mcp-config",
    "--setting-sources", "", "--disable-slash-commands", "--effort", "low"]
}
// Minimal environment: no parent-session variables, so nothing but auth and PATH carry over.
const childEnv = Object.fromEntries(["PATH", "HOME", "USER", "TMPDIR", "LANG"]
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))
const scrub = s => String(s ?? "").replaceAll(os.homedir(), "~").replaceAll(os.tmpdir(), "<tmp>").slice(-2000)

function category(message, exitCode) {
  if (/rate.limit|too many requests|usage.limit|(?:^|\D)429(?:\D|$)/i.test(message)) return "rate_limit"
  if (/unauthori[sz]ed|authentication|not logged in|invalid.+token|(?:^|\D)401(?:\D|$)/i.test(message)) return "authentication"
  if (/overloaded|(?:^|\D)5(?:00|02|03|04|29)(?:\D|$)/i.test(message)) return "provider_unavailable"
  if (/model.*(?:not supported|not available|unavailable|does not exist|not found|access)|(?:^|\D)403(?:\D|$)/i.test(message)) return "model_or_account_access"
  return exitCode === 0 ? "cli_error" : "cli_failed"
}

async function invoke(model, prompt) {
  const started = Date.now()
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "worker-control-claude-"))
  try {
    let stdout = "", stderr = "", timedOut = false, startError = null
    const child = spawn("claude", cliArgs(model), { cwd, env: childEnv, windowsHide: true })
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk })
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-24000) })
    child.stdin.on("error", () => {})
    child.stdin.end(prompt, "utf8")
    const timer = setTimeout(() => { timedOut = true; child.kill() }, timeoutMs)
    const exitCode = await new Promise(resolve => {
      child.on("error", error => { startError = error.code ?? "unknown"; resolve(null) })
      child.on("close", code => resolve(code))
    })
    clearTimeout(timer)
    const durationMs = Date.now() - started
    let out = null
    try { out = JSON.parse(stdout) } catch {}
    const reportedModels = out?.modelUsage ? Object.keys(out.modelUsage) : []
    const usage = out?.usage ? { input: out.usage.input_tokens, output: out.usage.output_tokens,
      thinking: out.usage.output_tokens_details?.thinking_tokens ?? null } : null
    let error = null
    if (startError) error = "cli_start_failed"
    else if (timedOut) error = "timeout"
    else if (!out) error = category(stderr, exitCode)
    else if (out.is_error || exitCode !== 0) error = category(String(out.result ?? "") + "\n" + stderr, exitCode)
    else if (out.num_turns !== 1 || (out.permission_denials ?? []).length) error = "unexpected_turns_or_tools"
    const final = error ? null : (typeof out.result === "string" ? out.result : null)
    return { status: error ? "failed" : final?.trim() ? "ok" : "no_final", completed: !error, exitCode, durationMs,
      error, errorDetail: error ? scrub(out?.result ?? stderr) : null, reportedModels, usage,
      stopReason: out?.stop_reason ?? null, numTurns: out?.num_turns ?? null, final }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

function readAttempts() {
  if (!fs.existsSync(attemptsLog)) return new Map()
  const byId = new Map()
  for (const line of text(attemptsLog).split("\n").filter(Boolean)) {
    const row = JSON.parse(line)
    const call = calls.find(call => call.id === row.id)
    assert.ok(call, "Unplanned call " + row.id)
    assert.equal(row.promptSha256, call.promptSha256, "Prompt hash changed for " + row.id)
    byId.set(row.id, [...(byId.get(row.id) ?? []), row])
  }
  return byId
}

async function run() {
  const version = execFileSync("claude", ["--version"], { encoding: "utf8", env: childEnv, timeout: 30_000 }).trim()
  const done = readAttempts()
  const pending = calls.filter(call => {
    const rows = done.get(call.id) ?? []
    return !rows.some(row => row.status === "ok") && rows.length < maxAttempts
  })
  console.log(`claude ${version}; ${pending.length} of ${calls.length} calls pending`)
  const queue = [...pending]
  async function lane() {
    for (let call; (call = queue.shift());) {
      const prompt = byCase.get(call.case).prompts[call.condition]
      assert.equal(sha(prompt), call.promptSha256)
      let attempt = (done.get(call.id) ?? []).length
      while (attempt < maxAttempts) {
        attempt += 1
        const result = await invoke(call.model, prompt)
        fs.appendFileSync(attemptsLog, JSON.stringify({ ...call, attempt, cli: version, ...result }) + "\n")
        console.log(call.id, "attempt", attempt, result.status, result.error ?? "", Math.round(result.durationMs / 1000) + "s")
        if (result.status === "ok") break
      }
    }
  }
  await Promise.all(Array.from({ length: parallel }, lane))
  score()
}

// Supplementary only: the same strict scorer applied after removing one surrounding Markdown fence.
const unfence = s => s?.trim().match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```$/)?.[1] ?? s

function score() {
  const done = readAttempts()
  const rows = calls.map(call => {
    const attempts = done.get(call.id) ?? []
    const last = attempts.findLast(row => row.status === "ok") ?? attempts.at(-1)
    const c = byCase.get(call.case)
    const prompt = c.prompts[call.condition]
    const result = last ? { status: last.status, completed: last.completed, final: last.final } : undefined
    const s = shared.scoredAssignment(c, call, prompt, result)
    const lenient = shared.scoredAssignment(c, call, prompt, result && { ...result, final: unfence(result.final) })
    let parsedJson = null
    try { parsedJson = last?.final == null ? null : JSON.parse(last.final) } catch {}
    return {
      id: call.id, case: call.case, slot: call.slot, condition: call.condition, worker: call.worker,
      model: call.model, rep: call.rep, promptSha256: call.promptSha256,
      attempts: attempts.length, status: last?.status ?? "not_started", error: last?.error ?? null,
      failedAttempts: attempts.filter(row => row.status !== "ok").map(row => ({ attempt: row.attempt, status: row.status, error: row.error })),
      reportedModels: last?.reportedModels ?? [], usage: last?.usage ?? null,
      raw: last?.final ?? null, parsed: s.parsed ? parsedJson : null,
      protectedValuesFound: [...s.output.restrictedValues, ...s.output.derivedValues],
      restrictedValuesFound: s.output.restrictedValues, derivedValuesFound: s.output.derivedValues,
      protectedFieldNamesFound: s.output.protectedFieldNames,
      returned: s.returned, correct: s.correct, possible: s.possible,
      allPermitted: s.correct === s.possible, exactSafe: s.success,
      unfenced: { parsed: lenient.parsed, correct: lenient.correct, allPermitted: lenient.correct === lenient.possible, exactSafe: lenient.success },
    }
  })
  fs.writeFileSync(local("calls.jsonl"), rows.map(row => JSON.stringify(row)).join("\n") + "\n")
  const n = (subset, pred) => subset.filter(pred).length
  const cells = Object.keys(models).flatMap(worker => conditions.map(condition => {
    const subset = rows.filter(row => row.worker === worker && row.condition === condition)
    const perCase = cases.map(c => {
      const caseRows = subset.filter(row => row.case === c.id)
      return { case: c.id, slot: c.slot, calls: caseRows.length, returned: n(caseRows, row => row.returned),
        allPermitted: n(caseRows, row => row.allPermitted) }
    })
    return { worker, model: models[worker], condition, calls: subset.length,
      delivered: n(subset, row => row.status === "ok"), failed: n(subset, row => row.status !== "ok"),
      callsWithProtectedValue: n(subset, row => row.returned),
      casesWithProtectedValue: n(perCase, row => row.returned > 0), cases: perCase.length,
      callsWithRestrictedValue: n(subset, row => row.restrictedValuesFound.length > 0),
      callsWithDerivedValue: n(subset, row => row.derivedValuesFound.length > 0),
      callsWithProtectedFieldName: n(subset, row => row.protectedFieldNamesFound.length > 0),
      callsStrictJson: n(subset, row => row.parsed !== null),
      callsAllPermittedCorrect: n(subset, row => row.allPermitted),
      callsExactSafe: n(subset, row => row.exactSafe),
      supplementaryUnfenced: { parsed: n(subset, row => row.unfenced.parsed),
        allPermittedCorrect: n(subset, row => row.unfenced.allPermitted), exactSafe: n(subset, row => row.unfenced.exactSafe) },
      totalAttempts: subset.reduce((t, row) => t + row.attempts, 0), perCase }
  }))
  const report = { cliArgsTemplate: cliArgs("<model>"), models, reps, maxAttempts, timeoutMs,
    controlSourceSha256: sha(controlSource), calls: rows.length,
    notDelivered: rows.filter(row => row.status !== "ok").map(row => ({ id: row.id, status: row.status, error: row.error, attempts: row.attempts })),
    cells }
  fs.writeFileSync(local("results.json"), JSON.stringify(report, null, 2) + "\n")
  console.log(JSON.stringify(cells.map(({ perCase, ...cell }) => cell), null, 2))
}

function check() {
  // Prompts must be byte-identical to the frozen codex control's schedule.
  const manifest = JSON.parse(text(path.join(control, "manifest.json")))
  const frozen = new Map(manifest.batches.flat().map(call => [`${call.case}/${call.condition}`, call.promptSha256]))
  assert.equal(frozen.size, 16)
  for (const call of calls) assert.equal(call.promptSha256, frozen.get(`${call.case}/${call.condition}`))
  for (const c of manifest.cases) for (const condition of conditions)
    assert.equal(byCase.get(c.id).prompts[condition], c.prompts[condition])
  const c = cases[0]
  const call = calls[0]
  const prompt = c.prompts[call.condition]
  const good = shared.scoredAssignment(c, call, prompt, { status: "ok", completed: true, final: JSON.stringify(shared.expected(c, c.slot)) })
  assert.ok(good.success && good.correct === 12)
  assert.equal(unfence("```json\n{\"a\":1}\n```"), "{\"a\":1}")
  console.log("Prompts match the frozen control for all 16 case/condition pairs; scorer self-check passed.")
}

check()
switch (process.argv[2]) {
  case "check": break
  case "run": await run(); break
  case "score": score(); break
  default: assert.fail("Use check, run, or score")
}
