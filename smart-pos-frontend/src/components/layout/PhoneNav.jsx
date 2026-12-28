import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Home,
  ShoppingCart,
  Receipt,
  Package,
  Clock,
  Wrench,
  LayoutGrid,
  Fuel,
  FileText,
  Lock,
  LogOut,
  Download,
  ChevronRight,
} from 'lucide-react';
import Modal from '../ui/Modal';
import { isOnSheetEntry } from '../../lib/backStack';
import { useInstallApp } from '../../lib/installApp';

/**
 * The tabs along the bottom of a phone. A cashier's day is the till, so their
 * tabs are the till's own screens; everyone else gets the places they manage.
 */
export function phoneTabs(canAccess, user) {
  const sells = canAccess.createSale || canAccess.viewSales;
  if (user?.role === 'CASHIER') {
    return [
      sells && { id: 'sell', label: 'Sell', icon: ShoppingCart, to: '/cashier' },
      canAccess.operateShift && { id: 'recent', label: 'Recent', icon: Clock, to: '/cashier?tab=recent' },
      canAccess.operateShift && { id: 'shift', label: 'Shift', icon: Wrench, to: '/cashier?tab=tools' },
    ].filter(Boolean);
  }
  return [
    { id: 'home', label: 'Home', icon: Home, to: '/dashboard' },
    sells && { id: 'sell', label: 'Sell', icon: ShoppingCart, to: '/cashier' },
    (canAccess.viewSales || canAccess.refundSale) && { id: 'sales', label: 'Sales', icon: Receipt, to: '/sales' },
    canAccess.viewProducts && { id: 'products', label: 'Products', icon: Package, to: '/products' },
  ].filter(Boolean);
}

export function activePhoneTab(tabs, user, pathname, search) {
  const tab = new URLSearchParams(search).get('tab');
  const here = pathname === '/cashier' && tab ? `/cashier?tab=${tab}` : pathname;
  const exact = tabs.find((t) => t.to === here);
  if (exact) return exact.id;
  // A manager's Recent and Shift are inside Sell.
  if (pathname === '/cashier' && user?.role !== 'CASHIER') return 'sell';
  return 'more';
}

const TabButton = ({ label, icon: Icon, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-current={active ? 'page' : undefined}
    className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
      active ? 'text-blue-700' : 'text-gray-500'
    }`}
  >
    <span className={`rounded-full px-4 py-0.5 ${active ? 'bg-blue-100' : ''}`}>
      <Icon className="h-5 w-5" strokeWidth={active ? 2 : 1.6} />
    </span>
    {label}
  </button>
);

const Row = ({ icon: Icon, label, note, onClick, danger = false }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex w-full items-center gap-3 py-3 text-left text-[15px] ${danger ? 'text-red-600' : 'text-gray-900'}`}
  >
    <Icon className="h-5 w-5 shrink-0" strokeWidth={1.6} />
    <span className="flex-1">
      {label}
      {note && <span className="block text-xs text-gray-500">{note}</span>}
    </span>
  </button>
);

const PhoneNav = ({ canAccess, user, sections, zraStatus, onLogout, onLock }) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const install = useInstallApp();

  const tabs = phoneTabs(canAccess, user);
  // The tapped tab lights at once, even while its screen is still on the way.
  const [pressed, setPressed] = useState(null);
  useEffect(() => setPressed(null), [pathname, search]);
  const active = moreOpen ? 'more' : pressed ?? activePhoneTab(tabs, user, pathname, search);

  const go = (to) => {
    // Switching the till's own screens shouldn't pile up entries for the back button.
    const replace = isOnSheetEntry() || (pathname === '/cashier' && to.startsWith('/cashier'));
    setMoreOpen(false);
    navigate(to, { replace });
  };

  const sells = canAccess.createSale || canAccess.viewSales;
  const tiles = [
    ...(sells
      ? [
          { name: 'Forecourt', icon: Fuel, href: '/cashier?tab=forecourt' },
          { name: 'Drafts', icon: FileText, href: '/cashier?tab=drafts' },
        ]
      : []),
    ...sections.flatMap((s) => s.items).filter((item) => item.href !== '/cashier' && !tabs.some((t) => t.to === item.href)),
  ];

  return (
    <>
      <nav
        aria-label="Main"
        className="phone-nav md:hidden grid shrink-0 select-none grid-flow-col auto-cols-fr border-t border-surface-border bg-white pb-[env(safe-area-inset-bottom)]"
      >
        {tabs.map((t) => (
          <TabButton
            key={t.id}
            label={t.label}
            icon={t.icon}
            active={active === t.id}
            onClick={() => {
              setPressed(t.id);
              go(t.to);
            }}
          />
        ))}
        <TabButton label="More" icon={LayoutGrid} active={active === 'more'} onClick={() => setMoreOpen(true)} />
      </nav>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="More">
        <button
          type="button"
          onClick={() => go('/account')}
          className="mb-3 flex w-full items-center gap-3 rounded-xl bg-gray-50 p-3 text-left"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-800 text-sm font-semibold text-white">
            {(user?.name || '?').trim().slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium text-gray-900">{user?.name}</span>
            <span className="block truncate text-xs text-gray-500">{user?.role} · My account</span>
          </span>
          <ChevronRight className="h-4 w-4 text-gray-400" />
        </button>

        <div className="grid grid-cols-3 gap-2">
          {tiles.map(({ name, icon: Icon, href }) => (
            <button
              key={href}
              type="button"
              onClick={() => go(href)}
              className="flex min-h-[5rem] flex-col items-center justify-center gap-1.5 rounded-xl border border-surface-border p-2 text-center text-xs font-medium text-gray-800"
            >
              <Icon className="h-6 w-6 text-gray-600" strokeWidth={1.5} />
              {name}
            </button>
          ))}
        </div>

        <div className="mt-3 divide-y divide-gray-100 border-t border-gray-100">
          {canAccess.viewZRAStatus && (
            <p className="py-3 text-xs text-gray-500">ZRA VSDC: {zraStatus === 'off' ? 'switched off' : zraStatus}</p>
          )}
          {install && (
            <Row
              icon={Download}
              label="Install this app"
              note={install.hint || 'Adds Smart POS to your home screen'}
              onClick={install.install}
            />
          )}
          {onLock && (
            <Row
              icon={Lock}
              label="Lock screen"
              onClick={() => {
                setMoreOpen(false);
                onLock();
              }}
            />
          )}
          <Row icon={LogOut} label="Sign out" danger onClick={onLogout} />
        </div>
      </Modal>
    </>
  );
};

export default PhoneNav;
