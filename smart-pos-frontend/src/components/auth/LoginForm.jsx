import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectivity } from '../../hooks/useConnectivity';
import { API_ROOT } from '../../lib/apiClient';
import { getHomeRouteForUser } from '../../lib/roleHome';
import { AlertCircle, Loader2 } from 'lucide-react';
import PinSignIn from './PinSignIn';
import { getTillDevice } from '../../lib/tillDevice';

const API_DISPLAY = API_ROOT.replace(/^https?:\/\//, '');

const LoginForm = () => {
  const { login, isAuthenticated, user, loading } = useAuth();
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });
  const [error, setError] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [otp, setOtp] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // On a till a manager has enrolled, cashiers see names and a PIN pad; managers can still choose email.
  const [useEmail, setUseEmail] = useState(false);
  const [, setDeviceChanged] = useState(0);
  // Live server reachability (lib/connectivity.js). The previous one-shot health
  // check left the form disabled until a page reload if the server was down at
  // load time; this re-enables it by itself the moment the server answers.
  const { status: connectivity } = useConnectivity();
  const apiStatus = connectivity === 'ONLINE' ? 'online' : connectivity === 'OFFLINE' ? 'offline' : 'checking';

  if (isAuthenticated) {
    return <Navigate to={getHomeRouteForUser(user)} replace />;
  }

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    if (error) setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError('');

    const result = await login(formData.email, formData.password, needsCode ? otp : undefined);
    if (result.success) {
      navigate(getHomeRouteForUser(result.user), { replace: true });
    } else {
      if (result.mfaRequired) {
        setNeedsCode(true);
        setOtp('');
      }
      setError(result.error || '');
    }
    setIsSubmitting(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <Loader2 className="w-6 h-6 animate-spin text-gray-500" />
      </div>
    );
  }

  if (getTillDevice() && !useEmail) {
    return <PinSignIn onUseEmail={() => setUseEmail(true)} onDeviceGone={() => setDeviceChanged((n) => n + 1)} />;
  }

  return (
    <div className="min-h-screen flex bg-surface">
      <div className="hidden lg:flex lg:w-[42%] bg-surface-sidebar text-gray-400 flex-col justify-between p-8">
        <div>
          <div className="text-white text-lg font-semibold tracking-tight">Smart POS</div>
          <div className="text-[10px] uppercase tracking-widest mt-1 text-gray-500">
            Point of Sale · Zambia
          </div>
        </div>
        <div className="space-y-4 text-sm">
          <p className="text-gray-500 leading-relaxed">
            Point of sale for retail shops. Sales, receipts, stock and cash drawers in one
            system.
          </p>
          <div className="font-mono text-xs text-gray-600 border border-white/10 rounded p-3 bg-black/20">
            <div>API · {API_DISPLAY}</div>
            <div className="mt-1 flex items-center gap-2">
              <span
                className={`status-dot ${
                  apiStatus === 'online' ? 'bg-emerald-500' : apiStatus === 'offline' ? 'bg-red-500' : 'bg-amber-500'
                }`}
              />
              {apiStatus === 'online' && 'Service online'}
              {apiStatus === 'offline' && 'Service offline'}
              {apiStatus === 'checking' && 'Checking…'}
            </div>
          </div>
        </div>
        <p className="text-[10px] text-gray-600">v2.0</p>
      </div>

      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="lg:hidden mb-6 max-md:mb-8 max-md:flex max-md:flex-col max-md:items-center max-md:text-center">
            <img src="/icon.svg" alt="" className="md:hidden mb-3 h-16 w-16" />
            <h1 className="text-lg font-semibold text-gray-900">Smart POS</h1>
            <p className="text-xs text-gray-500">Sign in to continue</p>
          </div>

          {apiStatus === 'offline' && (
            <div
              role="status"
              className="mb-4 flex gap-2 p-3 border border-amber-300 bg-amber-50 text-amber-900 text-xs rounded"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <strong>Can’t reach the server.</strong> Check this terminal’s network
                connection and try again. If the connection is fine, contact your administrator.
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="panel">
            <div className="panel-header">
              <h2 className="text-sm font-semibold text-gray-900">Operator login</h2>
            </div>
            <div className="panel-body space-y-4">
              {error && (
                <div className="flex gap-2 p-2 border border-red-200 bg-red-50 text-red-800 text-xs rounded">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label htmlFor="email" className="label-sys">
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={formData.email}
                  onChange={handleChange}
                  className="input-sys"
                />
              </div>

              <div>
                <label htmlFor="password" className="label-sys">
                  Password
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={formData.password}
                  onChange={handleChange}
                  className="input-sys"
                />
              </div>

              {needsCode && (
                <div>
                  <label htmlFor="otp" className="label-sys">
                    Code from your authenticator app
                  </label>
                  <input
                    id="otp"
                    name="otp"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    className="input-sys"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">Lost your phone? Enter one of your recovery codes.</p>
                </div>
              )}

              <button type="submit" disabled={isSubmitting || apiStatus === 'offline'} className="btn-primary w-full py-2">
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Authenticating…
                  </>
                ) : (
                  'Sign in'
                )}
              </button>
            </div>
          </form>

          <p className="mt-4 text-center text-xs text-gray-600">
            {getTillDevice() ? (
              <button type="button" onClick={() => setUseEmail(false)} className="text-blue-700 hover:underline">
                Cashier? Back to names and PIN
              </button>
            ) : (
              <Link to="/setup-till" className="text-blue-700 hover:underline">Set up this till</Link>
            )}
          </p>

          <p className="mt-2 text-center text-xs text-gray-600">
            New business?{' '}
            <Link to="/register" className="text-blue-700 hover:underline">Register your company</Link>
          </p>

        </div>
      </div>
    </div>
  );
};

export default LoginForm;
