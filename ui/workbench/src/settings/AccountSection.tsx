import {useEffect, useState} from 'react';
import {useAuth} from '../auth/auth';
import {changeMyPassword, getAccount, MIN_PASSWORD, passwordProblem, saveProfile} from './accounts';

/** saarthi-accounts: My account (every signed-in user). Display name and email; change password. Hidden when sign-in is off. */
export function AccountSection() {
  const auth = useAuth();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [profile, setProfile] = useState<{busy: boolean; error: string | null; saved: boolean}>({busy: false, error: null, saved: false});
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pw, setPw] = useState<{busy: boolean; error: string | null; saved: boolean}>({busy: false, error: null, saved: false});

  useEffect(() => {
    void getAccount().then(r => {
      if (!r.ok) return setLoadError(r.error);
      setUsername(r.value.username); setName(r.value.name); setEmail(r.value.email); setLoaded(true);
    });
  }, []);

  const submitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfile({busy: true, error: null, saved: false});
    const r = await saveProfile({name: name.trim(), email: email.trim()});
    if (!r.ok) return setProfile({busy: false, error: r.error, saved: false});
    setName(r.value.name); setEmail(r.value.email);
    setProfile({busy: false, error: null, saved: true});
    auth.refresh();
  };
  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(current, next, confirm);
    if (problem) return setPw({busy: false, error: problem, saved: false});
    setPw({busy: true, error: null, saved: false});
    const r = await changeMyPassword(current, next);
    if (!r.ok) return setPw({busy: false, error: r.error, saved: false});
    setCurrent(''); setNext(''); setConfirm('');
    setPw({busy: false, error: null, saved: true});
  };

  if (loadError) return <p role="alert" className="hy-set__err">{loadError}</p>;
  if (!loaded) return <p className="hy-mod__muted">Loading your account…</p>;
  return (
    <div className="hy-set__section" aria-label="My account">
      <form className="hy-mod__editor" aria-label="Profile" onSubmit={submitProfile}>
        <h3 className="hy-mod__h">Profile</h3>
        <p className="hy-mod__muted">Signed in as <strong>{username}</strong>. Your display name is what the review log and letters show.</p>
        <label className="hy-mod__field"><span>Display name</span><input value={name} onChange={e => setName(e.target.value)} autoComplete="name" required /></label>
        <label className="hy-mod__field"><span>Email</span><input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required /></label>
        {profile.error ? <p role="alert" className="hy-set__err">{profile.error}</p> : null}
        {profile.saved ? <p role="status" className="hy-mod__muted">Profile saved.</p> : null}
        <div className="hy-mod__foot"><button type="submit" className="hy-mod__btn" disabled={profile.busy}>{profile.busy ? 'Saving…' : 'Save profile'}</button></div>
      </form>
      <form className="hy-mod__editor" aria-label="Change password" onSubmit={submitPassword}>
        <h3 className="hy-mod__h">Change password</h3>
        <p className="hy-mod__muted">At least {MIN_PASSWORD} characters. Your other signed-in sessions are signed out.</p>
        <label className="hy-mod__field"><span>Current password</span><input type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
        <label className="hy-mod__field"><span>New password</span><input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" minLength={MIN_PASSWORD} required /></label>
        <label className="hy-mod__field"><span>Confirm new password</span><input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required /></label>
        {pw.error ? <p role="alert" className="hy-set__err">{pw.error}</p> : null}
        {pw.saved ? <p role="status" className="hy-mod__muted">Password changed.</p> : null}
        <div className="hy-mod__foot"><button type="submit" className="hy-mod__btn" disabled={pw.busy}>{pw.busy ? 'Changing…' : 'Change password'}</button></div>
      </form>
    </div>
  );
}
