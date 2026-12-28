/**
 * Fiscal sale lifecycle — PENDING → VSDC → COMPLETED + stock deduct.
 * Reference: NUMZPAY GRC FP-001 (fiscal lock).
 */

const prisma = require('./prisma');
const {
  deductStockForSale,
  assertSufficientStock,
  reserveStockForSale,
  releaseStockReservationForSale,
  defaultBranchCode,
} = require('./inventoryStock');
const { assertRegisteredProducts } = require('./productRegistration');
const { consumeApproval } = require('./approval');
const { staffMember } = require('./staff');
const { getDiscountPolicy, canApplyDiscount, canRequestDiscount } = require('./discountPolicy');
const zraInvoiceService = require('../services/zraInvoice');
const vsdcService = require('../services/vsdcService');
const { taxTypeFor, priceLines } = require('./tax');
const zraDevice = require('./zraDevice');
const { zraOff, localResult } = require('./zraMode');
const { currentTenantId } = require('./tenantContext');
const { getCurrentOperatingShiftForUser, holdMyShift, notOnATill } = require('./tillTurn');

const saleInclude = {
  user: { select: { id: true, name: true, email: true } },
  saleItems: { include: { product: true } },
  customer: true,
};

// Applied when a product has no maxDiscount set — a line discount above this
// percentage still requires manager approval rather than being unbounded.
const DEFAULT_DISCOUNT_APPROVAL_THRESHOLD_PERCENT = 10;

/**
 * Resolve a line's requested discount (either a flat amount or a percent of
 * that line's subtotal) to a clamped currency amount, and whether it exceeds
 * the product's approval threshold.
 */
function resolveLineDiscount(item, product, itemTotal) {
  const rawDiscount =
    item.discountAmount != null
      ? Number(item.discountAmount)
      : item.discountPercent != null
        ? (Number(item.discountPercent) / 100) * itemTotal
        : 0;

  const discount = Math.max(0, Math.min(Number.isFinite(rawDiscount) ? rawDiscount : 0, itemTotal));
  const effectivePercent = itemTotal > 0 ? (discount / itemTotal) * 100 : 0;
  const threshold =
    product.maxDiscount > 0 ? product.maxDiscount : DEFAULT_DISCOUNT_APPROVAL_THRESHOLD_PERCENT;

  return { discount, requiresApproval: discount > 0 && effectivePercent > threshold };
}

/**
 * A discount above the per-product (or default) threshold needs a supervisor
 * (or manager/admin) to sign off — via a short-lived, action-bound approval
 * ticket already minted through POST /api/till/approvals (lib/approval.js),
 * not a raw credential carried in the checkout payload itself. Consumed
 * inside the same transaction as the sale it authorizes.
 */
async function verifyDiscountApproval(tx, discountApprovalId, sessionId, discountAmount) {
  return consumeApproval(tx, discountApprovalId, {
    actionType: 'ORDER_DISCOUNT',
    sessionId,
    target: { discountAmount },
  });
}

