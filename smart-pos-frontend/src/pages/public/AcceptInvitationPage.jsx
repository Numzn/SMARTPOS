import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import PublicShell from './PublicShell';
import DoAndDont from './DoAndDont';
import { TextField } from '../../components/ui/Field';
import { publicApi, readError } from '../../lib/platformApi';

/**
 * Landing page for an invitation link: the company administrator link NUMZ sends on approval,
 * or a staff link sent by someone in a business (info.kind === 'STAFF'). The token never appears
 * anywhere except this URL's path and the two API calls below; the page asks
 * browsers not to send it onward as a referrer.
 */
const AcceptInvitationPage = () => {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .invitation(token)
      .then((d) => !cancelled && setInfo(d))
      .catch((e) => !cancelled && setLoadError(readError(e, 'This invitation link is invalid or has expired.').message));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setFields({});
    if (!info.accountExists && password !== confirm) {
      setFields({ confirm: 'The two passwords do not match.' });
      return;
    }
    setBusy(true);
    try {
      const out = await publicApi.accept(token, info.accountExists ? { password } : { name, password });
      setDone(out);
    } catch (err) {
      const r = readError(err);
      setError(r.message);
      setFields(r.fields);
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <PublicShell title="Invitation unavailable">
        <div className="panel panel-body text-sm text-gray-700" role="alert">{loadError}</div>
      </PublicShell>
    );
  }
  if (!info) {
    return <PublicShell title="Checking your invitation…"><p className="text-sm text-gray-500" role="status">One moment…</p></PublicShell>;
  }
  const staff = info.kind === 'STAFF';
  const endsOn = info.accessEndsAt ? new Date(info.accessEndsAt).toLocaleDateString() : null;
  if (done) {
    return (
      <PublicShell title="You are all set">
        <div className="panel panel-body space-y-3" role="status">
          <div className="flex items-center gap-2 text-emerald-800 font-medium">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" /> {done.company}
          </div>
          {staff ? (
            <p className="text-sm text-gray-700">
              {done.newAccount ? 'Your account is ready.' : `Your existing account now also works at ${done.company}.`} Sign in with {done.email}.
            </p>
          ) : (
            <>
              <p className="text-sm text-gray-700">
                {done.newAccount ? 'Your administrator account is ready.' : 'Your existing account now also administers this company.'}
              </p>
              <p className="text-sm text-gray-700">
                Your company’s workspace is ready. Sign in with {done.email} to add your products, invite your staff and set up your ZRA tax device.
              </p>
            </>
          )}
          <Link to="/login" className="btn btn-primary">Go to sign in</Link>
        </div>
      </PublicShell>
    );
  }

  if (info.needsOtherEmail) {
    return (
      <PublicShell title="This invitation needs a different email">
        <div className="panel panel-body space-y-3 text-sm text-gray-700" role="alert">
          <p>
            {info.email} is already used to sign in to the NUMZ platform. That login cannot also be used inside a
            business, so this invitation cannot be accepted.
          </p>
          <p>
            Ask {staff ? info.invitedBy || 'the person who invited you' : 'NUMZ'} to send the invitation for{' '}
            {info.company} to a different email address. You will choose your own password there.
          </p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell
      title={staff ? `Join ${info.company}` : `Set up ${info.company}`}
      subtitle={
        staff
          ? `${info.invitedBy || 'Someone'} invited you as ${info.roleLabel}${endsOn ? `, with access until ${endsOn}` : ''}.`
          : info.accountExists ? `Confirm it is you to become an administrator as ${info.email}.` : `Choose how you will sign in as ${info.email}.`
      }
    >
      <form onSubmit={submit} className="panel panel-body space-y-4" noValidate>
        {error && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{error}</div>}
        {info.accountExists ? (
          <>
            <p className="text-sm text-gray-700">{info.email} already has an account here, so there is no new password to create. Enter the password you already use to sign in with it. Nothing about that account changes except that you also work at {info.company}{staff ? ` as ${info.roleLabel}` : ' as an administrator'}.</p>
            <TextField label="Your current password" type="password" hint={`Forgotten it? Ask ${staff ? info.invitedBy || 'the person who invited you' : 'NUMZ'} to send the invitation to a different email address.`} required value={password} onChange={(e) => setPassword(e.target.value)} error={fields.password} autoComplete="current-password" />
          </>
        ) : (
          <>
            <TextField label="Your full name" required value={name} onChange={(e) => setName(e.target.value)} error={fields.name} autoComplete="name" />
            <TextField
              label="Choose a password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
              error={fields.password} autoComplete="new-password"
              hint="At least 10 characters. A few random words works well. Pasting from a password manager is fine."
            />
            <TextField label="Repeat the password" type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} error={fields.confirm} autoComplete="new-password" />
          </>
        )}
        {!info.accountExists && (
          <DoAndDont
            dos={['Choose a password only you know.', 'Keep it somewhere safe.']}
            donts={['Don’t use your name or email in it.', 'Don’t share this link or your password.']}
          />
        )}
        <button type="submit" className="btn btn-primary w-full py-2" disabled={busy}>
          {busy ? 'Please wait…' : info.accountExists ? (staff ? 'Confirm and join' : 'Confirm and become administrator') : 'Create my account'}
        </button>
        <p className="text-xs text-gray-500">This link works once and expires {new Date(info.expiresAt).toLocaleDateString()}.</p>
      </form>
    </PublicShell>
  );
};

export default AcceptInvitationPage;
