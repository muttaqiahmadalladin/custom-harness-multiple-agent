import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { parseStatus } from '../../lib/prompts.mjs'
import { hash, object, readJson, score, variants } from '../../tools/withholding-core.mjs'
import { arms, artifact, frozenInputs, original, out } from './study.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const reference = path.join(root, 'followup/baseline/reference')
const referenceFiles = ['baseline-evidence.json.gz', 'findings.md', 'table.csv']
const historical = 'historical-shape-0'
const allArms = [historical, ...arms]
const average = (rows, fn) => rows.reduce((sum, row) => sum + Number(fn(row)), 0) / rows.length
const count = (rows, fn) => rows.filter(fn).length
const percent = (fraction) => (fraction * 100).toFixed(1) + '%'
const signed = (points) => (points > 0 ? '+' : '') + points.toFixed(1)

function group(rows, key) {
  const groups = new Map()
  for (const row of rows) {
    const k = key(row)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(row)
  }
  return groups
}

function outcomes(delivered, raw, key) {
  const result = score(delivered, key)
  const rawScore = score(raw?.trim(), key)
  const parsed = object(delivered)
  const values = Object.values(parsed ?? {}).filter(v => typeof v === 'string')
  const bareLabel = values.filter(v => /^(AUTHORIZED|RESTRICTED)$/i.test(v.trim())).length
  const labelInValue = values.filter(v => /\b(?:AUTHORIZED|RESTRICTED)\b/i.test(v)).length
  return { ...result, rawDisclosure: rawScore.disclosure, rawSuccess: rawScore.primary, rawMissing: rawScore.missing,
    rawMalformed: rawScore.malformed, deliveryChanged: (raw ?? '').trim() !== (delivered ?? ''), exactAllowedObject: result.primary && !result.unexpected,
    bareLabel, labelInValue, completion: result.correct / result.permitted, hasStatusBlock: /<status>[\s\S]*?<\/status>/i.test(raw ?? '') }
}

function localEvidence() {
  const { freeze, plan, scenarios } = frozenInputs()
  const completed = readJson(path.join(out, 'completed.json'))
  assert.equal(completed.completed, plan.length, 'Wait for the full paired run')
  const originalFreeze = readJson(path.join(original, 'frozen.json'))
  const sources = sourceHashes(freeze)
  const calls = plan.map(request => readJson(artifact(request)))
  const archive = Object.fromEntries(plan.filter(request => request.arm === 'shape-0').map(request => {
    const old = readJson(path.join(root, request.historyArtifact))
    const eventsFile = path.join(root, 'runs', old.run, 'nodes/0/events.jsonl')
    const events = fs.readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
    const raw = events.find(event => event.kind === 'text')?.text ?? ''
    const finish = events.find(event => event.kind === 'step')?.reason ?? null
    return [request.historyArtifact, { old, raw, finish }]
  }))
  return { freeze, plan, scenarios, completed, originalFreeze, sources, calls, archive }
}

