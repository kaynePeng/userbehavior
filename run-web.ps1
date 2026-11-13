# 一键起 React 看板（web/）：API 没起就先起 API，再起 Vite dev server，最后打印可访问地址
# 用法：
#   .\run-web.ps1              # 起服务，不自动开浏览器
#   .\run-web.ps1 -Open        # 起服务并打开实时看板
#   .\run-web.ps1 -Port 5173 -ApiPort 8100
param(
    [int]$Port = 5173,
    [int]$ApiPort = 8100,
    [switch]$Open
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Join-Path $root "web"
$py = Join-Path $root "server\.venv\Scripts\python.exe"

function Test-Port([int]$p) {
    return [bool](Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue)
}

# 1) API
if (Test-Port $ApiPort) {
    Write-Host "API 已在 $ApiPort 上跑着，跳过"
} else {
    if (-not (Test-Path $py)) {
        Write-Host "没找到 .venv，先跑一次 .\run-local.ps1 把环境建起来" -ForegroundColor Yellow
        exit 1
    }
    Write-Host "启动 API（$ApiPort）..."
    $oldDb = $env:UB_DB_PATH
    $oldReplay = $env:UB_REPLAY_DIR
    $oldAdmin = $env:UB_ADMIN_ENABLED
    $env:UB_DB_PATH = Join-Path $root "server\data\dev.duckdb"
    $env:UB_REPLAY_DIR = Join-Path $root "server\data\replay"
    $env:UB_ADMIN_ENABLED = "1"
    Start-Process -FilePath $py `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$ApiPort" `
        -WorkingDirectory (Join-Path $root "server") -WindowStyle Hidden
    $env:UB_DB_PATH = $oldDb
    $env:UB_REPLAY_DIR = $oldReplay
    $env:UB_ADMIN_ENABLED = $oldAdmin
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Port $ApiPort) { break }
    }
    if (-not (Test-Port $ApiPort)) {
        Write-Host "API 没起来，检查 $root\server\data 是否可写、依赖是否装好" -ForegroundColor Red
        exit 1
    }
    Write-Host "API 就绪"
}

# 2) 依赖
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) {
    Write-Host "没找到 npm，先装 Node 22+ 再跑这个脚本" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path (Join-Path $web "node_modules"))) {
    Write-Host "首次运行，装前端依赖（走 npmmirror）..."
    Push-Location $web
    & $npm install --registry=https://registry.npmmirror.com
    Pop-Location
}

# 3) Vite
if (Test-Port $Port) {
    Write-Host "Vite 已在 $Port 上跑着，跳过"
} else {
    Write-Host "启动 Vite（$Port）..."
    Start-Process -FilePath $npm -ArgumentList "run", "dev", "--", "--port", "$Port" `
        -WorkingDirectory $web -WindowStyle Hidden
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Port $Port) { break }
    }
    if (-not (Test-Port $Port)) {
        Write-Host "Vite 没起来，去 $web 手动跑 npm run dev 看报错" -ForegroundColor Red
        exit 1
    }
}

$base = "http://127.0.0.1:$Port"
Write-Host ""
Write-Host "实时看板  $base/live"
Write-Host "分析诊断  $base/insight"
Write-Host "会话回放  $base/replay"
Write-Host "接口文档  http://127.0.0.1:$ApiPort/docs"
Write-Host ""

if ($Open) {
    Start-Process "$base/live"
}
