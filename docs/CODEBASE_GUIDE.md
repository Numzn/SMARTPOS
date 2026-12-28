# POS CODEBASE GUIDE

> **Purpose of this document**: a persistent architectural map of SmartPOS (also shown to users as **NUMZ POS**) for future Claude sessions, so the codebase does not need to be rediscovered from scratch each time.
>
> **History**: written 2026-08-17 (`932eed6`), updated 2026-08-21 (`36260ba`). **Updated 2026-12-28 against `452f73c`** to cover everything since: registers and tills, the durable scan pipeline, forecourt, the desktop app, offline resilience, the platform-owner portal, multi-business tenancy, PIN sign-in, staff invitations and two-step sign-in, per-business ZRA devices and the public site.
>
> **What the 2026-12-28 pass checked**: structure, counts, routes, tenancy, sign-in, the checkout path and the gaps in §21 were compared with the code. Fine detail inside §9.3, §9.4, §9.6, §9.7, §10, §12 and §13 was largely carried over from the August pass. No test suite was run for this update.
>
> **Later on 2026-12-28** the till and shift parts (§5 to §9.5, §12, §15, §18, §19, §23) were rewritten for the till rules (`3061a91` onwards), with the code and its tests at hand.
>
> **How to keep this useful**: when you make a structural change (new module, new flow, changed state machine), update the relevant section here in the same session. If this doc says something the code no longer does, fix the doc.
>
> **Related documents**:
> - [`smart-pos-backend/docs/zra-self-checklist.md`](../smart-pos-backend/docs/zra-self-checklist.md): the evidence-cited ZRA certification checklist. **The most current source for ZRA/VSDC compliance status.**
> - Design notes in `docs/`: `PLATFORM_OWNER.md`, `PHASE4_*`, `PHASE5_ZRA_DEVICE_PER_BUSINESS.md`, `PHASE6_OPEN_TO_NEW_BUSINESSES.md`, `DESKTOP.md`, `OFFLINE_DESIGN_PROPOSAL.md`. Each records what was planned at its date; several have "not done" lists that later work closed. **Where they disagree with this guide or the code, the code wins.**

---

## 1. System Overview

SmartPOS is a **Point-of-Sale platform for Zambian businesses**, built around the Zambia Revenue Authority's **Smart Invoice / VSDC** e-invoicing requirement: a sale, refund or debit note must be accepted by the business's VSDC before it counts as complete.

It serves **many businesses from one installation**. A business applies on the public site (or is added by NUMZ), the platform owner approves it, an emailed invitation creates its Owner account, and it then has its own users, roles, products, stock, sales, tills and ZRA device.

Beyond the till it covers inventory with batch/expiry tracking, purchasing (PO → receive → GRN), shift and cash-drawer reconciliation with segregation of duties, configurable role-based access, audit logging, reporting, a fuel-station forecourt module and a Windows desktop app.

**Out of scope** (per the roadmap): AI features, CRM, payroll, HR, advanced analytics, multi-country support, marketplace features, suspended sales, credit/account tender, gift vouchers. Registers and tills were on this list in August and have since been built.

**Current maturity**: validated against a mock VSDC only. **Do not describe this system as "ZRA compliant" or "certified"** in any user-facing or planning context. See §22 and `zra-self-checklist.md`.

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Backend runtime | Node.js ≥18, Express 5 |
| ORM / DB | Prisma 6 → PostgreSQL 16 |
| Auth | `jsonwebtoken` (JWT), `bcryptjs` (passwords and PINs), TOTP two-step sign-in (`lib/totp.js`, `lib/mfa.js`), `express-rate-limit` |
| Email | SMTP through `nodemailer` (`lib/mailer.js`), queued in an outbox table; off unless `EMAIL_ENABLED=true` |
| Frontend | React 19 + Vite 7, `react-router-dom` v6, Tailwind CSS 3, `lucide-react` |
| Frontend PDF export | `jspdf` + `jspdf-autotable` (dynamically imported) |
| Shared package | `@smartpos/receipt-engine` (TypeScript workspace): receipt view-model, renderers, ESC/POS builder |
| Desktop | Electron (`desktop/`, a standalone package, not a workspace) |
| Testing | Vitest 2; Supertest against a real Postgres (backend), Testing Library + jsdom (frontend) |
| Fiscal gateway | `services/vsdcService.js` (HTTP client, one connection per business) + `lib/vsdc-gateway/` (payload builders, validators, sync jobs). Mock VSDC by default; a real endpoint via `VSDC_URL`/`VSDC_MODE` or each business's saved device |
| Infra | Docker Compose: Postgres, one-off `migrate`, backend, frontend (nginx image; **Caddy on Numzlab**), mock VSDC |
| CI | GitHub Actions: backend tests on a real Postgres, build-script validation, frontend build, Docker image builds. **Frontend and desktop tests are not run in CI.** |

**Monorepo**: npm workspaces at the root (`packages/receipt-engine`, `smart-pos-frontend`, `smart-pos-backend`), with root convenience scripts and `dev-helper.js`.

---

## 3. Repository Map

```
/srv/projects/smartpos/
├── smart-pos-backend/          Express + Prisma API (port 4000)
│   ├── index.js                 Bootstrap: middleware, route mounting, schedulers, workers
│   ├── routes/                  One file per resource; inventory/ and forecourt/ are sub-routers
│   ├── middleware/              auth.js (JWT, tenant gate, permissions), platform.js, rateLimit.js
│   ├── lib/                     Business rules (sales, shifts, stock, tenancy, sign-in...)
│   │   ├── forecourt/             Fuel-station domain
│   │   ├── print/  receipt/       ESC/POS TCP send; receipt snapshots
│   │   └── vsdc-gateway/          VSDC payload builders, validators, transport, syncs
│   ├── services/                 VSDC client, invoice submission, audit, email outbox, platform
│   ├── jobs/                     Manual CLI wrapper for the fiscal reconciler
│   ├── scripts/                  Ops scripts (platform owner, app DB role, MFA reset, backups...)
│   ├── prisma/                   schema.prisma (72 models), migrations/ (54), seed.js
│   ├── tests/                    unit/ and integration/
│   ├── mock-vsdc-server.js       Stand-in VSDC for development and tests
│   └── docs/                     DATABASE.md, zra-self-checklist.md, VSDC spec PDF
├── smart-pos-frontend/          React + Vite single-page app
│   └── src/
│       ├── pages/                 Screens; pages/platform/ (NUMZ) and pages/public/ (visitors)
│       ├── components/            Feature folders (cashier/, auth/, forecourt/, layout/, ui/...)
│       ├── api/ + services/       Two API-client folders (see §21); both use lib/apiClient.js
│       ├── contexts/              AuthContext.jsx, the only React context
│       ├── hooks/                 Permissions, barcode scanner, scan pipeline, shift, idle lock...
│       └── lib/, utils/           apiClient, tokenStore, connectivity, scanJournal, tillDevice...
├── packages/receipt-engine/     Receipt view-model, thermal/A4 renderers, ESC/POS bytes
├── desktop/                     Electron Windows shell (see docs/DESKTOP.md)
├── docs/                        This guide and the design notes
├── scripts/                     Deploy and helper scripts
├── downloads/                   Desktop installer served by the web app
├── docker-compose.yml           Base stack
├── docker-compose.numzlab.yml   Override for the Numzlab server (Caddy frontend, no image pulls)
└── vsdc-extracted.txt           Text of the official VSDC API spec: ground truth for payloads
```

---

## 4. Architecture

```
Browser (React SPA)            Windows desktop app (same build, served from numzpos://app/)
        │                                   │
        └──────────────┬────────────────────┘
                       ▼
        Web server (Caddy on Numzlab): static files + /api/* proxy
                       ▼
        smart-pos-backend (Express, :4000)
           ├── Prisma → tenant scope → PostgreSQL (one database for all businesses)
           ├── vsdcService + vsdc-gateway → each business's VSDC (mock by default, :8090)
           ├── email outbox → SMTP relay
           └── @smartpos/receipt-engine
```

**Layering** (backend):

| Layer | Location | Responsibility |
|---|---|---|
| Routes | `routes/` | HTTP, permission guards, request validation, response shaping |
| Middleware | `middleware/` | Identity, tenant gate, platform access, rate limits |
| Services | `services/` | VSDC calls, invoice submission, audit, email, platform administration |
| Lib | `lib/` | Domain rules and state machines, mostly transaction-scoped |
| Data | `lib/prisma.js`, `prisma/schema.prisma` | One Prisma client, wrapped by the tenant scope (§8A) |

There is no controller or repository layer: routes call `lib`/`services`, which use Prisma directly.

**Frontend**: one auth context, no global state library, feature state kept in the component that owns it. All network calls go through `src/lib/apiClient.js`.

**Process model**: a single Node process. Started inside `app.listen()`: a one-off permission top-up, then interval jobs for fiscal reconciliation, stock-reservation reconciliation and (opt-in) database backup. With email enabled it also runs the outbox worker and the new-registration alert worker. There is no separate queue or worker service. Jobs that cross businesses say so with `runAsSystem()`.

