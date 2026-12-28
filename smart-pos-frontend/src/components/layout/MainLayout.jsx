import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { Menu, Search, Bell, ChevronLeft } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { useZraStatus } from '../../hooks/useZraStatus';
import { DASHBOARD_ITEM, NAV_SECTIONS } from './navItems';
import Sidebar from './Sidebar';
import PhoneNav, { phoneTabs } from './PhoneNav';
import PhoneToast from './PhoneToast';
import { prefetchScreens } from '../../lib/screens';
import { useIsPhone } from '../../hooks/useMediaQuery';
import ConnectionBanner from './ConnectionBanner';
import IdleLockGuard from '../auth/LockScreen';
import MfaRequiredGate from '../auth/MfaRequiredGate';

// Scoped to just the routed page content — the previous boundary wrapped the
// whole MainLayout at the router level, so a lazy chunk that hadn't loaded
// yet (every back-office page on a fresh reload) blanked out the sidebar and
// header along with the content while it fetched.
const RouteFallback = () => (
  <div className="p-10 text-center text-gray-500" role="status" aria-live="polite">
    Loading…
  </div>
);

const MainLayout = () => {
  const { user, logout, lock } = useAuth();
  const permissions = usePermissions();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [headerSearch, setHeaderSearch] = useState('');
  // Polled once here (not per-route) so the sidebar footer has live status
  // everywhere, not just on /cashier — see useZraStatus.js.
  const zraStatus = useZraStatus({ enabled: permissions.canAccess.viewZRAStatus });

  const dashboardVisible = DASHBOARD_ITEM.show(permissions.canAccess, user);
  const visibleSections = NAV_SECTIONS
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.show(permissions.canAccess, user)),
    }))
    .filter((section) => section.items.length > 0);
  const isCashierRoute = location.pathname === '/cashier';

  // On a phone the app bar names the screen, and screens reached through "More" get a back arrow.
  const phone = useIsPhone();
  const allItems = [DASHBOARD_ITEM, ...visibleSections.flatMap((section) => section.items)];
  const screenTitle =
    location.pathname === '/account'
      ? 'My account'
      : allItems.find((item) => item.href === location.pathname)?.name || 'Smart POS';
  const isTabScreen = phoneTabs(permissions.canAccess, user).some((tab) => tab.to === location.pathname);
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'));

  // Fetch the screens this person can open before they are asked for: the old one stays up until the new one is here.
  const reachable = visibleSections.flatMap((section) => section.items.map((item) => item.href)).join(' ');
  useEffect(() => prefetchScreens([...reachable.split(' '), '/account']), [reachable]);

  // Each screen keeps its own place; without this a new screen opens wherever the last one was scrolled.
  const mainRef = useRef(null);
  const places = useRef(new Map());
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return undefined;
    const path = location.pathname;
    main.scrollTop = places.current.get(path) ?? 0;
    const note = () => places.current.set(path, main.scrollTop);
    main.addEventListener('scroll', note, { passive: true });
    return () => main.removeEventListener('scroll', note);
  }, [location.pathname]);

  useEffect(() => {
    setHeaderSearch('');
  }, [location.pathname]);

  const headerSearchPlaceholder =
    location.pathname === '/sales'
      ? 'Search receipt, cashier, product…'
      : location.pathname === '/products'
        ? 'Search products…'
        : location.pathname === '/inventory'
          ? 'Search inventory…'
          : 'Search SKU, product, receipt…';

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleSidebarNavigate = (href) => {
    navigate(href);
    setSidebarOpen(false);
  };

  // The company requires two-step sign-in of its administrators and this one has not set it up.
  if (user?.security?.mfaSetupRequired) return <MfaRequiredGate />;

  return (
    <div className="h-screen supports-[height:100dvh]:h-dvh flex overflow-hidden bg-surface pt-[env(safe-area-inset-top)]">
      <IdleLockGuard />
      {!phone && (
      <aside
        className={`fixed inset-y-0 left-0 z-50 transform transition-transform lg:translate-x-0 lg:static lg:inset-auto ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <Sidebar
          dashboardItem={dashboardVisible ? DASHBOARD_ITEM : null}
          sections={visibleSections}
          activePath={location.pathname}
          onNavigate={handleSidebarNavigate}
          onClose={() => setSidebarOpen(false)}
          zraStatus={zraStatus}
          user={user}
          onLogout={handleLogout}
          onLock={user?.pinOnly ? lock : undefined}
        />
      </aside>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <ConnectionBanner />
        {!isCashierRoute && phone && (
          <header className="h-14 flex-shrink-0 bg-surface-raised border-b border-surface-border flex items-center gap-1 px-2">
            {!isTabScreen && (
              <button type="button" onClick={goBack} className="p-2.5 text-gray-700" aria-label="Back">
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <h1 className={`truncate text-base font-semibold text-gray-900 ${isTabScreen ? 'pl-2' : ''}`}>
              {screenTitle}
            </h1>
          </header>
        )}
        {!isCashierRoute && !phone && (
        <header className="h-12 flex-shrink-0 bg-surface-raised border-b border-surface-border flex items-center justify-between px-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden btn-ghost p-1.5"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="relative max-w-md flex-1 hidden sm:block">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input
                  type="search"
                  placeholder={headerSearchPlaceholder}
                  value={headerSearch}
                  onChange={(e) => setHeaderSearch(e.target.value)}
                  className="input-sys pl-8 py-1.5 h-8"
                  aria-label="Search"
                />
              </div>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost p-1.5 relative" aria-label="Notifications">
              <Bell className="w-4 h-4" />
            </button>
          </div>
        </header>
        )}

        <main
          ref={mainRef}
          className={`flex-1 min-h-0 ${
            isCashierRoute ? 'overflow-hidden p-0' : 'overflow-y-auto p-4 max-md:p-3'
          }`}
        >
          <Suspense fallback={<RouteFallback />}>
            {/* Keyed by address so each screen eases in on a phone. */}
            <div
              key={location.pathname}
              className={`max-md:animate-screen-in motion-reduce:!animate-none ${isCashierRoute ? 'h-full' : ''}`}
            >
              <Outlet
                context={{
                  openSidebar: () => setSidebarOpen(true),
                  headerSearch,
                  setHeaderSearch,
                  zraStatus,
                }}
              />
            </div>
          </Suspense>
        </main>
        {phone && (
          <PhoneNav
            canAccess={permissions.canAccess}
            user={user}
            sections={visibleSections}
            zraStatus={zraStatus}
            onLogout={handleLogout}
            onLock={user?.pinOnly ? lock : undefined}
          />
        )}
        <PhoneToast />
      </div>

      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          aria-label="Close overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}
    </div>
  );
};

export default MainLayout;
