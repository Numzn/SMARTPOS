// Cashier's journey starts directly at the POS — there is no Cashier
// dashboard workspace at all (see navItems.js's DASHBOARD_ITEM: its `show`
// role-gates out CASHIER, not just permission-gated). Every other role
// lands on /dashboard as before. Kept as one small helper so login,
// route-guard, and catch-all redirect logic can't drift from each other.
export function getHomeRoute(role) {
  return role === 'CASHIER' ? '/cashier' : '/dashboard';
}

// A signed-in person lands in the workspace that matches who they are: NUMZ
// platform owners go to the platform portal, everyone else by role as above.
export function getHomeRouteForUser(user) {
  if (user?.platform) return '/platform';
  return getHomeRoute(user?.role);
}
