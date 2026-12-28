const express = require('express');
const router = express.Router();
const prisma = require('../lib/prisma');
const {
  shiftInclude,
  getOpenShiftForUser,
  getOpenShiftForBranch,
  getActiveTills,
  openShift,
  ensureShiftForLogin,
  confirmOpeningCash,
  cancelInitializingShift,
  recordCashMovement,
  endShift,
  closeShift,
  reopenShift,
  getShiftReport,
  getShiftTransactions,
  openShiftForTill,
  getCurrentShiftCashier,
  isAuthorizedCashier,
  handoverShift,
  getActiveShiftForTill,
  getCurrentOperatingShiftForUser,
} = require('../lib/shift');
const { withPeople, allowedOn, tillsHeldBy, rolesThatWorkATill, tillStateFor, tillBoard } = require('../lib/tillTurn');
const { submitDeclaration } = require('../lib/cashierDeclaration');
const { listStaff } = require('../lib/staff');
const { createAdjustment, listAdjustments } = require('../lib/shiftAdjustment');
const { listRegisters } = require('../lib/register');
const { authenticateToken, requirePermission, requireAnyPermission } = require('../middleware/auth');
const { defaultBranchCode } = require('../lib/inventoryStock');
const auditService = require('../services/auditService');
const { sendError } = require('../lib/sendError');

const round2 = (n) => parseFloat((n || 0).toFixed(2));

// The person asking, as lib/tillTurn.js needs them to say what they may do.
const viewerOf = (req) => ({
  userId: req.user.userId,
  role: req.user.role,
  isOwner: req.user.tenantRole === 'OWNER',
  permissions: req.user.permissions,
});

// Cash figures a viewer without shifts:viewExpected/shifts:viewVariance must
// never see, on their own shift or anyone else's — this is the field-level
// half of the segregation-of-duties boundary (the route-level half is the
// permission gate on each handler below). Movement totals (cashSales,
// cashIn, etc.) are left in: the operating cashier already knows those,
// they entered them.
function stripCashFigures(cash, permissions) {
  if (!cash) return cash;
  const next = { ...cash };
  if (!permissions.includes('shifts:viewExpected')) {
    delete next.expectedCash;
    delete next.countedCash;
  }
  if (!permissions.includes('shifts:viewVariance')) {
    delete next.variance;
    delete next.variancePct;
  }
  return next;
}

// What the drawer should have held at a handover, and by how much it was out,
// follow the same two permissions. What was counted is the cashier's own figure.
function stripHandover(handover, permissions) {
  const next = { ...handover };
  if (!permissions.includes('shifts:viewExpected')) delete next.expectedCash;
  if (!permissions.includes('shifts:viewVariance')) {
    delete next.difference;
    delete next.variance;
  }
  return next;
}

function stripShiftFigures(shift, permissions) {
  const next = { ...shift };
  if (!permissions.includes('shifts:viewExpected')) {
    delete next.expectedCash;
    delete next.countedCash;
  }
  if (!permissions.includes('shifts:viewVariance')) {
    delete next.variance;
  }
  return next;
}

// A caller may reach their own shift via shifts:operate (ownership required),
// any shift via shifts:viewAll / shifts:reconcile (reconcile because the
// pending-reconciliation queue needs to inspect a shift before closing it),
// or — shifts:recordMovement only — the branch's currently active shift
// (OPEN or PENDING_RECONCILIATION), never arbitrary history.
const CAN_VIEW_ANY = ['shifts:viewAll', 'shifts:reconcile'];

// V1 register/till model: shift.userId only ever means "who opened it" (see
// the schema comment on Shift) — after a handover, the cashier actually
// operating the shift is whoever getCurrentShiftCashier() names, which can
// differ from userId. Without also checking that, a cashier who's just been
// handed a shift couldn't view or operate the very shift they're now
// running. A shift with no ShiftCashier history (the legacy (userId,
// branchId) flow) has no current cashier to check, so this is purely
// additive for shifts opened via openShiftForTill().
async function canViewShift(shift, req) {
  if (CAN_VIEW_ANY.some((p) => req.user.permissions.includes(p))) return true;
  if (req.user.permissions.includes('shifts:operate') && ['OPEN', 'PENDING_RECONCILIATION'].includes(shift.status)) {
    if (shift.userId === req.user.userId) return true;
    const current = await getCurrentShiftCashier(shift.id);
    if (current?.userId === req.user.userId) return true;
  }
  if (
    req.user.permissions.includes('shifts:recordMovement') &&
    shift.branchId === req.user.branchId &&
    ['OPEN', 'PENDING_RECONCILIATION'].includes(shift.status)
  ) {
    return true;
  }
  return false;
}

