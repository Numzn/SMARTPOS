import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import { TextAreaField, LiveStatus } from '../../components/ui/Field';
import StatusBadge from '../../components/platform/StatusBadge';
import InvitationLinkDialog from '../../components/platform/InvitationLinkDialog';
import { platformApi, readError } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';

const PAGE = 20;

// Plain words for why an application looks like one we already know about.
const WHY = {
  TPIN: 'Same tax number (TPIN)',
  ADMIN_EMAIL: 'Same administrator email',
  CONTACT_EMAIL: 'Same contact email',
  COMPANY_NAME: 'Same company name',
  EXISTING_ACCOUNT: 'This email already has an account',
};
const WITH = { APPLICATION: 'application', CUSTOMER: 'customer', ACCOUNT: 'account' };
const describe = (d) => `${WHY[d.kind] || d.kind}: ${d.with.name}${WITH[d.with.type] ? ` (${WITH[d.with.type]}${d.with.status && d.with.type !== 'ACCOUNT' ? `, ${d.with.status.toLowerCase()}` : ''})` : ''}`;

const DuplicateNotes = ({ items }) => {
  if (!items || items.length === 0) return null;
  const blocking = items.some((d) => d.severity === 'block');
  return (
    <ul
      className={`mt-2 text-xs rounded border px-2 py-1.5 space-y-0.5 ${blocking ? 'border-red-200 bg-red-50 text-red-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
      aria-label="Looks like a business we already know"
    >
      {items.map((d, i) => <li key={`${d.kind}-${d.with.id}-${i}`}>{describe(d)}</li>)}
    </ul>
  );
};
const TABS = [
  ['PENDING', 'Pending'],
  ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'],
  ['', 'All'],
];

const PlatformRegistrationsPage = () => {
  const [status, setStatus] = useState('PENDING');
  const [offset, setOffset] = useState(0);
  const [approving, setApproving] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [invite, setInvite] = useState(null);

  const { data, error, loading, reload } = usePlatformData(
    () => platformApi.registrations({ status, page: Math.floor(offset / PAGE) + 1, pageSize: PAGE }),
    [status, offset]
  );

  const needsYes = !!approving && (approving.duplicates || []).some((d) => d.severity === 'block');

  const doApprove = async () => {
    setBusy(true);
    setFormError('');
    try {
      const out = await platformApi.approve(approving.id, acknowledged ? { acknowledgeDuplicates: true } : {});
      setApproving(null);
      setMessage(out.created ? `${out.tenant.tradingName} is now a customer.` : `${out.tenant.tradingName} was already approved.`);
      if (out.emailQueued) {
        setMessage(`${out.tenant.tradingName} is now a customer. The invitation email to ${out.registration.adminEmail} is queued. If it cannot be delivered, resend it from Emails.`);
      }
      if (out.invitation) setInvite({ ...out.invitation, company: out.tenant.tradingName });
      reload();
    } catch (e) {
      setFormError(readError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const doReject = async () => {
    setBusy(true);
    setFormError('');
    try {
      await platformApi.reject(rejecting.id, reason);
      setMessage(`${rejecting.tradingName} was rejected.`);
      setRejecting(null);
      setReason('');
      reload();
    } catch (e) {
      setFormError(readError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Registrations</h1>
        <p className="text-xs text-gray-500">Review applications from businesses. Approving creates the customer and an invitation for its first administrator.</p>
      </div>
      <LiveStatus message={message} />
      {message && <div className="p-3 text-sm border border-emerald-200 bg-emerald-50 text-emerald-900 rounded">{message}</div>}

      <div role="tablist" aria-label="Registration status" className="flex gap-1 border-b border-surface-border">
        {TABS.map(([value, label]) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={status === value}
            onClick={() => { setStatus(value); setOffset(0); }}
            className={`px-3 py-2 text-sm border-b-2 -mb-px focus:outline-none focus:ring-2 focus:ring-indigo-400 ${status === value ? 'border-indigo-600 text-indigo-800 font-medium' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="panel overflow-x-auto">
        {error ? <p className="panel-body text-red-700" role="alert">{error}</p> : (
          <table className="w-full text-sm">
            <caption className="sr-only">Registrations</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500 border-b border-surface-border">
                <th scope="col" className="px-4 py-2 font-medium">Business</th>
                <th scope="col" className="px-4 py-2 font-medium">First administrator</th>
                <th scope="col" className="px-4 py-2 font-medium">Source</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium">Received</th>
                <th scope="col" className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {loading && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">Loading…</td></tr>}
              {!loading && data?.items.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-500">No registrations here.</td></tr>}
              {!loading && data?.items.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{r.tradingName}</div>
                    <div className="text-xs text-gray-500">{r.legalName}{r.tpin ? ` · TPIN ${r.tpin}` : ''}</div>
                    <div className="text-xs text-gray-500">{r.contactName} · {r.contactEmail}{r.contactPhone ? ` · ${r.contactPhone}` : ''}</div>
                    {r.notes && <div className="text-xs text-gray-600 mt-1 italic">“{r.notes}”</div>}
                    {r.rejectionReason && <div className="text-xs text-red-700 mt-1">Rejected: {r.rejectionReason}</div>}
                    {r.status === 'PENDING' && <DuplicateNotes items={r.duplicates} />}
                  </td>
                  <td className="px-4 py-3 text-gray-700">{r.adminName}<div className="text-xs text-gray-500">{r.adminEmail}</div></td>
                  <td className="px-4 py-3"><StatusBadge value={r.source} /></td>
                  <td className="px-4 py-3">
                    <StatusBadge value={r.status} />
                    {r.tenant && <div className="text-xs mt-1"><Link className="text-indigo-700 hover:underline" to={`/platform/customers/${r.tenant.id}`}>Open customer</Link></div>}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{fmtDate(r.createdAt)}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {r.status === 'PENDING' && (
                      <div className="flex gap-2 justify-end">
                        <button type="button" className="btn btn-primary !py-1" onClick={() => { setFormError(''); setAcknowledged(false); setApproving(r); }}>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" /> Approve<span className="sr-only"> {r.tradingName}</span>
                        </button>
                        <button type="button" className="btn btn-secondary !py-1" onClick={() => { setFormError(''); setReason(''); setRejecting(r); }}>
                          <X className="w-3.5 h-3.5" aria-hidden="true" /> Reject<span className="sr-only"> {r.tradingName}</span>
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.total > 0 && <Pagination offset={offset} limit={PAGE} totalCount={data.total} onPageChange={setOffset} />}
      </div>

      <Modal
        open={!!approving}
        onClose={busy ? undefined : () => setApproving(null)}
        title="Approve this registration?"
        description={approving ? `${approving.tradingName} will become a customer and ${approving.adminEmail} will be invited as its first administrator.` : ''}
        footer={
          <>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setApproving(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || (needsYes && !acknowledged)} onClick={doApprove}>{busy ? 'Approving…' : 'Approve and create customer'}</button>
          </>
        }
      >
        {approving && <DuplicateNotes items={approving.duplicates} />}
        {needsYes && (
          <label className="mt-3 flex items-start gap-2 text-sm text-gray-800">
            <input type="checkbox" className="mt-0.5" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
            <span>I have checked: this is a different business that happens to share this tax number.</span>
          </label>
        )}
        <ul className="mt-3 text-sm text-gray-700 list-disc pl-5 space-y-1">
          <li>Next, you get a one-time link. Copy it and send it to this person.</li>
          <li>They choose their own password. You never need to know it.</li>
        </ul>
        {formError && <p className="mt-3 text-sm text-red-700" role="alert">{formError}</p>}
      </Modal>

      <Modal
        open={!!rejecting}
        onClose={busy ? undefined : () => setRejecting(null)}
        title="Reject this registration"
        description={rejecting ? rejecting.tradingName : ''}
        footer={
          <>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setRejecting(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || reason.trim().length < 5} onClick={doReject}>{busy ? 'Rejecting…' : 'Reject registration'}</button>
          </>
        }
      >
        <TextAreaField label="Reason (kept in the audit log)" required value={reason} onChange={(e) => setReason(e.target.value)} hint="At least 5 characters." maxLength={500} />
        {formError && <p className="mt-3 text-sm text-red-700" role="alert">{formError}</p>}
      </Modal>

      <InvitationLinkDialog invitation={invite} company={invite?.company} onClose={() => setInvite(null)} />
    </div>
  );
};

export default PlatformRegistrationsPage;
