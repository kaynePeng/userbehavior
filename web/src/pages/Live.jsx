import { useMemo, useState } from 'react';
import { useApi, fmt, pct, hhmm, shortTime, dropPartialDay } from '../api';
import { Panel, Stat, Table, Bar, Loading, ErrorBox, Chart, axisStyle, legendStyle, Tag, themeColor, IconUsers, IconBolt, IconChat, IconTarget } from '../ui';

const FUNNEL_STEPS = 'item.view,cart.add,checkout.start,order.submit,pay.success';

export default function Live({ days, tick }) {
  const overview = useApi(`/v1/events/overview?days=${days}`, [tick, days]);
  const trend = useApi(`/v1/events/trend?days=${days}`, [tick, days]);
  const funnel = useApi(`/v1/funnel?steps=${FUNNEL_STEPS}&days=${days}`, [tick, days]);
  const sessions = useApi(`/v1/sessions/recent?days=${days}&limit=12`, [tick, days]);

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
      legend: { right: 4, top: 0, itemWidth: 12, itemHeight: 2, itemGap: 16, icon: 'rect', textStyle: { color: themeColor('--ink-2'), fontSize: 10.5 } },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#FFFFFF',
        borderColor: themeColor('--border', 0.22),
        borderWidth: 1,
        padding: [7, 10],
        textStyle: { color: themeColor('--ink-1'), fontSize: 11.5 },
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
          axisLabel: { color: themeColor('--ink-3', 0.8), fontSize: 11, formatter: kfmt },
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

        <Panel title="转化漏斗" note="严格顺序，首次触达">
          {funnel.loading || !funnel.data ? (
            <Loading />
          ) : (
            <div className="pt-1">
              <div className="grid grid-cols-[1fr_64px_72px] text-[9.5px] text-faint pb-1.5 border-b border-line">
                <span>步骤</span>
                <span className="text-right">人数</span>
                <span className="text-right">较上一步</span>
              </div>
              {funnel.data.steps.map((s, i) => {
                const max = funnel.data.steps[0]?.users || 1;
                return (
                  <div key={s.event_name} className="grid grid-cols-[1fr_64px_72px] items-center py-[7px] border-b border-lineSoft last:border-0">
                    <div className="pr-3">
                      <div className="flex items-baseline justify-between mb-[5px]">
                        <span className="font-mono text-[10px]">{s.event_name}</span>
                      </div>
                      <Bar value={s.users} max={max} height={5} />
                    </div>
                    <span className="text-right num text-[10.5px]">{fmt(s.users)}</span>
                    <span className={`text-right num text-[10px] ${i === 0 ? 'text-faint' : 'text-mid'}`}>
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

      <div className="grid grid-cols-1 xl:grid-cols-[1.58fr_1fr] gap-[14px]">
        <Panel title="最近会话" note="点一行看事件时间轴">
          {sessions.loading ? (
            <Loading />
          ) : (
            <Table
              cols={[
                { label: '会话', key: 'session_id', mono: true, render: (r) => <span className="font-mono text-[10px]">{r.session_id}</span> },
                { label: '用户', key: 'uid', mono: true, render: (r) => <span className="font-mono text-[10px] text-mid">{r.uid}</span> },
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
                      <span className="font-mono text-[10px] text-ink">{e.event_name}</span>
                      <span className="num text-[10.5px] text-mid">{fmt(e.events)}</span>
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
                  <span className="num text-[10px] text-faint pt-[2px]">{hhmm(ev.event_time)}</span>
                  <span className="relative flex justify-center pt-[5px]">
                    <span className={`w-[5px] h-[5px] rounded-full ${i === 0 ? 'bg-accent' : 'bg-ink-3/35'}`} />
                    <span className="absolute top-[13px] bottom-[-6px] w-px bg-lineSoft" />
                  </span>
                  <div className="pb-3">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-[10.5px]">{ev.event_name}</span>
                      {ev.element_id && <span className="thin">@{ev.element_id}</span>}
                      <span className="thin ml-auto">{ev.page_id}</span>
                    </div>
                    {ev.props && ev.props !== '{}' && (
                      <div className="font-mono text-[9.5px] text-faint mt-[2px] truncate">{ev.props}</div>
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
