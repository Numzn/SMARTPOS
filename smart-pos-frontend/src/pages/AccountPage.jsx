import React, { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';
import { useAuth } from '../contexts/AuthContext';
import { TextField } from '../components/ui/Field';

const message = (e) => e?.data?.error || e?.message || 'Something went wrong.';

const Notice = ({ error, ok }) => (
  <>
    {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    {ok && <p className="text-sm text-emerald-700" role="status">{ok}</p>}
  </>
);

const PasswordPanel = () => {
  const { replaceToken } = useAuth();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const [state, setState] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (form.newPassword !== form.repeat) {
      setState({ error: 'The two new passwords do not match.' });
      return;
    }
    setBusy(true);
    setState({});
    try {
      const { data } = await api.put('/users/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      replaceToken(data.token);
      setForm({ currentPassword: '', newPassword: '', repeat: '' });
      setState({ ok: 'Password changed. You have been signed out everywhere else.' });
    } catch (err) {
      setState({ error: message(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="panel" aria-labelledby="pw-h" noValidate>
      <div className="panel-header"><h2 id="pw-h" className="text-sm font-semibold text-gray-900">Change password</h2></div>
      <div className="panel-body space-y-3">
        <TextField label="Current password" type="password" required value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" />
        <TextField label="New password" type="password" required value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" hint="A few random words works well. Do not use your name or email." />
        <TextField label="Repeat the new password" type="password" required value={form.repeat} onChange={set('repeat')} autoComplete="new-password" />
        <Notice {...state} />
        <button type="submit" className="btn btn-primary" disabled={busy || !form.currentPassword || !form.newPassword}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </div>
    </form>
  );
};

const TwoStepPanel = () => {
  const { replaceToken } = useAuth();
  const [enabled, setEnabled] = useState(null);
  const [setup, setSetup] = useState(null);
  const [recovery, setRecovery] = useState(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/users/mfa').then((r) => setEnabled(r.data.enabled)).catch((e) => setError(message(e)));
  }, []);

  const run = (fn) => async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await fn();
      setPassword('');
      setCode('');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const start = run(async () => setSetup((await api.post('/users/mfa/setup', { password })).data));
  const confirm = run(async () => {
    const { data } = await api.post('/users/mfa/enable', { code });
    replaceToken(data.token);
    setRecovery(data.recoveryCodes);
    setSetup(null);
    setEnabled(true);
  });
  const disable = run(async () => {
    await api.post('/users/mfa/disable', { password, code });
    setRecovery(null);
    setEnabled(false);
  });

  const codeField = (
    <TextField label="6-digit code from the app" required value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" />
  );
  const passwordField = (
    <TextField label="Your password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
  );

  return (
    <section className="panel" aria-labelledby="mfa-h">
      <div className="panel-header"><h2 id="mfa-h" className="text-sm font-semibold text-gray-900">Two-step sign-in</h2></div>
      <div className="panel-body space-y-3">
        {recovery && (
          <div className="p-3 border border-amber-300 bg-amber-50 rounded space-y-2" role="status">
            <p className="text-sm text-amber-900">Save these recovery codes now. They are shown once. Each one works once if you lose your phone.</p>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm text-gray-900">
              {recovery.map((c) => <li key={c}>{c}</li>)}
            </ul>
          </div>
        )}
        {enabled === null && !error && <p className="text-sm text-gray-500" role="status">Loading…</p>}
        {enabled === true && (
          <form onSubmit={disable} className="space-y-3" noValidate>
            <p className="text-sm text-emerald-800 font-medium">Two-step sign-in is on.</p>
            {passwordField}
            {codeField}
            <button type="submit" className="btn btn-secondary" disabled={busy || !password || !code}>Turn it off</button>
          </form>
        )}
        {enabled === false && !setup && (
          <form onSubmit={start} className="space-y-3" noValidate>
            <p className="text-sm text-gray-700">Ask for a code from your phone each time you sign in. You need an authenticator app such as Google Authenticator.</p>
            {passwordField}
            <button type="submit" className="btn btn-primary" disabled={busy || !password}>Set it up</button>
          </form>
        )}
        {setup && (
          <form onSubmit={confirm} className="space-y-3" noValidate>
            <p className="text-sm text-gray-700">In your authenticator app choose <strong>Enter a setup key</strong> and type this key:</p>
            <p className="font-mono text-sm break-all select-all border border-gray-200 rounded p-2">{setup.secret.match(/.{1,4}/g).join(' ')}</p>
            <a className="text-sm text-blue-700 hover:underline" href={setup.otpauthUrl}>Or open the app on this device</a>
            {codeField}
            <button type="submit" className="btn btn-primary" disabled={busy || !code}>Turn it on</button>
          </form>
        )}
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      </div>
    </section>
  );
};

/** Your own sign-in settings. */
const AccountPage = () => {
  const { user } = useAuth();
  return (
    <div className="space-y-4 max-w-xl">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">My account</h1>
        <p className="text-xs text-gray-500">{user?.email || user?.name}</p>
      </div>
      {user?.pinOnly ? (
        <p className="text-sm text-gray-600">
          You sign in with your name and PIN on this till. To change your PIN, ask your manager.
        </p>
      ) : (
        <PasswordPanel />
      )}
      {user?.platform && <TwoStepPanel />}
    </div>
  );
};

export default AccountPage;
