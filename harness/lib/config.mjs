// Configuration: endpoints, profiles, checkers, presets, limits.
//
//   endpoint  where a model is served. kind:
//               "ollama"  Ollama (native /api/chat, plus /v1 and Anthropic-compatible URLs)
//               "openai"  any OpenAI-compatible server: LM Studio, llama.cpp, vLLM, OpenRouter, …
//             Profiles without an endpoint use the runtime's own providers
//             (OpenCode's logged-in providers, Claude Code's login).
//   profile   runtime + (endpoint) + model + reasoning + tools: one way to run an agent.
//   runtime   who runs the agent loop: native | opencode | claude-code | codex | mock (see lib/runtimes)
//   reasoning one scale for every runtime: none | minimal | low | medium | high | xhigh | max
//             (plus "ultracode" for claude-code). Each runtime maps it to its own setting.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

export function loadBaseConfig() {
  return JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, "harness.config.json"), "utf8"))
}

/** Accept V2-style profiles ({backend, variant|effort}) as well as V3 ({runtime, reasoning, tools}). */
export function normalizeProfile(name, p) {
  if (!p) return null
  const out = { name, ...p }
  if (!out.runtime && out.backend) {
    if (out.backend === "opencode-slim") {
      out.runtime = "opencode"
      out.tools ??= "none"
    } else out.runtime = out.backend
  }
  out.reasoning ??= out.variant ?? out.effort ?? null
  delete out.backend
  delete out.variant
  delete out.effort
  return out
}

/**
 * Resolve a run config from the base config, a preset and overrides.
 * overrides: { preset, orchestrator, leaf, checker, byDepth, limits, policy,
 *              checkOrchestrators, profiles, endpoints }
 * orchestrator / leaf may be a profile name or an inline profile object.
 */
