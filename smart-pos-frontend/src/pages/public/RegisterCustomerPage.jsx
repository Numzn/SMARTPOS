import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import PublicShell from './PublicShell';
import { TextField, TextAreaField } from '../../components/ui/Field';
import { publicApi, readError } from '../../lib/platformApi';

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
  const [sameAdmin, setSameAdmin] = useState(true);
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    const body = { ...form };
    if (sameAdmin) {
      body.adminName = form.contactName;
      body.adminEmail = form.contactEmail;
    }
    try {
      await publicApi.register(body);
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
            NUMZ will review your details. If approved, the administrator you named receives a one-time
            link to set up their own sign-in. Nothing is created until then, and no password is sent by email.
          </p>
          <p className="text-sm text-gray-700">If you do not hear from us, contact NUMZ and quote the email address you used.</p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell wide title="Register your business" subtitle="Tell us about your company. NUMZ reviews every registration before anything is set up.">
      <form onSubmit={submit} className="space-y-5" noValidate>
        {error && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{error}</div>}

        <fieldset className="panel">
          <legend className="sr-only">Company</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Company</h2></div>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Registered company name" required value={form.legalName} onChange={set('legalName')} error={fields.legalName} autoComplete="organization" />
            <TextField label="Trading name" value={form.tradingName} onChange={set('tradingName')} error={fields.tradingName} hint="If different from the registered name." />
            <TextField label="TPIN" value={form.tpin} onChange={set('tpin')} error={fields.tpin} />
            <TextField label="Address" value={form.address} onChange={set('address')} error={fields.address} autoComplete="street-address" />
          </div>
        </fieldset>

        <fieldset className="panel">
          <legend className="sr-only">Contact person</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Contact person</h2></div>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Full name" required value={form.contactName} onChange={set('contactName')} error={fields.contactName} autoComplete="name" />
            <TextField label="Email" type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={fields.contactEmail} autoComplete="email" />
            <TextField label="Phone" type="tel" value={form.contactPhone} onChange={set('contactPhone')} error={fields.contactPhone} autoComplete="tel" />
          </div>
        </fieldset>

        <fieldset className="panel">
          <legend className="sr-only">Company administrator</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Who will administer your account?</h2></div>
          <div className="panel-body space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="w-4 h-4" checked={sameAdmin} onChange={(e) => setSameAdmin(e.target.checked)} />
              The contact person above
            </label>
            {!sameAdmin && (
              <div className="grid sm:grid-cols-2 gap-4">
                <TextField label="Administrator name" required value={form.adminName} onChange={set('adminName')} error={fields.adminName} autoComplete="off" />
                <TextField label="Administrator email" type="email" required value={form.adminEmail} onChange={set('adminEmail')} error={fields.adminEmail} autoComplete="off" />
              </div>
            )}
          </div>
        </fieldset>

        <TextAreaField label="Anything we should know? (optional)" value={form.notes} onChange={set('notes')} error={fields.notes} rows={3} maxLength={1000} />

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
