import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, UserPlus } from 'lucide-react';
import Pagination from '../../components/ui/Pagination';
import StatusBadge from '../../components/platform/StatusBadge';
import { platformApi } from '../../lib/platformApi';
import { usePlatformData, fmtDate } from '../../components/platform/usePlatformData';

const PAGE = 20;

const PlatformCustomersPage = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading } = usePlatformData(
    () => platformApi.customers({ search: debounced, status, page: Math.floor(offset / PAGE) + 1, pageSize: PAGE }),
    [debounced, status, offset]
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Customers</h1>
          <p className="text-xs text-gray-500">Every company on the platform.</p>
        </div>
        <Link to="/platform/customers/new" className="btn btn-primary">
          <UserPlus className="w-4 h-4" aria-hidden="true" /> Add customer
        </Link>
      </div>

      <div className="flex gap-3 flex-wrap items-end">
        <div className="flex-1 min-w-[220px]">
          <label htmlFor="cust-search" className="label-sys">Search</label>
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input id="cust-search" className="input-sys pl-9" placeholder="Name, TPIN, email or identifier" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <div>
          <label htmlFor="cust-status" className="label-sys">Status</label>
          <select id="cust-status" className="input-sys" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
            <option value="">All</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
          </select>
        </div>
      </div>

      <div className="panel overflow-x-auto">
        {error ? (
          <p className="panel-body text-red-700" role="alert">{error}</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Customers</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500 border-b border-surface-border">
                <th scope="col" className="px-4 py-2 font-medium">Customer</th>
                <th scope="col" className="px-4 py-2 font-medium">Contact</th>
                <th scope="col" className="px-4 py-2 font-medium">Status</th>
                <th scope="col" className="px-4 py-2 font-medium text-right">People</th>
                <th scope="col" className="px-4 py-2 font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {loading && (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && data?.items.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">No customers match.</td></tr>
              )}
              {!loading && data?.items.map((c) => (
                <tr key={c.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => navigate(`/platform/customers/${c.id}`)}>
                  <td className="px-4 py-3">
                    <Link to={`/platform/customers/${c.id}`} className="font-medium text-indigo-800 hover:underline" onClick={(e) => e.stopPropagation()}>
                      {c.tradingName}
                    </Link>
                    <div className="text-xs text-gray-500">{c.slug}{c.tpin ? ` · TPIN ${c.tpin}` : ''}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-700">
                    {c.contactName}
                    <div className="text-xs text-gray-500">{c.contactEmail}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={c.status} />
                    {c.isLegacyDataOwner && <div className="text-[11px] text-gray-500 mt-1">Original workspace</div>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{c.memberCount}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{fmtDate(c.createdAt)}</td>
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

export default PlatformCustomersPage;
