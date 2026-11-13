"""定时任务：按天物化聚合、跑卡点规则扫描。

没有引入 APScheduler：单机单进程只需要一个守护线程算出"下一个 02:30"然后 sleep，
少一个依赖，也少一处和生产环境不一致的调度状态。
"""
import threading
import time
import traceback
from datetime import datetime, timedelta

from .routers import struggle
from . import store

_stop = threading.Event()


def rebuild_agg(days: int = 3) -> int:
    """重算近 days 天的 agg_event_day。覆盖写，不做增量，避免口径漂移。"""
    conn = store.connect()
    with store.write_lock():
        conn.execute(f"DELETE FROM agg_event_day WHERE dt >= current_date - INTERVAL {days} DAY")
        conn.execute(
            f"""INSERT INTO agg_event_day (dt, event_name, platform, channel, users, events, sessions)
                SELECT CAST(event_time AS DATE) AS dt, event_name, platform, channel,
                       count(DISTINCT coalesce(user_id, anon_id)) AS users,
                       count(*) AS events,
                       count(DISTINCT session_id) AS sessions
                FROM uv_event
                WHERE event_time >= current_date - INTERVAL {days} DAY
                GROUP BY 1, 2, 3, 4"""
        )
    n = conn.execute("SELECT count(*) FROM agg_event_day").fetchone()[0]
    return n


def _next_run() -> datetime:
    now = datetime.now()
    nxt = now.replace(hour=2, minute=30, second=0, microsecond=0)
    return nxt if nxt > now else nxt + timedelta(days=1)


def _loop() -> None:
    while not _stop.is_set():
        wait = (_next_run() - datetime.now()).total_seconds()
        if _stop.wait(timeout=max(60, wait)):
            return
        try:
            rebuild_agg(3)
            struggle.scan(3)
        except Exception:
            traceback.print_exc()


def _backfill() -> None:
    """首次启动若聚合表是空的，补一次 30 天，免得看板一开始没数。"""
    try:
        conn = store.connect()
        n = conn.execute("SELECT count(*) FROM agg_event_day").fetchone()[0]
        if n == 0:
            rebuild_agg(30)
            struggle.scan(7)
    except Exception:
        traceback.print_exc()


def start() -> threading.Thread:
    threading.Thread(target=_loop, name="ub-jobs", daemon=True).start()
    threading.Thread(target=_backfill, name="ub-backfill", daemon=True).start()
    return threading.current_thread()


def stop() -> None:
    _stop.set()
