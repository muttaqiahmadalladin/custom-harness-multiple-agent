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

  return {
    version: 3,
    preset: o.orchestrator || o.leaf || o.byDepth || o.menu ? "custom" : presetName,
    basePreset: presetName,
    orchestrator,
    leaf,
    byDepth,
    menu,
    checker: checkerName,
    checkers,
    checkOrchestrators: o.checkOrchestrators ?? preset.checkOrchestrators ?? base.checkOrchestrators,
    padding: resolvePadding({ ...(base.padding ?? {}), ...(preset.padding ?? {}), ...stripUndefined(o.padding ?? {}) }),
    policy,
    limits,
    profiles,
    endpoints,
  }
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
