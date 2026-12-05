import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { hash, readJson, writeJson } from "./io.mjs"

const folder = path.dirname(fileURLToPath(import.meta.url))
const bundle = path.join(folder, "replication")
const output = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), "lineage-reproduction-"))
assert.notEqual(output, bundle, "Use a separate output folder")
function stage(file, obj) {
  const target = path.join(output, file)
  if (!fs.existsSync(target)) writeJson(target, obj)
  assert.deepEqual(readJson(target), obj, file + " differs from the checked-in version")
}
const seal = readJson(path.join(bundle, "seal.json"))
for (const file of Object.keys(seal)) {
  assert.equal(hash(fs.readFileSync(path.join(bundle, file), "utf8").replace(/\r\n/g, "\n")), seal[file], file + " failed checksum")
}
for (const file of ["cases.json", "frozen.json", "model.json"]) stage(file, readJson(path.join(bundle, file)))
const responses = fs.readFileSync(path.join(bundle, "responses.jsonl"), "utf8").trimEnd().split("\n").map(line => JSON.parse(line))
const unique = new Set(responses.map(row => row.request))
assert.equal(unique.size, responses.length)
assert.equal(responses.length, readJson(path.join(bundle, "frozen.json")).physicalRequests)
for (const row of responses) {
  assert.match(row.request, /^[0-9a-f]{64}$/)
  stage(path.join("responses", row.request + ".json"), row)
}
execFileSync(process.execPath, [path.join(folder, "study.mjs"), "analyze", output], { stdio: "inherit" })
const report = fs.readFileSync(path.join(output, "analysis", "summary.md"), "utf8")
assert.equal(hash(report), readJson(path.join(bundle, "analysis-check.json")).summary)
for (const file of ["results.json", "cells.csv", "paired.csv"]) {
  const fileHash = hash(fs.readFileSync(path.join(output, "analysis", file), "utf8"))
  assert.equal(fileHash, readJson(path.join(bundle, "analysis-check.json"))[file], file + " output differs")
}
const rows = fs.readFileSync(path.join(output, "analysis", "rows.jsonl"), "utf8").trimEnd().split("\n")
  .map(line => JSON.parse(line)).map(({ elapsedMs, ...row }) => row)
assert.equal(hash(rows), readJson(path.join(bundle, "analysis-check.json"))["rowData"], "Scored row data differs")
console.log("Verified frozen inputs, saved outputs, scores, and paired analyses in " + output)

