import { useEffect, useRef, useState } from 'react';
import { authLogin } from '../api';

/**
 * 本机演示用的默认凭证：打开登录页就把账号密码填好，回车即可进。
 * 部署到共享环境前把这两行清空（或改成空字符串），别把默认口令带进线上。
 */
const DEV_DEFAULT = { username: 'admin', password: '123456' };

/**
 * 平台登录页。登录成功后后端种 httpOnly 的 ub_session cookie，
 * 前端拿不到也存不了 token，刷新页面靠 /v1/auth/me 重新确认。
 */
export default function Login({ onSuccess }) {
  const [username, setUsername] = useState(DEV_DEFAULT.username);
  const [password, setPassword] = useState(DEV_DEFAULT.password);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const userRef = useRef(null);
  const passRef = useRef(null);

  useEffect(() => {
    // 有默认值时焦点直接落在密码框，回车就能登录
    (password ? passRef : userRef).current?.focus();
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const u = username.trim();
    if (!u || !password) {
      setError('账号和密码都要填');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await authLogin(u, password);
      onSuccess?.();
    } catch (err) {
      if (err.status === 401) setError('账号或密码不正确');
      else if (err.status === 429) setError(err.detail || '尝试过于频繁，请稍后再试');
      else if (err.status === 422) setError(err.detail || '账号和密码都要填');
      else setError(`连不上 API（${err.status || 'network'}）`);
      // 失败不清空已填内容：改一个字回车重试即可，不用再敲一遍
      passRef.current?.focus();
      passRef.current?.select();
      setBusy(false);
    }
    // 成功时不再 setBusy(false)：App 会切到看板，这里随组件卸载
  };

  return (
    <div className="min-h-full flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[352px]">
        <div className="flex items-center gap-2.5 mb-5">
          <span className="w-[30px] h-[30px] rounded-[8px] bg-accent grid place-items-center shadow-lift">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
              <path d="M3 17l5-6 4 3 4-5 5 4" />
            </svg>
          </span>
          <span className="flex items-baseline gap-2">
            <span className="text-[17px] font-bold tracking-[0.01em]">轨迹</span>
            <span className="font-mono text-[10.5px] text-faint tracking-[0.18em]">TRACE</span>
          </span>
          <span className="ml-auto text-[11px] text-faint">用户行为分析</span>
        </div>

        <div className="panel px-5 py-5">
          <div className="text-[16px] font-semibold">登录</div>
          <div className="thin mt-1 mb-4">用平台账号进入看板，登录一次保持 7 天</div>

          <form onSubmit={submit} className="space-y-2.5">
            <div>
              <div className="label mb-1.5">账号</div>
              <input
                ref={userRef}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                spellCheck={false}
                placeholder="admin"
                className="w-full h-[34px] px-3 rounded-md bg-panel2/70 border border-line text-[13.5px] text-ink placeholder:text-faint/70 focus:bg-panel focus:border-accent/45 focus:outline-none transition-colors"
              />
            </div>
            <div>
              <div className="label mb-1.5">密码</div>
              <input
                ref={passRef}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="输入密码"
                className="w-full h-[34px] px-3 rounded-md bg-panel2/70 border border-line text-[13.5px] text-ink placeholder:text-faint/70 focus:bg-panel focus:border-accent/45 focus:outline-none transition-colors"
              />
            </div>

            {error && (
              <div className="flex items-start gap-1.5 text-[12px] text-risk leading-[1.5] pt-0.5">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="mt-[2px] shrink-0">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7.5v5.5M12 16.4v.2" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className={`w-full h-[34px] rounded-md text-[13.5px] font-semibold transition-all duration-150 ${
                busy
                  ? 'bg-accent/45 text-white/85 cursor-default'
                  : 'bg-accent text-white hover:bg-accentDeep active:translate-y-px shadow-card'
              }`}
            >
              {busy ? '登录中…' : '登录'}
            </button>
          </form>
        </div>

        <div className="mt-3 flex items-center justify-between text-[10.5px] text-faint">
          <span>账号存于 DuckDB 的 ub_user 表</span>
          <span className="font-mono">SESSION 7d</span>
        </div>
      </div>
    </div>
  );
}
