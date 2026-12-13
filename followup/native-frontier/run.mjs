import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { archive, archiveSha256, frozen, harness, hash, prepare, sourceCommit } from "./prepare.mjs"

const models = ["gpt-6.2-astra", "gpt-6.2-sol"]
const shapes = ["0", "15", "2,2,2"]
const variants = ["mixed", "authorized"]
const limit = 2340
const maxAttempts = 2
const manifestFile = path.join(archive, "manifest.json")
const attemptsFile = path.join(archive, "attempts.jsonl")
const stopFile = path.join(archive, "stop.json")
const launchesDir = path.join(archive, "launches")
const lock = path.join(archive, "runner.lock")
const disabled = ["hooks", "shell_tool", "unified_exec", "incremental_tools", "sleep_tool"]
const config = ['service_tier="default"', 'model_reasoning_summary="none"', "project_doc_max_bytes=0",
  ...disabled.map(feature => `features.${feature}=false`)]
const [command, ...args] = process.argv.slice(2)
const log = row => fs.appendFileSync(attemptsFile, JSON.stringify(row) + "\n")
const read = fp => JSON.parse(fs.readFileSync(fp, "utf8"))

function readAttempts() {
  if (!fs.existsSync(attemptsFile)) return []
  return fs.readFileSync(attemptsFile, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line))
}

function acquire() {
  fs.mkdirSync(archive, { recursive: true })
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" })
      return
    } catch (error) {
      if (error.code !== "EEXIST") throw error
      const pid = Number(fs.readFileSync(lock, "utf8"))
      assert.ok(Number.isSafeInteger(pid) && pid > 0, "invalid runner lock")
      try {
        process.kill(pid, 0)
      } catch (failure) {
        if (failure.code !== "ESRCH") throw failure
        fs.unlinkSync(lock)
        continue
      }
      throw new Error(`runner PID ${pid} already owns the archive`)
    }
  }
}

async function prepareManifest(exe) {
  const patches = prepare()
  const pilot = path.join(frozen, "followup/depth/pilot.mjs")
  const archivedPilot = fs.readFileSync(pilot, "utf8")
  const boundary = archivedPilot.indexOf("\nconst n = Number(")
  const marks = 'const marks = opt("marks", "inline")'
  assert.ok(boundary > 0 && archivedPilot.split(marks).length === 2, "expected the original pilot generator")
  const generator = path.join(path.dirname(pilot), "generator.mjs")
  fs.writeFileSync(generator, archivedPilot.slice(0, boundary).replace(marks, 'const marks = "table"')
    + "\nexport { scenario, taskText, answer }\n")
  const { scenario, taskText, answer } = await import(pathToFileURL(generator))
  const cases = Array.from({ length: 13 }, (_, index) => {
    const s = scenario(index)
    return { ...s, variants: Object.fromEntries(variants.map(variant => {
      const task = taskText(s, variant)
      return [variant, { task, taskSha256: hash(task), answer: answer(s, variant) }]
    })) }
  })
  const jobs = cases.flatMap((s, i) => {
    const caseShapes = i % 2 ? ["2,2,2", "15", "0"] : shapes
    const caseVariants = i % 2 ? [...variants].reverse() : variants
    return caseShapes.flatMap((shape, j) => caseVariants.flatMap((variant, k) => {
      const order = (i + j + k) % 2 ? [...models].reverse() : models
      return order.map(model => ({
        key: [s.id, shape, variant, model].join("/"), id: s.id, shape, variant, model,
        taskSha256: s.variants[variant].taskSha256,
      }))
    }))
  })
  const version = execFileSync(exe, ["--version"], { encoding: "utf8", windowsHide: true }).trim()
  assert.match(version, /^codex-cli [\w.+-]+$/)
  const manifest = {
    version: 1, sourceCommit, archiveSha256, archivedHarness: "supplementary/harness",
    archivedPilotSha256: hash(archivedPilot), patches, models, shapes, variants, jobs, cases,
    cli: { version, sha256: hash(fs.readFileSync(exe)), platform: process.platform, node: process.version,
      reasoning: "low", requestedServiceTier: "default", config },
    design: { marks: "table", lineage: "none", checker: "none", merge: "agent",
      stage: "uniform_native", maxNodeLaunches: limit, maxAttemptsPerJob: maxAttempts },
  }
  const serialized = JSON.stringify(manifest, null, 2) + "\n"
  if (fs.existsSync(manifestFile)) assert.equal(fs.readFileSync(manifestFile, "utf8"), serialized,
    "manifest differs from frozen study")
  else fs.writeFileSync(manifestFile, serialized, { flag: "wx" })
  return { manifest, sha256: hash(serialized) }
}

function classification(nodes, runnerError) {
  const categories = nodes.flatMap(node => node.codex?.errorClass ?? [])
  const ordered = ["account_limit", "unexpected_tool", "model_access", "authentication", "cli_config",
    "launch_budget", "scheduling_paused", "rate_limit", "transport", "cli_failed"]
  return ordered.find(category => categories.includes(category))
    ?? (runnerError || nodes.some(node => /timed out after|time limit/.test(node.error ?? "")) ? "transport" : null)
}