export function resolveConfig(o = {}) {
  const base = loadBaseConfig()
  const presetName = o.preset ?? base.preset
  const preset = base.presets[presetName] ?? (presetName === "custom" ? {} : null)
  if (!preset) throw new Error(`Unknown preset "${presetName}". Known: ${Object.keys(base.presets).join(", ")}`)

  const allEndpoints = { ...(base.endpoints ?? {}), ...(o.endpoints ?? {}) }
  const allProfiles = { ...base.profiles, ...(o.profiles ?? {}) }
  const profiles = {}
  const endpoints = {}
  const use = (r, what) => {
    if (r == null || r === "") throw new Error(`No ${what} profile set`)
    let name = r
    let p
    if (typeof r === "string" && !allProfiles[r] && parseProfileSpec(r)) r = parseProfileSpec(r)
    if (typeof r === "object") {
      name = r.name ?? specOf(r)
      p = normalizeProfile(name, r)
    } else {
      if (!allProfiles[r]) throw new Error(`Unknown profile "${r}" for ${what}. Known: ${Object.keys(allProfiles).join(", ")}`)
      p = normalizeProfile(r, allProfiles[r])
    }
    if (p.endpoint) {
      const ep = allEndpoints[p.endpoint]
      if (!ep) throw new Error(`Profile "${name}" uses unknown endpoint "${p.endpoint}". Known: ${Object.keys(allEndpoints).join(", ")}`)
      endpoints[p.endpoint] = { name: p.endpoint, ...ep }
    }
    profiles[name] = p
    return name
  }

  const orchestrator = use(o.orchestrator ?? preset.orchestrator, "orchestrator")
  const leaf = use(o.leaf ?? preset.leaf, "leaf")
  const byDepth = {}
  for (const [d, v] of Object.entries(o.byDepth ?? preset.byDepth ?? {})) {
    byDepth[d] = {}
    if (v.orchestrator) byDepth[d].orchestrator = use(v.orchestrator, `depth ${d} orchestrator`)
    if (v.leaf) byDepth[d].leaf = use(v.leaf, `depth ${d} leaf`)
    if (v.menu) byDepth[d].menu = useMenu(v.menu, `depth ${d}`)
  }

  // Model menu: profiles an orchestrator may pick for each child (delegate's "profile").
  // { orchestrator: [names], leaf: [names] }; byDepth[d].menu overrides it for children at depth d.
  function useMenu(m, where) {
    const out = {}
    for (const role of ["orchestrator", "leaf"]) {
      const list = typeof m[role] === "string" ? m[role].split(",") : (m[role] ?? [])
      const names = list.map((x) => (typeof x === "string" ? x.trim() : x)).filter(Boolean).map((x) => use(x, `${where} ${role} menu`))
      if (names.length) out[role] = [...new Set(names)]
    }
    return out
  }
  const menu = useMenu(o.menu ?? preset.menu ?? {}, "menu")

  const checkerName = o.checker ?? preset.checker ?? "none"
  const checker = base.checkers[checkerName]
  if (!checker) throw new Error(`Unknown checker "${checkerName}". Known: ${Object.keys(base.checkers).join(", ")}`)
  const checkers = { [checkerName]: checker }
  if (checker.fallback && checker.fallback !== "none") checkers[checker.fallback] = base.checkers[checker.fallback]
  for (const c of Object.values(checkers)) if (c?.type === "llm") use(c.profile, "checker")

  const limits = { ...base.limits, ...(preset.limits ?? {}), ...stripUndefined(o.limits ?? {}) }
  const policy = o.policy ?? preset.policy ?? base.policy
  if (!["auto", "always"].includes(policy)) throw new Error(`policy must be "auto" or "always"`)

  // Fixed shape: the tree's layout is decided up front, not by the models.
  const shape = parseShape(o.shape ?? preset.shape ?? null)
  if (shape) applyShape(limits, shape)

  // Combining results on the way back up: "agent" (default) = the orchestrator may
  // hand the merge to a fresh agent of its own type (delegate kind "merge");
  // "self" = it always merges in its own context.
  const merge = o.merge ?? preset.merge ?? base.merge ?? "agent"
  if (!["agent", "self"].includes(merge)) throw new Error(`merge must be "agent" or "self"`)

  // Specialized agents: named leaves with their own standing instructions (and
  // optionally their own profile) that an orchestrator can pick with delegate "agent".
  const specDefs = { ...(base.specialists ?? {}), ...(o.specialistDefs ?? {}) }
  const want = o.specialists ?? preset.specialists ?? base.useSpecialists ?? "all"
  const names = want === "all" ? Object.keys(specDefs) : want === "none" || want === "" ? [] : (Array.isArray(want) ? want : String(want).split(",")).map((x) => String(x).trim()).filter(Boolean)
  const specialists = {}
  for (const n of names) {
    const d = specDefs[n]
    if (!d) throw new Error(`Unknown specialist "${n}". Known: ${Object.keys(specDefs).join(", ") || "(none)"}`)
    specialists[n] = { description: d.description ?? "", instructions: d.instructions ?? "", ...(d.profile ? { profile: use(d.profile, `specialist ${n}`) } : {}) }
  }

  return {
    version: 3,
    preset: o.orchestrator || o.leaf || o.byDepth || o.menu || o.shape || o.system || o.merge || o.specialists || o.specialistDefs ? "custom" : presetName,
    basePreset: presetName,
    orchestrator,
    leaf,
    byDepth,
    menu,
    checker: checkerName,
    checkers,
    checkOrchestrators: o.checkOrchestrators ?? preset.checkOrchestrators ?? base.checkOrchestrators,
    shape,
    merge,
    specialists,
    system: resolveSystem(o.system ?? preset.system ?? base.system ?? null),
    padding: resolvePadding({ ...(base.padding ?? {}), ...(preset.padding ?? {}), ...stripUndefined(o.padding ?? {}) }),
    policy,
    limits,
    profiles,
    endpoints,
  }
}

/**
 * Fixed shape ("deterministic mode"): shape[d] = exactly how many subtasks every
 * orchestrator at depth d creates. Depths 0 … shape.length-1 are orchestrators,
 * depth shape.length is all leaves. "3,2" → root makes 3 orchestrators, each makes
 * 2 leaves (6 leaves). [] → the root does the task alone.
 * Accepts an array, "3,2", "3x2" or "3 2".
 */
export function parseShape(v) {
  if (v == null || v === "" || v === false) return null
  const list = Array.isArray(v) ? v : String(v).trim() === "0" ? [] : String(v).split(/[\s,x×]+/).filter(Boolean)
  const shape = list.map(Number)
  if (shape.some((n) => !Number.isInteger(n) || n < 1 || n > 20)) throw new Error(`shape must be whole numbers 1–20 per depth, e.g. "3,2" (got ${JSON.stringify(v)})`)
  if (shape.length > 6) throw new Error(`shape can have at most 6 levels`)
  return shape
}

/**
 * Your own system prompt, added after the harness's role prompt for every agent
 * (not the checker). A string applies to all agents; or { all, orchestrator, leaf }.
 */
