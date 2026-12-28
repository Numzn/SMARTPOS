import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, ArrowLeft, UserRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectivity } from '../../hooks/useConnectivity';
import { fetchTillStaff } from '../../api/devicesApi';
import { getTillDevice, clearTillDevice } from '../../lib/tillDevice';
import { getHomeRouteForUser } from '../../lib/roleHome';
import PinPad from './PinPad';
import { pinErrorMessage } from './pinErrors';

const RETRY_MS = 2000;

/**
 * "Who is selling?": name tiles for this till's branch, then the PIN pad.
 * Shown instead of the email form on a device a manager has enrolled.
 */
const PinSignIn = ({ onUseEmail, onDeviceGone }) => {
  const device = getTillDevice();
  const { pinLogin } = useAuth();
  const navigate = useNavigate();
  const [staff, setStaff] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const { status } = useConnectivity();
  // The names could not be fetched because the server was out of reach.
  const unreachable = useRef(false);
  // Read when needed, never a reason to load again: the form around this one draws again on
  // every failed request, so loading on each of those would never stop while the line is down.
  const deviceGone = useRef(onDeviceGone);
  useEffect(() => {
    deviceGone.current = onDeviceGone;
  });

  const load = useCallback(() => {
    setStaff(null);
    setLoadError('');
    unreachable.current = false;
    fetchTillStaff()
      .then((res) => setStaff(res.staff || []))
      .catch((err) => {
        if (err?.status === 401 || err?.data?.code === 'DEVICE_NOT_ENROLLED') {
          clearTillDevice();
          deviceGone.current?.();
          return;
        }
        unreachable.current = !err?.status || err.status === 502 || err.status === 504;
        setLoadError(err?.data?.error || 'Cannot reach the server. Check the connection and try again.');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Back in touch with the server: fetch the names without being asked. A moment later, so
  // that a line that comes and goes cannot turn this into a flood.
  useEffect(() => {
    if (status !== 'ONLINE' || !unreachable.current) return undefined;
    const timer = setTimeout(load, RETRY_MS);
    return () => clearTimeout(timer);
  }, [status, load]);

  const submit = useCallback(
    async (pin) => {
      if (!selected) return;
      setBusy(true);
      setError('');
      const result = await pinLogin(selected.id, pin);
      if (result.success) {
        navigate(getHomeRouteForUser(result.user), { replace: true });
        return;
      }
      if (result.code === 'DEVICE_NOT_ENROLLED') {
        clearTillDevice();
        onDeviceGone?.();
        return;
      }
      setError(pinErrorMessage(result));
      setResetKey((k) => k + 1);
      setBusy(false);
    },
    [selected, pinLogin, navigate, onDeviceGone]
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface p-6">
      <div className="w-full max-w-sm bg-white rounded-xl border shadow-sm p-6 space-y-5">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">{selected ? `Hello, ${selected.name}` : 'Who is selling?'}</h1>
          <p className="text-xs text-gray-500">{device?.tillName ? `${device.tillName} · Smart POS` : 'Smart POS'}</p>
        </div>

        {error && (
          <div role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-2">
            {error}
          </div>
        )}

        {!selected && (
          <>
            {staff === null && !loadError && (
              <div className="flex justify-center py-6" role="status" aria-label="Loading names">
                <Loader2 className="w-5 h-5 animate-spin text-gray-500" />
              </div>
            )}
            {loadError && (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">{loadError}</p>
                <button type="button" onClick={load} className="btn-primary w-full py-2">Try again</button>
              </div>
            )}
            {staff && staff.length === 0 && (
              <p className="text-sm text-gray-600">No cashiers are set up for this branch yet. Ask your manager to add you.</p>
            )}
            {staff && staff.length > 0 && (
              <ul className="grid grid-cols-2 gap-3">
                {staff.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(s);
                        setError('');
                      }}
                      className="w-full min-h-[56px] flex items-center gap-2 px-3 py-3 border border-gray-300 rounded-lg text-left hover:bg-gray-50 hover:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <UserRound className="w-4 h-4 text-gray-500 shrink-0" aria-hidden="true" />
                      <span className="text-sm font-medium text-gray-900 truncate">{s.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {selected && (
          <div className="space-y-4">
            <PinPad onComplete={submit} disabled={busy} resetKey={resetKey} label={`PIN for ${selected.name}`} />
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setError('');
                setResetKey((k) => k + 1);
              }}
              className="w-full flex items-center justify-center gap-1 text-sm text-gray-600 hover:text-gray-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Not you? Choose another name
            </button>
          </div>
        )}

        <p className="text-center text-xs text-gray-600">
          Manager or administrator?{' '}
          <button type="button" onClick={onUseEmail} className="text-blue-700 hover:underline">
            Use email and password
          </button>
        </p>
      </div>
    </div>
  );
};

export default PinSignIn;