/**
 * GET /api/shifts/current — the requesting user's currently open shift
 * (shifts:operate holders — checked via getCurrentOperatingShiftForUser,
 * the one unified "is this user operating a shift" answer, whether that's a
 * legacy (userId, branchId) shift or one they're the current ShiftCashier on
 * after a handover), or the branch's currently active shift
 * (shifts:recordMovement only — a role that acts on a till without ever
 * opening one itself).
 */
router.get(
  '/current',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:recordMovement'),
  async (req, res) => {
    try {
      const branchId = req.query.branchId || req.user.branchId || defaultBranchCode();
      const shift = req.user.permissions.includes('shifts:operate')
        ? await getCurrentOperatingShiftForUser(req.user.userId, branchId)
        : await getOpenShiftForBranch(branchId);
      if (!shift) {
        return res.status(404).json({ error: 'No open shift for this user' });
      }
      res.json(stripShiftFigures(shift, req.user.permissions));
    } catch (error) {
      console.error('Error fetching current shift:', error);
      res.status(500).json({ error: 'Failed to fetch current shift' });
    }
  }
);

/**
 * GET /api/shifts/mine — what this person's own till screen needs to know: the
 * shift they are on (or null), the ended shifts whose cash they still have to
 * count, and how their last turn finished ("Mary ended your shift"). Asked on
 * sign-in and whenever the screen comes back, so a shift ended from another
 * device is noticed before the next sale, not during it.
 */
router.get('/mine', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const mine = await tillStateFor(viewerOf(req), req.user.branchId || defaultBranchCode());
    res.json({ ...mine, current: mine.current && stripShiftFigures(mine.current, req.user.permissions) });
  } catch (error) {
    console.error('Error reading the till state:', error);
    sendError(res, error, 'Failed to read your till');
  }
});

/**
 * GET /api/shifts/tills — every till of the branch, who is on it and since when,
 * and what the person asking may do about it. This is what Sell shows somebody
 * who is on no till. Reading it takes no till: only POST /open-for-till does.
 */
router.get(
  '/tills',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const branchId = req.query.branchId || req.user.branchId || defaultBranchCode();
      res.json({ tills: await tillBoard(viewerOf(req), branchId) });
    } catch (error) {
      console.error('Error listing tills:', error);
      sendError(res, error, 'Failed to list the tills');
    }
  }
);

/**
 * GET /api/shifts/active-tills — every currently OPEN or INITIALIZING shift,
 * store-wide. The back office's "Active Tills" view. Registered before
 * GET /:id so this fixed path can never be shadowed by the :id wildcard.
 */
router.get('/active-tills', authenticateToken, requirePermission('shifts:viewAll'), async (req, res) => {
  try {
    const shifts = await getActiveTills();
    const viewer = viewerOf(req);
    res.json({
      shifts: shifts.map((s) => ({ ...stripShiftFigures(s, req.user.permissions), you: allowedOn(s, viewer) })),
    });
  } catch (error) {
    console.error('Error listing active tills:', error);
    res.status(500).json({ error: 'Failed to list active tills' });
  }
});

/**
 * GET /api/shifts — list shifts.
 *
 * shifts:viewAll sees the full store-wide list with whatever filters are
 * supplied. shifts:reconcile alone (no viewAll) only ever sees the
 * reconciliation queue — status is forced to PENDING_RECONCILIATION and
 * every other filter is ignored, so a Supervisor can't widen this into a
 * general shift browser just by adding query params.
 *
 * PENDING_RECONCILIATION rows additionally carry zNumber/hasDeclaration (and,
 * for a viewer with shifts:viewExpected/viewVariance, a declared-total/
 * variance preview) so the back office can visually separate "awaiting
 * declaration" from "declared, awaiting manager review" without a
 * round-trip per row.
 */