---

## 5. Domain/Module Map

| Domain | Backend | Frontend |
|---|---|---|
| **Sign-in and sessions** | `middleware/auth.js`, `routes/users.js`, `lib/{issueToken,sessions,passwordPolicy}.js` | `contexts/AuthContext.jsx`, `components/auth/`, `lib/tokenStore.js` |
| **Two-step sign-in, security settings** | `routes/mfa.js`, `lib/{mfa,totp,secretBox,securitySettings}.js` | `pages/AccountPage.jsx`, `MfaRequiredGate.jsx` |
| **Till enrolment and PIN sign-in** | `routes/devices.js`, `lib/{tillDevice,tillLock,pinLoginThrottle}.js` | `SetupTill.jsx`, `PinSignIn.jsx`, `LockScreen.jsx`, `pages/DevicesPage.jsx` |
| **Staff and invitations** | `routes/users.js`, `lib/{staff,staffInvitations}.js` | `pages/UsersPage.jsx`, `pages/public/AcceptInvitationPage.jsx` |
| **Roles and permissions** | `lib/{permissions,permissionTopUp}.js`, `routes/settings.js` | `pages/RolesPage.jsx`, `hooks/usePermissions.js` |
| **Tenancy** | `lib/{tenancy,tenantContext,tenantScope,branchCode}.js` | `components/auth/WorkspaceBlocked.jsx` |
| **Platform (NUMZ)** | `routes/{platform,public}.js`, `services/{platformService,platformAudit,emailOutbox,registrationAlerts}.js`, `lib/provisionWorkspace.js` | `pages/platform/`, `pages/public/` |
| **Supervisor approval** | `lib/{approval,approvalThrottle}.js`, `routes/tillApprovals.js` | `cashier/modern/SupervisorApprovalModal.jsx` |
| **Cart integrity** | `lib/tillLock.js`, `routes/tillLock.js` | `hooks/useScanPipeline.js`, `lib/{scanJournal,scanReducer,barcodeIndex}.js` |
| **Sale/checkout** | `lib/saleFiscal.js`, `services/zraInvoice.js` | `components/CheckoutModal.jsx` |
| **Refunds, debit notes** | `lib/{saleRefund,saleDebitNote}.js` | `components/sales/` |
| **Fiscal recovery** | `lib/{fiscalReconcile,fiscalInvoiceNumber}.js` | (operations only) |
| **Registers, shifts, cash** | `routes/{registers,shifts}.js`, `lib/{register,tillTurn,shift,cashierDeclaration,zReport,shiftAdjustment}.js` | `hooks/useRegisterShiftInit.js`, `components/shifts/`, `pages/CashRegisterPage.jsx`, `cashier/modern/HandoverModal.jsx`, `lib/{tillWords,shiftReport,shiftPdf}.js` |
| **Discounts** | `lib/discountPolicy.js` | `cashier/modern/CartSection.jsx` |
| **Inventory** | `routes/inventory/`, `lib/{inventoryStock,inventoryAdjust}.js` | `pages/InventoryPage.jsx` |
| **Import/export** | `lib/{inventoryImport,productImport,csv}.js` | product and stock-take import modals |
| **Purchasing** | `lib/{purchasing,receiving,supplierReturn}.js` | `pages/PurchaseOrdersPage.jsx` |
| **Products, categories, customers, suppliers** | matching `routes/`, `lib/productRegistration.js` | matching pages |
| **Receipts and printing** | `lib/receipt/`, `lib/print/`, `routes/{receipts,printers}.js`, `packages/receipt-engine` | `components/receipt/`, `lib/printReceipt.js` |
| **ZRA/VSDC** | `services/{vsdcService,zraInvoice,itemManagement,zraCodesService,itemClassificationService,itemCompositionService,stockSyncService}.js`, `lib/vsdc-gateway/`, `lib/zraDevice.js`, `routes/{zra,vsdc,zraDevice,items}.js` | `pages/ZraSyncPage.jsx`, `hooks/useZraStatus.js` |
| **Forecourt** | `routes/forecourt/`, `lib/forecourt/` | `components/forecourt/ForecourtPanel.jsx` (Cashier screen) |
| **Audit** | `services/auditService.js`, `routes/audit.js` | `pages/AuditLogPage.jsx` |
| **Reports** | `lib/reports.js`, `routes/reports.js` | `components/reports/`, `components/dashboard/` |
| **Branches** | `routes/branches.js`, `lib/{branchCode,ensureDefaultBranch}.js` | (no dedicated page) |
| **Offline resilience** | (none) | `lib/connectivity.js`, `layout/ConnectionBanner.jsx` |
| **Backup** | `lib/backup.js` | (none) |

---

## 6. Data Model

`smart-pos-backend/prisma/schema.prisma`: **72 models, 37 enums**, one database for every business. Business rows carry a `tenantId` (§8A), and "unique" usually means unique **within one business** (for example `(tenantId, sku)`).

