"""平台账号与口令。

账号存在 DuckDB 的 `ub_user` 表里（与业务数据同库）：数量少、改得少、但要按请求校验，
放表里可以省掉一个配置文件，也让看板页面直接维护账号。

- 口令只存 pbkdf2-sha256 哈希，明文只在生成时打印一次；
- 首次启动若表里没有任何账号，自动生成 admin + 随机密码并打印到日志；
  重复启动不会重复插入（`ON CONFLICT DO NOTHING`），等价于 MySQL 种子里的 `INSERT IGNORE`；
- 老版本的 `config/users.yml` 在首次启动时一次性导入，随后改名为 `.migrated`，不再读取。

命令行（在 server/ 目录下；DuckDB 单写入者，服务在跑时连不上，先停服务）：

    python -m app.accounts add --username zhangsan --password 'xxx' --name 张三
    python -m app.accounts list
    python -m app.accounts remove --username zhangsan
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import secrets
import sys
from datetime import datetime, timezone

from . import config, store

ITERATIONS = 200_000
ROLES = ("admin", "viewer")
_FIELDS = "username, name, role, enabled, password_hash, created_at, updated_at, last_login_at"
_legacy_checked = False


# ---------------------------------------------------------------- 哈希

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


# ---------------------------------------------------------------- 存储

def _now() -> str:
    # 库里存的是无时区时间，和事件表的 ingest_time 保持同一种写法
    return datetime.now(timezone.utc).astimezone().replace(tzinfo=None).isoformat(sep=" ")


def _to_user(row) -> dict:
    return {
        "username": row[0],
        "name": row[1] or row[0],
        "role": row[2] or "viewer",
        "enabled": bool(row[3]),
        "password_hash": row[4] or "",
        "last_login_at": str(row[5]) if row[5] else None,
    }


def _all() -> list[dict]:
    rows = store.cursor().execute(
        f"SELECT {_FIELDS} FROM ub_user ORDER BY created_at NULLS LAST, username"
    ).fetchall()
    return [_to_user(r) for r in rows]


def _write(sql: str) -> None:
    with store.write_lock():
        store.connect().execute(sql)


def _safe(username: str, password: str, name: str | None, role: str) -> dict:
    username = (username or "").strip()
    if not username:
        raise ValueError("账号不能为空")
    if len(username) > 64 or any(c.isspace() for c in username):
        raise ValueError("账号不能含空白字符，且不超过 64 个字符")
    if not password:
        raise ValueError("口令不能为空")
    if role not in ROLES:
        raise ValueError(f"角色只能是 {' / '.join(ROLES)}")
    return {
        "username": username,
        "name": (name or username).strip(),
        "role": role,
        "hash": hash_password(password),
    }


def migrate_legacy_users() -> None:
    """把老版本 `config/users.yml` 一次性地搬进表里，然后改名留档。

    只做一次（进程内标记），失败不影响启动：账号表为空时还会继续走 ensure_admin 兜底。
    """
    global _legacy_checked
    if _legacy_checked:
        return
    _legacy_checked = True

    path = config.resolve_config_path(config.SERVER_DIR / "config" / "users.yml")
    if not path.exists():
        return
    try:
        data = config.load_config_file(path)
        users = data.get("users") or []
        imported = 0
        for raw in users:
            username = str(raw.get("username") or "").strip()
            pw_hash = str(raw.get("password_hash") or "").strip()
            if not username or not pw_hash:
                continue
            sql = (
                f"INSERT INTO ub_user ({_FIELDS}) VALUES ("
                f"{store.lit(username)}, {store.lit(raw.get('name') or username)}, "
                f"{store.lit(raw.get('role') or 'viewer')}, "
                f"{store.lit(bool(raw.get('enabled', True)))}, {store.lit(pw_hash)}, "
                f"{store.lit(_now())}, {store.lit(_now())}, NULL"
                ") ON CONFLICT (username) DO NOTHING"
            )
            _write(sql)
            imported += 1
        target = path.with_suffix(path.suffix + ".migrated")
        if not target.exists():
            path.rename(target)
        print(
            f"[ub] 已把 {path.name} 里的 {imported} 个账号导入 ub_user 表，文件改名为 {target.name}",
            flush=True,
        )
    except Exception as exc:
        print(f"[ub] 迁移 {path} 失败（{exc}），本次按表里的账号为准", flush=True)


def ensure_admin() -> None:
    """启动兜底：表和迁移都拿不出可用账号时，生成一个 admin 并打印密码。

    重复启动是幂等的：已有账号就什么都不做，不会覆盖、不会重复插入。
    """
    migrate_legacy_users()
    users = _all()
    if any(u["enabled"] for u in users):
        return
    if users:
        names = "、".join(u["username"] for u in users)
        print(
            f"[ub] 警告：ub_user 表里有账号（{names}）但全部停用，未自动生成 admin。"
            "用 `python -m app.accounts add` 或直接改库恢复一个管理员。",
            flush=True,
        )
        return

    password = secrets.token_urlsafe(9)  # 12 位左右
    sql = (
        f"INSERT INTO ub_user ({_FIELDS}) VALUES ("
        f"{store.lit('admin')}, {store.lit('管理员')}, {store.lit('admin')}, true, "
        f"{store.lit(hash_password(password))}, {store.lit(_now())}, {store.lit(_now())}, NULL"
        ") ON CONFLICT (username) DO NOTHING"
    )
    _write(sql)
    print(
        f"[ub] 首次启动，已生成 admin / {password}（写入 ub_user 表）。"
        "看板登录用这个账号；改密码见 README「鉴权相关运维」。",
        flush=True,
    )


def has_users() -> bool:
    ensure_admin()
    return any(u["enabled"] for u in _all())


def list_users() -> list[dict]:
    """只读列表（含哈希，供内部使用）；对外接口请用 list_all(include_hash=False)。"""
    ensure_admin()
    return [u for u in _all() if u["enabled"]]


def list_all() -> list[dict]:
    ensure_admin()
    return _all()


def find(username: str) -> dict | None:
    """按登录语义查：只认**启用中**的账号，停用的当成不存在。"""
    for u in _all():
        if u["username"] == username and u["enabled"]:
            return u
    return None


def get(username: str) -> dict | None:
    """按管理语义查：停用的也要能查到，否则停用之后既改不回来也删不掉。"""
    for u in _all():
        if u["username"] == username:
            return u
    return None


def count_admins() -> int:
    return sum(1 for u in _all() if u["enabled"] and u["role"] == "admin")


def authenticate(username: str, password: str) -> dict | None:
    user = find(username)
    if not user:
        # 用户不存在也走一次哈希，避免用响应时间探测账号是否存在
        verify_password(password, "pbkdf2_sha256$200000$AAAA$AAAA")
        return None
    if not verify_password(password, user["password_hash"]):
        return None
    try:
        _write(
            f"UPDATE ub_user SET last_login_at = {store.lit(_now())} "
            f"WHERE username = {store.lit(username)}"
        )
    except Exception:
        pass  # 记录登录时间失败不影响登录本身
    return user


def add_user(
    username: str,
    password: str,
    name: str | None = None,
    role: str = "viewer",
    enabled: bool = True,
) -> dict:
    """新增账号；同名账号走覆盖（改口令/角色），不会插出第二条。"""
    u = _safe(username, password, name, role)
    sql = (
        f"INSERT INTO ub_user ({_FIELDS}) VALUES ("
        f"{store.lit(u['username'])}, {store.lit(u['name'])}, {store.lit(u['role'])}, "
        f"{store.lit(enabled)}, {store.lit(u['hash'])}, {store.lit(_now())}, "
        f"{store.lit(_now())}, NULL"
        ") ON CONFLICT (username) DO UPDATE SET "
        f"name = excluded.name, role = excluded.role, enabled = excluded.enabled, "
        f"password_hash = excluded.password_hash, updated_at = excluded.updated_at"
    )
    _write(sql)
    return find(u["username"]) or {**u, "enabled": enabled}


def update_user(
    username: str,
    name: str | None = None,
    role: str | None = None,
    enabled: bool | None = None,
    password: str | None = None,
) -> dict:
    user = get(username)
    if not user:
        raise KeyError(f"账号不存在：{username}")
    sets = [f"updated_at = {store.lit(_now())}"]
    if name is not None:
        sets.append(f"name = {store.lit(name.strip() or username)}")
    if role is not None:
        if role not in ROLES:
            raise ValueError(f"角色只能是 {' / '.join(ROLES)}")
        sets.append(f"role = {store.lit(role)}")
    if enabled is not None:
        sets.append(f"enabled = {store.lit(bool(enabled))}")
    if password is not None:
        if not password:
            raise ValueError("口令不能为空")
        sets.append(f"password_hash = {store.lit(hash_password(password))}")
    _write(f"UPDATE ub_user SET {', '.join(sets)} WHERE username = {store.lit(username)}")
    return get(username) or user


def remove_user(username: str) -> None:
    if not get(username):
        raise KeyError(f"账号不存在：{username}")
    _write(f"DELETE FROM ub_user WHERE username = {store.lit(username)}")


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app.accounts", description="平台账号管理（写入 DuckDB）")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_add = sub.add_parser("add", help="新增或覆盖账号")
    p_add.add_argument("--username", required=True)
    p_add.add_argument("--password", required=True)
    p_add.add_argument("--name")
    p_add.add_argument("--role", default="viewer", choices=ROLES)

    sub.add_parser("list", help="列出账号（不含哈希）")

    p_rm = sub.add_parser("remove", help="删除账号")
    p_rm.add_argument("--username", required=True)

    args = parser.parse_args(argv)
    try:
        if args.cmd == "add":
            user = add_user(args.username, args.password, args.name, args.role)
            print(f"已写入账号 {user['username']}（ub_user 表，{config.DB_PATH}）")
            return 0
        if args.cmd == "list":
            ensure_admin()
            for u in _all():
                last = u["last_login_at"] or "-"
                print(f"{u['username']}\t{u['name']}\t{u['role']}\t{'启用' if u['enabled'] else '停用'}\t上次登录 {last}")
            return 0
        if args.cmd == "remove":
            remove_user(args.username)
            print(f"已删除账号 {args.username}")
            return 0
    except Exception as exc:
        msg = str(exc)
        if "lock" in msg.lower() or "IO Error" in msg:
            print("写库失败：服务可能在运行，DuckDB 只允许一个写入者，先停服务再改账号。")
        else:
            print(f"失败：{msg}")
        return 1
    return 1


if __name__ == "__main__":
    sys.exit(_cli())
