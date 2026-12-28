import React, { useState } from 'react';
import { api } from '../lib/apiClient';
import { useAuth } from '../contexts/AuthContext';
import { TextField } from '../components/ui/Field';
import TwoStepPanel from '../components/account/TwoStepPanel';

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

/** Your own sign-in settings. */
const AccountPage = () => {
  const { user } = useAuth();
  return (
    <div className="space-y-4 max-w-xl">
      <div>
        <h1 className="text-lg font-semibold text-gray-900 max-md:hidden">My account</h1>
        <p className="text-xs text-gray-500">{user?.email || user?.name}</p>
      </div>
      {user?.pinOnly ? (
        <p className="text-sm text-gray-600">
          You sign in with your name and PIN on this till. To change your PIN, ask your manager.
        </p>
      ) : (
        <PasswordPanel />
      )}
      {!user?.pinOnly && <TwoStepPanel />}
    </div>
  );
};

export default AccountPage;
