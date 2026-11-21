import { describe, it, expect } from 'vitest';
import { getHomeRoute } from './roleHome';

describe('getHomeRoute', () => {
  it('sends CASHIER to /cashier — no dashboard workspace exists for this role', () => {
    expect(getHomeRoute('CASHIER')).toBe('/cashier');
  });

  it.each(['SUPERVISOR', 'MANAGER', 'ADMIN', 'VIEWER', undefined, null])(
    '%s -> /dashboard',
    (role) => {
      expect(getHomeRoute(role)).toBe('/dashboard');
    }
  );
});

import { getHomeRouteForUser } from './roleHome';

describe('getHomeRouteForUser', () => {
  it('sends platform owners to the platform portal regardless of their role', () => {
    expect(getHomeRouteForUser({ role: 'VIEWER', platform: { role: 'PLATFORM_OWNER' } })).toBe('/platform');
  });
  it('falls back to the role-based home for everyone else', () => {
    expect(getHomeRouteForUser({ role: 'CASHIER', platform: null })).toBe('/cashier');
    expect(getHomeRouteForUser({ role: 'ADMIN' })).toBe('/dashboard');
    expect(getHomeRouteForUser(null)).toBe('/dashboard');
  });
});
