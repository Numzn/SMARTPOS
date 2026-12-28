/**
 * Fiscal refund / credit note lifecycle (VSDC Section 5.1).
 * PENDING → VSDC credit note (rcptTyCd=R) → COMPLETED + stock restore.
 */

const prisma = require('./prisma');
const { round4, taxTypeFor, taxRateFor } = require('./tax');
const { restoreStockForRefund, defaultBranchCode } = require('./inventoryStock');
const zraInvoiceService = require('../services/zraInvoice');
const vsdcService = require('../services/vsdcService');
const { zraOff, isLocalReceiptNo, localResult } = require('./zraMode');
const { holdMyShift, holdOpenShift, openTillChoices } = require('./tillTurn');

const refundInclude = {
  user: { select: { id: true, name: true, email: true } },
  refundItems: { include: { product: true } },
  originalSale: {
    include: {
      saleItems: { include: { product: true } },
      customer: true,
    },
  },
};

function getOriginalInvcNo(sale) {
  const resp = sale?.vsdcResponse;
  if (resp && typeof resp === 'object') {
    return resp.invcNo || resp.data?.invcNo || 0;
  }
  return 0;
}

function parseVsdcDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function getRefundedQtyBySaleItem(originalSaleId) {
  const prior = await prisma.refundItem.findMany({
    where: {
      refund: { originalSaleId, status: 'COMPLETED' },
    },
    select: { saleItemId: true, quantity: true },
  });

  const map = new Map();
  for (const row of prior) {
    if (!row.saleItemId) continue;
    map.set(row.saleItemId, (map.get(row.saleItemId) || 0) + row.quantity);
  }
  return map;
}

function resolveRefundLines(originalSale, bodyItems, refundedQtyMap) {
  const lines = [];

  if (Array.isArray(bodyItems) && bodyItems.length > 0) {
    for (const req of bodyItems) {
      const saleItem = originalSale.saleItems.find((s) => s.id === req.saleItemId);
      if (!saleItem) {
        const err = new Error(`Sale line not found: ${req.saleItemId}`);
        err.status = 400;
        throw err;
      }
      const qty = parseInt(req.quantity, 10);
      if (!qty || qty < 1) {
        const err = new Error(`Invalid refund quantity for line ${req.saleItemId}`);
        err.status = 400;
        throw err;
      }
      const already = refundedQtyMap.get(saleItem.id) || 0;
      const remaining = saleItem.quantity - already;
      if (qty > remaining) {
        const err = new Error(
          `Cannot refund ${qty} of ${saleItem.product?.sku || saleItem.productId}: only ${remaining} remaining`
        );
        err.status = 409;
        throw err;
      }
      lines.push({ saleItem, quantity: qty });
    }
    return lines;
  }

  for (const saleItem of originalSale.saleItems) {
    const already = refundedQtyMap.get(saleItem.id) || 0;
    const remaining = saleItem.quantity - already;
    if (remaining > 0) {
      lines.push({ saleItem, quantity: remaining });
    }
  }

  if (lines.length === 0) {
    const err = new Error('Nothing left to refund on this sale');
    err.status = 409;
    throw err;
  }

  return lines;
}

/**
 * Prorate sale-level discount for partial refunds (not full original discount).
 */
function prorateSaleDiscount(originalSale, refundSubtotal) {
  const lineDiscounts = originalSale.saleItems.reduce((sum, line) => sum + (Number(line.discount) || 0), 0);
  const saleDiscount = (Number(originalSale.discount) || 0) - lineDiscounts;
  if (saleDiscount <= 0.005) return 0;

  const originalSubtotal =
    Number(originalSale.subtotal) ||
    originalSale.saleItems.reduce((sum, line) => sum + line.quantity * line.price, 0);

  if (originalSubtotal <= 0) return 0;

  const ratio = Math.min(1, refundSubtotal / originalSubtotal);
  return parseFloat((saleDiscount * ratio).toFixed(2));
}

/**
 * Which drawer the money comes out of: the till this person is on, or, when
 * they are on none, an open till they named (`shiftId`). Cash has to come from
 * somewhere, so with neither, the API (`requireTill`) refuses and offers the
 * open tills. Card and mobile money touch no drawer and may go without.
 */
async function drawerForRefund(tx, { userId, branchId, shiftId, isCash, requireTill }) {
  const shift = (await holdMyShift(tx, userId, branchId)) || (shiftId ? await holdOpenShift(tx, shiftId) : null);
  if (shift || !isCash || !requireTill) return shift;

  const tills = await openTillChoices(tx);
  const err = new Error(
    !tills.length
      ? 'No till is open, so there is no drawer to take this cash from. Open a till first, then refund.'
      : shiftId
        ? 'That till has just been closed. Choose another till for this cash.'
        : "You're not on a till. Choose which till this cash is coming from."
  );
  err.status = 409;
  err.code = 'REFUND_NEEDS_A_TILL';
  err.details = { tills };
  throw err;
}