router.get(
  '/',
  authenticateToken,
  requireAnyPermission('shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));

      const canViewAll = req.user.permissions.includes('shifts:viewAll');
      const where = {};
      if (canViewAll) {
        if (req.query.branchId) where.branchId = req.query.branchId;
        if (req.query.status) where.status = req.query.status;
        // Everyone who worked it, not only whoever opened it.
        if (req.query.userId) {
          where.OR = [{ userId: req.query.userId }, { shiftCashiers: { some: { userId: req.query.userId } } }];
        }
      } else {
        where.status = 'PENDING_RECONCILIATION';
      }

      const [found, total] = await Promise.all([
        prisma.shift.findMany({
          where,
          include: shiftInclude,
          orderBy: { openedAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.shift.count({ where }),
      ]);
      const shifts = await withPeople(found);

      const shiftIds = shifts.map((s) => s.id);
      const [declarations, zReports] = await Promise.all([
        // Explicitly CLOSING — a shift can now also carry OPENING/HANDOVER
        // declarations (V1 register/till model), and this list's variance
        // math below is specifically "declared vs. frozen expectedClosingCash."
        shiftIds.length
          ? prisma.cashierDeclaration.findMany({ where: { shiftId: { in: shiftIds }, type: 'CLOSING' } })
          : Promise.resolve([]),
        shiftIds.length
          ? prisma.zReport.findMany({
              where: { shiftId: { in: shiftIds } },
              select: { shiftId: true, zNumber: true, expectedClosingCash: true },
            })
          : Promise.resolve([]),
      ]);
      const declByShift = new Map(declarations.map((d) => [d.shiftId, d]));
      const zByShift = new Map(zReports.map((z) => [z.shiftId, z]));
      const canViewExpected = req.user.permissions.includes('shifts:viewExpected');
      const canViewVariance = req.user.permissions.includes('shifts:viewVariance');

      res.json({
        shifts: shifts.map((s) => {
          const decl = declByShift.get(s.id);
          const z = zByShift.get(s.id);
          return {
            ...stripShiftFigures(s, req.user.permissions),
            you: allowedOn(s, viewerOf(req), decl?.declaredByUserId),
            zNumber: z?.zNumber ?? null,
            hasDeclaration: !!decl,
            declaration:
              decl && canViewExpected
                ? {
                    declaredTotal: decl.declaredTotal,
                    declaredAt: decl.declaredAt,
                    variance: canViewVariance && z ? round2(decl.declaredTotal - z.expectedClosingCash) : undefined,
                  }
                : null,
          };
        }),
        total,
        page,
        limit,
      });
    } catch (error) {
      console.error('Error listing shifts:', error);
      res.status(500).json({ error: 'Failed to list shifts' });
    }
  }
);

/**
 * POST /api/shifts/open — open a till for the requesting user.
 */
router.post('/open', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const branchId = req.body.branchId || defaultBranchCode();
    const shift = await openShift({
      userId: req.user.userId,
      branchId,
      openingFloat: req.body.openingFloat,
      notes: req.body.notes,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_OPEN, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: shift.id,
      action: 'OPEN',
      newValues: { openingFloat: shift.openingFloat, branchId: shift.branchId },
      description: `Shift opened by ${req.user.email || req.user.userId} at branch ${branchId}`,
    });

    res.status(201).json(shift);
  } catch (error) {
    console.error('Error opening shift:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to open shift' });
  }
});

/**
 * POST /api/shifts/ensure — get-or-create the caller's active shift. This is
 * what a cashier's till screen calls on load instead of a manual "Open
 * Shift" button: resumes an existing OPEN/INITIALIZING shift, or starts a
 * new INITIALIZING one awaiting an opening-cash confirmation (see
 * POST /:id/confirm-opening). Race-safe via a DB-level partial unique index,
 * not application locking — see ensureShiftForLogin's own doc comment.
 */
router.post('/ensure', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const branchId = req.body?.branchId || defaultBranchCode();
    const shift = await ensureShiftForLogin(req.user.userId, branchId);
    res.status(200).json(shift);
  } catch (error) {
    console.error('Error ensuring shift:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to start shift' });
  }
});

/**
 * GET /api/shifts/registers — V1 register/till model. A cashier-facing,
 * read-only list of registers (with their tills) so the Cashier screen can
 * resolve which one this device is using. Deliberately separate from
 * routes/registers.js's own GET / (settings:read/write — the admin CRUD
 * surface for creating/deactivating them): reading the list to pick one is
 * a completely different, much lower-privilege need than managing them,
 * same shifts:operate gate as everything else a cashier does.
 */
router.get('/registers', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const branchId = req.query.branchId || req.user.branchId || defaultBranchCode();
    const registers = await listRegisters({ branchId });
    res.json(registers);
  } catch (error) {
    console.error('Error listing registers:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to list registers' });
  }
});

/**
 * GET /api/shifts/by-till/:tillId — the active (OPEN) shift for a till, if
 * any. What the Cashier screen checks after resolving a till: no shift ->
 * offer to open one; a shift exists -> check current-cashier to decide
 * "resume" vs. "blocked, someone else is on it."
 */
router.get('/by-till/:tillId', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const shift = await getActiveShiftForTill(req.params.tillId);
    if (!shift) {
      return res.status(404).json({ error: 'No active shift for this till' });
    }
    res.json(stripShiftFigures(shift, req.user.permissions));
  } catch (error) {
    console.error('Error fetching shift for till:', error);
    res.status(500).json({ error: 'Failed to fetch shift for till' });
  }
});

