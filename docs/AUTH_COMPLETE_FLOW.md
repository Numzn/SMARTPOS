# SmartPOS: the complete flow for everyone (proposal)

Status: proposal. Built today: tenancy phases 0 to 3, the auth fixes, platform owner console, admin invitation by email. Not built: staff invitations, till enrolment, cashier PIN sign-in (see the two PHASE4 design docs).

## Who exists
| Person | Signs in with | Created by | Works for |
|---|---|---|---|
| Platform owner (you, the operator) | Email, password, two-step code (MFA) | Script on the server | All businesses, from the console only |
| Owner | Email and password | Platform owner approves the registration, system emails the invitation | One business (can also be staff elsewhere) |
| Admin | Email and password | Owner or Admin invites by email | One or more businesses, separate role in each |
| Manager | Email and password | Owner or Admin invites by email | Same |
| Supervisor | Email and password (PIN for approvals) | Owner, Admin or Manager invites by email | Same |
| Viewer | Email and password | Owner or Admin invites by email | Same, read only |
| Cashier | Name tile and 6-digit PIN on an enrolled till | Owner, Admin or Manager adds them, no email | One business and branch |

## Flow 1: a new business joins
1. Business owner fills the public registration form on the landing page (company, contact, email, TPIN).
2. Platform owner reviews it in the console and approves. Rejection sends a plain notice.
3. Approval creates the business as **pending**, and queues the invitation email (outbox, no secret stored).
4. The owner opens the link (single use, 72 hours), sets a password (10+ characters, not common) and becomes the **Owner**.
5. Until phase 5 and 6 are built the business stays locked out of trading. Phase 6 then creates its first branch, till, tax profile and permission matrix and opens it.
6. First sign-in: the Owner lands on a short setup (business details, first branch, first till).

## Flow 2: the Owner builds the team
- Management roles (Admin, Manager, Supervisor, Viewer): Users page, **Invite**, email, role, optional branch. The system emails a link. The person opens it:
  - new person: sets a password, joins with that role;
  - already has a login (here or at another business): signs in with it, joins with a separate role for this business;
  - the link is re-checked on use: business still active, inviter still allowed.
  Pending invitations can be resent (60-second cooldown) or revoked. Limits: 10 per inviter per hour, 50 per business per day.
- Who may invite whom: Owner and Admin invite anyone except an Owner. Manager adds cashiers only. Owners are made by an existing Owner (`POST /api/users/:id/ownership`); the last Owner cannot step down.
- Cashiers: Flow 3.

## Flow 3: a cashier, from nothing to first sale
1. Manager enrols the till: Settings, Tills, **Enrol a device**, gets an 8-character code (15 minutes, single use).
2. On the till (browser or desktop app) the code is entered once. The till keeps a long device secret; the server keeps its hash.
3. Manager adds the cashier: name, branch, PIN (generated if empty, shown once, 6 digits, no 1234 or 0000).
4. At the till the cashier sees name tiles for their branch, taps their name and types the PIN. A session of at most 12 hours begins.
5. The cashier opens a shift (existing flow), sells, and ends the shift. Discounts and voids that need a supervisor use the supervisor step-up (existing approval, now limited to 5 wrong tries).
6. The till locks after 10 idle minutes. The same cashier's PIN unlocks it, or another cashier signs in over it.

## Flow 4: everyone's normal day
- **Management roles**: open the site, email and password. After 10 failed tries per 15 minutes the account is paused. A deactivated account is only revealed to someone who has the right password.
- **Cashier**: Flow 3 steps 4 to 6. Wrong PIN 5 times locks that cashier for 15 minutes; 20 wrong on a device locks the device.
- **Supervisor approval**: the cashier asks, the supervisor types PIN or password at the till, a 3-minute ticket is minted. 5 wrong tries per pair locks the pair.
- **Platform owner**: console login always with the two-step code.

