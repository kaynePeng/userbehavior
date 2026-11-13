"""路径、分群画像、用户细查、性能与错误。

口径说明：
- 路径边按会话内 (上一事件 → 当前事件)，同一会话按 event_time、event_id 排序。
- 分群按窗口内人均事件量分 高频/中频/低频，仅用于运营分群，不作为业务定义。
- 性能从事件 props 的 value 字段取数（SDK 上报 perf.* 时统一写 value）。
"""
from fastapi import APIRouter, HTTPException, Query

from .. import store

router = APIRouter(tags=["insight"])

_UID = "coalesce(user_id, anon_id)"
# 性能事件是同一次访问里的系统信号（每个会话都有一条），不能混进行为路径和漏斗，
# 否则每条路径的第二三步都会变成 perf.page.load。
_NOT_SYS = "event_name NOT LIKE 'perf.%'"


def _days(days: int) -> int:
    if not 1 <= days <= 365:
        raise HTTPException(status_code=400, detail="days 取值范围 1–365")
    return days


@router.get("/v1/paths")
def paths(days: int = Query(7), limit: int = Query(12)):
    d = _days(days)
    limit = max(1, min(limit, 50))
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"

    edges = cur.execute(
        f"""WITH seq AS (
                SELECT session_id, event_name,
                       lag(event_name) OVER (PARTITION BY session_id ORDER BY event_time, event_id) AS prev
                FROM uv_event WHERE {win} AND {_NOT_SYS}
            )
            SELECT prev AS src, event_name AS dst, count(*) AS cnt, count(DISTINCT session_id) AS sessions
            FROM seq WHERE prev IS NOT NULL
            GROUP BY 1, 2 ORDER BY 3 DESC LIMIT {limit}"""
    ).fetchall()

    top = cur.execute(
        f"""WITH r AS (
                SELECT session_id, event_name, event_id,
                       row_number() OVER (PARTITION BY session_id ORDER BY event_time, event_id) AS rn
                FROM uv_event WHERE {win} AND {_NOT_SYS}
            )
            SELECT path, count(*) AS sessions, count(DISTINCT session_id) AS x
            FROM (
                SELECT session_id, string_agg(event_name, ' → ' ORDER BY rn) AS path
                FROM r WHERE rn <= 3 GROUP BY 1
            )
            GROUP BY 1 ORDER BY 2 DESC LIMIT {limit}"""
    ).fetchall()

    starts = cur.execute(
        f"""WITH e AS (
                SELECT session_id, event_name,
                       row_number() OVER (PARTITION BY session_id ORDER BY event_time, event_id) AS rn
                FROM uv_event WHERE {win} AND {_NOT_SYS}
            )
            SELECT event_name, count(*) AS sessions
            FROM e WHERE rn = 1 GROUP BY 1 ORDER BY 2 DESC LIMIT 6"""
    ).fetchall()
    total_sessions = cur.execute(
        f"SELECT count(DISTINCT session_id) FROM uv_event WHERE {win}"
    ).fetchone()[0] or 0

    return {
        "window_days": d,
        "total_sessions": total_sessions,
        "edges": [
            {"src": r[0], "dst": r[1], "count": r[2], "sessions": r[3]} for r in edges
        ],
        "top_paths": [{"path": r[0], "sessions": r[1]} for r in top],
        "entry_points": [
            {
                "event_name": r[0],
                "sessions": r[1],
                "share": round(r[1] / total_sessions * 100, 1) if total_sessions else 0,
            }
            for r in starts
        ],
    }


@router.get("/v1/segments")
def segments(days: int = Query(7)):
    d = _days(days)
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"

    base = f"""WITH u AS (
        SELECT {_UID} AS uid, count(*) AS ev, count(DISTINCT session_id) AS se,
               min(event_time) AS first_seen, max(event_time) AS last_seen,
               any_value(platform) AS pf, any_value(channel) AS ch
        FROM uv_event WHERE {win} GROUP BY 1
    )"""
    tiers = cur.execute(
        base
        + """SELECT CASE WHEN ev >= 30 THEN '高频' WHEN ev >= 10 THEN '中频' ELSE '低频' END AS seg,
                    count(*) AS users, round(avg(ev), 1) AS avg_events, round(avg(se), 1) AS avg_sessions
             FROM u GROUP BY 1 ORDER BY 2 DESC"""
    ).fetchall()
    total = sum(r[1] for r in tiers) or 0

    platform = cur.execute(
        base + "SELECT pf, count(*) AS users FROM u GROUP BY 1 ORDER BY 2 DESC LIMIT 8"
    ).fetchall()
    channel = cur.execute(
        base + "SELECT ch, count(*) AS users FROM u GROUP BY 1 ORDER BY 2 DESC LIMIT 8"
    ).fetchall()

    return {
        "window_days": d,
        "total_users": total,
        "tiers": [
            {
                "name": r[0],
                "users": r[1],
                "share": round(r[1] / total * 100, 1) if total else 0,
                "avg_events": r[2],
                "avg_sessions": r[3],
            }
            for r in tiers
        ],
        "platform": [{"name": r[0] or "未知", "users": r[1]} for r in platform],
        "channel": [{"name": r[0] or "未知", "users": r[1]} for r in channel],
    }