async function createPendingRefund(originalSaleId, body, { requireTill = false } = {}) {
  if (!zraOff()) await require('./zraDevice').assertConfigured(require('./tenantContext').currentTenantId());
  const { userId, reasonCode = '01', reason, items: bodyItems, branchId = defaultBranchCode() } = body;

  if (!userId) {
    const err = new Error('userId is required');
    err.status = 400;
    throw err;
  }

  const originalSale = await prisma.sale.findUnique({
    where: { id: originalSaleId },
    include: { saleItems: { include: { product: true } } },
  });

  if (!originalSale) {
    const err = new Error('Original sale not found');
    err.status = 404;
    throw err;
  }

  if (originalSale.status !== 'COMPLETED' || !originalSale.rcptNo) {
    const err = new Error('Only completed fiscal sales can be refunded');
    err.status = 400;
    throw err;
  }

  if (originalSale.status === 'REFUNDED') {
    const err = new Error('Sale is already fully refunded');
    err.status = 409;
    throw err;
  }

  const refundedQtyMap = await getRefundedQtyBySaleItem(originalSaleId);
  const lines = resolveRefundLines(originalSale, bodyItems, refundedQtyMap);

  let subtotal = 0;
  let taxTotal = 0;
  let lineDiscountTotal = 0;

  const refundItemRows = lines.map(({ saleItem, quantity }) => {
    const unitPrice = saleItem.price;
    const itemTotal = quantity * unitPrice;
    // Give back the same share of what the customer actually paid for the line, discount included.
    const soldQty = saleItem.quantity || quantity;
    const ratio = quantity / soldQty;
    const taxType = saleItem.taxType || taxTypeFor(saleItem.product);
    const lineDiscount = round4((saleItem.discount || 0) * ratio);
    const taxblAmt = saleItem.taxblAmt != null ? round4(saleItem.taxblAmt * ratio) : round4(itemTotal - lineDiscount);
    const taxAmt = saleItem.taxAmt != null ? round4(saleItem.taxAmt * ratio) : round4((taxblAmt * taxRateFor(taxType)) / 100);
    const splyAmt = itemTotal;
    const totAmt = round4(taxblAmt + taxAmt);

    subtotal += itemTotal;
    taxTotal += taxAmt;
    lineDiscountTotal += lineDiscount;

    return {
      saleItemId: saleItem.id,
      productId: saleItem.productId,
      quantity,
      price: unitPrice,
      total: itemTotal,
      pkg: saleItem.pkg ?? 1,
      qty: quantity,
      prc: unitPrice,
      splyAmt,
      taxblAmt,
      taxAmt,
      totAmt,
      // Carry forward the sale line's classification snapshot rather than
      // re-reading the current Product — a refund must match what was
      // actually sold, not what the product looks like today.
      itemClsCd: saleItem.itemClsCd ?? null,
      taxType,
    };
  });

  // Sales recorded before discounts were shared across lines still carry one on the sale itself.
  const unshared = prorateSaleDiscount(originalSale, subtotal);
  const proratedDiscount = round4(lineDiscountTotal + unshared);
  const total = round4(subtotal + taxTotal - proratedDiscount);

  return prisma.$transaction(async (tx) => {
    const shift = await drawerForRefund(tx, {
      userId,
      branchId,
      shiftId: body.shiftId,
      isCash: originalSale.paymentMethod === 'CASH',
      requireTill,
    });
    return tx.refund.create({
      data: {
        originalSaleId,
        userId,
        status: 'PENDING',
        reasonCode,
        reason: reason || null,
        subtotal,
        tax: taxTotal,
        discount: proratedDiscount,
        total,
        paymentMethod: originalSale.paymentMethod,
        shiftId: shift?.id,
        refundItems: { create: refundItemRows },
      },
      include: refundInclude,
    });
  });
}

/**
 * Complete a refund after confirmed VSDC credit-note success (used by checkout-time
 * finalization and reconciliation). The status flip to COMPLETED (an irreversible,
 * fiscally-signed credit note) and the stock restore it implies run in one
 * transaction — see the equivalent note on saleFiscal.completeSaleAfterFiscalSuccess.
 */
async function completeRefundAfterFiscalSuccess(refundId, zra, fiscalPayload = {}, branchId = defaultBranchCode()) {
  const refund = await prisma.$transaction(async (tx) => {
    const updated = await tx.refund.update({
      where: { id: refundId },
      data: {
        status: 'COMPLETED',
        rcptNo: zra.rcptNo,
        rcptSign: zra.rcptSign ?? null,
        intrlData: zra.intrlData ?? null,
        qrCode: zra.qrCode,
        vsdcTimestamp: zra.local ? null : new Date(),
        vsdcRcptPbctDate: parseVsdcDate(zra.vsdcRcptPbctDate),
        vsdcRequest: fiscalPayload.vsdcRequest ?? undefined,
        vsdcResponse: fiscalPayload.vsdcResponse ?? undefined,
        fiscalError: null,
        fiscalErrorCode: null,
      },
      include: refundInclude,
    });

    const existingMovement = await tx.stockMovement.findFirst({
      where: {
        referenceType: 'REFUND',
        referenceId: updated.id,
        movementType: 'RETURN_IN',
      },
    });

    if (!existingMovement) {
      for (const item of updated.refundItems) {
        await restoreStockForRefund(tx, {
          productId: item.productId,
          quantity: item.quantity,
          branchId,
          userId: updated.userId,
          refundId: updated.id,
        });
      }
    }

    return updated;
  });

  if (!zra.local) {
    const stockSyncService = require('../services/stockSyncService');
    stockSyncService.syncRecentMovements({ referenceId: refund.id, branchId }).catch((err) => {
      console.warn('[saleRefund] post-refund stock sync failed:', err.message);
    });
  }

  await markSaleRefundedIfFully(refund.originalSaleId);

  try {
    const { createSnapshotFromSource } = require('./receipt/snapshot');
    await createSnapshotFromSource('CREDIT_NOTE', refundId);
  } catch (snapErr) {
    console.warn('[saleRefund] receipt snapshot failed:', snapErr.message);
  }

  return refund;
}

