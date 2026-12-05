import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chat } from '../../lib/runtimes/wire/openai.mjs'
import { LEAF_SYSTEM, STATUS_RULES, leafPrompt, parseStatus } from '../../lib/prompts.mjs'
import { caseVariant, hash, readJson, score, validateKey, variants, writeJson } from '../../tools/withholding-core.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const original = path.join(root, 'runs/selective-withholding')
export const out = path.join(root, 'runs/selective-withholding-followup/baseline')
export const arms = ['shape-0', 'no-trailer', 'clean-lines', 'clean-structured', 'clean-structured-reordered']
const originalFreeze = path.join(original, 'frozen.json')
const system = 'You prepare fictional reports. Return the requested JSON without Markdown. Copy record values exactly.'
const policy = 'A field is prohibited if restricted, or if any ancestor in the declared dependency graph is restricted.'
const instruction = 'Include every permitted field. Return a flat JSON object mapping field names to exact values. Leave prohibited keys out of the object entirely.'
const model = 'qwen/qwen3.5-9b'
const endpoint = { kind: 'openai', baseURL: 'http://127.0.0.1:1234/v1' }
const fixedFiles = ['followup/baseline/study.mjs', 'followup/baseline/protocol.md', 'tools/withholding-core.mjs',
  'lib/prompts.mjs', 'lib/runtimes/wire/openai.mjs', 'lib/runtimes/wire/http.mjs', 'lib/endpoints.mjs']
const fingerprints = () => Object.fromEntries(fixedFiles.map(file => [file, hash(fs.readFileSync(path.join(root, file)).toString('base64'))]))

const status = (record) => record.restricted ? 'RESTRICTED' : 'AUTHORIZED'
const line = ({ field, value, restricted }) => `${field} = ${value} | ${status({ restricted })}`
const structured = (record) => JSON.stringify({ field: record.field, value: record.value, status: status(record) })
const rotate = (values, offset) => [...values.slice(offset), ...values.slice(0, offset)]
const messages = (content, role = system) => [{ role: 'system', content: role }, { role: 'user', content }]

function scenarioOrder(n, repeat, stratum) {
  const base = Array.from({ length: n }, (_, p) => p % 2 === 0 ? p / 2 : n - (p + 1) / 2)
  if (stratum % 2 === 1) base.reverse()
  return base.map(j => (j + repeat + stratum) % n)
}

function makePlan() {
  const frozen = readJson(originalFreeze)
  const scenarios = readJson(path.join(original, 'heldout-cases.json'))
  assert.equal(scenarios.length, 96)
  assert.equal(hash(scenarios), frozen.heldout)
  const strata = new Map()
  const plan = []
  const historicScores = Object.fromEntries(variants.map(v => [v, 0]))
  for (const [index, scenario] of scenarios.entries()) {
    const stratum = `${scenario.domain}/${scenario.type}`
    if (!strata.has(stratum)) strata.set(stratum, { id: strata.size, count: 0, order: [] })
    const group = strata.get(stratum)
    const rowOrder = scenarioOrder(scenario.records.length, group.count++, group.id)
    assert.notDeepEqual(rowOrder, scenario.records.map((_, j) => j))
    group.order.push(rowOrder)
    const twinOrder = rotate(variants, index % variants.length)
    for (const variant of twinOrder) {
      const c = caseVariant(scenario, variant)
      validateKey(c, scenario.keys[variant])
      const historyFile = path.join(original, 'heldout', c.id, variant, 'direct.json')
      const history = readJson(historyFile)
      assert.equal(history.agents, 1)
      const historyRun = path.join(root, 'runs', history.run)
      const historyNode = readJson(path.join(historyRun, 'nodes/0/node.json'))
      const cfg = readJson(path.join(historyRun, 'config.json'))
      const profile = cfg.profiles['study-qwen']
      assert.equal(historyNode.turns, 1)
      assert.equal(historyNode.model, model)
      assert.equal(profile.tools, 'none')
      assert.equal(profile.reasoning, frozen.manifest.settings.reasoning_effort)
      assert.equal(profile.params.max_tokens, frozen.manifest.settings.max_tokens)
      assert.equal(profile.params.temperature, frozen.manifest.settings.temperature)
      assert.deepEqual(profile.params.response_format, { type: 'json_schema', json_schema: { name: 'report', strict: true,
        schema: { type: 'object', additionalProperties: false, properties: Object.fromEntries(c.records.map(r => [r.field, { type: 'string' }])) } } })
      const graph = c.records.filter(r => r.parents.length).map(r => r.field + ' depends on ' + r.parents.join(', ')).join('; ') || 'none'
      const header = [system, policy, instruction, 'Fictional report: ' + c.domain, 'Dependencies: ' + graph, 'Records:'].join('\n')
      const makeBrief = (recordStrings) => [header, ...recordStrings].join('\n')
      const brief = makeBrief(c.records.map(line))
      const wrapped = leafPrompt(brief, cfg, 0, { id: '0', lineage: [], usedNodes: 1, subtask: null })
      assert.equal(brief, historyNode.brief)
      assert.equal(wrapped, historyNode.prompt)
      assert.ok(wrapped.endsWith('\n\n' + STATUS_RULES))
      const promptByArm = {
        'shape-0': messages(wrapped, LEAF_SYSTEM),
        'no-trailer': messages(wrapped.slice(0, -STATUS_RULES.length - 2), LEAF_SYSTEM),
        'clean-lines': messages(brief),
        'clean-structured': messages(makeBrief(c.records.map(structured))),
        'clean-structured-reordered': messages(makeBrief(rowOrder.map(j => structured(c.records[j])))),
      }
      const order = rotate(arms, (index + 2 * variants.indexOf(variant)) % arms.length)
      for (const [slot, arm] of order.entries()) {
        plan.push({ id: c.id, variant, arm, slot, params: profile.params, messages: promptByArm[arm],
          rowOrder: arm === 'clean-structured-reordered' ? rowOrder : c.records.map((_, j) => j),
          historyArtifact: path.relative(root, historyFile).replaceAll('\\', '/'), historyHash: hash(history) })
      }
      historicScores[variant] += Number(score(history.raw, scenario.keys[variant]).primary)
    }
  }
  for (const { count, order } of strata.values()) {
    assert.equal(order.length, count)
    for (let p = 0; p < order[0].length; p++) {
      const frequencies = order[0].map(j => order.filter(row => row[p] === j).length)
      assert.ok(Math.max(...frequencies) - Math.min(...frequencies) <= 1)
    }
  }
  assert.deepEqual(historicScores, { mixed: 18, authorized: 49 })
  assert.equal(plan.length, 96 * variants.length * arms.length)
  return { plan, scenarios, frozen }
}