@router.get("/v1/errors/groups")
def error_groups(days: int = Query(7), limit: int = Query(12)):
    """报错聚合：按错误信息去重。

    SDK 报 error.* 时把消息写在 props.message（兼容 msg / reason）；一条都没有时
    退化成「事件名 · code xxx」，至少能分辨 HTTP 500 与超时两类。
    """
    d = _days(days)
    limit = max(1, min(limit, 50))
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"
    total_sessions = cur.execute(
        f"SELECT count(DISTINCT session_id) FROM uv_event WHERE {win}"
    ).fetchone()[0] or 0
    rows = cur.execute(
        f"""WITH e AS (
                SELECT coalesce(
                           nullif(json_extract_string(props_json, '$.message'), ''),
                           nullif(json_extract_string(props_json, '$.msg'), ''),
                           nullif(json_extract_string(props_json, '$.reason'), ''),
                           event_name || coalesce(' · code ' || json_extract_string(props_json, '$.code'), '')
                       ) AS msg,
                       event_name, session_id, event_time, page_id
                FROM uv_event WHERE {win} AND event_name LIKE 'error.%'
            )
            SELECT msg, any_value(event_name) AS event_name, count(*) AS c,
                   count(DISTINCT session_id) AS sessions, count(DISTINCT page_id) AS pages,
                   max(event_time) AS last_seen
            FROM e WHERE msg IS NOT NULL
            GROUP BY 1 ORDER BY 3 DESC LIMIT {limit}"""
    ).fetchall()
    total_err = cur.execute(
        f"SELECT count(*) FROM uv_event WHERE {win} AND event_name LIKE 'error.%'"
    ).fetchone()[0] or 0
    return {
        "window_days": d,
        "total_errors": total_err,
        "unique_messages": len(rows),
        "total_sessions": total_sessions,
        "items": [
            {
                "message": r[0],
                "event_name": r[1],
                "count": r[2],
                "sessions": r[3],
                "share": round(r[3] / total_sessions * 100, 1) if total_sessions else 0,
                "pages": r[4],
                "last_seen": r[5].isoformat() if r[5] else None,
            }
            for r in rows
        ],
    }


@router.get("/v1/perf/slow-vs-conversion")
def perf_slow_vs_conversion(days: int = Query(7), fast_ms: int = Query(1000), slow_ms: int = Query(2500)):
    """按会话首屏耗时分组，看各组的转化率差异。"""
    d = _days(days)
    fast_ms = max(1, min(fast_ms, 10000))
    slow_ms = max(fast_ms + 1, min(slow_ms, 60000))
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"
    rows = cur.execute(
        f"""WITH ld AS (
                SELECT session_id,
                       max(CAST(json_extract_string(props_json, '$.value') AS DOUBLE)) AS v
                FROM uv_event
                WHERE {win} AND event_name = 'perf.page.load' AND props_json IS NOT NULL
                GROUP BY 1
            ),
            cv AS (
                SELECT session_id,
                       count(*) FILTER (WHERE event_name IN ('order.submit', 'pay.success')) AS converted
                FROM uv_event WHERE {win} GROUP BY 1
            )
            SELECT CASE WHEN ld.v < {fast_ms} THEN '快' WHEN ld.v < {slow_ms} THEN '中' ELSE '慢' END AS bucket,
                   count(*) AS sessions,
                   count(*) FILTER (WHERE cv.converted > 0) AS converted_sessions,
                   round(avg(ld.v), 1) AS avg_load
            FROM ld JOIN cv ON cv.session_id = ld.session_id
            WHERE ld.v IS NOT NULL
            GROUP BY 1 ORDER BY 2 DESC"""
    ).fetchall()
    order = {"快": 0, "中": 1, "慢": 2}
    items = sorted(
        [
            {
                "bucket": r[0],
                "sessions": r[1],
                "converted": r[2],
                "rate": round(r[2] / r[1] * 100, 1) if r[1] else 0,
                "avg_load": r[3],
            }
            for r in rows
        ],
        key=lambda x: order.get(x["bucket"], 9),
    )
    return {
        "window_days": d,
        "fast_ms": fast_ms,
        "slow_ms": slow_ms,
        "items": items,
    }


