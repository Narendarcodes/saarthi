/**
 * saarthi-accounts: browser side of My account (every signed-in user) and Accounts (Admin). Plain functions so the
 * tests can run them without React. The server is the authority on every rule; these checks only save a round trip.
 */
export type Account = {username: string; email: string; name: string; role: 'admin' | 'reviewer'; disabled?: boolean; locked?: boolean; created_at?: string | null};
export type Result<T> = {ok: true; value: T} | {ok: false; error: string};
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};
export const MIN_PASSWORD = 10;

async function call<T>(f: Fetch, url: string, pick: (j: any) => T, body?: unknown): Promise<Result<T>> {
  try {
    const r = await f(url, body === undefined ? undefined : {method: 'POST', headers: H, body: JSON.stringify(body)});
    const j = await r.json().catch(() => null);
    if (r.ok && j?.ok) return {ok: true, value: pick(j)};
    return {ok: false, error: String(j?.error ?? `request failed (${r.status})`)};
  } catch { return {ok: false, error: 'Saarthi server is not reachable'}; }
}

/** My account shows only when GET /account answers; 409 means sign-in is off on this machine. */
export const accountAvailable = async (f: Fetch = fetch): Promise<boolean> => {
  try { return (await f('/api/dpr/account')).status !== 409; } catch { return false; }
};
export const getAccount = (f: Fetch = fetch) => call(f, '/api/dpr/account', j => j.user as Account);
export const saveProfile = (p: {name: string; email: string}, f: Fetch = fetch) => call(f, '/api/dpr/account/profile', j => j.user as Account, p);
export const changeMyPassword = (current: string, next: string, f: Fetch = fetch) => call(f, '/api/dpr/account/password', () => true, {current, next});

/** Form check before POST /account/password. Returns the first problem, or null. */
export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password';
  if (next.length < MIN_PASSWORD) return `New password must be at least ${MIN_PASSWORD} characters`;
  if (next !== confirm) return 'New password and confirmation do not match';
  if (next === current) return 'New password must differ from the current one';
  return null;
}

const one = (u: string) => `/api/dpr/accounts/${encodeURIComponent(u)}`;
export const listAccounts = (f: Fetch = fetch) => call(f, '/api/dpr/accounts', j => ({enabled: !!j.enabled, accounts: (j.accounts ?? []) as Account[]}));
export const addAccount = (a: {username: string; email: string; name: string; role: string; password: string}, f: Fetch = fetch) =>
  call(f, '/api/dpr/accounts', j => j.user as Account, a);
export const setAccountRole = (u: string, role: string, f: Fetch = fetch) => call(f, `${one(u)}/role`, j => j.user as Account, {role});
export const setAccountDisabled = (u: string, disabled: boolean, f: Fetch = fetch) => call(f, `${one(u)}/disable`, j => j.user as Account, {disabled});
export const resetAccountPassword = (u: string, password: string, f: Fetch = fetch) => call(f, `${one(u)}/reset-password`, () => true, {password});
export const unlockAccount = (u: string, f: Fetch = fetch) => call(f, `${one(u)}/unlock`, () => true, {});

/** How many enabled Admins: the UI disables the actions the server would refuse for the last one. */
export const enabledAdminCount = (list: readonly Account[]) => list.filter(a => a.role === 'admin' && !a.disabled).length;
