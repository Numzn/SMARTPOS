import React, { useEffect, useState } from 'react';
import { securityApi } from '../../services/userService';
import { useAuth } from '../../contexts/AuthContext';
import { TextField } from '../ui/Field';

const problemOf = (err, fallback) => err?.data?.error || err?.message || fallback;

/** Business security rules (Admin only): screen lock time for PIN tills, and required two-step sign-in. */
const SecurityTab = () => {
  const { refreshUser } = useAuth();
  const [saved, setSaved] = useState(null);
  const [minutes, setMinutes] = useState('10');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    securityApi
      .get()
      .then((s) => {
        setSaved(s);
        setMinutes(String(s.idleLockMinutes));
      })
      .catch((err) => setError(problemOf(err, 'Could not load security settings.')));
  }, []);

  const save = async (changes, message) => {
    setBusy(true);
    setError('');
    setOk('');
    try {
      const next = await securityApi.save(changes);
      setSaved(next);
      setMinutes(String(next.idleLockMinutes));
      setOk(message);
      refreshUser();
    } catch (err) {
      setError(problemOf(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  if (!saved && !error) return <div className="p-6 text-center text-gray-500" role="status">Loading…</div>;
  return (
    <div className="space-y-4 max-w-xl">
      {ok && <div role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">{ok}</div>}
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">{error}</div>}
      {saved && (
        <>
          <form
            className="panel"
            onSubmit={(e) => {
              e.preventDefault();
              save({ idleLockMinutes: Number(minutes) }, 'Lock time saved.');
            }}
          >
            <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Till screen lock</h2></div>
            <div className="panel-body space-y-3">
              <p className="text-sm text-gray-600">A cashier signed in with a PIN has their screen locked after this long without a touch. Their PIN opens it again.</p>
              <TextField label="Lock after (minutes)" type="number" min={5} max={60} value={minutes} onChange={(e) => setMinutes(e.target.value)} hint="From 5 to 60. The default is 10." />
              <button type="submit" className="btn btn-primary" disabled={busy || String(saved.idleLockMinutes) === minutes}>Save</button>
            </div>
          </form>
          <section className="panel">
            <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Two-step sign-in for administrators</h2></div>
            <div className="panel-body space-y-3">
              <p className="text-sm text-gray-600">
                {saved.requireMfaForAdmins
                  ? 'Required. Administrators and owners must use an authenticator app to use the system.'
                  : 'Not required. Turn it on to make every administrator and owner use an authenticator app. Set it up on your own account first (My account).'}
              </p>
              <button
                type="button"
                className={saved.requireMfaForAdmins ? 'btn btn-secondary' : 'btn btn-primary'}
                disabled={busy}
                onClick={() => save({ requireMfaForAdmins: !saved.requireMfaForAdmins }, saved.requireMfaForAdmins ? 'Two-step sign-in is no longer required.' : 'Two-step sign-in is now required for administrators.')}
              >
                {saved.requireMfaForAdmins ? 'Stop requiring it' : 'Require it'}
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
};

export default SecurityTab;
