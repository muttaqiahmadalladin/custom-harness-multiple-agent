param(
    [Parameter(Mandatory = $true)][string]$Document,
    [Parameter(Mandatory = $true)][string]$Pdf
)

$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $Document).Path
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Pdf)
$word = New-Object -ComObject Word.Application
$manuscript = $null
try {
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    $manuscript = $word.Documents.Open($source, $false, $true, $false)
    $manuscript.ExportAsFixedFormat($destination, 17)
} finally {
    if ($null -ne $manuscript) { $manuscript.Close(0) }
    $word.Quit(0)
}