/**
 * GET /api/shifts/handover-candidates — who a cashier can name as the
 * incoming operator on a handover. Same "small, scoped user directory"
 * pattern as GET /api/till/approvers — id/name/role only, not full
 * users:read. Excludes the requester (can't hand over to yourself) and anyone
 * whose role may not work a till; `onTill` names the till somebody is already
 * on, since a person can only be on one. handoverShift() enforces all three.
 */
router.get('/handover-candidates', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const people = await listStaff({ roles: await rolesThatWorkATill(), excludeUserId: req.user.userId });
    const held = await tillsHeldBy(people.map((p) => p.id));
    res.json({
      candidates: people.map(({ id, name, email, role }) => ({ id, name, email, role, onTill: held.get(id) ?? null })),
    });
  } catch (error) {
    console.error('Error listing handover candidates:', error);
    res.status(500).json({ error: 'Failed to list handover candidates' });
  }
});

/**
 * POST /api/shifts/open-for-till — V1 register/till model. Explicit shift
 * open against a specific Till, independent of login — the new parallel
 * path alongside /open and /ensure above (both untouched, still the only
 * way the pre-existing (userId, branchId) flow works).
 */
router.post('/open-for-till', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const shift = await openShiftForTill({
      tillId: req.body?.tillId,
      userId: req.user.userId,
      declaredOpeningCash: req.body?.declaredOpeningCash,
      denominations: req.body?.denominations,
      notes: req.body?.notes,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_OPEN, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: shift.id,
      action: 'OPEN',
      newValues: { openingFloat: shift.openingFloat, tillId: shift.tillId },
      description: `Shift opened by ${req.user.email || req.user.userId} on till ${shift.tillId}`,
    });

    res.status(201).json(shift);
  } catch (error) {
    console.error('Error opening shift for till:', error);
    sendError(res, error, 'Failed to open shift');
  }
});

/**
 * POST /api/shifts/:id/handover — V1 register/till model. The cashier
 * currently on this shift hands it to another cashier without closing it.
 * Requires the caller to be the shift's current cashier (getCurrentShiftCashier)
 * — a shift with no ShiftCashier history (opened through the legacy flow)
 * has nothing to hand over and rejects with NO_ACTIVE_SHIFT_CASHIER.
 */
router.post('/:id/handover', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const result = await handoverShift(req.params.id, {
      fromUserId: req.user.userId,
      toUserId: req.body?.toUserId,
      declaredTotal: req.body?.declaredTotal,
      denominations: req.body?.denominations,
      note: req.body?.note,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_HANDOVER, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: req.params.id,
      action: 'HANDOVER',
      newValues: { toUserId: req.body?.toUserId, declaredTotal: result.declaration.declaredTotal },
      description: `Shift ${req.params.id} handed over by ${req.user.email || req.user.userId}`,
    });

    res.status(201).json({ ...result, declaration: stripHandover(result.declaration, req.user.permissions) });
  } catch (error) {
    console.error('Error handing over shift:', error);
    sendError(res, error, 'Failed to hand over shift');
  }
});

/**
 * GET /api/shifts/:id/current-cashier — who's currently operating this
 * shift (V1 register/till model). Null for a shift opened through the
 * legacy (userId, branchId) flow, which has no ShiftCashier history.
 */
router.get(
  '/:id/current-cashier',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const current = await getCurrentShiftCashier(req.params.id);
      res.json(current);
    } catch (error) {
      console.error('Error fetching current shift cashier:', error);
      res.status(error.status || 500).json({ error: error.message || 'Failed to fetch current cashier' });
    }
  }
);

/**
 * POST /api/shifts/:id/confirm-opening — completes INITIALIZING -> OPEN with
 * the cashier's physically-counted opening cash. Ownership-enforced inside
 * confirmOpeningCash (only the shift's own cashier). Logged as SHIFT_OPEN —
 * this is the moment the shift actually becomes usable, same event the old
 * one-step POST /open flow always logged.
 */
router.post('/:id/confirm-opening', authenticateToken, requirePermission('shifts:operate'), async (req, res) => {
  try {
    const shift = await confirmOpeningCash(req.params.id, {
      userId: req.user.userId,
      openingFloat: req.body.openingFloat,
      notes: req.body.notes,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_OPEN, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: shift.id,
      action: 'OPEN',
      newValues: { openingFloat: shift.openingFloat, branchId: shift.branchId },
      description: `Opening cash confirmed by ${req.user.email || req.user.userId} for shift ${shift.shiftNumber}`,
    });

    res.status(200).json(shift);
  } catch (error) {
    console.error('Error confirming opening cash:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to confirm opening cash' });
  }
});

