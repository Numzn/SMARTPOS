# Phase 4, part B: till screens and the complete cashier flow (plan)

Status: plan for approval, nothing built. Follows `PHASE4_CASHIER_PIN_SIGNIN_DESIGN.md` (backend, built and live) and `AUTH_COMPLETE_FLOW.md`.
Audited 2026-12-18: frontend, desktop app, backend routes.

## 1. Audit result: what exists and what does not
| Need | Exists today | Gap |
|---|---|---|
| Choose which till this device is | `RegisterSelectPrompt` + `useRegisterShiftInit`, remembered in `localStorage` (`smartpos:resolvedTillId`) | Unchecked by the server. Enrolment will set it from the server's answer. |
| Add a user, reset PIN, deactivate | `UsersPage`, `UserModal`, `UsersTable`, `SetPinModal` (generate or set, shown once) | Page and `GET /api/users` are Admin-only; no PIN-only cashier flow; Managers locked out. |
| Approver PIN at the till | `SupervisorApprovalModal` | None. |
| Hand a till to another cashier | `HandoverModal`, `useRegisterShiftInit` states | None. Reused for "switch cashier". |
| Store a secret on the device | `tokenStore` (desktop: OS secure store, fixed key list) | New key needed in the desktop app; web uses `localStorage`. |
| Sign-in screen | `LoginForm` (email, password, MFA code) | No name tiles, no PIN pad. |
| Enrol a till | Nothing (the Devices page is printers, scanners, drawers) | New. |
| Lock screen / idle lock | Nothing (the "till lock" in code is a server cart session) | New. |
| Cashier list for managers | Nothing | New backend endpoint. |
| Profile shows a real email | `/users/profile` returns the placeholder `@cashier.invalid` and no `pinOnly` | Backend patch. |

## 2. The complete flow
### A. One-time set-up of a till (manager, then the till)
1. Manager signs in with email and password, opens **Users, Tills**, picks a till, **Enrol a device**. Server returns an 8-character code, shown once, 15 minutes, single use.
2. On the till (signed out), the login page shows **Set up this till**. The person types the code and an optional device name.
3. Server returns the device secret once. The app stores `{secret, deviceId, tillId, tillName, branchId}` on the device, sets the remembered till (`smartpos:resolvedTillId`), and goes to the sign-in screen.
4. Wrong or expired codes show one plain message. After 10 wrong tries from one address the screen says to wait (HTTP 429).