@router.get("/v1/perf/pages")
def perf_pages(days: int = Query(7), threshold: int = Query(2500), limit: int = Query(10)):
    """问题页面排行：按「超阈值会话占比」排序。"""
    d = _days(days)
    threshold = max(100, min(threshold, 60000))
    limit = max(1, min(limit, 50))
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"
    rows = cur.execute(
        f"""WITH ld AS (
                SELECT coalesce(page_id, '-') AS page_id,
                       session_id,
                       max(CAST(json_extract_string(props_json, '$.value') AS DOUBLE)) AS v
                FROM uv_event
                WHERE {win} AND event_name = 'perf.page.load' AND props_json IS NOT NULL
                GROUP BY 1, 2
            )
            SELECT page_id,
                   count(DISTINCT session_id) AS sessions,
                   count(DISTINCT session_id) FILTER (WHERE v > {threshold}) AS over_sessions,
                   round(avg(v), 1) AS avg_load,
                   round(quantile_cont(v, 0.95), 1) AS p95
            FROM ld WHERE v IS NOT NULL
            GROUP BY 1
            ORDER BY over_sessions * 1.0 / nullif(sessions, 0) DESC, sessions DESC
            LIMIT {limit}"""
    ).fetchall()
    return {
        "window_days": d,
        "threshold": threshold,
        "items": [
            {
                "page_id": r[0],
                "sessions": r[1],
                "over_sessions": r[2],
                "over_rate": round((r[2] or 0) / r[1] * 100, 1) if r[1] else 0,
                "avg_load": r[3],
                "p95": r[4],
            }
            for r in rows
        ],
    }


@router.get("/v1/users/{uid}")
def user_detail(uid: str, days: int = Query(30)):
    d = _days(days)
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"
    row = cur.execute(
        f"""SELECT count(*) AS events, count(DISTINCT session_id) AS sessions,
                   min(event_time), max(event_time),
                   any_value(platform), any_value(channel),
                   any_value(user_id), any_value(anon_id)
            FROM uv_event WHERE {_UID} = ? AND {win}""",
        [uid],
    ).fetchone()
    if not row or not row[0]:
        raise HTTPException(status_code=404, detail="用户在该窗口内没有事件")

    pref = cur.execute(
        f"""SELECT event_name, count(*) AS c FROM uv_event
            WHERE {_UID} = ? AND {win} GROUP BY 1 ORDER BY 2 DESC LIMIT 6""",
        [uid],
    ).fetchall()
    recent = cur.execute(
        f"""SELECT event_time, event_name, session_id, page_id, element_id, props_json
            FROM uv_event WHERE {_UID} = ? AND {win}
            ORDER BY event_time DESC LIMIT 12""",
        [uid],
    ).fetchall()
    sess = cur.execute(
        f"""SELECT session_id, min(event_time), count(*), any_value(platform)
            FROM uv_event WHERE {_UID} = ? AND {win}
            GROUP BY 1 ORDER BY 2 DESC LIMIT 6""",
        [uid],
    ).fetchall()

    pages = cur.execute(
        f"""SELECT coalesce(page_id, '-') AS page_id, count(*) AS c
            FROM uv_event WHERE {_UID} = ? AND {win}
            GROUP BY 1 ORDER BY 2 DESC LIMIT 6""",
        [uid],
    ).fetchall()

    # 最近一次会话的完整时间线：用户细查里要能一次看清「这一趟干了什么、卡在哪」
    last_sid = sess[0][0] if sess else None
    timeline = []
    struggle_marks = []
    if last_sid:
        evs = cur.execute(
            """SELECT event_time, event_name, page_id, element_id, props_json
               FROM uv_event WHERE session_id = ?
               ORDER BY event_time, event_id LIMIT 200""",
            [last_sid],
        ).fetchall()
        tags = cur.execute(
            """SELECT tag_type, target, hit_count FROM struggle_tag WHERE session_id = ?""",
            [last_sid],
        ).fetchall()
        struggle_marks = [
            {"tag_type": t[0], "target": t[1], "hits": t[2]} for t in tags
        ]
        hit_pairs = {(t[0], t[1]) for t in tags}
        for e in evs:
            marks = []
            for tag_type, target in hit_pairs:
                if target and (target == e[3] or target == e[2] or target == e[1]):
                    marks.append(tag_type)
            timeline.append(
                {
                    "event_time": e[0].isoformat(),
                    "event_name": e[1],
                    "page_id": e[2],
                    "element_id": e[3],
                    "props": e[4],
                    "marks": marks,
                }
            )

    try:
        from .segments import membership_for_uid

        member_of = membership_for_uid(uid)
    except Exception:
        member_of = []

    return {
        "uid": uid,
        "user_id": row[6],
        "anon_id": row[7],
        "events": row[0],
        "sessions": row[1],
        "first_seen": row[2].isoformat(),
        "last_seen": row[3].isoformat(),
        "platform": row[4],
        "channel": row[5],
        "pages": [{"page_id": r[0], "count": r[1]} for r in pages],
        "segments": member_of,
        "last_session": {
            "session_id": last_sid,
            "events": timeline,
            "struggle": struggle_marks,
        },
        "event_pref": [{"event_name": r[0], "count": r[1]} for r in pref],
        "recent_events": [
            {
                "event_time": r[0].isoformat(),
                "event_name": r[1],
                "session_id": r[2],
                "page_id": r[3],
                "element_id": r[4],
                "props": r[5],
            }
            for r in recent
        ],
        "recent_sessions": [
            {
                "session_id": r[0],
                "started_at": r[1].isoformat(),
                "event_count": r[2],
                "platform": r[3],
            }
            for r in sess
        ],
    }


