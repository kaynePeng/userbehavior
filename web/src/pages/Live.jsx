import { useMemo, useEffect, useState } from 'react';
import { useApi, fmt, pct, hhmm, shortTime, dropPartialDay } from '../api';
import { Panel, Stat, Table, Bar, Loading, ErrorBox, Chart, axisStyle, legendStyle, Tag, themeColor, IconUsers, IconBolt, IconChat, IconTarget } from '../ui';

// 默认漏斗口径；步骤可在页面上增删，改完立即按新口径取数
const FUNNEL_DEFAULT = ['item.view', 'cart.add', 'checkout.start', 'order.submit', 'pay.success'];

export default function Live({ days, tick }) {
  const overview = useApi(`/v1/events/overview?days=${days}`, [tick, days]);
  const trend = useApi(`/v1/events/trend?days=${days}`, [tick, days]);
  const [steps, setSteps] = useState(FUNNEL_DEFAULT);
  const stepsParam = steps.join(',');
  const funnel = useApi(`/v1/funnel?steps=${stepsParam}&days=${days}&group_by=channel`, [tick, days, stepsParam]);
  const sessions = useApi(`/v1/sessions/recent?days=${days}&limit=12`, [tick, days]);
  const channels = useApi(`/v1/events/query?days=${days}&group_by=channel&limit=8`, [tick, days]);

  // 实时流单独轮询，不跟着看板的刷新按钮走
  const [streamTick, setStreamTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setStreamTick((n) => n + 1), 10000);
    return () => clearInterval(t);
  }, []);
  const stream = useApi('/v1/events/recent?limit=8', [streamTick]);

  const [sel, setSel] = useState(null);
  const timeline = useApi(sel ? `/v1/sessions/${sel}/timeline` : `/v1/sessions/none/timeline`, [sel]);

  const trendOption = useMemo(() => {
    const pts = dropPartialDay(trend.data?.points);
    const kfmt = (v) => Number(v).toLocaleString('en-US');
    // 右轴（用户量）区间很窄，交给 ECharts 自动分档会出 1,193/1,194 这种不等距标签，自己算个整数步长
    const users = pts.map((p) => p.users);
    const uSpan = Math.max(1, (Math.max(...users) || 1) - (Math.min(...users) || 0));
    const uStep = Math.max(1, Math.round(uSpan / 3));
    const uMin = Math.floor((Math.min(...users) || 0) / uStep) * uStep;
    const uMax = Math.ceil((Math.max(...users) || 1) / uStep) * uStep;
    return {
      grid: { left: 48, right: 48, top: 28, bottom: 22 },
      legend: { right: 4, top: 0, itemWidth: 12, itemHeight: 2, itemGap: 16, icon: 'rect', textStyle: { color: themeColor('--ink-2'), fontSize: 12 } },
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
        data: pts.map((p) => p.dt.slice(5)),
        boundaryGap: false,
        ...axisStyle,
      },
      yAxis: [
        {
          type: 'value',
          scale: true,
          ...axisStyle,
          splitLine: { show: true, lineStyle: { color: themeColor('--border', 0.08), type: 'dashed' } },
          axisLabel: { ...axisStyle.axisLabel, formatter: kfmt },
        },
        {
          type: 'value',
          min: uMin,
          max: uMax,
          interval: uStep,
          ...axisStyle,
          axisLine: { show: false },
          splitLine: { show: false },
          axisLabel: { color: themeColor('--ink-3', 0.8), fontSize: 12, formatter: kfmt },
        },
      ],
      series: [
        {
          name: '行为事件',
          type: 'line',
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 4,
          showSymbol: false,
          data: pts.map((p) => p.events),
          lineStyle: { width: 1.8, color: themeColor('--accent') },
          itemStyle: { color: themeColor('--accent'), borderColor: '#fff', borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: themeColor('--accent', 0.18) },
                { offset: 1, color: themeColor('--accent', 0) },
              ],
            },
          },
          emphasis: { focus: 'series' },
        },
        {
          name: '活跃用户',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.3,
          symbol: 'circle',
          symbolSize: 3.5,
          showSymbol: false,
          data: pts.map((p) => p.users),
          lineStyle: { width: 1.6, color: themeColor('--accent-2'), type: 'dashed' },
          itemStyle: { color: themeColor('--accent-2') },
        },
      ],
    };
  }, [trend.data]);

  if (overview.error) return <ErrorBox msg={overview.error} />;

  return (
    <div className="space-y-4">
      {/* KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-[14px]">
        <Stat
          label="活跃用户"
          icon={<IconUsers />}
          value={overview.data ? fmt(overview.data.users) : '…'}
          foot="去重口径：user_id 优先，缺省取匿名设备号"
        />
        <Stat
          label="行为事件"
          icon={<IconBolt />}
          value={overview.data ? fmt(overview.data.events) : '…'}
          foot={overview.data ? `人均 ${overview.data.events_per_user} 次` : '—'}
        />
        <Stat
          label="会话数"
          icon={<IconChat />}
          value={overview.data ? fmt(overview.data.sessions) : '…'}
          foot="按 session_id 去重，30 分钟切分"
        />
        <Stat
          label="整体转化率"
          icon={<IconTarget />}
          value={funnel.data ? pct(funnel.data.steps?.[funnel.data.steps.length - 1]?.overall_rate) : '…'}
          foot="商品详情 → 支付成功，严格顺序"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.58fr_1fr] gap-[14px]">
        <Panel title="事件与用户走势" note="按天 · 双轴：事件量 / 去重用户">
          {trend.loading ? <Loading /> : <Chart option={trendOption} height={224} />}
        </Panel>

        <Panel title="转化漏斗" note="严格顺序，首次触达 · 步骤可增删">
          {funnel.loading || !funnel.data ? (
            <Loading />
          ) : (
            <div className="pt-1">
              <div className="flex flex-wrap items-center gap-1.5 pb-2.5 mb-1 border-b border-line">
                {steps.map((s, i) => (
                  <span
                    key={`${s}-${i}`}
                    className="inline-flex items-center gap-1 h-[22px] px-1.5 rounded-[5px] border border-line bg-white font-mono text-[10.5px] text-ink"
                  >
                    <span className="text-faint num">{i + 1}</span>
                    {s}
                    {steps.length > 2 && (
                      <button
                        type="button"
                        title="移除这一步"
                        onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                        className="text-faint hover:text-down transition-colors"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                {steps.length < 8 && (
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setSteps([...steps, e.target.value]);
                    }}
                    className="h-[22px] px-1 rounded-[5px] border border-dashed border-line bg-white text-[10.5px] text-mid outline-none"
                  >
                    <option value="">+ 加一步</option>
                    {(overview.data?.top_events || [])
                      .filter((e) => !steps.includes(e.event_name))
                      .map((e) => (
                        <option key={e.event_name} value={e.event_name}>
                          {e.event_name}
                        </option>
                      ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setSteps(FUNNEL_DEFAULT)}
                  className="ml-auto text-[10.5px] text-faint hover:text-accent transition-colors"
                >
                  恢复默认
                </button>
              </div>
              {funnel.data.steps.map((s, i) => {
                const max = funnel.data.steps[0]?.users || 1;
                return (
                  <div key={`${s.event_name}-${i}`} className="grid grid-cols-[1fr_64px_72px] items-center py-[7px] border-b border-lineSoft last:border-0">
                    <div className="pr-3">
                      <div className="flex items-baseline justify-between mb-[5px]">
                        <span className="font-mono text-[11px]">{s.event_name}</span>
                      </div>
                      <Bar value={s.users} max={max} height={5} />
                    </div>
                    <span className="text-right num text-[11.5px]">{fmt(s.users)}</span>
                    <span className={`text-right num text-[11px] ${i === 0 ? 'text-faint' : 'text-mid'}`}>
                      {i === 0 ? '—' : pct(s.step_rate)}
                    </span>
                  </div>
                );
              })}
              <div className="thin pt-2">
                整体 {pct(funnel.data.steps[funnel.data.steps.length - 1]?.overall_rate)} · 入口 {fmt(funnel.data.enter_users)} 人
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* 分渠道转化对比：每个渠道各跑一遍同一漏斗 */}
      <Panel title="分渠道转化对比" note="同一口径下的横向比较；跨渠道用户会在各组各算一次">
        {funnel.loading || !funnel.data?.groups ? (
          <Loading />
        ) : funnel.data.groups.length === 0 ? (
          <div className="thin py-2">当前窗口内没有可对比的渠道。</div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[640px]">
              <div
                className="grid text-[10.5px] text-faint pb-2 border-b border-line items-end"
                style={{ gridTemplateColumns: `96px 66px 66px repeat(${steps.length}, minmax(72px, 1fr))` }}
              >
                <span>渠道</span>
                <span className="text-right pr-2">会话</span>
                <span className="text-right pr-2">入口</span>
                {steps.map((s, i) => (
                  <span key={`${s}-${i}`} className="text-right pr-2 font-mono truncate" title={s}>
                    {i + 1}. {s}
                  </span>
                ))}
              </div>
              {funnel.data.groups.map((g) => (
                <div
                  key={g.name}
                  className="grid items-center py-[8px] border-b border-lineSoft last:border-0"
                  style={{ gridTemplateColumns: `96px 66px 66px repeat(${steps.length}, minmax(72px, 1fr))` }}
                >
                  <span className="text-[11.5px] truncate" title={g.name}>
                    {g.name}
                  </span>
                  <span className="text-right pr-2 num text-[11px] text-mid">{fmt(g.sessions)}</span>
                  <span className="text-right pr-2 num text-[11px] text-mid">{fmt(g.enter_users)}</span>
                  {steps.map((s, i) => {
                    const st = g.steps[i];
                    const v = st?.overall_rate;
                    const isLast = i === steps.length - 1;
                    return (
                      <span
                        key={`${s}-${i}`}
                        className={`text-right pr-2 num text-[11px] ${isLast ? 'text-ink font-semibold' : 'text-mid'}`}
                      >
                        {v == null ? '—' : pct(v)}
                      </span>
                    );
                  })}
                </div>
              ))}
              <div className="thin pt-2">
                转化率按各渠道入口人数算，最后一列是渠道整体转化；渠道取会话数最多的前 6 个。
              </div>
            </div>
          </div>
        )}
      </Panel>

      {/* 实时流 + 渠道结构 */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.58fr_1fr] gap-[14px]">
        <Panel
          title="实时事件流"
          note="最近 8 条 · 每 10 秒自动刷新"
          right={<Tag tone="accent">实时</Tag>}
        >
          {stream.loading ? (
            <Loading />
          ) : (stream.data?.items || []).length === 0 ? (
            <div className="thin py-2">还没有上报事件。接入 SDK 后这里会自动滚。</div>
          ) : (
            <div>
              {(stream.data?.items || []).map((ev, i) => (
                <div
                  key={`${ev.session_id}-${i}`}
                  className="grid grid-cols-[42px_1fr] gap-3 py-[5px] border-b border-lineSoft last:border-0"
                >
                  <span className="num text-[10.5px] text-faint pt-[1px]">{hhmm(ev.event_time)}</span>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-[11px] text-ink">{ev.event_name}</span>
                      {ev.platform && <Tag tone="gray">{ev.platform}</Tag>}
                      <span className="font-mono text-[10px] text-faint ml-auto truncate">{ev.uid || '匿名'}</span>
                    </div>
                    <div className="font-mono text-[10px] text-faint truncate">
                      {ev.page_id || '—'}
                      {ev.channel ? ` · ${ev.channel}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="渠道结构" note={`按会话数 · ${days} 天窗口`}>
          {channels.loading || !channels.data ? (
            <Loading />
          ) : channels.data.breakdown.length === 0 ? (
            <div className="thin py-2">当前窗口内没有渠道数据。</div>
          ) : (
            <div>
              {channels.data.breakdown.map((c) => (
                <div key={c.value} className="py-[6px] border-b border-lineSoft last:border-0">
                  <div className="flex items-baseline justify-between mb-[5px]">
                    <span className="text-[11.5px] truncate" title={c.value}>
                      {c.value}
                    </span>
                    <span className="num text-[11px] text-mid shrink-0">
                      {fmt(c.sessions)} · {pct((c.sessions / (channels.data.totals.sessions || 1)) * 100)}
                    </span>
                  </div>
                  <Bar value={c.sessions} max={channels.data.breakdown[0]?.sessions || 1} height={3} />
                </div>
              ))}
              <div className="thin pt-2">共 {fmt(channels.data.totals.sessions)} 会话 · {channels.data.breakdown.length} 个渠道</div>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.58fr_1fr] gap-[14px]">
        <Panel title="最近会话" note="点一行看事件时间轴">
          {sessions.loading ? (
            <Loading />
          ) : (
            <Table
              cols={[
                { label: '会话', key: 'session_id', mono: true, render: (r) => <span className="font-mono text-[11px]">{r.session_id}</span> },
                { label: '用户', key: 'uid', mono: true, render: (r) => <span className="font-mono text-[11px] text-mid">{r.uid}</span> },
                { label: '事件', key: 'event_count', align: 'right' },
                { label: '端', key: 'platform', align: 'center', render: (r) => <Tag tone="gray">{r.platform}</Tag> },
                { label: '开始', key: 'started_at', align: 'right', render: (r) => <span className="num">{shortTime(r.started_at)}</span> },
              ]}
              rows={sessions.data?.items || []}
              rowKey={(r) => r.session_id}
              activeKey={sel}
              onRowClick={(r) => setSel(sel === r.session_id ? null : r.session_id)}
            />
          )}
        </Panel>

        <Panel title="高频事件" note="含性能与报错事件">
          {overview.loading ? (
            <Loading />
          ) : (
            <div>
              {(overview.data?.top_events || []).slice(0, 8).map((e) => {
                const max = overview.data.top_events[0]?.events || 1;
                return (
                  <div key={e.event_name} className="py-[4px] border-b border-lineSoft last:border-0">
                    <div className="flex items-baseline justify-between mb-[3px]">
                      <span className="font-mono text-[11px] text-ink">{e.event_name}</span>
                      <span className="num text-[11.5px] text-mid">{fmt(e.events)}</span>
                    </div>
                    <Bar value={e.events} max={max} height={4} />
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      {sel && (
        <Panel
          title="会话时间轴"
          note={sel}
          right={
            <button className="text-accent hover:underline" onClick={() => setSel(null)}>
              收起
            </button>
          }
        >
          {timeline.loading ? (
            <Loading />
          ) : (
            <div className="relative pl-1">
              {(timeline.data?.events || []).map((ev, i) => (
                <div key={i} className="grid grid-cols-[56px_18px_1fr] gap-2 items-start">
                  <span className="num text-[11px] text-faint pt-[2px]">{hhmm(ev.event_time)}</span>
                  <span className="relative flex justify-center pt-[5px]">
                    <span className={`w-[5px] h-[5px] rounded-full ${i === 0 ? 'bg-accent' : 'bg-ink-3/35'}`} />
                    <span className="absolute top-[13px] bottom-[-6px] w-px bg-lineSoft" />
                  </span>
                  <div className="pb-3">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-[11.5px]">{ev.event_name}</span>
                      {ev.element_id && <span className="thin">@{ev.element_id}</span>}
                      <span className="thin ml-auto">{ev.page_id}</span>
                    </div>
                    {ev.props && ev.props !== '{}' && (
                      <div className="font-mono text-[10.5px] text-faint mt-[2px] truncate">{ev.props}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
