"""本地启动入口：直接跑这个文件即可。

    python run.py                      # 默认 127.0.0.1:8100，带热重载
    $env:UB_PORT=8123; python run.py   # 换端口
    $env:UB_RELOAD=0; python run.py    # 关掉热重载

也能在 IDE 里直接 Run/Debug 本文件（脚本所在目录会被塞进 sys.path，
工作目录也切到这里，所以从哪儿启动都不会多长出一个 data 目录）。
"""

import os
import socket
import sys
from pathlib import Path

import uvicorn

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.chdir(HERE)  # 热重载的子进程会继承工作目录，这里归位才能 import app

HOST = os.environ.get("UB_HOST", "127.0.0.1")
PORT = int(os.environ.get("UB_PORT", "8100"))
RELOAD = os.environ.get("UB_RELOAD", "1") == "1"


def _port_owner(port):
    """把占用该端口的 PID 找出来，方便直接 kill。找不到就返回 None。"""
    if os.name != "nt":
        return None
    try:
        import subprocess

        out = subprocess.run(
            ["netstat", "-ano"], capture_output=True, text=True, timeout=5
        ).stdout
    except Exception:
        return None
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 5 and parts[0] == "TCP" and parts[1].endswith(f":{port}") and parts[3] == "LISTENING":
            return parts[4]
    return None


def _port_is_free():
    s = socket.socket()
    try:
        s.bind((HOST, PORT))
        return True
    except OSError:
        return False
    finally:
        s.close()


if __name__ == "__main__":
    if not _port_is_free():
        owner = _port_owner(PORT)
        who = f"（PID {owner}）" if owner else ""
        print(
            f"\n[启动失败] {HOST}:{PORT} 已经被别的进程占着{who}，不是代码的问题。\n"
            f"  1) 想沿用这个端口：先停掉占用者，PowerShell 里执行 Stop-Process -Id {owner or '<PID>'} -Force\n"
            f"  2) 或者换个端口：$env:UB_PORT=8110; python run.py\n",
            flush=True,
        )
        sys.exit(1)

    uvicorn.run("app.main:app", host=HOST, port=PORT, reload=RELOAD)
