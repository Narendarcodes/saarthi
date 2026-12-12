import {useCallback, useEffect, useState} from 'react';
import {roleLabel, useAuth} from '../auth/auth';
import {addAccount, enabledAdminCount, listAccounts, MIN_PASSWORD, resetAccountPassword, setAccountDisabled, setAccountRole, unlockAccount, type Account} from './accounts';

/** saarthi-accounts: Accounts (Admin). List, add, change role, disable/enable, reset password, unlock.
 *  Nothing deletes an account. The last enabled Admin cannot be demoted or disabled (the server refuses; the UI hides it). */
export function AccountsSection() {
  const auth = useAuth();
  const [list, setList] = useState<Account[] | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{user: string; error: string} | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    void listAccounts().then(r => {
      if (!r.ok) return setError(r.error);
      setError(null); setList(r.value.accounts); setEnabled(r.value.enabled);
    });
  }, []);
  useEffect(load, [load]);

  const act = async (user: string, run: () => Promise<{ok: true} | {ok: false; error: string}>) => {
    setBusy(user); setRowError(null);
    const r = await run();
    setBusy(null);
    if (!r.ok) return setRowError({user, error: r.error});
    load();
    auth.refresh();
  };

  if (error) return <p role="alert" className="hy-set__err">{error}</p>;
  if (!list) return <p className="hy-mod__muted">Loading accounts…</p>;
  const admins = enabledAdminCount(list);
  const me = auth.user?.username?.toLowerCase();
  return (
    <div className="hy-set__section" aria-label="Accounts">
      <p className="hy-mod__intro">
        {enabled ? 'People who can sign in to Saarthi on this machine. Admins manage models, standards and accounts; Reviewers review projects.'
          : 'Sign-in is off on this machine. Add the first account, an Admin, to turn sign-in on.'}
      </p>
      {list.map(a => {
        const lastAdmin = a.role === 'admin' && !a.disabled && admins <= 1;
        const self = a.username.toLowerCase() === me;
        return (
          <div key={a.username} className="hy-mod__card" aria-label={`Account ${a.username}`}>
            <div className="hy-mod__chead">
              <div className="hy-mod__cname"><strong>{a.name}</strong> <span className="hy-mod__muted">{a.username} · {a.email}</span>
                <span className="hy-mod__tag">{roleLabel(a.role)}</span>
                {a.disabled ? <span className="hy-mod__tag">Disabled</span> : null}
                {a.locked ? <span className="hy-mod__tag">Locked</span> : null}
              </div>
              <div className="hy-mod__cact">
                <button type="button" className="hy-mod__btn" disabled={busy !== null || (a.role === 'admin' && lastAdmin)}
                  title={a.role === 'admin' && lastAdmin ? 'The last enabled Admin cannot be demoted' : undefined}
                  onClick={() => void act(a.username, () => setAccountRole(a.username, a.role === 'admin' ? 'reviewer' : 'admin'))}>
                  {a.role === 'admin' ? 'Make Reviewer' : 'Make Admin'}
                </button>
                <button type="button" className="hy-mod__btn" disabled={busy !== null || (!a.disabled && (lastAdmin || self))}
                  title={!a.disabled && lastAdmin ? 'The last enabled Admin cannot be disabled' : !a.disabled && self ? 'You cannot disable your own account' : undefined}
                  onClick={() => void act(a.username, () => setAccountDisabled(a.username, !a.disabled))}>
                  {a.disabled ? 'Enable' : 'Disable'}
                </button>
                <button type="button" className="hy-mod__btn" disabled={busy !== null} onClick={() => { setResetFor(resetFor === a.username ? null : a.username); setResetPw(''); }}>Reset password</button>
                {a.locked ? <button type="button" className="hy-mod__btn" disabled={busy !== null} onClick={() => void act(a.username, () => unlockAccount(a.username))}>Unlock</button> : null}
              </div>
            </div>
            {resetFor === a.username ? (
              <form className="hy-mod__mrow" aria-label={`Reset password for ${a.username}`}
                onSubmit={e => { e.preventDefault(); void act(a.username, () => resetAccountPassword(a.username, resetPw)).then(() => setResetPw('')); }}>
                <label className="hy-mod__field"><span>New password (at least {MIN_PASSWORD} characters; signs {a.name} out everywhere)</span>
                  <input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={resetPw} onChange={e => setResetPw(e.target.value)} required /></label>
                <button type="submit" className="hy-mod__btn" disabled={busy !== null}>Set password</button>
              </form>
            ) : null}
            {rowError?.user === a.username ? <p role="alert" className="hy-set__err">{rowError.error}</p> : null}
          </div>
        );
      })}
      {adding ? <AddAccount first={list.length === 0} onDone={added => { setAdding(false); if (added) { load(); auth.refresh(); } }} />
        : <button type="button" className="hy-mod__btn" onClick={() => setAdding(true)}>Add account</button>}
    </div>
  );
}

function AddAccount({first, onDone}: {first: boolean; onDone: (added: boolean) => void}) {
  const [f, setF] = useState({username: '', email: '', name: '', role: first ? 'admin' : 'reviewer', password: ''});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(v => ({...v, [k]: e.target.value}));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.password.length < MIN_PASSWORD) return setError(`Password must be at least ${MIN_PASSWORD} characters`);
    setBusy(true); setError(null);
    const r = await addAccount({...f, username: f.username.trim(), email: f.email.trim(), name: f.name.trim()});
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone(true);
  };
  return (
    <form className="hy-mod__editor" aria-label="Add account" onSubmit={submit}>
      <h3 className="hy-mod__h">Add account</h3>
      <label className="hy-mod__field"><span>Username</span><input value={f.username} onChange={field('username')} autoCapitalize="none" spellCheck={false} required /></label>
      <label className="hy-mod__field"><span>Display name</span><input value={f.name} onChange={field('name')} required /></label>
      <label className="hy-mod__field"><span>Email</span><input type="email" value={f.email} onChange={field('email')} required /></label>
      <label className="hy-mod__field"><span>Role</span>
        <select value={f.role} onChange={field('role')} disabled={first}>
          <option value="reviewer">Reviewer</option>
          <option value="admin">Admin</option>
        </select></label>
      <label className="hy-mod__field"><span>Password (at least {MIN_PASSWORD} characters; share it with them privately)</span>
        <input type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={f.password} onChange={field('password')} required /></label>
      {first ? <p className="hy-mod__muted">The first account is an Admin. Adding it turns sign-in on, and you will sign in with it.</p> : null}
      {error ? <p role="alert" className="hy-set__err">{error}</p> : null}
      <div className="hy-mod__foot">
        <button type="button" className="hy-mod__btn" onClick={() => onDone(false)}>Cancel</button>
        <button type="submit" className="hy-mod__btn" disabled={busy}>{busy ? 'Adding…' : 'Add account'}</button>
      </div>
    </form>
  );
}
