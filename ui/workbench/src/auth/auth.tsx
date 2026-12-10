import {createContext, useCallback, useContext, useEffect, useState, type ReactNode} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import '../review/engine.css';

/** Spec 05: who is signed in. enabled=false means sign-in is off on this machine (single-officer mode). */
export type AuthUser = {username: string; email: string; name: string; role: 'admin' | 'reviewer'};
export type AuthState = {loaded: boolean; enabled: boolean; user: AuthUser | null; refresh: () => void; signOut: () => Promise<void>};
const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};
const AuthContext = createContext<AuthState>({loaded: true, enabled: false, user: null, refresh: () => {}, signOut: async () => {}});

/** Admin-only actions are allowed when sign-in is off (one officer on their own machine) or the user is an Admin. */
export const canAdmin = (a: Pick<AuthState, 'enabled' | 'user'>) => !a.enabled || a.user?.role === 'admin';
export const roleLabel = (r: string | undefined) => (r === 'admin' ? 'Admin' : r === 'reviewer' ? 'Reviewer' : '—');
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({children}: {children: ReactNode}) {
  const [s, setS] = useState<{loaded: boolean; enabled: boolean; user: AuthUser | null}>({loaded: false, enabled: false, user: null});
  const refresh = useCallback(() => {
    fetch('/api/dpr/auth/me').then(r => r.json()).then(j => setS({loaded: true, enabled: !!j?.enabled, user: j?.user ?? null}))
      .catch(() => setS({loaded: true, enabled: false, user: null}));
  }, []);
  useEffect(refresh, [refresh]);
  const signOut = useCallback(async () => { await fetch('/api/dpr/auth/logout', {method: 'POST', headers: H}).catch(() => {}); refresh(); }, [refresh]);
  return <AuthContext.Provider value={{...s, refresh, signOut}}>{children}</AuthContext.Provider>;
}

/** Shows the app only to a signed-in user when sign-in is on. */
export function AuthGate({children}: {children: ReactNode}) {
  const a = useAuth();
  if (!a.loaded) return <Spinner label="Starting Saarthi" />;
  if (a.enabled && !a.user) return <SignIn onDone={a.refresh} />;
  return <>{children}</>;
}

function SignIn({onDone}: {onDone: () => void}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const j = await fetch('/api/dpr/auth/login', {method: 'POST', headers: H, body: JSON.stringify({identifier: identifier.trim(), password})}).then(r => r.json()).catch(() => null);
    setBusy(false);
    if (!j?.ok) return setErr(j?.error ?? 'Could not sign in');
    setPassword('');
    onDone();
  };
  return (
    <main className="hy-signin">
      <form className="hy-eng__card hy-np" onSubmit={submit} aria-labelledby="hy-si">
        <img src="/brand/saarthi-logo.png" alt="Saarthi" className="hy-signin__logo" />
        <h1 id="hy-si">Sign in</h1>
        <p className="hy-eng__sub">DPR review workspace. Accounts are set up by your Admin on this machine.</p>
        <label className="hy-np__field"><span>Username or email</span><input name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={e => setIdentifier(e.target.value)} required /></label>
        <label className="hy-np__field"><span>Password</span><input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
        {err ? <p role="alert" className="hy-np__err">{err}</p> : null}
        <button type="submit" className="hy-hw__btn hy-hw__btn--primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
