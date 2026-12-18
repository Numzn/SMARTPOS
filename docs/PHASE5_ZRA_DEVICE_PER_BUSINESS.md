# Phase 5: each business has its own ZRA tax device

Decision (2026-12-19): option A, one device per business. Basis: VSDC API Specification v1.0.8
(`smart-pos-backend/docs/`, text copy `vsdc-extracted.txt`): every business applies for its own VSDC on ZRA's
portal, and initialises it with a tax number (TPIN), branch id and device serial that ZRA issues; the keys
live with that device (sections 3.2, 4.1, 4.2, 5.1).

## How it works
- `zra_device_settings` (one row per business): device address, optional path, username, password (AES-256-GCM,
  `lib/secretBox.js`), TPIN (unique across businesses), branch id, device serial, on/off, last connection test.
- `lib/zraDevice.js` stores and validates the settings and keeps one in-memory connection per business, rebuilt
  whenever the saved settings change. `middleware/auth.js` loads it for each signed-in request.
- `services/vsdcService.js` keeps the same `vsdcService` import everywhere. It now forwards each call to the
  connection of the business the request is for. The original business has no row and keeps the server settings
  (`VSDC_URL`, `BUSINESS_TPIN`, `BRANCH_ID`, ...), unchanged, and cannot edit them on screen.
- A business with no settings (or switched off) gets `ZRA_NOT_CONFIGURED` (HTTP 409). It never falls back to the
  original business's device: that would report its sales under another business's tax number.
- Invoice numbers run per device (`lib/fiscalInvoiceNumber.js` uses the business's own TPIN and branch).
- A saved login session is reused only for the same tax number and branch.
- Screen: ZRA Sync page, "Your ZRA tax device" (Admins and Owners, `zra:admin`). API: `GET/PUT /api/zra/device`,
  `POST /api/zra/device/test`; initialise with `POST /api/vsdc/initialize`.

## Safeguards
- Address must be http(s), no login in the URL, no link-local or cloud-metadata hosts (LAN and local VSDC allowed).
- A TPIN can belong to one business only (also refused if it equals the server's `BUSINESS_TPIN`).
- The password is never sent back to the browser; leaving it blank keeps the saved one.
- Changing settings is audited (HIGH) without the password and clears the last test result.

## Not done (belongs to phase 6)
- New businesses still cannot trade: the workspace gate stays shut, so none can reach these screens yet.
- Checkout for a business with no device should show a clear "set up your ZRA device" message before a sale
  is started. Today it fails with `ZRA_NOT_CONFIGURED`.
- `VSDC_MODE` (test or official paths) is still one setting for the whole server.
- Not verified against a real ZRA VSDC (tests use a stand-in server). The project's compliance checklists still
  say it is not 100% compliant.