### B. Adding a cashier (manager)
1. **Users, Cashiers, Add cashier**: name, branch (a Manager's own branch is fixed), PIN (generated and shown once, or typed: exactly 6 digits, not easy).
2. The list shows name, branch, status, last sign-in, a **PIN only** badge and a **Locked** badge when the cashier is locked out. Actions: Reset PIN, Deactivate, Reactivate. No email, no password actions.

### C. Daily sign-in (cashier)
1. Login page on an enrolled device shows **Who is selling?** with name tiles for this branch and a link **Manager? Use email and password**.
2. Cashier taps their name, enters the 6-digit PIN on the pad (physical keyboard works too). Wrong PIN: one message, the pad clears. Locked: the message says wait (with the time from `Retry-After`).
3. On success the app signs in as CASHIER, lands on `/cashier`, and the till is already known, so no till picker.
4. Shift handling is unchanged: opening and closing a shift stays an explicit cashier action; sign-in and sign-out never open or close one.

### D. Locking, switching, signing out
1. **Idle lock**: after 10 idle minutes (default) the screen locks. The cart and shift stay as they are. Unlocking needs the same cashier's PIN (a fresh sign-in, which replaces the token).
2. **Lock now** button in the top bar.
3. **Not you? Switch**: from the lock screen, tiles again. A different cashier signing in ends the first cashier's session. An open shift stays with its owner, so the second cashier gets the existing "till in use, hand over" state.
4. **Sign out** returns to the tiles, not the email form.
5. The lock is a screen guard against casual use. The security boundary is the server (session limits, device checks, revocation).

### E. When something goes wrong
| Situation | What the screen does |
|---|---|
| Forgot PIN | "Ask your manager." Manager resets it; the cashier's old sessions end and the lock clears. |
| Locked out (5 wrong) | Message with the wait time. Manager reset clears it at once. |
| Device switched off by a manager | Next call returns `DEVICE_NOT_ENROLLED` or `SESSION_REVOKED`; the app clears the stored device and shows **Set up this till**. |
| Server unreachable | Tiles cannot load or sign in; the existing connection banner shows; retry button. A signed-in cashier keeps the existing offline resume. |
| Cashier deactivated while signed in | Next request returns 403 `USER_INACTIVE`; app returns to the tiles. |
| Business suspended | Existing workspace-blocked screen. |
| Manager needs email sign-in on the till | **Use email and password** link, always present. |

## 3. Backend patches (do first, small, tested)
- **B1** `GET /api/users/cashiers`: Admin and Manager (a Manager sees their own branch). Returns id, name, branchId, isActive, lastLoginAt, `locked` (5 failed tries in the last 15 minutes).
- **B2** Profile, login and PIN-login responses: add `pinOnly` and `branchId`; `email` is `null` for PIN-only accounts.
- **B3** `GET /api/devices/tills`: tills a manager may enrol (Admin all, Manager own branch), so Managers do not need `settings:read`.
- **B4** `POST /api/users/cashiers/:id/activate`: reactivate a cashier (Manager within own branch).
- **B5** (small) Idle-lock minutes: a business setting with default 10; if no suitable settings row exists, ship the screen with a constant first.

## 4. Screens
| # | Screen | Where | Notes |
|---|---|---|---|
| S1 | Set up this till | `/setup-till` (public), link on login | Code field (auto-uppercase, dash optional), device name, plain errors. |
| S2 | Name tiles + PIN pad | replaces the login body when a device is stored | Tiles as buttons; pad keys 44x44 CSS px or larger; also accepts typing and paste. |
| S3 | Lock screen | overlay in `MainLayout` for PIN-only sessions | Same pad; Switch and Sign out. Idle timer resets on any input. |
| S4 | Users page tabs | `UsersPage`: **Staff** (Admin), **Cashiers** (Admin, Manager), **Tills** (Admin, Manager) | Reuses `Modal`, `Field`, `SetPinModal` pattern (6 digits for cashiers). |
| S5 | Enrol code dialog | Tills tab | Code shown once with copy, expiry countdown, replaces older open code. |
| S6 | Enrolled tills list | Tills tab | Name, till, last seen, status, **Revoke** with confirmation. |
Also: hide the password change panel on the Account page for PIN-only accounts and show the name, not the email, in the sidebar.

## 5. Where the code goes
- New: `lib/tillDevice.js` (store/read the device record, header helper), `api/devicesApi.js`, `components/auth/PinSignIn.jsx`, `components/auth/SetupTill.jsx`, `components/auth/PinPad.jsx`, `components/auth/LockScreen.jsx`, `hooks/useIdleLock.js`, `components/users/CashiersTab.jsx`, `components/users/TillsTab.jsx`, `components/users/AddCashierModal.jsx`.
- Changed: `LoginForm.jsx` (mode switch), `AuthContext.jsx` (`pinLogin`, `lock`), `App.jsx` (route), `MainLayout.jsx` (lock overlay), `UsersPage.jsx` (tabs, Manager access), `UsersTable.jsx`, `AccountPage.jsx`, `SidebarUserMenu.jsx`, `userService.js`, `useRegisterShiftInit.js` (use the device's till).
- Desktop (later release): add `till.device` to the secure-store key list; until then the desktop app keeps the record in its local storage.

## 6. Tests and checks
- Backend: tests for B1 to B4 in the existing suite; full suite as the restricted role.
- Frontend (vitest + Testing Library, already in the repo): PinPad (digits, backspace, paste, keyboard), PinSignIn (success, wrong, locked with wait time, device revoked), SetupTill (good code, bad code, rate limit), LockScreen (idle trigger, wrong PIN, switch), Cashiers and Tills tabs (Admin vs Manager views, branch fixed for Manager, PIN shown once).
- Live walk-through on https://pos.lab.numz.site with throwaway data: enrol, add cashier, sign in, lock, switch, revoke, reset PIN; then remove the data.
- Rollout: backend patches via the scratch copy, backup, install and smoke test as before; frontend rebuilt and the served bundle checked; every step committed locally, pushed only when asked.

## 7. Standards and references (checked 2026-12-18)
Confirmed against a web page:
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html): the same generic answer whether the name or secret was wrong or the account is locked or disabled, same status and timing. Used for: one "That PIN is not right" answer and no tile hints beyond name.
- [OWASP Web Security Testing Guide, weak lock-out](https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/04-Authentication_Testing/03-Testing_for_Weak_Lock_Out_Mechanism): 5 to 10 failed tries is a typical threshold; too high helps attackers, too low locks out real users. Used for: 5 per cashier. It also warns lockouts can be abused to block people; the per-cashier scope and manager reset limit this.
- [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html): verifiers must rate-limit failed attempts on an account (section 3.2.2). Used for: the lockout design.
- [WCAG 2.2 SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/understanding/target-size-minimum.html): at least 24x24 CSS pixels (AA); 2.5.5 Enhanced uses 44x44 (AAA). Used for: PIN pad keys and tiles at 44x44 or larger.
- [WCAG 2.2 SC 3.3.8 Accessible Authentication](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication.html): remembering a secret is a cognitive test; allow autofill and paste. Used for: the PIN field accepts typing and paste, and the email-and-password path always remains.
- [WCAG 2.2 SC 2.2.1 Timing Adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html): time limits should be adjustable; security limits can count as essential. Used for: the idle lock minutes are a setting, with a warning before locking.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html): idle, absolute and renewal timeouts. Secondary sites quote 2 to 5 minutes for high-risk and 15 to 30 for low-risk applications and an 4 to 8 hour absolute range; I could not confirm the numbers on the OWASP page itself.

Not confirmed (do not quote): the exact attempt ceiling NIST gives for PIN-type authenticators (a secondary source says 100 consecutive failures for some authenticators); the OWASP idle-timeout figures above.

Our own choices (not from a standard): 6-digit PINs; 5 tries per cashier and 20 per device per 15 minutes; 10-minute idle lock (between the two OWASP ranges quoted by secondary sources); 12-hour sign-in; one cashier name per branch; manager-only enrolment; screen lock as a guard, not a boundary.
