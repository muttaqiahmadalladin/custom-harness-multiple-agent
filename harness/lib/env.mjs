// Load KEY=value lines from the harness's .env (gitignored) into process.env.
// Existing environment variables win.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".env")
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m || process.env[m[1]] !== undefined) continue
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2")
  }
}
