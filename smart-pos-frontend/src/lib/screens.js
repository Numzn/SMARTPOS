// The screens loaded on demand, by address, so a phone can fetch them before they are tapped.
export const screens = {
  '/account': () => import('../pages/AccountPage'),
  '/audit': () => import('../pages/AuditLogPage'),
  '/cash-register': () => import('../pages/CashRegisterPage'),
  '/customers': () => import('../pages/CustomersPage'),
  '/devices': () => import('../pages/DevicesPage'),
  '/inventory': () => import('../pages/InventoryPage'),
  '/products': () => import('../pages/ProductsPage'),
  '/purchasing': () => import('../pages/PurchaseOrdersPage'),
  '/reports': () => import('../components/reports/ReportsPage'),
  '/roles': () => import('../pages/RolesPage'),
  '/sales': () => import('../components/sales/SalesPage'),
  '/settings': () => import('../pages/SettingsPage'),
  '/suppliers': () => import('../pages/SuppliersPage'),
  '/users': () => import('../pages/UsersPage'),
  '/zra-sync': () => import('../pages/ZraSyncPage'),
};

/** Fetches the screens at `hrefs` once the browser is idle. Returns a cancel. */
export function prefetchScreens(hrefs) {
  const run = () => hrefs.forEach((href) => screens[href]?.().catch(() => {}));
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(run, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(run, 1500);
  return () => clearTimeout(id);
}