/**
 * POST /api/shifts/:id/cancel-initialization — the escape hatch for a shift
 * stuck awaiting opening-cash confirmation (crash, abandoned browser,
 * transferred branches). shifts:reopen-gated, same back-office-override tier
 * as reopenShift — a cashier can never cancel their own stuck shift, only
 * request a new opening-cash prompt by returning to the till, which
 * ensureShiftForLogin will correctly resume rather than duplicate.
 */
router.post('/:id/cancel-initialization', authenticateToken, requirePermission('shifts:reopen'), async (req, res) => {
  try {
    const shift = await cancelInitializingShift(req.params.id);

    auditService.safeLog(auditService.eventTypes.SHIFT_INITIALIZATION_CANCELLED, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: shift.id,
      action: 'CANCEL_INITIALIZATION',
      description: `Stuck shift ${shift.shiftNumber} (INITIALIZING) cancelled by ${req.user.email || req.user.userId}`,
    });

    res.status(200).json({ cancelled: true, shiftId: shift.id });
  } catch (error) {
    console.error('Error cancelling initializing shift:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to cancel shift' });
  }
});

/**
 * GET /api/shifts/:id — a single shift with its cash movements.
 */
router.get(
  '/:id',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:recordMovement', 'shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const shift = await prisma.shift.findUnique({ where: { id: req.params.id }, include: shiftInclude });
      if (!shift) {
        return res.status(404).json({ error: 'Shift not found' });
      }
      if (!(await canViewShift(shift, req))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      res.json(stripShiftFigures(shift, req.user.permissions));
    } catch (error) {
      console.error('Error fetching shift:', error);
      res.status(500).json({ error: 'Failed to fetch shift' });
    }
  }
);

/**
 * GET /api/shifts/:id/report — X-report (still OPEN, no ZReport yet) or the
 * frozen Z figures (PENDING_RECONCILIATION/CLOSED — see lib/shift.js's
 * getShiftReport, which prefers the ZReport once one exists). Field-stripped
 * the same as everywhere else in this file.
 */
router.get(
  '/:id/report',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:recordMovement', 'shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const shift = await prisma.shift.findUnique({ where: { id: req.params.id } });
      if (!shift) {
        return res.status(404).json({ error: 'Shift not found' });
      }
      if (!(await canViewShift(shift, req))) {
        return res.status(403).json({ error: 'Access denied' });
      }
      const report = await getShiftReport(req.params.id);
      report.cash = stripCashFigures(report.cash, req.user.permissions);
      report.handovers = report.handovers.map((h) => stripHandover(h, req.user.permissions));
      res.json(report);
    } catch (error) {
      console.error('Error building shift report:', error);
      res.status(error.status || 500).json({ error: error.message || 'Failed to build shift report' });
    }
  }
);

/**
 * GET /api/shifts/:id/z-report — the immutable ZReport row itself, in full
 * (every field the Z froze — safe drops, sales-by-method, etc., not just the
 * summary shape GET /:id/report returns). shifts:viewExpected-gated — the
 * shift's own cashier never sees this, same segregation of duties as
 * everywhere else; they only ever see the operational "Z-000184 generated"
 * confirmation from POST /:id/end's response, never the figures.
 */
