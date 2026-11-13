import json
import os
import secrets
import threading
from pathlib import Path

import yaml


def _env(key: str, default: str) -> str:
    return os.environ.get(key, default)


# 默认路径锚在 server/ 目录本身，而不是进程的工作目录：
# 否则从不同目录启动 uvicorn 会各自长出一个 data 目录（历史上就踩过）。
_SERVER_DIR = Path(__file__).resolve().parents[1]
SERVER_DIR = _SERVER_DIR

DB_PATH = Path(_env("UB_DB_PATH", str(_SERVER_DIR / "data" / "dev.duckdb")))
REPLAY_DIR = Path(_env("UB_REPLAY_DIR", str(_SERVER_DIR / "data" / "replay")))
BATCH_LIMIT = int(_env("UB_BATCH_LIMIT", "5000"))
ADMIN_ENABLED = _env("UB_ADMIN_ENABLED", "1") == "1"
# 读接口的第三方 token 信任清单；文件不存在或 issuers 为空 → 读接口保持开放
TOKEN_CONFIG = Path(
    _env("UB_TOKEN_CONFIG", str(_SERVER_DIR / "config" / "trusted_tokens.yml"))
)
# 鉴权总开关；不存在时按「全部开启」处理，避免删文件把鉴权误关
AUTH_CONFIG = Path(_env("UB_AUTH_CONFIG", str(_SERVER_DIR / "config" / "auth.yml")))
APP_VERSION = "0.1.0"

# 浏览器直连 API 的来源白名单。带 cookie 的跨源请求不能用 `*`，
# 所以默认列本机常用端口；需要别的来源就改 UB_CORS_ORIGINS（逗号分隔）。
# 配成 `*` 会退回「允许所有来源但 Cookies 不可用」的旧行为。
#
# `null` 是 `file://` 页面的 Origin：双击打开 sdk/demo.html 时浏览器就发这个值。
# 放它是为了本地调试不用起静态服务；但要清楚代价——任何本地 HTML 文件只要拿到
# 接入密钥就能往库里写事件。部署到共享环境前把 `null` 从默认值里去掉。
# 注：`null` 来源带不了 cookie，所以只有采集类接口能用，看板的读数接口仍需登录。
CORS_ORIGINS = [
    s.strip()
    for s in _env(
        "UB_CORS_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173,"
        "http://127.0.0.1:5174,http://localhost:5174,"
        "http://127.0.0.1:8080,http://localhost:8080,"
        "null",
    ).split(",")
    if s.strip()
]
CORS_ALLOW_ALL = "*" in CORS_ORIGINS

_legacy_notice: set[str] = set()


def load_config_file(path: Path) -> dict:
    """读配置文件：`.yml/.yaml` 走 PyYAML，其它后缀（兼容旧 `.json`）走 json。"""
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".yml", ".yaml"):
        data = yaml.safe_load(text)
        return data if isinstance(data, dict) else {}
    return json.loads(text)


def resolve_config_path(path: Path) -> Path:
    """主路径不存在时，自动找同名旧版 `.json`（迁移期兼容），并提示一次。"""
    if path.exists():
        return path
    for suffix in (".json", ".yml", ".yaml"):
        alt = path.with_suffix(suffix)
        if alt != path and alt.exists():
            if str(alt) not in _legacy_notice:
                print(f"[ub] {path.name} 不存在，改用 {alt.name}（建议迁移为 YAML）", flush=True)
                _legacy_notice.add(str(alt))
            return alt
    return path

_auth_lock = threading.Lock()
_auth_cache: dict = {"mtime": None, "state": (True, True, True), "path": None}


def auth_state() -> tuple[bool, bool, bool]:
    """返回 (总开关, 写接口鉴权, 读接口鉴权)，按文件 mtime 热加载。

    优先级：`enabled=false` 一票否决——读写都不校验；其余两项各自独立。
    文件不存在/解析失败一律按「全开」处理，宁可多校验，也不静默放开。
    """
    path = resolve_config_path(AUTH_CONFIG)
    try:
        mtime = path.stat().st_mtime if path.exists() else None
    except Exception:
        mtime = None

    with _auth_lock:
        if _auth_cache["path"] == str(path) and _auth_cache["mtime"] == mtime:
            return _auth_cache["state"]

        enabled = ingest = read = True
        if mtime is not None:
            try:
                data = load_config_file(path)
                enabled = bool(data.get("enabled", True))
                ingest = bool(data.get("ingest", True))
                read = bool(data.get("read", True))
            except Exception as exc:
                print(f"[ub] 警告：解析 {path} 失败（{exc}），按「全部开启」处理", flush=True)
                enabled = ingest = read = True

        if not enabled:
            ingest = read = False

        prev = _auth_cache.get("state")
        if prev != (enabled, ingest, read):
            print(
                "[ub] 鉴权开关："
                f"总开关={'开' if enabled else '关'}，写接口={'开' if ingest else '关'}，"
                f"读接口={'开' if read else '关'}",
                flush=True,
            )
        if not enabled:
            print("[ub] 注意：接口鉴权已关闭，仅限本地开发/演示，切勿用于对外环境", flush=True)

        _auth_cache.update(path=str(path), mtime=mtime, state=(enabled, ingest, read))
        return _auth_cache["state"]


def _parse_keys(raw: str) -> dict[str, str]:
    """把 `key:app_id,key2:app_id2` 解析成映射；只写 key 的，app_id 记为 default。"""
    out: dict[str, str] = {}
    for item in raw.split(","):
        item = item.strip()
        if not item:
            continue
        if ":" in item:
            key, _, app = item.partition(":")
            key, app = key.strip(), app.strip()
        else:
            key, app = item, "default"
        if key:
            out[key] = app or "default"
    return out


def _load_api_keys() -> dict[str, str]:
    """接入密钥：`UB_API_KEYS` 优先；没配就首次启动生成一把并落盘，避免仓库里出现硬编码口令。

    生成的那把会打印在启动日志里（只打印一次），接入方要带 `X-API-Key` 请求头。
    删除 `server/data/api_keys.json` 后重启会换新密钥，旧接入方随即失效。
    """
    raw = _env("UB_API_KEYS", "").strip()
    if raw:
        keys = _parse_keys(raw)
        if keys:
            return keys

    path = _SERVER_DIR / "data" / "api_keys.json"
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            keys = {str(k): str(v) for k, v in (data.get("keys") or {}).items()}
            if keys:
                return keys
    except Exception:
        pass

    key = "ubk_" + secrets.token_urlsafe(24)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps(
                {
                    "keys": {key: "local"},
                    "_note": "服务首次启动自动生成的接入密钥；删除本文件后重启会重新生成",
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        print(
            f"[ub] 未配置 UB_API_KEYS，已生成接入密钥 {key}（写入 {path}）。"
            "写接口需带 X-API-Key 请求头。",
            flush=True,
        )
    except Exception as exc:  # 目录不可写时仍然启用鉴权，只是密钥只在日志里
        print(f"[ub] 密钥落盘失败（{exc}），本次使用临时密钥 {key}", flush=True)
    return {key: "local"}


API_KEYS = _load_api_keys()
AUTH_ENABLED = bool(API_KEYS)
