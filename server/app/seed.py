"""造演示数据：按漏斗概率生成事件流，写入 uv_event 与 uv_session。

为了让卡点规则、性能看板、回放列表都有数可看，这里刻意掺了几类"坏行为"：
- 22% 的会话在加购后连点同一按钮（反复点击）
- 8% 的会话最后一个动作是点击（死点击）
- 12% 的会话中途停在同一页 4 分钟以上（停留过长）
- 每个会话上报一次 perf.page.load / perf.page.dom（性能）
"""
import argparse
import json
import random
from datetime import date, datetime, timedelta

from . import store

EVENTS = [
    "home.view",
    "category.view",
    "item.view",
    "search.submit",
    "cart.add",
    "cart.view",
    "checkout.start",
    "order.submit",
    "pay.success",
    "pay.fail",
    "error.http500",
    "banner.click",
]

CHANNELS = ["自然搜索", "微信", "付费投放", "直接访问"]
PLATFORMS = ["web", "h5", "mp"]


def build(days: int, users: int, seed: int = 20261112):
    rnd = random.Random(seed)
    today = date.today()
    events_rows = []
    session_rows = []
    seq = 0

    def add(sid, uid, platform, channel, app_version, is_new, name, t, element=None, props=None, page=None):
        nonlocal seq
        seq += 1
        page_id = page or name.split(".")[0]
        events_rows.append(
            (
                f"e_{seq}",
                name,
                t,
                t,
                f"u_{uid}",
                f"a_{uid % 500}",
                sid,
                platform,
                channel,
                app_version,
                page_id,
                f"/{page_id}",
                element,
                is_new,
                json.dumps(props, ensure_ascii=False) if props else None,
            )
        )

    for day_offset in range(days - 1, -1, -1):
        dt = today - timedelta(days=day_offset)
        active = max(1, int(users * 0.4))
        for uid in rnd.sample(range(1, users + 1), active):
            sessions = rnd.choices([1, 2, 3], weights=[0.7, 0.25, 0.05])[0]
            for s in range(sessions):
                sid = f"s_{dt.strftime('%Y%m%d')}_{uid}_{s}"
                started = datetime.combine(dt, datetime.min.time()) + timedelta(
                    seconds=rnd.randint(0, 86000)
                )
                channel = rnd.choices(CHANNELS, weights=[0.4, 0.3, 0.18, 0.12])[0]
                platform = rnd.choices(PLATFORMS, weights=[0.5, 0.3, 0.2])[0]
                app_version = f"2.{rnd.randint(0, 3)}"
                is_new = day_offset >= days - 2 and rnd.random() < 0.35

                steps = ["home.view"]
                if rnd.random() < 0.78:
                    steps.append("category.view" if rnd.random() < 0.5 else "search.submit")
                    steps.append("item.view")
                    if rnd.random() < 0.5:
                        steps.append("cart.add")
                        if rnd.random() < 0.6:
                            steps.append("checkout.start")
                            if rnd.random() < 0.7:
                                steps.append("order.submit")
                                if rnd.random() < 0.8:
                                    steps.append("pay.success")
                                else:
                                    steps.append("pay.fail")
                if rnd.random() < 0.06:
                    steps.insert(rnd.randint(0, len(steps)), "error.http500")
                if rnd.random() < 0.15:
                    steps.insert(0, "banner.click")

                t = started
                count = 0
                entry_page = steps[0].split(".")[0]
                prev_page = None
                prev_name = None
                for name in steps:
                    page_id = name.split(".")[0]
                    # 报错要发生在用户当时所在的页面上，否则"报错后回到同一页"这条规则永远不触发
                    if name == "error.http500" and prev_page:
                        page_id = prev_page
                    element = f"{page_id}-btn" if name.endswith("add") or name.endswith("submit") else None
                    add(sid, uid, platform, channel, app_version, is_new, name, t, element,
                        {"sku": rnd.randint(1000, 9999)} if name != "error.http500" else {"value": 0, "code": 500},
                        page=page_id)
                    count += 1
                    t += timedelta(seconds=rnd.randint(3, 90))

                    # 校验重试：报错后回到同一页面再来一次
                    if name == "error.http500" and prev_name and rnd.random() < 0.5:
                        t += timedelta(seconds=rnd.randint(5, 40))
                        add(sid, uid, platform, channel, app_version, is_new, prev_name, t, None,
                            {"retry": True}, page=prev_page)
                        count += 1
                        t += timedelta(seconds=rnd.randint(3, 30))

                    # 反复点击：同一按钮 40 秒内连点三次
                    if name == "cart.add" and rnd.random() < 0.22:
                        for k in range(2):
                            t += timedelta(seconds=rnd.randint(4, 18))
                            add(sid, uid, platform, channel, app_version, is_new, "element.click", t,
                                element, {"repeat": True})
                            count += 1

                    if name != "error.http500":
                        prev_page = page_id
                        prev_name = name

                # 死点击：会话以一次点击收尾
                if rnd.random() < 0.08:
                    add(sid, uid, platform, channel, app_version, is_new, "element.click", t + timedelta(seconds=5),
                        "checkout-btn", {"dead": True})
                    t += timedelta(seconds=5)
                    count += 1

                # 停留过长：同一页面干等 4 分钟
                if rnd.random() < 0.12:
                    t += timedelta(seconds=rnd.randint(210, 420))
                    add(sid, uid, platform, channel, app_version, is_new, "item.view", t, None,
                        {"dwell": True})
                    count += 1

                # 性能：页面加载与 DOM 就绪，value 即毫秒数
                add(sid, uid, platform, channel, app_version, is_new, "perf.page.load", started,
                    None, {"value": rnd.randint(680, 4200), "metric": "load"}, page=entry_page)
                add(sid, uid, platform, channel, app_version, is_new, "perf.page.dom", started,
                    None, {"value": rnd.randint(260, 1900), "metric": "dom"}, page=entry_page)
                count += 2
                if rnd.random() < 0.3:
                    add(sid, uid, platform, channel, app_version, is_new, "perf.long_task",
                        started + timedelta(seconds=rnd.randint(1, 40)),
                        None, {"value": rnd.randint(60, 420), "metric": "long_task"}, page=entry_page)
                    count += 1

                duration = int((t - started).total_seconds())
                session_rows.append(
                    (
                        sid,
                        f"u_{uid}",
                        f"a_{uid % 500}",
                        started,
                        t,
                        duration,
                        count,
                        count,
                        platform,
                        channel,
                        app_version,
                        entry_page,
                        steps[-1].split(".")[0],
                        count <= 2,
                        any(n.startswith("error") for n in steps),
                        f"replay/{sid}.json.gz" if rnd.random() < 0.2 else None,
                    )
                )

    return events_rows, session_rows


