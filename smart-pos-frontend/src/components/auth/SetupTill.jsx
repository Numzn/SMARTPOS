import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, Monitor } from 'lucide-react';
import { enrolDevice } from '../../api/devicesApi';
import { saveTillDevice } from '../../lib/tillDevice';

/**
 * "Set up this till": the one-time code a manager created (Users, Tills) turns
 * this browser or app into an enrolled till, so cashiers can sign in with a PIN.
 */
const SetupTill = () => {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await enrolDevice(code, name.trim());
      saveTillDevice({
        secret: res.deviceSecret,
        deviceId: res.device.id,
        name: res.device.name,
        tillId: res.device.till.id,
        tillName: res.device.till.name,
        branchId: res.device.branchId,
      });
      navigate('/login', { replace: true });
    } catch (err) {
      if (err?.status === 429) setError('Too many tries. Wait a few minutes, then try again.');
      else if (err?.data?.code === 'ENROL_CODE_INVALID') setError('That code is not valid or has expired. Ask your manager for a new one.');
      else if (err?.kind === 'network' || !err?.status) setError('Cannot reach the server. Check the connection and try again.');
      else setError(err?.data?.error || 'Could not set up this till.');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface p-6">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-xl border shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-2 text-gray-900">
          <Monitor className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          <h1 className="text-lg font-semibold">Set up this till</h1>
        </div>
        <p className="text-sm text-gray-500">
          Ask your manager for a till code (Users, then Tills). It works once and lasts 15 minutes.
        </p>
        {error && (
          <div role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-2">{error}</div>
        )}
        <div>
          <label htmlFor="till-code" className="label-sys">Till code</label>
          <input
            id="till-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={9}
            required
            placeholder="ABCD-2345"
            className="input-sys font-mono tracking-widest"
          />
        </div>
        <div>
          <label htmlFor="till-name" className="label-sys">Name for this device (optional)</label>
          <input id="till-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="input-sys" />
        </div>
        <button type="submit" disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length < 8} className="btn-primary w-full py-2">
          {busy ? (<><Loader2 className="w-4 h-4 animate-spin" /> Setting up…</>) : 'Set up this till'}
        </button>
        <p className="text-center text-xs text-gray-600">
          <Link to="/login" className="text-blue-700 hover:underline">Back to sign in</Link>
        </p>
      </form>
    </div>
  );
};

export default SetupTill;
