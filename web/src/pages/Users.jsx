import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Panel, Table, Button, Tag, Loading, ErrorBox } from '../ui';
import { listUsers, createUser, patchUser, deleteUser, shortTime } from '../api';

const ROLE_LABEL = { admin: '管理员', viewer: '只读' };
const ROLE_DESC = { admin: '可看数据，也能维护账号', viewer: '只能看数据' };

const inputCls =
  'h-[33px] w-full px-2.5 rounded-md border border-line bg-white text-[12.5px] text-ink placeholder:text-faint/70 ' +
  'focus:outline-none focus:border-accent/55 focus:ring-2 focus:ring-accent/[0.12] transition-shadow ' +
  'disabled:bg-panel2/60 disabled:text-mid';

function Field({ label, hint, error, required, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1 text-[11px] text-faint">
        {label}
        {required && <i className="h-[3px] w-[3px] rounded-full bg-accent/70 not-italic" />}
      </span>
      {children}
      {error ? (
        <span className="mt-1 block text-[10px] text-risk">{error}</span>
      ) : (
        hint && <span className="thin mt-1 block text-[10px] leading-[1.5]">{hint}</span>
      )}
    </label>
  );
}

/* 角色用两块可点选卡片，比下拉框更能说清差别 */
function RolePicker({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {['viewer', 'admin'].map((r) => {
        const on = value === r;
        return (
          <button
            type="button"
            key={r}
            onClick={() => onChange(r)}
            className={`text-left px-2.5 py-2 rounded-md border transition-all duration-150 ${
              on
                ? 'border-accent/45 bg-accent/[0.05] shadow-[0_1px_2px_rgba(31,168,130,0.10)]'
                : 'border-line bg-white hover:border-ink/20'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <span
                className={`h-[11px] w-[11px] shrink-0 rounded-full border-[1.5px] grid place-items-center transition-colors ${
                  on ? 'border-accent' : 'border-line'
                }`}
              >
                {on && <span className="h-[5px] w-[5px] rounded-full bg-accent" />}
              </span>
              <span className={`text-[12px] font-medium ${on ? 'text-accentDeep' : 'text-ink'}`}>
                {ROLE_LABEL[r]}
              </span>
            </span>
            <span className="thin block pl-[17px] mt-[3px] text-[10px] leading-[1.45]">{ROLE_DESC[r]}</span>
          </button>
        );
      })}
    </div>
  );
}

function Avatar({ name, role, size = 24 }) {
  return (
    <span
      className={`shrink-0 grid place-items-center rounded-full text-[11px] font-semibold ${
        role === 'admin' ? 'bg-accent/12 text-accentDeep' : 'bg-ink/[0.06] text-mid'
      }`}
      style={{ width: size, height: size }}
    >
      {(name || '?').slice(0, 1)}
    </span>
  );
}

export default function Users() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [editing, setEditing] = useState(null); // 编辑中的账号名，null 表示新增
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState(null);
  const [form, setForm] = useState({ username: '', name: '', role: 'viewer', password: '' });
  const firstField = useRef(null);

  const load = () => {
    setLoading(true);
    listUsers()
      .then((d) => {
        setData(d);
        setErr(null);
      })
      .catch((e) => setErr(e.detail || e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const t = setTimeout(() => firstField.current && firstField.current.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(t);
    };
  }, [open]);

  const notify = (tone, text) => {
    setMsg({ tone, text });
    setTimeout(() => setMsg(null), 4000);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ username: '', name: '', role: 'viewer', password: '' });
    setFormError(null);
    setOpen(true);
  };

  const openEdit = (u) => {
    setEditing(u.username);
    setForm({ username: u.username, name: u.name || '', role: u.role || 'viewer', password: '' });
    setFormError(null);
    setOpen(true);
  };

  function close() {
    if (busy) return;
    setOpen(false);
    setEditing(null);
    setFormError(null);
  }

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!editing && !form.username.trim()) {
      setFormError('请填登录名');
      return;
    }
    if (!editing && !form.password) {
      setFormError('请设置口令');
      return;
    }
    if (form.password && form.password.length < 6) {
      setFormError('口令至少 6 位');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      if (editing) {
        const payload = { name: form.name, role: form.role };
        if (form.password) payload.password = form.password;
        await patchUser(editing, payload);
        notify('accent', `已保存 ${editing}`);
      } else {
        await createUser({
          username: form.username.trim(),
          name: form.name.trim() || undefined,
          role: form.role,
          password: form.password,
        });
        notify('accent', `已创建 ${form.username.trim()}`);
      }
      setOpen(false);
      setEditing(null);
      setForm({ username: '', name: '', role: 'viewer', password: '' });
      load();
    } catch (ex) {
      setFormError(ex.detail || ex.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (u) => {
    try {
      await patchUser(u.username, { enabled: !u.enabled });
      notify('accent', `${u.username} 已${u.enabled ? '停用' : '启用'}`);
      load();
    } catch (ex) {
      notify('risk', ex.detail || ex.message);
    }
  };

  const remove = async (u) => {
    if (!window.confirm(`删除账号 ${u.username}？该账号的会话会立即失效，且不可恢复。`)) return;
    try {
      await deleteUser(u.username);
      notify('accent', `已删除 ${u.username}`);
      if (editing === u.username) close();
      load();
    } catch (ex) {
      notify('risk', ex.detail || ex.message);
    }
  };

  const cols = [
    {
      key: 'username',
      label: '账号',
      render: (r) => (
        <span className="flex items-center gap-2">
          <Avatar name={r.name || r.username} role={r.role} />
          <span className="min-w-0">
            <span className="block text-[12.5px] text-ink leading-[1.25] truncate">{r.name || r.username}</span>
            <span className="block font-mono text-[10.5px] text-faint leading-[1.3] truncate">{r.username}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'role',
      label: '角色',
      w: 'w-[92px]',
      render: (r) => <Tag tone={r.role === 'admin' ? 'accent' : 'gray'}>{ROLE_LABEL[r.role] || r.role}</Tag>,
    },
    {
      key: 'enabled',
      label: '状态',
      w: 'w-[70px]',
      render: (r) => <Tag tone={r.enabled ? 'accent' : 'warn'}>{r.enabled ? '启用' : '停用'}</Tag>,
    },
    {
      key: 'last_login_at',
      label: '上次登录',
      w: 'w-[130px]',
      render: (r) => <span className="text-mid num tabular-nums">{shortTime(r.last_login_at)}</span>,
    },
    {
      key: 'ops',
      label: '操作',
      align: 'right',
      w: 'w-[156px]',
      render: (r) => (
        <div className="flex justify-end gap-0.5">
          <button
            onClick={() => openEdit(r)}
            className="h-[25px] px-2 rounded-[5px] text-[11.5px] text-mid hover:text-ink hover:bg-ink/5 transition-colors"
          >
            编辑
          </button>
          <button
            onClick={() => toggle(r)}
            className="h-[25px] px-2 rounded-[5px] text-[11.5px] text-mid hover:text-ink hover:bg-ink/5 transition-colors"
          >
            {r.enabled ? '停用' : '启用'}
          </button>
          <button
            onClick={() => remove(r)}
            className="h-[25px] px-2 rounded-[5px] text-[11.5px] text-faint hover:text-risk hover:bg-risk/8 transition-colors"
          >
            删除
          </button>
        </div>
      ),
    },
  ];

  if (loading && !data) return <Panel title="账号"><Loading text="读取账号…" /></Panel>;
  if (err && !data) return <Panel title="账号"><ErrorBox msg={err} /></Panel>;

  const items = data?.items || [];
  const admins = data?.admins ?? items.filter((u) => u.enabled && u.role === 'admin').length;

  return (
    <div className="space-y-2.5">
      <Panel
        title="账号"
        note="存在 DuckDB 的 ub_user 表，口令只存哈希"
        right={
          <div className="flex items-center gap-3">
            <span className="num text-faint">
              {items.length} 个 · {admins} 位管理员
            </span>
            <button
              onClick={openCreate}
              className="inline-flex items-center h-[26px] px-2.5 rounded-md bg-accent text-white text-[11.5px] font-medium shadow-[0_1px_2px_rgba(31,168,130,0.24)] hover:bg-accentDeep transition-colors"
            >
              新增账号
            </button>
          </div>
        }
      >
        {items.length === 0 ? (
          <div className="py-10 text-center">
            <div className="text-[13px] text-mid">还没有账号</div>
            <div className="thin mt-1 mb-3">建一个管理员就能开始维护看板权限</div>
            <Button variant="primary" onClick={openCreate}>新增账号</Button>
          </div>
        ) : (
          <Table cols={cols} rows={items} rowKey={(r) => r.username} />
        )}

        {msg && (
          <div className={`mt-2 text-[12px] ${msg.tone === 'risk' ? 'text-risk' : 'text-accentDeep'}`}>{msg.text}</div>
        )}
      </Panel>

      {open &&
        createPortal(
        <div
          className="fixed inset-0 z-40 flex items-center justify-center px-4 bg-ink/30"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="w-full max-w-[424px] rounded-[14px] border border-line bg-white shadow-lift overflow-hidden">
            <header className="px-5 pt-4 pb-3.5 flex items-start gap-2.5">
              <span className="mt-[1px] h-[25px] w-[25px] shrink-0 grid place-items-center rounded-md bg-accent/[0.08] text-accentDeep">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                  <circle cx="12" cy="8" r="3.6" />
                  <path d="M4.8 20c0-3.7 3.2-5.8 7.2-5.8s7.2 2.1 7.2 5.8" />
                </svg>
              </span>
              <div className="min-w-0">
                <h3 className="text-[13.5px] font-semibold text-ink leading-[1.35]">
                  {editing ? '编辑账号' : '新增账号'}
                </h3>
                <p className="thin mt-[3px] text-[10.5px] leading-[1.5]">
                  {editing ? `修改 ${editing} 的资料或口令` : '口令立即生效，创建后可在列表里继续调整'}
                </p>
              </div>
              <button
                onClick={close}
                className="ml-auto -mr-1 -mt-1 h-[25px] w-[25px] grid place-items-center rounded-md text-faint hover:text-ink hover:bg-ink/5 transition-colors"
                title="关闭"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M5 5l14 14M19 5l-14 14" />
                </svg>
              </button>
            </header>

            <form onSubmit={submit} className="px-5 pt-3.5">
              <div className="space-y-3.5">
                <Field label="登录名" required hint={editing ? '登录名建好后不可改' : '字母或数字，不带空格'}>
                  <input
                    ref={firstField}
                    className={`${inputCls} ${editing ? 'font-mono' : ''}`}
                    value={form.username}
                    disabled={!!editing}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="zhangsan"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </Field>

                <Field label="显示名" hint="不填则用登录名">
                  <input
                    className={inputCls}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="张三"
                  />
                </Field>

                <div>
                  <span className="mb-1.5 block text-[11px] text-faint">角色</span>
                  <RolePicker value={form.role} onChange={(r) => setForm({ ...form, role: r })} />
                </div>

                <Field
                  label={editing ? '口令' : '登录口令'}
                  required={!editing}
                  hint={editing ? '留空表示沿用原口令' : '至少 6 位，别用纯数字'}
                >
                  <input
                    className={inputCls}
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder={editing ? '不修改就留空' : '设置一个口令'}
                    autoComplete="new-password"
                  />
                </Field>

                {formError && (
                  <div className="flex items-start gap-1.5 rounded-md bg-risk/[0.07] px-2.5 py-[7px] text-[11.5px] leading-[1.5] text-risk">
                    <svg className="mt-[2px] shrink-0" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7.5v6M12 16.5v.5" />
                    </svg>
                    {formError}
                  </div>
                )}
              </div>

              <footer className="-mx-5 mt-4 flex items-center justify-end gap-2 border-t border-lineSoft px-5 py-3">
                {editing && (
                  <button
                    type="button"
                    onClick={() => remove({ username: editing })}
                    className="mr-auto text-[11px] text-faint transition-colors hover:text-risk"
                  >
                    删除这个账号
                  </button>
                )}
                <button
                  type="button"
                  onClick={close}
                  disabled={busy}
                  className="h-[29px] px-3 rounded-md border border-line bg-white text-[11.5px] text-mid transition-all duration-150 hover:border-ink/25 hover:text-ink hover:shadow-card active:translate-y-[0.5px] disabled:opacity-45"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-[29px] px-3.5 rounded-md bg-accent text-[11.5px] font-medium text-white shadow-[0_1px_2px_rgba(31,168,130,0.24)] transition-colors hover:bg-accentDeep disabled:opacity-45"
                >
                  {busy ? '提交中…' : editing ? '保存' : '创建'}
                </button>
              </footer>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
