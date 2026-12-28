import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { SelectField } from '../ui/Field';
import { createEnrolmentCode, fetchDevices, fetchEnrollableTills, revokeDevice } from '../../api/devicesApi';
import { displayBranchCode } from '../../lib/branchCode';
import { cardTable } from '../../lib/cardTable';

const when = (v) => (v ? new Date(v).toLocaleString() : 'Never');
const problemOf = (err, fallback) => err?.data?.error || err?.message || fallback;

/** Enrol a browser or app as a till, see enrolled tills, switch one off. */
const TillsTab = () => {
  const [devices, setDevices] = useState([]);
  const [tills, setTills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [tillId, setTillId] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);
  const [modalError, setModalError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [d, t] = await Promise.all([fetchDevices(), fetchEnrollableTills()]);
      setDevices(d);
      setTills(t);
    } catch (err) {
      setError(problemOf(err, 'Could not load tills.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const close = () => {
    setOpen(false);
    setIssued(null);
    setTillId('');
    setModalError('');
  };

  const makeCode = async () => {
    if (!tillId) return setModalError('Choose a till.');
    setBusy(true);
    setModalError('');
    try {
      setIssued(await createEnrolmentCode(tillId));
    } catch (err) {
      setModalError(problemOf(err, 'Could not create the code.'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (d) => {
    if (!window.confirm(`Switch off ${d.name}? Everyone signed in on it is signed out, and it must be set up again.`)) return;
    try {
      await revokeDevice(d.id);
      await load();
    } catch (err) {
      setError(problemOf(err, 'Could not switch the device off.'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-600">
          A till has to be set up once before cashiers can sign in on it with a PIN. Create a code here, then type it
          on the till (Sign in, then “Set up this till”).
        </p>
        <button onClick={() => setOpen(true)} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 shrink-0">
          Set up a till
        </button>
      </div>

      {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">{error}</div>}

      {loading ? (
        <div className="p-6 text-center text-gray-500" role="status">Loading tills…</div>
      ) : devices.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">No tills are set up yet.</div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-x-auto">
          <table ref={cardTable} className="phone-cards min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                {['Device', 'Till', 'Branch', 'Set up', 'Last seen', 'Status'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">{h}</th>
                ))}
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {devices.map((d) => (
                <tr key={d.id} className={d.revokedAt ? 'bg-gray-50' : ''}>
                  <td className="px-4 py-3 text-sm font-medium text-gray-900">{d.name}</td>
                  <td className="px-4 py-3 text-sm text-gray-600">{d.till.name} <span className="text-gray-400">({d.till.code})</span></td>
                  <td className="px-4 py-3 text-sm text-gray-600">{displayBranchCode(d.branchId)}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{when(d.enrolledAt)}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{when(d.lastSeenAt)}</td>
                  <td className="px-4 py-3 text-sm">
                    {d.revokedAt ? (
                      <span className="px-2 py-0.5 rounded text-xs bg-red-100 text-red-700">Switched off</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded text-xs bg-green-100 text-green-700">Active</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-sm">
                    {!d.revokedAt && (
                      <button onClick={() => revoke(d)} className="text-red-600 hover:text-red-800">Switch off</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        onClose={close}
        title={issued ? 'Till code' : 'Set up a till'}
        size="sm"
        footer={
          issued ? (
            <button onClick={close} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700">Done</button>
          ) : (
            <>
              <button onClick={close} className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
              <button onClick={makeCode} disabled={busy} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50">
                {busy ? 'Creating…' : 'Create code'}
              </button>
            </>
          )
        }
      >
        {issued ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              On <strong>{issued.till.name}</strong>, open Sign in, choose “Set up this till” and type this code. It
              works once and lasts 15 minutes. It cannot be shown again.
            </p>
            <code data-testid="enrol-code" className="block px-3 py-3 bg-gray-100 rounded font-mono text-2xl tracking-widest text-center">{issued.code}</code>
            <p className="text-xs text-gray-500">Valid until {new Date(issued.expiresAt).toLocaleTimeString()}.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <SelectField label="Which till is this device?" required value={tillId} onChange={(e) => setTillId(e.target.value)}>
              <option value="">Choose a till…</option>
              {tills.map((t) => (<option key={t.id} value={t.id}>{t.name} — {t.registerName} ({displayBranchCode(t.branchId)})</option>))}
            </SelectField>
            {modalError && <p role="alert" className="text-red-600 text-xs">{modalError}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default TillsTab;
