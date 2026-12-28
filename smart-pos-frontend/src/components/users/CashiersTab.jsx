import React, { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { cashierApi } from '../../services/userService';
import { fetchBranches } from '../../api/branchesApi';
import { useAuth } from '../../contexts/AuthContext';
import CashierPinModal from './CashierPinModal';
import { cardTable } from '../../lib/cardTable';

const when = (v) => (v ? new Date(v).toLocaleString() : 'Never');
const problemOf = (err, fallback) => err?.data?.error || err?.message || fallback;

/** Cashiers who sign in with a name and PIN. Admin: all branches. Manager: their own. */
const CashiersTab = () => {
  const { user } = useAuth();
  const isManager = user?.role === 'MANAGER';
  const [cashiers, setCashiers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // { mode: 'add' } | { mode: 'reset', cashier }
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);
  const [modalError, setModalError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setCashiers(await cashierApi.list());
    } catch (err) {
      setError(problemOf(err, 'Could not load cashiers.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    if (!isManager) fetchBranches().then((b) => setBranches(Array.isArray(b) ? b : b?.branches || [])).catch(() => setBranches([]));
  }, [load, isManager]);

  const close = () => {
    setModal(null);
    setIssued(null);
    setModalError('');
  };

  const submit = async ({ name, branchId, pin }) => {
    setBusy(true);
    setModalError('');
    try {
      if (modal.mode === 'add') {
        const res = await cashierApi.add({ name, branchId, pin });
        setIssued({ name: res.user.name, pin: res.temporaryPin });
      } else {
        const res = await cashierApi.resetPin(modal.cashier.id, pin);
        setIssued({ name: modal.cashier.name, pin: res.temporaryPin });
      }
      await load();
    } catch (err) {
      setModalError(problemOf(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (c) => {
    if (c.isActive && !window.confirm(`Deactivate ${c.name}? They will be signed out and unable to sign in.`)) return;
    try {
      await (c.isActive ? cashierApi.deactivate(c.id) : cashierApi.activate(c.id));
      await load();
    } catch (err) {
      setError(problemOf(err, 'Could not change the cashier.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-600">
          Cashiers sign in on an enrolled till with their name and a 6-digit PIN. They have no email or password.
        </p>
        <button onClick={() => setModal({ mode: 'add' })} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 shrink-0">
          + Add cashier
        </button>
      </div>

      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">{error}</div>}

      {loading ? (
        <div className="p-6 text-center text-gray-500" role="status">Loading cashiers…</div>
      ) : cashiers.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">No cashiers yet. Add the first one.</div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-x-auto">
          <table ref={cardTable} className="phone-cards min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                {['Name', 'Branch', 'Status', 'Last sign-in'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">{h}</th>
                ))}
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {cashiers.map((c) => (
                <tr key={c.id} className={c.isActive ? '' : 'bg-gray-50'}>
                  <td className="px-4 py-3 text-sm font-medium text-gray-900">
                    {c.name}
                    <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] bg-gray-100 text-gray-600">PIN only</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600">{c.branchId}</td>
                  <td className="px-4 py-3 text-sm">
                    {c.isActive ? (
                      <span className="px-2 py-0.5 rounded text-xs bg-green-100 text-green-700">Active</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-xs bg-red-100 text-red-700">Deactivated</span>
                    )}
                    {c.locked && (
                      <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-amber-100 text-amber-800">
                        <Lock className="w-3 h-3" aria-hidden="true" /> Locked
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">{when(c.lastLoginAt)}</td>
                  <td className="px-4 py-3 text-right text-sm whitespace-nowrap">
                    <button onClick={() => setModal({ mode: 'reset', cashier: c })} className="text-indigo-700 hover:text-indigo-900 mr-3">Reset PIN</button>
                    <button onClick={() => toggle(c)} className={c.isActive ? 'text-red-600 hover:text-red-800' : 'text-green-700 hover:text-green-900'}>
                      {c.isActive ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CashierPinModal
        open={Boolean(modal)}
        mode={modal?.mode}
        cashier={modal?.cashier}
        branches={branches}
        fixedBranch={isManager ? user?.branchId : undefined}
        onClose={close}
        onSubmit={submit}
        busy={busy}
        issued={issued}
        error={modalError}
      />
    </div>
  );
};

export default CashiersTab;
