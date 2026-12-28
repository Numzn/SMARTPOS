'use strict';

/**
 * Which till is this person on, right now?
 *
 * There is one answer, and everything that touches drawer money asks for it
 * here: sales, refunds, the till screen, and the lists and reports that name
 * who was on a till. So a sale can only land in the drawer of the person who
 * is standing at it, and somebody on no till has no drawer to put it in.
 *
 * A person is on a till from the moment they open it, or it is handed to them,
 * until they hand it over or the shift ends. That is their open ShiftCashier
 * row, and the database allows one per person (shift_cashiers_one_till_per_person).
 * Shift.userId is NOT the answer: it only says who opened the shift.
 *
 * Shifts made by the older sign-in flow have no till and no ShiftCashier rows.
 * For those, and only those, Shift.userId is also who is on them.
 */
const prisma = require('./prisma');
const { defaultBranchCode } = require('./branchCode');
const { staffMember } = require('./staff');
const { getEffectivePermissions } = require('./permissions');
const { ROLE_RANK } = require('../middleware/auth');

const person = { select: { id: true, name: true, email: true } };

const shiftInclude = {
  user: person,
  cashMovements: { orderBy: { createdAt: 'asc' } },
};

// Every role that could plausibly stand at a till. Whether it may today is the
// business's own choice (the shifts:operate permission).
const TILL_ROLES = ['CASHIER', 'SUPERVISOR', 'MANAGER', 'ADMIN'];

// "Your shift was ended by Mary" is only worth saying while it explains what
// just happened; days later it is noise.
const RECENT_MS = 12 * 60 * 60 * 1000;

