const NUM = (n, d = 4) => Math.round(Number(n || 0) * 10 ** d) / 10 ** d;
const endpointAdapter = require('../endpointAdapter');
const { taxRateFor } = require('../../tax');
const { zraDate, zraDateTime } = require('../../zraTime');

const padDateTime = zraDateTime;
const padDate = zraDate;

const BUCKET_KEYS = ['A', 'B', 'C1', 'C2', 'C3', 'D', 'Rvat', 'E', 'F'];

function emptyBuckets() {
  const o = {};
  for (const k of BUCKET_KEYS) {
    o[`taxblAmt${k}`] = 0;
    o[`taxAmt${k}`] = 0;
  }
  o.taxRtA = 16;
  o.taxRtB = 16;
  o.taxRtC1 = 0;
  o.taxRtC2 = 0;
  o.taxRtC3 = 0;
  o.taxRtD = 0;
  o.taxRtRvat = 16;
  o.taxRtE = 0;
  o.taxRtF = 10;
  o.taxRtIpl1 = 5;
  o.taxRtIpl2 = 0;
  o.taxRtTl = 1.5;
  o.taxRtEcm = 5;
  o.taxRtExeeg = 3;
  o.taxRtTot = 0;
  o.taxblAmtIpl1 = 0;
  o.taxblAmtIpl2 = 0;
  o.taxblAmtTl = 0;
  o.taxblAmtEcm = 0;
  o.taxblAmtExeeg = 0;
  o.taxblAmtTot = 0;
  o.taxAmtIpl1 = 0;
  o.taxAmtIpl2 = 0;
  o.taxAmtTl = 0;
  o.taxAmtEcm = 0;
  o.taxAmtExeeg = 0;
  o.taxAmtTot = 0;
  o.tlAmt = 0;
  return o;
}

function bucketKey(vatCatCd) {
  const c = String(vatCatCd || 'A').toUpperCase();
  if (c === 'RVAT') return 'Rvat';
  if (['C1', 'C2', 'C3'].includes(c)) return c;
  if (['A', 'B', 'D', 'E', 'F'].includes(c)) return c;
  return 'A';
}

// Payment method codes, spec 6.9.
function mapPayment(paymentMethod) {
  const m = String(paymentMethod || 'CASH').toUpperCase();
  if (/^0[1-8]$/.test(m)) return m;
  if (m === 'CASH') return '01';
  if (m === 'CREDIT') return '02';
  if (m.includes('CARD')) return '05';
  if (m.includes('MOBILE') || m.includes('WALLET')) return '06';
  if (m.includes('BANK')) return '08';
  return '07';
}

/**
 * Build official TrnsSalesSaveWrReq from internal invoiceData (zraInvoice shape).
 */
