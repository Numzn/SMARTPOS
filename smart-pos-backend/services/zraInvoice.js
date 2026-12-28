const vsdcService = require('./vsdcService')
const auditService = require('./auditService')
const prisma = require('../lib/prisma')
const vsdcGateway = require('../lib/vsdc-gateway')
const { getProductClassification } = require('../lib/productRegistration')
const { taxTypeFor } = require('../lib/tax')
const { zraDate, zraDateTime } = require('../lib/zraTime')
const { allocateFiscalInvcNo, resolveOriginalInvcNo } = require('../lib/fiscalInvoiceNumber')
const { zraOff, isLocalReceiptNo, OFF_MESSAGE } = require('../lib/zraMode');

/**
 * ZRA Invoice Service - VSDC PDF Compliant Implementation
 * Reference: VSDC API Specification v1.0.8, Section 5.1 (Smart Invoice)
 * 
 * Handles invoice submission to ZRA for tax compliance
 */

class ZRAInvoiceService {
  constructor() {
    this.prisma = prisma
    
    // Sales Types as per VSDC specification
    this.salesTypes = {
      NORMAL: 'N',              // Normal sale
      CREDIT: 'C',              // Credit sale
      CASH: 'S'                 // Cash sale
    }

    // Receipt Types as per VSDC specification
    this.receiptTypes = {
      SALE: 'S',                // Sale receipt
      REFUND: 'R',              // Refund receipt
      DEBIT_NOTE: 'D',          // Debit note (adjustment)
      TRAINING: 'T'             // Training receipt
    }

    // Payment Types as per VSDC specification
    this.paymentTypes = {
      CASH: '01',               // Cash
      CREDIT: '02',             // Credit
      CARD: '05',               // Debit & credit card
      MOBILE_MONEY: '06',       // Mobile money
      BANK_TRANSFER: '08'       // Bank transfer
    }

    // Sales Status as per VSDC specification
    this.salesStatus = {
      WAIT_APPROVAL: '01',      // Waiting for approval
      APPROVED: '02',           // Approved
      CANCELLED: '03'           // Cancelled
    }
  }

  /**
   * Submit invoice to ZRA VSDC
   * Reference: Section 5.1.1
   */
  async submitInvoice(invoiceData) {
    try {
      console.log(`📄 Submitting invoice to ZRA: ${invoiceData.invoiceNumber}`)
      
      // Validate invoice data
      const validation = this.validateInvoiceData(invoiceData)
      if (!validation.isValid) {
        throw new Error(`Invalid invoice data: ${validation.errors.join(', ')}`)
      }

      const invcNo = Number(invoiceData.invoiceNumber)
      if (!Number.isFinite(invcNo) || invcNo < 1) {
        throw new Error('Invalid invoice data: Fiscal invoice number must be a positive integer')
      }

      const gatewayResult = await vsdcGateway.submitInvoiceData({
        ...invoiceData,
        cisInvcNo: invoiceData.cisInvcNo || String(invoiceData.invoiceNumber),
      })

      if (!gatewayResult.success) {
        const err = new Error(gatewayResult.error || 'ZRA submission failed')
        err.code = gatewayResult.code
        throw err
      }

      const invoiceResponse = gatewayResult.zraResponse
      const vsdcInvoiceData = gatewayResult.payload

      await this.updateLocalInvoice(invoiceData, invoiceResponse)

      // Stock sync for this sale happens separately, after the sale is
      // marked COMPLETED — see services/stockSyncService.js and
      // lib/saleFiscal.js's completeSaleAfterFiscalSuccess(). It used to
      // also be attempted here (gatewayResult.stockSyncErrors, removed
      // 2026-08-12), duplicating and contradicting that path — see
      // lib/vsdc-gateway/index.js's submitInvoiceData for the full story.

      await auditService.logEvent(auditService.eventTypes.INVOICE_SUBMIT, {
        entityType: 'INVOICE',
        entityId: invoiceData.invoiceNumber,
        action: 'ZRA_SUBMIT',
        newValues: vsdcInvoiceData,
        description: `Invoice submitted to ZRA: ${invoiceData.invoiceNumber}`,
        metadata: {
          invcSdcId: invoiceResponse.invcSdcId,
          rcptNo: invoiceResponse.rcptNo,
          qrCode: invoiceResponse.qrCode,
          vsdcMode: vsdcGateway.mode(),
        },
      })

      return {
        success: true,
        invoiceNumber: invoiceData.invoiceNumber,
        zraResponse: invoiceResponse,
        message: gatewayResult.message || 'Invoice successfully submitted to ZRA',
        vsdcRequest: vsdcInvoiceData,
        vsdcResponse: gatewayResult.raw,
      }
    } catch (error) {
      console.error('❌ ZRA invoice submission failed:', error.message)

      await auditService.logEvent(auditService.eventTypes.INVOICE_SUBMIT, {
        entityType: 'INVOICE',
        entityId: invoiceData.invoiceNumber,
        action: 'ZRA_SUBMIT',
        success: false,
        errorMessage: error.message,
        description: `Failed to submit invoice to ZRA: ${invoiceData.invoiceNumber}`,
      }).catch(() => null)

      return {
        success: false,
        error: error.message,
        code: error.code || 'ZRA_INVOICE_SUBMIT_FAILED',
      }
    }
  }

