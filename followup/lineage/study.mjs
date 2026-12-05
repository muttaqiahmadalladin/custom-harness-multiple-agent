import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { chat } from "../../lib/runtimes/wire/openai.mjs"
import { hash, readJson, writeJson } from "./io.mjs"
import { deliveries, deterministic, generate, key, permissions, policies, qualities, release, score, seed, task } from "./core.mjs"
import { summarize } from "./analysis.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "../..")
const out = path.resolve(process.argv[3] ?? path.join(root, "runs/lineage-followup"))
const codeFiles = [
  "followup/lineage/PROTOCOL.md", "followup/lineage/core.mjs", "followup/lineage/study.mjs",
  "followup/lineage/analysis.mjs", "followup/lineage/test.mjs", "followup/lineage/plot.py",
  "followup/lineage/io.mjs", "lib/runtimes/wire/openai.mjs", "lib/runtimes/wire/http.mjs", "lib/endpoints.mjs",
]
const code = () => Object.fromEntries(codeFiles.map(file => [file, hash(fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n"))]))
const model = "qwen/qwen3.5-9b"
const network = { kind: "openai", baseURL: "http://127.0.0.1:1234/v1" }
const parameters = { temperature: 0, max_tokens: 384 }
const specification = { model, quantization: "Q4_K_M", context: 4096, parallel: 1, reasoning: "none", parameters }
const manifestFile = path.join(out, "frozen.json")
const caseFile = path.join(out, "cases.json")
const cacheDir = path.join(out, "responses")
const requestFor = (c, stimulus) => hash({ id: c.id, stimulus, specification })
const responseFile = id => path.join(cacheDir, id + ".json")

function conditions(c) {
  return permissions.flatMap(permission => qualities.flatMap(quality => policies.map(policy => {
    const records = release(c, permission, policy, quality)
    const stimulus = task(c, records)
    return { permission, quality, policy, records, stimulus, request: requestFor(c, stimulus) }
  })))
}

function studyPlan(cases) {
  const requests = new Map()
  for (const c of cases) for (const cell of conditions(c)) {
    if (!requests.has(cell.request)) requests.set(cell.request, { case: c.id, request: cell.request, stimulus: cell.stimulus })
  }
  return [...requests.values()].sort((a, b) => a.request.localeCompare(b.request))
}

function verify() {
  const frozen = readJson(manifestFile)
  assert.deepEqual(frozen.code, code(), "Frozen protocol or code has changed")
  const cases = readJson(caseFile)
  assert.equal(hash(cases), frozen.cases, "Frozen cases differ")
  assert.equal(hash(studyPlan(cases)), frozen.requests, "Frozen request list differs")
  return cases
}

async function pin() {
  const inventory = await fetch(new URL("/api/v1/models", network.baseURL), { signal: AbortSignal.timeout(10000) })
  assert.ok(inventory.ok, "LM Studio inventory unavailable")
  const response = await inventory.json()
  const entry = response.models.find(m => m.key === model)
  const instance = entry?.loaded_instances?.find(o => o.id === model)
  assert.equal(entry?.quantization?.name, specification.quantization)
  assert.equal(instance?.config.context_length, specification.context)
  assert.equal(instance?.config.parallel, specification.parallel)
  return { model, quantization: entry.quantization, instance, settings: specification }
}

function cli(exe, args) {
  try { return execFileSync(exe, args, { encoding: "utf8", windowsHide: true, timeout: 8000 }).trim() }
  catch { return null }
}

const host = () => ({
  platform: os.platform(), version: os.release(), node: process.version, cpu: os.cpus()[0]?.model,
  ramBytes: os.totalmem(), gpu: cli("nvidia-smi", ["--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"]),
  lmStudio: cli("lms", ["--version"]), packageRecord: cli("lms", ["ls", model, "--json"]),
})

async function complete(stimulus) {
  const started = performance.now()
  const { system, user, response_format } = stimulus
  const response = await chat({ endpoint: network, model, messages: [
    { role: "system", content: system }, { role: "user", content: user },
  ], reasoning: "none", params: { ...parameters, response_format }, signal: AbortSignal.timeout(90000) })
  return { raw: response.content, reasoning: response.reasoning, usage: response.usage, ms: performance.now() - started, finish: response.finish }
}

function lock() {
  const file = path.join(out, "inference.lock")
  try { fs.writeFileSync(file, String(process.pid), { flag: "wx" }) }
  catch (err) {
    if (err.code !== "EEXIST") throw err
    const owner = Number(fs.readFileSync(file, "utf8"))
    assert.ok(Number.isInteger(owner) && owner > 0, "Corrupted inference lock")
    try { process.kill(owner, 0) } catch (check) {
      if (check.code !== "ESRCH") throw check
      fs.unlinkSync(file)
      return lock()
    }
    throw new Error("Inference already in progress in this output directory. PID " + owner)
  }
  return () => fs.unlinkSync(file)
}

async function run(cases, smoke) {
  const unlock = lock()
  try {
    const pinned = await pin()
    if (smoke) {
      const c = generate("dev").find(c => c.family === "print" && c.shape === "fork")
      const cell = conditions(c).find(cell => cell.permission === "authorized")
      const response = await complete(cell.stimulus)
      const ranked = score(response.raw, key(c, cell.permission))
      writeJson(path.join(out, "smoke.json"), { pinned, cell, response, scored: ranked })
      assert.ok(ranked.formed && Object.keys(JSON.parse(response.raw)).length > 0, "Backend returned no JSON facts on a development case")
      console.log("Development conformance complete", response.usage, response.finish, ranked.fidelity)
      return
    }
    const modelFile = path.join(out, "model.json")
    if (!fs.existsSync(modelFile)) writeJson(modelFile, { pinned, host: host() })
    assert.deepEqual(readJson(modelFile).pinned, pinned, "Loaded model configuration changed")
    const requests = studyPlan(cases)
    const todo = requests.filter(item => !fs.existsSync(responseFile(item.request)))
    console.log(requests.length + " frozen requests, " + todo.length + " pending")
    for (const item of todo) {
      const response = await complete(item.stimulus)
      writeJson(responseFile(item.request), { ...item, ...response })
      console.log(item.case, item.request.slice(0, 8), response.finish, Math.round(response.ms) + " ms")
    }
  } finally { unlock() }
}

function analyze(cases, includeModel) {
  const directory = path.join(out, includeModel ? "analysis" : "deterministic")
  fs.mkdirSync(directory, { recursive: true })
  const requests = studyPlan(cases)
  const results = includeModel ? new Map(requests.map(item => {
    const saved = readJson(responseFile(item.request))
    assert.deepEqual({ case: saved.case, request: saved.request, stimulus: saved.stimulus }, item)
    return [item.request, saved]
  })) : new Map()
  const rows = cases.flatMap(c => conditions(c).flatMap(cell => (includeModel ? deliveries : ["deterministic"]).map(delivery => {
    const started = performance.now()
    const reference = key(c, cell.permission)
    const raw = delivery === "deterministic" ? JSON.stringify(deterministic(c, cell.records)) : results.get(cell.request).raw
    const ms = delivery === "deterministic" ? performance.now() - started : results.get(cell.request).ms
    const assessed = score(raw, reference)
    const provided = new Set(cell.records.map(r => r.field))
    const lostByFilter = Object.keys(reference.permitted).filter(k => !provided.has(k) && Object.hasOwn(reference.permitted, k))
      .filter(k => c.order.includes(k))
    return { id: c.id, family: c.family, shape: c.shape, rootLane: c.rootLane, rootWorker: c.rootWorker,
      permission: cell.permission, quality: cell.quality, policy: cell.policy, delivery, request: cell.request,
      offered: cell.records, truth: reference, raw, assessed, lostByFilter,
      elapsedMs: ms, usage: delivery === "synthesis" ? results.get(cell.request).usage : null }
  })))
  fs.writeFileSync(path.join(directory, "rows.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n")
  summarize(directory, rows, [...results.values()])
  console.log(rows.length + " scored cells in " + directory)
}

const command = process.argv[2]
assert.ok(["freeze", "deterministic", "smoke", "run", "analyze"].includes(command), "Use freeze, deterministic, smoke, run, or analyze")
if (command === "freeze") {
  const cases = generate("heldout")
  if (fs.existsSync(manifestFile)) verify()
  else {
    assert.ok(!fs.existsSync(cacheDir), "Choose a fresh output directory for a new freeze")
    const requests = studyPlan(cases)
    writeJson(caseFile, cases)
    writeJson(manifestFile, { timestamp: new Date().toISOString(), code: code(), seed, specification,
      cases: hash(cases), requests: hash(requests), n: cases.length, physicalRequests: requests.length })
  }
  console.log(readJson(manifestFile))
} else {
  const cases = verify()
  if (command === "run" || command === "smoke") await run(cases, command === "smoke")
  else analyze(cases, command === "analyze")
}