function buildSaveSalesPayload(invoiceData, vsdcCtx) {
  const tpin = vsdcCtx.tpin;
  const bhfId = vsdcCtx.bhfId;
  const occurredAt = invoiceData.confirmationDate || invoiceData.salesDate || new Date();
  const buckets = emptyBuckets();
  let totTaxblAmt = 0;
  let totTaxAmt = 0;

  const itemList = (invoiceData.items || []).map((item, index) => {
    const vatCatCd = item.taxType || item.vatCatCd || 'A';
    const bk = bucketKey(vatCatCd);
    const vatTaxblAmt = NUM(item.taxableAmount ?? item.taxblAmt ?? 0);
    const vatAmt = NUM(item.taxAmount ?? item.taxAmt ?? 0);
    const totAmt = NUM(item.totalAmount ?? item.totAmt ?? 0);
    const qty = Number(item.quantity ?? item.qty ?? 0);

    // ZRA's prc, splyAmt and dcAmt include VAT (spec 5.9). SmartPOS keeps prices without it,
    // so they are grossed up here by the same proportion as the line's own total.
    const exclDiscount = Number(item.discountAmount ?? item.dcAmt ?? 0);
    const exclSupply = Number(item.supplyAmount ?? item.splyAmt ?? Number(item.unitPrice ?? item.prc ?? 0) * qty);
    const factor = vatTaxblAmt > 0 ? totAmt / vatTaxblAmt : 1 + taxRateFor(vatCatCd) / 100;
    const splyAmt = exclDiscount > 0 ? NUM(exclSupply * factor) : totAmt;
    const dcAmt = NUM(Math.max(0, splyAmt - totAmt));
    const prc = qty ? NUM(splyAmt / qty) : 0;

    buckets[`taxblAmt${bk}`] = NUM(buckets[`taxblAmt${bk}`] + vatTaxblAmt);
    buckets[`taxAmt${bk}`] = NUM(buckets[`taxAmt${bk}`] + vatAmt);
    totTaxblAmt += vatTaxblAmt;
    totTaxAmt += vatAmt;

    return {
      itemSeq: index + 1,
      itemCd: item.itemCode || item.itemCd,
      itemClsCd: item.itemClassification || item.itemClsCd,
      itemNm: item.itemName || item.itemNm,
      bcd: item.barcode || item.bcd || '',
      pkgUnitCd: item.packageUnit || item.pkgUnitCd || 'EA',
      pkg: NUM(item.packageQuantity ?? item.pkg ?? 0, 2),
      qtyUnitCd: item.quantityUnit || item.qtyUnitCd || 'EA',
      qty: NUM(qty, 2),
      prc,
      splyAmt,
      dcRt: NUM(splyAmt > 0 ? (dcAmt / splyAmt) * 100 : 0, 2),
      dcAmt,
      isrccCd: item.insuranceCode || '',
      isrccNm: item.insuranceName || '',
      isrcRt: NUM(item.insuranceRate ?? 0, 2),
      isrcAmt: NUM(item.insuranceAmount ?? 0),
      vatCatCd,
      exciseTxCatCd: null,
      tlCatCd: null,
      iplCatCd: null,
      vatTaxblAmt,
      vatAmt,
      exciseTaxblAmt: 0,
      tlTaxblAmt: 0,
      iplTaxblAmt: 0,
      iplAmt: 0,
      tlAmt: 0,
      exciseTxAmt: 0,
      totAmt,
    };
  });

  const isCredit = invoiceData.receiptType === 'R';
  const isDebit = invoiceData.receiptType === 'D';
  const cisInvcNo =
    invoiceData.cisInvcNo ||
    String(invoiceData.invoiceNumber || invoiceData.invcNo || '');

  const payload = {
    tpin,
    bhfId,
    orgInvcNo: Number(invoiceData.originalInvoiceNumber || invoiceData.orgInvcNo || 0),
    cisInvcNo,
    custTpin: invoiceData.customerTpin || null,
    custNm: invoiceData.customerName || 'Walk-in Customer',
    salesTyCd: invoiceData.salesType || 'N',
    rcptTyCd: invoiceData.receiptType || 'S',
    pmtTyCd: mapPayment(invoiceData.paymentMethod),
    salesSttsCd: invoiceData.salesStatus || '02',
    cfmDt: padDateTime(occurredAt),
    salesDt: padDate(occurredAt),
    stockRlsDt: null,
    cnclReqDt: isCredit ? null : padDateTime(occurredAt),
    cnclDt: null,
    rfdDt: isCredit ? padDateTime(invoiceData.refundDate || occurredAt) : null,
    rfdRsnCd: isCredit ? invoiceData.refundReasonCode || '01' : null,
    totItemCnt: itemList.length,
    ...buckets,
    totTaxblAmt: NUM(totTaxblAmt),
    totTaxAmt: NUM(totTaxAmt),
    totAmt: NUM(invoiceData.totalAmount ?? invoiceData.totAmt ?? 0),
    // Order-level (cash) discount — a separate header field from each item's
    // own dcRt/dcAmt, per the ZRA spec's worked example (header totAmt =
    // sum(item.totAmt) - cashDcAmt, never distributed across items).
    // Previously hardcoded to 0 regardless of any real order-level discount.
    cashDcRt: NUM(invoiceData.cashDiscountRate ?? invoiceData.cashDcRt ?? 0, 2),
    cashDcAmt: NUM(invoiceData.cashDiscountAmount ?? invoiceData.cashDcAmt ?? 0),
    prchrAcptcYn: 'N',
    remark: invoiceData.remark || '',
    regrId: invoiceData.registeredBy || 'SYSTEM',
    regrNm: invoiceData.registeredByName || 'SYSTEM',
    modrId: invoiceData.modifiedBy || 'SYSTEM',
    modrNm: invoiceData.modifiedByName || 'SYSTEM',
    saleCtyCd: '1',
    lpoNumber: null,
    currencyTyCd: invoiceData.currencyTyCd || 'ZMW',
    exchangeRt: String(invoiceData.exchangeRt ?? 1),
    destnCountryCd: '',
    dbtRsnCd: isDebit ? invoiceData.debitReasonCode || '01' : '',
    invcAdjustReason: isDebit ? invoiceData.remark || '' : '',
    itemList,
  };

  if (!endpointAdapter.isOfficial()) {
    return {
      tpin,
      bhfId,
      invcNo: Number(invoiceData.invoiceNumber),
      orgInvcNo: payload.orgInvcNo,
      custTpin: payload.custTpin,
      custNm: payload.custNm,
      salesTyCd: payload.salesTyCd,
      rcptTyCd: payload.rcptTyCd,
      pmtTyCd: payload.pmtTyCd,
      salesSttsCd: payload.salesSttsCd,
      cfmDt: payload.cfmDt,
      salesDt: payload.salesDt,
      totItemCnt: payload.totItemCnt,
      totTaxblAmt: payload.totTaxblAmt,
      totTaxAmt: payload.totTaxAmt,
      totAmt: payload.totAmt,
      // Mirrors the official branch's discount fields — omitting these here
      // left the mock-mode payload (what mock-vsdc actually receives) unable
      // to reconcile totAmt against the item sum for any discounted sale.
      cashDcRt: payload.cashDcRt,
      cashDcAmt: payload.cashDcAmt,
      itemList: itemList.map((it) => ({
        itemSeq: it.itemSeq,
        itemCd: it.itemCd,
        itemClsCd: it.itemClsCd,
        itemNm: it.itemNm,
        qty: it.qty,
        prc: it.prc,
        splyAmt: it.splyAmt,
        dcRt: it.dcRt,
        dcAmt: it.dcAmt,
        taxTyCd: it.vatCatCd,
        taxblAmt: it.vatTaxblAmt,
        taxAmt: it.vatAmt,
        totAmt: it.totAmt,
      })),
    };
  }

  return payload;
}

module.exports = {
  buildSaveSalesPayload,
  padDateTime,
  padDate,
};
