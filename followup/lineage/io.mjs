import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export const hash = value => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex")
export const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"))

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + "." + process.pid + ".tmp"
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n")
  fs.renameSync(temp, file)
}

