import React, { lazy, Suspense } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const LandingPage = lazy(() => import('../../pages/public/LandingPage'));

const Spinner = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="w-6 h-6 border-2 border-gray-300 border-t-gray-800 rounded-full animate-spin" />
  </div>
);

/**
 * Wraps the signed-in app. At the site root ("/") a visitor who is not signed in
 * sees the public landing page instead of being sent straight to the sign-in form.
 * Every other path, and every signed-in visitor, is untouched: the children render
 * exactly as before, including ProtectedRoute's own redirect to /login.
 */
const LandingGate = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  const { pathname } = useLocation();

  if (pathname !== '/') return children;
  // Do not flash the landing page at someone whose saved session is still being checked.
  if (loading) return <Spinner />;
  if (!isAuthenticated) {
    return (
      <Suspense fallback={<Spinner />}>
        <LandingPage />
      </Suspense>
    );
  }
  return children;
};

export default LandingGate;
