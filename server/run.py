"""本地启动入口：直接跑这个文件即可。

    python run.py            # 默认 127.0.0.1:8100，带热重载
    python run.py            # 换端口：$env:UB_PORT=8123
    $env:UB_RELOAD=0; python run.py    # 关掉热重载

也能在 IDE 里直接 Run/Debug 本文件（脚本所在目录会被塞进 sys.path，
工作目录也切到这里，所以从哪儿启动都不会多长出一个 data 目录）。
"""

import os
import sys
from pathlib import Path

import uvicorn

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.chdir(HERE)  # 热重载的子进程会继承工作目录，这里归位才能 import app

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host=os.environ.get("UB_HOST", "127.0.0.1"),
        port=int(os.environ.get("UB_PORT", "8100")),
        reload=os.environ.get("UB_RELOAD", "1") == "1",
    )
