# Phase 4 design: staff invitations by email

Status: design only, nothing built. Written 2026-12-17.
Builds on phase 3 (role per business, Owner) and on the invitation + email
machinery that already exists for the first company administrator.

## 1. What this phase delivers

Anyone who works for a business, from the manager to the newest cashier, joins
by an emailed one-time link sent from the business's own Users page. Nobody
types a password for someone else, and nobody has to be handed a temporary
password.

Done when: an Owner invites a cashier by email, the cashier opens the link,
sets a password, signs in as a cashier of that business only, and cannot see
any other business. A person who already has a login can be invited to a second
business and keeps one login with a separate role in each.

## 2. What already exists and is reused

| Piece | Where | Reused for |
|---|---|---|
| 256-bit token, only its SHA-256 stored, 72 h, single use | lib/platformTokens.js | staff links |
| Email outbox with retries, lease, no secret on the row | services/emailOutbox.js | staff emails |
| Fixed, escaped templates, no tracking, no redirects | lib/emailTemplates.js | one new template |
| Public landing and accept calls, rate limited, generic errors | routes/public.js | extended, not duplicated |
| Existing account must prove its password; platform accounts refused | services/platformService.js acceptInvitation | same rule |
| Role and Owner on the membership | phase 3 | what an accepted invitation creates |

## 3. Who may invite whom

Fixed rules in code (a security rule, not something a business edits):

| Inviter's role here | May invite |
|---|---|
| Owner | Admin, Manager, Supervisor, Cashier, Viewer |
| Admin | Admin, Manager, Supervisor, Cashier, Viewer |
| Manager | Cashier only |
| Everyone else | nobody |

- Nobody is invited as Owner. Ownership is granted afterwards, by an Owner,
  with the phase 3 ownership call.
- A new permission `users:invite` (default: Admin, Manager) decides who sees
  the feature at all. The table above then limits which roles they can choose.
  An Owner always works as Admin, so they always have it.
- The role is fixed at invitation time. The invitee cannot change it.

## 4. Lifecycle

```
            create                 worker sends                 invitee opens link
 (none) ───────────▶ WAITING ─────────────────▶ SENT ───────────────────────────▶ ACCEPTED
                       │  ▲                       │  │
            4 failed   │  │ resend                │  └── 72 h pass ──▶ EXPIRED
            attempts   ▼  │                       │
                     FAILED ◀── (resend) ─────────┘      inviter/admin ──▶ REVOKED (from any open state)
```

- WAITING: the row exists and an email is queued. No link exists yet.
- SENT: the link was minted and the email accepted by the mail relay.
- Resend always mints a NEW link and revokes the old one (same behaviour as
  the administrator invitations today).
- The 72 hours start when the email is sent, not when it was requested.

## 5. Data model (all additive)

New table `staff_invitations`:

| Column | Notes |
|---|---|
| id, tenantId (FK tenants) | the inviting business |
| email | lower-cased; the link only works for this address |
| staffRole | the role they will hold in this business |
| branchId | optional; must be a branch of this business |
| invitedById | the inviter's user id |
| tokenHash (unique, nullable), expiresAt (nullable) | filled in when the email is sent |
| sentAt, usedAt, revokedAt, acceptedUserId, createdAt | |

- It is a platform-style table: the public accept call has no signed-in
  merchant, so the model is excluded from automatic merchant filtering (like
  `admin_invitations`). Every business-facing query adds `tenantId` explicitly
  and a test proves it.
- `email_outbox`: new kind `STAFF_INVITATION` and a nullable
  `staffInvitationId`. The row still holds no secret. Dedupe key
  `staff-invite:<id>:<send number>`.
- `tenant_memberships.branchId` (nullable, falls back to the account-level
  branch, exactly like `staffRole`). Reason: a person in two businesses cannot
  have one global branch. Authentication reads it the same way it reads
  `staffRole`.

## 6. Flow, step by step

1. Create. `POST /api/users/invitations { email, role, branchId? }`.
   Checks: caller has `users:invite`; role allowed for the caller (section 3);
   email looks valid; not already an ACTIVE member here (409); business has
   fewer than the pending cap; caller under their rate limit; branch belongs to
   this business. The response is identical whether or not the email already has
   a login anywhere, so the form cannot be used to find out who has an account.
   Writes the invitation (WAITING) and the outbox row in ONE transaction, then
   kicks the worker.
2. Send. The worker claims the row, checks the business is ACTIVE and that the
   inviter is still an active member allowed to invite that role, then mints a
   token (revoking any earlier link), builds the fixed email and sends it. A
   send failure revokes the new link at once and retries (1, 5, 30 minutes,
   then FAILED).
3. Open the link. `GET /api/public/invitations/:token` now finds either kind of
   invitation and returns: business name, role label, inviter's name, whether
   an account already exists for the address, expiry. Unknown, used, revoked,
   expired or suspended-business links all return the same generic error.
4. Accept. `POST /api/public/invitations/:token/accept`.
   - New person: full name and a password that passes the existing policy;
     the account is created with this role as its default.
   - Existing account: must enter their current password (400 on a mismatch);
     nothing about the account changes; platform accounts are refused.
   Either way, in one transaction: the link is spent (single use under
   concurrency), the membership is created or re-activated with the invited
   role, branch, and `MEMBER` or `TENANT_ADMIN` as before, and the business's
   own audit log records it.
   At accept time it is checked again that the business is ACTIVE and the
   inviter is still allowed. If not, the link fails generically.
