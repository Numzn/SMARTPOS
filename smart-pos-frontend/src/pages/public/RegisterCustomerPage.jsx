import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import PublicShell from './PublicShell';
import DoAndDont from './DoAndDont';
import { TextField } from '../../components/ui/Field';
import { publicApi, readError } from '../../lib/platformApi';
import { solveChallenge } from '../../lib/registrationChallenge';

// Asks the server for a puzzle and solves it. Started as the page opens, so it is ready by the time
// the form is filled in.
const preparePuzzle = async () => {
  const { challenge } = await publicApi.registrationChallenge();
  return { challenge, proof: await solveChallenge(challenge) };
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const EMPTY = {
  legalName: '', tradingName: '', tpin: '', address: '',
  contactName: '', contactEmail: '', contactPhone: '',
  adminName: '', adminEmail: '', notes: '',
  website: '', // honeypot: hidden from people, filled by bots
};

/**
 * Public self-registration. It only records an application for NUMZ to review;
 * it creates no account, no company and no credentials, and it makes no claim
 * about approval.
 */
const RegisterCustomerPage = () => {
  const [form, setForm] = useState(EMPTY);
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const puzzle = useRef(null);

  useEffect(() => {
    puzzle.current = preparePuzzle().catch(() => null);
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    // The person registering is the administrator.
    const body = { ...form, adminName: form.contactName, adminEmail: form.contactEmail };
    try {
      // The form check. If the first puzzle was not ready or has gone stale, get a fresh one and try once more.
      let attempt = (await puzzle.current) || (await preparePuzzle());
      try {
        await publicApi.register({ ...body, ...attempt });
      } catch (err) {
        if (!(err && err.data && err.data.code === 'CHALLENGE_FAILED')) throw err;
        await pause(1700); // the server wants a moment between getting a puzzle and sending the form
        attempt = await preparePuzzle();
        await publicApi.register({ ...body, ...attempt });
      }
      setDone(true);
    } catch (err) {
      const r = readError(err);
      setError(r.message);
      setFields(r.fields);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <PublicShell title="Registration received">
        <div className="panel panel-body space-y-3" role="status">
          <div className="flex items-center gap-2 text-emerald-800 font-medium">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" /> Thank you
          </div>
          <p className="text-sm text-gray-700">
            NUMZ will check your details. If approved, you get a one-time link to choose your password.
            No password is sent by email. There is nothing else to do for now.
          </p>
          <p className="text-sm text-gray-700">If you do not hear from us, contact NUMZ and quote the email address you used.</p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell wide title="Register your business" subtitle="Fill in this form once. You do not need a password yet.">
      <form onSubmit={submit} className="space-y-5" noValidate>
        <ol className="panel panel-body list-decimal pl-8 space-y-1 text-sm text-gray-700" aria-label="What happens next">
          <li>You send this form.</li>
          <li>NUMZ checks it and sends you a one-time link.</li>
          <li>You open the link and choose your password.</li>
        </ol>
        <p className="text-sm text-gray-700">Once NUMZ approves your business you can sign in, add your products and set up your own ZRA tax device. Selling needs that device.</p>
        <DoAndDont
          dos={['Use your registered business name.', 'Use your own email address. It becomes your sign-in.', 'Wait for NUMZ to contact you.']}
          donts={['Don’t send the form twice.', 'Don’t use a shared or borrowed email.', 'Don’t send anyone a password. NUMZ never asks for it.']}
        />
        {error && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{error}</div>}

        <fieldset className="panel">
          <legend className="sr-only">Your business and you</legend>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Business name" required value={form.legalName} onChange={set('legalName')} error={fields.legalName || fields.tradingName} autoComplete="organization" />
            <TextField label="TPIN" value={form.tpin} onChange={set('tpin')} error={fields.tpin} hint="Optional." />
            <TextField label="Your full name" required value={form.contactName} onChange={set('contactName')} error={fields.contactName || fields.adminName} autoComplete="name" />
            <TextField label="Your email" type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={fields.contactEmail || fields.adminEmail} autoComplete="email" />
            <TextField label="Phone" type="tel" value={form.contactPhone} onChange={set('contactPhone')} error={fields.contactPhone} autoComplete="tel" hint="Optional." />
          </div>
        </fieldset>

        {/* Honeypot: invisible and unreachable for people and assistive tech. */}
        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
          <label>Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} /></label>
        </div>

        <button type="submit" className="btn btn-primary w-full py-2" disabled={busy}>{busy ? 'Sending…' : 'Submit registration'}</button>
      </form>
    </PublicShell>
  );
};

export default RegisterCustomerPage;
