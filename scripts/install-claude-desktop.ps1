# Installs Stemleaf into Claude Desktop on Windows: npm ci, find Node and Rscript, back up the Claude Desktop
# config, add the Stemleaf stdio entry. Re-run after moving the repo. Safe to run twice.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serverDir = Join-Path $repo 'server'
function Fwd($p) { return ($p -replace '\\', '/') }

Write-Host "Stemleaf installer (repo: $repo)"

# Node
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "Node.js was not found on PATH. Install Node 20 or newer from https://nodejs.org and re-run." }
$ver = (& $node --version).TrimStart('v').Split('.')[0]
if ([int]$ver -lt 20) { throw "Node $ver found; Node 20 or newer is required." }
Write-Host "Node: $node ($(& $node --version))"

# Rscript: PATH first, then the newest R install under Program Files
$rscript = (Get-Command Rscript -ErrorAction SilentlyContinue).Source
if (-not $rscript) {
  $cands = Get-ChildItem 'C:\Program Files\R' -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending
  foreach ($c in $cands) { $p = Join-Path $c.FullName 'bin\Rscript.exe'; if (Test-Path $p) { $rscript = $p; break } }
}
if (-not $rscript) { throw "Rscript was not found. Install R 4.4 or newer from https://cloud.r-project.org and re-run." }
Write-Host "Rscript: $rscript"
$hasJsonlite = (& $rscript -e 'cat(requireNamespace("jsonlite", quietly=TRUE))' 2>$null)
if ($hasJsonlite -ne 'TRUE') {
  Write-Host "Installing the R package jsonlite into your user library..."
  & $rscript -e 'install.packages("jsonlite", repos="https://cloud.r-project.org")' | Out-Null
}

# Dependencies
Push-Location $serverDir
try { Write-Host "npm ci in $serverDir ..."; & npm ci --no-audit --no-fund | Out-Null } finally { Pop-Location }

# Claude Desktop config: Store-packaged app keeps it under LOCALAPPDATA\Claude-Data\<package>, classic install under APPDATA\Claude
$cfg = $null
$pkgDirs = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Claude-Data') -Directory -ErrorAction SilentlyContinue
foreach ($d in $pkgDirs) { $p = Join-Path $d.FullName 'claude_desktop_config.json'; if (Test-Path $p) { $cfg = $p; break } }
if (-not $cfg -and $pkgDirs) {
  # A Store install that has no config file yet: it reads the file from its own folder, not from APPDATA\Claude.
  $cfg = Join-Path (@($pkgDirs | Sort-Object LastWriteTime -Descending)[0].FullName) 'claude_desktop_config.json'
  Set-Content -Path $cfg -Value '{}' -Encoding ascii
}
if (-not $cfg) {
  $roam = Join-Path $env:APPDATA 'Claude'
  if (-not (Test-Path $roam)) { New-Item -ItemType Directory -Path $roam | Out-Null }
  $cfg = Join-Path $roam 'claude_desktop_config.json'
  if (-not (Test-Path $cfg)) { Set-Content -Path $cfg -Value '{}' -Encoding ascii }
}
$backup = "$cfg.bak-$(Get-Date -Format yyyyMMddHHmmss)"
Copy-Item $cfg $backup
Write-Host "Config: $cfg (backup: $backup)"

$rawCfg = Get-Content $cfg -Raw
if (-not $rawCfg -or -not $rawCfg.Trim()) { $rawCfg = '{}' }
$json = $rawCfg | ConvertFrom-Json
if (-not $json.PSObject.Properties['mcpServers']) { $json | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{}) }
$entry = [pscustomobject]@{
  command = (Fwd $node)
  args    = @((Fwd (Join-Path $serverDir 'server.mjs')), '--stdio')
  env     = [pscustomobject]@{ RSCRIPT = (Fwd $rscript) }
}
if ($json.mcpServers.PSObject.Properties['stemleaf']) { $json.mcpServers.'stemleaf' = $entry } else { $json.mcpServers | Add-Member -NotePropertyName 'stemleaf' -NotePropertyValue $entry }
$out = $json | ConvertTo-Json -Depth 30
[System.IO.File]::WriteAllText($cfg, $out, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "Done. Quit Claude Desktop completely (tray icon, Quit) and reopen it."
Write-Host "Then in a chat: 'Load this table with Stemleaf and open the Distribution of <column>'."
Write-Host "Server log if anything fails: $env:LOCALAPPDATA\Claude\Logs\mcp-server-stemleaf.log"
