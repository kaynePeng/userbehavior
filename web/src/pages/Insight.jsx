import { useMemo, useState } from 'react';
import { api, useApi, fmt, pct, shortTime, hhmm, dropPartialDay } from '../api';
import { Panel, Table, Bar, Tabs, Loading, ErrorBox, Chart, axisStyle, legendStyle, Tag, Stat, Button, themeColor } from '../ui';

const TABS = [
  { value: 'events', label: '事件分析' },
  { value: 'retention', label: '留存' },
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
    return TABS.some((t) => t.value === v) ? v : 'events';
  });

  const changeTab = (v) => {
    setTab(v);
    window.history.replaceState(null, '', `/insight?tab=${v}`);
  };

  return (
    <div className="space-y-4">
      <Tabs items={TABS} value={tab} onChange={changeTab} />
      {tab === 'events' && <Events days={days} tick={tick} />}
      {tab === 'retention' && <Retention days={days} tick={tick} />}
      {tab === 'paths' && <Paths days={days} tick={tick} />}
      {tab === 'segments' && <Segments days={days} tick={tick} />}
      {tab === 'struggle' && <Struggle days={days} tick={tick} />}
      {tab === 'perf' && <Perf days={days} tick={tick} />}
      {tab === 'users' && <Users days={days} tick={tick} />}
    </div>
  );
}

/* --------------------------------------------------------------- 通用控件 */
const fieldCls =
  'h-[30px] px-2 border border-line rounded-md bg-white text-[11.5px] text-ink shadow-card outline-none transition-all duration-150 focus:border-accent/45 focus:ring-[3px] focus:ring-accent/10';

