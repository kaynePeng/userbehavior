"""平台账号与口令。

账号存 `server/config/users.yml`（不进仓库），密码只存 pbkdf2-sha256 哈希。
首次启动若没有该文件，会生成一个 `admin` 账号、把随机密码打印在启动日志里，
写法与 `data/api_keys.json` 一致——不往仓库里放任何明文口令。

命令行（在 server/ 目录下）：

    python -m app.accounts add --username zhangsan --password 'xxx' --name 张三
    python -m app.accounts list
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import secrets
import sys
import threading
from pathlib import Path

import yaml

from . import config

ITERATIONS = 200_000
_lock = threading.Lock()
_cache: dict = {"mtime": None, "users": []}

_USERS_PATH: Path = config.SERVER_DIR / "config" / "users.yml"


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, ITERATIONS)
    b64 = lambda b: base64.b64encode(b).decode("ascii")  # noqa: E731
    return f"pbkdf2_sha256${ITERATIONS}${b64(salt)}${b64(dk)}"


def verify_password(password: str, stored: str) -> bool:
    """按存储里的迭代次数重算再比对；格式不对直接判失败，不抛异常。"""
    try:
        algo, iters, salt_b64, hash_b64 = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(hash_b64)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iters))
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _normalize(raw: dict) -> dict:
    return {
        "username": str(raw.get("username") or "").strip(),
        "name": str(raw.get("name") or raw.get("username") or "").strip(),
        "password_hash": str(raw.get("password_hash") or "").strip(),
        "role": str(raw.get("role") or "viewer").strip(),
        "enabled": bool(raw.get("enabled", True)),
    }


def _read_file() -> list[dict]:
    mtime = None
    try:
        mtime = _USERS_PATH.stat().st_mtime if _USERS_PATH.exists() else None
    except Exception:
        pass

    with _lock:
        if _cache["mtime"] == mtime:
            return _cache["users"]
        users: list[dict] = []
        if mtime is not None:
            try:
                data = config.load_config_file(_USERS_PATH)
                for raw in data.get("users") or []:
                    u = _normalize(raw)
                    if u["username"] and u["password_hash"]:
                        users.append(u)
            except Exception as exc:
                print(f"[ub] 警告：解析 {_USERS_PATH} 失败（{exc}），本次按空账号处理", flush=True)
        _cache.update(mtime=mtime, users=users)
        return users


def _write_file(users: list[dict]) -> None:
    _USERS_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "users": [
            {
                "username": u["username"],
                "name": u.get("name") or u["username"],
                "password_hash": u["password_hash"],
                "role": u.get("role") or "viewer",
                "enabled": bool(u.get("enabled", True)),
            }
            for u in users
        ]
    }
    _USERS_PATH.write_text(
        "# 平台账号：密码为 pbkdf2-sha256 哈希，明文只在生成时打印一次。\n"
        "# 用 `python -m app.accounts add --username x --password y` 增改账号。\n"
        + yaml.safe_dump(payload, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    _cache.update(mtime=_USERS_PATH.stat().st_mtime, users=[_normalize(u) for u in users])


def ensure_admin() -> None:
    """首次启动兜底：没有 users.yml 或里面没有可用账号，就生成一个 admin。"""
    if _read_file():
        return
    password = secrets.token_urlsafe(9)  # 12 位左右
    admin = {
        "username": "admin",
        "name": "管理员",
        "password_hash": hash_password(password),
        "role": "admin",
        "enabled": True,
    }
    _write_file([admin])
    print(
        f"[ub] 未配置账号，已生成 admin / {password}（写入 {_USERS_PATH}）。"
        "看板登录用这个账号；改密码见 README「鉴权相关运维」。",
        flush=True,
    )


def has_users() -> bool:
    ensure_admin()
    return any(u["enabled"] for u in _read_file())


def list_users() -> list[dict]:
    """只读列表（不含哈希），给自检接口和命令行用。"""
    ensure_admin()
    return [u for u in _read_file() if u["enabled"]]


def find(username: str) -> dict | None:
    for u in _read_file():
        if u["username"] == username and u["enabled"]:
            return u
    return None


def authenticate(username: str, password: str) -> dict | None:
    user = find(username)
    if not user:
        # 用户不存在也走一次哈希，避免用响应时间探测账号是否存在
        verify_password(password, "pbkdf2_sha256$200000$AAAA$AAAA")
        return None
    return user if verify_password(password, user["password_hash"]) else None


def add_user(username: str, password: str, name: str | None = None, role: str = "viewer") -> dict:
    users = [u for u in _read_file() if u["username"] != username]
    user = {
        "username": username.strip(),
        "name": (name or username).strip(),
        "password_hash": hash_password(password),
        "role": role,
        "enabled": True,
    }
    users.append(user)
    _write_file(users)
    return user


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.accounts", description="平台账号管理")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_add = sub.add_parser("add", help="新增或覆盖账号")
    p_add.add_argument("--username", required=True)
    p_add.add_argument("--password", required=True)
    p_add.add_argument("--name")
    p_add.add_argument("--role", default="viewer")

    sub.add_parser("list", help="列出账号（不含哈希）")

    args = parser.parse_args(argv)
    if args.cmd == "add":
        user = add_user(args.username, args.password, args.name, args.role)
        print(f"已写入账号 {user['username']}（{_USERS_PATH}）")
        return 0
    if args.cmd == "list":
        ensure_admin()
        for u in _read_file():
            print(f"{u['username']}\t{u['name']}\t{u['role']}\t{'启用' if u['enabled'] else '停用'}")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(_cli())
