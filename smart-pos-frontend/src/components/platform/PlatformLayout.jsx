import React, { Suspense } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Building2, Inbox, Mail, ScrollText, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

const NAV = [
  { to: '/platform', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/platform/customers', label: 'Customers', icon: Building2 },
  { to: '/platform/registrations', label: 'Registrations', icon: Inbox },
  { to: '/platform/emails', label: 'Emails', icon: Mail },
  { to: '/platform/audit', label: 'Audit log', icon: ScrollText },
  { to: '/platform/account', label: 'My account', icon: UserRound },
];

/**
 * Shell for NUMZ platform administration. Deliberately a different frame from
 * the customer POS (own top bar, own navigation, own colour) so a platform
 * owner can never mistake it for a customer's workspace.
 */
const PlatformLayout = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const signOut = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <header className="bg-indigo-950 text-white">
        <div className="max-w-6xl mx-auto px-4 h-12 flex items-center gap-4">
          <div className="flex items-center gap-2 font-semibold tracking-tight">
            <ShieldCheck className="w-4 h-4 text-indigo-300" aria-hidden="true" />
            NUMZ Platform
          </div>
          <span className="hidden sm:inline text-[11px] uppercase tracking-widest text-indigo-300">Administration</span>
          <div className="flex-1" />
          <span className="hidden sm:inline text-xs text-indigo-200" title={user?.email}>{user?.name || user?.email}</span>
          <button type="button" onClick={signOut} className="inline-flex items-center gap-1.5 text-xs text-indigo-100 hover:text-white px-2 py-1 rounded focus:outline-none focus:ring-2 focus:ring-indigo-300">
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> Sign out
          </button>
        </div>
        <nav aria-label="Platform" className="border-t border-white/10">
          <ul className="max-w-6xl mx-auto px-2 flex gap-1 overflow-x-auto">
            {NAV.map(({ to, label, icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 px-3 py-2.5 text-sm border-b-2 whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-indigo-300 ${
                      isActive ? 'border-indigo-300 text-white' : 'border-transparent text-indigo-200 hover:text-white'
                    }`
                  }
                >
                  {React.createElement(icon, { className: 'w-4 h-4', 'aria-hidden': 'true' })}
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        <Suspense fallback={<div className="p-10 text-center text-gray-500" role="status">Loading…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
};

export default PlatformLayout;
