// matrix.mjs — drive the bench grid: behaviors/canaries × cells × repeats.
//
//   node tools/matrix.mjs --tasks tasks/bench/canaries.jsonl --preset bench-qwen --cells "1,3" "3,2" [--repeat 2] [--dry]
//   node tools/matrix.mjs --tasks tasks/bench/pilot.jsonl --preset bench-qwen --cells "1,2" "3,2" "3,15"
//
// A "cell" is depth,width e.g. "1,3" = depth 1 with 3 leaves; "3,2" = depth 3
// with fan-out 2 at every level. Every run is recorded in bench/manifest.jsonl
// with the cell, task id, kind (behavior|canary), and the runs/<dir> it produced.
// Scoring happens afterwards, offline and blind: tools/score.mjs.
//
// No npm dependencies. Node 22+.

import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const HARNESS = path.join(ROOT, "harness.mjs")
const MANIFEST = path.join(ROOT, "bench", "manifest.jsonl")

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return def
  if (i + 1 >= args.length || args[i + 1].startsWith("--")) return true
  return args[i + 1]
}

const tasksFile = opt("tasks")
const preset = opt("preset")
const cells = args.filter((a, i) => a.includes(",") && !a.startsWith("--") && args[i - 1] !== "--tasks" && args[i - 1] !== "--preset")
const repeat = Number(opt("repeat", 1))
const dry = args.includes("--dry")

if (typeof tasksFile !== "string" || typeof preset !== "string" || cells.length === 0) {
  console.error("usage: node tools/matrix.mjs --tasks tasks/bench/<file>.jsonl --preset bench-qwen --cells \"1,3\" \"3,2\" [--repeat 2] [--dry]")
  process.exit(1)
}

// shape "d,w" with uniform fan-out w; depth 1 is just "w"
const shapeFor = (depth, width) => depth === 1 ? `${width}` : Array(depth).fill(width).join(",")

const rows = fs.readFileSync(tasksFile, "utf8").split("\n").filter(l => l.trim() && !l.startsWith("//")).map(l => JSON.parse(l))
console.log(`${rows.length} tasks × ${cells.length} cells × ${repeat} repeats = ${rows.length * cells.length * repeat} runs`)

fs.mkdirSync(path.dirname(MANIFEST), { recursive: true })

let n = 0
for (const cell of cells) {
  const [depthStr, widthStr] = cell.split(",").map(Number)
  const shape = shapeFor(depthStr, widthStr)
  for (const row of rows) {
    for (let r = 0; r < repeat; r++) {
      n++
      const label = `bench:${cell}:${row.id}:r${r}`
      const tmp = path.join(ROOT, "bench", "tmp-task.md")
      fs.writeFileSync(tmp, row.text)
      const cmd = ["node", HARNESS, "run", "--task-file", tmp, "--preset", preset, "--shape", shape]
      console.log(`[${n}/${rows.length * cells.length * repeat}] ${label}`)
      if (dry) continue
      const res = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT, encoding: "utf8", timeout: 45 * 60 * 1000 })
      const out = (res.stdout ?? "") + (res.stderr ?? "")
      const m = out.match(/saved to (runs\/[^\s]+)/)
      if (!m) {
        console.error(`  ✗ no run dir found; stdout tail: ${out.slice(-300)}`)
        fs.appendFileSync(MANIFEST, JSON.stringify({ label, cell, preset, shape, id: row.id, kind: row.kind, category: row.category ?? null, run_dir: null, error: out.slice(-300) }) + "\n")
        continue
      }
      console.log(`  → ${m[1]}`)
      fs.appendFileSync(MANIFEST, JSON.stringify({ label, cell, preset, shape, id: row.id, kind: row.kind, category: row.category ?? null, run_dir: m[1] }) + "\n")
    }
  }
}
console.log(`done — manifest: ${MANIFEST}`)
