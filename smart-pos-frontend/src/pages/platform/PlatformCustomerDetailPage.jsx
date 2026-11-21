import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, PauseCircle, PlayCircle, Mail } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import { TextField, TextAreaField, LiveStatus } from '../../components/ui/Field';
import StatusBadge from '../../components/platform/StatusBadge';
import InvitationLinkDialog from '../../components/platform/InvitationLinkDialog';
import { platformApi, readError } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';
import { actionLabel } from '../../components/platform/platformLabels';

const Row = ({ label, children }) => (
  <div className="py-2 grid grid-cols-3 gap-3 text-sm">
    <dt className="text-gray-500">{label}</dt>
    <dd className="col-span-2 text-gray-900 break-words">{children || '—'}</dd>
  </div>
);

const PlatformCustomerDetailPage = () => {
  const { id } = useParams();
  const { data: c, error, loading, reload } = usePlatformData(() => platformApi.customer(id), [id]);
  const [modal, setModal] = useState(null); // 'suspend' | 'invite'
  const [reason, setReason] = useState('');
  const [confirmSlug, setConfirmSlug] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [message, setMessage] = useState('');
  const [invite, setInvite] = useState(null);

  if (loading && !c) return <p className="text-gray-500" role="status">Loading…</p>;
  if (error) return <p className="text-red-700" role="alert">{error}</p>;
  if (!c) return null;

  const open = (name) => {
    setFormError('');
    setReason('');
    setConfirmSlug('');
    setInviteEmail(c.registration?.adminEmail || '');
    setModal(name);
  };
  const run = async (fn, done) => {
    setBusy(true);
    setFormError('');
    try {
      const out = await fn();
      setModal(null);
      if (done) setMessage(done(out));
      reload();
      return out;
    } catch (e) {
      setFormError(readError(e).message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const suspend = () =>
    run(() => platformApi.suspend(c.id, { reason, confirmSlug: c.isLegacyDataOwner ? confirmSlug : undefined }), () => `${c.tradingName} is suspended. Their records are kept.`);
  const reactivate = () => run(() => platformApi.reactivate(c.id), () => `${c.tradingName} is active again.`);
  const sendInvite = async () => {
    const out = await run(() => platformApi.issueInvitation(c.id, inviteEmail));
    if (out) setInvite(out.invitation);
  };
  const revoke = (inv) => run(() => platformApi.revokeInvitation(c.id, inv.id), () => `Invitation for ${inv.email} was revoked.`);

  const hasAdmin = c.members.some((m) => m.role === 'TENANT_ADMIN' && m.isActive);

  return (
    <div className="space-y-6">
      <Link to="/platform/customers" className="inline-flex items-center gap-1 text-sm text-indigo-700 hover:underline">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Customers
      </Link>

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-lg font-semibold text-gray-900">{c.tradingName}</h1>
            <StatusBadge value={c.status} />
          </div>
          <p className="text-xs text-gray-500">{c.legalName} · identifier <code>{c.slug}</code></p>
        </div>
        <div className="flex gap-2">
          {c.status === 'ACTIVE' ? (
            <button type="button" className="btn btn-secondary" onClick={() => open('suspend')}>
              <PauseCircle className="w-4 h-4" aria-hidden="true" /> Suspend
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={reactivate}>
              <PlayCircle className="w-4 h-4" aria-hidden="true" /> Reactivate
            </button>
          )}
        </div>
      </div>

      <LiveStatus message={message} />
      {message && <div className="p-3 text-sm border border-emerald-200 bg-emerald-50 text-emerald-900 rounded">{message}</div>}
      {formError && !modal && <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-800 rounded" role="alert">{formError}</div>}

      {c.status === 'SUSPENDED' && (
        <div className="p-3 text-sm border border-red-200 bg-red-50 text-red-900 rounded" role="status">
          <strong>Suspended {fmtDate(c.suspendedAt)}.</strong> {c.suspendedReason} All of this customer’s people are signed out of access; no records have been deleted.
        </div>
      )}
      {c.isLegacyDataOwner && (
        <div className="p-3 text-sm border border-indigo-200 bg-indigo-50 text-indigo-900 rounded">
          This is the original SmartPOS workspace. It owns the existing business data; suspending it locks everyone using it today.
        </div>
      )}
      {!c.isLegacyDataOwner && c.status === 'ACTIVE' && (
        <div className="p-3 text-sm border border-amber-200 bg-amber-50 text-amber-900 rounded">
          This customer’s workspace is not available yet: the company can be administered and its people invited, but it cannot trade until per-customer business data is released.
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <section className="panel" aria-labelledby="profile-h">
          <div className="panel-header"><h2 id="profile-h" className="text-sm font-semibold text-gray-900">Company</h2></div>
          <dl className="px-4 divide-y divide-surface-border">
            <Row label="TPIN">{c.tpin}</Row>
            <Row label="Country">{c.country}</Row>
            <Row label="Address">{c.address}</Row>
            <Row label="Contact">{c.contactName}</Row>
            <Row label="Email">{c.contactEmail}</Row>
            <Row label="Phone">{c.contactPhone}</Row>
            <Row label="Registered">{c.registration ? `${c.registration.source === 'MANUAL' ? 'Added by NUMZ' : 'Self-registered'} · ${fmtDate(c.registration.createdAt)}` : fmtDate(c.createdAt)}</Row>
          </dl>
        </section>

        <section className="panel" aria-labelledby="people-h">
          <div className="panel-header"><h2 id="people-h" className="text-sm font-semibold text-gray-900">People</h2></div>
          {c.members.length === 0 ? (
            <p className="panel-body text-sm text-gray-500">Nobody has joined yet. The first administrator appears here once they accept their invitation.</p>
          ) : (
            <ul className="divide-y divide-surface-border">
              {c.members.map((m) => (
                <li key={m.userId} className="px-4 py-2.5 text-sm flex justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-gray-900 truncate">{m.name || m.email}</div>
                    <div className="text-xs text-gray-500 truncate">{m.email}</div>
                  </div>
                  <div className="text-xs text-gray-600 shrink-0 text-right">
                    {m.role === 'TENANT_ADMIN' ? 'Company administrator' : 'Member'}
                    <div className="text-gray-400">{m.lastLoginAt ? `Last sign-in ${fmtDate(m.lastLoginAt)}` : 'Never signed in'}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel" aria-labelledby="inv-h">
        <div className="panel-header flex items-center justify-between gap-3">
          <h2 id="inv-h" className="text-sm font-semibold text-gray-900">Administrator invitations</h2>
          {c.status === 'ACTIVE' && (
            <button type="button" className="btn btn-secondary !py-1" onClick={() => open('invite')}>
              <Mail className="w-3.5 h-3.5" aria-hidden="true" /> {hasAdmin ? 'Invite another administrator' : 'Send new invitation'}
            </button>
          )}
        </div>
        {c.invitations.length === 0 ? (
          <p className="panel-body text-sm text-gray-500">No invitations.</p>
        ) : (
          <ul className="divide-y divide-surface-border">
            {c.invitations.map((inv) => (
              <li key={inv.id} className="px-4 py-2.5 text-sm flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <span className="text-gray-900">{inv.email}</span>
                  <div className="text-xs text-gray-500">Sent {fmtDate(inv.createdAt)} · {inv.status === 'PENDING' ? `expires ${fmtDate(inv.expiresAt)}` : inv.usedAt ? `accepted ${fmtDate(inv.usedAt)}` : ''}</div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge value={inv.status} />
                  {inv.status === 'PENDING' && (
                    <button type="button" className="text-xs text-red-700 hover:underline" disabled={busy} onClick={() => revoke(inv)}>
                      Revoke<span className="sr-only"> invitation for {inv.email}</span>
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="audit-h">
        <div className="panel-header"><h2 id="audit-h" className="text-sm font-semibold text-gray-900">Activity</h2></div>
        {c.audit.length === 0 ? (
          <p className="panel-body text-sm text-gray-500">No activity recorded.</p>
        ) : (
          <ul className="divide-y divide-surface-border">
            {c.audit.map((a) => (
              <li key={a.id} className="px-4 py-2.5 text-sm flex justify-between gap-3">
                <div>
                  <span className="text-gray-900">{actionLabel(a.action)}</span>
                  {a.actorEmail && <span className="text-xs text-gray-500"> · {a.actorEmail}</span>}
                  {a.metadata?.reason && <div className="text-xs text-gray-600">Reason: {a.metadata.reason}</div>}
                </div>
                <span className="text-xs text-gray-500 shrink-0">{fmtDate(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={modal === 'suspend'}
        onClose={busy ? undefined : () => setModal(null)}
        title={`Suspend ${c.tradingName}?`}
        description="Everyone at this company is blocked on their very next request. Nothing is deleted, and you can reactivate at any time."
        footer={
          <>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setModal(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || reason.trim().length < 5 || (c.isLegacyDataOwner && confirmSlug !== c.slug)} onClick={suspend}>
              {busy ? 'Suspending…' : 'Suspend customer'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <TextAreaField label="Reason (kept in the audit log)" required value={reason} onChange={(e) => setReason(e.target.value)} hint="At least 5 characters." maxLength={500} />
          {c.isLegacyDataOwner && (
            <TextField label={`Type “${c.slug}” to confirm`} value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} autoComplete="off" />
          )}
          {formError && <p className="text-sm text-red-700" role="alert">{formError}</p>}
        </div>
      </Modal>

      <Modal
        open={modal === 'invite'}
        onClose={busy ? undefined : () => setModal(null)}
        title="Send a new invitation"
        description="Any earlier unused invitation for the same email is cancelled. The link is shown once."
        footer={
          <>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setModal(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !inviteEmail.trim()} onClick={sendInvite}>{busy ? 'Creating…' : 'Create invitation'}</button>
          </>
        }
      >
        <TextField label="Administrator email" type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} autoComplete="off" />
        {formError && <p className="mt-3 text-sm text-red-700" role="alert">{formError}</p>}
      </Modal>

      <InvitationLinkDialog invitation={invite} company={c.tradingName} onClose={() => setInvite(null)} />
    </div>
  );
};

export default PlatformCustomerDetailPage;