function refuse(message, code, details) {
  const err = new Error(message);
  err.status = 409;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/** The shift this person is on right now, or null when they are on no till. */
async function getCurrentOperatingShiftForUser(userId, branchId = defaultBranchCode(), db = prisma) {
  if (!userId) return null;
  const turn = await db.shiftCashier.findFirst({
    where: { userId, endedAt: null, shift: { status: 'OPEN' } },
    include: { shift: { include: shiftInclude } },
  });
  if (turn) return turn.shift;

  return db.shift.findFirst({
    where: { userId, branchId, status: 'OPEN', tillId: null },
    include: shiftInclude,
  });
}

/**
 * Lock the shift's row and read its status. Writers that add money to a shift
 * share the lock; ending it or handing it over takes it alone. So nothing can
 * slip into a shift while its figures are being frozen.
 */
async function lockShift(tx, shiftId, { alone = false } = {}) {
  const rows = alone
    ? await tx.$queryRaw`SELECT "status"::text AS status FROM "shifts" WHERE "id" = ${shiftId} FOR UPDATE`
    : await tx.$queryRaw`SELECT "status"::text AS status FROM "shifts" WHERE "id" = ${shiftId} FOR SHARE`;
  return rows[0]?.status ?? null;
}

/**
 * The shift this person is on, held open until the transaction ends. Null when
 * they are on none, including when it was ended or handed over while we waited.
 */
async function holdMyShift(tx, userId, branchId) {
  const shift = await getCurrentOperatingShiftForUser(userId, branchId, tx);
  if (!shift) return null;
  if ((await lockShift(tx, shift.id)) !== 'OPEN') return null;
  const now = await getCurrentOperatingShiftForUser(userId, branchId, tx);
  return now?.id === shift.id ? now : null;
}

/** A named open shift, held open until the transaction ends, or null. */
async function holdOpenShift(tx, shiftId) {
  const shift = await tx.shift.findFirst({ where: { id: shiftId, status: 'OPEN' }, include: shiftInclude });
  if (!shift) return null;
  return (await lockShift(tx, shift.id)) === 'OPEN' ? shift : null;
}

/** Why this person has no till, in words, for the moment something is refused. */
async function notOnATill(userId, db = prisma) {
  const last = await db.shiftCashier.findFirst({
    where: { userId, endedAt: { gte: new Date(Date.now() - RECENT_MS) } },
    orderBy: { endedAt: 'desc' },
    include: { shift: { include: { till: true, zReport: { include: { endedBy: person } } } } },
  });
  const tillName = last?.shift.till?.name || 'the till';

  if (last) {
    const next = await db.shiftCashier.findFirst({
      where: { shiftId: last.shiftId, id: { not: last.id }, startedAt: { gte: last.endedAt } },
      orderBy: { startedAt: 'asc' },
      include: { user: person },
    });
    if (next) {
      return refuse(`You handed ${tillName} over to ${next.user.name}, so this was not saved. Start a till to carry on.`, 'NOT_ON_A_TILL', {
        reason: 'HANDED_OVER', tillName, at: last.endedAt, by: next.user.name,
      });
    }
    const endedBy = last.shift.zReport?.endedBy;
    if (endedBy && endedBy.id !== userId) {
      return refuse(`${endedBy.name} ended your shift on ${tillName}, so this was not saved. Start a till to carry on.`, 'NOT_ON_A_TILL', {
        reason: 'ENDED_BY_OTHER', tillName, at: last.endedAt, by: endedBy.name,
      });
    }
  }
  return refuse("You're not on a till, so this was not saved. Start a till first.", 'NOT_ON_A_TILL', { reason: 'NONE' });
}

/** The till this person is already on, if any: their open turn, with the till's name. */
async function tillAlreadyHeldBy(userId, db = prisma) {
  return db.shiftCashier.findFirst({
    where: { userId, endedAt: null },
    include: { user: person, shift: { include: { till: true } } },
  });
}

function alreadyOnATill(turn, { self }) {
  const tillName = turn.shift.till?.name || 'another till';
  return refuse(
    self
      ? `You're already on ${tillName}. Hand it over or end that shift first.`
      : `${turn.user.name} is already on ${tillName}, and has to hand it over or end that shift first.`,
    'ALREADY_ON_A_TILL',
    { shiftId: turn.shiftId, tillId: turn.shift.tillId, tillName, since: turn.startedAt }
  );
}

/** The roles this business lets work a till. */
async function rolesThatWorkATill() {
  const allowed = await Promise.all(TILL_ROLES.map((role) => getEffectivePermissions(role)));
  return TILL_ROLES.filter((_, i) => allowed[i].includes('shifts:operate'));
}

/** Somebody who works for this business, in a role that may work a till. Null otherwise. */
async function tillWorker(userId, db = prisma) {
  const member = await staffMember(db, userId);
  if (!member || !member.isActive) return null;
  return (await rolesThatWorkATill()).includes(member.role) ? member : null;
}

/** Who is on this shift right now. Null once it has ended, and for the older kind of shift. */
async function getCurrentShiftCashier(shiftId, db = prisma) {
  return db.shiftCashier.findFirst({
    where: { shiftId, endedAt: null },
    include: { user: person },
  });
}

/**
 * Who is on this shift, or who was on it last. While the shift is open this is
 * the same turn as getCurrentShiftCashier; ending a shift closes every turn, so
 * afterwards it still names the person whose cash count it is. Null for the
 * older kind of shift, which has no turns.
 */
async function getOperatingCashier(shiftId, db = prisma) {
  return db.shiftCashier.findFirst({
    where: { shiftId },
    orderBy: { startedAt: 'desc' },
    include: { user: person },
  });
}

/**
 * May this person act as the shift's cashier (cash in and out, ending it,
 * counting it)? Only whoever is on it, or was on it last: after a handover the
 * person who opened it no longer may.
 */
async function isAuthorizedCashier(shift, userId) {
  if (!userId) return false;
  const operating = await getOperatingCashier(shift.id);
  if (operating) return operating.userId === userId;
  return shift.userId === userId;
}

/**
 * Did this person work any part of this shift? Somebody who did cannot be the
 * second person who checks it, however long ago their turn was.
 */
async function isShiftParticipant(shiftId, userId, db = prisma) {
  if (!userId) return false;
  const turn = await db.shiftCashier.findFirst({ where: { shiftId, userId }, select: { id: true } });
  return Boolean(turn);
}

/**
 * How this person may end a shift with nobody else there, or null when they
 * need a second person.
 *  - LEFT_SHIFT: a supervisor, manager or admin who never worked it. They are
 *    the second person already.
 *  - OWNER_ALONE: the owner, even of a shift they worked themselves. Somebody
 *    has to be able to finish when nobody else is there; the report says so.
 */
function aloneMode({ role, isOwner, worked }) {
  if (worked) return isOwner ? 'OWNER_ALONE' : null;
  return (ROLE_RANK[role] ?? -1) >= ROLE_RANK.SUPERVISOR ? 'LEFT_SHIFT' : null;
}

/**
 * Who may enter the cash count of an ended shift: whoever was on it last, or,
 * when they are gone, somebody allowed to count who never worked it. The owner
 * always may.
 */
const mayCount = ({ last, worked, isOwner, canCountForOthers }) => last || isOwner || (canCountForOthers && !worked);

/** Who may check that count: somebody who neither worked the shift nor counted it. The owner always may. */
const mayCheck = ({ worked, counted, isOwner }) => isOwner || !(worked || counted);

/** What a check by them is recorded as (Shift.checkMode). */
const checkMode = ({ worked, counted }) => (worked || counted ? 'OWNER_ALONE' : 'SECOND_PERSON');

/**
 * What this person may do about a shift, so that a screen only offers what will
 * work. The rules are the ones above, which the routes enforce again. `viewer`
 * is { userId, role, isOwner, permissions }, `shift` comes from withPeople(),
 * and `countedById` is whoever counted it, if anybody has.
 *  - mine:  they are on it now
 *  - end:   how they may end it: alone (see aloneMode) or 'SECOND_PERSON'
 *  - count: they may enter the count it is waiting for
 *  - check: they may check that count and close it: 'SECOND_PERSON', or
 *           'OWNER_ALONE' when they are checking a shift they worked or counted
 */
function allowedOn(shift, viewer, countedById = null) {
  const can = (permission) => viewer.permissions.includes(permission);
  const { isOwner } = viewer;
  const last = shift.cashier?.id === viewer.userId;
  const worked = last || shift.openedBy?.id === viewer.userId || shift.turns.some((t) => t.user.id === viewer.userId);
  const counted = Boolean(countedById) && countedById === viewer.userId;
  const open = shift.status === 'OPEN';
  const waiting = shift.status === 'PENDING_RECONCILIATION';
  return {
    mine: open && last,
    end:
      open && (last || can('shifts:reconcile'))
        ? aloneMode({ role: viewer.role, isOwner, worked }) || 'SECOND_PERSON'
        : null,
    count: waiting && !countedById && mayCount({ last, worked, isOwner, canCountForOthers: can('shifts:countCash') }),
    check:
      waiting && countedById && can('shifts:reconcile') && mayCheck({ worked, counted, isOwner })
        ? checkMode({ worked, counted })
        : null,
  };
}

/** Did this person work any part of it? Covers the older kind of shift, which has no turns. */
async function workedShift(shift, userId, db = prisma) {
  return shift.userId === userId || isShiftParticipant(shift.id, userId, db);
}

/**
 * Adds to each shift who is on it now (or was last), since when, who opened it,
 * its till, and everybody who had a turn. `shifts` need `user` loaded.
 */
async function withPeople(shifts, db = prisma) {
  if (!shifts.length) return [];
  const tillIds = [...new Set(shifts.map((s) => s.tillId).filter(Boolean))];
  const [turns, tills] = await Promise.all([
    db.shiftCashier.findMany({
      where: { shiftId: { in: shifts.map((s) => s.id) } },
      include: { user: person },
      orderBy: { startedAt: 'asc' },
    }),
    tillIds.length ? db.till.findMany({ where: { id: { in: tillIds } }, include: { register: true } }) : [],
  ]);
  const tillById = new Map(tills.map((t) => [t.id, { id: t.id, code: t.code, name: t.name, registerName: t.register.name }]));
  return shifts.map((shift) => {
    const own = turns.filter((t) => t.shiftId === shift.id);
    const last = own[own.length - 1];
    return {
      ...shift,
      cashier: last?.user ?? shift.user,
      cashierSince: last?.startedAt ?? shift.openedAt,
      openedBy: shift.user,
      till: tillById.get(shift.tillId) ?? null,
      turns: own.map(({ user, startedAt, endedAt, note }) => ({ user, startedAt, endedAt, note })),
    };
  });
}

/** Ended shifts whose cash this person still has to count: they were on the till last. */
async function countsOwedBy(userId, db = prisma) {
  const shifts = await db.shift.findMany({
    where: {
      status: 'PENDING_RECONCILIATION',
      declarations: { none: { type: 'CLOSING' } },
      OR: [{ userId }, { shiftCashiers: { some: { userId } } }],
    },
    include: { user: person, zReport: { include: { endedBy: person } } },
    orderBy: { endedAt: 'desc' },
  });
  return (await withPeople(shifts, db))
    .filter((s) => s.cashier.id === userId)
    .map((s) => ({
      shiftId: s.id,
      shiftNumber: s.shiftNumber,
      tillName: s.till?.name ?? null,
      endedAt: s.endedAt,
      endedBy: s.zReport?.endedBy && s.zReport.endedBy.id !== userId ? s.zReport.endedBy.name : null,
    }));
}

/**
 * What a person's till screen needs to know: the shift they are on, the counts
 * they still owe, and, when they are on none, how their last turn finished.
 */
async function tillStateFor(viewer, branchId = defaultBranchCode()) {
  const { userId } = viewer;
  const [shift, toCount] = await Promise.all([getCurrentOperatingShiftForUser(userId, branchId), countsOwedBy(userId)]);
  const why = shift ? null : (await notOnATill(userId)).details;
  const [current] = shift ? await withPeople([shift]) : [null];
  return {
    current: current && { ...current, you: allowedOn(current, viewer) },
    toCount,
    lastTurn: why && why.reason !== 'NONE' ? why : null,
  };
}

/**
 * Every till of the branch and who is on it, for somebody deciding which one to
 * start on. Looking takes nothing. A till that was switched off is left out,
 * unless a shift is still running on it.
 */
async function tillBoard(viewer, branchId = defaultBranchCode()) {
  const tills = await prisma.till.findMany({
    where: {
      register: { branchId },
      OR: [{ isActive: true, register: { isActive: true } }, { shifts: { some: { status: 'OPEN' } } }],
    },
    include: { register: { select: { name: true, code: true } } },
    orderBy: [{ register: { code: 'asc' } }, { code: 'asc' }],
  });
  const running = await prisma.shift.findMany({
    where: { tillId: { in: tills.map((t) => t.id) }, status: 'OPEN' },
    include: { user: person },
  });
  const onTill = new Map((await withPeople(running)).map((s) => [s.tillId, s]));
  return tills.map((t) => {
    const s = onTill.get(t.id);
    return {
      id: t.id,
      code: t.code,
      name: t.name,
      registerName: t.register.name,
      registerCode: t.register.code,
      shift: s
        ? {
            id: s.id,
            shiftNumber: s.shiftNumber,
            openedAt: s.openedAt,
            cashier: s.cashier,
            cashierSince: s.cashierSince,
            openedBy: s.openedBy,
            till: s.till,
            you: allowedOn(s, viewer),
          }
        : null,
    };
  });
}

/** Of these people, who is on a till now: Map of person id to the till's name. */
async function tillsHeldBy(userIds, db = prisma) {
  const turns = await db.shiftCashier.findMany({
    where: { userId: { in: userIds }, endedAt: null },
    include: { shift: { include: { till: true } } },
  });
  return new Map(turns.map((t) => [t.userId, t.shift.till?.name || 'another till']));
}

/** The tills with a shift running on them, for "which till is the money coming from?" */
async function openTillChoices(db = prisma) {
  const shifts = await db.shift.findMany({ where: { status: 'OPEN' }, include: { user: person }, orderBy: { openedAt: 'asc' } });
  return (await withPeople(shifts, db)).map((s) => ({
    shiftId: s.id,
    tillName: s.till?.name ?? s.shiftNumber,
    cashier: s.cashier?.name ?? null,
    since: s.cashierSince,
  }));
}

module.exports = {
  shiftInclude,
  getCurrentOperatingShiftForUser,
  lockShift,
  holdMyShift,
  holdOpenShift,
  notOnATill,
  tillAlreadyHeldBy,
  alreadyOnATill,
  rolesThatWorkATill,
  tillWorker,
  getCurrentShiftCashier,
  getOperatingCashier,
  isAuthorizedCashier,
  isShiftParticipant,
  workedShift,
  aloneMode,
  mayCount,
  mayCheck,
  checkMode,
  allowedOn,
  withPeople,
  countsOwedBy,
  tillStateFor,
  tillBoard,
  tillsHeldBy,
  openTillChoices,
};
