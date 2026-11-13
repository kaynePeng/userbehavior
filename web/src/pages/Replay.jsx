import { useEffect, useRef, useState } from 'react';
import { useApi, fmt, shortTime } from '../api';
import { Loading } from '../ui';

const mmss = (ms) => {
  const v = Math.max(0, Math.round((ms || 0) / 1000));
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};

export default function Replay({ days, tick }) {
  const ROW_H = 58; // 会话卡片行高（卡高 50 + 间距 8），虚拟滚动按它算位置
  const list = useApi(`/v1/replay/list?days=30`, [tick]);
  // 从用户细查 / 卡点清单跳过来时带 ?session=xxx，直接定位到那一条
  const [sid, setSid] = useState(() => new URLSearchParams(window.location.search).get('session') || '');
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState(null);
  const [ready, setReady] = useState(false);
  const [box, setBox] = useState(null);
  const [vStart, setVStart] = useState(0); // 左侧列表虚拟滚动起点
  const frame = useRef(null);
  const stage = useRef(null);
  const timers = useRef(null);
  const [progress, setProgress] = useState(0);
  const [clock, setClock] = useState({ cur: 0, total: 0 });
  const holder = useRef(null);
  const player = useRef(null);

  // 默认选最新的一条。不依赖接口排序：按 started_at 自己排一遍，否则会停在一条几十帧的旧录制上
  useEffect(() => {
    if (sid || !list.data?.items?.length) return;
    const sorted = [...list.data.items]
      .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
    setSid(sorted[0].session_id);
  }, [list.data, sid]);

  const detail = useApi(sid ? `/v1/replay/${sid}/events` : `/v1/replay/_none/events`, [sid, tick]);

  useEffect(() => {
    setReady(false);
    setPlaying(false);
    setProgress(0);
    setClock({ cur: 0, total: 0 });
    setErr(null);
    const events = detail.data?.events;
    if (!events || !sid) return;
    if (!window.rrweb || !window.rrweb.Replayer) {
      setErr('播放器没加载：rrweb 的 CDN 不可达');
      return;
    }
    if (!holder.current) return;

    holder.current.innerHTML = '';
    let rp;
    try {
      rp = new window.rrweb.Replayer(events, {
        root: holder.current,
        showDebug: false,
        speed,
        skipInactive: false,
        showWarning: false,
      });
      player.current = rp;
      // 录制窗口尺寸和容器不一样：让播放器按录制尺寸渲染，再把整块等比缩放
      const meta = events.find((e) => e.type === 4);
      const rw = Math.round(meta?.data?.width || 1200);
      const rh = Math.round(meta?.data?.height || 720);
      // 播放器行为：区域固定，画面按“装得下”等比缩放（像在线视频播放器），
      // 录制窗口长宽比和区域不一致时留同色边，绝不裁画面、也不反过来改页面尺寸
      const cw = Math.max(120, (stage.current?.clientWidth || 900) - 24);
      const ch = Math.max(120, (stage.current?.clientHeight || 360) - 24);
      const k = Math.min(1.35, cw / rw, ch / rh);
      setBox({ w: rw, h: rh, k });
      rp.on('finish', () => setPlaying(false));
      // 2.x 的 current-time 事件不一定每次触发，直接轮询更稳
      const tickTimer = setInterval(() => {
        const total = rp.getMetaData?.()?.totalTime || 0;
        const t = rp.getCurrentTime?.() || 0;
        if (total > 0) setProgress(Math.min(100, (t / total) * 100));
        setClock({ cur: t, total });
      }, 400);
      timers.current = tickTimer;
      // 构造后不会自己画第一屏，play(0) 才会把基线快照铺上去
      rp.play(0);
      setPlaying(true);
      setReady(true);
      // 鼠标轨迹画布是常规流元素，会把 iframe 往下顶出面板：嵌在面板里只要画面
      setTimeout(() => {
        const h = holder.current;
        if (!h) return;
        const canvas = h.querySelector('canvas');
        if (canvas) canvas.style.display = 'none';
        const ifr = h.querySelector('iframe');
        if (ifr) {
          // 按录制窗口等比铺满舞台，不按内容高度裁——否则页面越长画面缩得越小
          ifr.style.top = '0px';
          ifr.style.left = '0px';
        }
      }, 150);
    } catch (e) {
      setErr('这段录制解析失败：' + (e.message || e));
    }
    return () => {
      if (timers.current) clearInterval(timers.current);
      timers.current = null;
      try {
        rp?.destroy();
      } catch {
        /* ignore */
      }
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data, sid]);

  useEffect(() => {
    if (player.current) player.current.setConfig({ speed });
  }, [speed]);

  // 播放区域尺寸变化时重算缩放比：始终“装得下”，不留黑边也不裁画面
  useEffect(() => {
    if (!box) return undefined;
    const onResize = () => {
      const cw = Math.max(120, (stage.current?.clientWidth || 0) - 24);
      const ch = Math.max(120, (stage.current?.clientHeight || 0) - 24);
      if (cw > 0 && ch > 0) setBox((b) => (b ? { ...b, k: Math.min(1.35, cw / b.w, ch / b.h) } : b));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box?.w]);

  const play = () => {
    if (!player.current) return;
    player.current.play();
    setPlaying(true);
  };
  const pause = () => {
    if (!player.current) return;
    player.current.pause();
    setPlaying(false);
  };
  const restart = () => {
    if (!player.current) return;
    player.current.play(0);
    setPlaying(true);
  };

  // 导出这段录制：原始 rrweb 事件流存成 JSON，可离线用 rrweb-player 或编辑器回放
  const exportEvents = () => {
    const events = detail.data?.events || [];
    if (!events.length || !sid) return;
    const payload = {
      session_id: sid,
      exported_at: new Date().toISOString(),
      started_at: current?.started_at || null,
      frame_count: events.length,
      events,
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `replay-${sid}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const items = [...(list.data?.items || [])]
    .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')));
  const current = items.find((i) => i.session_id === sid);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[270px_1fr] gap-[14px] items-start">
      <aside className="xl:sticky xl:top-[52px] min-w-0">
        <div className="px-1 pb-2.5">
          <div className="text-[12px] font-semibold text-ink">有回放的会话</div>
          <div className="thin text-[10.5px]">近期录制</div>
        </div>
        {list.loading ? (
          <Loading />
        ) : (list.data?.items?.length || 0) === 0 ? (
          <div className="panel px-3 py-6 text-center text-faint text-[11px] leading-relaxed">
            还没有录制。用 <span className="font-mono">sdk/demo.html</span> 打开 <span className="font-mono">replay:true</span> 走一遍页面就会出现在这里。
          </div>
        ) : (
          // 录制多了以后只渲染可视区内那几条（虚拟滚动），列表本身可以在框里滚
          <div
            className="overflow-auto pr-1 max-h-[calc(100vh-190px)]"
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              const viewH = e.currentTarget.clientHeight || 480;
              const first = Math.max(0, Math.floor(top / ROW_H) - 2);
              const count = Math.ceil(viewH / ROW_H) + 5;
              setVStart(Math.min(first, Math.max(0, items.length - count)));
            }}
          >
            <div style={{ height: items.length * ROW_H, position: 'relative' }}>
              {items
                .slice(vStart, vStart + Math.ceil(480 / ROW_H) + 6)
                .map((it, i) => {
                  const on = it.session_id === sid;
                  return (
                    <button
                      key={it.session_id}
                      onClick={() => setSid(it.session_id)}
                      style={{ position: 'absolute', top: (vStart + i) * ROW_H, left: 0, right: 0, height: ROW_H - 8 }}
                      className={`text-left px-3 py-2 rounded-md border transition-colors overflow-hidden ${
                        on ? 'bg-accentSoft/12 border-accent/40' : 'bg-white border-line hover:border-ink/20'
                      }`}
                    >
                      <div className={`font-mono text-[11px] truncate ${on ? 'text-ink font-medium' : 'text-mid'}`}>
                        {it.session_id}
                      </div>
                      <div className="mt-[5px] flex items-center justify-between text-[10.5px] text-faint">
                        <span className="num">{shortTime(it.started_at)}</span>
                        <span className="num">{fmt(it.events)} 帧</span>
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </aside>

      <div className="flex flex-col gap-[11px] min-w-0">
        <section className="panel px-4 py-2.5 flex items-center gap-3">
          <span className="w-[6px] h-[6px] rounded-full bg-accent shrink-0" />
          <span className="text-[12px] font-semibold shrink-0">屏幕回放</span>
          <span className="font-mono text-[10.5px] text-faint truncate max-w-[180px]">{sid || '未选择'}</span>
          <span className="font-mono text-[10.5px] text-faint num tabular-nums shrink-0">
            {mmss(clock.cur)} / {mmss(clock.total || 0)}
          </span>

          <div className="relative flex-1 h-[3px] rounded-full bg-track overflow-hidden min-w-[80px] max-w-[420px]">
            <div
              className="absolute left-0 top-0 bottom-0 bg-accent rounded-full transition-[width] duration-300 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="ml-auto flex items-center gap-1.5 shrink-0">
            <button
              onClick={playing ? pause : play}
              disabled={!ready}
              className="h-[27px] px-2.5 text-[11px] font-semibold rounded-md bg-accent text-white transition-colors hover:bg-accentDeep disabled:opacity-40"
            >
              {playing ? '暂停' : '播放'}
            </button>
            <button
              onClick={restart}
              disabled={!ready}
              className="h-[27px] px-2 text-[11px] rounded-md border border-line bg-white text-ink transition-colors hover:border-ink/25 disabled:opacity-40"
            >
              从头
            </button>
            {[1, 2, 4].map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={`h-[27px] w-[27px] rounded-md border text-[11px] transition-colors ${
                  speed === s
                    ? 'bg-accent text-white border-transparent font-semibold'
                    : 'bg-white border-line text-mid hover:border-ink/25'
                }`}
              >
                {s}×
              </button>
            ))}
            <button
              onClick={exportEvents}
              disabled={!ready || !(detail.data?.events || []).length}
              title="导出这段录制的 rrweb 事件流（JSON）"
              className="h-[27px] px-2.5 text-[11px] rounded-md border border-line bg-white text-ink transition-colors hover:border-ink/25 disabled:opacity-40"
            >
              导出
            </button>
          </div>
        </section>

        {err && <div className="panel py-16 text-center text-[11.5px] text-risk">{err}</div>}
        {!err && !sid && <div className="panel py-20 text-center text-[11.5px] text-faint">左侧选一条录制</div>}
        {!err && sid && detail.loading && <div className="panel py-16 text-center text-[11px] text-faint">拉事件流…</div>}
        {!err && sid && detail.error && (
          <div className="panel p-5 text-[11px] text-risk">
            {String(detail.error).startsWith('404')
              ? '这段会话没有录制（没开 replay，或录制文件已清理）。左侧列表里的会话才有画面。'
              : detail.error}
          </div>
        )}

        {!err && (
          <section
            ref={stage}
            className="flex items-center justify-center bg-[#F4F8F5] border border-line rounded-panel p-3 overflow-hidden h-[calc(100vh-232px)] min-h-[300px]"
          >
            <div
              ref={frame}
              className="overflow-hidden rounded-[8px] border border-line bg-white shadow-[0_10px_28px_rgba(27,46,38,0.10)]"
              style={{
                width: box ? Math.round(box.w * box.k) : '100%',
                height: box ? Math.round(box.h * box.k) : 240,
              }}
            >
              <div
                className="overflow-hidden"
                style={{
                  width: box ? box.w : '100%',
                  height: box ? box.h : 240,
                  transform: box ? `scale(${box.k})` : undefined,
                  transformOrigin: 'top left',
                }}
              >
                <div ref={holder} />
              </div>
            </div>
          </section>
        )}

        {sid && detail.data && (
          <section className="panel grid grid-cols-2 md:grid-cols-4 gap-[14px] px-4 py-3">
            {[
              ['会话', <span className="font-mono text-ink">{sid}</span>],
              ['帧数', <span className="num text-ink">{fmt(detail.data.events?.length)}</span>],
              ['开始', <span className="num text-ink">{shortTime(current?.started_at)}</span>],
              ['脱敏', <span className="text-ink">输入框已掩码（maskAllInputs）</span>],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <div className="text-faint text-[10px]">{k}</div>
                <div className="truncate mt-[3px] text-[12px]">{v}</div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
