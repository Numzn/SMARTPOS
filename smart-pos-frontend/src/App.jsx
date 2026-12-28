import React, { lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import LoginForm from './components/auth/LoginForm';
import ProtectedRoute from './components/auth/ProtectedRoute';
import LandingGate from './components/auth/LandingGate';
import MainLayout from './components/layout/MainLayout';
import { getHomeRouteForUser } from './lib/roleHome';
import PlatformRoute from './components/platform/PlatformRoute';
import PlatformLayout from './components/platform/PlatformLayout';

// Eager: the till and the landing screen. A cashier must never wait on a chunk
// fetch mid-queue, and on a shaky connection a lazy Cashier route could fail to
// load at exactly the wrong moment.
import CashierPage from './pages/CashierPage';
import Dashboard from './components/dashboard/Dashboard';
import { screens } from './lib/screens';

// Lazy: back-office screens most users never open in a given session. These
// carry the bulk of the bundle (report tabs, purchasing, admin) and are always
// reached by deliberate navigation, where a brief load is acceptable.
const ProductsPage = lazy(screens['/products']);
const InventoryPage = lazy(screens['/inventory']);
const ReportsPage = lazy(screens['/reports']);
const SalesPage = lazy(screens['/sales']);
const SettingsPage = lazy(screens['/settings']);
const DevicesPage = lazy(screens['/devices']);
const UsersPage = lazy(screens['/users']);
const CashRegisterPage = lazy(screens['/cash-register']);
const CustomersPage = lazy(screens['/customers']);
const SuppliersPage = lazy(screens['/suppliers']);
const PurchaseOrdersPage = lazy(screens['/purchasing']);
const ZraSyncPage = lazy(screens['/zra-sync']);
const AuditLogPage = lazy(screens['/audit']);
const RolesPage = lazy(screens['/roles']);

// NUMZ platform administration and the public registration / invitation pages.
const PlatformDashboardPage = lazy(() => import('./pages/platform/PlatformDashboardPage'));
const PlatformCustomersPage = lazy(() => import('./pages/platform/PlatformCustomersPage'));
const PlatformCustomerDetailPage = lazy(() => import('./pages/platform/PlatformCustomerDetailPage'));
const PlatformNewCustomerPage = lazy(() => import('./pages/platform/PlatformNewCustomerPage'));
const PlatformRegistrationsPage = lazy(() => import('./pages/platform/PlatformRegistrationsPage'));
const AccountPage = lazy(screens['/account']);
const PlatformAuditPage = lazy(() => import('./pages/platform/PlatformAuditPage'));
const PlatformEmailsPage = lazy(() => import('./pages/platform/PlatformEmailsPage'));
const RegisterCustomerPage = lazy(() => import('./pages/public/RegisterCustomerPage'));
const AcceptInvitationPage = lazy(() => import('./pages/public/AcceptInvitationPage'));
const SetupTill = lazy(() => import('./components/auth/SetupTill'));

// The default landing route and the catch-all fallback both need to depend
// on who's logged in — a CASHIER has no Dashboard workspace at all (see
// navItems.js's DASHBOARD_ITEM), so both must resolve to /cashier for them
// and /dashboard for everyone else, never a hard-coded /dashboard.
function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={getHomeRouteForUser(user)} replace />;
}

function App() {
  return (
    <AuthProvider>
      <Router future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        {/* dvh, as in the app shell: a phone counts its address bar in 100vh, so the page would
            scroll by the bar's height and lift the bottom tabs off the bottom of the screen. */}
        <div className="min-h-screen supports-[height:100dvh]:min-h-dvh bg-surface">
          <Routes>
            {/* Public Routes */}
            <Route path="/login" element={<LoginForm />} />
            <Route
              path="/register"
              element={
                <React.Suspense fallback={null}>
                  <RegisterCustomerPage />
                </React.Suspense>
              }
            />
            <Route
              path="/setup-till"
              element={
                <React.Suspense fallback={null}>
                  <SetupTill />
                </React.Suspense>
              }
            />
            <Route
              path="/invite/:token"
              element={
                <React.Suspense fallback={null}>
                  <AcceptInvitationPage />
                </React.Suspense>
              }
            />

            {/* NUMZ platform administration (separate shell from the customer POS) */}
            <Route
              path="/platform"
              element={
                <PlatformRoute>
                  <PlatformLayout />
                </PlatformRoute>
              }
            >
              <Route index element={<PlatformDashboardPage />} />
              <Route path="customers" element={<PlatformCustomersPage />} />
              <Route path="customers/new" element={<PlatformNewCustomerPage />} />
              <Route path="customers/:id" element={<PlatformCustomerDetailPage />} />
              <Route path="registrations" element={<PlatformRegistrationsPage />} />
              <Route path="audit" element={<PlatformAuditPage />} />
              <Route path="emails" element={<PlatformEmailsPage />} />
              <Route path="account" element={<AccountPage />} />
            </Route>

            {/* Protected Routes */}
            <Route
              path="/"
              element={
                <LandingGate>
                  <ProtectedRoute>
                    <MainLayout />
                  </ProtectedRoute>
                </LandingGate>
              }
            >
              <Route index element={<HomeRedirect />} />
              <Route path="account" element={<AccountPage />} />
              <Route
                path="dashboard"
                element={
                  <ProtectedRoute requiredRole={['SUPERVISOR', 'MANAGER', 'ADMIN', 'VIEWER', 'AUDITOR']}>
                    <Dashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="sales"
                element={
                  <ProtectedRoute requiredPermission={['sales:read', 'sales:refund']}>
                    <SalesPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="cashier"
                element={
                  <ProtectedRoute requiredPermission={['sales:write', 'sales:read']}>
                    <CashierPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="cash-register"
                element={
                  <ProtectedRoute requiredPermission={['shifts:operate', 'shifts:recordMovement', 'shifts:reconcile', 'shifts:viewAll']}>
                    <CashRegisterPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="products"
                element={
                  <ProtectedRoute requiredPermission="products:read">
                    <ProductsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="inventory"
                element={
                  <ProtectedRoute requiredPermission="inventory:read">
                    <InventoryPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="customers"
                element={
                  <ProtectedRoute requiredPermission="customers:read">
                    <CustomersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="suppliers"
                element={
                  <ProtectedRoute requiredPermission="suppliers:read">
                    <SuppliersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="purchasing"
                element={
                  <ProtectedRoute requiredPermission="purchasing:read">
                    <PurchaseOrdersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="reports"
                element={
                  <ProtectedRoute requiredPermission="reports:read">
                    <ReportsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="users"
                element={
                  <ProtectedRoute requiredPermission="users:read">
                    <UsersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="settings"
                element={
                  <ProtectedRoute requiredPermission="settings:read">
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="devices"
                element={
                  <ProtectedRoute requiredPermission="settings:read">
                    <DevicesPage />
                  </ProtectedRoute>
                }
              />
              {/* zra:read, deliberately not zra:status — the lightweight
                  connectivity permission every till holds must never open
                  this page. */}
              <Route
                path="zra-sync"
                element={
                  <ProtectedRoute requiredPermission="zra:read">
                    <ZraSyncPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="roles"
                element={
                  <ProtectedRoute requiredPermission="roles:manage">
                    <RolesPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="audit"
                element={
                  <ProtectedRoute requiredPermission="audit:read">
                    <AuditLogPage />
                  </ProtectedRoute>
                }
              />
            </Route>

            {/* Catch all redirect */}
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </div>
      </Router>
    </AuthProvider>
  );
}

export default App;
