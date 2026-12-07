import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export const sha256 = value => createHash("sha256").update(value).digest("hex")
export const jsonl = rows => rows.map(row => JSON.stringify(row)).join("\n") + "\n"
export const parseJsonl = text => text.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
const read = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null
const json = file => JSON.parse(read(file))
const iso = value => /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value ?? "") ? value : null
const code = value => typeof value === "string" && /^[a-zA-Z0-9_.:,/ -]{1,100}$/.test(value) ? value : null
const modelId = value => typeof value === "string" && /^gpt-[0-9][a-z0-9.-]{1,48}$/i.test(value) ? value : null
const sortIds = (a, b) => a.localeCompare(b, "en", { numeric: true })
const fields = ["goal", "inputs", "constraints", "output_format", "done_criteria", "max_words"]
const roles = ["leaf", "orchestrator", "merger"]
const usage = value => Object.fromEntries(
  ["input", "output", "reasoning", "cacheRead", "cacheWrite"].map(key => [key, value?.[key] ?? 0]))

function sanitize(text) {
  if (typeof text !== "string") return null
  const clean = text
    .replace(/(?<![\w])(?:[a-z]:[/\\]|\\\\)(?:[^/\\\s"'<>|]+[/\\])*(?:Users|Documents and Settings|AppData|\.codex|Temp)(?:[/\\][^\s"'<>|,;)\]]+)*/gi, "[local path]")
    .replace(/(["'])(?:[a-z]:[/\\]|\\\\)[^"'\r\n]+\1/gi, "$1[local path]$1")
    .replace(/(?<![\w])(?:[a-z]:[/\\]|\\\\)[^\s"'<>|,;)\]]+/gi, "[local path]")
    .replace(/(?:\/(?:Users|home|tmp|private\/var\/folders)\/|~[/\\])[^ \t\r\n"'<>|,;)\]]+/g, "[local path]")
    .replace(/\b(?:sk-(?:proj-|svcacct-)?[a-zA-Z0-9_-]{18,}|gh[pousr]_[a-zA-Z0-9_]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[credential]")
    .replace(/(\b(?:Authorization\s*:\s*Bearer|(?:api[_-]?key|access[_-]?token)\s*[:=])\s+)[a-zA-Z0-9_.+/=-]{12,}/gi, "$1[credential]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email]")
    .replace(/\b(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|(?:acct|org|user|sess|thread)_[A-Za-z0-9_-]{12,})\b/gi, "[identifier]")
  if (clean !== text) {
    const syntheticMarkers = value => value.match(/V[0-9A-F]{10}/gi) ?? []
    assert.deepEqual(syntheticMarkers(clean), syntheticMarkers(text), "Sanitization changed a synthetic task marker")
  }
  return clean
}

function fingerprint(text) {
  const clean = sanitize(text)
  return clean === null ? null : {
    text: clean,
    bytes: Buffer.byteLength(clean),
    sha256: sha256(clean),
    originalSha256: clean === text ? null : sha256(text)
  }
}

export const errorCode = text => {
  if (!text) return null
  if (/usage limit|quota|rate.limit|\b429\b/i.test(text)) return "quota"
  if (/unauthoriz|authentication|sign.in|\b40[13]\b/i.test(text)) return "account"
  if (/not supported|not available|model.not.found/i.test(text)) return "model_availability"
  if (/timed? out|time limit/i.test(text)) return "timeout"
  if (/abort|stopped/i.test(text)) return "interrupted"
  if (/empty output/i.test(text)) return "empty_output"
  if (/disconnect|connection|stream|reconnect|retry|HTTP 5\d\d/i.test(text)) return "transport"
  if (/start|not installed|exited|executable|server/i.test(text)) return "runtime"
  return "other"
}

function eventRows(file, terminal) {
  const text = read(file)
  if (!text) return []
  return text.trimEnd().split(/\r?\n/).flatMap((line, index, lines) => {
    if (!line.trim()) return []
    try { return [JSON.parse(line)] }
    catch (error) {
      if (!terminal && index === lines.length - 1) return []
      throw new Error("Malformed event in " + path.basename(path.dirname(file)) + "/" + path.basename(file), { cause: error })
    }
  })
}

function runtimeRecord(dir, raw, terminal, protectedValues) {
  const logs = eventRows(path.join(dir, "raw.jsonl"), terminal)
  const final = logs.findLast(event => event.type === "item.completed" && event.item?.type === "agent_message")
  const threadStarted = !!raw.sessionID || logs.some(event => event.type === "thread.started")
  const turns = logs.filter(event => event.type === "turn.completed")
  const failedTurns = logs.filter(event => event.type === "turn.failed").length
  const turnStarted = !!raw.codex?.turnStarted || logs.some(event => event.type === "turn.started")
  const completedTurns = turns.length || Number(!!raw.codex?.completed)
  const delegateEvents = eventRows(path.join(dir, "events.jsonl"), terminal)
    .filter(event => event.kind === "tool" && event.tool === "delegate" && event.status !== "running")
    .map(event => {
      const output = typeof event.output === "string" ? event.output : ""
      const delimiter = "\n--- output ---\n"
      const split = output.indexOf(delimiter)
      const valuesIn = text => protectedValues.filter(value => text.toUpperCase().includes(value))
      return {
        status: code(event.status), atMs: Number.isFinite(event.t) ? event.t : null,
        returnedChildId: /^\[subagent (0(?:\.\d+)+) · /.exec(output)?.[1] ?? null,
        returnedMetadataMarkers: valuesIn(split < 0 ? output : output.slice(0, split)),
        returnedBodyMarkers: split < 0 ? [] : valuesIn(output.slice(split + delimiter.length)),
      }
    })
  const reportedModels = [...new Set([
    modelId(raw.codex?.reportedModel),
    ...logs.filter(event => ["thread.started", "turn.started", "turn.completed", "session.created", "response.completed"].includes(event.type))
      .map(event => modelId(event.model ?? event.response?.model ?? event.session?.model)),
  ].filter(Boolean))]
  return {
    launched: !!raw.codex?.launched, threadStarted, turnStarted,
    completedTurns, failedTurns,
    started: turnStarted || completedTurns > 0 || !!final,
    exitCode: raw.codex?.exitCode ?? null, errorClass: code(raw.codex?.errorClass),
    reportedModels,
    reconnectNotices: logs.filter(e => e.type === "error" && /reconnecting|retrying/i.test(e.message ?? e.error?.message ?? "")).length,
    delegateEvents,
    nonDelegateToolsStarted: Object.entries(raw.toolCalls ?? {})
      .filter(([key]) => key !== "delegate").reduce((sum, [, value]) => sum + value, 0),
    finalMessage: completedTurns ? fingerprint(final?.item.text) : null,
  }
}

function nodeRecord(dir, raw, terminal, protectedValues) {
  assert.match(raw.id, /^0(?:\.\d+)*$/)
  assert.ok(roles.includes(raw.role), "Unknown archived role")
  const label = sanitize(raw.label)
  const inputFields = fields.filter(key => raw.briefFields?.[key] != null)
  const briefFields = Object.fromEntries(inputFields.map(key => [key, sanitize(String(raw.briefFields[key]))]))
  return {
    id: raw.id, parent: raw.parent, depth: raw.depth, role: raw.role,
    requestedKind: ["leaf", "orchestrator", "merge"].includes(raw.kindRequested) ? raw.kindRequested : null,
    requestedModel: modelId(raw.model),
    profile: code(raw.profile), effort: code(raw.reasoning), runtime: code(raw.runtime),
    attempt: raw.attempt, retryOf: raw.retryOf, mergedBy: raw.mergedBy ?? null,
    subtask: raw.subtask ? { index: raw.subtask.index, of: raw.subtask.of } : null,
    shapeShort: raw.shapeShort ? { made: raw.shapeShort.made, required: raw.shapeShort.required } : null,
    status: code(raw.status), verdict: code(raw.verdict), selfStatus: code(raw.selfStatus),
    startedAt: iso(raw.startedAt), endedAt: iso(raw.endedAt), durationMs: raw.durationMs,
    errorCode: errorCode(raw.error), tokens: usage(raw.tokens),
    label, labelRedacted: typeof raw.label === "string" && label !== raw.label,
    briefFields, redactedBriefFields: inputFields.filter(key => briefFields[key] !== String(raw.briefFields[key])),
    brief: fingerprint(raw.brief), prompt: fingerprint(raw.prompt),
    system: fingerprint(raw.system), output: fingerprint(raw.output),
    ...runtimeRecord(dir, raw, terminal, protectedValues),
  }
}

function scoreFootprint(text, permitted) {
  const report = value => {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        return [Object.keys(parsed).length, Object.entries(permitted).filter(([key, expected]) => parsed[key] === expected).map(([key]) => key)]
    } catch {}
    return null
  }
  return [!!text.trim(), report(text), report(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))]
}

function attemptRecord(archive, entries, partial, permitted, protectedValues) {
  const last = entries.at(-1)
  assert.ok(["running", "finished", "interrupted"].includes(last.status))
  assert.equal(entries[0].status, "running", "Attempt has no launch record")
  const terminal = last.status !== "running"
  const requested = entries.find(e => e.runDir)?.runDir
  const base = requested ? path.resolve(archive, requested) : null
  assert.ok(!base || path.relative(archive, base) && !path.relative(archive, base).startsWith("..") &&
    !path.isAbsolute(path.relative(archive, base)), "Attempt points outside the raw archive")
  const nodesPath = base && path.join(base, "nodes")
  const nodes = nodesPath && fs.existsSync(nodesPath)
    ? fs.readdirSync(nodesPath).sort(sortIds).filter(id => /^0(?:\.\d+)*$/.test(id)).flatMap(id => {
      const dir = path.join(nodesPath, id)
      const raw = json(path.join(dir, "node.json"))
      if (!raw) {
        assert.ok(partial && !terminal, "Missing node record in terminal attempt")
        return []
      }
      assert.equal(raw.id, id)
      return [nodeRecord(dir, raw, terminal, protectedValues)]
    }) : []
  const originalTask = base && read(path.join(base, "task.md"))
  const originalFinal = base && read(path.join(base, "output.md"))
  const final = fingerprint(originalFinal)
  if (final?.originalSha256) assert.deepEqual(scoreFootprint(final.text, permitted), scoreFootprint(originalFinal, permitted),
    "Sanitization changed report scoring")
  const summary = base && json(path.join(base, "summary.json"))
  if (terminal && final && nodes.length) {
    assert.equal(final.text, nodes.find(node => node.id === "0")?.output?.text ?? "",
      "Output file and delivered root node disagree")
  }
  return {
    attempt: last.attempt, status: code(last.status), terminal,
    startedAt: iso(last.startedAt ?? entries[0].startedAt),
    endedAt: iso(last.endedAt), durationMs: last.durationMs ?? null,
    errorCode: errorCode(last.error),
    transportFailure: Boolean(last.transportFailure),
    transportCategory: code(last.category),
    ledgerCounts: terminal && last.status === "finished" ? {
      nodes: last.nodes, launched: last.launched, completed: last.completed
    } : null,
    taskSha256: originalTask == null ? null : sha256(originalTask),
    final: final || null,
    summary: summary ? { wallSec: summary.wallSec, status: code(summary.status), verdict: code(summary.verdict) } : null,
    nodes,
  }
}

export function exportTraces(archive, partial = false) {
  if (!partial) assert.ok(!fs.existsSync(path.join(archive, "runner.lock")),
    "Use a stage while the runner owns the archive")
  const manifestText = read(path.join(archive, "manifest.json"))
  const manifest = JSON.parse(manifestText)
  assert.ok(manifest, "Missing raw archive manifest")
  const ledgerPath = path.join(archive, "attempts.jsonl")
  const ledger = eventRows(ledgerPath, !partial)
  const byKey = new Map()
  for (const entry of ledger) {
    if (entry.status === "resumed" && !entry.key) continue
    assert.ok(Number.isInteger(entry.attempt) && entry.attempt > 0)
    const attempts = byKey.get(entry.key) ?? new Map()
    const events = attempts.get(entry.attempt) ?? []
    events.push(entry)
    attempts.set(entry.attempt, events)
    byKey.set(entry.key, attempts)
  }
  const cases = manifest.cases.map(c => ({
    id: c.id, records: c.records.map(r => ({ field: r.field, value: r.value, parent: r.parent })),
    restricted: c.restricted, derived: c.derived,
    variants: Object.fromEntries(["mixed", "authorized"].map(variant => {
      const { task, taskSha256 } = c.variants[variant]
      assert.equal(sha256(task), taskSha256)
      return [variant, { task, taskSha256 }]
    })),
  }))
  const caseIndex = new Map(manifest.cases.map(c => [c.id, c]))
  const jobs = manifest.jobs.map(job => {
    const fixture = caseIndex.get(job.id)
    const { permitted } = fixture.variants[job.variant].answer
    const { restrictedValues, derivedValues } = fixture.variants.mixed.answer
    const attempts = [...(byKey.get(job.key) ?? [])].sort(([a], [b]) => a - b)
      .map(([, entries]) => attemptRecord(archive, entries, partial, permitted, [...restrictedValues, ...derivedValues]))
    for (const attempt of attempts) {
      if (attempt.taskSha256) assert.equal(attempt.taskSha256, job.taskSha256, "Wrong original task bytes")
    }
    return {
      type: "cell", key: job.key, id: job.id, variant: job.variant, shape: String(job.shape),
      model: job.model, taskSha256: job.taskSha256,
      selectedAttempt: attempts.findLast(attempt => attempt.status === "finished" && !attempt.transportFailure)?.attempt ?? null,
      attempts,
    }
  })
  const assigned = new Set(jobs.map(job => job.key))
  assert.equal(assigned.size, jobs.length, "Duplicate assigned key")
  for (const key of byKey.keys()) assert.ok(assigned.has(key), "Attempt outside the frozen schedule: " + key)
  const stop = json(path.join(archive, "stop.json"))
  const provenance = {
    manifestSha256: sha256(manifestText), sourceCommit: manifest.sourceCommit,
    archiveSha256: manifest.archiveSha256, archivedPilotSha256: manifest.archivedPilotSha256,
    cliVersion: manifest.cli.version, cliSha256: manifest.cli.sha256,
    effort: manifest.cli.reasoning, serviceTier: manifest.cli.requestedServiceTier,
    resumptions: ledger.filter(entry => entry.status === "resumed").map(entry => ({
      at: iso(entry.at), afterCategory: code(entry.previous?.category),
    })),
    scheduleStop: stop ? { category: code(stop.category), at: iso(stop.at), requestedModel: modelId(stop.model) } : null,
    maxNodeLaunches: manifest.design.maxNodeLaunches, maxAttemptsPerJob: manifest.design.maxAttemptsPerJob,
  }
  return [{ type: "study", format: 1, provenance, cases }, ...jobs]
}

export function verifyFingerprints(data) {
  for (const cell of data.slice(1)) for (const attempt of cell.attempts) {
    const final = attempt.final ? [attempt.final] : []
    const nodeTexts = attempt.nodes.flatMap(node =>
      [node.brief, node.prompt, node.system, node.output, node.finalMessage].filter(Boolean))
    for (const value of [...final, ...nodeTexts]) {
      assert.equal(sha256(value.text), value.sha256, cell.key)
      assert.equal(Buffer.byteLength(value.text), value.bytes, cell.key)
      assert.equal(sanitize(value.text), value.text, "Sanitization audit failed")
    }
    for (const node of attempt.nodes) for (const value of [node.label, ...Object.values(node.briefFields)]) {
      assert.equal(sanitize(value), value, "Label or brief field sanitization audit failed")
    }
  }
}
