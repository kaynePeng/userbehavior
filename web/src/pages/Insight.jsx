import { useMemo, useState } from 'react';
import { useApi, fmt, pct, shortTime, hhmm, dropPartialDay } from '../api';
import { Panel, Table, Bar, Tabs, Loading, ErrorBox, Chart, axisStyle, legendStyle, Tag, Stat, Button, themeColor } from '../ui';

const TABS = [
  { value: 'paths', label: '行为路径' },
  { value: 'segments', label: '人群与画像' },
  { value: 'struggle', label: '卡点与报错' },
  { value: 'perf', label: '性能监控' },
  { value: 'users', label: '用户细查' },
];

const tierRank = (n) => ({ 高频: 0, 中频: 1, 低频: 2 })[n] ?? 9;

export default function Insight({ days, tick }) {
  const [tab, setTab] = useState(() => {
    const v = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((t) => t.value === v) ? v : 'paths';
  });

  const changeTab = (v) => {
    setTab(v);
    window.history.replaceState(null, '', `/insight?tab=${v}`);
  };

  return (
    <div className="space-y-4">
      <Tabs items={TABS} value={tab} onChange={changeTab} />
      {tab === 'paths' && <Paths days={days} tick={tick} />}
      {tab === 'segments' && <Segments days={days} tick={tick} />}
      {tab === 'struggle' && <Struggle days={days} tick={tick} />}
      {tab === 'perf' && <Perf days={days} tick={tick} />}
      {tab === 'users' && <Users days={days} tick={tick} />}
    </div>
  );
}

