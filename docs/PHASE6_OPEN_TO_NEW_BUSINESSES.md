# Phase 6: open to new businesses

Until now only the original business could trade. Every other business was refused at sign-in
(`WORKSPACE_NOT_AVAILABLE`) while the isolation work was built. Phase 6 removes that block and
makes a new business ready to trade the moment you approve it.

## What changed

**Approving a business sets it up completely** (`lib/provisionWorkspace.js`, called inside the same
transaction that creates the business, so there is never a half-set-up business):

- its own `main` branch,
- one register (`REG-01`) and one till (`TILL-01`) on that branch, so its first till can be enrolled,
- its receipt profile, from its registered name and TPIN,
- its own role-to-permission matrix (a copy of the defaults that it then owns and can edit).

Running it again changes nothing that already exists.

**Branch codes are kept apart per business** (`lib/branchCode.js`). Tills, shifts and sales point at a
branch by its code, and codes are unique across the whole system, so two businesses could not both have
`main`. The original business keeps plain codes. Every other business's codes carry a hidden suffix
taken from its id (`main~9bz5cwr9wq`). People never type or see it; the branch screens show
`displayCode`.

**"No branch named" no longer means the original's branch.** About 60 places fell back to `'main'`.
They now use the signed-in business's own default branch (`defaultBranchCode()`), and
`lib/tenantScope.js` stamps the business's own branch on any new row that names none.

**The sign-in block is gone** (`lib/tenancy.js`). Any active business may trade; a suspended one is refused.

**No more silent default to the original business.** The database's
`DEFAULT 'tenant_legacy_default'` on 53 `tenantId` columns is removed (migration
`20261220090000_open_to_new_businesses`). A write that names no business is now refused instead of
landing in the original's records. Existing rows are untouched.

**A business with no ZRA device is told so, before anything happens.** Checkout and refunds check
first (`zraDevice.assertConfigured`), so no stock is reserved and no half-sale is left behind. The till
shows "Not set up" in its status pill, and checkout explains what to do. `GET /api/zra/device/ready`
lets any signed-in person ask whether the business can sell yet.

## What is not done

- A real ZRA device has not been tried; tests use a stand-in. Fiscal completion in the new-business
  test is simulated at `completeSaleAfterFiscalSuccess`.
- No browser walk-through of the new screens (the Chrome tool was unavailable).
- A new business's permission matrix is a copy taken at approval. A permission added by a later
  release reaches the original business through the seed, not automatically a business created before it.
- Seed scripts (`prisma/seed.js`, `scripts/seed-inventory.js`) now name the original business
  explicitly; `seed-inventory` stock helpers use a plain client and may need the same.
- Still open: CAPTCHA on public registration, duplicate-TPIN warning on the review screen, database
  row-level security as a third layer, data export and close-out for a leaving business.

## Follow-up: permission top-up and registration hardening

- **Permission top-up** (`lib/permissionTopUp.js`, runs once at server start): adds any permission a release
  added to the defaults to every business's own matrix, as granted. A permission an administrator switched
  off has a row, so it stays off; existing rows are never changed. Safe to run twice.
- **Look-alike warnings on registration review**: each pending application is checked against other
  applications, customers and existing accounts (same tax number, administrator or contact email, company
  name). A tax number that already belongs to a customer needs a deliberate "I have checked" before approval
  (`409 DUPLICATE_REGISTRATION` otherwise), and the acknowledgement is written to the audit log. Manual
  customer creation by the platform owner is not gated.
- **Sign-up puzzle** (`lib/registrationChallenge.js`): the public form fetches a signed puzzle and the browser
  solves it in about a second. Single use, expires after 30 minutes, form must be at least 1.5 s old. It slows
  mass sign-ups; it is not a picture CAPTCHA and does not stop a determined person. Emergency switch:
  `REGISTRATION_CHALLENGE=off`.

## Browser walk-through (2026-12-18)

A throwaway copy of the whole system (own database, pretend tax server, no email) was driven in a real
headless Chromium: register, platform owner approves, administrator sets a password and signs in, sets up the
ZRA device, adds a product, sells for cash, adds a cashier, enrols a till, and the cashier signs in by PIN.
It worked end to end, and it found these problems, all fixed and live:

- **Device initialisation saved nothing** when the administrator pressed "Test connection" first (the sign-in
  was reused, so initialisation reported success without saving the device). Now it really initialises.
  Test: `tests/unit/vsdcInitializeAfterSignIn.unit.test.js`.
- **Receipts of a new business printed a demo phone number and a returns policy** it never chose. New
  businesses now start with only "Thank you for shopping!".
- **Five places still said selling was "not yet open"** or the workspace "not available" (register page, landing
  page, invitation confirmation, platform customer page).
- Server messages pointed to "Settings, ZRA tax device"; the card is under ZRA Sync.
- The status pill now follows a device change at once instead of after 30 seconds.
- A new product's stock showed 0 until the page was reloaded.
- The Tills tab showed the internal branch code (`main~017uvki10i`) instead of `main`.

Still not tried: a real ZRA device (only the pretend server), the Windows desktop app, and email delivery.