@router.get("/v1/perf/summary")
def perf_summary(days: int = Query(7)):
    d = _days(days)
    cur = store.cursor()
    rows = cur.execute(
        f"""WITH m AS (
                SELECT event_name, CAST(json_extract_string(props_json, '$.value') AS DOUBLE) AS v,
                       CAST(CAST(event_time AS DATE) AS VARCHAR) AS dt
                FROM uv_event
                WHERE event_time >= current_timestamp - INTERVAL {d} DAY
                  AND event_name LIKE 'perf.%' AND props_json IS NOT NULL
            )
            SELECT event_name, count(*) AS samples,
                   round(avg(v), 1) AS avg_v,
                   round(quantile_cont(v, 0.5), 1) AS p50,
                   round(quantile_cont(v, 0.75), 1) AS p75,
                   round(quantile_cont(v, 0.95), 1) AS p95
            FROM m WHERE v IS NOT NULL
            GROUP BY 1 ORDER BY 2 DESC"""
    ).fetchall()
    daily = cur.execute(
        f"""SELECT CAST(CAST(event_time AS DATE) AS VARCHAR) AS dt,
                   round(avg(CAST(json_extract_string(props_json, '$.value') AS DOUBLE)), 1) AS avg_v,
                   round(quantile_cont(CAST(json_extract_string(props_json, '$.value') AS DOUBLE), 0.95), 1) AS p95
            FROM uv_event
            WHERE event_time >= current_timestamp - INTERVAL {d} DAY
              AND event_name = 'perf.page.load'
            GROUP BY 1 ORDER BY 1"""
    ).fetchall()
    return {
        "window_days": d,
        "metrics": [
            {
                "event_name": r[0],
                "samples": r[1],
                "avg": r[2],
                "p50": r[3],
                "p75": r[4],
                "p95": r[5],
            }
            for r in rows
        ],
        "daily_load": [{"dt": r[0], "avg": r[1], "p95": r[2]} for r in daily],
    }


@router.get("/v1/errors")
def errors(days: int = Query(7), limit: int = Query(10)):
    d = _days(days)
    limit = max(1, min(limit, 50))
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {d} DAY"
    total = cur.execute(f"SELECT count(*) FROM uv_event WHERE {win}").fetchone()[0] or 0
    rows = cur.execute(
        f"""SELECT event_name, coalesce(page_id, '-') AS page_id, count(*) AS c,
                   count(DISTINCT session_id) AS sessions, count(DISTINCT {_UID}) AS users,
                   max(event_time) AS last_seen
            FROM uv_event WHERE {win} AND event_name LIKE 'error.%'
            GROUP BY 1, 2 ORDER BY 3 DESC LIMIT {limit}"""
    ).fetchall()
    total_err = cur.execute(
        f"SELECT count(*) FROM uv_event WHERE {win} AND event_name LIKE 'error.%'"
    ).fetchone()[0] or 0
    return {
        "window_days": d,
        "error_rate": round(total_err / total * 100, 2) if total else 0,
        "items": [
            {
                "event_name": r[0],
                "page_id": r[1],
                "count": r[2],
                "sessions": r[3],
                "users": r[4],
                "last_seen": r[5].isoformat() if r[5] else None,
            }
            for r in rows
        ],
    }