/* ------------------------------------------------------------------ 路径 */
function Paths({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/paths?days=${days}`, [tick, days]);
  if (error) return <ErrorBox msg={error} />;
  if (loading || !data) return <Loading />;

  const topEdge = data.edges[0];
  const topEntry = data.entry_points[0];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Stat label="纳入分析的会话" value={fmt(data.total_sessions)} foot="已剔除 perf.* 系统事件" />
        <Stat
          label="最强流转"
          value={<span className="font-mono text-[15px]">{topEdge ? `${topEdge.src} → ${topEdge.dst}` : '—'}</span>}
          foot={topEdge ? `${fmt(topEdge.count)} 次，覆盖 ${fmt(topEdge.sessions)} 会话` : '—'}
        />
        <Stat
          label="入口集中度"
          value={pct(topEntry?.share)}
          foot={topEntry ? `首位入口 ${topEntry.event_name}` : '—'}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel title="关键流转" note="相邻事件对，按发生次数排序">
          <Table
            cols={[
              { label: '从', render: (r) => <span className="font-mono text-[10px]">{r.src}</span> },
              { label: '', align: 'center', w: 'w-6', render: () => <span className="text-faint">→</span> },
              { label: '到', render: (r) => <span className="font-mono text-[10px]">{r.dst}</span> },
              { label: '次数', key: 'count', align: 'right' },
              { label: '会话', key: 'sessions', align: 'right' },
            ]}
            rows={data.edges.slice(0, 12)}
            rowKey={(r) => r.src + r.dst}
          />
        </Panel>

        <Panel title="用户走过的路径" note="会话前 3 步">
          <div className="pt-1">
            {data.top_paths.slice(0, 8).map((p) => {
              const max = data.top_paths[0]?.sessions || 1;
              return (
                <div key={p.path} className="py-[6px] border-b border-lineSoft last:border-0">
                  <div className="flex items-baseline justify-between gap-4 mb-[5px]">
                    <span className="text-[10.5px] truncate">{p.path}</span>
                    <span className="num text-[10.5px] text-mid shrink-0">{fmt(p.sessions)}</span>
                  </div>
                  <Bar value={p.sessions} max={max} height={2} />
                </div>
              );
            })}
          </div>
        </Panel>
      </div>

      <Panel title="入口分布" note="会话的第一个行为事件">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10">
          {data.entry_points.map((e) => {
            const max = data.entry_points[0]?.sessions || 1;
            return (
              <div key={e.event_name} className="py-[7px] border-b border-lineSoft last:border-0">
                <div className="flex items-baseline justify-between mb-[5px]">
                  <span className="font-mono text-[10px]">{e.event_name}</span>
                  <span className="num text-[10.5px] text-mid">
                    {fmt(e.sessions)} · {pct(e.share)}
                  </span>
                </div>
                <Bar value={e.sessions} max={max} height={2} />
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------------- 人群画像 */
function Segments({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/segments?days=${days}`, [tick, days]);
  if (error) return <ErrorBox msg={error} />;
  if (loading || !data) return <Loading />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[...data.tiers].sort((a, b) => tierRank(a.name) - tierRank(b.name)).map((t, i) => (
          <div key={t.name} className="panel px-6 py-[18px]">
            <div className="flex items-center justify-between mb-2.5">
              <span className="label">{t.name}活跃</span>
              <Tag tone={i === 1 ? 'accent' : 'gray'}>{pct(t.share)}</Tag>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="num text-[26px] font-bold leading-[1.15] tracking-[-0.02em]">{fmt(t.users)}</span>
              <span className="text-[10px] text-mid">人</span>
            </div>
            <div className="thin mt-2.5">
              人均 <span className="num text-ink">{t.avg_events}</span> 事件 · <span className="num text-ink">{t.avg_sessions}</span> 会话
            </div>
            <div className="mt-3.5">
              <Bar value={t.share} max={Math.max(...data.tiers.map((x) => x.share))} height={3} />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel title="按端分布" note="去重用户">
          {data.platform.map((p) => (
            <div key={p.name} className="py-3 border-b border-lineSoft last:border-0">
              <div className="flex items-baseline justify-between mb-2">
                <span className="font-mono text-[10px]">{p.name}</span>
                <span className="num text-[10.5px] text-mid">{fmt(p.users)}</span>
              </div>
              <Bar value={p.users} max={data.platform[0]?.users || 1} height={3} />
            </div>
          ))}
        </Panel>

        <Panel title="按渠道分布" note="去重用户">
          {data.channel.map((p) => (
            <div key={p.name} className="py-3 border-b border-lineSoft last:border-0">
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-[12px]">{p.name}</span>
                <span className="num text-[10.5px] text-mid">{fmt(p.users)}</span>
              </div>
              <Bar value={p.users} max={data.channel[0]?.users || 1} height={3} />
            </div>
          ))}
        </Panel>
      </div>

      <Panel title="分群口径" note="当前是按事件量的实时分档，未落 cohort 表">
        <p className="text-[10.5px] leading-[1.9] text-mid">
          高频（人均 40+ 事件）、中频（20 上下）、低频（低于 10）。这套分档每次查询现算，口径随窗口变化；
          要做可复用人群（例如"加购未支付"、"7 日内回访两次以上"）需要单独建 cohort 表，那是下一步。
        </p>
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------------- 卡点报错 */
function Struggle({ days, tick }) {
  const summary = useApi(`/v1/struggle/summary?days=${days}`, [tick, days]);
  const errors = useApi(`/v1/errors?days=${days}`, [tick, days]);
  if (summary.error) return <ErrorBox msg={summary.error} />;
  if (summary.loading || !summary.data) return <Loading />;

  const total = summary.data.total_sessions || 1;
  const errRows = errors.data?.items || [];
  const errNames = [...new Set(errRows.map((r) => r.event_name))];
  // 全是同一个错误事件时，"事件"这一列每行都重复一遍，徒增噪音，收敛到面板副标题里
  const showErrCol = errNames.length > 1;
  const uniqErrName = (rows) => {
    const names = [...new Set((rows || []).map((r) => r.event_name))];
    return names.length === 1 ? ` · 全部为 ${names[0]}` : '';
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_1fr] gap-4">
        <Panel title="规则命中" note="会话占比，按规则独立统计">
          <div className="grid grid-cols-[1fr_76px_70px] text-[10px] text-faint pb-2.5 border-b border-line">
            <span>规则</span>
            <span className="text-right">会话数</span>
            <span className="text-right">占全部会话</span>
          </div>
          {summary.data.tags.map((t) => (
            <div key={t.tag_type} className="grid grid-cols-[1fr_76px_70px] items-center py-3 border-b border-lineSoft last:border-0">
              <div className="pr-4">
                <div className="text-[10.5px] mb-2">{t.tag_type}</div>
                <Bar value={t.share} max={summary.data.tags[0].share} tone="risk" />
              </div>
              <span className="num text-right text-[10.5px]">{fmt(t.sessions)}</span>
              <span className="num text-right text-[10px] text-mid">{pct(t.share)}</span>
            </div>
          ))}
          <div className="thin pt-3">共 {fmt(total)} 个会话参与扫描，同一条会话可能命中多条规则</div>
        </Panel>

        <Panel title="报错分布" note={errors.data ? `错误事件占比 ${pct(errors.data.error_rate)}${uniqErrName(errors.data.items)}` : ''}>
          {errors.loading ? (
            <Loading />
          ) : (
            <Table
              cols={[
                { label: '页面', key: 'page_id', render: (r) => <span className="font-mono text-[10px] text-ink">{r.page_id}</span> },
                ...(showErrCol
                  ? [{ label: '事件', render: (r) => <span className="font-mono text-[10px] text-mid">{r.event_name}</span> }]
                  : []),
                { label: '次数', key: 'count', align: 'right' },
                { label: '会话', key: 'sessions', align: 'right' },
              ]}
              rows={(errors.data?.items || []).slice(0, 9)}
              rowKey={(r) => r.page_id + r.event_name}
            />
          )}
        </Panel>
      </div>

      <Panel title="卡点目标" note="命中最多的页面与元素，按优先级修">
        <div className="grid grid-cols-[110px_1fr_92px_96px_132px] text-[10px] text-faint pb-2.5 border-b border-line">
          <span>规则</span>
          <span>目标</span>
          <span className="text-right">会话数</span>
          <span className="text-right">命中次数</span>
          <span className="text-right">量级</span>
        </div>
        {summary.data.targets.slice(0, 10).map((r) => (
          <div
            key={r.tag_type + r.target}
            className="grid grid-cols-[110px_1fr_92px_96px_132px] items-center py-[11px] border-b border-lineSoft last:border-0"
          >
            <span>
              <Tag tone={r.tag_type === '报错' ? 'risk' : 'gray'}>{r.tag_type}</Tag>
            </span>
            <span className="font-mono text-[10.5px]">{r.target}</span>
            <span className="num text-right text-[10.5px]">{fmt(r.sessions)}</span>
            <span className="num text-right text-[10px] text-mid">{fmt(r.hits)}</span>
            <span className="pl-4">
              <Bar value={r.sessions} max={summary.data.targets[0]?.sessions || 1} tone="risk" height={3} />
            </span>
          </div>
        ))}
      </Panel>
    </div>
  );
}

/* ----------------------------------------------------------------- 性能 */
function Perf({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/perf/summary?days=${days}`, [tick, days]);
  const option = useMemo(() => {
    const pts = dropPartialDay(data?.daily_load);
    return {
      grid: { left: 52, right: 16, top: 30, bottom: 26 },
      legend: legendStyle(),
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: themeColor('--border', 0.22),
        borderWidth: 1,
        padding: [7, 10],
        textStyle: { color: themeColor('--ink-1'), fontSize: 11.5 },
        extraCssText: 'box-shadow:0 4px 16px rgba(27,46,38,.10);border-radius:8px;',
        valueFormatter: (v) => `${v} ms`,
        axisPointer: { type: 'line', lineStyle: { color: themeColor('--ink-3', 0.35), width: 1 } },
      },
      xAxis: { type: 'category', data: pts.map((p) => p.dt.slice(5)), boundaryGap: false, ...axisStyle },
      yAxis: {
        type: 'value',
        scale: true,
        ...axisStyle,
        splitLine: { show: true, lineStyle: { color: themeColor('--border', 0.08), type: 'dashed' } },
        axisLabel: { ...axisStyle.axisLabel, formatter: (v) => Math.round(v).toLocaleString('en-US') },
      },
      series: [
        {
          name: 'P95',
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 4,
          showSymbol: false,
          data: pts.map((p) => Math.round(p.p95)),
          lineStyle: { width: 1.5, color: themeColor('--down') },
          itemStyle: { color: themeColor('--down') },
        },
        {
          name: '平均',
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 4,
          showSymbol: false,
          data: pts.map((p) => Math.round(p.avg)),
          lineStyle: { width: 1.5, color: themeColor('--accent') },
          itemStyle: { color: themeColor('--accent') },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: themeColor('--accent', 0.08) },
                { offset: 1, color: themeColor('--accent', 0) },
              ],
            },
          },
        },
      ],
    };
  }, [data]);

  if (error) return <ErrorBox msg={error} />;
  if (loading || !data) return <Loading />;

  const load = data.metrics.find((m) => m.event_name === 'perf.page.load');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="页面加载 P50" value={load ? Math.round(load.p50) : '—'} unit="ms" foot="perf.page.load" />
        <Stat label="页面加载 P95" value={load ? Math.round(load.p95) : '—'} unit="ms" foot={`样本 ${fmt(load?.samples)}`} />
        <Stat
          label="DOM 就绪 P95"
          value={(() => {
            const d = data.metrics.find((m) => m.event_name === 'perf.page.dom');
            return d ? Math.round(d.p95) : '—';
          })()}
          unit="ms"
          foot="perf.page.dom"
        />
        <Stat
          label="长任务样本"
          value={fmt(data.metrics.find((m) => m.event_name === 'perf.long_task')?.samples)}
          foot="超过 50ms 的主线程任务"
        />
      </div>

      <Panel title="页面加载走势" note="P95 与均值，单位毫秒">
        <Chart option={option} height={240} />
      </Panel>

      <Panel title="指标分布" note="P50 / P75 / P95">
        <Table
          cols={[
            { label: '指标', render: (r) => <span className="font-mono text-[10px]">{r.event_name}</span> },
            { label: '样本', key: 'samples', align: 'right' },
            { label: '均值', key: 'avg', align: 'right', render: (r) => Math.round(r.avg) },
            { label: 'P50', key: 'p50', align: 'right', render: (r) => Math.round(r.p50) },
            { label: 'P75', key: 'p75', align: 'right', render: (r) => Math.round(r.p75) },
            { label: 'P95', key: 'p95', align: 'right', render: (r) => Math.round(r.p95) },
          ]}
          rows={data.metrics}
          rowKey={(r) => r.event_name}
        />
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------------- 用户细查 */
function Users({ days, tick }) {
  const [input, setInput] = useState('u_1512');
  const [uid, setUid] = useState('u_1512');
  const { data, loading, error } = useApi(uid ? `/v1/users/${uid}?days=30` : `/v1/users/_none?days=30`, [uid, tick]);

  return (
    <div className="space-y-4">
      <Panel title="定位一个用户" note="输入 user_id 或匿名设备号">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setUid(input.trim());
          }}
        >
          <div className="relative">
            <svg
              className="absolute left-3 top-1/2 -translate-y-1/2 text-faint"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.4-3.4" />
            </svg>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="u_1512"
              className="h-[30px] w-[240px] pl-8 pr-3 border border-line rounded-md bg-white font-mono text-[10.5px] placeholder:text-faint shadow-card outline-none transition-all duration-150 focus:border-accent/45 focus:ring-[3px] focus:ring-accent/10"
            />
          </div>
          <Button type="submit" variant="primary" className="h-9 px-4">
            查询
          </Button>
          <span className="thin ml-3">示例</span>
          {['u_1512', 'u_2233', 'u_700'].map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => {
                setInput(u);
                setUid(u);
              }}
              className="h-7 px-2 rounded-[5px] border border-line bg-white font-mono text-[10px] text-mid shadow-card transition-colors hover:text-accent hover:border-accent/40"
            >
              {u}
            </button>
          ))}
        </form>
      </Panel>

      {!uid && <div className="thin px-1">输入一个用户 ID 后显示画像、行为偏好与最近事件。</div>}
      {uid && loading && <Loading />}
      {uid && error && <ErrorBox msg="这个用户在当前窗口里没有数据" />}

      {uid && data && !loading && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="事件总数" value={fmt(data.events)} foot={`${days} 天窗口内`} />
            <Stat label="会话数" value={fmt(data.sessions)} foot={`人均 ${(data.events / data.sessions).toFixed(1)} 事件`} />
            <Stat label="首次出现" value={<span className="num text-[17px]">{shortTime(data.first_seen)}</span>} foot={`平台 ${data.platform}`} />
            <Stat label="最近活跃" value={<span className="num text-[17px]">{shortTime(data.last_seen)}</span>} foot={`渠道 ${data.channel}`} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.2fr] gap-4">
            <Panel title="行为偏好" note="按事件次数">
              {(data.event_pref || []).map((e) => (
                <div key={e.event_name} className="py-[6px] border-b border-lineSoft last:border-0">
                  <div className="flex items-baseline justify-between mb-[5px]">
                    <span className="font-mono text-[10px]">{e.event_name}</span>
                    <span className="num text-[10.5px] text-mid">{e.count}</span>
                  </div>
                  <Bar value={e.count} max={data.event_pref[0]?.count || 1} height={2} />
                </div>
              ))}
            </Panel>

            <Panel title="最近事件" note={`uid ${data.uid}`}>
              <div className="max-h-[420px] overflow-auto pr-1">
                {(data.recent_events || []).map((ev, i) => (
                  <div key={i} className="grid grid-cols-[44px_1fr] gap-3 py-[5px] border-b border-lineSoft last:border-0">
                    <span className="num text-[9.5px] text-faint">{hhmm(ev.event_time)}</span>
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-[10px]">{ev.event_name}</span>
                        {ev.element_id && <span className="thin">@{ev.element_id}</span>}
                      </div>
                      <div className="font-mono text-[9.5px] text-faint truncate">
                        {ev.page_id} · {ev.props}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
