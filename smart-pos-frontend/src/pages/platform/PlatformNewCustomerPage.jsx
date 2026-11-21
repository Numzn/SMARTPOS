import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { TextField, TextAreaField } from '../../components/ui/Field';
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
  const [sameAdmin, setSameAdmin] = useState(true);
  const [approveNow, setApproveNow] = useState(true);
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
    const body = { ...form, approveNow };
    if (sameAdmin) {
      body.adminName = form.contactName;
      body.adminEmail = form.contactEmail;
    }
    try {
      const out = await platformApi.createCustomer(body);
      if (out.invitation) setCreated(out);
      else navigate('/platform/registrations', { replace: true });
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
        <p className="text-xs text-gray-500">Register a business on its behalf. No branch is created; the company sets that up itself.</p>
      </div>

      <form onSubmit={submit} className="space-y-6" noValidate>
        {error && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{error}</div>}

        <fieldset className="panel">
          <legend className="sr-only">Company</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Company</h2></div>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Registered company name" required value={form.legalName} onChange={set('legalName')} error={fields.legalName} />
            <TextField label="Trading name" value={form.tradingName} onChange={set('tradingName')} error={fields.tradingName} hint="Leave blank to use the registered name." />
            <TextField label="TPIN" value={form.tpin} onChange={set('tpin')} error={fields.tpin} />
            <TextField label="Address" value={form.address} onChange={set('address')} error={fields.address} />
          </div>
        </fieldset>

        <fieldset className="panel">
          <legend className="sr-only">Contact person</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">Contact person</h2></div>
          <div className="panel-body grid sm:grid-cols-2 gap-4">
            <TextField label="Full name" required value={form.contactName} onChange={set('contactName')} error={fields.contactName} autoComplete="off" />
            <TextField label="Email" type="email" required value={form.contactEmail} onChange={set('contactEmail')} error={fields.contactEmail} autoComplete="off" />
            <TextField label="Phone" type="tel" value={form.contactPhone} onChange={set('contactPhone')} error={fields.contactPhone} autoComplete="off" />
          </div>
        </fieldset>

        <fieldset className="panel">
          <legend className="sr-only">First company administrator</legend>
          <div className="panel-header"><h2 className="text-sm font-semibold text-gray-900">First company administrator</h2></div>
          <div className="panel-body space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="w-4 h-4" checked={sameAdmin} onChange={(e) => setSameAdmin(e.target.checked)} />
              Same person as the contact
            </label>
            {!sameAdmin && (
              <div className="grid sm:grid-cols-2 gap-4">
                <TextField label="Administrator name" required value={form.adminName} onChange={set('adminName')} error={fields.adminName} autoComplete="off" />
                <TextField label="Administrator email" type="email" required value={form.adminEmail} onChange={set('adminEmail')} error={fields.adminEmail} autoComplete="off" />
              </div>
            )}
            <p className="text-xs text-gray-500">They receive a one-time link and choose their own password. If they already have a SmartPOS account, they prove it with their existing password instead.</p>
          </div>
        </fieldset>

        <TextAreaField label="Internal notes" value={form.notes} onChange={set('notes')} error={fields.notes} rows={3} maxLength={1000} />

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="w-4 h-4 mt-0.5" checked={approveNow} onChange={(e) => setApproveNow(e.target.checked)} />
          <span>
            Approve and create the customer now
            <span className="block text-xs text-gray-500">Untick to save it as a pending registration for review.</span>
          </span>
        </label>

        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : approveNow ? 'Create customer' : 'Save for review'}</button>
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
