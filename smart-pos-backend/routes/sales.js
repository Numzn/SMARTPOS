const express = require('express');
const router = express.Router();
const prisma = require('../lib/prisma');
const {
  createGatedPendingSale,
  checkoutSale,
  finalizeSaleFiscally,
  saleInclude,
} = require('../lib/saleFiscal');
const { refundSale, refundInclude } = require('../lib/saleRefund');
const { debitNoteSale, debitNoteInclude } = require('../lib/saleDebitNote');
const { authenticateToken, requirePermission } = require('../middleware/auth');
const auditService = require('../services/auditService');

// Get sales (requires sales:read permission). A Cashier only ever sees their
// own sales here — sales:read is also what lets them view their own till
// receipts, so without this a Cashier's "Sales" tab shows the whole store's
// transactions. Supervisor+ (who already have reconciliation oversight) see
// everything.
router.get('/', authenticateToken, requirePermission('sales:read'), async (req, res) => {
  try {
    const sales = await prisma.sale.findMany({
      where: req.user.role === 'CASHIER' ? { userId: req.user.userId } : undefined,
      include: saleInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(sales);
  } catch (error) {
    console.error('Error fetching sales:', error);
    res.status(500).json({ error: 'Failed to fetch sales' });
  }
});

// Analytics — must be before /:id
router.get('/analytics/summary', authenticateToken, requirePermission('reports:read'), async (req, res) => {
  try {
    const today = new Date();
    const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

    const completedFilter = { status: 'COMPLETED' };

    const [todaySales, totalSales, todayRevenue, totalRevenue] = await Promise.all([
      prisma.sale.count({
        where: {
          ...completedFilter,
          createdAt: { gte: startOfDay, lt: endOfDay },
        },
      }),
      prisma.sale.count({ where: completedFilter }),
      prisma.sale.aggregate({
        where: {
          ...completedFilter,
          createdAt: { gte: startOfDay, lt: endOfDay },
        },
        _sum: { total: true },
      }),
      prisma.sale.aggregate({
        where: completedFilter,
        _sum: { total: true },
      }),
    ]);

    res.json({
      todaySales,
      totalSales,
      todayRevenue: todayRevenue._sum.total || 0,
      totalRevenue: totalRevenue._sum.total || 0,
    });
  } catch (error) {
    console.error('Error fetching sales analytics:', error);
    res.status(500).json({ error: 'Failed to fetch sales analytics' });
  }
});

/**
 * POST /api/sales/checkout — fiscal-lock checkout (create pending + VSDC + stock on success)
 */
router.post('/checkout', authenticateToken, requirePermission('sales:write'), async (req, res) => {
  try {
    const outcome = await checkoutSale({ ...req.body, userId: req.user.userId });

    if (!outcome.success) {
      return res.status(422).json({
        error: outcome.fiscal?.error || 'Fiscal submission failed',
        sale: outcome.sale,
        fiscal: outcome.fiscal,
      });
    }

    auditService.safeLog(auditService.eventTypes.SALE_CREATE, {
      ...auditService.contextFromReq(req),
      entityType: 'SALE',
      entityId: outcome.sale.id,
      action: 'CHECKOUT',
      newValues: {
        total: outcome.sale.total,
        status: outcome.sale.status,
        discount: outcome.sale.discount,
        rcptNo: outcome.fiscal?.rcptNo || null,
      },
      description: `Sale completed: ${outcome.sale.id} (rcptNo ${outcome.fiscal?.rcptNo || 'n/a'})`,
    });

    if (outcome.sale.discountApprovedByUserId) {
      auditService.safeLog(auditService.eventTypes.DISCOUNT_APPROVAL, {
        ...auditService.contextFromReq(req),
        entityType: 'SALE',
        entityId: outcome.sale.id,
        action: 'APPROVE_DISCOUNT',
        newValues: {
          discount: outcome.sale.discount,
          approvedByUserId: outcome.sale.discountApprovedByUserId,
        },
        description: `Discount of ${outcome.sale.discount} on sale ${outcome.sale.id} approved by ${outcome.sale.discountApprovedByUserId}`,
        riskLevel: 'MEDIUM',
      });
    }

    res.status(201).json({
      sale: outcome.sale,
      fiscal: outcome.fiscal,
    });
  } catch (error) {
    console.error('Checkout error:', error);
    res.status(error.status || 500).json({ error: error.message || 'Checkout failed', code: error.code === 'ZRA_NOT_CONFIGURED' ? error.code : undefined });
  }
});

/**
 * POST /api/sales/:id/refund — fiscal credit note + stock restore (VSDC rcptTyCd=R)
 */
router.post('/:id/refund', authenticateToken, requirePermission('sales:refund'), async (req, res) => {
  try {
    const outcome = await refundSale(req.params.id, req.body);

    if (!outcome.success) {
      return res.status(422).json({
        error: outcome.fiscal?.error || 'Credit note submission failed',
        refund: outcome.refund,
        fiscal: outcome.fiscal,
      });
    }

    auditService.safeLog(auditService.eventTypes.REFUND_CREATE, {
      ...auditService.contextFromReq(req),
      entityType: 'REFUND',
      entityId: outcome.refund.id,
      action: 'CREDIT_NOTE',
      newValues: {
        originalSaleId: req.params.id,
        total: outcome.refund.total,
        status: outcome.refund.status,
        rcptNo: outcome.fiscal?.rcptNo || null,
      },
      description: `Credit note issued for sale ${req.params.id}: ${outcome.refund.id}`,
    });

    res.status(201).json({
      refund: outcome.refund,
      fiscal: outcome.fiscal,
    });
  } catch (error) {
    console.error('Refund error:', error);
    res.status(error.status || 500).json({ error: error.message || 'Refund failed', code: error.code === 'ZRA_NOT_CONFIGURED' ? error.code : undefined });
  }
});

/**
 * GET /api/sales/:id/refunds — list credit notes for a sale
 */
router.get('/:id/refunds', authenticateToken, requirePermission('sales:read'), async (req, res) => {
  try {
    const refunds = await prisma.refund.findMany({
      where: { originalSaleId: req.params.id },
      include: refundInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(refunds);
  } catch (error) {
    console.error('Error fetching refunds:', error);
    res.status(500).json({ error: 'Failed to fetch refunds' });
  }
});

/**
 * POST /api/sales/:id/debit-note — fiscal debit note (VSDC rcptTyCd=D), value adjustment only
 */
router.post('/:id/debit-note', authenticateToken, requirePermission('sales:refund'), async (req, res) => {
  try {
    const outcome = await debitNoteSale(req.params.id, { ...req.body, userId: req.user.userId });

    if (!outcome.success) {
      return res.status(422).json({
        error: outcome.fiscal?.error || 'Debit note submission failed',
        debitNote: outcome.debitNote,
        fiscal: outcome.fiscal,
      });
    }

    auditService.safeLog(auditService.eventTypes.DEBIT_NOTE_CREATE, {
      ...auditService.contextFromReq(req),
      entityType: 'DEBIT_NOTE',
      entityId: outcome.debitNote.id,
      action: 'DEBIT_NOTE',
      newValues: {
        originalSaleId: req.params.id,
        total: outcome.debitNote.total,
        status: outcome.debitNote.status,
        rcptNo: outcome.fiscal?.rcptNo || null,
      },
      description: `Debit note issued for sale ${req.params.id}: ${outcome.debitNote.id}`,
    });

    res.status(201).json({
      debitNote: outcome.debitNote,
      fiscal: outcome.fiscal,
    });
  } catch (error) {
    console.error('Debit note error:', error);
    res.status(error.status || 500).json({ error: error.message || 'Debit note failed', code: error.code === 'ZRA_NOT_CONFIGURED' ? error.code : undefined });
  }
});

/**
 * GET /api/sales/:id/debit-notes — list debit notes for a sale
 */
router.get('/:id/debit-notes', authenticateToken, requirePermission('sales:read'), async (req, res) => {
  try {
    const debitNotes = await prisma.debitNote.findMany({
      where: { originalSaleId: req.params.id },
      include: debitNoteInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(debitNotes);
  } catch (error) {
    console.error('Error fetching debit notes:', error);
    res.status(500).json({ error: 'Failed to fetch debit notes' });
  }
});

// Get sale by ID
router.get('/:id', authenticateToken, requirePermission('sales:read'), async (req, res) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: saleInclude,
    });

    if (!sale) {
      return res.status(404).json({ error: 'Sale not found' });
    }

    res.json(sale);
  } catch (error) {
    console.error('Error fetching sale:', error);
    res.status(500).json({ error: 'Failed to fetch sale' });
  }
});

/**
 * POST /api/sales — create PENDING sale after stock + registration gates (no VSDC deduct).
 * Use /checkout for the full fiscal-lock flow.
 */
router.post('/', authenticateToken, requirePermission('sales:write'), async (req, res) => {
  try {
    const sale = await createGatedPendingSale({ ...req.body, userId: req.user.userId });
    res.status(201).json(sale);
  } catch (error) {
    console.error('Error creating sale:', error);
    res.status(error.status || 500).json({ error: error.message || 'Failed to create sale', code: error.code === 'ZRA_NOT_CONFIGURED' ? error.code : undefined });
  }
});

/**
 * POST /api/sales/:id/fiscalize — retry fiscal submission for PENDING/FISCAL_FAILED sales
 */
router.post('/:id/fiscalize', authenticateToken, requirePermission('sales:write'), async (req, res) => {
  try {
    const outcome = await finalizeSaleFiscally(req.params.id, {
      branchId: req.body.branchId,
    });

    if (!outcome.success) {
      return res.status(422).json({
        error: outcome.fiscal?.error || 'Fiscal submission failed',
        sale: outcome.sale,
        fiscal: outcome.fiscal,
      });
    }

    res.json({
      sale: outcome.sale,
      fiscal: outcome.fiscal,
    });
  } catch (error) {
    console.error('Fiscalize error:', error);
    res.status(error.status || 500).json({ error: error.message || 'Fiscalization failed', code: error.code === 'ZRA_NOT_CONFIGURED' ? error.code : undefined });
  }
});

module.exports = router;
