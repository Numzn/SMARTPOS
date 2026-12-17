# Platform Owner portal (V1)

NUMZ-side administration of customer companies: directory, registration review, provisioning, first-administrator invitations, suspension. Background and decisions: [PLATFORM_OWNER_IMPACT_REPORT.md](./PLATFORM_OWNER_IMPACT_REPORT.md). Screenshots from a real browser run: [screenshots/platform-owner/](./screenshots/platform-owner/).

## What it is, and what it is not

- **Is:** a separate admin area (`/platform`, API `/api/platform/*`) with its own authorisation table, audit log and UI shell; public self-registration (`/register`); one-time administrator invitations (`/invite/:token`).
- **Is not (yet):** a way for a new customer to trade. SmartPOS business tables (products, sales, inventory, shifts, ...) are not tenant-keyed, so every company other than the original one is refused business data (`403 WORKSPACE_NOT_AVAILABLE`). Per-customer business data is the next phase.
- **No ZRA claim:** nothing here states or implies ZRA compliance or certification.

## Concepts (no duplicate identity systems)

| Concept | Where | Notes |
|---|---|---|
| Person | existing `User` (email globally unique) | unchanged; one identity can belong to several companies |
| Company | `Tenant` | `isLegacyDataOwner` marks the one original workspace |
| Membership | `TenantMembership` | links a `User` to a `Tenant`; `TENANT_ADMIN` or `MEMBER` |
| Platform access | `PlatformAccess` | links a `User` to `PLATFORM_OWNER`; a platform owner has **no** membership |
| Application | `CustomerRegistration` | `SELF_SERVICE` or `MANUAL`; `PENDING / APPROVED / REJECTED` |
| Invitation | `AdminInvitation` | only the SHA-256 of the token is stored |
| Platform audit | `PlatformAuditLog` | separate from the customer AuditLog; never holds tokens or passwords |

## Operating it

Create the first platform owner (no default account exists, and no HTTP endpoint can create one):

```bash
# in the backend container / shell with DATABASE_URL set
PLATFORM_OWNER_PASSWORD='a long passphrase of 12+ characters' \
  node scripts/create-platform-owner.js --email you@numz.example --name "Your Name"
# or grant access to an existing account that belongs to no company:
node scripts/create-platform-owner.js --email you@numz.example --existing
```

Sign in at the normal `/login`; platform owners are sent to `/platform`.