function Field({ label, children }) {
  return (
    <label className="flex items-center gap-2">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

/* --------------------------------------------------------------- 事件分析 */
function Events({ days, tick }) {
  const [eventName, setEventName] = useState('');
  const [groupBy, setGroupBy] = useState('channel');
  const [granularity, setGranularity] = useState('day');
  const overview = useApi(`/v1/events/overview?days=${days}`, [tick, days]);

  const q =
    `/v1/events/query?days=${days}&granularity=${granularity}` +
    (eventName ? `&event_name=${encodeURIComponent(eventName)}` : '') +
    (groupBy ? `&group_by=${groupBy}` : '');
  const { data, loading, error } = useApi(q, [tick, days]);

  const option = useMemo(() => {
    const pts = granularity === 'day' ? dropPartialDay(data?.points, 'ts') : data?.points || [];
    const labels = pts.map((p) => (granularity === 'hour' ? p.ts.slice(5, 16).replace('T', ' ') : p.ts.slice(5)));
    return {
      grid: { left: 52, right: 16, top: 30, bottom: 26 },
      legend: legendStyle(),
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: themeColor('--border', 0.22),
        borderWidth: 1,
        padding: [7, 10],
        textStyle: { color: themeColor('--ink-1'), fontSize: 12 },
        extraCssText: 'box-shadow:0 4px 16px rgba(27,46,38,.10);border-radius:8px;',
        axisPointer: { type: 'line', lineStyle: { color: themeColor('--ink-3', 0.35), width: 1 } },
      },
      xAxis: {
        type: 'category',
        data: labels,
        boundaryGap: false,
        ...axisStyle,
        axisLabel: { ...axisStyle.axisLabel, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        ...axisStyle,
        splitLine: { show: true, lineStyle: { color: themeColor('--border', 0.08), type: 'dashed' } },
        axisLabel: { ...axisStyle.axisLabel, formatter: (v) => Math.round(v).toLocaleString('en-US') },
      },
      series: [
        {
          name: '事件量',
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 4,
          showSymbol: false,
          data: pts.map((p) => p.events),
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
                { offset: 0, color: themeColor('--accent', 0.1) },
                { offset: 1, color: themeColor('--accent', 0) },
              ],
            },
          },
        },
        {
          name: '去重用户',
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 4,
          showSymbol: false,
          data: pts.map((p) => p.users),
          lineStyle: { width: 1.2, color: themeColor('--accent2', 0.85), type: 'dashed' },
          itemStyle: { color: themeColor('--accent2') },
        },
      ],
    };
  }, [data, granularity]);

  if (error) return <ErrorBox msg={error} />;

  return (
    <div className="space-y-4">
      <Panel title="查询配置" note="选事件、分组维度与时间粒度，改完即取数">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <Field label="事件">
            <select value={eventName} onChange={(e) => setEventName(e.target.value)} className={fieldCls}>
              <option value="">全部事件</option>
              {(overview.data?.top_events || []).map((e) => (
                <option key={e.event_name} value={e.event_name}>
                  {e.event_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="分组">
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className={fieldCls}>
              <option value="">不分组</option>
              <option value="channel">渠道</option>
              <option value="platform">端</option>
              <option value="page_id">页面</option>
              <option value="app_version">版本</option>
              <option value="event_name">事件名</option>
            </select>
          </Field>
          <Field label="粒度">
            <select value={granularity} onChange={(e) => setGranularity(e.target.value)} className={fieldCls}>
              <option value="day">按天</option>
              <option value="hour">按小时</option>
            </select>
          </Field>
          <Button
            variant="ghost"
            className="h-[30px] px-3"
            onClick={() => {
              setEventName('');
              setGroupBy('channel');
              setGranularity('day');
            }}
          >
            重置
          </Button>
          <span className="thin ml-auto">
            {data ? `窗口 ${data.window_days} 天 · ${granularity === 'hour' ? '小时粒度最多 14 天' : '按天粒度'}` : ''}
          </span>
        </div>
      </Panel>

      {loading || !data ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="事件量" value={fmt(data.totals.events)} foot={`${days} 天窗口`} />
            <Stat label="涉及用户" value={fmt(data.totals.users)} foot={`人均 ${data.totals.events_per_user} 事件`} />
            <Stat label="会话数" value={fmt(data.totals.sessions)} foot={`每会话 ${(data.totals.events / (data.totals.sessions || 1)).toFixed(1)} 事件`} />
            <Stat label="当前口径" value={<span className="font-mono text-[14px]">{data.event_name || '全部事件'}</span>} foot={groupBy ? `按 ${data.group_by}` : '未分组'} />
          </div>

          <Panel title={data.event_name ? `${data.event_name} 趋势` : '全部事件趋势'} note={granularity === 'hour' ? '按小时 · 双轴：事件量 / 去重用户' : '按天 · 双轴：事件量 / 去重用户（已剔除当天半天桶）'}>
            <Chart option={option} height={260} />
          </Panel>

          {groupBy && (
            <Panel title="分组明细" note={`按 ${data.group_by} 拆解，按事件量排序前 12`}>
              {data.breakdown.length === 0 ? (
                <div className="thin py-2">当前窗口内没有可分组的数据。</div>
              ) : (
                <Table
                  cols={[
                    { label: '分组值', render: (r) => <span className="font-mono text-[11px] text-ink">{r.value}</span> },
                    { label: '事件', key: 'events', align: 'right' },
                    { label: '用户', key: 'users', align: 'right' },
                    { label: '会话', key: 'sessions', align: 'right' },
                    { label: '占事件量', key: 'event_share', align: 'right', render: (r) => pct(r.event_share) },
                    {
                      label: '量级',
                      render: (r) => (
                        <span className="block w-[110px]">
                          <Bar value={r.events} max={data.breakdown[0]?.events || 1} height={3} />
                        </span>
                      ),
                    },
                  ]}
                  rows={data.breakdown}
                  rowKey={(r) => r.value}
                />
              )}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- 留存 */
const RET_AGES = [
  { key: 'd1', label: '次日' },
  { key: 'd3', label: '3 日' },
  { key: 'd7', label: '7 日' },
  { key: 'd14', label: '14 日' },
];

function Retention({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/retention?days=${days}`, [tick, days]);

  const weighted = useMemo(() => {
    const cohorts = data?.cohorts || [];
    const total = cohorts.reduce((a, c) => a + c.users, 0);
    if (!total) return RET_AGES.map((a) => ({ ...a, value: null }));
    return RET_AGES.map((a) => {
      const num = cohorts.reduce((sum, c) => sum + (c[a.key] != null ? (c[a.key] / 100) * c.users : 0), 0);
      return { ...a, value: Math.round((num / total) * 1000) / 10 };
    });
  }, [data]);

  const option = useMemo(() => {
    const w = weighted || [];
    return {
      grid: { left: 46, right: 18, top: 28, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: themeColor('--border', 0.22),
        borderWidth: 1,
        padding: [7, 10],
        textStyle: { color: themeColor('--ink-1'), fontSize: 12 },
        extraCssText: 'box-shadow:0 4px 16px rgba(27,46,38,.10);border-radius:8px;',
        valueFormatter: (v) => `${v}%`,
      },
      xAxis: { type: 'category', data: w.map((a) => a.label), boundaryGap: false, ...axisStyle },
      yAxis: {
        type: 'value',
        min: 0,
        ...axisStyle,
        splitLine: { show: true, lineStyle: { color: themeColor('--border', 0.08), type: 'dashed' } },
        axisLabel: { ...axisStyle.axisLabel, formatter: (v) => `${v}%` },
      },
      series: [
        {
          name: '加权留存率',
          type: 'line',
          smooth: 0.35,
          symbol: 'circle',
          symbolSize: 6,
          data: w.map((a) => a.value),
          lineStyle: { width: 1.8, color: themeColor('--accent') },
          itemStyle: { color: themeColor('--accent') },
          label: {
            show: true,
            position: 'top',
            fontSize: 12,
            color: themeColor('--ink-2'),
            formatter: (p) => (p.value == null ? '' : `${p.value}%`),
          },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: themeColor('--accent', 0.12) },
                { offset: 1, color: themeColor('--accent', 0) },
              ],
            },
          },
        },
      ],
    };
  }, [weighted]);

  if (error) return <ErrorBox msg={error} />;
  if (loading || !data) return <Loading />;

  const cohorts = data.cohorts || [];
  const maxUsers = cohorts.reduce((m, c) => Math.max(m, c.users), 1);
  const cellBg = (v) => (v == null ? 'transparent' : themeColor('--accent', 0.06 + (v / 100) * 0.32));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {weighted.map((a) => (
          <Stat
            key={a.key}
            label={`${a.label}留存`}
            value={a.value == null ? '—' : a.value}
            unit="%"
            foot={`${cohorts.length} 个 cohort 加权`}
          />
        ))}
      </div>

      <Panel title="留存衰减" note="按 cohort 用户数加权，D1/D3/D7/D14">
        <Chart option={option} height={240} />
      </Panel>

      <Panel title="同期群热力表" note="行=首次日期，列=第 N 天留存率；颜色越深留存越高">
        {cohorts.length === 0 ? (
          <div className="thin py-2">窗口内还没有足够的 cohort 数据。</div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[560px]">
              <div className="grid grid-cols-[110px_70px_1fr_1fr_1fr_1fr] text-[11px] text-faint pb-2.5 border-b border-line">
                <span>首次日期</span>
                <span className="text-right pr-3">用户数</span>
                {RET_AGES.map((a) => (
                  <span key={a.key} className="text-right pr-3">
                    {a.label}
                  </span>
                ))}
              </div>
              {cohorts.map((c) => (
                <div
                  key={c.cohort}
                  className="grid grid-cols-[110px_70px_1fr_1fr_1fr_1fr] items-center py-[3px] border-b border-lineSoft last:border-0"
                >
                  <span className="num text-[11px] text-mid">{c.cohort.slice(5)}</span>
                  <span className="num text-right pr-3 text-[11px] text-mid">{fmt(c.users)}</span>
                  {RET_AGES.map((a) => {
                    const v = c[a.key];
                    return (
                      <div key={a.key} className="pr-1">
                        <div
                          className="h-[22px] flex items-center justify-end px-2 rounded-[4px] text-[11px] num"
                          style={{ background: cellBg(v), color: v != null && v > 55 ? '#fff' : undefined }}
                          title={`${c.cohort} · ${a.label}留存 ${v == null ? '—' : v + '%'} · 用户 ${c.users}`}
                        >
                          {v == null ? '—' : `${v}%`}
                        </div>
                        <div className="h-[2px] mt-[3px] rounded bg-lineSoft">
                          <div
                            className="h-full rounded transition-[width] duration-300"
                            style={{
                              width: `${Math.min(100, v || 0)}%`,
                              background: themeColor('--accent', 0.32),
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div className="thin pt-3">
                口径：首次日期取窗口内最早一次行为；第 N 天留存 = 首次后第 N 天有行为的用户 / cohort 用户数。还没观察到的周期显示「—」。
              </div>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ 路径 */
function Paths({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/paths?days=${days}&limit=24`, [tick, days]);

  // 桑基图要求无环。行为流里 A→B、B→A 同时存在很常见（来回切页面），
  // 按次数从高到低贪心保留边，会让图成环的边直接用掉，剩下的就是一张 DAG
  const sankey = useMemo(() => {
    const raw = (data?.edges || []).filter((e) => e.src !== e.dst);
    if (!raw.length) return null;
    const adj = new Map();
    const reaches = (from, to) => {
      const stack = [from];
      const seen = new Set();
      while (stack.length) {
        const n = stack.pop();
        if (n === to) return true;
        if (seen.has(n)) continue;
        seen.add(n);
        for (const nx of adj.get(n) || []) stack.push(nx);
      }
      return false;
    };
    const links = [];
    for (const e of raw) {
      if (reaches(e.dst, e.src)) continue;
      if (!adj.has(e.src)) adj.set(e.src, []);
      adj.get(e.src).push(e.dst);
      links.push({ source: e.src, target: e.dst, value: e.count });
    }
    if (!links.length) return null;
    const names = [...new Set(links.flatMap((l) => [l.source, l.target]))];
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: '#FFFFFF',
        borderColor: themeColor('--border', 0.22),
        borderWidth: 1,
        padding: [7, 10],
        textStyle: { color: themeColor('--ink-1'), fontSize: 12 },
        extraCssText: 'box-shadow:0 4px 16px rgba(27,46,38,.10);border-radius:8px;',
      },
      series: [
        {
          type: 'sankey',
          left: 6,
          right: 96,
          top: 8,
          bottom: 8,
          nodeWidth: 11,
          nodeGap: 13,
          nodeAlign: 'left',
          data: names.map((n) => ({ name: n })),
          links,
          label: { fontSize: 10.5, color: themeColor('--ink-1'), fontFamily: 'inherit' },
          itemStyle: { borderWidth: 0, color: themeColor('--accent', 0.8) },
          lineStyle: { color: 'gradient', opacity: 0.32, curveness: 0.45 },
          emphasis: { focus: 'adjacency', lineStyle: { opacity: 0.6 } },
        },
      ],
    };
  }, [data]);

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
          value={<span className="font-mono text-[16px]">{topEdge ? `${topEdge.src} → ${topEdge.dst}` : '—'}</span>}
          foot={topEdge ? `${fmt(topEdge.count)} 次，覆盖 ${fmt(topEdge.sessions)} 会话` : '—'}
        />
        <Stat
          label="入口集中度"
          value={pct(topEntry?.share)}
          foot={topEntry ? `首位入口 ${topEntry.event_name}` : '—'}
        />
      </div>

      <Panel title="流转桑基" note="带宽=发生次数；只画相邻事件对，自环已剔除">
        {sankey ? <Chart option={sankey} height={360} /> : <div className="thin py-8 text-center">当前窗口没有可绘制的流转</div>}
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel title="关键流转" note="相邻事件对，按发生次数排序">
          <Table
            cols={[
              { label: '从', render: (r) => <span className="font-mono text-[11px]">{r.src}</span> },
              { label: '', align: 'center', w: 'w-6', render: () => <span className="text-faint">→</span> },
              { label: '到', render: (r) => <span className="font-mono text-[11px]">{r.dst}</span> },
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
                    <span className="text-[11.5px] truncate">{p.path}</span>
                    <span className="num text-[11.5px] text-mid shrink-0">{fmt(p.sessions)}</span>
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
                  <span className="font-mono text-[11px]">{e.event_name}</span>
                  <span className="num text-[11.5px] text-mid">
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

/* ------------------------------------------------------------ 可复用人群 */
const TEMPLATES = [
  { value: 'cart_no_pay', label: '加购未支付', hint: '做过 A、且没做 B' },
  { value: 'high_freq', label: '高频活跃', hint: '窗口内事件数 ≥ N' },
  { value: 'repeat_visit', label: '多次回访', hint: '窗口内会话数 ≥ N' },
  { value: 'event_only', label: '做过某事件', hint: '某事件至少 N 次' },
];

const ruleText = (rule) => {
  if (!rule) return '';
  if (rule.template === 'cart_no_pay') return `近 ${rule.days} 天有 ${rule.event_name} 且无 ${rule.exclude_event}`;
  if (rule.template === 'high_freq') return `近 ${rule.days} 天事件数 ≥ ${rule.min_events}`;
  if (rule.template === 'repeat_visit') return `近 ${rule.days} 天会话数 ≥ ${rule.min_sessions}`;
  if (rule.template === 'event_only') return `近 ${rule.days} 天 ${rule.event_name} ≥ ${rule.min_count} 次`;
  return '';
};

function SegmentDetail({ sid }) {
  const members = useApi(`/v1/segments/${sid}/members?limit=12`, []);
  const trend = useApi(`/v1/segments/${sid}/trend?days=7`, []);

  return (
    <div className="pt-3 space-y-3">
      {trend.data && (
        <div>
          <div className="label mb-1.5">近 {trend.data.points.length} 天规模</div>
          <div className="flex items-end gap-[3px] h-[42px]">
            {(() => {
              const max = Math.max(...trend.data.points.map((p) => p.users), 1);
              return trend.data.points.map((p) => (
                <div key={p.dt} className="flex-1 flex flex-col items-center gap-1" title={`${p.dt} · ${fmt(p.users)} 人`}>
                  <span className="num text-[9.5px] text-faint">{fmt(p.users)}</span>
                  <div
                    className="w-full bg-accent/70 rounded-[2px]"
                    style={{ height: Math.max(2, Math.round((p.users / max) * 30)) }}
                  />
                  <span className="num text-[9px] text-faint">{p.dt.slice(5)}</span>
                </div>
              ));
            })()}
          </div>
        </div>
      )}
      <div>
        <div className="label mb-1.5">成员（事件量前 12）</div>
        {members.loading ? (
          <Loading />
        ) : (
          <Table
            cols={[
              {
                label: '用户',
                render: (r) => (
                  <a
                    href={`/insight?tab=users&uid=${encodeURIComponent(r.uid)}`}
                    className="font-mono text-[11px] text-ink hover:text-accent"
                  >
                    {r.uid}
                  </a>
                ),
              },
              { label: '事件', key: 'events', align: 'right' },
              { label: '会话', key: 'sessions', align: 'right' },
              { label: '最近活跃', render: (r) => <span className="num text-[10.5px] text-mid">{shortTime(r.last_seen)}</span> },
              { label: '渠道', render: (r) => <span className="text-[11px] text-mid">{r.channel || '—'}</span> },
            ]}
            rows={members.data?.members || []}
            rowKey={(r) => r.uid}
          />
        )}
      </div>
    </div>
  );
}

function SegmentCard({ s, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!window.confirm(`删除分群「${s.name}」？只删定义，不影响原始事件。`)) return;
    setBusy(true);
    try {
      await api(`/v1/segments/${s.segment_id}`, { method: 'DELETE' });
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="py-[11px] border-b border-lineSoft last:border-0">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex-1 min-w-0 text-left group"
        >
          <div className="flex items-baseline gap-2">
            <span className="text-[12.5px] font-medium text-ink group-hover:text-accent">{s.name}</span>
            <span className="thin">{ruleText(s.rule)}</span>
          </div>
        </button>
        <span className="num text-[13px] font-semibold text-ink shrink-0">{fmt(s.users)}</span>
        <span className="thin shrink-0">人</span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="h-[24px] px-2 rounded-[5px] border border-line bg-white text-[10.5px] text-mid hover:text-accent hover:border-accent/40"
        >
          {open ? '收起' : '成员'}
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="h-[24px] px-2 rounded-[5px] border border-line bg-white text-[10.5px] text-risk hover:border-risk/40 disabled:opacity-40"
        >
          删除
        </button>
      </div>
      {open && <SegmentDetail sid={s.segment_id} />}
    </div>
  );
}

function SegmentForm({ onCreated }) {
  const dict = useApi('/v1/dict/events', []);
  const [name, setName] = useState('');
  const [tpl, setTpl] = useState('cart_no_pay');
  const [eventName, setEventName] = useState('cart.add');
  const [excludeEvent, setExcludeEvent] = useState('pay.success');
  const [num, setNum] = useState(20);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const events = (dict.data?.items || [])
    .map((e) => e.event_name)
    .filter((n) => n && !n.startsWith('perf.'))
    .slice(0, 40);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setMsg('分群名称不能为空');
      return;
    }
    const rule = { template: tpl, days: 7 };
    if (tpl === 'cart_no_pay') {
      rule.event_name = eventName;
      rule.exclude_event = excludeEvent;
    } else if (tpl === 'event_only') {
      rule.event_name = eventName;
      rule.min_count = Number(num) || 1;
    } else if (tpl === 'high_freq') {
      rule.min_events = Number(num) || 20;
    } else {
      rule.min_sessions = Number(num) || 2;
    }
    setBusy(true);
    setMsg(null);
    try {
      await api('/v1/segments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), rule }),
      });
      setName('');
      onCreated();
    } catch (err) {
      setMsg(err.detail || err.message || '创建失败');
    } finally {
      setBusy(false);
    }
  };

  const evSelect = (value, onChange, label) => (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls}>
        {events.length ? (
          events.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))
        ) : (
          <option value={value}>{value}</option>
        )}
      </select>
    </Field>
  );

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="flex items-center gap-2 flex-wrap">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="分群名称，例如「加购未支付」"
          className={`${fieldCls} w-[220px]`}
        />
        <Field label="模板">
          <select value={tpl} onChange={(e) => setTpl(e.target.value)} className={fieldCls}>
            {TEMPLATES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {(tpl === 'cart_no_pay' || tpl === 'event_only') && evSelect(eventName, setEventName, tpl === 'cart_no_pay' ? '做过' : '事件')}
        {tpl === 'cart_no_pay' && evSelect(excludeEvent, setExcludeEvent, '没做过')}
        {(tpl === 'high_freq' || tpl === 'repeat_visit' || tpl === 'event_only') && (
          <label className="flex items-center gap-2">
            <span className="label">{tpl === 'high_freq' ? '事件数 ≥' : tpl === 'repeat_visit' ? '会话数 ≥' : '次数 ≥'}</span>
            <input
              type="number"
              min="1"
              value={num}
              onChange={(e) => setNum(e.target.value)}
              className={`${fieldCls} w-[76px] num`}
            />
          </label>
        )}
        <Field label="窗口">
          <span className="text-[11px] text-mid">近 7 天</span>
        </Field>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? '创建中…' : '创建分群'}
        </Button>
      </div>
      <div className="thin">
        规则只落定义、不物化成员，每次查询现算；当前模板 {TEMPLATES.find((t) => t.value === tpl)?.hint}。
        {msg && <span className="text-risk ml-2">{msg}</span>}
      </div>
    </form>
  );
}

/* --------------------------------------------------------------- 人群画像 */
function Segments({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/segments?days=${days}`, [tick, days]);
  const [segTick, setSegTick] = useState(0);
  const cohorts = useApi(`/v1/segments/list?days=${days}`, [tick, days, segTick]);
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
              <span className="num text-[28px] font-bold leading-[1.15] tracking-[-0.02em]">{fmt(t.users)}</span>
              <span className="text-[11px] text-mid">人</span>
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
                <span className="font-mono text-[11px]">{p.name}</span>
                <span className="num text-[11.5px] text-mid">{fmt(p.users)}</span>
              </div>
              <Bar value={p.users} max={data.platform[0]?.users || 1} height={3} />
            </div>
          ))}
        </Panel>

        <Panel title="按渠道分布" note="去重用户">
          {data.channel.map((p) => (
            <div key={p.name} className="py-3 border-b border-lineSoft last:border-0">
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-[13px]">{p.name}</span>
                <span className="num text-[11.5px] text-mid">{fmt(p.users)}</span>
              </div>
              <Bar value={p.users} max={data.channel[0]?.users || 1} height={3} />
            </div>
          ))}
        </Panel>
      </div>

      <Panel
        title="可复用分群"
        note={cohorts.data ? `已定义 ${cohorts.data.items.length} 个，规模按当前窗口现算` : '规则化人群定义'}
      >
        {cohorts.loading ? (
          <Loading />
        ) : (cohorts.data?.items || []).length ? (
          <div>
            {cohorts.data.items.map((s) => (
              <SegmentCard key={s.segment_id} s={s} onChanged={() => setSegTick((v) => v + 1)} />
            ))}
          </div>
        ) : (
          <div className="thin py-4 text-center">还没有分群。用下面这张卡片建一个，例如「加购未支付」。</div>
        )}
      </Panel>

      <Panel title="新建分群" note="定义存规则 JSON，成员每次查询现算">
        <SegmentForm onCreated={() => setSegTick((v) => v + 1)} />
      </Panel>

      <Panel title="分档口径" note="实时分档（按事件量），与上面的可复用分群不是一回事">
        <p className="text-[11.5px] leading-[1.9] text-mid">
          高频（人均 30+ 事件）、中频（10 上下）、低频（低于 10）。这套分档每次查询现算，口径随窗口变化，只用于粗看活跃结构；
          要固定口径、可下钻、可看规模变化，用上面的可复用分群——它按规则存定义、按天留规模快照。
        </p>
      </Panel>
    </div>
  );
}

/* --------------------------------------------------------------- 卡点报错 */
function Struggle({ days, tick }) {
  const summary = useApi(`/v1/struggle/summary?days=${days}`, [tick, days]);
  const errors = useApi(`/v1/errors?days=${days}`, [tick, days]);
  const errGroups = useApi(`/v1/errors/groups?days=${days}&limit=12`, [tick, days]);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const per = expanded ? 50 : 10;
  const detail = useApi(
    `/v1/struggle/tags?days=${days}&limit=${per}&offset=${expanded ? page * per : 0}`,
    [tick, days, expanded, page]
  );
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
          <div className="grid grid-cols-[1fr_76px_70px] text-[11px] text-faint pb-2.5 border-b border-line">
            <span>规则</span>
            <span className="text-right">会话数</span>
            <span className="text-right">占全部会话</span>
          </div>
          {summary.data.tags.map((t) => (
            <div key={t.tag_type} className="grid grid-cols-[1fr_76px_70px] items-center py-3 border-b border-lineSoft last:border-0">
              <div className="pr-4">
                <div className="text-[11.5px] mb-2">{t.tag_type}</div>
                <Bar value={t.share} max={summary.data.tags[0].share} tone="risk" />
              </div>
              <span className="num text-right text-[11.5px]">{fmt(t.sessions)}</span>
              <span className="num text-right text-[11px] text-mid">{pct(t.share)}</span>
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
                { label: '页面', key: 'page_id', render: (r) => <span className="font-mono text-[11px] text-ink">{r.page_id}</span> },
                ...(showErrCol
                  ? [{ label: '事件', render: (r) => <span className="font-mono text-[11px] text-mid">{r.event_name}</span> }]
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

      <Panel
        title="报错聚合"
        note={
          errGroups.data
            ? `按错误信息去重，共 ${errGroups.data.unique_messages} 类 · ${fmt(errGroups.data.total_errors)} 次`
            : '按错误信息去重'
        }
      >
        {errGroups.loading ? (
          <Loading />
        ) : (
          <>
            <Table
              cols={[
                {
                  label: '错误信息',
                  render: (r) => (
                    <span className="font-mono text-[11.5px] text-ink" title={r.message}>
                      {r.message}
                    </span>
                  ),
                },
                { label: '事件', render: (r) => <span className="font-mono text-[10.5px] text-faint">{r.event_name}</span>, w: 'w-[140px]' },
                { label: '次数', key: 'count', align: 'right', w: 'w-[76px]' },
                {
                  label: '会话占比',
                  align: 'right',
                  w: 'w-[150px]',
                  render: (r) => (
                    <div className="flex items-center gap-2 justify-end">
                      <span className="w-[64px]">
                        <Bar value={r.share} max={Math.max(...(errGroups.data?.items || []).map((x) => x.share), 1)} tone="risk" height={3} />
                      </span>
                      <span className="num text-[11px] text-mid w-[38px] text-right">{pct(r.share)}</span>
                    </div>
                  ),
                },
                { label: '页面数', key: 'pages', align: 'right', w: 'w-[64px]' },
              ]}
              rows={errGroups.data?.items || []}
              rowKey={(r) => r.message}
            />
            <div className="thin pt-3">
              占比的分母是窗口内全部会话；SDK 上报错误时把异常消息写进 props.message 才能按文案聚合，缺消息的退化为「事件名 · code」。
            </div>
          </>
        )}
      </Panel>

      <Panel title="卡点目标" note="命中最多的页面与元素，按优先级修">
        <div className="grid grid-cols-[110px_1fr_92px_96px_132px] text-[11px] text-faint pb-2.5 border-b border-line">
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
            <span className="font-mono text-[11.5px]">{r.target}</span>
            <span className="num text-right text-[11.5px]">{fmt(r.sessions)}</span>
            <span className="num text-right text-[11px] text-mid">{fmt(r.hits)}</span>
            <span className="pl-4">
              <Bar value={r.sessions} max={summary.data.targets[0]?.sessions || 1} tone="risk" height={3} />
            </span>
          </div>
        ))}
      </Panel>

      <Panel
        title="卡点明细"
        note={detail.data ? `逐条命中记录，窗口内共 ${fmt(detail.data.total)} 条` : '逐条命中记录'}
        right={
          <Button
            active={expanded}
            onClick={() => {
              setExpanded((v) => !v);
              setPage(0);
            }}
          >
            {expanded ? '收起' : '查看全部'}
          </Button>
        }
      >
        {detail.loading ? (
          <Loading />
        ) : (
          <>
            <Table
              cols={[
                { label: '日期', render: (r) => <span className="num text-[11px] text-mid">{r.dt.slice(5)}</span>, w: 'w-[64px]' },
                {
                  label: '会话',
                  render: (r) => (
                    <a
                      href={`/replay?session=${encodeURIComponent(r.session_id)}`}
                      className="font-mono text-[11px] text-mid hover:text-accent underline decoration-dotted underline-offset-[3px]"
                      title="打开这段录制"
                    >
                      {r.session_id}
                    </a>
                  ),
                },
                { label: '规则', render: (r) => <Tag tone={r.tag_type === '报错' ? 'risk' : 'gray'}>{r.tag_type}</Tag>, w: 'w-[96px]' },
                { label: '目标', render: (r) => <span className="font-mono text-[11.5px]">{r.target}</span> },
                { label: '命中', key: 'hits', align: 'right', w: 'w-[64px]' },
              ]}
              rows={detail.data?.items || []}
              rowKey={(r) => r.session_id + r.tag_type + r.target}
            />
            <div className="flex items-center justify-between pt-3">
              <span className="thin">会话可点，直接跳到回放；规则口径见上方「目标」表</span>
              {expanded && (
                <div className="flex items-center gap-1.5">
                  <Button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>
                    上一页
                  </Button>
                  <span className="num text-[11px] text-mid px-1">
                    {page + 1} / {Math.max(1, Math.ceil((detail.data?.total || 0) / per))}
                  </span>
                  <Button
                    onClick={() => setPage((p) => p + 1)}
                    disabled={(page + 1) * per >= (detail.data?.total || 0)}
                  >
                    下一页
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}

/* ----------------------------------------------------------------- 性能 */
function Perf({ days, tick }) {
  const { data, loading, error } = useApi(`/v1/perf/summary?days=${days}`, [tick, days]);
  const slow = useApi(`/v1/perf/slow-vs-conversion?days=${days}`, [tick, days]);
  const pages = useApi(`/v1/perf/pages?days=${days}&threshold=2500`, [tick, days]);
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
        textStyle: { color: themeColor('--ink-1'), fontSize: 12 },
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
            { label: '指标', render: (r) => <span className="font-mono text-[11px]">{r.event_name}</span> },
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

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel
          title="慢会话与转化"
          note={
            slow.data
              ? `按会话首屏耗时分组 · 快 <${slow.data.fast_ms}ms · 慢 ≥${slow.data.slow_ms}ms`
              : '按会话首屏耗时分组'
          }
        >
          {slow.loading ? (
            <Loading />
          ) : (
            <>
              {(() => {
                const rows = slow.data?.items || [];
                const maxRate = Math.max(...rows.map((r) => r.rate), 1);
                return rows.map((r) => (
                  <div key={r.bucket} className="py-3 border-b border-lineSoft last:border-0">
                    <div className="flex items-baseline justify-between mb-2">
                      <span className="text-[12px]">
                        {r.bucket}速会话
                        <span className="thin ml-2">均值 {Math.round(r.avg_load)}ms</span>
                      </span>
                      <span className="num text-[11.5px] text-mid">
                        {fmt(r.sessions)} 会话 · 成交 {fmt(r.converted)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Bar value={r.rate} max={maxRate} height={3} tone={r.bucket === '慢' ? 'risk' : 'accent'} />
                      <span className="num text-[11.5px] w-[52px] text-right shrink-0">{pct(r.rate)}</span>
                    </div>
                  </div>
                ));
              })()}
              <div className="thin pt-3">
                转化 = 该组会话里出现过 order.submit 或 pay.success；跨组可比，因为分母是各组自己的会话数。
              </div>
            </>
          )}
        </Panel>

        <Panel
          title="问题页面排行"
          note={pages.data ? `按「超 ${pages.data.threshold}ms 会话占比」排序` : ''}
        >
          {pages.loading ? (
            <Loading />
          ) : (
            <Table
              cols={[
                { label: '页面', render: (r) => <span className="font-mono text-[11px] text-ink">{r.page_id}</span> },
                { label: '会话', key: 'sessions', align: 'right' },
                { label: '超标会话', key: 'over_sessions', align: 'right' },
                {
                  label: '超标占比',
                  align: 'right',
                  w: 'w-[132px]',
                  render: (r) => (
                    <div className="flex items-center gap-2 justify-end">
                      <span className="w-[52px]">
                        <Bar value={r.over_rate} max={100} height={3} tone={r.over_rate >= 40 ? 'risk' : 'accent'} />
                      </span>
                      <span className="num text-[11px] text-mid w-[38px] text-right">{pct(r.over_rate)}</span>
                    </div>
                  ),
                },
                { label: 'P95', align: 'right', render: (r) => Math.round(r.p95) },
              ]}
              rows={(pages.data?.items || []).slice(0, 8)}
              rowKey={(r) => r.page_id}
            />
          )}
        </Panel>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- 用户细查 */
function Users({ days, tick }) {
  // 支持 ?uid=xxx 直接定位（从分群成员、卡点清单跳过来时用）
  const start = new URLSearchParams(window.location.search).get('uid') || 'u_1512';
  const [input, setInput] = useState(start);
  const [uid, setUid] = useState(start);
  const { data, loading, error } = useApi(
    uid ? `/v1/users/${uid}?days=${days}` : `/v1/users/_none?days=${days}`,
    [uid, tick, days]
  );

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
              className="h-[30px] w-[240px] pl-8 pr-3 border border-line rounded-md bg-white font-mono text-[11.5px] placeholder:text-faint shadow-card outline-none transition-all duration-150 focus:border-accent/45 focus:ring-[3px] focus:ring-accent/10"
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
              className="h-7 px-2 rounded-[5px] border border-line bg-white font-mono text-[11px] text-mid shadow-card transition-colors hover:text-accent hover:border-accent/40"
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
            <Stat label="首次出现" value={<span className="num text-[18px]">{shortTime(data.first_seen)}</span>} foot={`平台 ${data.platform}`} />
            <Stat label="最近活跃" value={<span className="num text-[18px]">{shortTime(data.last_seen)}</span>} foot={`渠道 ${data.channel}`} />
          </div>

          <Panel
            title="用户属性"
            note={`uid ${data.uid}`}
            right={
              data.last_session?.session_id ? (
                <a
                  href={`/replay?session=${encodeURIComponent(data.last_session.session_id)}`}
                  className="h-[26px] inline-flex items-center px-2.5 rounded-md border border-line bg-white text-[11px] text-ink transition-colors hover:border-accent/45 hover:text-accent"
                >
                  查看最近一次回放
                </a>
              ) : null
            }
          >
            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3">
              {[
                ['user_id', data.user_id || '—'],
                ['匿名设备号', data.anon_id || '—'],
                ['平台', data.platform || '—'],
                ['渠道', data.channel || '—'],
                ['首次出现', shortTime(data.first_seen)],
                ['最近活跃', shortTime(data.last_seen)],
                ['访问页面', `${(data.pages || []).length} 个`],
                ['会话数', fmt(data.sessions)],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <div className="label">{k}</div>
                  <div className="font-mono text-[11.5px] text-ink truncate mt-[3px]">{v}</div>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 flex-wrap pt-3 mt-3 border-t border-lineSoft">
              <span className="label">所属分群</span>
              {(data.segments || []).length ? (
                data.segments.map((s) => (
                  <Tag key={s.segment_id} tone="accent">
                    {s.name}
                  </Tag>
                ))
              ) : (
                <span className="thin">未落入任何已定义分群</span>
              )}
            </div>
          </Panel>

          <Panel
            title="最近一次会话时间线"
            note={
              data.last_session?.session_id
                ? `${data.last_session.session_id} · ${data.last_session.events.length} 步${
                    data.last_session.struggle.length ? ` · 卡点 ${data.last_session.struggle.length} 处` : ''
                  }`
                : '暂无会话'
            }
            right={
              data.last_session?.session_id ? (
                <a
                  href={`/replay?session=${encodeURIComponent(data.last_session.session_id)}`}
                  className="h-[26px] inline-flex items-center px-2.5 rounded-md border border-line bg-white text-[11px] text-ink transition-colors hover:border-accent/45 hover:text-accent"
                >
                  打开回放
                </a>
              ) : null
            }
          >
            <div className="max-h-[380px] overflow-auto pr-1">
              {(data.last_session?.events || []).map((ev, i) => (
                <div key={i} className="grid grid-cols-[44px_1fr] gap-3 py-[5px] border-b border-lineSoft last:border-0">
                  <span className="num text-[10.5px] text-faint">{hhmm(ev.event_time)}</span>
                  <div>
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-mono text-[11px]">{ev.event_name}</span>
                      {ev.element_id && <span className="thin">@{ev.element_id}</span>}
                      {(ev.marks || []).map((m) => (
                        <Tag key={m} tone="risk">
                          {m}
                        </Tag>
                      ))}
                    </div>
                    <div className="font-mono text-[10.5px] text-faint truncate">{ev.page_id}</div>
                  </div>
                </div>
              ))}
              {!(data.last_session?.events || []).length && <div className="thin py-4 text-center">这一趟没有事件</div>}
            </div>
            {(data.last_session?.struggle || []).length > 0 && (
              <div className="thin pt-3">
                卡点标记来自卡点规则：{(data.last_session.struggle || []).map((s) => `${s.tag_type}·${s.target}×${s.hits}`).join('、')}
              </div>
            )}
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.2fr] gap-4">
            <Panel title="行为偏好" note="按事件次数">
              {(data.event_pref || []).map((e) => (
                <div key={e.event_name} className="py-[6px] border-b border-lineSoft last:border-0">
                  <div className="flex items-baseline justify-between mb-[5px]">
                    <span className="font-mono text-[11px]">{e.event_name}</span>
                    <span className="num text-[11.5px] text-mid">{e.count}</span>
                  </div>
                  <Bar value={e.count} max={data.event_pref[0]?.count || 1} height={2} />
                </div>
              ))}
            </Panel>

            <Panel title="会话记录" note="最近 6 个会话，可点开回放">
              {(data.recent_sessions || []).map((s) => (
                <div key={s.session_id} className="py-[7px] border-b border-lineSoft last:border-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <a
                      href={`/replay?session=${encodeURIComponent(s.session_id)}`}
                      className="font-mono text-[11px] text-ink truncate hover:text-accent underline decoration-dotted underline-offset-[3px]"
                    >
                      {s.session_id}
                    </a>
                    <span className="num text-[11px] text-mid shrink-0">{fmt(s.event_count)} 事件</span>
                  </div>
                  <div className="thin mt-[4px]">
                    {shortTime(s.started_at)} · {s.platform}
                  </div>
                </div>
              ))}
              {!(data.recent_sessions || []).length && <div className="thin py-4 text-center">窗口内没有会话</div>}
            </Panel>
          </div>

          <Panel title="最近事件" note={`uid ${data.uid}`}>
            <div className="max-h-[300px] overflow-auto pr-1">
              {(data.recent_events || []).map((ev, i) => (
                <div key={i} className="grid grid-cols-[44px_1fr] gap-3 py-[5px] border-b border-lineSoft last:border-0">
                  <span className="num text-[10.5px] text-faint">{hhmm(ev.event_time)}</span>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-[11px]">{ev.event_name}</span>
                      {ev.element_id && <span className="thin">@{ev.element_id}</span>}
                    </div>
                    <div className="font-mono text-[10.5px] text-faint truncate">
                      {ev.page_id} · {ev.props}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