function parseSalePayload(body) {
  const {
    userId,
    items,
    paymentMethod,
    tax,
    discount,
    branchId = defaultBranchCode(),
    customerInfo,
    customerId,
    paymentDetails,
    tillSessionId,
    discountApprovalId,
  } = body;

  if (!userId || !Array.isArray(items) || items.length === 0) {
    const err = new Error('userId and items array are required');
    err.status = 400;
    throw err;
  }

  for (const item of items) {
    const qty = Number(item.quantity);
    const price = Number(item.price);
    if (!Number.isFinite(qty) || qty <= 0) {
      const err = new Error(`Invalid quantity for product ${item.productId}`);
      err.status = 400;
      throw err;
    }
    if (!Number.isFinite(price) || price < 0) {
      const err = new Error(`Invalid price for product ${item.productId}`);
      err.status = 400;
      throw err;
    }
  }

  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.price, 0);
  const taxAmount = tax || 0;
  const discountAmount = discount || 0;
  const total = subtotal + taxAmount - discountAmount;

  const customerName = customerInfo?.name?.trim() || null;
  const customerTpin = customerInfo?.tpin?.trim() || customerInfo?.taxId?.trim() || null;

  let amountPaid = null;
  let changeAmount = null;
  if (paymentDetails) {
    if (paymentDetails.cashReceived != null) {
      amountPaid = parseFloat(paymentDetails.cashReceived);
    }
    if (paymentDetails.change != null) {
      changeAmount = parseFloat(paymentDetails.change);
    }
  }

  return {
    userId,
    items,
    paymentMethod: paymentMethod || 'CASH',
    branchId,
    subtotal,
    taxAmount,
    discountAmount,
    total,
    customerName,
    customerTpin,
    customerId: customerId || null,
    amountPaid: Number.isFinite(amountPaid) ? amountPaid : null,
    changeAmount: Number.isFinite(changeAmount) ? changeAmount : null,
    tillSessionId: tillSessionId || null,
    discountApprovalId: discountApprovalId || null,
  };
}

/**
 * Row-locks the till session, verifies the requesting user owns it and it's
 * still OPEN, and validates the submitted items exactly match its committed
 * ACTIVE lines (same products, quantities, prices) — the real enforcement
 * behind "the cart can't change after the customer sees a total": even a
 * hand-crafted checkout request can't submit anything the server didn't
 * already record as scanned. Must run inside the same transaction as the
 * Sale it authorizes.
 */
async function validateAndLockTillSession(tx, sessionId, userId, items) {
  const locked = await tx.$queryRaw`SELECT id FROM cashier_cart_sessions WHERE id = ${sessionId} FOR UPDATE`;
  if (!locked.length) {
    const err = new Error('Till session not found');
    err.status = 404;
    throw err;
  }

  const session = await tx.cashierCartSession.findUnique({ where: { id: sessionId } });
  if (session.userId !== userId) {
    const err = new Error('You do not own this till session');
    err.status = 403;
    throw err;
  }
  if (session.status !== 'OPEN') {
    const err = new Error(`Till session is ${session.status.toLowerCase()}, not open`);
    err.status = 409;
    throw err;
  }

  const activeLines = await tx.cashierCartLine.findMany({ where: { sessionId, status: 'ACTIVE' } });

  const submitted = new Map(
    items.map((item) => [item.productId, { quantity: parseInt(item.quantity, 10), price: parseFloat(item.price) }])
  );
  const committed = new Map(activeLines.map((line) => [line.productId, line]));

  const mismatchError = () => {
    const err = new Error(
      'Submitted cart does not match the till session\'s committed items — it may be stale or tampered with'
    );
    err.status = 409;
    return err;
  };

  if (submitted.size !== committed.size) throw mismatchError();
  for (const [productId, sub] of submitted) {
    const line = committed.get(productId);
    if (!line || line.quantity !== sub.quantity || Math.abs(line.unitPrice - sub.price) > 0.01) {
      throw mismatchError();
    }
  }

  return session;
}

/**
 * `requireTill` is what the API asks for: whoever is selling must be on a till,
 * or nothing is saved. Without it (scripts, older callers) a sale by somebody
 * on no till belongs to no shift; it never lands in another person's drawer.
 */
