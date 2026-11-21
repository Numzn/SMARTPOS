import React, { useState } from 'react';
import Pagination from '../../components/ui/Pagination';
import { platformApi } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';
import { actionLabel } from '../../components/platform/platformLabels';

const PAGE = 25;
const ACTIONS = [
  'REGISTRATION_SUBMITTED', 'REGISTRATION_APPROVED', 'REGISTRATION_REJECTED', 'CUSTOMER_CREATED_MANUAL',
  'TENANT_PROVISIONED', 'INVITATION_ISSUED', 'INVITATION_REVOKED', 'INVITATION_ACCEPTED',
  'TENANT_SUSPENDED', 'TENANT_REACTIVATED', 'PLATFORM_ACCESS_DENIED',
];

const PlatformAuditPage = () => {
  const [action, setAction] = useState('');
  const [offset, setOffset] = useState(0);
  const { data, error, loading } = usePlatformData(
    () => platformApi.audit({ action, page: Math.floor(offset / PAGE) + 1, pageSize: PAGE }),
    [action, offset]
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Platform audit log</h1>
        <p className="text-xs text-gray-500">NUMZ-side administration only. Customers’ own activity is in their own audit log. Tokens and passwords are never recorded.</p>
      </div>
      <div>
        <label htmlFor="audit-action" className="label-sys">Event</label>
        <select id="audit-action" className="input-sys max-w-xs" value={action} onChange={(e) => { setAction(e.target.value); setOffset(0); }}>
          <option value="">All events</option>
          {ACTIONS.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
        </select>
      </div>
      <div className="panel overflow-x-auto">
        {error ? <p className="panel-body text-red-700" role="alert">{error}</p> : (
          <table className="w-full text-sm">
            <caption className="sr-only">Platform audit log</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500 border-b border-surface-border">
                <th scope="col" className="px-4 py-2 font-medium">When</th>
                <th scope="col" className="px-4 py-2 font-medium">Event</th>
                <th scope="col" className="px-4 py-2 font-medium">By</th>
                <th scope="col" className="px-4 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {loading && <tr><td colSpan={4} className="px-4 py-6 text-center text-gray-500">Loading…</td></tr>}
              {!loading && data?.items.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-500">No events.</td></tr>}
              {!loading && data?.items.map((a) => (
                <tr key={a.id} className="align-top">
                  <td className="px-4 py-2.5 text-xs text-gray-500 whitespace-nowrap">{fmtDate(a.createdAt)}</td>
                  <td className="px-4 py-2.5 text-gray-900">{actionLabel(a.action)}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600">{a.actorEmail || 'Public / system'}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600">
                    {a.metadata ? Object.entries(a.metadata).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.total > 0 && <Pagination offset={offset} limit={PAGE} totalCount={data.total} onPageChange={setOffset} />}
      </div>
    </div>
  );
};

export default PlatformAuditPage;
