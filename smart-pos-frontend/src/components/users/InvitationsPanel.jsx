import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { invitationApi, ROLE_LABELS } from '../../services/userService';
import { fetchBranches } from '../../api/branchesApi';
import InviteStaffModal from './InviteStaffModal';
import { cardTable } from '../../lib/cardTable';

const problemOf = (err, fallback) => err?.data?.error || err?.message || fallback;
const when = (v) => (v ? new Date(v).toLocaleString() : '—');

const STATUS = {
  WAITING: ['Sending…', 'bg-blue-100 text-blue-700'],
  SENT: ['Sent', 'bg-green-100 text-green-700'],
  FAILED: ['Email failed', 'bg-red-100 text-red-700'],
  EXPIRED: ['Expired', 'bg-gray-100 text-gray-600'],
  ACCEPTED: ['Accepted', 'bg-emerald-100 text-emerald-800'],
  REVOKED: ['Cancelled', 'bg-gray-100 text-gray-600'],
};

/** Staff invitations by email (Owner and Admin): invite, see where each stands, resend, cancel. */
const InvitationsPanel = () => {
  const [data, setData] = useState(null);
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');
  const [link, setLink] = useState(null); // { email, url } shown once while email is off
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await invitationApi.list());
    } catch (err) {
      setError(problemOf(err, 'Could not load invitations.'));
    }
  }, []);

  useEffect(() => {
    load();
    fetchBranches().then((b) => setBranches(Array.isArray(b) ? b : b?.branches || [])).catch(() => setBranches([]));
  }, [load]);

  const showResult = (res, verb) => {
    if (res.invitePath) {
      setLink({ email: res.email, url: `${window.location.origin}${res.invitePath}` });
      setCopied(false);
    } else {
      setNotice(`${verb} ${res.email}.`);
    }
  };

  const send = async (body) => {
    setBusy(true);
    setModalError('');
    try {
      const res = await invitationApi.create(body);
      setOpen(false);
      showResult(res, 'Invitation sent to');
      await load();
    } catch (err) {
      setModalError(problemOf(err, 'Could not send the invitation.'));
    } finally {
      setBusy(false);
    }
  };

  const resend = async (inv) => {
    setError('');
    setNotice('');
    try {
      showResult(await invitationApi.resend(inv.id), 'Invitation sent again to');
      await load();
    } catch (err) {
      setError(problemOf(err, 'Could not resend.'));
    }
  };

  const revoke = async (inv) => {
    if (!window.confirm(`Cancel the invitation to ${inv.email}? Their link will stop working.`)) return;
    setError('');
    try {
      await invitationApi.revoke(inv.id);
      await load();
    } catch (err) {
      setError(problemOf(err, 'Could not cancel.'));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const allowed = data?.allowedRoles || [];
  return (
    <section className="space-y-3" aria-labelledby="inv-h">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="inv-h" className="text-lg font-semibold text-gray-900">Invitations</h2>
          <p className="text-sm text-gray-600">
            {data && !data.emailEnabled
              ? 'Email is switched off, so you are shown each link once to hand over yourself.'
              : 'Staff join by an emailed one-time link and choose their own password.'}
          </p>
        </div>
        {allowed.length > 0 && (
          <button onClick={() => { setOpen(true); setModalError(''); setNotice(''); }} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 shrink-0">
            + Invite staff
          </button>
        )}
      </div>

      {notice && <div role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">{notice}</div>}
      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">{error}</div>}

      {data && data.invitations.length > 0 && (
        <div className="bg-white rounded-lg shadow overflow-x-auto">
          <table ref={cardTable} className="phone-cards min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                {['Email', 'Role', 'Status', 'Invited by', 'Link expires'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">{h}</th>
                ))}
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {data.invitations.map((inv) => {
                const [label, tone] = STATUS[inv.status] || [inv.status, 'bg-gray-100 text-gray-600'];
                const closed = inv.status === 'ACCEPTED' || inv.status === 'REVOKED';
                return (
                  <tr key={inv.id}>
                    <td className="px-4 py-3 text-sm text-gray-900">{inv.email}</td>
                    <td className="px-4 py-3 text-sm text-gray-700">
                      {ROLE_LABELS[inv.role] || inv.role}
                      {inv.accessEndsAt && <span className="block text-xs text-gray-500">until {new Date(inv.accessEndsAt).toLocaleDateString()}</span>}
                    </td>
                    <td className="px-4 py-3 text-sm"><span className={`px-2 py-0.5 rounded text-xs ${tone}`}>{label}</span></td>
                    <td className="px-4 py-3 text-sm text-gray-500">{inv.invitedBy || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">{when(inv.expiresAt)}</td>
                    <td className="px-4 py-3 text-right text-sm whitespace-nowrap">
                      {!closed && (
                        <>
                          <button onClick={() => resend(inv)} className="text-indigo-700 hover:text-indigo-900 mr-3">Resend</button>
                          <button onClick={() => revoke(inv)} className="text-red-600 hover:text-red-800">Cancel</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.invitations.length === 0 && (
        <div className="bg-white rounded-lg shadow p-6 text-center text-sm text-gray-500">No invitations yet.</div>
      )}

      <InviteStaffModal open={open} allowedRoles={allowed} branches={branches} onClose={() => setOpen(false)} onSubmit={send} busy={busy} error={modalError} />

      <Modal
        open={Boolean(link)}
        onClose={() => setLink(null)}
        title="Give this link to the person"
        size="md"
        footer={<button onClick={() => setLink(null)} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700">Done</button>}
      >
        {link && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              Email is off, so nothing was sent to <strong>{link.email}</strong>. Send them this link yourself. It works once, lasts
              72 hours, and cannot be shown again.
            </p>
            <div className="flex items-center gap-2">
              <code data-testid="invite-link" className="flex-1 px-3 py-2 bg-gray-100 rounded text-xs break-all">{link.url}</code>
              <button onClick={copy} className="px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 shrink-0">
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
};

export default InvitationsPanel;