5. Sign in. Nothing new: phase 2 and 3 already give them only this business,
   with the role held here.

## 7. Managing invitations

- `GET /api/users/invitations`: this business's invitations with status
  (waiting, sent, failed, expired, accepted, revoked), who sent each, and
  whether email delivery is switched on. Admins and Owners see all; a Manager
  sees only their own.
- `POST /api/users/invitations/:id/resend`: 60 second cooldown, new link.
- `DELETE /api/users/invitations/:id`: revoke. Only the person who sent it, an
  Admin or an Owner.
- When a person is removed or deactivated from a business, their pending
  invitations are revoked in the same step.
- Re-inviting someone who was removed re-activates their membership with the
  new role.

## 8. Abuse and safety controls

The email goes out from the platform's own sender address to any address a
signed-in user types, so it must not become a spam tool.
- Fixed template; the inviter writes no text. Business name and inviter name
  are sanitised and escaped like the existing templates. No tracking pixel, no
  redirecting link.
- Caps: 10 invitations per inviter per hour, 50 per business per day, 100
  pending per business; one live invitation per email per business; 60 second
  resend cooldown. Public accept and read keep their existing limits.
- Only ACTIVE businesses can invite, and business data stays locked for new
  merchants until phase 6, so this cannot be reached by a business that
  has not been approved and provisioned.
- No enumeration: creating an invitation, and every public failure, look the
  same for known and unknown addresses.
- Tokens: same primitive as today, never logged, never stored in plain form.
- Every create, resend, revoke and accept is audited per business.

## 9. Screens (frontend)

- Users page: an Invite staff button and dialog (email, role limited to what
  the caller may invite, optional branch); a Pending invitations table with a
  status chip, expiry, Resend and Revoke.
- The existing /invite/:token page learns the staff variant: "You have been
  invited to join <Business> as <Role>", and for an existing account a
  password-only form.
- Needs a frontend rebuild and a redeploy; the deploy can serve a stale image,
  so the container is checked afterwards.

## 10. The email

Subject: `You are invited to <Business> on NUMZ POS`
Body: who invited you and as what role, the one-time button/link, "works once
and expires in 72 hours", "NUMZ will never ask for your password by email",
"if you did not expect this, ignore it". Nothing else.

## 11. Decisions that are the owner's to make

Recommended answer first.
1. Admins can invite every role (including other Admins), as they can create
   them today. Alternative: only Owners can invite Admins.
2. A copy-the-link fallback beside email, for the moment email is switched off
   or an address bounces: the inviter is shown the link once, like the platform
   console already does. Alternative: email only.
3. Staff links last 72 hours, same as administrator links. Alternative: 7 days.
4. The old "Admin types a password for a new user" call (`POST /api/users/register`)
   stays for now, and is retired in phase 6 once invitations are proven.
   Alternative: switch it off now.

## 12. Not in this phase

Bulk or CSV invitations, SMS, custom messages from the inviter, bounce and
complaint handling, "your invitation was rejected" emails, and giving the
Owner a screen to transfer ownership (the API from phase 3 exists).

## 13. Build order and tests

1. Migration (table, outbox kind and link, membership branch, permission).
2. Library: authority rules, create, send (extend the worker), accept, revoke.
3. Routes and the new email template.
4. Tests: authority matrix (every role against every role), cap and cooldown,
   single use under concurrency, existing account proves password, platform
   account refused, expiry, resend revokes the old link, removal revokes
   pending, inviter demoted before accept, no enumeration (identical bodies),
   business isolation of the list, outbox retries and failure, token never in
   a log or on a row.
5. Screens, rebuild, redeploy.
6. Live check on the original workspace with a real email to the test address,
   then clean up. A full new-business run (register, approve, invite a cashier,
   first sale) is phase 6's test, not this one's.

## Amendment (2026-12-18): cashiers are not invited by email

Decision from the owner: cashiers sign in with a **user and a PIN**, not an email invitation.

- A Manager, Admin or Owner adds a cashier with a name, a branch and a PIN. No email is needed.
- Sign-in is a two-step "who, then PIN": on an enrolled till the cashier picks their name tile, then enters the PIN
  (see docs/AUTH_REDESIGN_PROPOSAL.md, section B5-B7). The user is never typed as an email.
- PIN sign-in works only from tills the business has enrolled, never from the open web, and only for the CASHIER role.
- PIN guessing is limited per cashier (the approval limiter in `lib/approvalThrottle.js` is the model) and every
  sign-in is audited. PINs follow `checkPin` (no 1234, 0000 and the like).
- Email invitations stay for Admin, Manager and Supervisor. Cashiers who also have an email can be given a full login later.
- Open: an enrolled-till record (device enrolment) does not exist yet and is part of this work.


## Amendment (2026-12-18): decisions on who may invite

Approved by the owner:
- Only Owners and Admins invite by email. Managers do not invite; they add cashiers (no email) for their own branch.
- Only an Owner invites Admins. An Admin invites Manager, Supervisor, Viewer and Auditor.
- A new read-only **Auditor** role (reads everything including the audit trail and reports; no changes, no export of personal data) with an access end date, 90 days by default. Viewer stays operational read-only.
- Owners are told whenever Admin, Auditor or Owner access is granted.
- Required MFA for Owners and Admins is a separate later step.
Sources and which rules are our own choice are listed in `AUTH_COMPLETE_FLOW.md`.
