"""DuckDB 连接管理。

DuckDB 是嵌入式库：同一时刻只允许一个进程写入，进程内用 cursor 支持并发读。
因此服务固定单 worker，写入串行化，读走独立 cursor。
"""
import threading
from datetime import datetime
from pathlib import Path

import duckdb

from . import config

_lock = threading.RLock()
_conn: duckdb.DuckDBPyConnection | None = None


def _init_schema(conn: duckdb.DuckDBPyConnection) -> None:
    raw = (Path(__file__).parent / "schema.sql").read_text(encoding="utf-8")
    # 先去掉整行注释再按分号切分，否则以注释开头的第一条建表语句会被整段跳过
    body = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("--"))
    for stmt in body.split(";"):
        stmt = stmt.strip()
        if stmt:
            conn.execute(stmt)


def _ensure_columns(conn: duckdb.DuckDBPyConnection) -> None:
    """老库升级补列。`CREATE TABLE IF NOT EXISTS` 只保证表存在，不会给已建好的表加字段，
    所以 `app_id` 这类后加的列要在这里显式 ALTER 一次（新库在 schema.sql 里已经带上了，
    这里的判断会直接跳过）。"""
    def columns_of(table: str) -> set[str]:
        rows = conn.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = ?", [table]
        ).fetchall()
        return {r[0] for r in rows}

    for table in ("uv_event", "replay_index"):
        try:
            if "app_id" not in columns_of(table):
                conn.execute(f"ALTER TABLE {table} ADD COLUMN app_id VARCHAR")
        except Exception as exc:
            # 迁移失败只告警、不拦启动：读接口还能用，写会报错，原因在日志里
            print(f"[ub] 迁移 {table}.app_id 失败：{exc}", flush=True)


def connect() -> duckdb.DuckDBPyConnection:
    global _conn
    if _conn is None:
        config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        _conn = duckdb.connect(str(config.DB_PATH))
        _init_schema(_conn)
        _ensure_columns(_conn)
    return _conn


def cursor() -> duckdb.DuckDBPyConnection:
    """每次请求取一个新 cursor，避免共享同一连接对象的线程安全问题。"""
    return connect().cursor()


def write_lock() -> threading.Lock:
    return _lock


def _lit(v) -> str:
    """把 Python 值渲染成 SQL 字面量。

    为什么不用参数绑定：duckdb 1.5.6 的 Python 客户端逐参数绑定极慢（实测约 2.4ms/参数，
    500 行 × 15 列 = 17.8s），同样的数据改成内联字面量只要 0.048s，差 400 倍。
    字符串一律把单引号双写转义，NUL 字符直接剔除（DuckDB 不接受 \\x00）。
    """
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, datetime):
        if v.tzinfo is not None:
            v = v.replace(tzinfo=None)
        return "'" + v.isoformat(sep=" ") + "'"
    s = str(v).replace("\x00", "").replace("'", "''")
    return "'" + s + "'"


def lit(v) -> str:
    """`_lit` 的公开别名：账号这类低频写操作在别的模块里也要拼字面量。"""
    return _lit(v)


def insert_rows(sql: str, rows: list, chunk: int = 500) -> int:
    """批量写入。

    两条踩过的坑：
    1. executemany 是把每条记录当一条语句执行，逐行解析，慢到不可用。
    2. 多值 INSERT + 参数绑定同样慢，瓶颈在客户端逐参数绑定，不在 SQL 形态。

    所以这里把每 chunk 行拼成一条多值 INSERT（值写成字面量），整批包在一个事务里。
    """
    if not rows:
        return 0
    head, _, values = sql.partition("VALUES")
    ncol = values.count("?")
    conn = connect()
    with _lock:
        conn.execute("BEGIN TRANSACTION")
        try:
            for i in range(0, len(rows), chunk):
                part = rows[i : i + chunk]
                tuples = ",".join("(" + ",".join(_lit(v) for v in r) + ")" for r in part)
                conn.execute(head + "VALUES " + tuples)
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
    return len(rows)


def event_count() -> int:
    try:
        return cursor().execute("SELECT count(*) FROM uv_event").fetchone()[0]
    except Exception:
        return 0
