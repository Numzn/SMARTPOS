import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { TextField } from '../../components/ui/Field';
import InvitationLinkDialog from '../../components/platform/InvitationLinkDialog';
import { platformApi, readError } from '../../lib/platformApi';

const EMPTY = {
  legalName: '', tradingName: '', tpin: '', address: '',
  contactName: '', contactEmail: '', contactPhone: '',
  adminName: '', adminEmail: '', notes: '',
};

/** Manual registration by a platform owner (e.g. after a phone call or visit). */
const PlatformNewCustomerPage = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [fields, setFields] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    const body = { ...form, approveNow: true, adminName: form.contactName, adminEmail: form.contactEmail };
    try {
      const out = await platformApi.createCustomer(body);
      if (out.invitation) setCreated(out);
      else navigate(`/platform/customers/${out.tenant.id}`, { replace: true });
    } catch (err) {
      const r = readError(err);
      setError(r.message);
      setFields(r.fields);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <Link to="/platform/customers" className="inline-flex items-center gap-1 text-sm text-indigo-700 hover:underline">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Customers
      </Link>
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Add a customer</h1>
        <p className="text-xs text-gray-500">Fill this in, then send the customer the link you are given. That is all.</p>
      </div>

      <form onSubmit={submit} className="space-y-6" noValidate>
        {error && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{error}</div>}

        <fieldset className="panel">
          <legend className="sr-only">Business and administrator</legend>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Business name" required value={form.legalName} onChange={set('legalName')} error={fields.legalName || fields.tradingName} />
            <TextField label="TPIN" value={form.tpin} onChange={set('tpin')} error={fields.tpin} hint="Optional." />
            <TextField label="Administrator name" required value={form.contactName} onChange={set('contactName')} error={fields.contactName || fields.adminName} autoComplete="off" />
            <TextField label="Administrator email" type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={fields.contactEmail || fields.adminEmail} autoComplete="off" />
            <TextField label="Phone" type="tel" value={form.contactPhone} onChange={set('contactPhone')} error={fields.contactPhone} autoComplete="off" hint="Optional." />
          </div>
        </fieldset>

        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Create customer'}</button>
          <Link to="/platform/customers" className="btn btn-secondary">Cancel</Link>
        </div>
      </form>

      <InvitationLinkDialog
        invitation={created?.invitation}
        company={created?.tenant?.tradingName}
        onClose={() => navigate(`/platform/customers/${created.tenant.id}`, { replace: true })}
      />
    </div>
  );
};

export default PlatformNewCustomerPage;