  /**
   * Submit invoice with retry mechanism - 100% compliance enhancement
   */
  async submitInvoiceWithRetry(invoiceData, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`📄 Invoice submission attempt ${attempt}/${maxRetries}: ${invoiceData.invoiceNumber}`)
        
        const result = await this.submitInvoice(invoiceData)
        
        if (result.success) {
          console.log(`✅ Invoice submitted successfully on attempt ${attempt}`)
          return result
        }
        
        // If this was the last attempt, return the error
        if (attempt === maxRetries) {
          return result
        }
        
        // Check if error is retryable
        if (!this.isRetryableError(result.error)) {
          console.log(`❌ Non-retryable error, stopping attempts: ${result.error}`)
          return result
        }
        
        // Exponential backoff
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000)
        console.log(`⏳ Retrying in ${delay}ms...`)
        await new Promise(resolve => setTimeout(resolve, delay))
        
      } catch (error) {
        console.error(`❌ Attempt ${attempt} failed:`, error.message)
        
        if (attempt === maxRetries) {
          return {
            success: false,
            error: error.message,
            code: 'INVOICE_SUBMIT_FAILED_ALL_RETRIES'
          }
        }
        
        // Wait before retry
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000)
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  /**
   * Check if error is retryable
   */
  isRetryableError(error) {
    const retryableErrors = [
      'NETWORK_ERROR',
      'TIMEOUT',
      'CONNECTION_REFUSED',
      'SERVICE_UNAVAILABLE',
      'ZRA_TIMEOUT',
      'SESSION_EXPIRED'
    ]
    
    return retryableErrors.some(retryableError => 
      error.includes(retryableError) || error.includes(retryableError.toLowerCase())
    )
  }

  /**
   * Bulk invoice processing for multiple invoices
   */
  async submitMultipleInvoices(invoicesData, concurrency = 3) {
    try {
      console.log(`📦 Processing ${invoicesData.length} invoices with concurrency ${concurrency}`)
      
      const results = []
      const chunks = this.chunkArray(invoicesData, concurrency)
      
      for (const chunk of chunks) {
        const chunkPromises = chunk.map(invoiceData => 
          this.submitInvoiceWithRetry(invoiceData)
        )
        
        const chunkResults = await Promise.all(chunkPromises)
        results.push(...chunkResults)
        
        // Small delay between chunks to avoid overwhelming ZRA
        if (chunks.indexOf(chunk) < chunks.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
      }
      
      const successful = results.filter(r => r.success).length
      const failed = results.filter(r => !r.success).length
      
      console.log(`📊 Bulk processing complete: ${successful} successful, ${failed} failed`)
      
      return {
        success: failed === 0,
        total: invoicesData.length,
        successful,
        failed,
        results
      }
    } catch (error) {
      console.error('❌ Bulk invoice processing failed:', error.message)
      return {
        success: false,
        error: error.message,
        results: []
      }
    }
  }

  /**
   * Helper method to chunk array
   */
  chunkArray(array, chunkSize) {
    const chunks = []
    for (let i = 0; i < array.length; i += chunkSize) {
      chunks.push(array.slice(i, i + chunkSize))
    }
    return chunks
  }

  /**
   * Build VSDC invoice payload from a loaded Sale (with saleItems + product).
   */
  buildInvoiceDataFromSale(sale, options = {}) {
    const customerName = sale.customerName || options.customerName || 'Walk-in Customer';
    const customerTpin = sale.customerTpin || options.customerTpin || null;

    const items = sale.saleItems.map((line) => {
      const product = line.product;
      // Prefer the classification/tax type snapshotted on the line at sale
      // time — falls back to a live Product read only for rows created
      // before that snapshot existed, so a later edit to the product can't
      // change what an already-fiscalized (but retried) sale submits.
      const itemClassification = line.itemClsCd || getProductClassification(product);
      if (!itemClassification) {
        throw new Error(
          `Product ${product.sku || product.name} is missing ZRA classification code`
        );
      }
      // ZRA item-level discount (dcRt/dcAmt) — line.discount is the actual
      // per-line discount amount already persisted on SaleItem
      // (lib/saleFiscal.js); this was previously hardcoded to 0 regardless
      // of that stored value. Zero in the common case (order-level-only
      // discounts, or no discount), so no behavior change for those.
      const discountAmount = Number(line.discount || 0);
      const discountRate = line.splyAmt > 0 ? (discountAmount / line.splyAmt) * 100 : 0;

      return {
        itemCode: product.sku || product.id,
        itemClassification,
        itemName: product.name,
        barcode: product.barcode,
        packageUnit: product.zraPackageUnit || product.unit || 'EA',
        packageQuantity: line.pkg ?? 1,
        quantityUnit: product.zraQuantityUnit || product.unit || 'EA',
        quantity: line.qty,
        unitPrice: line.prc,
        supplyAmount: line.splyAmt,
        discountRate,
        discountAmount,
        taxType: line.taxType || taxTypeFor(product),
        taxableAmount: line.taxblAmt,
        taxAmount: line.taxAmt,
        totalAmount: line.totAmt,
      };
    });

    // ZRA order-level discount (cashDcRt/cashDcAmt) — a separate header field
    // from item-level dcRt/dcAmt, never distributed across items (per the
    // spec's own worked example: header totAmt = sum(item.totAmt) - cashDcAmt).
    // Derived as the residual between the item-total sum and the already-
    // correct Sale.total, rather than recomputed independently — Sale.total's
    // own VAT-on-discounted-base math is the existing, proven, unchanged
    // convention (cartTotals.js/saleFiscal.js), so this guarantees
    // sum(item.totAmt) - cashDcAmt reconciles to Sale.total exactly, without
    // touching that convention or requiring a specific tax rate to gross up
    // by (which would be ambiguous for a mixed-tax-rate cart). Zero for any
    // sale with no order-level discount, by construction.
    const itemTotalSum = items.reduce((sum, i) => sum + i.totalAmount, 0);
    const cashDcAmt = Math.max(0, Math.round((itemTotalSum - sale.total) * 10000) / 10000);
    const cashDcRt = itemTotalSum > 0 ? (cashDcAmt / itemTotalSum) * 100 : 0;

    const invcNo = options.invcNo ?? sale.fiscalInvcNo;
    if (!invcNo) {
      throw new Error('Fiscal invoice number not allocated');
    }

    return {
      invoiceNumber: invcNo,
      customerTpin,
      customerName,
      customerBranchId: '00',
      salesType: this.salesTypes.NORMAL,
      receiptType: this.receiptTypes.SALE,
      paymentMethod: sale.paymentMethod,
      salesStatus: this.salesStatus.APPROVED,
      confirmationDate: sale.createdAt,
      salesDate: sale.createdAt,
      items,
      totalTaxableAmount: items.reduce((s, i) => s + i.taxableAmount, 0),
      totalTaxAmount: items.reduce((s, i) => s + i.taxAmount, 0),
      totalAmount: sale.total,
      cashDiscountRate: cashDcRt,
      cashDiscountAmount: cashDcAmt,
      registeredBy: sale.userId,
      registeredByName: sale.user?.name || sale.user?.email || 'SYSTEM',
    };
  }

  /**
   * Build VSDC credit note payload from a Refund (rcptTyCd=R, orgInvcNo set).
   */
  buildCreditNoteFromRefund(refund, originalSale, options = {}) {
    const customerName = originalSale?.customerName || 'Walk-in Customer';

    const items = refund.refundItems.map((line) => {
      const product = line.product;
      const itemClassification = line.itemClsCd || getProductClassification(product);
      if (!itemClassification) {
        throw new Error(
          `Product ${product.sku || product.name} is missing ZRA classification code`
        );
      }
      return {
        itemCode: product.sku || product.id,
        itemClassification,
        itemName: product.name,
        barcode: product.barcode,
        packageUnit: product.zraPackageUnit || product.unit || 'EA',
        packageQuantity: line.pkg ?? 1,
        quantityUnit: product.zraQuantityUnit || product.unit || 'EA',
        quantity: line.qty,
        unitPrice: line.prc,
        supplyAmount: line.splyAmt,
        discountRate: 0,
        // What the sale took off this line comes off the credit note too, at the original unit price.
        discountAmount: Math.max(0, Number(((line.splyAmt || 0) - (line.taxblAmt || 0)).toFixed(4))),
        taxType: line.taxType || taxTypeFor(product),
        taxableAmount: line.taxblAmt,
        taxAmount: line.taxAmt,
        totalAmount: line.totAmt,
      };
    });

    const orgInvcNo = resolveOriginalInvcNo(originalSale);
    const invcNo = options.invcNo ?? refund.fiscalInvcNo;
    if (!invcNo) {
      throw new Error('Fiscal invoice number not allocated');
    }

    return {
      invoiceNumber: invcNo,
      originalInvoiceNumber: orgInvcNo,
      customerTpin: originalSale?.customerTpin || null,
      customerName,
      customerBranchId: '00',
      salesType: this.salesTypes.NORMAL,
      receiptType: this.receiptTypes.REFUND,
      paymentMethod: refund.paymentMethod,
      salesStatus: this.salesStatus.APPROVED,
      confirmationDate: refund.createdAt,
      salesDate: refund.createdAt,
      refundDate: new Date(),
      refundReasonCode: refund.reasonCode,
      remark: refund.reason || 'Credit note / refund',
      items,
      totalTaxableAmount: items.reduce((s, i) => s + i.taxableAmount, 0),
      totalTaxAmount: items.reduce((s, i) => s + i.taxAmount, 0),
      totalAmount: refund.total,
      registeredBy: refund.userId,
      registeredByName: refund.user?.name || refund.user?.email || 'SYSTEM',
    };
  }

  /**
   * Load sale and build invoice data for VSDC submission.
   */
  async generateInvoiceDataFromSale(saleId, options = {}) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        saleItems: { include: { product: true } },
        user: { select: { id: true, name: true, email: true } },
      },
    });

    if (!sale) {
      throw new Error(`Sale not found: ${saleId}`);
    }

    if (!sale.saleItems.length) {
      throw new Error('Sale has no line items');
    }

    return this.buildInvoiceDataFromSale(sale, options);
  }

  /**
   * Submit sale to VSDC only — does not update sale status or stock (owned by saleFiscal).
   */
  async submitFiscalForSale(saleId, options = {}) {
    if (zraOff()) return { success: false, message: OFF_MESSAGE, code: 'ZRA_OFF' };
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        saleItems: { include: { product: true } },
        user: { select: { id: true, name: true, email: true } },
      },
    });

    if (!sale) {
      return { success: false, message: 'Sale not found', data: null };
    }

    if (sale.rcptNo) {
      return {
        success: true,
        message: 'Sale already submitted to ZRA',
        zraResponse: {
          rcptNo: sale.rcptNo,
          qrCode: sale.qrCode,
          rcptSign: sale.rcptSign,
          intrlData: sale.intrlData,
        },
        vsdcRequest: sale.vsdcRequest,
        vsdcResponse: sale.vsdcResponse,
      };
    }

    const ready = await vsdcService.isDeviceReady();
    if (!ready) {
      const init = await vsdcService.ensureDeviceInitialized();
      if (!init.success) {
        return {
          success: false,
          message: init.error || 'VSDC device not initialized',
          code: 'VSDC_NOT_INITIALIZED',
        };
      }
    }

    const fiscalInvcNo = sale.fiscalInvcNo || (await allocateFiscalInvcNo());
    if (!sale.fiscalInvcNo) {
      await this.prisma.sale.update({
        where: { id: saleId },
        data: { fiscalInvcNo },
      });
      sale.fiscalInvcNo = fiscalInvcNo;
    }

    const invoiceData = this.buildInvoiceDataFromSale(sale, { ...options, invcNo: fiscalInvcNo });
    const vsdcRequest = invoiceData;

    await this.prisma.sale.update({
      where: { id: saleId },
      data: { vsdcRequest },
    });

    const result = await this.submitInvoiceWithRetry(invoiceData);

    if (!result.success && result.code === '007') {
      const recovered = await this.recoverDuplicateInvoice(fiscalInvcNo);
      if (recovered) {
        return {
          success: true,
          message: 'Sale already recorded at ZRA (duplicate submission recovered)',
          zraResponse: recovered.zraResponse,
          vsdcRequest,
          vsdcResponse: recovered.raw,
        };
      }
    }

    const vsdcResponse = result.success
      ? result.zraResponse
      : { error: result.error, code: result.code, resultMsg: result.error };

    if (!result.success) {
      return {
        success: false,
        message: result.error || 'ZRA submission failed',
        code: result.code,
        vsdcRequest,
        vsdcResponse,
        zraResponse: result,
      };
    }

    return {
      success: true,
      message: result.message || 'Smart Invoice generated successfully',
      zraResponse: result.zraResponse,
      vsdcRequest,
      vsdcResponse,
    };
  }

  /**
   * ZRA resultCd "007" means this invcNo was already accepted — a retry
   * against an invcNo that only actually failed on our side of the wire
   * (e.g. request timeout after ZRA recorded it). Recover the receipt that
   * already exists at ZRA rather than mark a real fiscal success as failed.
   */
  async recoverDuplicateInvoice(invcNo) {
    try {
      const lookup = await vsdcGateway.lookupInvoice(invcNo);
      if (!lookup.success || lookup.data?.resultCd !== '000') return null;
      const { extractZraFromVsdcPayload } = require('../lib/saleFiscal');
      const zra = extractZraFromVsdcPayload(lookup.data);
      if (!zra) return null;
      return { zraResponse: zra, raw: lookup.data };
    } catch (e) {
      console.warn('[zraInvoice] duplicate-invoice recovery lookup failed:', e.message);
      return null;
    }
  }

  /**
   * Submit refund credit note to VSDC — does not update refund status or stock (owned by saleRefund).
   */
  async submitFiscalForRefund(refundId) {
    if (zraOff()) return { success: false, message: OFF_MESSAGE, code: 'ZRA_OFF' };
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: {
        refundItems: { include: { product: true } },
        user: { select: { id: true, name: true, email: true } },
        originalSale: true,
      },
    });

    if (!refund) {
      return { success: false, message: 'Refund not found', data: null };
    }

    if (refund.rcptNo) {
      return {
        success: true,
        message: 'Refund already submitted to ZRA',
        zraResponse: {
          rcptNo: refund.rcptNo,
          qrCode: refund.qrCode,
          rcptSign: refund.rcptSign,
          intrlData: refund.intrlData,
        },
        vsdcRequest: refund.vsdcRequest,
        vsdcResponse: refund.vsdcResponse,
      };
    }

    if (!refund.originalSale?.rcptNo) {
      return {
        success: false,
        message: 'Original sale has no fiscal receipt',
        code: 'ORIGINAL_SALE_NOT_FISCAL',
      };
    }

    const ready = await vsdcService.isDeviceReady();
    if (!ready) {
      const init = await vsdcService.ensureDeviceInitialized();
      if (!init.success) {
        return {
          success: false,
          message: init.error || 'VSDC device not initialized',
          code: 'VSDC_NOT_INITIALIZED',
        };
      }
    }

    const fiscalInvcNo = refund.fiscalInvcNo || (await allocateFiscalInvcNo());
    if (!refund.fiscalInvcNo) {
      await this.prisma.refund.update({
        where: { id: refundId },
        data: { fiscalInvcNo },
      });
      refund.fiscalInvcNo = fiscalInvcNo;
    }

    const invoiceData = this.buildCreditNoteFromRefund(
      refund,
      refund.originalSale,
      { invcNo: fiscalInvcNo }
    );
    const vsdcRequest = invoiceData;

    await this.prisma.refund.update({
      where: { id: refundId },
      data: { vsdcRequest },
    });

    const result = await this.submitInvoiceWithRetry(invoiceData);

    if (!result.success && result.code === '007') {
      const recovered = await this.recoverDuplicateInvoice(fiscalInvcNo);
      if (recovered) {
        return {
          success: true,
          message: 'Credit note already recorded at ZRA (duplicate submission recovered)',
          zraResponse: recovered.zraResponse,
          vsdcRequest,
          vsdcResponse: recovered.raw,
        };
      }
    }

    const vsdcResponse = result.success
      ? result.zraResponse
      : { error: result.error, code: result.code, resultMsg: result.error };

    if (!result.success) {
      return {
        success: false,
        message: result.error || 'ZRA credit note submission failed',
        code: result.code,
        vsdcRequest,
        vsdcResponse,
        zraResponse: result,
      };
    }

    return {
      success: true,
      message: result.message || 'Credit note submitted successfully',
      zraResponse: result.zraResponse,
      vsdcRequest,
      vsdcResponse,
    };
  }

  /**
   * Submit a completed sale to ZRA VSDC and persist receipt fields on Sale.
   * @deprecated Prefer saleFiscal.finalizeSaleFiscally for fiscal-lock flow.
   */
  async sendToVSDC(saleId, options = {}) {
    const saleFiscal = require('../lib/saleFiscal');
    const outcome = await saleFiscal.finalizeSaleFiscally(saleId, options);
    if (!outcome.success) {
      return {
        success: false,
        message: outcome.fiscal?.error || 'ZRA submission failed',
        data: outcome.sale,
      };
    }
    return {
      success: true,
      message: 'Smart Invoice generated successfully',
      data: outcome.sale,
      zraResponse: outcome.fiscal,
    };
  }

  /**
   * ZRA receipt status for a sale.
   */
  async getReceiptStatus(saleId) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        rcptNo: true,
        rcptSign: true,
        qrCode: true,
        vsdcTimestamp: true,
        status: true,
        total: true,
        createdAt: true,
      },
    });

    if (!sale) {
      throw new Error(`Sale not found: ${saleId}`);
    }

    return {
      saleId: sale.id,
      submitted: Boolean(sale.rcptNo) && !isLocalReceiptNo(sale.rcptNo),
      status: isLocalReceiptNo(sale.rcptNo) ? 'NOT_SENT' : sale.rcptNo ? 'SUBMITTED' : 'PENDING',
      rcptNo: sale.rcptNo,
      rcptSign: sale.rcptSign,
      qrCode: sale.qrCode,
      vsdcTimestamp: sale.vsdcTimestamp,
      saleStatus: sale.status,
      total: sale.total,
      createdAt: sale.createdAt,
    };
  }

  /**
   * Completed sales not yet sent to ZRA.
   */
  async getPendingZRASales() {
    return this.prisma.sale.findMany({
      where: {
        rcptNo: null,
        status: { in: ['PENDING', 'FISCAL_FAILED', 'FISCAL_SUBMITTING'] },
      },
      include: {
        saleItems: {
          include: {
            product: { select: { id: true, name: true, sku: true } },
          },
        },
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Submit sale as invoice (enhanced with validation and error handling)
   */
  async submitSaleAsInvoice(saleId) {
    try {
      // Generate invoice data from sale
      const invoiceData = await this.generateInvoiceDataFromSale(saleId)
      
      // Submit invoice with retry mechanism
      const result = await this.submitInvoiceWithRetry(invoiceData)
      
      return result
    } catch (error) {
      console.error('❌ Failed to submit sale as invoice:', error.message)
      return {
        success: false,
        error: error.message,
        code: 'SALE_SUBMIT_AS_INVOICE_FAILED'
      }
    }
  }

  /**
   * Validate invoice data against VSDC requirements
   */
  validateInvoiceData(invoiceData) {
    const errors = []
    const warnings = []

    // Required fields validation
    if (!invoiceData.invoiceNumber) errors.push('Invoice number is required')
    else if (!Number.isFinite(Number(invoiceData.invoiceNumber)) || Number(invoiceData.invoiceNumber) < 1) {
      errors.push('Invoice number must be a positive integer fiscal sequence')
    }
    if (!invoiceData.customerName) errors.push('Customer name is required')
    if (!invoiceData.items || invoiceData.items.length === 0) {
      errors.push('Invoice must have at least one item')
    }
    if (!invoiceData.totalAmount || invoiceData.totalAmount <= 0) {
      errors.push('Valid total amount is required')
    }

    // Item validation
    if (invoiceData.items) {
      invoiceData.items.forEach((item, index) => {
        if (!item.itemCode) errors.push(`Item ${index + 1}: Item code is required`)
        if (!item.itemName) errors.push(`Item ${index + 1}: Item name is required`)
        if (!item.quantity || item.quantity <= 0) {
          errors.push(`Item ${index + 1}: Valid quantity is required`)
        }
        if (!item.unitPrice || item.unitPrice <= 0) {
          errors.push(`Item ${index + 1}: Valid unit price is required`)
        }
        if (!item.taxType) warnings.push(`Item ${index + 1}: Tax type recommended`)
      })
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings
    }
  }

  /**
   * Get payment type code
   */
  getPaymentType(paymentMethod) {
    const mapping = {
      'CASH': this.paymentTypes.CASH,
      'CARD': this.paymentTypes.CARD,
      'CREDIT_CARD': this.paymentTypes.CARD,
      'DEBIT_CARD': this.paymentTypes.CARD,
      'BANK_TRANSFER': this.paymentTypes.BANK_TRANSFER,
      'MOBILE_MONEY': this.paymentTypes.MOBILE_MONEY,
      'DIGITAL_WALLET': this.paymentTypes.MOBILE_MONEY,
      'CREDIT': this.paymentTypes.CREDIT
    }

    return mapping[paymentMethod?.toUpperCase()] || this.paymentTypes.CASH
  }

  /**
   * Format date for VSDC (YYYYMMDD)
   */
  formatDate(date) {
    return zraDate(date)
  }

  /**
   * Format datetime for VSDC (YYYYMMDDHHMISS)
   */
  formatDateTime(date) {
    return zraDateTime(date)
  }

  /**
   * Update local invoice with ZRA response
   */
  async updateLocalInvoice(invoiceData, zraResponse) {
    try {
      // Update or create invoice record
      await this.prisma.invoice.upsert({
        where: { invoiceNumber: invoiceData.invoiceNumber.toString() },
        update: {
          zraInvcSdcId: zraResponse.invcSdcId,
          zraRcptNo: zraResponse.rcptNo,
          zraQrCode: zraResponse.qrCode,
          zraSdcId: zraResponse.sdcId,
          zraMrcNo: zraResponse.mrcNo,
          zraSubmittedAt: new Date(),
          updatedAt: new Date()
        },
        create: {
          invoiceNumber: invoiceData.invoiceNumber.toString(),
          customerName: invoiceData.customerName,
          customerTpin: invoiceData.customerTpin,
          totalAmount: parseFloat(invoiceData.totalAmount),
          totalTaxAmount: parseFloat(invoiceData.totalTaxAmount),
          salesDate: new Date(invoiceData.salesDate),
          zraInvcSdcId: zraResponse.invcSdcId,
          zraRcptNo: zraResponse.rcptNo,
          zraQrCode: zraResponse.qrCode,
          zraSdcId: zraResponse.sdcId,
          zraMrcNo: zraResponse.mrcNo,
          zraSubmittedAt: new Date()
        }
      })

      console.log(`💾 Updated local invoice record: ${invoiceData.invoiceNumber}`)
    } catch (error) {
      console.error('❌ Failed to update local invoice:', error.message)
      // Don't throw error here as ZRA submission was successful
    }
  }

  /**
   * Build the intermediate invoiceData shape (same contract as
   * buildCreditNoteFromRefund) for a debit note — an invoice-value increase
   * adjustment, VSDC rcptTyCd='D'. Mirrors the credit-note builder except for
   * the debit-specific dbtRsnCd/invcAdjustReason fields (payloadBuilders/saveSales.js).
   */
  buildDebitNoteFromDebitNote(debitNote, originalSale, options = {}) {
    const customerName = originalSale?.customerName || 'Walk-in Customer';

    const items = debitNote.items.map((line) => {
      const product = line.product;
      const itemClassification = line.itemClsCd || getProductClassification(product);
      if (!itemClassification) {
        throw new Error(
          `Product ${product.sku || product.name} is missing ZRA classification code`
        );
      }
      return {
        itemCode: product.sku || product.id,
        itemClassification,
        itemName: product.name,
        barcode: product.barcode,
        packageUnit: product.zraPackageUnit || product.unit || 'EA',
        packageQuantity: line.pkg ?? 1,
        quantityUnit: product.zraQuantityUnit || product.unit || 'EA',
        quantity: line.qty,
        unitPrice: line.prc,
        supplyAmount: line.splyAmt,
        discountRate: 0,
        discountAmount: 0,
        taxType: line.taxType || taxTypeFor(product),
        taxableAmount: line.taxblAmt,
        taxAmount: line.taxAmt,
        totalAmount: line.totAmt,
      };
    });

    const orgInvcNo = resolveOriginalInvcNo(originalSale);
    const invcNo = options.invcNo ?? debitNote.fiscalInvcNo;
    if (!invcNo) {
      throw new Error('Fiscal invoice number not allocated');
    }

    return {
      invoiceNumber: invcNo,
      originalInvoiceNumber: orgInvcNo,
      customerTpin: originalSale?.customerTpin || null,
      customerName,
      customerBranchId: '00',
      salesType: this.salesTypes.NORMAL,
      receiptType: this.receiptTypes.DEBIT_NOTE,
      paymentMethod: debitNote.paymentMethod,
      salesStatus: this.salesStatus.APPROVED,
      confirmationDate: debitNote.createdAt,
      salesDate: debitNote.createdAt,
      debitReasonCode: debitNote.reasonCode,
      remark: debitNote.reason || 'Debit note adjustment',
      items,
      totalTaxableAmount: items.reduce((s, i) => s + i.taxableAmount, 0),
      totalTaxAmount: items.reduce((s, i) => s + i.taxAmount, 0),
      totalAmount: debitNote.total,
      registeredBy: debitNote.userId,
      registeredByName: debitNote.user?.name || debitNote.user?.email || 'SYSTEM',
    };
  }

  /**
   * Submit a debit note to VSDC only — mirrors submitFiscalForRefund.
   * Does not update DebitNote status (owned by lib/saleDebitNote.js).
   */
  async submitFiscalForDebitNote(debitNoteId) {
    if (zraOff()) return { success: false, message: OFF_MESSAGE, code: 'ZRA_OFF' };
    const debitNote = await this.prisma.debitNote.findUnique({
      where: { id: debitNoteId },
      include: {
        items: { include: { product: true } },
        user: { select: { id: true, name: true, email: true } },
        sale: true,
      },
    });

    if (!debitNote) {
      return { success: false, message: 'Debit note not found', data: null };
    }

    if (debitNote.rcptNo) {
      return {
        success: true,
        message: 'Debit note already submitted to ZRA',
        zraResponse: {
          rcptNo: debitNote.rcptNo,
          qrCode: debitNote.qrCode,
          rcptSign: debitNote.rcptSign,
          intrlData: debitNote.intrlData,
        },
        vsdcRequest: debitNote.vsdcRequest,
        vsdcResponse: debitNote.vsdcResponse,
      };
    }

    if (!debitNote.sale?.rcptNo) {
      return {
        success: false,
        message: 'Original sale has no fiscal receipt',
        code: 'ORIGINAL_SALE_NOT_FISCAL',
      };
    }

    const ready = await vsdcService.isDeviceReady();
    if (!ready) {
      const init = await vsdcService.ensureDeviceInitialized();
      if (!init.success) {
        return {
          success: false,
          message: init.error || 'VSDC device not initialized',
          code: 'VSDC_NOT_INITIALIZED',
        };
      }
    }

    const fiscalInvcNo = debitNote.fiscalInvcNo || (await allocateFiscalInvcNo());
    if (!debitNote.fiscalInvcNo) {
      await this.prisma.debitNote.update({
        where: { id: debitNoteId },
        data: { fiscalInvcNo },
      });
      debitNote.fiscalInvcNo = fiscalInvcNo;
    }

    const invoiceData = this.buildDebitNoteFromDebitNote(
      debitNote,
      debitNote.sale,
      { invcNo: fiscalInvcNo }
    );
    const vsdcRequest = invoiceData;

    await this.prisma.debitNote.update({
      where: { id: debitNoteId },
      data: { vsdcRequest },
    });

    const result = await this.submitInvoiceWithRetry(invoiceData);

    if (!result.success && result.code === '007') {
      const recovered = await this.recoverDuplicateInvoice(fiscalInvcNo);
      if (recovered) {
        return {
          success: true,
          message: 'Debit note already recorded at ZRA (duplicate submission recovered)',
          zraResponse: recovered.zraResponse,
          vsdcRequest,
          vsdcResponse: recovered.raw,
        };
      }
    }

    const vsdcResponse = result.success
      ? result.zraResponse
      : { error: result.error, code: result.code, resultMsg: result.error };

    if (!result.success) {
      return {
        success: false,
        message: result.error || 'ZRA debit note submission failed',
        code: result.code,
        vsdcRequest,
        vsdcResponse,
        zraResponse: result,
      };
    }

    return {
      success: true,
      message: result.message || 'Debit note submitted successfully',
      zraResponse: result.zraResponse,
      vsdcRequest,
      vsdcResponse,
    };
  }
}

module.exports = new ZRAInvoiceService()