async function createPendingSale(body, { requireTill = false } = {}) {
  const parsed = parseSalePayload(body);
  // A business with no ZRA tax device cannot sell: stop here, before stock is reserved.
  if (!zraOff()) await zraDevice.assertConfigured(currentTenantId());

  return prisma.$transaction(async (tx) => {
    const branchId = parsed.branchId || defaultBranchCode();

    // Till-lock validation — see validateAndLockTillSession's own comment.
    // Optional: bare/admin sale creation that never opened a till session is
    // unaffected, unchanged from before this feature existed.
    if (parsed.tillSessionId) {
      await validateAndLockTillSession(tx, parsed.tillSessionId, parsed.userId, parsed.items);
    }

    // The till this person is on right now, and no other. Held until this
    // sale is saved, so the shift cannot be ended or handed over under it.
    const openShift = await holdMyShift(tx, parsed.userId, branchId);
    if (!openShift && requireTill) throw await notOnATill(parsed.userId, tx);

    // V1 register/till model — only set when the attributed shift was
    // itself opened via openShiftForTill(); a legacy (userId, branchId)
    // shift has no tillId, and this (like shiftId always could) stays null.
    const attributedRegisterId = openShift?.tillId
      ? (await tx.till.findUnique({ where: { id: openShift.tillId } }))?.registerId ?? null
      : null;

    // A registered customer is optional and explicitly selected — walk-in
    // sales (no customerId) are completely unaffected. When present, its
    // name/tpin only fill in what customerInfo didn't already override, and
    // the sale snapshots them at creation time (same "don't live-join"
    // principle as ReceiptSnapshot — a later edit to the Customer record
    // never retroactively changes a past receipt).
    let customer = null;
    if (parsed.customerId) {
      customer = await tx.customer.findUnique({ where: { id: parsed.customerId } });
      if (!customer || !customer.isActive) {
        const err = new Error('Selected customer not found or inactive');
        err.status = 400;
        throw err;
      }
    }
    const resolvedCustomerName = parsed.customerName || customer?.name || null;
    const resolvedCustomerTpin = parsed.customerTpin || customer?.tpin || null;

    // Resolve each line's discount amount (clamped to the line's own
    // subtotal) before creating any rows — an approval failure must not
    // leave a half-written sale. resolveLineDiscount's own requiresApproval
    // output is no longer used to gate anything (see below) — WHO may
    // discount at all is a role/policy question, not a size-of-discount one.
    const lineResolutions = [];
    let totalLineDiscount = 0;

    for (const item of parsed.items) {
      const product = await tx.product.findUnique({ where: { id: item.productId } });
      if (!product) {
        throw new Error(`Product not found: ${item.productId}`);
      }

      const quantity = parseInt(item.quantity, 10);
      // Price is authoritative from the catalog, never trusted from the
      // client payload — item.price/the till-lock line's stored price only
      // ever reflects what a scan happened to be sent with, which a stale
      // local cache (or a tampered client) could have gotten wrong. The
      // only sanctioned way a customer pays less than list price is the
      // discount subtraction below, not a modified unit price.
      const unitPrice = product.price;
      const itemTotal = quantity * unitPrice;
      const { discount: lineDiscount } = resolveLineDiscount(item, product, itemTotal);

      totalLineDiscount += lineDiscount;
      lineResolutions.push({ item, product, quantity, unitPrice, itemTotal, lineDiscount });
    }

    // Authoritative subtotal — the sum of each line's live-catalog-priced
    // itemTotal, never parsed.subtotal (which parseSalePayload computed from
    // the client-submitted price before any Product row was even read).
    const subtotal = lineResolutions.reduce((sum, r) => sum + r.itemTotal, 0);

    const orderLevelDiscount = parseFloat(parsed.discountAmount) || 0;
    const combinedDiscount = totalLineDiscount + orderLevelDiscount;

    // Discount authorization — NUMZ POS policy, not a ZRA rule (ZRA only
    // defines the fiscal representation, dcRt/dcAmt + cashDcRt/cashDcAmt).
    // FIRST determine WHO is authorized to apply a discount at all (by role
    // + the configurable BusinessProfile.discountPolicy); a percentage
    // threshold never grants permission on its own — the old "under 10% is
    // free" model is retired. A role that can apply directly needs no
    // ticket; a role that can only request needs one from an approver who
    // also has apply authority (lib/approval.js's isEligibleApprover); a
    // role with neither is denied outright, before any ticket is even
    // considered.
    let approvalRequired = false;
    if (combinedDiscount > 0) {
      const applicant = await staffMember(tx, parsed.userId);
      const policy = await getDiscountPolicy(tx);

      if (!canApplyDiscount(applicant?.role, policy)) {
        if (!canRequestDiscount(applicant?.role, policy)) {
          const err = new Error('Your role is not authorized to apply a discount');
          err.status = 403;
          err.code = 'DISCOUNT_NOT_AUTHORIZED';
          throw err;
        }
        approvalRequired = true;
      }
    }

    let approvedByUserId = null;
    if (approvalRequired) {
      const approver = await verifyDiscountApproval(tx, parsed.discountApprovalId, parsed.tillSessionId, combinedDiscount);
      approvedByUserId = approver.id;
    }

    // VAT comes from each product's tax type, never from the tax figure the till sent.
    const priced = priceLines(
      lineResolutions.map((r) => ({
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        lineDiscount: r.lineDiscount,
        taxType: taxTypeFor(r.product),
      })),
      orderLevelDiscount
    );
    const changeAmount =
      parsed.amountPaid != null
        ? Math.max(0, Math.round((parsed.amountPaid - priced.total) * 100) / 100)
        : parsed.changeAmount;

    const newSale = await tx.sale.create({
      data: {
        userId: parsed.userId,
        total: priced.total,
        subtotal: priced.subtotal,
        tax: priced.tax,
        discount: priced.discount,
        discountApprovedByUserId: approvedByUserId,
        paymentMethod: parsed.paymentMethod,
        status: 'PENDING',
        shiftId: openShift?.id,
        tillId: openShift?.tillId ?? null,
        registerId: attributedRegisterId,
        branchId,
        customerName: resolvedCustomerName,
        customerTpin: resolvedCustomerTpin,
        customerId: parsed.customerId,
        amountPaid: parsed.amountPaid,
        changeAmount,
      },
    });

    for (const [index, { item, product, quantity, unitPrice, itemTotal }] of lineResolutions.entries()) {
      // discount is the line's own plus its share of any discount on the whole sale.
      const { splyAmt, discount, taxblAmt, taxAmt, totAmt } = priced.lines[index];

      await tx.saleItem.create({
        data: {
          saleId: newSale.id,
          productId: item.productId,
          quantity,
          price: unitPrice,
          total: itemTotal,
          discount,
          pkg: 1,
          qty: quantity,
          prc: unitPrice,
          splyAmt,
          taxblAmt,
          taxAmt,
          totAmt,
          itemClsCd: product.zraItemClassification || product.zraClassificationCode || null,
          taxType: taxTypeFor(product),
        },
      });
    }

    if (parsed.tillSessionId) {
      await tx.cashierCartSession.update({
        where: { id: parsed.tillSessionId },
        data: { status: 'CONSUMED' },
      });
    }

    return tx.sale.findUnique({
      where: { id: newSale.id },
      include: saleInclude,
    });
  });
}