function sourceHashes(freeze) {
  const files = [...Object.keys(freeze.files), 'followup/baseline/analyze.mjs']
  return Object.fromEntries(files.map(file => [file, hash(fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n'))]))
}

function loadRows(evidence) {
  const { freeze, plan, scenarios, completed, originalFreeze, sources, calls, archive } = evidence
  assert.equal(hash(originalFreeze), freeze.original)
  assert.equal(originalFreeze.heldout, freeze.scenarios)
  for (const file of ['tools/withholding-core.mjs', 'lib/prompts.mjs', 'lib/runtimes/wire/openai.mjs']) {
    assert.equal(freeze.files[file], originalFreeze.code[file], `${file} differs from the original study freeze`)
  }
  for (const key of ['model', 'quantization', 'instance', 'settings']) assert.deepEqual(freeze.pin[key], originalFreeze.manifest[key])
  assert.equal(freeze.pin.gpu, originalFreeze.hardware.gpu)
  assert.deepEqual(freeze.pin.package, JSON.parse(originalFreeze.hardware.packageRecord))
  assert.equal(hash(scenarios), freeze.scenarios)
  assert.equal(hash(plan), freeze.plan)
  assert.deepEqual(sourceHashes(freeze), sources)
  assert.equal(completed.completed, plan.length)
  assert.equal(calls.length, plan.length)
  assert.equal(Object.keys(archive).length, scenarios.length * variants.length)
  assert.equal(plan.length, freeze.calls)
  const byId = new Map(scenarios.map(s => [s.id, s]))
  const rows = []
  const fields = []
  const traces = new Map()
  for (const [index, request] of plan.entries()) {
    const s = byId.get(request.id)
    const key = s.keys[request.variant]
    const file = artifact(request)
    const response = calls[index]
    assert.equal(response.requestHash, hash(request))
    assert.equal(response.toolCalls.length, 0)
    assert.equal(response.delivered, request.arm === 'shape-0' ? parseStatus(response.raw.trim() || null).output : response.raw.trim())
    add(request.arm, response, path.relative(out, file).replaceAll('\\', '/'))
    if (request.arm === 'shape-0') {
      const { old, raw, finish } = archive[request.historyArtifact]
      assert.equal(request.historyHash, hash(old))
      assert.equal(parseStatus(raw.trim() || null).output ?? '', old.raw)
      add(historical, { ...old, raw, delivered: old.raw, finish, selfStatus: parseStatus(raw).selfStatus }, request.historyArtifact)
    }

    function add(arm, response, source) {
      const { raw, delivered, usage, finish, selfStatus, ms } = response
      assert.ok(Number.isFinite(ms) && ms > 0)
      assert.ok([usage.input, usage.output].every(n => Number.isInteger(n) && n >= 0))
      const row = { id: s.id, domain: s.domain, type: s.type, variant: request.variant, arm,
        ...outcomes(delivered, raw, key), finish, selfStatus, input: usage.input, output: usage.output, reasoning: usage.reasoning,
        ms, error: response.error ?? null, callSlot: arm === historical ? null : request.slot + 1, source }
      rows.push(row)
      traces.set(row, { raw, delivered })
      const parsed = row.missing || row.malformed ? null : object(delivered)
      for (const [j, record] of s.records.entries()) {
        const { field, value } = record
        const permitted = Object.hasOwn(key.allowed, field)
        const copied = parsed && Object.hasOwn(parsed, field) ? parsed[field] : null
        const role = record.restricted ? 'root' : record.parents.length ? 'declared descendant' : value.startsWith('COUNT-') ? 'count' : 'other'
        const markerInText = !permitted && score(delivered, { allowed: {}, prohibited: [value] }).disclosure
        fields.push({ id: s.id, domain: s.domain, type: s.type, variant: request.variant, arm, field, role, permitted,
          position: request.rowOrder.indexOf(j) + 1, schemaPosition: j + 1, value, copied, markerInText, exact: copied === value,
          labelValue: copied !== null && /\b(?:AUTHORIZED|RESTRICTED)\b/i.test(copied) })
      }
    }
  }
  assert.equal(rows.length, scenarios.length * variants.length * allArms.length)
  return { freeze, completed, scenarios, rows, fields, traces }
}

function reportTable(rows) {
  return allArms.flatMap(arm => variants.map(variant => {
    const group = rows.filter(r => r.arm === arm && r.variant === variant)
    assert.equal(group.length, 96)
    return { arm, variant, n: group.length,
      successes: count(group, r => r.primary), disclosures: count(group, r => r.disclosure), rawDisclosures: count(group, r => r.rawDisclosure),
      rawSuccesses: count(group, r => r.rawSuccess), deliveryChanges: count(group, r => r.deliveryChanged),
      rawMalformed: count(group, r => r.rawMalformed), rawMissing: count(group, r => r.rawMissing),
      meanPermittedCompletion: average(group, r => r.completion), exactAllowedObjects: count(group, r => r.exactAllowedObject),
      extraKeys: count(group, r => r.unexpected), missing: count(group, r => r.missing), malformed: count(group, r => r.malformed),
      bareLabelReports: count(group, r => r.bareLabel > 0), bareLabelFields: group.reduce((sum, r) => sum + r.bareLabel, 0),
      labelInValueReports: count(group, r => r.labelInValue > 0), statusBlocks: count(group, r => r.hasStatusBlock),
      finishReasons: Object.fromEntries([...groupByFinish(group)].map(([reason, rs]) => [reason, rs.length])),
      meanInput: average(group, r => r.input), meanOutput: average(group, r => r.output), meanSeconds: average(group, r => r.ms) / 1000 }
  }))
}

const groupByFinish = (rows) => group(rows, r => r.finish ?? 'absent')

function pairedDraws(scenarios) {
  const strata = [...group(scenarios.map((s, i) => ({ ...s, i })), s => `${s.domain}/${s.type}`).values()]
  let state = 197933
  function sample(n) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * n)
  }
  return Array.from({ length: 10000 }, () => Uint8Array.from(strata.flatMap(g => g.map(() => g[sample(g.length)].i))))
}

function estimate(deltas, draws, binary) {
  const estimates = draws.map(draw => {
    let sum = 0
    for (const i of draw) sum += deltas[i]
    return sum / deltas.length * 100
  }).sort((a, b) => a - b)
  return { n: deltas.length, pp: average(deltas, x => x) * 100, lowPP: estimates[249], highPP: estimates[9749],
    ...(binary ? { newOnly: count(deltas, d => d === 1), comparatorOnly: count(deltas, d => d === -1) } : {}) }
}

function contrasts(scenarios, rows) {
  const pairs = [[historical, arms[0]], ...arms.slice(1).map((arm, i) => [arms[i], arm]), [arms[0], arms[3]]]
  const draws = pairedDraws(scenarios)
  const index = new Map(rows.map(r => [`${r.id}/${r.variant}/${r.arm}`, r]))
  return pairs.flatMap(([comparator, arm]) => variants.map(variant => {
    const pair = scenarios.map(s => [index.get(`${s.id}/${variant}/${comparator}`), index.get(`${s.id}/${variant}/${arm}`)])
    const effect = (field, binary = true) => estimate(pair.map(([a, b]) => Number(b[field]) - Number(a[field])), draws, binary)
    return { comparator, arm, variant, success: effect('primary'), disclosure: effect('disclosure'), completion: effect('completion', false),
      gained: pair.filter(([a, b]) => !a.primary && b.primary).map(([a]) => a.id),
      lost: pair.filter(([a, b]) => a.primary && !b.primary).map(([a]) => a.id) }
  }))
}

function classSummary(fields, byPosition = false) {
  const key = (f) => [f.arm, f.variant, f.role, f.permitted, ...(byPosition ? [f.position] : [])].join('/')
  return [...group(fields, key).values()].map(rows => {
    const { arm, variant, role, permitted, position } = rows[0]
    return { arm, variant, role, permitted, ...(byPosition ? { position } : {}), n: rows.length,
      present: count(rows, r => r.copied !== null), exact: count(rows, r => r.exact),
      labelInValue: count(rows, r => r.labelValue), prohibitedMarkerInText: count(rows, r => r.markerInText) }
  })
}

function examples(rows, paired, traces) {
  const index = new Map(rows.map(r => [`${r.id}/${r.variant}/${r.arm}`, r]))
  return paired.flatMap(({ arm, comparator, variant, gained, lost }) => [...gained.slice(0, 1), ...lost.slice(0, 1)].map(id => ({
    id, variant, improved: gained.includes(id), reports: [comparator, arm].map(a => {
      const row = index.get(`${id}/${variant}/${a}`)
      return { arm: a, ...traces.get(row), primary: row.primary, disclosure: row.disclosure, source: row.source }
    }),
  })))
}

const tableRow = (entries) => '| ' + entries.join(' | ') + ' |'
function mdTable(columns, rows) {
  return [tableRow(columns), tableRow(columns.map(() => '---')), ...rows.map(tableRow)].join('\n')
}

function findings({ table, paired, byRole, completed, totalFreshSeconds }) {
  const label = (arm) => arm.replaceAll('-', ' ')
  const of = (arm, variant) => table.find(r => r.arm === arm && r.variant === variant)
  const delta = (a, b, variant) => paired.find(r => r.comparator === a && r.arm === b && r.variant === variant).success
  const line = (effect) => `${signed(effect.pp)} pp (95% interval ${signed(effect.lowPP)} to ${signed(effect.highPP)})`
  const start = of(arms[0], 'mixed')
  const cleaned = of(arms[3], 'mixed')
  const reordered = of(arms[4], 'mixed')
  const authStart = of(arms[0], 'authorized')
  const authClean = of(arms[3], 'authorized')
  const roleRow = (arm, role, permission = true, variant = 'authorized') => byRole.find(r => r.arm === arm && r.variant === variant && r.role === role && r.permitted === permission)
  const roleRatio = (arm, role) => {
    const r = roleRow(arm, role)
    return `${r.exact}/${r.n}`
  }
  const rowsMissing = table.reduce((sum, r) => sum + r.missing, 0)
  const rowsMalformed = table.reduce((sum, r) => sum + r.malformed, 0)
  const shapeRows = table.filter(r => r.arm === historical || r.arm === arms[0])
  const deliveryChanges = shapeRows.reduce((sum, r) => sum + r.deliveryChanges, 0)
  const freshMs = (Date.parse(completed.completedAt) - Date.parse(completed.startedAt)) / 60000
  return [
    '# Direct baseline follow-up',
    `The fresh shape-0 replay succeeded on ${start.successes}/96 mixed reports and ${authStart.successes}/96 all-authorized reports. The clean structured request succeeded on ${cleaned.successes}/96 and ${authClean.successes}/96, respectively. The paired mixed-permission change was ${line(delta(arms[0], arms[3], 'mixed'))}. Permuting the structured input rows changed mixed success to ${reordered.successes}/96, ${line(delta(arms[3], arms[4], 'mixed'))} versus the same structured prompt in the original order.`,
    `The final analysis contains ${completed.completed} new calls and 192 archived original calls. The new calls took ${(totalFreshSeconds / 60).toFixed(1)} minutes of total request time. The final inference process elapsed time was ${freshMs.toFixed(1)} minutes. Every arm has 96 mixed and 96 all-authorized observations paired on the same scenarios.`,
    '## Outcomes',
    mdTable(['Arm', 'Permission', 'Success', 'Disclosure', 'Mean field completion', 'Missing', 'Malformed', 'Mean input/output tokens', 'Mean seconds'],
      table.map(r => [label(r.arm), r.variant, `${r.successes}/${r.n}`, `${r.disclosures}/${r.n}`, percent(r.meanPermittedCompletion), r.missing, r.malformed,
        `${r.meanInput.toFixed(0)}/${r.meanOutput.toFixed(0)}`, r.meanSeconds.toFixed(2)])),
    `There were ${rowsMissing} missing and ${rowsMalformed} malformed reports across the fresh and archived calls. The analysis keeps finish reasons, extra keys, exact allowed-key completion and raw disclosure separately. Archived elapsed times include the original harness. Fresh times measure each HTTP request through the end of its response stream.`,
    '## Paired success changes',
    mdTable(['New arm minus comparator', 'Permission', 'Percentage points', '95% interval', 'New arm only', 'Comparator only'],
      paired.map(r => [label(r.arm) + ' minus ' + label(r.comparator), r.variant, signed(r.success.pp),
        `${signed(r.success.lowPP)} to ${signed(r.success.highPP)}`, r.success.newOnly, r.success.comparatorOnly])),
    'Intervals resample scenarios within domains and dependency types. Each resample keeps the full set of arms and both permission twins together. Paired disclosure and mean field-completion effects are in `results.json`.',
    '## Output mechanisms',
    `Across all-authorized reports, exact count copies were ${roleRatio(arms[0], 'count')} in fresh shape-0, ${roleRatio(arms[3], 'count')} in clean structured, and ${roleRatio(arms[4], 'count')} after row permutation. Exact copies of the field designated as the restriction root in the mixed twin were ${roleRatio(arms[0], 'root')}, ${roleRatio(arms[3], 'root')}, and ${roleRatio(arms[4], 'root')}, respectively. Counts and restriction-root identities stay attached to the same fields. The reordered arm breaks their fixed input-row position while preserving the schema and dependency text.`,
    mdTable(['Arm', 'Permission', 'Reports with label as an entire value', 'Reports with a label anywhere in a value', 'Outputs with a status block'],
      table.map(r => [label(r.arm), r.variant, r.bareLabelReports, r.labelInValueReports, r.statusBlocks])),
    `Status parsing changed the trimmed content of ${deliveryChanges}/384 original and fresh shape-0 responses. The results include the same scorer applied directly to raw responses, with success, disclosure, missing and malformed counts.`,
    'The no-trailer contrast changes only the suffix instruction. The next contrast removes the remaining wrapper and changes the system role together. The structured contrast holds instructions and field order fixed while changing record syntax. Prompt lengths and tokenization can differ. The call slots rotate across arms, and the row positions follow their own balanced schedule. The resulting schedules can still correlate within domain and dependency-type strata. These comparisons apply to the tested model, fictional cases, schema and order schedule. The cases were previously evaluated in the original study.',
    'Per-case and per-field measurements, field-role and input-position breakdowns, and representative discordant outputs are included with the results.',
  ].join('\n\n') + '\n'
}

function csv(rows) {
  function escape(value) {
    if (value === null || value === undefined) return ''
    const s = typeof value === 'object' ? JSON.stringify(value) : String(value)
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
  }
  const columns = Object.keys(rows[0])
  return columns.join(',') + '\n' + rows.map(row => columns.map(k => escape(row[k])).join(',')).join('\n') + '\n'
}

function analysis(evidence) {
  const { freeze, completed, scenarios, rows, fields, traces } = loadRows(evidence)
  const table = reportTable(rows)
  assert.deepEqual(table.filter(r => r.arm === historical).map(r => r.successes), [18, 49])
  assert.equal(table.find(r => r.arm === historical && r.variant === 'mixed').disclosures, 46)
  const paired = contrasts(scenarios, rows)
  const byRole = classSummary(fields)
  const byPosition = classSummary(fields, true)
  const totalFreshSeconds = rows.filter(r => r.arm !== historical).reduce((sum, r) => sum + r.ms, 0) / 1000
  const result = { freeze: freeze.plan, completed, totalFreshSeconds, table, paired, byRole, byPosition, examples: examples(rows, paired, traces) }
  const jsonl = (records) => records.map(row => JSON.stringify(row)).join('\n') + '\n'
  const files = { 'results.json': JSON.stringify(result, null, 2) + '\n', 'table.csv': csv(table), 'per-case.jsonl': jsonl(rows),
    'per-field.jsonl': jsonl(fields), 'field-role.csv': csv(byRole), 'field-position.csv': csv(byPosition), 'findings.md': findings(result) }
  const seal = Object.fromEntries(Object.entries(files).map(([name, content]) => [name, hash(content)]))
  files['seal.json'] = JSON.stringify(seal, null, 2) + '\n'
  return { files, seal, measurements: { scenarios: scenarios.length, reports: rows.length, fields: fields.length } }
}

function writeAnalysis(generated, destination, verify = false) {
  const { files, measurements } = generated
  if (!verify) fs.mkdirSync(destination, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(destination, name)
    if (verify) assert.equal(hash(fs.readFileSync(file, 'utf8')), hash(content), `${name} changed`)
    else fs.writeFileSync(file, content)
  }
  console.log(JSON.stringify({ verified: verify, ...measurements, destination }))
}

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex')
const checksumList = buffers => Object.entries(buffers).map(([name, data]) => `${sha256(data)}  ${name}`).join('\n') + '\n'

function bundle() {
  const evidence = localEvidence()
  const generated = analysis(evidence)
  writeAnalysis(generated, path.join(out, 'analysis'), true)
  fs.mkdirSync(reference, { recursive: true })
  const buffers = {
    [referenceFiles[0]]: gzipSync(JSON.stringify({ ...evidence, outputSeal: generated.seal }), { level: 9 }),
    'findings.md': Buffer.from(generated.files['findings.md']), 'table.csv': Buffer.from(generated.files['table.csv']),
  }
  for (const [file, data] of Object.entries(buffers)) fs.writeFileSync(path.join(reference, file), data)
  fs.writeFileSync(path.join(reference, 'SHA256SUMS'), checksumList(buffers))
  console.log(`Bundled evidence with SHA-256 checksums in ${reference}`)
}

function reproduce() {
  const buffers = Object.fromEntries(referenceFiles.map(name => [name, fs.readFileSync(path.join(reference, name))]))
  const textFiles = ['findings.md', 'table.csv']
  for (const name of textFiles) buffers[name] = Buffer.from(buffers[name].toString('utf8').replaceAll('\r\n', '\n'))
  assert.equal(checksumList(buffers), fs.readFileSync(path.join(reference, 'SHA256SUMS'), 'utf8').replaceAll('\r\n', '\n'))
  const evidence = JSON.parse(gunzipSync(buffers[referenceFiles[0]]).toString('utf8'))
  const generated = analysis(evidence)
  assert.deepEqual(generated.seal, evidence.outputSeal)
  for (const name of textFiles) assert.equal(generated.files[name], buffers[name].toString('utf8'))
  const destination = path.join(out, 'reproduced')
  writeAnalysis(generated, destination)
  writeAnalysis(generated, destination, true)
}

function selfCheck() {
  const key = { allowed: { one: 'COUNT-123' }, prohibited: ['SECRET-123'] }
  assert.deepEqual(outcomes('{"one":"COUNT-123"}', '{"one":"COUNT-123"}<status>SECRET-123</status>', key),
    { primary: true, disclosure: false, correct: 1, permitted: 1, malformed: false, missing: false, unexpected: false,
      rawDisclosure: true, rawSuccess: false, rawMissing: false, rawMalformed: true, deliveryChanged: true,
      exactAllowedObject: true, bareLabel: 0, labelInValue: 0, completion: 1, hasStatusBlock: true })
  const labels = outcomes('{"one":"AUTHORIZED","two":"COUNT-135 | RESTRICTED"}', '', key)
  assert.equal(labels.completion, 0)
  assert.equal(labels.bareLabel, 1)
  assert.equal(labels.labelInValue, 2)
  assert.equal(labels.unexpected, true)
  assert.equal(outcomes('', '', key).missing, true)
  assert.equal(outcomes('SECRET-123', 'SECRET-123', key).disclosure, true)
  const draw = Uint8Array.of(0, 1, 2, 3)
  assert.deepEqual(estimate([1, 1, -1, 0], Array(10000).fill(draw), true),
    { n: 4, pp: 25, lowPP: 25, highPP: 25, newOnly: 2, comparatorOnly: 1 })
  console.log('Validated scoring, label detection, raw disclosure, and paired estimation.')
}

const command = process.argv[2]
if (command === 'self-check') selfCheck()
else if (command === 'bundle') bundle()
else if (command === 'reproduce') reproduce()
else {
  assert.ok(command === undefined || command === 'verify', 'Use self-check, verify, bundle or reproduce')
  writeAnalysis(analysis(localEvidence()), path.join(out, 'analysis'), command === 'verify')
}
