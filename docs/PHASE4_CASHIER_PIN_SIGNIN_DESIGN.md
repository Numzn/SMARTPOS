# Phase 4, part A: cashiers sign in with a name and a PIN (proposal)

Status: approved 2026-12-18. Slice A (backend) built; slices B and C not yet. Companion to `PHASE4_STAFF_INVITATIONS_DESIGN.md` (email invitations for everyone above cashier) and to the till sign-in ideas in `AUTH_REDESIGN_PROPOSAL.md`.

## 1. The idea in one paragraph
A till (a browser or the desktop app) is **enrolled** once by a manager. From then on, a cashier at that till taps their name and types a 6-digit PIN. No email, no password, no invitation. The same screen offers "Manager? Use email and password". PIN sign-in never works from a device that has not been enrolled.

## 2. What a cashier is
- A normal `User` row, a membership in exactly one business with `staffRole = CASHIER`, and a branch.
- New flag `User.pinOnly` (boolean). A pin-only account has no usable email or password: the email is a reserved unroutable placeholder (`<id>@cashier.invalid`), the password is random and never shown, and `POST /api/users/login` refuses pin-only accounts with the same answer as a wrong password.
- A pin-only cashier belongs to one business only. If the person later needs a real login (or works for two businesses), a manager "upgrades" the account by adding an email, which sends the normal email invitation from the other design and clears `pinOnly` when accepted.
- Created by Owner, Admin or Manager (permission `users:invite`) with: name, branch, optional PIN (generated if left empty, shown once). Existing endpoints `POST /:id/pin` (reset PIN) and deactivate are reused.

## 3. Enrolling a till (new)
New table `till_devices` (merchant-scoped): `id`, `tenantId`, `tillId` (the till this device is), `name`, `secretHash` (SHA-256 of a 256-bit secret), `enrolledById`, `enrolledAt`, `lastSeenAt`, `revokedAt`.
New table `device_enrolments`: `id`, `tenantId`, `tillId`, `codeHash`, `createdById`, `expiresAt` (15 minutes), `usedAt`.

Flow:
1. Manager opens Settings, Tills, picks a till, taps **Enrol a device**. The server shows an 8-character one-time code (shown once, 15 minutes, single use, wrong codes are rate-limited per address: 10 failed tries per 15 minutes; with 31^8 possible codes and a 15-minute life this is out of reach).
2. On the till, the person enters the code on the enrol screen. The server checks it, creates the `till_devices` row and returns a long device secret **once**. The browser or desktop app stores it (desktop: the app's secure store; browser: local storage).
3. Every later PIN-sign-in request sends the secret in a header. The server stores only its hash.
4. A manager can see enrolled devices (name, till, last seen) and **revoke** one. Revoking also invalidates every session that was signed in on it.
Only Owner, Admin or Manager can enrol or revoke. An enrolled device is tied to one business and one till (so one branch).

## 4. Signing in
- `GET /api/devices/me/staff` (device secret only): the tiles for this till's branch: cashiers that are active, have a PIN, and belong to that branch. Returns id, display name and colour only. Nothing is returned for an unknown or revoked device.
- `POST /api/devices/pin-login` `{ userId, pin }` + device secret:
  - checks device not revoked, user is a pin-capable cashier of the same business and branch, then the PIN;
  - on success returns a normal session token with extra claim `dev` (the device). The token role is CASHIER and it cannot change passwords, manage users or open MFA.
  - the token is rejected the moment the device is revoked, the cashier is deactivated, their PIN is reset or their `tokenVersion` changes (existing per-request DB check, plus the device check).
  - lifetime: until end of shift, 12 hours at most.
- Same answer for unknown cashier, wrong PIN and not-allowed cashier (400 "Wrong PIN"), so the tile list cannot be probed with guesses.
- **Lock screen**: the till locks after a configurable idle time (default 10 minutes). Unlocking needs the same cashier's PIN. Another cashier can sign in over it (the lock records who). This reuses the till lock that exists (`lib/tillLock.js`).
- Offline: PIN sign-in needs the server. The existing offline resume of an already signed-in session is unchanged.

## 5. Stopping PIN guessing (a 6-digit PIN is 1,000,000 possibilities)
Same pattern as the approval limiter just built: every attempt is recorded before the PIN is checked and removed if correct (new table `pin_login_attempts`: tenantId, deviceId, userId, createdAt).
- 5 wrong tries for one cashier, 15 minutes, then that cashier's PIN sign-in is locked for the window. Other cashiers are not affected.
- 20 wrong tries across a whole device in 15 minutes, then the device is locked for the window.
- Per-address limiter on top (the existing express-rate-limit one).
- 429 `PIN_LOCKED` with `Retry-After`. A manager can clear a lock at once by resetting the cashier's PIN.
- Every success, failure and lock is audited (device, cashier, address).
- PIN rules: exactly 6 digits for sign-in, the existing `checkPin` ban on easy PINs, and a new PIN must differ from the previous one.
- Worst case for a stolen enrolled till: 5 guesses per cashier per 15 minutes, about 480 per day per cashier against 1,000,000 PINs, with every miss audited and a manager able to revoke the device in one tap.

## 6. What stays as is
Admin, Manager and Supervisor keep email and password (plus the email invitation from the companion design). Platform owners keep MFA. PIN sign-in is not offered to them.

## 7. Build in three slices (each ends with tests, a DB backup and a live smoke test)
- **A. Backend**: `pinOnly`, `till_devices`, `device_enrolments`, `pin_login_attempts`, endpoints (create cashier, enrol, list/revoke devices, tiles, pin-login), device check in the auth middleware, audit, tests.
- **B. Screens**: enrol screen, till sign-in (tiles + PIN pad), lock screen, Users page "Add cashier", Settings "Devices". Desktop app support (secure secret store) as a follow-up release.
- **C. Email invitations** for Admin, Manager, Supervisor (companion design).

## 8. Decisions I need
1. 6-digit PINs for cashier sign-in? Recommend yes (supervisor approval PINs stay 4 to 6).
2. Is one cashier at one business only acceptable? Recommend yes; upgrading to a full login covers the exception.
3. Idle lock default 10 minutes, set per business? Recommend yes.
4. Sign-in token lifetime 12 hours? Recommend yes.
5. Allow a browser (not only the desktop app) to be enrolled? Recommend yes, since many tills are browsers.
6. Order: A, then B, then C? Recommend yes, so cashiers work first.


## Built in slice A (backend), differences from the proposal
- Endpoints: `POST /api/users/cashiers`, `POST /api/users/cashiers/:id/pin`, `POST /api/users/cashiers/:id/deactivate`; `POST /api/devices/enrolments`, `POST /api/devices/enrol`, `GET /api/devices`, `POST /api/devices/:id/revoke`, `GET /api/devices/me/staff`, `POST /api/devices/pin-login`.
- Who: Owner and Admin for any branch, Manager for their own branch, by role check (the `users:invite` permission is not introduced yet because existing businesses already have saved permission matrices).
- Two cashiers in one branch cannot share a name (the name is the tile).
- Not yet: idle lock and its per-business setting, the screens, the desktop secret store, "upgrade to full login".