async function reserveStockForSaleRecord(sale, branchId = defaultBranchCode()) {
  await prisma.$transaction(async (tx) => {
    for (const item of sale.saleItems) {
      await reserveStockForSale(tx, {
        productId: item.productId,
        quantity: item.quantity,
        branchId,
      });
    }
  });
}

function extractZraFromVsdcPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  if (!data.rcptNo) return null;
  return {
    rcptNo: data.rcptNo,
    qrCode: data.qrCode,
    // Distinct VSDC fields — a missing one must read as missing, not silently
    // backfilled from the other (that conflation is the bug A2 fixes).
    intrlData: data.intrlData ?? null,
    rcptSign: data.rcptSign ?? null,
    vsdcRcptPbctDate: data.vsdcRcptPbctDate ?? null,
  };
}

function parseVsdcDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Complete sale after confirmed VSDC success (used by checkout and reconciliation).
 *
 * The status flip to COMPLETED (an irreversible, fiscally-signed receipt) and the
 * stock deduction it implies MUST commit or fail together — otherwise a crash
 * between the two leaves a fiscally completed sale with stock never deducted,
 * and no reconciliation path scans COMPLETED sales for that drift. Both writes
 * therefore run against the same `tx`, inside one transaction.
 */
async function completeSaleAfterFiscalSuccess(saleId, zra, fiscalPayload = {}, branchId = defaultBranchCode()) {
  const sale = await prisma.$transaction(async (tx) => {
    const updated = await tx.sale.update({
      where: { id: saleId },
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
      include: saleInclude,
    });

    const existingMovement = await tx.stockMovement.findFirst({
      where: {
        referenceType: 'SALE',
        referenceId: updated.id,
        movementType: 'SALE_OUT',
      },
    });

    if (!existingMovement) {
      for (const item of updated.saleItems) {
        await deductStockForSale(tx, {
          productId: item.productId,
          quantity: item.quantity,
          branchId,
          userId: updated.userId,
          saleId: updated.id,
        });
      }
    }

    return updated;
  });

  const stockSyncService = require('../services/stockSyncService');
  if (!zra.local) stockSyncService.syncAfterSale(sale.id, branchId);

  try {
    const { createSnapshotFromSource } = require('./receipt/snapshot');
    await createSnapshotFromSource('SALE', saleId);
  } catch (snapErr) {
    console.warn('[saleFiscal] receipt snapshot failed:', snapErr.message);
  }

  return sale;
}

