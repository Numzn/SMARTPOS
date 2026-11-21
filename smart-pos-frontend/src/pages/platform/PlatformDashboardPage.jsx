import React from 'react';
import { Link } from 'react-router-dom';
import { Building2, Inbox, PauseCircle, Sparkles, UserPlus } from 'lucide-react';
import StatCard from '../../components/ui/StatCard';
import { platformApi } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';
import { actionLabel } from '../../components/platform/platformLabels';


const PlatformDashboardPage = () => {
  const { data, error, loading } = usePlatformData(() => platformApi.overview(), []);

  if (loading) return <p className="text-gray-500" role="status">Loading…</p>;
  if (error) return <p className="text-red-700" role="alert">{error}</p>;
  const { counts, recentRegistrations, recentAudit } = data;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Platform overview</h1>
          <p className="text-xs text-gray-500">Customers, registrations and recent administration activity.</p>
        </div>
        <Link to="/platform/customers/new" className="btn btn-primary">
          <UserPlus className="w-4 h-4" aria-hidden="true" /> Add customer
        </Link>
      </div>

      <section aria-label="Key figures" className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Active customers" value={counts.activeCustomers} icon={Building2} />
        <Link to="/platform/registrations" className="block focus:outline-none focus:ring-2 focus:ring-indigo-400 rounded">
          <StatCard title="Pending registrations" value={counts.pendingRegistrations} icon={Inbox} tone={counts.pendingRegistrations ? 'text-amber-700' : ''} />
        </Link>
        <StatCard title="Suspended" value={counts.suspendedCustomers} icon={PauseCircle} tone={counts.suspendedCustomers ? 'text-red-700' : ''} />
        <StatCard title="New in 7 days" value={counts.newThisWeek} icon={Sparkles} />
        <StatCard title="Awaiting first admin" value={counts.awaitingAdmin} icon={UserPlus} />
      </section>

      <div className="grid lg:grid-cols-2 gap-6">
        <section className="panel" aria-labelledby="pending-h">
          <div className="panel-header flex items-center justify-between">
            <h2 id="pending-h" className="text-sm font-semibold text-gray-900">Waiting for review</h2>
            <Link to="/platform/registrations" className="text-xs text-indigo-700 hover:underline">View all</Link>
          </div>
          {recentRegistrations.length === 0 ? (
            <p className="panel-body text-sm text-gray-500">Nothing is waiting. New registrations appear here.</p>
          ) : (
            <ul className="divide-y divide-surface-border">
              {recentRegistrations.map((r) => (
                <li key={r.id} className="px-4 py-3 text-sm flex justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900 truncate">{r.tradingName}</div>
                    <div className="text-xs text-gray-500 truncate">{r.contactName} · {r.contactEmail}</div>
                  </div>
                  <div className="text-xs text-gray-500 shrink-0">{fmtDate(r.createdAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="activity-h">
          <div className="panel-header flex items-center justify-between">
            <h2 id="activity-h" className="text-sm font-semibold text-gray-900">Recent activity</h2>
            <Link to="/platform/audit" className="text-xs text-indigo-700 hover:underline">Audit log</Link>
          </div>
          {recentAudit.length === 0 ? (
            <p className="panel-body text-sm text-gray-500">No activity recorded yet.</p>
          ) : (
            <ul className="divide-y divide-surface-border">
              {recentAudit.map((a) => (
                <li key={a.id} className="px-4 py-2.5 text-sm flex justify-between gap-3">
                  <span className="text-gray-900">{actionLabel(a.action)}</span>
                  <span className="text-xs text-gray-500 shrink-0">{fmtDate(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

export default PlatformDashboardPage;