### Tenancy, platform and identity
- **Tenant**: one business. `status: ACTIVE | SUSPENDED`; one tenant is the original ("legacy data owner").
- **TenantMembership**: a user's place in a business. `role: OWNER | TENANT_ADMIN | MEMBER`, plus `staffRole`, branch and an optional end date.
- **CustomerRegistration**, **AdminInvitation**, **StaffInvitation**, **EmailOutbox**: how businesses and people join.
- **PlatformAccess**, **PlatformAuditLog**: NUMZ-side rights and history, separate from business roles.
- **User**: `role: ADMIN | MANAGER | SUPERVISOR | CASHIER | VIEWER | AUDITOR` (fallback; the membership's role wins), `pinHash`, `pinOnly`, `tokenVersion`.
- **RevokedSession**, **UserMfa**, **TillDevice**, **DeviceEnrolment**, **PinLoginAttempt**, **ApprovalAttempt**.
- **RolePermission**: each business's own role-to-permission matrix.
- **SupervisorApproval**: short-lived, single-use, action-bound ticket (`LINE_REVERSAL | ORDER_DISCOUNT | SHIFT_END`).

### Fiscal
- **Sale / SaleItem**: `status` `PENDING → FISCAL_SUBMITTING → COMPLETED | FISCAL_FAILED`, `REFUNDED` on full refund. Holds the VSDC response, `fiscalInvcNo`, branch, register, till, shift and customer. Items freeze `itemClsCd`/`taxType` at sale time so later product edits cannot change what was reported.
- **Refund / RefundItem**, **DebitNote / DebitNoteItem**: same pattern.
- **VsdcDevice**: per-device keys and the invoice-number counter. **ZraDeviceSettings**: each business's saved VSDC connection (password encrypted).
- **Invoice**: legacy submission record, written by `zraInvoice.js` and never read.
- **ReceiptSnapshot**: frozen receipt JSON, unique per source.

### Inventory
- **Product**, **ProductComposition** (kits/BOM), **Inventory** (stock per product and branch, with `reservedStock`), **InventoryBatch**, **StockMovement** (ledger), **StockAdjustment** (ZRA audit trail).
- Four pull-sync cursor tables, plus **RetrievedPurchase** and **RetrievedImportItem** (data pulled from ZRA).

### Tills, shifts and cash
- **Branch → Register → Till**: a physical checkout position. Sales and shifts record the till.
- **Shift**: `OPEN → PENDING_RECONCILIATION → CLOSED` (`INITIALIZING` only in the older flow, §12). **`Shift.userId` only says who opened it.** `checkMode` says whether a second person checked the cash or the owner did it alone.
- **ShiftCashier**: one row per person's turn on a shift. The row with no `endedAt` is who is on the till *now*; a partial unique index allows one such row per person.
- **ShiftCashMovement**, **ZReport** (immutable; also who ended the shift, how and why), **CashierDeclaration** (cash counts: whose count it was, and what the drawer should have held at a handover), **ShiftAdjustment**.
- **CashierCartSession / CashierCartLine / CashierScanEvent**: the server's copy of the cart; not fiscal.

### Purchasing
**Supplier, PurchaseOrder, PurchaseOrderItem, GoodsReceivedNote, GoodsReceivedNoteItem, SupplierReturn, SupplierReturnItem**.

### Forecourt
**Pump, Attendant, FuelTransaction, AttendantSettlement, SettlementBatch, FiscalRecord, B2CSummaryPool**.

### Reference and audit
**BusinessProfile** (one per business: identity, receipt text, discount and security settings), **Customer**, **Category**, **ZraCode / ZraClassificationCode**, **PrinterProfile**, **AuditLog** (hashed for tamper evidence).

---

## 7. API Map

Mounted in `smart-pos-backend/index.js` under `/api`. Business routes need `authenticateToken` (identity + active business) and usually a permission. Open routes: sign-in, health, `/public/*`, till enrolment and PIN sign-in (device-authenticated), and some product/category reads that use optional auth.

| Route file | Base path | Key endpoints |
|---|---|---|
| `users.js` | `/api/users` | `POST /login`, `/logout`, `GET /profile`, `PUT /change-password`, sessions, staff `/invitations`, `/cashiers` (create, PIN, activate), `/:id/ownership`, reset password/PIN |
| `mfa.js` | `/api/users/mfa` | `GET /`, `POST /setup`, `/enable`, `/disable` |
| `devices.js` | `/api/devices` | `POST /enrolments`, `/enrol`, `/:id/revoke`, `GET /me/staff`, `POST /pin-login` |
| `registers.js` | `/api/registers` | Registers and tills (list, create, update) |
| `platform.js` | `/api/platform` | Platform owner only: overview, customers, registrations (approve/reject), invitations, suspend/reactivate, audit, emails |
| `public.js` | `/api/public` | `GET /registration-challenge`, `POST /registrations`, view/accept invitations |
| `sales.js` | `/api/sales` | `POST /checkout` (fiscal, main path), `POST /` (pending only), `/:id/fiscalize` (retry), `/:id/refund`, `/:id/debit-note` |
| `shifts.js` | `/api/shifts` | `/mine` (the till I am on, counts I owe), `/tills` (every till and who is on it), `/open-for-till`, `/:id/handover`, cash in/out/paid-out/safe-drop, `/:id/end`, `/declaration`, `/close`, `/reopen`, `/adjustments`; older flow: `/open`, `/ensure`, `/:id/confirm-opening` |
| `tillLock.js`, `tillApprovals.js` | `/api/till` | Cart sessions, scan, approval-gated line reversal; approval tickets |
| `products.js`, `categories.js` | `/api/products`, `/api/categories` | CRUD, composition, bulk register, CSV |
| `inventory/` | `/api/inventory` | Stock, `/receive`, `/adjust`, `/bulk-adjust`, `/history`, expiry, import/export, reports |
| `stock-adjustments.js` | `/api/stock-adjustments` | Read-only history (`POST /` returns 410) |
| `purchaseOrders.js`, `goodsReceivedNotes.js`, `supplierReturns.js`, `suppliers.js`, `customers.js` | `/api/...` | Purchasing and reference data |
| `branches.js` | `/api/branches` | CRUD, ZRA branch registration |
| `receipts.js`, `printers.js` | `/api/receipts`, `/api/settings/printers` | Receipt fetch/reprint; printers |
| `settings.js` | `/api/settings` | `/business`, `/security`, `/roles`, `/backup` |
| `zraDevice.js` | `/api/zra/device` | `GET /ready`, `GET/PUT /`, `POST /test` |
| `zra.js` | `/api/zra` | Legacy/ops invoice retry surface |
| `vsdc.js` | `/api/vsdc` | Status, initialise, codes, branches, stock, items, purchases, imports |
| `items.js` | `/api/items` | ZRA classification/tax/unit lookups, item save |
| `forecourt/` | `/api/forecourt` | Pumps, attendants, transactions |
| `reports.js`, `audit.js` | `/api/reports`, `/api/audit` | Reports; audit list and `/verify` |

---

## 8. Authentication & Authorization

### Ways to sign in
| Who | How |
|---|---|
| Platform owner | Email and password on `/login`, two-step code if enabled; sent to `/platform` |
| Owner, Admin, Manager, Supervisor, Viewer, Auditor | Email and password; joined by one-time emailed invitation |
| Cashier | Name and 6-digit PIN on an **enrolled till** (no email needed) |

- Tokens are JWTs: 24h, 7d with "remember me", a shorter fixed period for PIN sign-ins (`lib/issueToken.js`).
- **Tokens can now be revoked** (`lib/sessions.js`): logout and "terminate session" revoke one sign-in; password change, PIN reset and deactivation bump `tokenVersion` and end all of that person's sign-ins. Revoking a till device ends sign-ins made on it.
- The session *list* is still an in-memory map, lost on restart; revocation itself is in the database.
- **PIN guessing** is limited per cashier and per device (`lib/pinLoginThrottle.js`); approval PINs by `lib/approvalThrottle.js`.
- A business can require two-step sign-in for Admins and Owners; until set up they reach only their profile.
- The token's `permissions` claim is a display snapshot. Membership, status and permissions are **re-read on every request**.

### Which role applies
`lib/staff.js`: an `OWNER` membership acts as `ADMIN`; otherwise the membership's `staffRole` applies, falling back to the account's role. One person can hold different roles in different businesses. **Platform access is a separate table** (`PlatformAccess`, checked by `middleware/platform.js`); no business role grants it.

### Authorization: two independent systems

**1. Permission-based access** (`lib/permissions.js` + `RolePermission`):
- `DEFAULT_PERMISSIONS` is seed data; the database matrix is what is enforced, and **each business has its own**.
- 60-second per-business cache, cleared on write.
- **ADMIN has no code-level bypass**: every permission is an explicit, toggleable row.
- New permissions added by a release are given to every business at start-up (`lib/permissionTopUp.js`); ones an administrator switched off stay off.
- `shifts:operate` is separate from `shifts:reconcile`/`viewExpected`/`viewVariance`, so a cashier never sees expected cash or closes their own drawer. Turning `shifts:operate` off for a role on the Roles page stops that role from working a till.
- The frontend hides what you cannot do, but the backend is the real check.

**2. Rank + PIN supervisor approval** (`lib/approval.js`; `VIEWER/AUDITOR(0) < CASHIER(1) < SUPERVISOR(2) < MANAGER(3) < ADMIN(4)`), unaffected by matrix edits:
- Gated actions: **LINE_REVERSAL**, **ORDER_DISCOUNT**, **SHIFT_END**.
- `requestApproval()` checks the approver's PIN or password. **Nobody can approve their own request.**
- Ending a shift with nobody else there is *not* a ticket: `endShift()` checks the person's own PIN or password (`confirmItIsMe()`), and only in the two cases §12 names.
- The ticket is short-lived, single-use and bound to the action; the mutation consumes it inside its own transaction.

**Route guards**: `requireRole`, `requirePermission`, `requireAllPermissions`, `requireAnyPermission`; refusals are audited.

---

## 8A. Multi-business isolation

Three things keep businesses apart:

1. **Tenant gate** (`middleware/auth.js`, `lib/tenancy.js`): the user needs an active membership in an `ACTIVE` business. `X-Tenant-Id` is honoured only for a business the person belongs to. Suspension applies on the next request.
2. **Query scope** (`lib/tenantContext.js`, `lib/tenantScope.js`): the request's business is held in `AsyncLocalStorage`. A Prisma extension adds it to every read, update and delete, stamps it on every create (including nested ones) and refuses cross-business links. **With no business in context the query is refused.** Scoped models are derived from the schema (any model with `tenantId`, minus platform tables).
3. **Database guard**: triggers named `tenant_link_guard` block cross-business links.

Rules for new code:
- Cross-business work (timers, maintenance) must say `runAsSystem('reason', ...)`.
- **Raw SQL is not covered by the scope.** Only use it on row ids already found through the scope.
- A new business table needs `tenantId`, a `tenant` relation and per-business unique indexes.
- There is **no row-level security**.
- Branch codes are unique across the installation, so non-original businesses get a hidden suffix (`lib/branchCode.js`). Use `defaultBranchCode()`, never the literal `'main'`.

The app connects as a restricted database role (`smartpos_app`, `scripts/setup-app-db-role.js`); migrations run separately as the owner.

---

## 8B. Platform owner and joining

```
Public /register (or platform "add customer")
   → CustomerRegistration (PENDING)
   → platform owner approves: ONE transaction creates the Tenant, main branch,
     REG-01/TILL-01, business profile and the business's own role matrix
   → invitation email (outbox) or a one-time link shown once
   → /invite/:token: the person chooses a password and becomes OWNER
   → Owner sets up the ZRA device, adds products and staff, enrols tills
```

- Create the first platform owner with `scripts/create-platform-owner.js`; no HTTP endpoint can.
- A platform-owner email cannot be invited into a business (`PLATFORM_ACCOUNT`).
- Invitation links are single use, stored only as hashes, and expire.
- The public form has a rate limit, honeypot, caps and a signed browser puzzle (`lib/registrationChallenge.js`); it is not a CAPTCHA.

### Each business's ZRA device (`lib/zraDevice.js`)
- A business saves its own VSDC address, login, TPIN, branch id and serial on the ZRA Sync page.
- The **original** business has no saved row and keeps using the server's environment settings.
- A business without a device gets `ZRA_NOT_CONFIGURED` before stock is touched. **It never falls back to another business's device.**
- `VSDC_MODE` (mock or official paths) is one setting for the whole server.

---

## 9. Core Business Flows

### 9.1 Sign-in
```
LoginForm → POST /api/users/login → rate limit → bcrypt → [two-step code if enabled] → JWT
PinSignIn (enrolled till) → POST /api/devices/pin-login (device secret + name + PIN) → JWT bound to the device
   → lib/tokenStore.js keeps it (web: cookie + localStorage; desktop: OS-encrypted store)
   → GET /api/users/profile restores the user on reload
```

### 9.2 Checkout (the core fiscal path)
```
CashierDashboard (scan → local journal in IndexedDB → cart; synced to the till-lock session in the background)
   ↓
CheckoutModal.jsx → checkoutSale() → POST /api/sales/checkout
   ↓
lib/saleFiscal.checkoutSale()
   ├─ createGatedPendingSale()
   │    ├─ zraDevice.assertConfigured()   — the business has a VSDC (before any stock is touched)
   │    ├─ assertSufficientStock()        [lib/inventoryStock.js]  — STOCK GATE (row-locked)
   │    ├─ assertRegisteredProducts()     [lib/productRegistration.js] — REGISTRATION GATE
   │    ├─ validateAndLockTillSession()   [if tillSessionId given] — tamper check vs scanned lines
   │    ├─ resolve discount + consumeApproval() if required
   │    └─ createPendingSale()  → Sale(status=PENDING) + SaleItem rows (tax computed, itemClsCd/taxType snapshotted)
   ↓
finalizeSaleFiscally()
   ├─ assertRegisteredProducts() AGAIN (registration may have changed since gate 1)
   ├─ reserveStockForSale()  (row-locked, reservedStock += qty)
   ├─ status → FISCAL_SUBMITTING
   ├─ services/zraInvoice.submitFiscalForSale()
   │    ├─ allocateFiscalInvcNo()  [atomic per-device counter]
   │    └─ lib/vsdc-gateway → payloadBuilders/saveSales.js → endpointAdapter → VSDC/mock
   ├─ VSDC success → completeSaleAfterFiscalSuccess() [ONE transaction]
   │    ├─ Sale.status = COMPLETED, persist rcptNo/qrCode/rcptSign/intrlData
   │    └─ deductStockForSale()  (idempotency-guarded)
   │    then (after the transaction; failures only logged): stockSyncService push + receipt snapshot
   └─ VSDC failure → releaseStockReservationForSale() → status = FISCAL_FAILED (fiscalError recorded)
   ↓
CheckoutModal Step 4 → GET /api/receipts/sales/:id → ReceiptViewModel → ThermalRenderer/A4Renderer
   → routeReceiptPrint() → ESC/POS TCP :9100 OR window.print()
```
Bare `POST /api/sales` (no `/checkout`) only runs the gated-pending-create half — no VSDC submission. Use `/checkout` for the real flow.

### 9.3 Refund (credit note)
```
SalesPage → RefundModal → POST /api/sales/:id/refund
   → lib/saleRefund.refundSale()
      ├─ gate: original sale must be COMPLETED with a real rcptNo, not already fully REFUNDED
      ├─ resolveRefundLines()  — partial (explicit items[]) or full (everything outstanding),
      │    tracked cumulatively across multiple partial refunds via getRefundedQtyBySaleItem()
      ├─ createPendingRefund() → finalizeRefundFiscally()
      │    → zraInvoiceService.submitFiscalForRefund()  (rcptTyCd='R')
      │    → on success (ONE tx): Refund.status=COMPLETED + restoreStockForRefund()
      │        (new synthetic batch, RETURN_IN movement, idempotency-guarded)
      │    → markSaleRefundedIfFully() — flips Sale.status=REFUNDED only once every line is
      │        fully covered across all COMPLETED refunds
      └─ createSnapshotFromSource('REFUND', id)
```
**There is no VOID distinct from CANCELLED.** `Sale.status` is never programmatically set to `CANCELLED` anywhere in the codebase (the enum value exists but is dead for Sale specifically — `CANCELLED` *is* used for `PurchaseOrder`). A refund (credit note + stock restore) is the only mechanism for reversing a completed sale.

### 9.4 Debit note
```
SalesPage → DebitNoteModal → POST /api/sales/:id/debit-note
   → lib/saleDebitNote.debitNoteSale()  (rcptTyCd='D', mirrors refund's fiscal-lock pattern)
   → explicitly does NOT move stock (value-adjustment document only)
```

### 9.5 Shift lifecycle (see §12 for full detail)
```
(on no till) ──pick a till + count the opening cash [POST /shifts/open-for-till]──▶ OPEN
OPEN ──sales, refunds, cash in/out, paid out, safe drop──▶ OPEN
OPEN ──handover [POST /shifts/:id/handover]: cash counted, next person takes over──▶ OPEN
OPEN ──end [POST /shifts/:id/end]──▶ PENDING_RECONCILIATION + immutable ZReport, endMode =
         SECOND_PERSON  a supervisor, manager or admin signs it off with their PIN
         LEFT_SHIFT     one of them who never worked it ends it alone: own PIN/password + a reason
         OWNER_ALONE    the owner ends a shift they worked themselves: own PIN/password
PENDING_RECONCILIATION ──count [POST /:id/declaration], now or later──▶ (same)
PENDING_RECONCILIATION ──check [POST /:id/close], count compared with the Z──▶ CLOSED
CLOSED ──reopen [Manager+]──▶ PENDING_RECONCILIATION (never back to OPEN)
CLOSED ──ShiftAdjustment [Supervisor+]──▶ (same, explains a variance, never edits frozen numbers)
```

### 9.6 Purchasing (PO → GRN → stock)
```
DRAFT ──send──▶ SENT ──receiveAgainstPurchaseOrder() (partial, row-locked, one GRN per call)──▶
   PARTIALLY_RECEIVED ──(more receives)──▶ ... ──▶ RECEIVED (terminal)
DRAFT/SENT ──cancel (only if nothing received yet)──▶ CANCELLED

Each receive: receiveStock() [lib/receiving.js] → weighted-avg cost blend, new InventoryBatch,
  PURCHASE_IN StockMovement → (after commit, fire-and-forget) purchaseSaveSync.syncAfterReceive()
  → POST /trnsPurchase/savePurchase to VSDC (ZRA purchase-reporting requirement, item 13*)
```
Supplier returns are a separate, non-fiscal, single-step flow (`lib/supplierReturn.js`) — FIFO-consumes batches, `RETURN_OUT` movement, no VSDC event.

### 9.7 Inventory adjustment / stock-take import
```
InventoryPage → adjust/receive modals → POST /api/inventory/adjust
   → applyStockAdjustment() [lib/inventoryAdjust.js] — writes Inventory + StockMovement +
     StockAdjustment (ZRA audit) + InventoryBatch, atomically, per adjustment

CSV stock-take → plan (validate, no writes) → commit → every changed row routed through
  applyStockAdjustment(auditType:'RECOUNT') — CSV import cannot bypass the ZRA audit trail
```
**No approval gate on stock adjustment** beyond the `inventory:write` permission — unlike discount/reversal/shift-end, adjusting stock quantities requires no supervisor sign-off.

### 9.8 Audit logging (cross-cutting)
Almost every write route calls `auditService.safeLog()` — fire-and-forget, never blocks or throws, falls back to a local file if the DB write fails. Produces real before/after diffs (`oldValues`/`newValues`), not just descriptions, plus a SHA-256 integrity hash verifiable via `GET /api/audit/verify`.

---

## 10. Payment Architecture

- **`PaymentMethod` enum**: `CASH | CARD | MOBILE_MONEY | BANK_TRANSFER` (plus the older `DIGITAL_WALLET`) — a **scalar field directly on `Sale`/`Refund`/`DebitNote`**, not a separate `Payment` model. **No split-tender**: exactly one payment method per transaction.
- **No payment gateway/processor integration exists.** For CARD, the till only records `cardLast4` (typed by the cashier); for mobile money, a phone number; none of this is sent to any card network or mobile-money API for authorization. **Non-cash payment is fundamentally an honor-system label** — the system trusts the cashier that the payment actually cleared elsewhere. Only `cashReceived`/`change` (cash tender) persist meaningfully onto the Sale.
- **Cash is the only method with real financial consequences inside SmartPOS** — it's the only one that feeds `expectedClosingCash` in shift reconciliation (§12). Card/wallet/bank sales are tracked for reporting but don't affect the cash-drawer math.
- **Two independent ZRA payment-type mapping tables exist** for the same enum (`services/zraInvoice.js`'s `getPaymentType()` and `lib/vsdc-gateway/payloadBuilders/saveSales.js`'s `mapPayment()`) — same intent, different implementation, worth consolidating if ever touched (not urgent, both produce correct output today).
- **Discount interaction**: line discounts reduce the taxable base *before* tax is computed (`taxblAmt = splyAmt − discount; taxAmt = taxblAmt × rate`), matching ZRA's `dcAmt`/`dcRt` model.

---

## 11. Sales Architecture

**State machine** (`SaleStatus`):
```
PENDING → FISCAL_SUBMITTING → COMPLETED → REFUNDED (only on full-refund coverage)
                            ↘ FISCAL_FAILED → (retry) → FISCAL_SUBMITTING → ...
```
- `finalizeSaleFiscally()` only accepts retry from `PENDING`, `FISCAL_FAILED`, or `FISCAL_SUBMITTING` — anything else is rejected.
- **Sequential fiscal invoice numbering** (`lib/fiscalInvoiceNumber.js`): an atomic counter per VSDC device (`VsdcDevice.lastInvcNo`, keyed by TPIN, branch id and serial), shared by sales, refunds and debit notes. Each table is unique on `(tenantId, fiscalInvcNo)`; the atomic counter is what prevents collisions across the three.
- **Fiscal reconciliation** (`lib/fiscalReconcile.js`, scheduled every 5 min, only touches records stale ≥10 min): recovers sales/refunds stuck in `FISCAL_SUBMITTING` (checks for an already-received `rcptNo`, then a stored VSDC response, then a live VSDC lookup by invoice number) and sales stuck in `PENDING` (safe blind retry — VSDC was never called). Unrecoverable records land in `FISCAL_FAILED` and need a manual retry (`POST /api/sales/:id/fiscalize` or `POST /api/zra/send-invoice/:id`).
- **Contrast**: `shiftNumber`/`zNumber`/PO/GRN numbers use a weaker **scan-and-increment** helper (`lib/sequentialNumber.js`) with no atomic increment and no in-transaction retry (unique per business) — materially weaker than the fiscal counter, acceptable given low concurrency on those sequences but worth knowing if that ever becomes a contention point.

---

## 12. Shift Architecture

Two ideas carry it:

- **The count and the expected figure are separate facts** (commit `e38b2c3`). Ending a shift freezes a `ZReport`; the cash count is entered on its own; they only ever meet when the shift is checked.
- **Three till rules** (2026-12-28, `lib/tillTurn.js`), which answered 14 faults found by walking the whole process:
  1. **You are on a till only when you say so.** Signing in never opens a shift. Supervisors, managers and admins on no till see the list of tills (`TillList.jsx`) and take one with "Start selling on …" plus the opening cash. A cashier's screen goes straight to the till their device is.
  2. **Money belongs to the till you are on right now.** Sales, refunds and cash movements go to the shift of the person's open `ShiftCashier` row, never to "the shift they opened". On no till, a sale is refused with `409 NOT_ON_A_TILL`: nothing is saved, the basket is kept, and the message says who ended the shift. Somebody on no till who refunds in cash is asked which open till the money comes out of (`REFUND_NEEDS_A_TILL`). One till per person.
  3. **Whoever is left can finish a shift, and the report says who did.** See End, Count and Check below.

```
ShiftStatus: OPEN → PENDING_RECONCILIATION → CLOSED
                              ↖ reopenShift() [Manager+]
```

**`lib/tillTurn.js` is the one place that answers "who is on which till?" and "who may finish this?"** Use `getCurrentOperatingShiftForUser()`, `holdMyShift()` (inside a transaction that adds money), `tillBoard()` and `allowedOn()`. Every shift the API returns carries `you` (`{ mine, end, count, check }`), so a screen offers only what will work; the routes enforce the same functions again.

1. **Open** (`POST /shifts/open-for-till`): one open shift per till and one till per person, both enforced by Postgres.
2. **Operate**: `recordCashMovement()` for `CASH_IN | CASH_OUT | PAID_OUT | SAFE_DROP`, only while `OPEN`. Anything that adds money takes a shared lock on the shift's row and ending or handing over takes it alone (`lockShift()`), so nothing slips in while figures are frozen.
3. **Hand over** (`POST /shifts/:id/handover`): the outgoing person's count is stored as a `HANDOVER` declaration together with what the drawer should have held, and the next person's turn starts. The report shows the difference.
4. **End** (`POST /shifts/:id/end`): in one transaction, computes `buildZReportTotals()` and freezes the `ZReport` (`expectedClosingCash = openingFloat + cashSales − cashRefunds + cashIn − cashOut − paidOut − safeDropsTotal`). **No update route for `ZReport` exists.** Refused for a moment while a sale is still being sent (`SALE_IN_PROGRESS`). Who may:
   - with `approvalId`: a consumed `SHIFT_END` ticket signed by somebody else (`SECOND_PERSON`);
   - with `credential` + `reason`: a supervisor, manager or admin who never worked the shift, from any device (`LEFT_SHIFT`);
   - with `credential`: the **owner**, even of a shift they worked (`OWNER_ALONE`).
5. **Count** (`POST /shifts/:id/declaration`): the person who was on the till last, or, when they are gone, somebody with `shifts:countCash` who never worked it. The owner always may. It can wait: Sell shows "Count the cash from Till X" until it is done, and Cash Register lists it under "To count". **Immutable**; a wrong count is explained later with a `ShiftAdjustment`.
6. **Check** (`POST /shifts/:id/close`, `shifts:reconcile`): needs the count, computes `variance = declaredTotal − expectedClosingCash`. The checker must be somebody who neither worked the shift nor counted it (`SELF_RECONCILE_DENIED`), except the owner; `Shift.checkMode` records which it was.
7. **Reopen** (Manager+): `CLOSED → PENDING_RECONCILIATION`, never back to `OPEN`; cash movements stay locked out.
8. **Adjust** (`ShiftAdjustment`, Supervisor+): only on a `CLOSED` shift with a `ZReport`; needs `reason` + `resolutionNote`; never changes a frozen figure.

The Z-report (screen, print and PDF) has a **Who Did What** part: everybody who was on the till and when, who ended it and why, who signed, counted and checked, every handover with its difference, and a plain note when the owner did it alone. The wording is in `src/lib/shiftReport.js`.

**The cost of rule 3**: nobody double-checks the owner's own drawer. That was the owner's decision, so that a person working alone can close up; it is always marked on the report.

**The older flow** (`POST /shifts/ensure`, `/open`, `/:id/confirm-opening`, status `INITIALIZING`) makes shifts with no till and no `ShiftCashier` rows. No screen uses it now, but many tests do. For those shifts only, `Shift.userId` is also who is on them.

**Partial unique indexes** (Prisma cannot express these, so they are only in the migrations; tests check `pg_indexes`): one active shift per till, one open turn per person (`shift_cashiers_one_till_per_person`), and one active shift per person and branch for shifts with no till.

**Reporting**: shift/cash reconciliation is folded into `GET /api/reports/shifts`, not a separate "cash report" endpoint.

---

## 13. Inventory Architecture

- **Per-branch stock**: `Inventory` is unique on `(productId, branchId)`. `reservedStock` is a soft hold incremented when a sale enters `PENDING`/`FISCAL_SUBMITTING` and released on completion or failure. `availableUnits() = currentStock − reservedStock` gates new cart additions/PO returns; the *actual sale deduction* deliberately checks raw `currentStock` (not `availableUnits()`) — a documented deliberate choice, since the sale's own reservation is released in the same call.
- **Self-healing reconciliation**: `reconcileReservedStock()` runs on a 5-min scheduler, recomputing `reservedStock` from actual in-flight sale rows and zeroing orphaned reservations — implies the team has previously hit reservation-leak bugs; this is drift correction, not part of the normal lifecycle.
- **FIFO batches**: `deductBatchesFifo()` consumes `InventoryBatch` rows ordered by `expiryDate ASC NULLS LAST, receivedDate ASC, createdAt ASC`, row-locked.
- **Canonical write path**: `lib/inventoryAdjust.js`'s `applyStockAdjustment()` is the intended single function for any non-sale/refund/receipt stock mutation — writes `Inventory` + `StockMovement` + `StockAdjustment` (ZRA audit) + `InventoryBatch` atomically. **Known duplication**: `routes/inventory/adjustments.js`'s `/adjust`, `/history`, `/bulk-adjust` handlers reimplement this logic inline rather than calling the shared function — a drift risk (a fix to one path won't automatically reach the other), and `/bulk-adjust` specifically is missing the batch-create-on-IN step the other two paths have.
- **Bulk import/export**: mature plan→commit CSV workflows (`lib/inventoryImport.js` for stock-take/recount, `lib/productImport.js` for catalog create/update with fuzzy category matching and full ZRA field validation) — not stubs.
- **Branches**: each business gets its own default branch. Use `defaultBranchCode()`; registers and tills belong to a branch. Day-to-day use is still mostly single-branch.

---

## 14. Receipt & Invoice Architecture

**`packages/receipt-engine`** — shared TypeScript package, two exports:
- `@smartpos/receipt-engine` — `buildReceiptViewModel()` (pure function, no I/O), `ReceiptViewModel` type (merchant/transaction/items/totals incl. per-rate VAT breakdown/payment/fiscal/customer/footer/receiptMeta blocks), `buildEscPosCommands()`.
- `@smartpos/receipt-engine/react` — `ThermalRenderer`, `A4Renderer`, `ReceiptRenderer` (format switcher). Both renderers emit styled HTML/JSX (not plain text), and both embed a client-side SVG QR code (`qrcode.react`) when `fiscal.qrPayload` is set.

**Snapshot flow**: `lib/saleFiscal.js`, `saleRefund.js` and `saleDebitNote.js` call `createSnapshotFromSource()` **after** the completion transaction; a failure is logged, not fatal. Stored on `ReceiptSnapshot`, unique per `(sourceType, sourceId)` (`SALE`, `CREDIT_NOTE`, `DEBIT_NOTE`). "Immutable" is by convention: the write is an `upsert`. Reprints only increment `reprintCount`, return a copy marked `isCopy`, and are audited.

**QR codes**: SmartPOS does not mint the QR payload/URL — it comes straight from the VSDC response (`data.qrCode || data.qrCodeUrl`, e.g. `https://mock.zra.zm/receipt/{invcNo}` in dev) and is persisted verbatim onto `Sale.qrCode`/etc. Two independent renderers turn that same string into an actual scannable code: the browser (`qrcode.react` SVG) and the thermal printer's own firmware (`GS(k` ESC/POS command) — neither fabricates the payload.

**Printing**: two server/browser paths below, plus the desktop app's own local printing and cash-drawer access (`desktop/services/`, see `docs/DESKTOP.md`).
1. **Network ESC/POS**: `lib/print/escposSend.js` opens a raw TCP socket to a configured `PrinterProfile` (`type: ESCPOS_NETWORK`, `host:port`, default port 9100), writes bytes built by `buildEscPosCommands()`. `POST /api/settings/printers/receipt` is the trigger; `POST /:id/test` sends a synthetic sample.
2. **Browser**: `PrinterProfile.type: BROWSER` short-circuits server involvement entirely — the frontend calls `window.print()` on the rendered receipt DOM.

**Invoice types supported end-to-end**: Sales (S), Credit notes/refunds (R), Debit notes (D), Purchases/GRN (P, separate non-Sale-model flow via `savePurchase.js`). **Commercial/provisional invoices are genuinely not implemented** (zero references anywhere in code or docs).

---

## 15. Back-office Architecture

**Till (cashier-facing)** vs **back-office (management-facing)** is a real, enforced split, not just a UI convention:

- **Global navigation shell** (`components/layout/`): `MainLayout.jsx` is the single router-level layout for every authenticated route, till and back-office alike — it owns `sidebarOpen` state, shows the connection banner, polls ZRA/VSDC status exactly once for the whole session (`useZraStatus.js`, lifted out of what used to be a per-route poller local to `/cashier` that reset to `checking` on every mount/unmount) and hands the result down through `Outlet` context, and renders a header bar (search + notifications) everywhere *except* `/cashier`, which owns its own bar instead (see Till surface below). The sidebar itself is a grouped-navigation rebuild spread across six files: `Sidebar.jsx` (the shell — desktop rail collapses to a 68px icon-only strip, preference persisted to `localStorage['sidebar:collapsed']` and gated to `lg:` breakpoints via `useMediaQuery.js`; below that breakpoint it's always a full-width slide-over drawer regardless of the persisted preference), `SidebarSection.jsx` (one collapsible accordion group per section, expand/collapse state persisted to `localStorage['sidebar:expandedSections']`, collapses to a header-less icon stack when the rail itself is collapsed), `SidebarNavItem.jsx` (a single link, showing a hover tooltip via `SidebarTooltip.jsx` only when the rail is collapsed to icons), and a footer pairing `SidebarStatus.jsx` (the ZRA VSDC connection dot, same status values the Cashier top bar shows) with `SidebarUserMenu.jsx` (identity + logout). Navigation data lives in `navItems.js` as `DASHBOARD_ITEM` — one ungrouped, role-gated entry sitting above every section (a Cashier never sees it: their only landing route is `/cashier`, per `lib/roleHome.js`, not a hidden-by-permission Dashboard) — plus `NAV_SECTIONS`, six permission-filtered groups (**Operations, Catalog, Supply, Insights, Administration, Compliance**), each rendered as its own `SidebarSection`; a section left with zero visible items after permission filtering renders nothing at all, header included. There is no FINANCE section and no standalone Categories or Analytics nav item — categories are managed inside the Products page rather than getting their own nav destination, and no analytics surface exists beyond Reports.
- **Till surface**: `/cashier` route → `CashierDashboard.jsx`, which owns cart/session state and composes three components from `components/cashier/modern/`:
  - `CashierTopBar.jsx` replaced the old `CashierHeader.jsx` + `CashierTabs.jsx` pair (both deleted) with one 48px bar: a workspace-switcher tab row (**Quick shop / Forecourt / Drafts / Tools** — Forecourt is the fuel attendant clearing panel, Drafts is still a placeholder; Tools holds the actual "Shift & Cash" controls — cash in/out, paid out, safe drop, end-shift request) plus three live status icons (`TopBarStatusIcon.jsx`: receipt printer, network connectivity via `useOnlineStatus.js`, and ZRA VSDC via the same `useZraStatus` value `MainLayout` already polled, received through `Outlet` context rather than re-polled here).
  - `ProductGrid.jsx` uses a **split-scroll layout**, not `position: sticky` — the search/filter row is a plain, always-visible box living outside a separate scrolling container that holds only the card grid. This replaced an earlier sticky-header version that hit a real Chromium bug where scrolled-past grid rows stayed visibly painted above the "stuck" bar instead of clipping under it. The row itself holds a search input, an **availability view** selector (`In Stock` [default] / `All Products` / `Out of Stock` — framed as a view of the catalog rather than a filter the cashier manages, and replacing an earlier plain checkbox), a sort dropdown (name/price/stock), a category **Filter** dropdown, and a live count (`N of M` once the view is hiding results). When the default In Stock view leaves the grid sparse, a trailing note below the results states how many more products are hidden and why (`out of stock or unregistered`), with a one-click link back to the All Products view.
  - `CartSection.jsx` now owns the **Checkout** button directly, pinned inline below the totals inside its own panel — there is no more fixed bottom action bar spanning the screen. Discount controls render only when `discountAllowed` is true (a fail-closed default while the discount policy is still loading).

  On no till, `useRegisterShiftInit.js` decides what stands in place of the products: the list of tills, the opening cash, or why there is nothing to do (§12). A basket survives being taken off a till. While somebody sells, the page looks every 20 seconds whether they are still on their till.

  Cashiers explicitly never see `expectedCash`/`variance` figures anywhere in this surface (`EndShiftSheet.jsx` only shows the resulting Z-number) — segregation of duties is enforced by what data the frontend even receives, not just by permission checks on buttons.
- **Back-office surface**: Sales, Cash Register, Products, Inventory, Customers, Suppliers, Purchasing, Reports, Users, Roles, Settings, Devices (till enrolment and device status; replaced the Printers page), ZRA Sync, Audit, plus Account for every user. All lazy-loaded behind `ProtectedRoute`.
- **Platform surface** (`/platform/*`): NUMZ-only shell for dashboard, customers, registrations, emails, audit and account.
- **Public surface**: landing page at `/` (real app screenshots, no offline or compliance claims), `/register`, `/invite/:token`, `/login`, `/setup-till`, and `/download` for the desktop installer (served by Caddy on Numzlab).
- **Dashboard** still has three widgets fed empty arrays (`hourlyStats`, `topProducts`, `paymentMethods`).


---

## 16. External Integrations

| Integration | Purpose | Where |
|---|---|---|
| **ZRA VSDC / Smart Invoice** | Invoice submission, item registration, code and data sync | `services/vsdcService.js`, `lib/vsdc-gateway/`, `lib/zraDevice.js`; mock in development. **Not tested against a real VSDC.** |
| **SMTP email** | Administrator and staff invitations, access notices, new-registration alerts | `lib/mailer.js`, `services/emailOutbox.js`; off unless `EMAIL_ENABLED=true` |
| **ESC/POS printers** | Receipt printing | `lib/print/escposSend.js` (TCP 9100); desktop app for local printers |
| **Browser print** | Alternative receipt output | `window.print()` |
| **PostgreSQL** | Only datastore; no cache or replica | `lib/prisma.js` |

No payment gateway, SMS service or analytics integration exists.

---

## 17. Security Model

- **Sign-in**: JWT (secret validated at boot), bcrypt, password policy, two-step sign-in, revocable sessions, enrolled-device PIN sign-in (§8).
- **Authorization**: per-business permission matrix, separate supervisor approval, separate platform access (§8).
- **Isolation**: tenant gate, query scope, database triggers, restricted database role (§8A).
- **Rate limits**: sign-in, two-step, password change, till enrolment, PIN sign-in and public routes. There is **no global rate limit**.
- **Headers**: `nosniff` and `no-referrer` on the API, `no-store` on `/api/users`; frame and content headers from the web server. No `helmet`. **CORS is open** (`cors()` with no configuration).
- **Secrets**: `.env` holds database, JWT, email and VSDC credentials. Saved VSDC passwords and two-step secrets are encrypted at rest (`lib/secretBox.js`).
- **Seed accounts** created by `prisma/seed.js` use documented development passwords and must be changed or removed before real use.
- **Audit**: hashed business audit log (`GET /api/audit/verify`) and a separate platform audit log.
- Non-cash payments are trust-based: nothing verifies them externally.

---

## 18. Important Business Rules

- **No sale of an unregistered product**: `assertRegisteredProducts()` blocks checkout (409 `PRODUCTS_NOT_REGISTERED`) for any product not `zraRegistrationStatus: REGISTERED` — checked twice (pending-create and pre-fiscal-submit) since registration state can change between the two.
- **Stock reservation before fiscal commit**: never oversell — stock is reserved at `PENDING`/`FISCAL_SUBMITTING`, only truly deducted on confirmed VSDC success, released on any failure.
- **Tax computed on post-discount base**: line discount reduces the taxable amount before `taxAmt` is calculated.
- **Discount authorization is role/policy-based, not size-based** (a deliberate 2026 redesign, replacing an old "under 10% is free" threshold model — that threshold logic is still computed by `resolveLineDiscount()` but no longer used to gate anything).
- **Nobody approves their own request**: not a line reversal, a discount or a shift end. Whoever worked or counted a shift cannot check it either. **The one exception is the owner**, who may end, count and check their own shift alone; the Z-report says so (§12).
- **ZRA classification/tax fields are snapshotted onto `SaleItem`/`RefundItem`/`DebitNoteItem` at creation time**, not read live from `Product` at submission time — prevents a later product reclassification from silently altering an already-fiscalized or retried transaction.
- **Sale line-item tax/classification fields are frozen**, but **cash movements and stock adjustments require no supervisor approval** — the approval-gating design targets specific high-fraud-risk actions (removing scanned items, discounting, ending a shift), not every mutating action.
- **CSV imports cannot bypass the audit trail** — both stock-take and product-catalog imports route through the same functions (and the same `StockAdjustment`/audit writes) as manual single-record operations.
- **Refunds restore stock into a new synthetic batch**, not the original batch — refunded stock loses its original batch/expiry identity by design.
- **GRN receiving auto-fires ZRA purchase reporting** (fire-and-forget, never blocks or rolls back the receive on VSDC outage) — a deliberate choice to keep purchasing usable even if VSDC is briefly unreachable, with retry available via a manual sync endpoint.
- **A business's main branch cannot be deactivated**: guard in `routes/branches.js`.
- **One business never uses another's ZRA device, numbers or data** (§8A, §8B).
- **Cashiers are not invited by email**: they are added by a manager and sign in by PIN on enrolled tills.

---

## 19. Reusable Capabilities

Before building something new, check whether one of these already does it:

| Need | Reuse this | Not this |
|---|---|---|
| Query business data | `lib/prisma.js` (scoped automatically) | Don't create another `PrismaClient` in app code |
| Do cross-business work | `runAsSystem('reason', ...)` | Don't bypass the scope silently |
| Name the default branch | `defaultBranchCode()` | Don't write `'main'` |
| Send business email | `services/emailOutbox.js` | Don't call the mailer inline in a request |
| Authenticate an HTTP request | `middleware/auth.js`'s `authenticateToken` + `requirePermission`/`requireRole` | Don't hand-roll JWT verification in a route |
| Check a permission in a route | `requirePermission('resource:action')` | Don't inline `req.user.role === 'ADMIN'` checks |
| Gate a high-risk action behind PIN/password | `lib/approval.js` (`requestApproval`/`consumeApproval`) + a new `SupervisorActionType` if needed | Don't build a parallel PIN-check mechanism |
| Mutate stock outside of a sale/refund/receive | `lib/inventoryAdjust.js`'s `applyStockAdjustment()` | Don't write directly to `Inventory`/`StockMovement` (and don't copy `routes/inventory/adjustments.js`'s inline reimplementation either — that's the thing to fix, not the pattern to follow) |
| Lock and read/write an `Inventory` row safely | `lib/inventoryStock.js`'s `lockInventoryRow`, `reserveStockForSale`, `deductStockForSale`, `restoreStockForRefund`, `deductBatchesFifo` | Don't write ad hoc `SELECT FOR UPDATE` stock logic |
| Submit anything to VSDC | `lib/vsdc-gateway/` (`payloadBuilders/*`, `endpointAdapter`, `transport`) via `services/zraInvoice.js` for sales/refunds/debit-notes, or `services/vsdcService.js` for lower-level device/session/stock calls | Don't call the mock/VSDC HTTP API directly from a route |
| Render or print a receipt | `packages/receipt-engine` (`buildReceiptViewModel`, `ThermalRenderer`/`A4Renderer`/`ReceiptRenderer`, `buildEscPosCommands`) + `lib/receipt/snapshot.js` (backend) or `src/lib/printReceipt.js` (frontend routing) | Don't build a new receipt template |
| Look up/search ZRA classification or code data | `services/zraCodesService.js`, `smart-pos-frontend/src/components/products/ClassificationPicker.jsx` | Don't re-implement code lookups against `ZraCode`/`ZraClassificationCode` |
| Register a product with VSDC | `lib/productRegistration.js` + `services/itemManagement.js` | `services/itemClassificationService.js` is a documented **deprecated compatibility facade** — don't build new code against it |
| Log an auditable event | `services/auditService.js`'s `safeLog()` | Don't `console.log` security-relevant actions |
| Make an authenticated frontend API call | `src/lib/apiClient.js`'s `apiFetch()` | `src/services/api.js` is a **deprecated** re-export shim kept only for old call sites — don't build new code against it |
| Check a permission in the UI | `src/hooks/usePermissions.js`'s `canAccess.*`/`hasPermission()` | Don't re-derive `user.permissions.includes(...)` inline |
| Show a modal | `src/components/ui/Modal.jsx` (+ `useDialog` hook) — accessible, focus-trapped, Escape-to-close | Several older components still hand-roll `fixed inset-0` overlays (`CheckoutModal`, `RefundModal`, `DebitNoteModal`, inline `InventoryPage` modals) — treat these as debt, not a pattern to copy |
| Build a labeled form field | `src/components/ui/Field.jsx` (`TextField`/`TextAreaField`/`SelectField`) — proper `id`/`htmlFor`/`aria-*` wiring | Don't hand-roll `<label>`/`<input>` pairs |
| Format currency | `src/utils/cartTotals.js`'s `formatZmw()` | Several dashboard components still hand-roll `Intl.NumberFormat` calls — don't add a fifth copy |
| End a shift from any UI surface | `src/components/shifts/EndShiftSheet.jsx` | Pass it the shift with its `you`; it picks the right way to end it. Don't rebuild the approval-ticket or PIN steps per page |
| Find who is on a till, or what somebody may do about a shift | `smart-pos-backend/lib/tillTurn.js` | Never use `Shift.userId` for this |
| Export a report/journal to PDF | `src/lib/shiftPdf.js` | — |
| Parse/build CSV | `smart-pos-backend/lib/csv.js` (hand-rolled RFC4180-ish, no dependency) | — |

---

## 20. Current State

**Built**:
- Fiscal checkout, refunds and debit notes; stock reservation and deduction; reconciliation.
- Multi-business tenancy, platform-owner portal, self-registration, invitations.
- Permissions per business, supervisor approval, PIN sign-in on enrolled tills, two-step sign-in.
- Registers, tills, shifts, handover and reconciliation; durable scan pipeline and barcode scanning.
- Purchasing, inventory, CSV import/export, reporting, audit, receipts.
- Forecourt attendant clearing (early phases), Windows desktop app, offline phase 1 (honest connection state and session survival; **sales still need the server**).

**Test files** (counted 2026-12-28, not run): backend 44 unit + 67 integration, frontend 38, desktop 6.

**Not proven**: nothing has been run against a real ZRA VSDC.

**Deployment**: Docker Compose; on the Numzlab server `docker-compose.yml` + `docker-compose.numzlab.yml`, with Caddy serving the frontend. The backend source folder is mounted into the container and run with `nodemon`, so **saved backend edits are live**. Frontend changes need an image rebuild. After rebuilding, check that the container really serves the new files.

---

## 21. Known Gaps / Technical Debt

**Fiscal (higher priority)**:
- **Historical signature bug**: older sales stored `intrlData` in `rcptSign`; `scripts/backfill-fiscal-signatures.js` recovers it (dry-run by default). Whether it has been run on live data was not checked.
- **Mock versus reality**: the mock has matched wrong assumptions before. Check payloads against `vsdc-extracted.txt`, not just the mock.
- **No sale-level idempotency key**: if the connection drops mid-checkout, the cashier must check Sales before charging again.

**Tenancy**:
- No row-level security; raw SQL bypasses the query scope.
- `VSDC_MODE` is server-wide, not per business.
- No data export or close-out for a business that leaves; no CAPTCHA on public registration.

**Backend**:
- `Invoice` model is write-only.
- `routes/inventory/adjustments.js` reimplements `lib/inventoryAdjust.js`; `/bulk-adjust` also creates no batch on stock-in.
- `SupplierReturnStatus.CANCELLED` is never set.
- No stock-transfer route: `TRANSFER_IN`/`TRANSFER_OUT` appear only in reports and ZRA code mapping.
- `POST /api/inventory/mark-expired` changes stock without an audit entry.
- `jobs/reconcileFiscal.js` is a manual wrapper; the in-process scheduler is what runs.
- Business profile values from `.env` apply only when the profile is first created.

**ZRA features without a screen**: purchase sync/retrieve, import retrieve/decide, item retrieval and stock retrieval have routes but no frontend. Under the two-layer definition of done they are not complete. (Branch sync now has a button.)

**Frontend**:
- Three empty dashboard widgets; Drafts tab is a placeholder.
- Two API-client folders (`api/`, `services/`) with no rule; `services/cashierService.js` is empty.
- Several older modals hand-roll overlays instead of `ui/Modal.jsx`.
- Most business lists have no pagination.
- No shared toast or debounce utility.

**Testing and CI**: frontend and desktop tests are not run by CI.

**Naming**: the product is "NUMZ POS" on the landing page and desktop app, and "Smart POS"/"SmartPOS" elsewhere.

**Desktop**: the installer has not been verified on a real Windows machine as far as the project notes record.

---

## 22. Target State

- **ZRA certification**: apply for a VSDC, connect the real device in the sandbox (`scripts/sandbox-smoke.js`, `VSDC_MODE=official`), certify, then production. Waiting on ZRA registration steps and then on testing against the real service.
- **Two-layer definition of done** (`zra-self-checklist.md`): a checklist item needs backend evidence **and** UI evidence.
- **Offline**: phases 2 to 5 in `OFFLINE_DESIGN_PROPOSAL.md` are proposals only.
- **Tenancy**: row-level security as a further layer is noted as open.
- **Forecourt**: later phases are not built; read `lib/forecourt/` and `routes/forecourt/` first.

---

## 23. Architectural Decisions

Established, intentional choices — do not "fix" these without understanding why they were made first:

- **No separate VOID status** — a refund is the only reversal mechanism for a completed sale; `CANCELLED` exists in the schema but is dead for `Sale` specifically (deliberate, per project memory: "no data model backs" a distinct void concept cleanly).
- **No suspended sales, credit/account tender, or gift vouchers** — deliberately omitted (registers/tills were omitted too, then built); each "expands scope without strengthening the core POS" (project memory, direct quote).
- **Discount authorization is role/policy-based, not percentage-threshold-based** — a deliberate replacement of an earlier "under 10% is free" model; the old threshold-calculation code path (`resolveLineDiscount`'s `requiresApproval` output) is retained but explicitly retired from actually gating anything.
- **ADMIN has no authorization bypass** — every permission, including ADMIN's, is a real toggle-able `RolePermission` row, to avoid maintaining two authorization models (one configurable, one hardcoded-privileged).
- **Self-approval is structurally impossible for approval tickets** (line reversal, discount, shift end), with no setting to relax it. Checking your own shift is blocked in the same way. **Relaxed once, on purpose (2026-12-28):** the owner of a business may finish their own shift alone, because one-person shops could not close at all. It is recorded as `OWNER_ALONE`, never hidden.
- **Cash-count and Z-report generation are decoupled by design** — a physical cash count never influences the frozen expected-cash figure, and the frozen figure is computed before any count happens; the two are only ever compared, never blended, and always by different users.
- **Sale-time snapshotting of tax/classification fields onto line items** — a later Product edit must never retroactively change what an already-submitted (or retried) sale reports to ZRA.
- **GRN receiving fires ZRA purchase reporting asynchronously and non-blockingly** — a receive should never fail or roll back because VSDC happens to be down; sync gaps are retryable later, not silently ignored (persisted `zraSyncedAt`/`lastSyncError` fields make gaps visible).
- **Discounts don't get redistributed into VSDC item-level fields** — order-level discount is submitted as a distinct `cashDcAmt`/`cashDcRt` residual rather than being algebraically pushed down into each item, deliberately matching the ZRA spec's own worked example rather than a simpler-but-non-compliant approach.
- **Network ESC/POS + browser print only, no USB** — the printer integration surface is deliberately scoped to what a small retail deployment actually needs.
- **Single PostgreSQL instance, no cache layer, no message queue**: background work runs in the one Express process. The email outbox is a table with leases, not a queue service.
- **Businesses share one database, separated by `tenantId`**, not a database or schema each.
- **A business with no ZRA device cannot sell**; there is no fallback device.
- **Platform access is a separate table**, never a business role.


---

## 24. Open Questions

- Is the `Invoice` model meant to be shown somewhere, or removed?
- How does a real VSDC behave (errors, timing, edge cases the mock does not exercise)?
- Has the signature backfill been run on live data?
- Behaviour with more than one backend instance: permission, security-setting and VSDC-connection caches are per process, and the schedulers would run in each.

---

## 25. Quick Reference

**"I need to touch..."**

| ...this concept | Start here |
|---|---|
| Tenant isolation | `smart-pos-backend/lib/tenantScope.js`, `tenantContext.js`, `tenancy.js`, `middleware/auth.js` |
| Platform owner, registration, invitations | `services/platformService.js`, `lib/provisionWorkspace.js`, `lib/staffInvitations.js`, frontend `src/pages/platform/`, `src/pages/public/` |
| PIN sign-in and tills | `routes/devices.js`, `lib/tillDevice.js`, `routes/registers.js` |
| Email | `services/emailOutbox.js`, `lib/mailer.js`, `lib/emailTemplates.js` |
| A business's ZRA device | `lib/zraDevice.js`, `routes/zraDevice.js` |
| Desktop app | `desktop/`, `docs/DESKTOP.md` |
| Checkout / fiscal submission | `smart-pos-backend/lib/saleFiscal.js`, `services/zraInvoice.js` |
| Refunds / credit notes | `smart-pos-backend/lib/saleRefund.js` |
| Debit notes | `smart-pos-backend/lib/saleDebitNote.js` |
| Stock reserve/deduct/restore | `smart-pos-backend/lib/inventoryStock.js` |
| Stock adjustment (manual/CSV) | `smart-pos-backend/lib/inventoryAdjust.js` (canonical — not `routes/inventory/adjustments.js`'s inline copy) |
| Shift open/end/close/reconcile | `smart-pos-backend/lib/tillTurn.js` (who is on a till, who may finish it), `lib/shift.js`, `lib/cashierDeclaration.js`, `lib/zReport.js`, `lib/shiftAdjustment.js` |
| Supervisor PIN approval | `smart-pos-backend/lib/approval.js`, `routes/tillApprovals.js` |
| Till/cart tamper-check | `smart-pos-backend/lib/tillLock.js` |
| Discount rules | `smart-pos-backend/lib/discountPolicy.js` |
| RBAC / permissions | `smart-pos-backend/lib/permissions.js`, `middleware/auth.js`, frontend `src/hooks/usePermissions.js` |
| Purchasing (PO/GRN/returns) | `smart-pos-backend/lib/purchasing.js`, `lib/receiving.js`, `lib/supplierReturn.js` |
| VSDC/ZRA submission internals | `smart-pos-backend/lib/vsdc-gateway/`, `services/vsdcService.js`, `services/zraInvoice.js` |
| Product ZRA registration | `smart-pos-backend/lib/productRegistration.js`, `services/itemManagement.js` |
| Receipts (generate/render/print) | `packages/receipt-engine/src/`, `smart-pos-backend/lib/receipt/`, frontend `src/lib/printReceipt.js` |
| Audit logging | `smart-pos-backend/services/auditService.js` |
| Reports | `smart-pos-backend/lib/reports.js`, `routes/reports.js`, frontend `src/components/reports/` |
| Database schema | `smart-pos-backend/prisma/schema.prisma` |
| App bootstrap / schedulers | `smart-pos-backend/index.js` |
| Cashier till UI | `smart-pos-frontend/src/components/cashier/modern/CashierDashboard.jsx` (+ `CashierTopBar.jsx`, `ProductGrid.jsx`, `CartSection.jsx` in the same folder) |
| Checkout UI | `smart-pos-frontend/src/components/CheckoutModal.jsx` |
| Shift/reconciliation UI | `smart-pos-frontend/src/pages/CashRegisterPage.jsx`, `src/components/shifts/`, `src/hooks/useRegisterShiftInit.js` |
| Global sidebar / nav structure | `smart-pos-frontend/src/components/layout/Sidebar.jsx`, `navItems.js`, `MainLayout.jsx` |
| Frontend API client | `smart-pos-frontend/src/lib/apiClient.js` |
| Frontend auth state | `smart-pos-frontend/src/contexts/AuthContext.jsx` |
| Deployment | `scripts/deploy-numzlab.sh`, `docker-compose.yml` + `docker-compose.numzlab.yml` |
| Ground-truth ZRA spec | `vsdc-extracted.txt` (repo root) — cross-check against this, not the mock server, for real compliance questions |
| Most current compliance status | `smart-pos-backend/docs/zra-self-checklist.md` |