router.get('/:id/z-report', authenticateToken, requirePermission('shifts:viewExpected'), async (req, res) => {
  try {
    const shift = await prisma.shift.findUnique({ where: { id: req.params.id } });
    if (!shift) {
      return res.status(404).json({ error: 'Shift not found' });
    }
    if (!(await canViewShift(shift, req))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const zReport = await prisma.zReport.findUnique({
      where: { shiftId: req.params.id },
      include: {
        cashier: { select: { id: true, name: true, email: true } },
        authorizedBy: { select: { id: true, name: true, email: true } },
        endedBy: { select: { id: true, name: true, email: true } },
        declaration: {
          include: {
            declaredBy: { select: { id: true, name: true, email: true } },
            countedFor: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });
    if (!zReport) {
      return res.status(404).json({ error: 'No Z report exists for this shift yet' });
    }
    res.json(req.user.permissions.includes('shifts:viewVariance') ? zReport : { ...zReport, declaration: null });
  } catch (error) {
    console.error('Error fetching Z report:', error);
    res.status(500).json({ error: 'Failed to fetch Z report' });
  }
});

/**
 * GET /api/shifts/:id/transactions — the Shift Transaction Journal: every
 * sale, refund, cancellation and cash movement in the shift, chronologically.
 * No expected/variance figures live here, so no field stripping is needed —
 * only the same view-access rule as the report/detail endpoints.
 */
router.get(
  '/:id/transactions',
  authenticateToken,
  requireAnyPermission('shifts:operate', 'shifts:recordMovement', 'shifts:viewAll', 'shifts:reconcile'),
  async (req, res) => {
    try {
      const shift = await prisma.shift.findUnique({ where: { id: req.params.id } });
      if (!shift) {
        return res.status(404).json({ error: 'Shift not found' });
      }
      if (!(await canViewShift(shift, req))) {
        return res.status(403).json({ error: 'Access denied' });
      }

      const journal = await getShiftTransactions(req.params.id, {
        search: req.query.search,
        type: req.query.type,
        sort: req.query.sort,
        page: req.query.page,
        limit: req.query.limit,
      });
      res.json(journal);
    } catch (error) {
      console.error('Error building shift transaction journal:', error);
      res.status(error.status || 500).json({ error: error.message || 'Failed to build transaction journal' });
    }
  }
);

// A cash movement may be recorded by: the shift's current operator
// (shifts:operate working the till they're actually on — see
// isAuthorizedCashier, which resolves this via ShiftCashier for a
// till-based shift, not Shift.userId, so a handover recipient is
// authorized and the original opener no longer is), a holder of
// shifts:recordMovement acting on the branch's OPEN shift regardless of who
// opened it, or shifts:viewAll as a store-wide override.
async function canRecordMovement(shift, req) {
  if (await isAuthorizedCashier(shift, req.user.userId)) return true;
  if (req.user.permissions.includes('shifts:viewAll')) return true;
  if (req.user.permissions.includes('shifts:recordMovement') && shift.branchId === req.user.branchId) return true;
  return false;
}

function handleCashMovement(type) {
  return async (req, res) => {
    try {
      const shift = await prisma.shift.findUnique({ where: { id: req.params.id } });
      if (!shift) {
        return res.status(404).json({ error: 'Shift not found' });
      }
      if (!(await canRecordMovement(shift, req))) {
        return res.status(403).json({ error: 'Access denied' });
      }

      const updated = await recordCashMovement(req.params.id, {
        type,
        amount: req.body.amount,
        reason: req.body.reason,
        userId: req.user.userId,
        safeId: req.body.safeId,
        witnessUserId: req.body.witnessUserId,
      });

      auditService.safeLog(
        type === 'SAFE_DROP' ? auditService.eventTypes.SAFE_DROP : auditService.eventTypes.CASH_MOVEMENT,
        {
          ...auditService.contextFromReq(req),
          entityType: 'SHIFT',
          entityId: req.params.id,
          action: type,
          newValues: { amount: req.body.amount, reason: req.body.reason || null, safeId: req.body.safeId || null },
          description: `${type} of ${req.body.amount} recorded on shift ${req.params.id}`,
        }
      );

      res.json(stripShiftFigures(updated, req.user.permissions));
    } catch (error) {
      console.error(`Error recording ${type}:`, error);
      res.status(error.status || 500).json({ error: error.message || 'Failed to record cash movement' });
    }
  };
}

const canOperateOrRecordMovement = requireAnyPermission('shifts:operate', 'shifts:recordMovement');
router.post('/:id/cash-in', authenticateToken, canOperateOrRecordMovement, handleCashMovement('CASH_IN'));
router.post('/:id/cash-out', authenticateToken, canOperateOrRecordMovement, handleCashMovement('CASH_OUT'));
router.post('/:id/paid-out', authenticateToken, canOperateOrRecordMovement, handleCashMovement('PAID_OUT'));
// Safe drops are cashier-initiated like any other cash movement — not
// manager-authorized like ending a shift. The optional safeId/witnessUserId
// in the body are just extra recorded detail, not an approval step.
router.post('/:id/safe-drop', authenticateToken, canOperateOrRecordMovement, handleCashMovement('SAFE_DROP'));

/**
 * POST /api/shifts/:id/end — end a shift. The body carries one of:
 *  - `approvalId`: a SHIFT_END ticket another supervisor, manager or admin
 *    signed (POST /api/till/approvals). Never your own; see lib/approval.js.
 *  - `credential`: the caller's own PIN or password, to finish it alone. Only
 *    for a supervisor, manager or admin who never worked the shift (with a
 *    `reason`), or for the owner. See endShift() in lib/shift.js.
 * Atomically generates the immutable ZReport and locks the shift for its cash
 * to be counted — this endpoint's response never includes financial figures
 * beyond what stripShiftFigures already allows the caller to see.
 */
const canEndAShift = requireAnyPermission('shifts:operate', 'shifts:recordMovement', 'shifts:reconcile');
router.post('/:id/end', authenticateToken, canEndAShift, async (req, res) => {
  try {
    const shift = await prisma.shift.findUnique({ where: { id: req.params.id } });
    if (!shift) {
      return res.status(404).json({ error: 'Shift not found' });
    }
    // Whoever is on it (see isAuthorizedCashier — a handover recipient is
    // authorized, the original opener no longer is once they've handed off),
    // or anybody who checks shifts, for one its cashier left behind.
    if (!(await isAuthorizedCashier(shift, req.user.userId)) && !req.user.permissions.includes('shifts:reconcile')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { shift: ended, zReport } = await endShift(req.params.id, {
      approvalId: req.body.approvalId,
      credential: req.body.credential,
      reason: req.body.reason,
      endedByUserId: req.user.userId,
    });

    const alone = zReport.endMode !== 'SECOND_PERSON';
    const who = req.user.email || req.user.userId;
    auditService.safeLog(auditService.eventTypes.SHIFT_END_AUTHORIZED, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: ended.id,
      action: 'END',
      newValues: {
        approvalId: req.body.approvalId,
        zNumber: zReport.zNumber,
        endMode: zReport.endMode,
        endReason: zReport.endReason,
      },
      description: alone
        ? `Shift ${ended.id} ended by ${who} with their own PIN or password (${zReport.endMode})${zReport.endReason ? `: ${zReport.endReason}` : ''} — ${zReport.zNumber} generated`
        : `Shift ${ended.id} ended by ${who}, authorized via approval ${req.body.approvalId} — ${zReport.zNumber} generated`,
      riskLevel: alone ? 'MEDIUM' : 'LOW',
    });
    auditService.safeLog(auditService.eventTypes.Z_REPORT_GENERATED, {
      ...auditService.contextFromReq(req),
      entityType: 'Z_REPORT',
      entityId: zReport.id,
      action: 'GENERATE',
      description: `${zReport.zNumber} generated for shift ${ended.id}`,
    });

    res.json({
      shift: stripShiftFigures(ended, req.user.permissions),
      zNumber: zReport.zNumber,
      endMode: zReport.endMode,
    });
  } catch (error) {
    if (['APPROVAL_REQUIRED', 'SECOND_PERSON_NEEDED', 'WRONG_CREDENTIAL', 'APPROVAL_LOCKED'].includes(error.code)) {
      auditService.safeLog(auditService.eventTypes.PERMISSION_DENIED, {
        ...auditService.contextFromReq(req),
        entityType: 'SHIFT',
        entityId: req.params.id,
        description: `Shift end refused: ${error.code}`,
        success: false,
        riskLevel: error.code === 'APPROVAL_LOCKED' ? 'HIGH' : undefined,
      });
    }
    if (error.code === 'APPROVAL_LOCKED') res.set('Retry-After', String(error.retryAfter));
    console.error('Error ending shift:', error);
    sendError(res, error, 'Failed to end shift');
  }
});

/**
 * POST /api/shifts/:id/declaration — the physical cash count of an ended
 * shift, submitted independently of the till (never at the POS). Whose count
 * it may be is decided inside lib/cashierDeclaration.js: the cashier who was on
 * it last, or, when they are gone, somebody with shifts:countCash who never
 * worked it, or the owner.
 */
const canCount = requireAnyPermission('shifts:operate', 'shifts:recordMovement', 'shifts:countCash');
router.post('/:id/declaration', authenticateToken, canCount, async (req, res) => {
  try {
    const declaration = await submitDeclaration(req.params.id, {
      declaredByUserId: req.user.userId,
      declaredTotal: req.body.declaredTotal,
      denominations: req.body.denominations,
      canCountForOthers: req.user.permissions.includes('shifts:countCash'),
    });

    auditService.safeLog(auditService.eventTypes.CASHIER_DECLARATION_SUBMITTED, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: req.params.id,
      action: 'DECLARE',
      newValues: { declaredTotal: declaration.declaredTotal, countedForUserId: declaration.countedForUserId },
      description: declaration.countedForUserId
        ? `Cash counted for the cashier of shift ${req.params.id} by ${req.user.email || req.user.userId}: ${declaration.declaredTotal}`
        : `Cashier declaration submitted for shift ${req.params.id}: ${declaration.declaredTotal}`,
    });

    res.status(201).json(declaration);
  } catch (error) {
    console.error('Error submitting declaration:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to submit declaration', code: error.code });
  }
});

/**
 * POST /api/shifts/:id/close — reconcile. Compares the frozen
 * ZReport.expectedClosingCash against the cashier's own
 * CashierDeclaration.declaredTotal — neither figure is entered or
 * recomputed here, both already exist (lib/shift.js:closeShift). Nobody who
 * worked or counted the shift may check it (hard-enforced independent of
 * permissions — see SELF_RECONCILE_DENIED), except the business's owner.
 */
router.post('/:id/close', authenticateToken, requirePermission('shifts:reconcile'), async (req, res) => {
  try {
    const closed = await closeShift(req.params.id, {
      reconcilerUserId: req.user.userId,
      notes: req.body.notes,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_RECONCILED, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: closed.id,
      action: 'CLOSE',
      newValues: {
        countedCash: closed.countedCash,
        expectedCash: closed.expectedCash,
        variance: closed.variance,
        checkMode: closed.checkMode,
      },
      description: `Shift ${closed.id} reconciled by ${req.user.email || req.user.userId}${closed.checkMode === 'OWNER_ALONE' ? ' (the owner, alone)' : ''} — variance ${closed.variance}`,
      riskLevel: Math.abs(closed.variance || 0) > 0 || closed.checkMode === 'OWNER_ALONE' ? 'MEDIUM' : 'LOW',
    });
    if (closed.variance) {
      auditService.safeLog(auditService.eventTypes.SHIFT_VARIANCE_FLAGGED, {
        ...auditService.contextFromReq(req),
        entityType: 'SHIFT',
        entityId: closed.id,
        description: `Shift ${closed.id} reconciled with a variance of ${closed.variance}`,
        riskLevel: 'MEDIUM',
      });
    }

    res.json(closed);
  } catch (error) {
    if (error.code === 'SELF_RECONCILE_DENIED') {
      auditService.safeLog(auditService.eventTypes.PERMISSION_DENIED, {
        ...auditService.contextFromReq(req),
        entityType: 'SHIFT',
        entityId: req.params.id,
        description: 'Blocked self-reconciliation attempt',
        success: false,
      });
    }
    console.error('Error closing shift:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to close shift', code: error.code });
  }
});

/**
 * POST /api/shifts/:id/adjustments — the only way a recorded variance's
 * story ever changes. Never touches the original ZReport/CashierDeclaration
 * rows (lib/shiftAdjustment.js) — a separate, additive, audited fact.
 * shifts:adjust is deliberately a step up from shifts:reconcile — not every
 * reconciler should be able to write off a variance.
 */
router.post('/:id/adjustments', authenticateToken, requirePermission('shifts:adjust'), async (req, res) => {
  try {
    const adjustment = await createAdjustment(req.params.id, {
      adjustedByUserId: req.user.userId,
      reason: req.body.reason,
      resolutionNote: req.body.resolutionNote,
    });

    auditService.safeLog(auditService.eventTypes.SHIFT_ADJUSTMENT_CREATED, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: req.params.id,
      action: 'ADJUST',
      newValues: { reason: adjustment.reason, resolutionNote: adjustment.resolutionNote },
      description: `Adjustment recorded for shift ${req.params.id}: ${adjustment.reason}`,
      riskLevel: 'MEDIUM',
    });

    res.status(201).json(adjustment);
  } catch (error) {
    console.error('Error creating adjustment:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to create adjustment' });
  }
});

