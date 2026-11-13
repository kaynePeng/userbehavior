/** @type {import('tailwindcss').Config} */
const cssVar = (name, fallback) => `rgb(var(${name}) / <alpha-value>)`;
// 描边只存 RGB 通道，透明度在这里定死 —— 否则 border-line 会按 100% 渲染成近黑硬边
const lineVar = (name, fallback, alpha) => `rgb(var(${name}, ${fallback}) / ${alpha})`;

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        canvas: cssVar('--bg', '230 238 233'),
        panel: cssVar('--panel', '255 255 255'),
        panel2: cssVar('--panel-2', '241 245 241'),
        line: lineVar('--border', '24 60 48', 0.12),
        lineSoft: lineVar('--border', '24 60 48', 0.06),
        track: cssVar('--track', '241 245 241'),
        ink: cssVar('--ink-1', '27 46 38'),
        mid: cssVar('--ink-2', '63 86 75'),
        faint: cssVar('--ink-3', '115 136 125'),
        accent: cssVar('--accent', '31 168 130'),
        accentDeep: cssVar('--accent-deep', '14 122 99'),
        accentSoft: cssVar('--accent-soft', '31 168 130'),
        accent2: cssVar('--accent-2', '63 116 230'),
        up: cssVar('--up', '31 160 106'),
        risk: cssVar('--down', '224 92 120'),
        warn: cssVar('--warn', '217 138 38'),
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '"PingFang SC"', '"Microsoft YaHei UI"', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"Cascadia Mono"', '"SF Mono"', 'Consolas', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        panel: '14px',
        sm: '6px',
        md: '8px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(15,26,22,0.04), 0 1px 1px rgba(15,26,22,0.03)',
        lift: '0 2px 6px rgba(15,26,22,0.08), 0 1px 2px rgba(15,26,22,0.05)',
        inset: 'inset 0 1px 2px rgba(15,26,22,0.06)',
      },
    },
  },
  plugins: [],
};
