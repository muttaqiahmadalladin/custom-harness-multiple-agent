// Tool definitions, in one neutral form: { name, description, parameters (JSON Schema) }.
// Runtimes translate them: MCP for Claude Code, function tools for the native
// runtime, and the OpenCode `delegate` tool mirrors DELEGATE (see opencode-config/tool).

import fs from "node:fs"
import path from "node:path"

export const DELEGATE = {
  name: "delegate",
  description:
    "Hand one subtask to a new sandboxed subagent and get back its result with a verdict. " +
    "The subagent sees ONLY the brief you write here. Call several times in one turn to run subagents in parallel.",
  parameters: {
    type: "object",
    properties: {
      goal: { type: "string", description: "What the subagent must produce. Self-contained." },
      inputs: { type: "string", description: "Every fact, text or data it needs. It cannot see anything else." },
      constraints: { type: "string", description: "Rules it must follow." },
      output_format: { type: "string", description: "Exact shape of the answer you want back." },
      done_criteria: { type: "string", description: "How to tell the result is good. The checker judges against this." },
      max_words: { type: "integer", minimum: 1, description: "Upper bound on the answer's length." },
      agent: { type: "string", description: 'Name of a specialized agent (listed in your instructions) to do this subtask as a leaf. Omit for a plain worker.' },
      kind: { type: "string", enum: ["leaf", "orchestrator", "merge"], description: '"leaf" does the work; "orchestrator" splits it further; "merge" (once your subtasks are done) has a fresh agent on your own model combine their results. Default leaf.' },
      profile: { type: "string", description: "Model profile for this subagent, from the 'Subagent models' list in your instructions. Omit to use the default for that kind." },
      retry_of: { type: "string", description: "Id of an earlier subagent whose subtask this re-attempts, e.g. 0.2" },
      label: { type: "string", description: "Short name for the run log." },
    },
    required: ["goal"],
  },
}

// ---------- sandboxed file tools (native runtime leaves) ----------

const MAX_READ = 60_000

/** Resolve p inside root; throws if it would escape (.., absolute paths, symlinks out). */
function inside(root, p) {
  const rootReal = fs.realpathSync(root)
  const full = path.resolve(rootReal, String(p ?? "."))
  if (full !== rootReal && !full.startsWith(rootReal + path.sep)) throw new Error(`path "${p}" is outside your working folder`)
  // follow symlinks for anything that already exists
  let probe = full
  while (!fs.existsSync(probe) && probe !== rootReal) probe = path.dirname(probe)
  const real = fs.realpathSync(probe)
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error(`path "${p}" is outside your working folder`)
  return full
}

export const FILE_TOOLS = [
  {
    name: "list_files",
    description: "List files in your private working folder (or a subfolder of it).",
    parameters: { type: "object", properties: { path: { type: "string", description: "Subfolder, default ." } } },
    run(root, a) {
      const dir = inside(root, a.path ?? ".")
      const out = []
      const walk = (d, rel) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (out.length >= 500) return
          const r = path.join(rel, e.name)
          if (e.isDirectory()) walk(path.join(d, e.name), r)
          else out.push(`${r}  (${fs.lstatSync(path.join(d, e.name)).size} bytes)`)
        }
      }
      walk(dir, "")
      return out.length ? out.join("\n") : "(empty)"
    },
  },
  {
    name: "read_file",
    description: "Read a text file from your working folder.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    run(root, a) {
      const s = fs.readFileSync(inside(root, a.path), "utf8")
      return s.length > MAX_READ ? s.slice(0, MAX_READ) + `\n… (${s.length - MAX_READ} more chars)` : s
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a text file in your working folder. Use it for long deliverables; still summarize them in your answer.",
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    run(root, a) {
      const f = inside(root, a.path)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, String(a.content ?? ""))
      return `wrote ${a.path} (${Buffer.byteLength(String(a.content ?? ""))} bytes)`
    },
  },
]
