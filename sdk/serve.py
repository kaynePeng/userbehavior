"""把 sdk/demo.html 挂到一个静态服务上，省得 file:// 打开被 CORS 拦。

    python sdk/serve.py            # 默认 8080
    python sdk/serve.py 8090       # 换端口

8080 在服务端 CORS 白名单里（config.CORS_ORIGINS 默认包含 8080/5173/5174），
所以从这儿打开的页面能直接往 127.0.0.1:8100 上报，不用改后端配置。
"""

import http.server
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


def port_free(port: int) -> bool:
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # 改了 demo 立刻生效，免得浏览器吃缓存
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    if not port_free(PORT):
        print(f"[启动失败] 127.0.0.1:{PORT} 已被占用，换一个：python sdk/serve.py 8090", flush=True)
        sys.exit(1)
    print(f"演示页：http://127.0.0.1:{PORT}/demo.html", flush=True)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
        httpd.serve_forever()
