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
