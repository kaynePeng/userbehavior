"""卡点规则扫描。

规则只用事件流本身，不依赖客户端上报"卡了"这类主观标记：
- 反复点击：同一元素 60 秒内被点 ≥3 次，说明用户不确定操作是否生效
- 死点击：点击之后本会话再没有任何事件，说明点了没反应
- 校验重试：报错之后又回到同一页面，说明用户在反复试
- 报错：会话内含 error.* 事件
- 停留过长：同一页面两次事件间隔 > 180 秒，说明页面卡住或在等待

命中结果写 struggle_tag，按天覆盖，不追加。
"""
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query

from .. import store

router = APIRouter(tags=["struggle"])

_SESSION_LIMIT = 8000


def _days(days: int) -> int:
    if not 1 <= days <= 365:
        raise HTTPException(status_code=400, detail="days 取值范围 1–365")
    return days


def _rule_tags(events: list[dict]) -> list[tuple[str, str, int]]:
    """返回 [(tag_type, target, hit_count)]。"""
    tags: dict[tuple[str, str], int] = defaultdict(int)

    clicks: dict[str, list] = defaultdict(list)
    for e in events:
        if e["element_id"]:
            clicks[e["element_id"]].append(e["t"])

    # R1 反复点击：同一元素 60 秒窗口内 ≥3 次
    for el, ts in clicks.items():
        ts.sort()
        best = 1
        j = 0
        for i in range(len(ts)):
            while ts[i] - ts[j] > timedelta(seconds=60):
                j += 1
            best = max(best, i - j + 1)
        if best >= 3:
            tags[("反复点击", el)] = best

    # R2 死点击：最后一个事件是点击
    last = events[-1]
    if last["element_id"]:
        tags[("死点击", last["element_id"])] = max(tags.get(("死点击", last["element_id"]), 0), 1)

    # R3 校验重试：报错后又回到同一页面
    errored_pages = set()
    for e in events:
        if e["name"].startswith("error."):
            if e["page"]:
                errored_pages.add(e["page"])
        elif e["page"] in errored_pages:
            tags[("校验重试", e["page"])] = tags.get(("校验重试", e["page"]), 0) + 1

    # R4 报错
    for e in events:
        if e["name"].startswith("error."):
            tags[("报错", e["name"])] = tags.get(("报错", e["name"]), 0) + 1

    # R5 停留过长：同一页面相邻事件间隔 > 180 秒
    by_page: dict[str, list] = defaultdict(list)
    for e in events:
        if e["page"]:
            by_page[e["page"]].append(e["t"])
    for page, ts in by_page.items():
        ts.sort()
        for a, b in zip(ts, ts[1:]):
            if b - a > timedelta(seconds=180):
                tags[("停留过长", page)] = tags.get(("停留过长", page), 0) + 1

    return [(k[0], k[1], v) for k, v in tags.items()]


def scan(days: int = 7) -> dict:
    cur = store.cursor()
    win = f"event_time >= current_timestamp - INTERVAL {days} DAY"
    rows = cur.execute(
        f"""SELECT session_id, user_id, anon_id, event_time, event_name, page_id, element_id
            FROM uv_event WHERE {win} AND event_name NOT LIKE 'perf.%'
            ORDER BY session_id, event_time, event_id"""
    ).fetchall()

    grouped: dict[str, list[dict]] = defaultdict(list)
    uid_of: dict[str, str] = {}
    for r in rows:
        grouped[r[0]].append(
            {"t": r[3], "name": r[4], "page": r[5], "element_id": r[6]}
        )
        uid_of.setdefault(r[0], r[1] or r[2] or "")

    tags = []
    hit_sessions = 0
    for sid, evs in grouped.items():
        found = _rule_tags(evs)
        if found:
            hit_sessions += 1
        dt = evs[0]["t"].date()
        for tag_type, target, cnt in found:
            tags.append((dt, sid, tag_type, target, cnt, 1))

    with store.write_lock():
        conn = store.connect()
        conn.execute(f"DELETE FROM struggle_tag WHERE dt >= current_date - INTERVAL {days} DAY")
        if tags:
            store.insert_rows(
                "INSERT INTO struggle_tag (dt, session_id, tag_type, target, hit_count, impact_users) VALUES (?,?,?,?,?,?)",
                tags,
                chunk=1000,
            )

    return {
        "window_days": days,
        "scanned_sessions": len(grouped),
        "hit_sessions": hit_sessions,
        "tags": len(tags),
    }


@router.post("/v1/struggle/scan")
def run_scan(days: int = Query(7)):
    return scan(_days(days))


@router.get("/v1/struggle/tags")
def tags(days: int = Query(7), tag_type: str | None = Query(None), limit: int = Query(30), offset: int = Query(0)):
    """卡点明细清单：逐条 session×规则×目标，供「查看全部」翻页。"""
    d = _days(days)
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    cur = store.cursor()
    cond = ""
    params: list = []
    if tag_type:
        cond = " AND tag_type = ?"
        params.append(tag_type)
    total = cur.execute(
        f"SELECT count(*) FROM struggle_tag WHERE dt >= current_date - INTERVAL {d} DAY{cond}",
        params,
    ).fetchone()[0] or 0
    rows = cur.execute(
        f"""SELECT dt, session_id, tag_type, target, hit_count
            FROM struggle_tag WHERE dt >= current_date - INTERVAL {d} DAY{cond}
            ORDER BY hit_count DESC, dt DESC LIMIT {limit} OFFSET {offset}""",
        params,
    ).fetchall()
    return {
        "window_days": d,
        "total": total,
        "offset": offset,
        "limit": limit,
        "items": [
            {
                "dt": str(r[0]),
                "session_id": r[1],
                "tag_type": r[2],
                "target": r[3],
                "hits": r[4],
            }
            for r in rows
        ],
    }


@router.get("/v1/struggle/summary")
def summary(days: int = Query(7), limit: int = Query(12)):
    d = _days(days)
    limit = max(1, min(limit, 50))
    cur = store.cursor()
    total = cur.execute(
        f"""SELECT count(DISTINCT session_id) FROM uv_event
            WHERE event_time >= current_timestamp - INTERVAL {d} DAY"""
    ).fetchone()[0] or 0
    rows = cur.execute(
        f"""SELECT tag_type, count(*) AS hits, count(DISTINCT session_id) AS sessions,
                   sum(hit_count) AS total_hits
            FROM struggle_tag WHERE dt >= current_date - INTERVAL {d} DAY
            GROUP BY 1 ORDER BY 4 DESC"""
    ).fetchall()
    targets = cur.execute(
        f"""SELECT tag_type, target, count(*) AS sessions, sum(hit_count) AS hits
            FROM struggle_tag WHERE dt >= current_date - INTERVAL {d} DAY
            GROUP BY 1, 2 ORDER BY 4 DESC LIMIT {limit}"""
    ).fetchall()
    if not rows:
        scan(d)
        return summary(d, limit)
    return {
        "window_days": d,
        "total_sessions": total,
        "tags": [
            {
                "tag_type": r[0],
                "sessions": r[2],
                "share": round(r[2] / total * 100, 1) if total else 0,
                "hits": r[3],
            }
            for r in rows
        ],
        "targets": [
            {"tag_type": r[0], "target": r[1], "sessions": r[2], "hits": r[3]}
            for r in targets
        ],
    }
