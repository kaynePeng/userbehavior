# 本地开发启动：不碰 Docker，直接用 Windows 上的 Python 跑服务
# 用法：  .\run-local.ps1            （默认 8100 端口）
#         .\run-local.ps1 -Port 8123
param(
    [int]$Port = 8100
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$venv = Join-Path $root "server\.venv"

if (-not (Test-Path (Join-Path $venv "Scripts\python.exe"))) {
    Write-Host "创建虚拟环境 .venv ..."
    python -m venv $venv
}

Write-Host "安装依赖 ..."
& (Join-Path $venv "Scripts\python.exe") -m pip install -q -r (Join-Path $root "server\requirements.txt")

$env:UB_DB_PATH = Join-Path $root "server\data\dev.duckdb"
$env:UB_REPLAY_DIR = Join-Path $root "server\data\replay"
$env:UB_ADMIN_ENABLED = "1"

Write-Host "服务地址 http://127.0.0.1:$Port   数据文件 server\data\dev.duckdb"
Set-Location (Join-Path $root "server")
& (Join-Path $venv "Scripts\python.exe") -m uvicorn app.main:app --host 127.0.0.1 --port $Port --reload
