import React, { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useIdleLock } from '../../hooks/useIdleLock';
import { IDLE_LOCK_MINUTES, getTillDevice, clearTillDevice } from '../../lib/tillDevice';
import PinPad from './PinPad';
import { pinErrorMessage } from './pinErrors';
import { useBackToClose } from '../../hooks/useBackToClose';

/**
 * The screen guard for a PIN-only cashier on an enrolled till: locks after
 * 10 idle minutes (with 30 seconds' warning) or when the cashier chooses.
 * The cart and shift stay as they are; the same cashier's PIN opens it.
 * It stops casual use of an unattended till. The server (session limits,
 * device checks, revocation) is the real boundary.
 */
const IdleLockGuard = () => {
  const { user, locked, lock, pinLogin, logout } = useAuth();
  const navigate = useNavigate();
  const active = Boolean(user?.pinOnly) && Boolean(getTillDevice());
  // The business sets the time (Users, Security); until the profile arrives the default applies.
  const minutes = user?.security?.idleLockMinutes || IDLE_LOCK_MINUTES;
  const { warning } = useIdleLock({ enabled: active && !locked, minutes, onLock: lock });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const unlock = useCallback(
    async (pin) => {
      setBusy(true);
      setError('');
      const result = await pinLogin(user.id, pin);
      if (!result.success) {
        if (result.code === 'DEVICE_NOT_ENROLLED') {
          clearTillDevice();
          logout();
          navigate('/login');
          return;
        }
        setError(pinErrorMessage(result));
        setResetKey((k) => k + 1);
      }
      setBusy(false);
    },
    [user, pinLogin, logout, navigate]
  );

  const leave = () => {
    logout();
    navigate('/login');
  };

  // Back does nothing while locked, instead of moving the screens behind the lock.
  useBackToClose(active && locked, () => {});

  if (!active) return null;
  return (
    <>
      {warning && !locked && (
        <div role="status" aria-live="polite" className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] bg-amber-100 border border-amber-300 text-amber-900 text-sm rounded px-4 py-2 shadow">
          This screen will lock soon. Touch it to keep working.
        </div>
      )}
      {locked && (
        <div role="dialog" aria-modal="true" aria-label="Screen locked" className="fixed inset-0 z-[100] bg-white flex items-center justify-center p-6">
          <div className="w-full max-w-sm space-y-5 text-center">
            <Lock className="w-6 h-6 mx-auto text-gray-500" aria-hidden="true" />
            <div>
              <h1 className="text-lg font-semibold text-gray-900">Locked</h1>
              <p className="text-sm text-gray-600">{user.name}, enter your PIN to carry on.</p>
            </div>
            {error && <div role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-2">{error}</div>}
            <PinPad onComplete={unlock} disabled={busy} resetKey={resetKey} label={`PIN for ${user.name}`} />
            <button type="button" onClick={leave} className="text-sm text-gray-600 hover:text-gray-900 underline">
              Not you? Switch cashier
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default IdleLockGuard;