router.get('/:id/adjustments', authenticateToken, requirePermission('shifts:reconcile'), async (req, res) => {
  try {
    const adjustments = await listAdjustments(req.params.id);
    res.json({ adjustments });
  } catch (error) {
    console.error('Error listing adjustments:', error);
    res.status(500).json({ error: 'Failed to list adjustments' });
  }
});

/**
 * POST /api/shifts/:id/reopen — Manager+ override for a shift closed in
 * error. Not available to Supervisor (shifts:reconcile does not imply
 * shifts:reopen) — reopening is a step up from reconciling, not part of it.
 * The shift's CashierDeclaration stays attached (a fresh declaration is not
 * required) — only the reconciliation decision is redone against it.
 */
router.post('/:id/reopen', authenticateToken, requirePermission('shifts:reopen'), async (req, res) => {
  try {
    const reopened = await reopenShift(req.params.id, { notes: req.body.notes });

    auditService.safeLog(auditService.eventTypes.SHIFT_CLOSE, {
      ...auditService.contextFromReq(req),
      entityType: 'SHIFT',
      entityId: reopened.id,
      action: 'REOPEN',
      description: `Shift ${reopened.id} reopened by ${req.user.email || req.user.userId}`,
      riskLevel: 'MEDIUM',
    });

    res.json(reopened);
  } catch (error) {
    console.error('Error reopening shift:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to reopen shift' });
  }
});

module.exports = router;
