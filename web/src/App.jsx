import { useEffect, useState } from 'react';
import { Seg, IconButton, IconRefresh } from './ui';
import { resolveBase, getBase, authMe, authLogout } from './api';
import Live from './pages/Live';
import Insight from './pages/Insight';
import Replay from './pages/Replay';
import Users from './pages/Users';
import Login from './pages/Login';

const NAV = [
  { key: 'live', label: '实时看板' },
  { key: 'insight', label: '分析与诊断' },
  { key: 'replay', label: '会话回放' },
];
// 「用户管理」只对 admin 显示；路由仍要认识它，否则深链会被打回 /live
const ADMIN_NAV = { key: 'users', label: '用户管理' };
const ROUTE_KEYS = [...NAV.map((n) => n.key), ADMIN_NAV.key];

// 用 pathname 做路由（/live、/insight、/replay），不用 #；刷新和深链都靠静态服务的 SPA 回退
function useRoute() {
  const read = () => {
    const seg = window.location.pathname.replace(/^\/+/, '').split('/')[0];
    return ROUTE_KEYS.includes(seg) ? seg : 'live';
  };
  const [page, setPage] = useState(read);
  useEffect(() => {
    if (window.location.pathname === '/') window.history.replaceState(null, '', '/live');
    const on = () => setPage(read());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = (p) => {
    if (read() === p) return;
    window.history.pushState(null, '', `/${p}`);
    setPage(p);
  };
  return [page, go];
}

/* 进门先确认登录态：401 显示登录页，`auth: disabled`（鉴权关掉）直接放行 */
function useAuth() {
  const [auth, setAuth] = useState({ state: 'checking' });

  const check = () => {
    setAuth({ state: 'checking' });
    authMe()
      .then((d) =>
        setAuth(d.auth === 'disabled' ? { state: 'open' } : { state: 'in', user: d }),
      )
      .catch(() => setAuth({ state: 'out' }));
  };

  useEffect(() => {
    check();
  }, []);

  const signOut = async () => {
    try {
      await authLogout();
    } catch {
      /* 退出失败也照样回到登录页 */
    }
    check();
  };

  return { auth, check, signOut };
}

function Boot() {
  return (
    <div className="min-h-full flex items-center justify-center">
      <div className="flex items-center gap-2.5">
        <span className="w-[28px] h-[28px] rounded-[8px] bg-accent/70 grid place-items-center">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
            <path d="M3 17l5-6 4 3 4-5 5 4" />
          </svg>
        </span>
        <span className="text-[12.5px] text-faint">正在确认登录态…</span>
      </div>
    </div>
  );
}

export default function App() {
  const [page, go] = useRoute();
  const [days, setDays] = useState(7);
  const [online, setOnline] = useState(null);
  const [tick, setTick] = useState(0);
  const [clock, setClock] = useState('');
  const { auth, check, signOut } = useAuth();

  useEffect(() => {
    resolveBase().then((b) =>
      fetch(b + '/health', { cache: 'no-store' })
        .then((r) => setOnline(r.ok))
        .catch(() => setOnline(false)),
    );
  }, [tick]);

  useEffect(() => {
    const t = setInterval(() => {
      const d = new Date();
      setClock(d.toTimeString().slice(0, 8));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  if (auth.state === 'checking') return <Boot />;
  if (auth.state === 'out') return <Login onSuccess={check} />;

  const user = auth.state === 'in' ? auth.user : null;
  const displayName = user?.name || user?.username || '';
  const isAdmin = user?.role === 'admin';
  const navItems = isAdmin ? [...NAV, ADMIN_NAV] : NAV;
  const shownPage = page === 'users' && !isAdmin ? 'live' : page;

  return (
    <div className="min-h-full flex flex-col">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md border-b border-line">
        <div className="w-full h-[44px] px-4 flex items-center gap-3">
          <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
            <span className="w-[28px] h-[28px] rounded-[8px] bg-accent grid place-items-center">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
                <path d="M3 17l5-6 4 3 4-5 5 4" />
              </svg>
            </span>
            <span className="flex items-baseline gap-2">
              <span className="text-[15px] font-bold tracking-[0.01em]">轨迹</span>
              <span className="font-mono text-[10px] text-faint tracking-[0.18em]">TRACE</span>
            </span>
          </div>

          <span className="w-px h-4 bg-line shrink-0" />

          <nav className="flex items-center gap-1 shrink-0">
            {navItems.map((n) => {
              const on = shownPage === n.key;
              return (
                <button
                  key={n.key}
                  onClick={() => go(n.key)}
                  className={`h-[32px] px-3.5 whitespace-nowrap rounded-md text-[13.5px] transition-all duration-150 ${
                    on
                      ? 'text-ink font-semibold bg-accentSoft/12 ring-1 ring-inset ring-accent/30'
                      : 'text-mid hover:text-ink hover:bg-ink/5'
                  }`}
                >
                  {n.label}
                </button>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2.5 shrink-0">
            <span className="flex items-center gap-1.5 h-[29px] px-3 rounded-full bg-panel2 border border-line text-[11.5px] text-mid whitespace-nowrap">
              <span className={`w-[6px] h-[6px] rounded-full shrink-0 ${online ? 'bg-accent shadow-[0_0_8px_rgba(31,168,130,.8)]' : 'bg-ink-3/40'}`} />
              <span className="hidden xl:inline">{online === null ? '探测中' : online ? 'API 已连接' : 'API 未连接'}</span>
            </span>
            <span className="font-mono text-[11.5px] text-faint num tabular-nums hidden xl:inline">{clock}</span>
            <div className="shrink-0 whitespace-nowrap">
              <Seg
                value={days}
                options={[
                  { value: 7, label: '7 天' },
                  { value: 14, label: '14 天' },
                  { value: 30, label: '30 天' },
                ]}
                onChange={setDays}
              />
            </div>
            <IconButton onClick={() => setTick(tick + 1)} title="刷新" className="shrink-0">
              <IconRefresh />
            </IconButton>

            {user && (
              <span
                className="flex items-center gap-1.5 h-[29px] pl-[3px] pr-[3px] rounded-full bg-panel2 border border-line shrink-0"
                title={`${user.username}（${user.auth === 'session' ? '平台账号' : '第三方 token'}）`}
              >
                <span className="w-[23px] h-[23px] rounded-full bg-accent text-white grid place-items-center text-[11px] font-semibold shrink-0 shadow-[0_1px_2px_rgba(14,122,99,.25)]">
                  {displayName.slice(0, 1)}
                </span>
                <span className="text-[11.5px] text-ink max-w-[80px] truncate hidden sm:inline">{displayName}</span>
                <span className="w-px h-[14px] bg-line shrink-0" />
                <button
                  onClick={signOut}
                  className="h-[23px] px-2 rounded-full text-[11px] text-faint hover:text-risk hover:bg-white transition-colors whitespace-nowrap"
                >
                  退出
                </button>
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full px-3.5 py-2.5">
        {/* key 跟路由走：切页重挂载才会重放入场动画，同页数据刷新不会重放 */}
        <div key={shownPage} className="page-in">
          {shownPage === 'live' && <Live days={days} tick={tick} />}
          {shownPage === 'insight' && <Insight days={days} tick={tick} />}
          {shownPage === 'replay' && <Replay days={days} tick={tick} />}
          {shownPage === 'users' && <Users />}
        </div>
      </main>

      <footer className="border-t border-line">
        <div className="w-full px-3.5 h-8 flex items-center justify-between text-[11.5px] text-faint">
          <span>
            数据源 <span className="font-mono text-mid">{getBase() || '同源'}</span> · DuckDB 单机嵌入式 · 窗口 {days} 天
          </span>
          <span>轨迹 Trace · 事件流为唯一事实源</span>
        </div>
      </footer>
    </div>
  );
}
