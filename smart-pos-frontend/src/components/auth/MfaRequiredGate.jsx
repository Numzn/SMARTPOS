import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import TwoStepPanel from '../account/TwoStepPanel';

/**
 * Shown instead of the app to an Administrator whose business requires two-step
 * sign-in and who has not set it up yet. Setting it up (or signing out) are the
 * only ways forward; the server refuses everything else with MFA_SETUP_REQUIRED.
 */
const MfaRequiredGate = () => {
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center gap-2 text-gray-900">
          <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          <h1 className="text-lg font-semibold">Two-step sign-in is required</h1>
        </div>
        <p className="text-sm text-gray-600">
          Your company requires two-step sign-in for administrators. Set it up with an authenticator app to carry on.
        </p>
        <TwoStepPanel />
        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login');
          }}
          className="text-sm text-gray-600 underline"
        >
          Sign out
        </button>
      </div>
    </div>
  );
};

export default MfaRequiredGate;