**Invitation email (when `EMAIL_ENABLED=true`).** Approving a registration queues one invitation email to the administrator's address. The worker creates the link and sends it, usually within seconds. The link works once and expires after 72 hours. Nothing is emailed when a customer is added manually, and approval shows no link in this mode.
- Failed sends are retried (1, 5 and 30 minutes), then shown under **Emails**, where the platform owner can resend them. A resend creates a fresh link; the old one is revoked.
- Email is **off by default**. With it off, approval shows the one-time link exactly as before, so the manual path always works.
- Settings are read from the environment (`EMAIL_ENABLED`, `PUBLIC_APP_URL`, `EMAIL_PROVIDER`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_TLS_SERVERNAME`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_TIMEOUT_MS`). `EMAIL_PROVIDER=log` prints to the console for development; links appear there only with `EMAIL_LOG_LINKS=true`.
- Mail goes through the NumzLab gateway relay, set up exactly as EventPass does it: `EMAIL_HOST=10.99.2.1` (the relay on the `wg2` tunnel), `EMAIL_PORT=2525`, `EMAIL_TLS_SERVERNAME=smtp-relay.brevo.com`, `EMAIL_TIMEOUT_MS=30000`. The certificate is still verified in full against that name. Checked 2026-12-17: from this host and from the backend container the relay answered, and the certificate verified for `smtp-relay.brevo.com`. (The gateway's own `smtp-relay.md` lists `10.99.1.1` on `wg1`; that address refused connections. Use the address above.) Never point `smtp-relay.brevo.com` at the relay with `extra_hosts`.
- **Check delivery before switching on:** `docker exec smart-pos-backend node scripts/send-test-email.js <address>` sends one test message and prints only `SENT`, `LOGGED` or `FAILED: <code>`. It works while `EMAIL_ENABLED=false`.
- Failures are stored as a short code, as in EventPass, never the provider's text: `AUTH` (login refused), `CONNECTION` (relay or tunnel unreachable), `TIMEOUT`, `REJECTED` (permanent refusal), `TEMPORARY` (try later), `UNKNOWN`. A settings problem names the variable (`EMAIL_CONFIG: missing ...`) and never its value.
- Click and open tracking must be **off** for the sending account, because tracking rewrites links and would hand the one-time link to a third party.

**Manual invitations** still work in every mode: approving (or adding) a customer with email off shows the one-time link once; copy it and send it to the administrator. Only a hash is stored, so a lost link cannot be re-shown; use *Send new invitation* (it cancels the old one). No email transport is configured in this system.

## New-registration alert

When someone submits the public form, the platform owner can be told, but never once per registration: the form is open to anyone, so that would let a stranger flood the inbox and use up the shared Brevo daily allowance.

- **Off unless set.** Needs `EMAIL_ENABLED=true` and `PLATFORM_ALERT_EMAIL=<one address>` in `.env`. Blank means nobody is alerted.
- **One digest per hour at most** (`REGISTRATION_ALERT_INTERVAL_MS`, default 3600000): "N new registrations are waiting for review (M waiting in total)", up to five company names, and a link to `/platform/registrations`. Registrations that arrive inside the hour are reported when it ends.
- **Fixed subject** (`NUMZ POS: new registrations waiting`). Company names appear only in the body, trimmed to 60 characters with web and email addresses replaced; no contact name, email, phone or TPIN is ever included.
- **Throttle in the audit log** (`REGISTRATION_ALERT_CLAIMED`, `_SENT`, `_FAILED`), so it survives restarts and needs no schema change. The slot is claimed under a database lock before sending, so overlapping runs cannot send twice. A crash after the claim counts as sent: it can skip one alert, never duplicate it.
- **A failed send** is retried after 15 minutes (never faster) and the registrations stay "new" until an alert really goes out. Only a short failure code is stored.
- Uses the same mailer and relay as invitation emails, but not the outbox table: the alert is not tied to a customer, and the outbox requires one.

## API

Platform owners only (`Authorization: Bearer`, then `PlatformAccess` is checked in the database on every call):

| Method + path | Purpose |
|---|---|
| `GET /api/platform/overview` | counts, pending registrations, recent audit |
| `GET /api/platform/customers?search&status&page&pageSize` | directory |
| `GET /api/platform/customers/:id` | detail: company, people, invitations, audit |
| `POST /api/platform/customers` | manual registration (`approveNow` default true) |
| `POST /api/platform/customers/:id/suspend` | `{reason, confirmSlug?}`; reactivation: `.../reactivate` |
| `POST /api/platform/customers/:id/invitations` | issue a new invitation (cancels earlier unused ones) |
| `DELETE /api/platform/customers/:id/invitations/:invitationId` | revoke |
| `GET /api/platform/registrations?status&source&search` | review queue |
| `GET /api/platform/registrations/:id` | one registration |
| `POST /api/platform/registrations/:id/approve` | provision (idempotent) |
| `POST /api/platform/registrations/:id/reject` | `{reason}` |
| `GET /api/platform/audit?tenantId&action` | platform audit |

Public (no login, rate limited, never cached, `Referrer-Policy: no-referrer`):

| Method + path | Purpose |
|---|---|
| `POST /api/public/registrations` | self-registration (records an application only) |
| `GET /api/public/invitations/:token` | company name, email, whether an account exists |
| `POST /api/public/invitations/:token/accept` | `{name, password}` for a new account, or `{password}` to link an existing one |

## Security controls

- Separate authorisation: platform access is a database row re-read per request; no customer role grants it, and a platform account cannot become a company administrator.
- Central tenant gate in `authenticateToken`: active membership in an `ACTIVE` tenant, and (V1) that tenant must own the un-keyed business data. Suspension, removal of membership and platform-only accounts take effect on the very next request.
- `users` routes are tenant-scoped (list/read/update/reset/PIN/ZRA-sync); a person who belongs to two companies cannot be altered by either alone. `X-Tenant-Id` is only honoured for a company the person belongs to.
- Invitations: 256-bit random token, hash-only storage, single use (conditional update, race-tested), 7-day expiry, revocable, one live link per company and email, uniform error for any bad link, rate limited, wrong-password proof does not burn the link, no password is generated or sent.
- Provisioning: one transaction; unique `registrationId` per tenant; claim by conditional update; safe to retry and race-tested. A fault mid-way leaves the registration pending and creates nothing. No branch is created.
- Suspension: requires a reason (and the company identifier for the original workspace), keeps every record, is idempotent, and is audited.
- Public registration: validation, honeypot, per-email pending cap, global queue cap, per-client rate limit, generic response.
- Passwords: min 10 characters, common-password and email-name blocklist, bcrypt; platform owners min 12.

## Migration and rollback

Migration `20261122090000_platform_owner_tenancy` is additive (new enums, tables, indexes, one partial unique index) and back-fills the original business as the legacy tenant with every existing user as a member. Rollback: `prisma/migrations/20261122090000_platform_owner_tenancy/rollback.sql` (drops only the new objects; no existing table is touched), then `prisma migrate resolve --rolled-back 20261122090000_platform_owner_tenancy`. Tested on a scratch database: apply, backfill check, roll back (users and business profile intact), re-apply.

## Known gaps

See "Outstanding risks" in the implementation report; the headline ones are: new customers cannot trade yet; public product/category reads (`optionalAuth`, `/products/search/:q`) are unauthenticated by design and sit outside the gate; invitation email is off until live delivery is verified (see above); roles and permissions are global; rate limiting uses `req.ip` and the backend has no `trust proxy` setting.