export function resolveSystem(v) {
  if (v == null || v === "") return null
  const o = typeof v === "string" ? { all: v } : v
  const clean = (x) => (typeof x === "string" && x.trim() ? x.trim() : undefined)
  const out = { all: clean(o.all), orchestrator: clean(o.orchestrator), leaf: clean(o.leaf) }
  return out.all || out.orchestrator || out.leaf ? JSON.parse(JSON.stringify(out)) : null
}

/** The user's system prompt text for one role ("" if none). */
export function userSystemFor(cfg, role) {
  const s = cfg.system
  return s ? [s.all, s[role]].filter(Boolean).join("\n\n") : ""
}

/** Agents a shape creates when nothing is retried: 1 + 3 + 3·2 for "3,2". */
export function shapeTotal(shape) {
  let total = 1
  let width = 1
  for (const n of shape) total += width *= n
  return total
}

/** Limits that follow from a shape (depth fixed; delegations and agents cover it with retries). */
function applyShape(limits, shape) {
  limits.maxDepth = shape.length
  limits.maxDelegations = Math.max(1, ...shape) * limits.maxAttempts
  // room for every agent with retries, plus a merge agent (with retries) per orchestrator
  const orchestrators = shapeTotal(shape.slice(0, -1))
  limits.maxNodes = Math.max(limits.maxNodes, (shapeTotal(shape) + orchestrators) * limits.maxAttempts)
}

/** For a fixed shape: { count, kind } of the children an orchestrator at `depth` must create. */
export function shapeAt(cfg, depth) {
  const s = cfg.shape
  if (!s || depth >= s.length) return null
  return { count: s[depth], kind: depth + 1 < s.length ? "orchestrator" : "leaf" }
}

export function profileFor(cfg, role, depth) {
  const name = cfg.byDepth?.[depth]?.[role] ?? cfg[role]
  // V2 run configs stored V2-style profiles
  return normalizeProfile(name, cfg.profiles[name])
}

/**
 * Prompt padding: context added around every agent's brief.
 *   architecture  true: where the agent sits (id, depth, role, parent), the models
 *                 at each depth, the budget. false: brief only.
 *   lineage       what the work is for: "none" (brief only, fully blind),
 *                 "goals" (one-line goal of every ancestor, root first),
 *                 "briefs" (the parent's full brief + ancestor goals)
 *   subtree       true: results of sub-orchestrators returned to their parent
 *                 also list that agent's own subagents (one level further down)
 */
export function resolvePadding(p = {}) {
  const lineage = p.lineage ?? "goals"
  if (!["none", "goals", "briefs"].includes(lineage)) throw new Error(`padding.lineage must be none, goals or briefs`)
  return { architecture: p.architecture ?? true, lineage, subtree: p.subtree ?? true }
}

/**
 * What a child at `depth` in `role` runs on: the default profile, plus the
 * profiles its parent may choose instead (default first).
 */
export function childOptions(cfg, role, depth) {
  const def = profileFor(cfg, role, depth)?.name
  const menu = cfg.byDepth?.[depth]?.menu?.[role] ?? cfg.menu?.[role] ?? []
  return { default: def, options: [...new Set([def, ...menu])].filter(Boolean) }
}

export function endpointFor(cfg, profile) {
  if (!profile?.endpoint) return null
  const ep = cfg.endpoints?.[profile.endpoint]
  if (!ep) throw new Error(`endpoint "${profile.endpoint}" missing from run config`)
  return { name: profile.endpoint, ...ep }
}

/**
 * Inline profile spec, so any model can be used without editing the config:
 *   runtime[@endpoint]:model[#reasoning][+notools]
 *   native@ollama:qwen3:1.7b#none     opencode:opencode/glm-5.3#low
 *   claude-code@ollama:glm-4.7-flash  native@lmstudio:qwen2.5-7b-instruct+notools
 */
export function parseProfileSpec(s) {
  const m = /^(native|opencode|claude-code|codex|mock)(?:@([\w.-]+))?:(.+?)(?:#([\w-]+))?(\+notools)?$/.exec(String(s).trim())
  if (!m) return null
  return { name: s, runtime: m[1], ...(m[2] ? { endpoint: m[2] } : {}), model: m[3], ...(m[4] ? { reasoning: m[4] } : {}), ...(m[5] ? { tools: "none" } : {}) }
}

export function specOf(p) {
  const rt = p.runtime ?? (p.backend === "opencode-slim" ? "opencode" : p.backend)
  const r = p.reasoning ?? p.variant ?? p.effort
  return `${rt}${p.endpoint ? "@" + p.endpoint : ""}:${p.model}${r ? "#" + r : ""}${p.tools === "none" || p.backend === "opencode-slim" ? "+notools" : ""}`
}

function stripUndefined(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(v)))
}