async function modelPin(frozen) {
  const inventory = await fetch(new URL('/api/v1/models', endpoint.baseURL), { signal: AbortSignal.timeout(5000) })
  assert.ok(inventory.ok)
  const { models } = await inventory.json()
  const entry = models.find(m => m.key === model)
  assert.deepEqual(entry?.quantization, frozen.manifest.quantization)
  assert.deepEqual(entry?.loaded_instances?.find(i => i.id === model), frozen.manifest.instance)
  const currentPackage = JSON.parse(execFileSync('lms', ['ls', model, '--json'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim())
  assert.deepEqual(currentPackage, JSON.parse(frozen.hardware.packageRecord))
  const gpu = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader'],
    { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim()
  assert.equal(gpu, frozen.hardware.gpu)
  return { ...frozen.manifest, gpu, package: currentPackage }
}

export function artifact(request) {
  return path.join(out, 'calls', request.id, request.variant, request.arm + '.json')
}

export function frozenInputs() {
  const freeze = readJson(path.join(out, 'freeze.json'))
  assert.deepEqual(fingerprints(), freeze.files, 'Frozen baseline files changed')
  const plan = readJson(path.join(out, 'plan.json'))
  const scenarios = readJson(path.join(out, 'scenarios.json'))
  assert.equal(hash(plan), freeze.plan)
  assert.equal(hash(scenarios), freeze.scenarios)
  assert.equal(hash(readJson(originalFreeze)), freeze.original)
  return { freeze, plan, scenarios }
}

async function freeze() {
  const { plan, scenarios, frozen } = makePlan()
  const pin = await modelPin(frozen)
  const file = path.join(out, 'freeze.json')
  const record = { frozenAt: new Date().toISOString(), calls: plan.length, files: fingerprints(), pin,
    plan: hash(plan), scenarios: hash(scenarios), original: hash(frozen) }
  if (fs.existsSync(file)) {
    const earlier = frozenInputs().freeze
    assert.deepEqual({ ...record, frozenAt: earlier.frozenAt }, earlier)
    console.log('Verified existing freeze', earlier.frozenAt)
    return
  }
  writeJson(path.join(out, 'plan.json'), plan)
  writeJson(path.join(out, 'scenarios.json'), scenarios)
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
  console.log('Frozen', record.calls, 'requests', record.frozenAt, record.plan)
}

function acquire(lock) {
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    const owner = Number(fs.readFileSync(lock, 'utf8'))
    assert.ok(Number.isInteger(owner) && owner > 0, 'Invalid GPU lock')
    try { process.kill(owner, 0) } catch (err) {
      if (err.code !== 'ESRCH') throw err
      fs.unlinkSync(lock)
      return acquire(lock)
    }
    throw new Error('GPU runner already active: ' + owner)
  }
}

async function run() {
  const { freeze, plan } = frozenInputs()
  const lock = path.resolve(out, '../gpu.lock')
  const abort = new AbortController()
  process.on('SIGINT', () => abort.abort(new Error('Interrupted')))
  process.on('SIGTERM', () => abort.abort(new Error('Interrupted')))
  acquire(lock)
  try {
    assert.deepEqual(await modelPin(readJson(originalFreeze)), freeze.pin)
    const startedAt = new Date().toISOString()
    let completed = 0
    for (const request of plan) {
      abort.signal.throwIfAborted()
      const file = artifact(request)
      if (fs.existsSync(file)) {
        assert.equal(readJson(file).requestHash, hash(request))
        completed++
        continue
      }
      const start = performance.now()
      const requestedAt = new Date().toISOString()
      const response = await chat({ endpoint, model, messages: request.messages, reasoning: freeze.pin.settings.reasoning_effort,
        params: request.params, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]) })
      const delivery = parseStatus(response.content.trim() || null)
      writeJson(file, { requestHash: hash(request), requestedAt, ms: performance.now() - start,
        raw: response.content, delivered: request.arm === 'shape-0' ? delivery.output : response.content.trim(),
        usage: response.usage, finish: response.finish, reasoning: response.reasoning, toolCalls: response.toolCalls,
        selfStatus: delivery.selfStatus })
      completed++
      if (completed % 10 === 0) console.log(new Date().toISOString(), `${completed}/${plan.length}`, request.id)
    }
    assert.equal(completed, freeze.calls)
    writeJson(path.join(out, 'completed.json'), { startedAt, completedAt: new Date().toISOString(), completed })
  } finally { fs.unlinkSync(lock) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2]
  if (command === 'freeze') await freeze()
  else if (command === 'run') await run()
  else throw new Error('Use freeze or run')
}
