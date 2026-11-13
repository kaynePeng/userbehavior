"""容器内临时查询入口：只读打开库，避免与 api 争写锁。

用法：
    docker compose run --rm sql "SELECT event_name, count(*) FROM uv_event GROUP BY 1 ORDER BY 2 DESC"
    docker compose run --rm sql "SELECT * FROM uv_session LIMIT 5"
"""
import sys

import duckdb

from . import config


def main():
    sql = " ".join(sys.argv[1:]).strip()
    if not sql:
        print("用法: python -m app.query_cli \"SQL 语句\"")
        raise SystemExit(2)
    if not config.DB_PATH.exists():
        print(f"库文件不存在: {config.DB_PATH}，先启动 api 并灌数据")
        raise SystemExit(1)

    conn = duckdb.connect(str(config.DB_PATH), read_only=True)
    try:
        cur = conn.execute(sql)
        rows = cur.fetchall()
        cols = [d[0] for d in cur.description]
        print(" | ".join(cols))
        print("-" * 60)
        for r in rows:
            print(" | ".join("" if v is None else str(v) for v in r))
        print(f"({len(rows)} rows)")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
