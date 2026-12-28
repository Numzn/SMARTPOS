/**
 * The physical cash count at the end of a shift, by the cashier, or by somebody
 * counting for them. Submitted independently of the till/POS session, against
 * a shift that has already been through endShift() (so a ZReport already exists
 * and its expectedClosingCash is already frozen). Deliberately immutable once created: a wrong declaration
 * is corrected via a ShiftAdjustment (lib/shiftAdjustment.js) after
 * reconciliation, never by re-submitting this.
 */

const prisma = require('./prisma');
const { backfillZReport } = require('./shift');
const { getOperatingCashier, isShiftParticipant } = require('./tillTurn');
const { staffMember } = require('./staff');

/**
 * Whose count is this? The cashier who was on the till last counts their own.
 * When they are gone, somebody with `shifts:countCash` who never worked the
 * shift counts for them, or the owner does. Returns the cashier it was counted
 * for, or null when they did it themselves.
 */
async function countingFor(shift, userId, canCountForOthers) {
  const last = await getOperatingCashier(shift.id);
  const cashierId = last?.userId ?? shift.userId;
  if (userId === cashierId) return null;
  if ((await staffMember(prisma, userId))?.isOwner) return cashierId;
  if (canCountForOthers && !(await isShiftParticipant(shift.id, userId)) && shift.userId !== userId) return cashierId;

  const err = new Error(
    canCountForOthers
      ? 'You worked on this shift, so somebody else has to count it.'
      : 'Only the cashier who worked this shift can submit its declaration'
  );
  err.status = 403;
  err.code = 'COUNT_NOT_YOURS';
  throw err;
}

async function submitDeclaration(shiftId, { declaredByUserId, declaredTotal, denominations, canCountForOthers = false }) {
  if (!declaredByUserId) {
    const err = new Error('declaredByUserId is required');
    err.status = 400;
    throw err;
  }

  const total = Number(declaredTotal);
  if (!Number.isFinite(total) || total < 0) {
    const err = new Error('declaredTotal must be a non-negative number');
    err.status = 400;
    throw err;
  }

  if (denominations != null) {
    if (!Array.isArray(denominations)) {
      const err = new Error('denominations must be an array of {value, count}');
      err.status = 400;
      throw err;
    }
    for (const d of denominations) {
      if (!Number.isFinite(Number(d?.value)) || !Number.isFinite(Number(d?.count)) || Number(d.count) < 0) {
        const err = new Error('Each denomination entry needs a numeric value and a non-negative count');
        err.status = 400;
        throw err;
      }
    }
  }

  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift) {
    const err = new Error('Shift not found');
    err.status = 404;
    throw err;
  }
  if (shift.status !== 'PENDING_RECONCILIATION') {
    const err = new Error('A declaration can only be submitted for a shift awaiting reconciliation');
    err.status = 409;
    throw err;
  }
  const countedForUserId = await countingFor(shift, declaredByUserId, canCountForOthers);

  // Normally a ZReport already exists by the time a declaration is
  // submitted (endShift() freezes it). The one exception is a shift that
  // reached PENDING_RECONCILIATION before this feature shipped — for that
  // legacy case, backfill here rather than blocking the cashier.
  // authorizedByUserId is a required field (schema), so it's attributed to
  // the cashier submitting the declaration for now; closeShift() reassigns
  // it to the reconciler when the shift is actually closed out, since a
  // cashier authorizing their own Z is only ever a placeholder, not real
  // segregation of duties.
  let zReport = await prisma.zReport.findUnique({ where: { shiftId } });
  if (!zReport) {
    zReport = await prisma.$transaction((tx) => backfillZReport(tx, shiftId, { triggeredByUserId: declaredByUserId }));
  }

  // shiftId is no longer a unique column on its own (a shift can also carry
  // OPENING/HANDOVER declarations) — this function is specifically "submit
  // the CLOSING count," so it only ever checks/creates that type. See the
  // partial unique index cashier_declarations_one_closing_per_shift, which
  // enforces the same "only ever one" invariant at the DB level.
  const alreadyCounted = () => {
    const err = new Error('A declaration has already been submitted for this shift');
    err.status = 409;
    err.code = 'DECLARATION_ALREADY_SUBMITTED';
    return err;
  };
  const existing = await prisma.cashierDeclaration.findFirst({ where: { shiftId, type: 'CLOSING' } });
  if (existing) throw alreadyCounted();

  try {
    return await prisma.cashierDeclaration.create({
      data: {
        shiftId,
        type: 'CLOSING',
        zReportId: zReport.id,
        declaredByUserId,
        countedForUserId,
        declaredTotal: total,
        denominations: denominations ?? null,
      },
    });
  } catch (error) {
    // The cashier and a manager sent theirs at the same moment: the first one stands.
    if (error.code === 'P2002') throw alreadyCounted();
    throw error;
  }
}

async function getDeclaration(shiftId) {
  return prisma.cashierDeclaration.findFirst({ where: { shiftId, type: 'CLOSING' } });
}

module.exports = { submitDeclaration, getDeclaration };
