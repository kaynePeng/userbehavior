import { useEffect, useRef, useState } from 'react';

// 同源优先：dev 有 Vite 代理、生产同域部署也走同一套；直连 8100 只作兜底
const CANDIDATES = ['', 'http://127.0.0.1:8100', 'http://127.0.0.1:8000'];
let base = null;

export async function resolveBase() {
  if (base !== null) return base;
  for (const c of CANDIDATES) {
    try {
      const r = await fetch(c + '/health', { cache: 'no-store' });
      if (r.ok) {
        base = c;
        return base;
      }
    } catch {
      /* 试下一个 */
    }
  }
  base = CANDIDATES[0];
  return base;
}

export function getBase() {
  return base ?? CANDIDATES[0];
}

export async function api(path, opts = {}) {
  const b = await resolveBase();
  const r = await fetch(b + path, { cache: 'no-store', credentials: 'include', ...opts });
  if (!r.ok) {
    const err = new Error(`${r.status} ${path}`);
    err.status = r.status;
    try {
      const body = await r.json();
      err.detail = typeof body?.detail === 'string' ? body.detail : null;
    } catch {
      /* 非 JSON 错误体，忽略 */
    }
    throw err;
  }
  return r.json();
}

/* 登录态：cookie 是 httpOnly 的，前端只负责带 credentials 和读 /v1/auth/me */
export const authMe = () => api('/v1/auth/me');

export const authLogin = (username, password) =>
  api('/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

export const authLogout = () => api('/v1/auth/logout', { method: 'POST' });

/* 账号维护（仅 admin）：口令只进请求体，响应里没有 hash */
const jsonBody = (payload) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export const listUsers = () => api('/v1/accounts');

export const createUser = (payload) => api('/v1/accounts', jsonBody(payload));

export const patchUser = (username, payload) =>
  api(`/v1/accounts/${encodeURIComponent(username)}`, {
    ...jsonBody(payload),
    method: 'PATCH',
  });

export const deleteUser = (username) =>
  api(`/v1/accounts/${encodeURIComponent(username)}`, { method: 'DELETE' });

/** 极简取数 hook：给 path + 变化就重取。path 传 null/空串表示"还没有要取的目标"，
 *  此时不发请求（避免用 /_none 这类哨兵路径去撞 404，把控制台刷红）。 */
export function useApi(path, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    if (!path) {
      // 没有目标就没有数据，也不该有 loading / error
      setData(null);
      setError(null);
      setLoading(false);
      return () => {
        alive.current = false;
      };
    }
    setLoading(true);
    api(path)
      .then((d) => {
        if (alive.current) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (alive.current) setError(e.message || String(e));
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  return { data, error, loading };
}

export const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));
export const pct = (n, d = 1) => (n == null ? '—' : `${Number(n).toFixed(d)}%`);

export function hhmm(ts) {
  if (!ts) return '—';
  const s = String(ts);
  return s.length >= 16 ? s.slice(11, 16) : s.slice(0, 5);
}

export function shortTime(ts) {
  if (!ts) return '—';
  return String(ts).slice(5, 16).replace('T', ' ');
}

/* 今天这一格数据是半天的，画进趋势图会在末尾砸出一个坑，所以按天图里剔掉 */
const todayKey = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const dropPartialDay = (points, key = 'dt') =>
  (points || []).filter((p) => String(p[key]).slice(0, 10) !== todayKey());
