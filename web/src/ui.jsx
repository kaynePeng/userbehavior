import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, SankeyChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, AxisPointerComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmt } from './api';

// 只装用得到的模块：全量 echarts 会多带地图/3D/关系图等，产物从 ~1.2MB 掉到 ~0.66MB
echarts.use([LineChart, SankeyChart, GridComponent, TooltipComponent, LegendComponent, AxisPointerComponent, CanvasRenderer]);

/* ---------- 主题色读取 ----------
   :root 里存的是 "R G B" 通道；Tailwind 类名由框架拼 alpha，
   但 ECharts / 画布渲染拿不到 var()，必须在这里解析成真实颜色。
   后续换肤仍只改 index.css 的 :root，这里自动跟随。 */
const cached = {};
function readVar(name) {
  if (cached[name]) return cached[name];
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  cached[name] = raw;
  return raw;
}

/** 取主题变量为 rgb() 颜色；alpha 0~1。 */
export function themeColor(name, alpha) {
  const [r, g, b] = readVar(name).split(/\s+/).map((v) => Number(v));
  if ([r, g, b].some(Number.isNaN)) return '#1FA882';
  return alpha == null ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/* ---------- 面板 ---------- */
export function Panel({ title, note, right, className = '', bodyClass = '', children }) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <header className="flex items-baseline gap-2.5 px-4 pt-[13px]">
          <h2 className="text-[13.5px] font-semibold tracking-[0.01em]">{title}</h2>
          {note && <span className="thin text-[11px]">{note}</span>}
          {right && <div className="ml-auto flex items-center gap-2 text-[11px] text-mid">{right}</div>}
        </header>
      )}
      <div className={`px-4 pb-3 pt-[10px] ${bodyClass}`}>{children}</div>
    </section>
  );
}

/* ---------- 大数字 ---------- */
export function Stat({ label, value, unit, foot, icon, delta, deltaTone = 'up' }) {
  return (
    <div className="panel relative px-[18px] py-[11px] overflow-hidden">
      {icon && <span className="absolute left-0 top-[12px] bottom-[12px] w-[3px] rounded-[3px] bg-accent opacity-85" />}
      <div className="label mb-[7px] flex items-center gap-[6px] text-[11.5px]">
        {icon && <span className="text-accent [&>svg]:w-[13px] [&>svg]:h-[13px]">{icon}</span>}
        {label}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="num text-[28px] font-bold leading-[1.15] tracking-[-0.02em]">{value}</span>
        {unit && <span className="text-[11px] text-mid">{unit}</span>}
        {delta && <span className={`num text-[10.5px] font-semibold ml-1.5 ${deltaTone === 'down' ? 'text-risk' : 'text-up'}`}>{delta}</span>}
      </div>
      {foot && <div className="thin mt-[5px] text-[11px]">{foot}</div>}
    </div>
  );
}

/* ---------- 横向细条：用宽度表达比例，不用大面积色块 ---------- */
export function Bar({ value, max, tone = 'accent', height = 4 }) {
  const w = max > 0 ? Math.max(0.5, (value / max) * 100) : 0;
  const color = tone === 'risk' ? 'bg-risk' : tone === 'warn' ? 'bg-warn' : 'bg-accent';
  return (
    <div className="w-full bg-track rounded-full overflow-hidden" style={{ height }}>
      <div
        className={`${color} rounded-full transition-[width] duration-500 ease-out`}
        style={{ width: `${w}%`, height }}
      />
    </div>
  );
}

