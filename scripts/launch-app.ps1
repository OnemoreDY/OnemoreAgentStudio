param(
  [int]$Port = 18765,
  [switch]$CreateShortcut
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Url = "http://127.0.0.1:$Port"

if ($CreateShortcut) {
  $desktop = [Environment]::GetFolderPath("Desktop")
  $lnkPath = Join-Path $desktop "OnemoreAgentStudio.lnk"
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($lnkPath)
  $sc.TargetPath = "powershell.exe"
  $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Port $Port"
  $sc.WorkingDirectory = $RepoRoot
  $sc.Description = "启动 OnemoreAgentStudio 本地液态玻璃运转台"
  $sc.Save()
  Write-Host "已生成桌面快捷方式：$lnkPath"
  exit 0
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error "未检测到 Node.js，请先安装 Node.js 22.5+（https://nodejs.org/）。"
  exit 1
}

function Test-Health {
  try {
    $res = Invoke-RestMethod -Uri "$Url/api/health" -TimeoutSec 1
    return [bool]$res.ok
  } catch {
    return $false
  }
}

if (-not (Test-Health)) {
  $env:OAS_PORT = "$Port"
  Start-Process -FilePath $node.Source -ArgumentList @("--no-warnings", (Join-Path $RepoRoot "src\server.mjs")) -WorkingDirectory $RepoRoot -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-Health) { break }
  }
}

if (-not (Test-Health)) {
  Write-Error "本地看板服务未能启动，请在终端执行 node --no-warnings src/server.mjs 查看报错。"
  exit 1
}

$edgeCandidates = @(
  "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$browser = $edgeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($browser) {
  $profileDir = Join-Path $RepoRoot "runtime\desktop-app-profile"
  New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
  Start-Process -FilePath $browser -ArgumentList @("--app=$Url", "--user-data-dir=$profileDir", "--window-size=1480,920")
} else {
  Start-Process $Url
}
