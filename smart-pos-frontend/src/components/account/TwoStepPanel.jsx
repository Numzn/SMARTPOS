import React, { useEffect, useState } from 'react';
import { api } from '../../lib/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { TextField } from '../ui/Field';

const message = (e) => e?.data?.error || e?.message || 'Something went wrong.';

/** Set up or turn off the second sign-in step on your own account. */
const TwoStepPanel = () => {
  const { replaceToken, refreshUser } = useAuth();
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
    // A business that requires it stops asking once it is on.
    refreshUser();
  });
  const disable = run(async () => {
    await api.post('/users/mfa/disable', { password, code });
    setRecovery(null);
    setEnabled(false);
    refreshUser();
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

export default TwoStepPanel;