/**
 * Submit sale to VSDC and complete or mark fiscal failure.
 * Stock is reserved before VSDC and deducted only after VSDC success.
 */
async function finalizeSaleFiscally(saleId, { branchId = defaultBranchCode() } = {}) {
  const off = zraOff();
  const ready = off || (await vsdcService.isDeviceReady());
  if (!ready) {
    const init = await vsdcService.ensureDeviceInitialized();
    if (!init.success) {
      const err = new Error(init.error || 'VSDC device not initialized');
      err.status = 503;
      throw err;
    }
  }

  let sale = await prisma.sale.findUnique({
    where: { id: saleId },
    include: saleInclude,
  });

  if (!sale) {
    const err = new Error('Sale not found');
    err.status = 404;
    throw err;
  }

  if (sale.status === 'COMPLETED' && sale.rcptNo) {
    return {
      success: true,
      sale,
      fiscal: {
        success: true,
        rcptNo: sale.rcptNo,
        qrCode: sale.qrCode,
      },
    };
  }

  if (!['PENDING', 'FISCAL_FAILED', 'FISCAL_SUBMITTING'].includes(sale.status)) {
    const err = new Error(`Sale cannot be fiscalized in status ${sale.status}`);
    err.status = 400;
    throw err;
  }

  // An invoice number means this sale was on its way to ZRA and may have arrived.
  if (off && sale.fiscalInvcNo) {
    const err = new Error('This sale was already being sent to ZRA, so it cannot be completed while ZRA is switched off.');
    err.status = 409;
    throw err;
  }

  try {
    await assertRegisteredProducts(
      sale.saleItems.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      }))
    );
  } catch (regErr) {
    const failed = await prisma.sale.update({
      where: { id: saleId },
      data: {
        status: 'FISCAL_FAILED',
        fiscalError: regErr.message || 'Product not registered with ZRA',
      },
      include: saleInclude,
    });
    regErr.status = regErr.status || 409;
    return {
      success: false,
      sale: failed,
      fiscal: { success: false, error: failed.fiscalError },
    };
  }

  if (['PENDING', 'FISCAL_FAILED'].includes(sale.status)) {
    try {
      await reserveStockForSaleRecord(sale, branchId);
    } catch (reserveErr) {
      const failed = await prisma.sale.update({
        where: { id: saleId },
        data: {
          status: 'FISCAL_FAILED',
          fiscalError: reserveErr.message || 'Insufficient stock to reserve',
        },
        include: saleInclude,
      });
      reserveErr.status = reserveErr.status || 409;
      return {
        success: false,
        sale: failed,
        fiscal: { success: false, error: failed.fiscalError },
      };
    }
  }

  if (off) {
    try {
      sale = await completeSaleAfterFiscalSuccess(saleId, localResult(saleId), {}, branchId);
    } catch (completeErr) {
      await prisma.$transaction(async (tx) => {
        await releaseStockReservationForSale(tx, sale, branchId);
      });
      await prisma.sale.update({
        where: { id: saleId },
        data: { status: 'FISCAL_FAILED', fiscalError: completeErr.message },
      });
      throw completeErr;
    }
    return {
      success: true,
      sale,
      fiscal: { success: true, sentToZra: false, rcptNo: sale.rcptNo, qrCode: null, receiptNumber: sale.rcptNo },
    };
  }

  await prisma.sale.update({
    where: { id: saleId },
    data: { status: 'FISCAL_SUBMITTING', fiscalError: null },
  });

  const fiscalResult = await zraInvoiceService.submitFiscalForSale(saleId);

  if (!fiscalResult.success) {
    await prisma.$transaction(async (tx) => {
      await releaseStockReservationForSale(tx, sale, branchId);
    });

    const failed = await prisma.sale.update({
      where: { id: saleId },
      data: {
        status: 'FISCAL_FAILED',
        fiscalError: fiscalResult.message || fiscalResult.error || 'ZRA submission failed',
        fiscalErrorCode: fiscalResult.code || null,
        vsdcRequest: fiscalResult.vsdcRequest ?? undefined,
        vsdcResponse: fiscalResult.vsdcResponse ?? undefined,
      },
      include: saleInclude,
    });

    return {
      success: false,
      sale: failed,
      fiscal: {
        success: false,
        error: failed.fiscalError,
        code: failed.fiscalErrorCode,
      },
    };
  }

  const zra = fiscalResult.zraResponse;
  sale = await completeSaleAfterFiscalSuccess(
    saleId,
    zra,
    {
      vsdcRequest: fiscalResult.vsdcRequest,
      vsdcResponse: fiscalResult.vsdcResponse,
    },
    branchId
  );

  return {
    success: true,
    sale,
    fiscal: {
      success: true,
      rcptNo: sale.rcptNo,
      qrCode: sale.qrCode,
      receiptNumber: sale.rcptNo,
    },
  };
}