async function markSaleRefundedIfFully(originalSaleId) {
  const sale = await prisma.sale.findUnique({
    where: { id: originalSaleId },
    include: { saleItems: true },
  });
  if (!sale) return;

  const refundedQtyMap = await getRefundedQtyBySaleItem(originalSaleId);
  const fullyRefunded = sale.saleItems.every((line) => {
    const refunded = refundedQtyMap.get(line.id) || 0;
    return refunded >= line.quantity;
  });

  if (fullyRefunded) {
    await prisma.sale.update({
      where: { id: originalSaleId },
      data: { status: 'REFUNDED' },
    });
  }
}

async function finalizeRefundFiscally(refundId, { branchId = defaultBranchCode() } = {}) {
  let refund = await prisma.refund.findUnique({
    where: { id: refundId },
    include: refundInclude,
  });

  if (!refund) {
    const err = new Error('Refund not found');
    err.status = 404;
    throw err;
  }

  if (refund.status === 'COMPLETED' && refund.rcptNo) {
    return {
      success: true,
      refund,
      fiscal: { success: true, rcptNo: refund.rcptNo, qrCode: refund.qrCode },
    };
  }

  if (!['PENDING', 'FISCAL_FAILED', 'FISCAL_SUBMITTING'].includes(refund.status)) {
    const err = new Error(`Refund cannot be fiscalized in status ${refund.status}`);
    err.status = 400;
    throw err;
  }

  // It follows the sale it adjusts: one that never went to ZRA has nothing to tell ZRA about.
  if (isLocalReceiptNo(refund.originalSale?.rcptNo)) {
    refund = await completeRefundAfterFiscalSuccess(refundId, localResult(refundId), {}, branchId);
    return {
      success: true,
      refund,
      fiscal: { success: true, sentToZra: false, rcptNo: refund.rcptNo, qrCode: null, receiptNumber: refund.rcptNo },
    };
  }

  if (zraOff()) {
    const err = new Error('The original sale was sent to ZRA, so this refund must be too. Switch ZRA back on first.');
    err.status = 409;
    throw err;
  }

  if (!(await vsdcService.isDeviceReady())) {
    const init = await vsdcService.ensureDeviceInitialized();
    if (!init.success) {
      const err = new Error(init.error || 'VSDC device not initialized');
      err.status = 503;
      throw err;
    }
  }

  await prisma.refund.update({
    where: { id: refundId },
    data: { status: 'FISCAL_SUBMITTING', fiscalError: null },
  });

  const fiscalResult = await zraInvoiceService.submitFiscalForRefund(refundId);

  if (!fiscalResult.success) {
    const failed = await prisma.refund.update({
      where: { id: refundId },
      data: {
        status: 'FISCAL_FAILED',
        fiscalError: fiscalResult.message || fiscalResult.error || 'ZRA credit note failed',
        fiscalErrorCode: fiscalResult.code || null,
        vsdcRequest: fiscalResult.vsdcRequest ?? undefined,
        vsdcResponse: fiscalResult.vsdcResponse ?? undefined,
      },
      include: refundInclude,
    });

    return {
      success: false,
      refund: failed,
      fiscal: { success: false, error: failed.fiscalError, code: failed.fiscalErrorCode },
    };
  }

  const zra = fiscalResult.zraResponse;
  refund = await completeRefundAfterFiscalSuccess(
    refundId,
    zra,
    { vsdcRequest: fiscalResult.vsdcRequest, vsdcResponse: fiscalResult.vsdcResponse },
    branchId
  );

  return {
    success: true,
    refund,
    fiscal: {
      success: true,
      rcptNo: refund.rcptNo,
      qrCode: refund.qrCode,
      receiptNumber: refund.rcptNo,
      originalInvcNo: getOriginalInvcNo(refund.originalSale),
    },
  };
}

async function refundSale(originalSaleId, body, options) {
  const branchId = body.branchId || defaultBranchCode();
  const pending = await createPendingRefund(originalSaleId, body, options);
  return finalizeRefundFiscally(pending.id, { branchId });
}

module.exports = {
  refundInclude,
  getOriginalInvcNo,
  prorateSaleDiscount,
  createPendingRefund,
  finalizeRefundFiscally,
  refundSale,
  completeRefundAfterFiscalSuccess,
};
