# Platform Owner Portal V1: implementation impact report

Written **before** any code change, from reading the repository. Branch/commit state at the time: `main`, with uncommitted desktop auto-update and auth-redesign proposal files that this work does not touch.

## 1. Finding that shapes everything

**SmartPOS has no tenant concept.** It is a single-business system:

- `BusinessProfile` is a singleton row (`id = "default"`).
- None of the ~80 business models (products, sales, inventory, shifts, customers, suppliers, audit log, role permissions, ...) carries a business or tenant key.
- `Branch` is a global table keyed by `code`; `User.email` is globally unique (this already matches the "global user identity" requirement).
- Authentication is a JWT checked against the `User` row on every request (`middleware/auth.js`); the session registry is an in-memory `Map`.
- Roles are one global enum (`ADMIN, MANAGER, SUPERVISOR, CASHIER, VIEWER`); the role to permission matrix is a global table.
- **The approved customer-management specification is not in the repository** (searched `docs/`, root, backend docs). I treated the implementation directive as the specification. Anything the spec decides differently needs a review pass.

Consequence: "tenant isolation enforced on the backend" cannot honestly mean "every query is tenant-scoped" in this change. Retrofitting a tenant key onto ~80 tables and every route is a separate, large, high-risk migration that would endanger the existing POS.

## 2. Approach (fail-closed)

| Concern | Decision |
|---|---|
| Customer identity | New `Tenant` table. The existing business becomes the **legacy tenant** (slug `default`, `isLegacyDataOwner = true`), created and back-filled by the migration, so existing users and data keep working unchanged. |
| Users | **No new user system.** Existing `User` stays the single global identity. A `TenantMembership` join table links a user to a tenant. |
| Platform administration | New `PlatformAccess` table (links an existing `User` to the platform role) and a separate route namespace `/api/platform/*` with its own middleware and its own `PlatformAuditLog`. A platform owner has **no** tenant membership, so cannot reach customer business routes. |
| Sessions | **No new session system.** Same JWT. Authorisation is re-read from the database on every request (as today), now including tenant membership and tenant status. |
| Isolation | One central gate in `authenticateToken`: a request is served only for a user with an **active membership in an ACTIVE tenant**. Because business data is not yet tenant-keyed, the gate additionally serves business routes **only to the legacy tenant**; every other tenant receives `403 WORKSPACE_NOT_AVAILABLE`. New customers therefore cannot read the existing business's data, and cannot read each other's, by construction. Per-tenant business data (so a new customer can actually trade) is the next phase and is **not** in this change. |
| User records | The one resource already shared across businesses, the `users` routes, is scoped to the caller's tenant (list, read, update, reset password, set PIN, create). |
| Suspension | Tenant status check on every request: a suspended tenant's users get `403 TENANT_SUSPENDED` immediately, even with a valid token. Nothing is deleted. |
| First branch | Provisioning never creates a `Branch`. |
| Invitations | 256-bit random token, only its SHA-256 stored, single use (conditional update), expiring (7 days), revocable. No password is ever generated or emailed. Existing identities are linked by proving their password, not by overwriting anything. |
| Email | No mail infrastructure exists. V1 shows the one-time invitation link to the platform owner (once, at issue) and stores only the hash. A mail transport can be added behind the same function without changing the data model. |
| Provisioning | One database transaction, guarded by a conditional status update plus a unique `registrationId` on the tenant: retries and concurrent approvals return the same tenant and never duplicate it. |

## 3. Reused as is

`User`, `bcryptjs` hashing and the existing password minimum, JWT signing, `authenticateToken`, `requireRole`, `express-rate-limit` (`loginLimiter` pattern), Prisma + migrations (`migrate deploy` already runs at container start), the backend test harness (`createTestApp`, `testData`), the frontend `apiClient`, `AuthContext`, `ProtectedRoute`, Tailwind tokens and `.panel/.btn/.input-sys` classes.

## 4. Files that change in existing code (kept minimal)

| File | Change |
|---|---|
| `prisma/schema.prisma` | Add new models/enums; two back-relation fields on `User`. No existing column changes. |
| `middleware/auth.js` | Tenant gate in `authenticateToken`; new `authenticateAccount` (identity only, for profile/logout/password change). |
| `routes/users.js` | Tenant-scope user admin routes; login refuses suspended/unavailable workspaces and returns `tenant`/`platform` context. |
| `index.js` | Mount `/api/platform` and `/api/public`. |
| `prisma/seed.js`, `tests/helpers/testData.js` | Seed/test users get a membership in the legacy tenant. |
| Frontend `App.jsx`, `LoginForm.jsx`, `roleHome.js`, `AuthContext.jsx` | New routes; platform users land on `/platform`; a "Register your business" link. Nothing else in the existing UI changes. |

Not touched: the desktop app and auto-update code, the auth-redesign proposal/mockup, receipts, fiscal/ZRA code, forecourt, offline code.

## 5. Risks recorded up front

1. **New customers cannot yet trade.** They can be registered, approved, provisioned, their admin invited and activated, and suspended, but business routes are denied for them until per-tenant business data exists.
2. The role/permission matrix, `Branch`, and `BusinessProfile` remain global. A user's role is global, not per-tenant (matters only once a person belongs to several tenants).
3. Public self-registration is rate-limited by `req.ip`; the backend has no `trust proxy` setting, so behind the proxies that key may be shared. Mitigated by database-level caps (pending per email, total pending) and a honeypot.
4. Invitation delivery is manual until an email transport is configured.
5. In-memory session registry (existing) is unchanged.