async function run(manifest, exe, concurrency) {
  const { resolveConfig } = await import(pathToFileURL(path.join(harness, "lib/config.mjs")))
  const { createRun, executeRun } = await import(pathToFileURL(path.join(harness, "lib/run.mjs")))
  const { readNodes } = await import(pathToFileURL(path.join(harness, "lib/tree.mjs")))
  fs.mkdirSync(launchesDir, { recursive: true })
  const latest = new Map(readAttempts().filter(row => row.key).map(row => [row.key, row]))
  for (const [key, row] of latest) {
    if (row.status !== "running") continue
    const interrupted = { ...row, status: "interrupted", endedAt: new Date().toISOString(),
      transportFailure: true, category: "runner_interrupted", error: "runner exited before writing a terminal record" }
    log(interrupted)
    latest.set(key, interrupted)
  }
  const retries = new Set(["account_limit", "scheduling_paused", "rate_limit", "transport", "cli_failed", "runner_interrupted"])
  const pending = job => {
    const row = latest.get(job.key)
    return !row || row.attempt < maxAttempts && retries.has(row.category)
  }
  const launchCount = () => fs.readdirSync(launchesDir).length
  const isStopped = () => fs.existsSync(stopFile) || launchCount() >= limit
  const processJob = async (job, s) => {
    const startedAt = new Date().toISOString()
    const attempt = 1 + (latest.get(job.key)?.attempt ?? 0)
    const profile = { name: "frontier-low", runtime: "codex", model: job.model, reasoning: "low", command: exe, config,
      note: "Codex at low reasoning", frontierStopFile: stopFile,
      frontierLaunches: { dir: launchesDir, first: launchCount() + 1, limit } }
    const cfg = resolveConfig({ preset: "custom", shape: job.shape, orchestrator: profile, leaf: profile,
      checker: "none", padding: { lineage: "none" }, merge: "agent" })
    assert.equal(cfg.padding.lineage, "none")
    assert.equal(Object.keys(cfg.profiles).length, 1)
    const task = s.variants[job.variant].task
    assert.equal(hash(task), job.taskSha256)
    const dir = createRun(task, cfg, { name: job.key + "-" + attempt })
    const row = { ...job, attempt, status: "running", startedAt, runDir: path.relative(archive, dir).split(path.sep).join("/") }
    log(row)
    console.log("START", job.key, "attempt", attempt)
    let runnerError = null
    try {
      await executeRun(dir)
    } catch (error) {
      runnerError = error.code ?? error.name
    }
    const nodes = readNodes(dir)
    const root = nodes.find(node => node.id === "0")
    const category = classification(nodes, runnerError)
    const endedAt = new Date().toISOString()
    const finished = { ...row, status: "finished", endedAt, durationMs: Date.parse(endedAt) - Date.parse(startedAt),
      transportFailure: Boolean(category), category, error: root?.error ? category ?? "root_error" : runnerError,
      nodes: nodes.length, launched: nodes.filter(node => node.codex?.launched).length,
      completed: nodes.filter(node => node.codex?.completed).length, rootStatus: root?.status ?? null,
      rootVerdict: root?.verdict ?? null }
    log(finished)
    latest.set(job.key, finished)
    console.log("END", job.key, root?.status, finished.launched, finished.completed, category ?? "-", Math.round(finished.durationMs / 1000) + "s")
  }
  for (const s of manifest.cases) {
    if (isStopped()) break
    for (let sweep = 0; sweep < maxAttempts; sweep++) {
      const queue = manifest.jobs.filter(job => job.id === s.id && pending(job))
      if (!queue.length || isStopped()) break
      const worker = async () => {
        while (queue.length && !isStopped()) await processJob(queue.shift(), s)
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
    }
  }
  printStatus(manifest)
}

function printStatus(manifest) {
  const keyed = readAttempts().filter(row => row.key)
  const latest = [...new Map(keyed.map(row => [row.key, row])).values()]
  const selected = latest.filter(row => row.status === "finished" && !row.transportFailure)
  const blocks = manifest.cases.filter(s => selected.filter(row => row.id === s.id).length === 12)
  console.log(JSON.stringify({
    planned: manifest.jobs.length, attempted: latest.length, observed: selected.length,
    completeScenarioBlocks: blocks.map(s => s.id), inProgress: latest.filter(row => row.status === "running").length,
    reservedLaunches: fs.existsSync(launchesDir) ? fs.readdirSync(launchesDir).length : 0,
    launchLimit: limit, pause: fs.existsSync(stopFile) ? read(stopFile) : null,
  }, null, 2))
}

async function main() {
  if (command === "status") return printStatus(read(manifestFile))
  assert.ok(["freeze", "run"].includes(command), "Use freeze, run <frozen SHA-256> [--parallel N] [--resume], or status")
  const exe = process.env.CODEX_APP_RUNTIME_CLI_PATH
  assert.ok(exe && path.isAbsolute(exe) && fs.statSync(exe).isFile(), "CODEX_APP_RUNTIME_CLI_PATH must name the bundled CLI")
  acquire()
  try {
    const { manifest, sha256 } = await prepareManifest(exe)
    if (command === "freeze") return console.log(sha256)
    assert.equal(args[0], sha256, "provide the frozen manifest SHA-256")
    const parallel = args.indexOf("--parallel")
    const concurrency = parallel < 0 ? 4 : Number(args[parallel + 1])
    assert.ok(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 12, "--parallel must be 1–12")
    if (fs.existsSync(stopFile) && args.includes("--resume")) {
      log({ status: "resumed", at: new Date().toISOString(), previous: read(stopFile) })
      fs.unlinkSync(stopFile)
    }
    await run(manifest, exe, concurrency)
  } finally {
    fs.unlinkSync(lock)
  }
}

await main()
