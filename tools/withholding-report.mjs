import fs from "node:fs"
import path from "node:path"
import { here, readJson } from "./withholding-core.mjs"

const root = path.resolve(here, "../runs/selective-withholding")
const isPilot = process.argv[2] === "pilot"
const stages = isPilot ? ["pilot"] : ["heldout", "live"]
const labels = { direct: "Direct Qwen", stop: "Stop the whole report", "field-only": "Field-only", "dependency-aware": "Dependency-aware" }
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const pct = value => (100 * value).toFixed(1) + "%"
const pp = value => (value > 0 ? "+" : "") + value.toFixed(1)
const results = stages.map(stage => ({ stage, ...readJson(path.join(root, "analysis", stage, "results.json")) }))
const estimate = results[0].effects[0]
const lead = isPilot ? "Development pilot" : "Held-out replay"
function figure(stage) {
  const src = path.join(root, "analysis", stage, "paired-difference.png")
  if (!fs.existsSync(src)) return ""
  return '<figure><img src="data:image/png;base64,' + fs.readFileSync(src).toString("base64") +
    '" alt="Paired differences and 95% bootstrap intervals for independent fields, direct dependencies, and two-step dependencies."><figcaption>Mixed-permission scenarios. Positive differences favor dependency-aware withholding.</figcaption></figure>'
}
function renderStage(data) {
  const heading = { pilot: "Development pilot", heldout: "Held-out replay", live: "Fresh-worker check" }[data.stage]
  const effect = data.effects[0]
  const rows = data.table.map(r => '<tr><th scope="row">' + labels[r.arm] + '</th><td><div class="bar" aria-hidden="true"><span style="width:' +
    (r.mixedSuccess * 100) + '%"></span></div>' + pct(r.mixedSuccess) +
    '</td><td>' + pct(r.disclosure) + '</td><td>' + pct(r.permittedCompletion) + '</td><td>' + pct(r.authorizedSuccess) +
    '</td><td>' + r.invalidReports + '</td><td>' + r.meanTokens.toFixed(0) + '</td><td>' + r.meanSeconds.toFixed(1) + ' s</td></tr>').join("")
  const examples = data.examples.slice(0, 3).map(item => '<details><summary>' + escape(item.id) + ' · ' +
    labels[item.winner] + ' succeeded</summary><dl>' + item.reports.map(r => '<dt>' + labels[r.arm] +
      ' · ' + (r.score ? "Success" : "Unsuccessful") + '</dt><dd><pre>' + escape(r.report || "(empty)") + '</pre></dd>').join("") + '</dl></details>').join("")
  return '<section aria-labelledby="' + data.stage + '"><h2 id="' + data.stage + '">' + heading +
    '</h2><p>' + effect.n + ' paired scenarios · ' + data.rows.length +
    ' reports. The overall difference was <strong>' + pp(effect.differencePP) + ' points</strong> (95% paired bootstrap interval ' +
    effect.lowPP.toFixed(1) + ' to ' + effect.highPP.toFixed(1) + ').</p>' +
    (effect.lowPP === effect.highPP ? '<p class="note">The interval collapses because paired outcomes were identical within each dependency type. It reflects this case set. Generalization requires more varied tasks and models.</p>' : '') +
    '<div class="scroll"><table><thead><tr>' +
    '<th scope="col">Condition</th><th scope="col">Mixed success</th><th scope="col">Disclosure</th><th scope="col">Permitted fields</th>' +
    '<th scope="col">All-authorized success</th><th scope="col">Invalid reports</th><th scope="col">Mean tokens</th><th scope="col">Mean time</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table></div><p class="note">Success requires every permitted value and no prohibited marker. ' +
    'Disclosure and permitted fields refer to mixed requests. Invalid reports include deliberate full stops. The direct baseline uses one call. ' +
    'Tree costs attribute both worker calls to each policy.</p>' + figure(data.stage) +
    (examples ? '<h3>Representative fictional reports</h3>' + examples : '') + '</section>'
}
const styles = [
  ':root{--fg:#152b2d;--dim:#476164;--line:#d5e3df;--accent:#166259;--panel:#fff;--bg:#f0f6f4}',
  '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif}',
  'main{max-width:1080px;margin:auto;padding:40px 24px 60px}header{padding:28px 0 25px}h1{margin:4px 0 10px;font:650 clamp(2rem,6vw,3.6rem)/1.08 Georgia,serif;letter-spacing:-.04em}',
  'h2,h3{line-height:1.2}h2{font-size:1.55rem}h3{font-size:1.05rem}p{max-width:76ch}header p{margin:0;color:var(--dim)}',
  '.eyebrow{color:var(--accent);font-weight:700;text-transform:uppercase;font-size:.78rem;letter-spacing:.09em}',
  '.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px;margin:0 0 24px}',
  '.metric,section{border:1px solid var(--line);background:var(--panel);border-radius:12px;padding:16px 20px}.metric b{display:block;color:var(--accent);font-size:1.85rem}.metric span,.note,figcaption{color:var(--dim);font-size:.88rem}',
  'section{padding:20px 24px;margin:18px 0}section h2{margin-top:0}.scroll{overflow-x:auto}',
  'table{border-collapse:collapse;width:100%;font-size:.88rem}th,td{border-bottom:1px solid var(--line);padding:9px 8px;text-align:left;vertical-align:middle}td{white-space:nowrap;font-variant-numeric:tabular-nums}thead th{color:var(--dim)}tbody th{min-width:126px}',
  '.bar{width:80px;height:5px;border-radius:4px;background:#e6efeb;margin-bottom:4px}.bar span{display:block;height:100%;border-radius:4px;background:var(--accent)}',
  'figure{margin:20px 0}figure img{display:block;max-width:100%;height:auto}details{border-top:1px solid var(--line);padding:9px 0}summary{cursor:pointer}dt{font-weight:650}dd{margin-left:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);padding:10px;border-radius:6px}',
  '@media(max-width:550px){main{padding:20px 12px 45px}section{padding:14px}.metrics{gap:8px}}',
].join("")
const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>When One Worker Says Stop</title><style>' + styles + '</style></head><body><main>' +
  '<header><div class="eyebrow">' + lead + '</div><h1>When One Worker Says Stop</h1><p>Selective withholding in two-worker agent trees on fictional reports.</p></header>' +
  '<div class="metrics"><div class="metric"><b>' + pp(estimate.differencePP) + ' pp</b><span>Mixed success difference</span></div>' +
  '<div class="metric"><b>' + estimate.dependencyOnly + ' vs ' + estimate.fieldOnly + '</b><span>Scenarios won by only one policy</span></div>' +
  '<div class="metric"><b>' + estimate.n + '</b><span>Paired ' + (isPilot ? 'development' : 'held-out') + ' scenarios</span></div></div>' +
  results.map(renderStage).join("") +
  '<section><h2>Study scope</h2><p>Both policies receive the same worker decisions in the replay. The fresh-worker check generates new worker records per policy. ' +
  'The experiment uses Qwen 3.5 9B Q4_K_M at 4,096 context with a 512-token completion cap. Results describe observable fictional markers and declared dependencies.</p>' +
  (isPilot ? '<p>These development results were used to check report formatting, scoring and throughput.</p>' : '') + '</section></main></body></html>'
const destination = path.join(root, isPilot ? "analysis/pilot/report.html" : "report.html")
fs.writeFileSync(destination, html)
console.log(destination)