def seed(days: int, users: int, seed_value: int = 20261112) -> dict:
    """在服务进程内灌数据。必须走进程内连接：库文件被 api 进程独占写锁。"""
    events_rows, session_rows = build(days, users, seed_value)
    conn = store.connect()

    ev_sql = """
        INSERT OR REPLACE INTO uv_event
        (event_id, event_name, event_time, ingest_time, user_id, anon_id, session_id,
         platform, channel, app_version, page_id, page_url, element_id, is_new_user, props_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    ss_sql = """
        INSERT OR REPLACE INTO uv_session
        (session_id, user_id, anon_id, started_at, ended_at, duration_s, page_views, event_count,
         platform, channel, app_version, entry_page, exit_page, is_bounce, has_error, replay_path)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """

    store.insert_rows(ev_sql, events_rows, chunk=1000)
    store.insert_rows(ss_sql, session_rows, chunk=1000)

    return {"events": len(events_rows), "sessions": len(session_rows)}


def main():
    parser = argparse.ArgumentParser(
        description="造演示数据（须在 api 容器内由服务进程执行，否则会撞 DuckDB 写锁）"
    )
    parser.add_argument("--days", type=int, default=7)
    parser.add_argument("--users", type=int, default=3000)
    parser.add_argument("--seed", type=int, default=20261112)
    args = parser.parse_args()

    result = seed(args.days, args.users, args.seed)
    print(f"events: {result['events']}, sessions: {result['sessions']}")


if __name__ == "__main__":
    main()
