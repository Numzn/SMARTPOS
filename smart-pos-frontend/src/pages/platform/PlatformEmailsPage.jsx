import React, { useState } from 'react';
import { platformApi, readError } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';

const FILTERS = [
  ['FAILED', 'Failed'],
  ['PENDING', 'Waiting to send'],
  ['SENT', 'Sent'],
  ['CANCELLED', 'Cancelled'],
  ['', 'All'],
];

const STATUS_TEXT = {
  FAILED: 'Failed',
  PENDING: 'Waiting to send',
  SENDING: 'Sending',
  SENT: 'Sent',
  CANCELLED: 'Cancelled',
};

/**
 * Platform email queue. Failed invitation emails stay here until someone resends
 * them. A resend creates a fresh one-time link at send time; the old link is
 * never shown again, and nothing here ever displays a link or token.
 */
const PlatformEmailsPage = () => {
  const [status, setStatus] = useState('FAILED');
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const { data, error, loading, reload } = usePlatformData(
    () => platformApi.emails(status ? { status } : {}),
    [status]
  );

  const resend = async (email) => {
    setBusyId(email.id);
    setActionError('');
    setMessage('');
    try {
      await platformApi.resendEmail(email.id);
      setMessage(`The invitation to ${email.recipientEmail} is queued again.`);
      reload();
    } catch (e) {
      setActionError(readError(e).message);
    } finally {
      setBusyId(null);
    }
  };

  const counts = data?.counts || {};

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Emails</h1>
        <p className="text-xs text-gray-500">
          Invitation emails to new customers. Each email is retried automatically; a failed one stays here until you resend it.
        </p>
      </div>

      {message && <p className="panel panel-body text-sm text-green-800" role="status">{message}</p>}
      {actionError && <p className="panel panel-body text-sm text-red-700" role="alert">{actionError}</p>}

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="email-status" className="label-sys">Show</label>
          <select id="email-status" className="input-sys max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
            {FILTERS.map(([value, label]) => (
              <option key={value || 'all'} value={value}>
                {label}{value && counts[value] !== undefined ? ` (${counts[value]})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="panel overflow-x-auto">
        {error ? <p className="panel-body text-red-700" role="alert">{error}</p> : (
          <table className="w-full text-sm">
            <caption className="sr-only">Invitation emails</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500 border-b border-surface-border">
                <th scope="col" className="px-4 py-2 font-medium">Business</th>
                <th scope="col" className="px-4 py-2 font-medium">Sent to</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium">Attempts</th>
                <th scope="col" className="px-4 py-2 font-medium">Last updated</th>
                <th scope="col" className="px-4 py-2 font-medium">Problem</th>
                <th scope="col" className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {loading && <tr><td colSpan={7} className="px-4 py-6 text-center text-gray-500">Loading…</td></tr>}
              {!loading && data?.emails.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No emails here.</td></tr>}
              {!loading && data?.emails.map((email) => (
                <tr key={email.id} className="align-top">
                  <td className="px-4 py-2.5 text-gray-900">{email.tenant ? email.tenant.tradingName : '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600 break-all">{email.recipientEmail}</td>
                  <td className="px-4 py-2.5 text-gray-900">{STATUS_TEXT[email.status] || email.status}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600">{email.attempts}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-500 whitespace-nowrap">{fmtDate(email.updatedAt)}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600 max-w-xs break-words">{email.lastError || ''}</td>
                  <td className="px-4 py-2.5 text-right">
                    {email.status === 'FAILED' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busyId === email.id}
                        onClick={() => resend(email)}
                        aria-label={`Resend invitation to ${email.recipientEmail}`}
                      >
                        {busyId === email.id ? 'Resending…' : 'Resend'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default PlatformEmailsPage;