/**
 * Create a PENDING sale only after stock + registration gates (no VSDC/stock deduct).
 */
async function createGatedPendingSale(body, { requireTill = false } = {}) {
  // First of all: a business with no ZRA tax device is told so, not "item not registered" or "no stock".
  if (!zraOff()) await zraDevice.assertConfigured(currentTenantId());
  const branchId = body.branchId || defaultBranchCode();
  const parsed = parseSalePayload(body);
  // Then the till: somebody on none is told that, not that one item is short.
  if (requireTill && !(await getCurrentOperatingShiftForUser(parsed.userId, branchId))) {
    throw await notOnATill(parsed.userId);
  }
  await assertSufficientStock(parsed.items, branchId);
  await assertRegisteredProducts(parsed.items);
  return createPendingSale(body, { requireTill });
}

async function checkoutSale(body, options) {
  const branchId = body.branchId || defaultBranchCode();
  const pending = await createGatedPendingSale(body, options);
  return finalizeSaleFiscally(pending.id, { branchId });
}

module.exports = {
  parseSalePayload,
  createPendingSale,
  createGatedPendingSale,
  finalizeSaleFiscally,
  completeSaleAfterFiscalSuccess,
  extractZraFromVsdcPayload,
  checkoutSale,
  saleInclude,
  reserveStockForSaleRecord,
  releaseStockReservationForSale,
};
