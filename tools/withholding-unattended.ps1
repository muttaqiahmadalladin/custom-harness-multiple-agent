param(
  [Parameter(Mandatory = $true)][DateTimeOffset]$StartAt
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$study = 'runs/selective-withholding'
$protocol = Get-Content -LiteralPath "$study/frozen.json" -Raw | ConvertFrom-Json
if ($protocol.budget.count -eq 0) {
  'Freeze selected the feasibility pilot. No held-out inference is scheduled.'
  exit 0
}

"Study starts at $StartAt"
while ([DateTimeOffset]::Now -lt $StartAt) {
  $remaining = ($StartAt - [DateTimeOffset]::Now).TotalSeconds
  Start-Sleep -Seconds ([Math]::Min(60, [Math]::Max(1, [Math]::Ceiling($remaining))))
}

# Load the pinned model if it is idle and unloaded. Existing loaded models stay in place.
$models = (Invoke-RestMethod 'http://127.0.0.1:1234/api/v1/models' -TimeoutSec 10).models
$model = $models | Where-Object key -eq 'qwen/qwen3.5-9b'
if (-not @($model.loaded_instances).Count) {
  & lms load 'qwen/qwen3.5-9b' --context-length 4096 --parallel 1 --yes
  if ($LASTEXITCODE -ne 0) { throw 'LM Studio model load failed' }
}
$python = 'runs/withholding-plot-env/Scripts/python.exe'
foreach ($stage in 'heldout', 'live') {
  "[$((Get-Date).ToString('s'))] Running $stage"
  node tools/withholding-study.mjs $stage
  if ($LASTEXITCODE -ne 0) { throw "$stage inference failed. Resume with this script." }
  node tools/withholding-analyze.mjs $stage
  if ($LASTEXITCODE -ne 0) { throw "$stage analysis failed" }
  & $python tools/withholding-plot.py "$study/analysis/$stage/results.json"
  if ($LASTEXITCODE -ne 0) { throw "$stage plot failed" }
}

$main = Get-Content -LiteralPath "$study/analysis/heldout/results.json" -Raw | ConvertFrom-Json
$live = Get-Content -LiteralPath "$study/analysis/live/results.json" -Raw | ConvertFrom-Json
$memo = @(
  '# Selective withholding — findings'
  ''
  ('On the held-out replay, dependency-aware withholding changed mixed-permission report success by {0:F1} percentage points (95% paired interval {1:F1} to {2:F1}, {3} scenarios).' -f $main.effects[0].differencePP,$main.effects[0].lowPP,$main.effects[0].highPP,$main.effects[0].n)
  ''
  ('Dependency-aware withholding alone succeeded in {0} paired scenarios. Field-only alone succeeded in {1}.' -f $main.effects[0].dependencyOnly,$main.effects[0].fieldOnly)
  ''
  ('With fresh workers, the difference was {0:F1} points (95% paired interval {1:F1} to {2:F1}, {3} scenarios).' -f $live.effects[0].differencePP,$live.effects[0].lowPP,$live.effects[0].highPP,$live.effects[0].n)
  ''
  ('The two studies produced {0} replay reports and {1} live reports. Direct-model costs are reported separately because the baseline makes one model call.' -f $main.rows.Count,$live.rows.Count)
  ''
  'Scope is one Q4_K_M model, declared lineage, and observable fictional markers. See the analysis subdirectories for per-case outcomes, disclosure, utility, cost, paired figures, and representative reports.'
)
$memo | Set-Content -LiteralPath "$study/findings.md" -Encoding utf8
"[$((Get-Date).ToString('s'))] Study package complete at $study"