## Flow 5: when something goes wrong
| Situation | What happens |
|---|---|
| Cashier forgets PIN | Manager resets it (shown once). All that cashier's sessions end. |
| Cashier locked out | Waits 15 minutes, or a manager resets the PIN. |
| Staff forgets password | Manager or Admin resets it (generated, shown once). Later: self-service reset link by email. |
| Till stolen or lost | Manager revokes the device. Every session on it ends at once. |
| Staff leaves | Owner, Admin or Manager deactivates or removes them. Sessions end, history stays. |
| Owner leaves | Another Owner removes them. The last Owner cannot leave. |
| Invitation not received | Resend, or revoke and invite again. Email can be corrected before sending. |
| Person works at two businesses | One login, a separate role and branch in each, chosen on sign-in. |
| Business suspended | Staff sign-in is refused with a plain message; data is kept. |
| Platform owner loses their two-step device | Recovery codes, then the server script. |

## Flow 6: what each person can reach
Owner and Admin everything in their business (Owner also ownership and billing details). Manager: staff cashiers, shifts, reports, approvals, stock. Supervisor: approvals, voids, shift overrides. Cashier: sell, own shift only. Viewer: read only. The permission matrix per business decides the exact items; the roles above are the defaults.

## Build order (each ends with tests, a DB backup, a live smoke test)
1. Cashier accounts, till enrolment, PIN sign-in (backend)
2. Till screens: enrol, tiles and PIN pad, lock screen, Add cashier, Devices
3. Staff email invitations (Admin, Manager, Supervisor, Viewer)
4. Self-service password reset by email, forced password change after an admin reset
5. Phase 5 (tax device per business) and phase 6 (open to new businesses)

## Sources and what is our own choice (checked 2026-12-18)

Rule of thumb: the standards give the principle; the exact table of who may invite whom is our own design.

### Confirmed against a web page
| Practice | Source | What was confirmed |
|---|---|---|
| Separation of duties | NIST SP 800-53 AC-5, via [UpGuard summary](https://www.upguard.com/compliance/nist-sp-800-53/ac/ac-5) and [Tenable](https://tenable.com/audits/references/800-53/AC-5) | Identify and document duties to be separated, and set access authorizations that support it. It reduces abuse of authorized privileges without collusion. |
| Account review | NIST SP 800-53 AC-2(j), via [Tenable](https://tenable.com/audits/references/800-53) | Reviews accounts for compliance at an organization-defined frequency. NIST sets no fixed interval. |
| Two factors for strong sign-in | [NIST SP 800-63B-4, AAL2](https://pages.nist.gov/800-63-4/sp800-63b/aal) | AAL2 needs proof of two distinct factors, and the verifier must offer at least one phishing-resistant option. |
| Deny by default, least privilege | [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) | Deny by default, explicit configuration preferred over framework defaults, plan least privilege early. |
| MFA for administrators | PCI DSS v4.0 8.4.1, via [BDO](https://www.bdo.com/insights/digital/pci-dss-version-4-0-multi-factor-authentication) and [Schellman](https://hub.schellman.com/blog/new-mfa-requirements-in-pci-dss-v4) | MFA for non-console administrative access into the cardholder data environment. Applies where PCI is in scope. |

### Not confirmed (do not quote yet)
- AC-6 least privilege: only the enhancement list was returned, not the control text.
- PCI DSS 7.2.4 and the "every six months" review: no search result confirmed it. Check the official PCI DSS v4.0 PDF.
- OWASP ASVS V4: no result confirmed the chapter number (a 2025 OWASP page suggests authorization moved to "V8" in a later version).
- NIST 800-63B-4 session timeout wording: partly from the older revision; read the current text before citing.

### Our own choices (not from a standard)
- Only an Owner invites Admins (the standards say to restrict privileged grants, not who).
- Managers add cashiers for their own branch only.
- A separate Auditor role, with a 90-day default end date.
- Viewer versus Auditor split, and the 72-hour invitation lifetime.
- Cashier PIN sign-in with 6 digits, 5 wrong tries, 15-minute window.