/* ---------- 表格：只要 hairline + 行高，不要边框网格 ---------- */
export function THead({ cols }) {
  return (
    <thead>
      <tr className="border-b border-line">
        {cols.map((c, i) => (
          <th
            key={i}
            className={`text-[11.5px] font-medium text-faint pb-2 pt-1 ${c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'} ${c.w || ''}`}
          >
            {c.label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

export function TBody({ cols, rows, onRowClick, activeKey, rowKey }) {
  if (!rows || rows.length === 0) {
    return (
      <tbody>
        <tr>
          <td colSpan={cols.length} className="py-10 text-center text-faint text-[13px]">
            这个窗口内没有数据
          </td>
        </tr>
      </tbody>
    );
  }
  return (
    <tbody>
      {rows.map((r, ri) => (
        <tr
          key={rowKey ? rowKey(r) : ri}
          onClick={onRowClick ? () => onRowClick(r) : undefined}
          className={`border-b border-lineSoft last:border-0 transition-colors ${onRowClick ? 'cursor-pointer hover:bg-panel2' : 'hover:bg-panel2/60'} ${
            activeKey && rowKey && activeKey === rowKey(r) ? 'bg-accentSoft/40' : ''
          }`}
        >
          {cols.map((c, ci) => (
            <td
              key={ci}
              className={`py-[6px] text-[12px] ${c.align === 'right' ? 'text-right num' : c.align === 'center' ? 'text-center' : ''} ${
                c.mono ? 'font-mono text-[11.5px]' : ''
              } ${c.cls || ''}`}
            >
              {c.render
                ? c.render(r)
                : typeof r[c.key] === 'number' && Number.isInteger(r[c.key])
                  ? r[c.key].toLocaleString('en-US')
                  : r[c.key]}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export function Table({ cols, rows, ...rest }) {
  return (
    <table className="w-full border-collapse">
      <THead cols={cols} />
      <TBody cols={cols} rows={rows} {...rest} />
    </table>
  );
}

/* ---------- 按钮 / 分段选择 ---------- */
export function Button({ active, variant, children, className = '', ...props }) {
  const style = active || variant === 'primary'
    ? 'bg-accent text-white border-accent shadow-[0_1px_2px_rgba(31,168,130,0.24)] hover:bg-accentDeep hover:border-accentDeep'
    : 'bg-white text-ink border-line shadow-card hover:border-ink/25 hover:shadow-lift';
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md border text-[13.5px] font-medium tracking-[-0.005em] transition-all duration-150 active:translate-y-[0.5px] disabled:opacity-45 disabled:hover:shadow-card ${style} ${className}`}
    >
      {children}
    </button>
  );
}

/* 图标按钮：只放一个图标，hover 有轻反馈 */
export function IconButton({ children, className = '', ...props }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center h-[29px] w-[29px] rounded-[8px] border border-line bg-white text-mid shadow-card transition-all duration-150 hover:text-ink hover:border-ink/25 hover:shadow-lift active:translate-y-[0.5px] ${className}`}
    >
      {children}
    </button>
  );
}

export function IconRefresh() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-3.2-6.9" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

/* KPI 指标图标：统一 15px、currentColor、线性 */
export function IconUsers() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 19v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 19v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
export function IconBolt() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" />
    </svg>
  );
}
export function IconChat() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}
export function IconTarget() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

/* 分段选择：灰槽 + 白色滑块，比并排描边按钮轻 */
export function Seg({ value, options, onChange }) {
  return (
    <div className="inline-flex items-center p-[3px] rounded-[7px] bg-ink/[0.06]">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={`h-[24px] px-3 rounded-[5px] text-[11.5px] transition-all duration-150 ${
              on
                ? 'bg-white text-ink font-semibold shadow-[0_1px_2px_rgba(27,46,38,0.09)]'
                : 'text-faint hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 页签 ---------- */
export function Tabs({ items, value, onChange }) {
  return (
    <div className="flex items-center gap-7 border-b border-line">
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            onClick={() => onChange(it.value)}
            className={`relative -mb-px pb-2.5 pt-1 text-[13.5px] transition-colors ${
              on ? 'text-ink font-semibold' : 'text-mid hover:text-ink'
            }`}
          >
            {it.label}
            <span className={`absolute left-0 right-0 bottom-0 h-[2px] rounded-full ${on ? 'bg-accent' : 'bg-transparent'}`} />
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 空 / 载入 ---------- */
export function Loading({ text = '取数中…' }) {
  return (
    <div className="py-6 space-y-3">
      {[92, 74, 58].map((w, i) => (
        <div key={i} className="skeleton h-3" style={{ width: `${w}%`, animationDelay: `${i * 0.12}s` }} />
      ))}
      <div className="text-faint text-[12.5px] pt-1">{text}</div>
    </div>
  );
}

export function ErrorBox({ msg }) {
  return (
    <div className="py-8 text-center">
      <div className="text-risk text-[13.5px]">接口没取到数据：{msg}</div>
      <div className="thin mt-1">确认 API 在 8100 上跑着（.\run-local.ps1）</div>
    </div>
  );
}

/* ---------- 小标签 ---------- */
export function Tag({ tone = 'accent', children }) {
  const map = {
    accent: 'text-accent bg-accentSoft/12',
    risk: 'text-risk bg-risk/12',
    warn: 'text-warn bg-warn/12',
    gray: 'text-mid bg-panel2',
  };
  return (
    <span className={`inline-flex items-center h-[18px] px-2 text-[10.5px] leading-none rounded-[4px] ${map[tone]}`}>
      {children}
    </span>
  );
}

/* ---------- ECharts 包装 ---------- */
export function Chart({ option, height = 240, className = '' }) {
  const el = useRef(null);
  const inst = useRef(null);

  useEffect(() => {
    if (!el.current) return;
    inst.current = echarts.init(el.current, null, { renderer: 'canvas' });
    el.current._chart = inst.current;
    window.__chart = inst.current;
    const onResize = () => inst.current && inst.current.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (inst.current) {
        inst.current.dispose();
        inst.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (inst.current && option) {
      // animation:false —— 卡片轮询会反复 setOption，动画重来会让折线一直停在起点
      inst.current.setOption({ ...option, animation: false }, true);
      inst.current.resize();
    }
  }, [option]);

  return <div ref={el} className={className} style={{ height }} />;
}

/* 统一坐标轴风格：只留基线，网格线极淡 */
export const axisStyle = {
  axisLine: { lineStyle: { color: themeColor('--border', 0.22) } },
  axisTick: { show: false },
  axisLabel: { color: themeColor('--ink-3'), fontSize: 11 },
  splitLine: { show: false },
};

export function legendStyle() {
  return {
    top: 0,
    right: 0,
    // 细横线图例（设计稿口径）：不是方块
    itemWidth: 12,
    itemHeight: 2,
    itemGap: 16,
    textStyle: { color: themeColor('--ink-2'), fontSize: 11 },
    icon: 'rect',
  };
}

export { fmt };
