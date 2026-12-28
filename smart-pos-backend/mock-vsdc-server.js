/**
 * Mock ZRA VSDC server for local development.
 * Accepts both legacy mock paths and official PDF v1.0.8 paths.
 */
const express = require('express');
const app = express();
const PORT = process.env.MOCK_VSDC_PORT || 8090;

/** invcNo → last successful submit payload (reconciliation lookups) */
const submittedInvoices = new Map();
/** bhfId → branch payload */
const registeredBranches = new Map();

app.use(express.json());

const ok = (extra = {}) => ({
  resultCd: '000',
  resultMsg: 'Success',
  resultDt: new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14),
  ...extra,
});

// Class numbers and codes match the real VSDC API Spec v1.0.8 (§5.2 sample
// response, §6.4/§6.5 "Code Definition" tables) — corrected 2026-08-11.
// Previously this used '01'/'03'/'04' with a flat cdList shape, neither of
// which matches the real spec; see zraCodesService.js's CODE_CLASS_MAP
// comment for the full explanation. Real /code/selectCodes has no per-code
// tax-rate field (dtlList entries are just {cd, cdNm}) — taxRt below is
// deliberately omitted for real classes to avoid inventing a value ZRA
// doesn't actually send here.
const MOCK_CODES = [
  // Tax Type — class '04'
  { cdCls: '04', cd: 'A', cdNm: 'Standard Rated' },
  { cdCls: '04', cd: 'B', cdNm: 'MTV' },
  { cdCls: '04', cd: 'C1', cdNm: 'Exports' },
  { cdCls: '04', cd: 'C3', cdNm: 'Zero-rated by nature' },
  { cdCls: '04', cd: 'D', cdNm: 'Exempt' },
  // Units of measure (quantity unit) — class '10'
  { cdCls: '10', cd: 'EA', cdNm: 'Each' },
  { cdCls: '10', cd: 'KG', cdNm: 'Kilo-Gramme' },
  { cdCls: '10', cd: 'L', cdNm: 'Litre' },
  // Packaging Unit — class '17'
  { cdCls: '17', cd: 'BX', cdNm: 'Box' },
  { cdCls: '17', cd: 'BA', cdNm: 'Barrel' },
  { cdCls: '17', cd: 'AM', cdNm: 'Ampoule' },
  // Currency — class number not re-verified against spec (unused by any
  // route today; see zraCodesService.js comment), left as before.
  { cdCls: '05', cd: 'ZMW', cdNm: 'Zambian Kwacha' },
];

const CODE_CLASS_NAMES = {
  '04': 'Taxation Type',
  '10': 'Unit of measures',
  '17': 'Packaging Unit',
  '05': 'Currency',
};

const MOCK_CLASSIFICATIONS = [
  { itemClsCd: '50100000', itemClsNm: 'General retail', itemClsLvl: 1, taxTyCd: 'A', mjrTgYn: 'Y', useYn: 'Y' },
  { itemClsCd: '50101500', itemClsNm: 'Food and beverages', itemClsLvl: 2, taxTyCd: 'B', mjrTgYn: 'N', useYn: 'Y' },
  // Deliberately useYn:'N' — exercises the "don't serve deprecated codes" filter in zraCodesService.getItemClassifications().
  { itemClsCd: '50999999', itemClsNm: 'Deprecated test category', itemClsLvl: 1, taxTyCd: 'A', mjrTgYn: 'N', useYn: 'N' },
];

app.get('/api/ping', (req, res) => {
  res.json(ok({ message: 'Mock VSDC reachable' }));
});

app.post('/api/login', (req, res) => {
  console.log('🔐 Mock VSDC login:', req.body.tpin, req.body.bhfId);
  res.json(
    ok({
      sessionToken: `mock-token-${Date.now()}`,
      sessionId: `mock-session-${Date.now()}`,
    })
  );
});

const initKeys = () => ({
  intrlKey: `MOCK-INTRL-${Date.now()}`,
  signKey: `MOCK-SIGN-KEY-${Date.now()}`,
  cmcKey: `MOCK-CMC-${Date.now()}`,
  sdicId: 'MOCK-SDC-001',
  mrcNo: 'MOCK-MRC-001',
});

const handleInitialize = (req, res) => {
  console.log('🔧 Mock VSDC initialize:', req.body.tpin, req.body.bhfId, req.body.dvcSrlNo);
  const keys = initKeys();
  res.json(
    ok({
      initialized: true,
      ...keys,
      data: { info: keys },
    })
  );
};

app.post('/api/initialize', handleInitialize);
app.post('/initializer/selectInitInfo', handleInitialize);

const handleInvoiceSubmit = (req, res) => {
  const rcptType = req.body.rcptTyCd || 'S';
  const orgInvc = req.body.orgInvcNo || 0;
  console.log(`🧾 Mock VSDC sales save (rcptTyCd=${rcptType}, orgInvcNo=${orgInvc})`);
  const invcNo = req.body.invcNo || Number(req.body.cisInvcNo) || Date.now();
  const payload = {
    invcSdcId: `MOCK-SDC-${invcNo}`,
    invcNo,
    rcptNo: rcptType === 'R' ? `MOCK-CRN-${invcNo}` : `MOCK-RCPT-${invcNo}`,
    totRcptNo: 1,
    qrCode: `https://mock.zra.zm/receipt/${invcNo}`,
    qrCodeUrl: `https://mock.zra.zm/receipt/${invcNo}`,
    sdcId: 'MOCK-SDC-001',
    mrcNo: 'MOCK-MRC-001',
    intrlData: `MOCK-SIGN-${Math.random().toString(36).slice(2, 11)}`,
    rcptSign: `MOCK-SIGN-${Math.random().toString(36).slice(2, 11)}`,
  };
  submittedInvoices.set(Number(invcNo), payload);
  res.json(ok(payload));
};

app.post('/api/invoice/submit', handleInvoiceSubmit);
app.post('/trnsSales/saveSales', handleInvoiceSubmit);

/** Read-only receipt lookup for fiscal reconciliation */
const handleSelectSales = (req, res) => {
  const invcNo = Number(req.body.invcNo);
  const found = submittedInvoices.get(invcNo);
  if (found) {
    return res.json(ok(found));
  }
  res.json({ resultCd: '001', resultMsg: 'Invoice not found', resultDt: ok().resultDt });
};

app.post('/trnsSales/selectSales', handleSelectSales);
app.post('/api/sales/select', handleSelectSales);

// Real /code/selectCodes groups codes by class: data.clsList[] of
// {cdCls, cdClsNm, dtlList: [{cd, cdNm}]} — see codesSync.js for the parser
// this now needs to match. Built from the flat MOCK_CODES above so the
// legacy /api/codes/get/:type route below can keep using a flat filter.
const handleCodes = (req, res) => {
  console.log('📋 Mock VSDC codes select');
  const byClass = new Map();
  for (const row of MOCK_CODES) {
    if (!byClass.has(row.cdCls)) byClass.set(row.cdCls, []);
    byClass.get(row.cdCls).push({ cd: row.cd, cdNm: row.cdNm });
  }
  const clsList = Array.from(byClass.entries()).map(([cdCls, dtlList]) => ({
    cdCls,
    cdClsNm: CODE_CLASS_NAMES[cdCls] || cdCls,
    dtlList,
  }));
  res.json(ok({ data: { clsList } }));
};

app.post('/code/selectCodes', handleCodes);
app.post('/api/codes/get', handleCodes);
app.post('/api/codes/get/:type', (req, res) => {
  const type = req.params.type;
  const filtered = MOCK_CODES.filter((c) => c.cdCls === type);
  res.json(ok({ data: filtered }));
});

const handleItemClass = (req, res) => {
  console.log('📋 Mock VSDC item class select');
  res.json(ok({ data: { itemClsList: MOCK_CLASSIFICATIONS }, itemClsList: MOCK_CLASSIFICATIONS }));
};

app.post('/itemClass/selectItemsClass', handleItemClass);
app.post('/api/itemClass/get', handleItemClass);

const handleItemSave = (req, res) => {
  console.log('📦 Mock VSDC item save:', req.body.itemCd);
  res.json(
    ok({
      itemCd: req.body.itemCd,
      itemNm: req.body.itemNm,
    })
  );
};

app.post('/api/items/save', handleItemSave);
app.post('/items/saveItem', handleItemSave);

// Save Item Composition (spec §6.5, OPTIONAL) — response has data:null per
// the spec's own sample, unlike item save which echoes itemCd/itemNm.
const handleItemComposition = (req, res) => {
  console.log('🧩 Mock VSDC item composition save:', req.body.itemCd, '<-', req.body.cpstItemCd, 'x', req.body.cpstQty);
  res.json(ok({ data: null }));
};

app.post('/items/saveItemComposition', handleItemComposition);
app.post('/api/items/composition/save', handleItemComposition);

// Real /stock/saveStockItems response is just {resultCd,resultMsg,resultDt,
// data:null} per the spec's own sample — corrected 2026-08-12, this used to
// echo back itemCd/sarNo fields that don't exist in the real response,
// which is exactly the kind of self-consistent-but-wrong mock that let the
// itemList-wrapper bug ship unnoticed (see services/vsdcService.js
// submitStockIo).
const handleStockSave = (req, res) => {
  const items = req.body.itemList || [];
  console.log('📊 Mock VSDC stock save:', req.body.sarTyCd, items.map((i) => i.itemCd).join(','));
  res.json(ok({ data: null }));
};

app.post('/api/stock/save', handleStockSave);
app.post('/stock/saveStockItems', handleStockSave);

// Real field name is stockItemList, not itemList (§6.14 sample request) —
// corrected 2026-08-12, this previously expected the same wrong field name
// the old caller sent, masking the mismatch.
const handleStockMasterSave = (req, res) => {
  const items = req.body.stockItemList || [];
  console.log('📊 Mock VSDC stock master save:', items.length, 'items');
  res.json(ok({ data: null }));
};

app.post('/stockMaster/saveStockMaster', handleStockMasterSave);
// Mock-mode path (endpointAdapter.js MOCK.stockMaster) — was aliased to
// stockItems' own path until 2026-08-12, see that file's comment.
app.post('/api/stock/master/save', handleStockMasterSave);

// Item 28* — GET STOCK ITEMS (/stock/selectStockItems). The extracted spec
// text has the full response FIELD LIST for this endpoint but no actual
// JSON response sample (the sample shown adjacent to it in the PDF is for
// a different, unrelated Import Item endpoint — a page-layout artifact,
// not this endpoint's data). This mock's nested shape (record-level fields
// + itemList[]) is the most defensible inference available — grounded in
// the field list's own two-tier structure and how the paired saveStockItems
// endpoint is shaped — not a confirmed real shape. services/
// stockRetrieveSync.js's parser is deliberately defensive about this for
// the same reason. One item matches a real seeded SKU (COKE500) so the
// itemCd -> local Product match path is exercised; the other doesn't, to
// exercise the "no local product" skip path.
const handleStockItemsSelect = (req, res) => {
  console.log('📥 Mock VSDC stock items select, lastReqDt:', req.body.lastReqDt);
  res.json(
    ok({
      stockList: [
        {
          sarNo: 9001,
          custTpin: req.body.tpin,
          custBhfId: req.body.bhfId,
          ocrnDt: '20260801103000',
          totItemCnt: 1,
          totTaxblAmt: 20,
          totTaxAmt: 3.2,
          totAmt: 23.2,
          remark: 'Mock reconciliation record',
          itemList: [
            {
              itemSeq: 1,
              itemCd: 'COKE500',
              itemClsCd: 'BVRG001',
              itemNm: 'Coca-Cola 500ml',
              pkgUnitCd: 'EA',
              qty: 2,
              prc: 10,
              splyAmt: 20,
              taxblAmt: 20,
              vatCatCd: 'A',
              vatAmt: 3.2,
              totAmt: 23.2,
            },
          ],
        },
        {
          sarNo: 9002,
          custTpin: req.body.tpin,
          custBhfId: req.body.bhfId,
          ocrnDt: '20260801104500',
          totItemCnt: 1,
          totTaxblAmt: 5,
          totTaxAmt: 0.8,
          totAmt: 5.8,
          remark: 'Mock record for an item not registered locally',
          itemList: [
            {
              itemSeq: 1,
              itemCd: 'ZRA-UNKNOWN-SKU-1',
              itemClsCd: '50101500',
              itemNm: 'Unknown Item',
              pkgUnitCd: 'EA',
              qty: 1,
              prc: 5,
              splyAmt: 5,
              taxblAmt: 5,
              vatCatCd: 'A',
              vatAmt: 0.8,
              totAmt: 5.8,
            },
          ],
        },
      ],
    })
  );
};

app.post('/stock/selectStockItems', handleStockItemsSelect);
app.post('/api/stock/select', handleStockItemsSelect);

// Item 10* — GET ITEMS (/items/selectItems). Unlike item 28*'s stock
// retrieval, the spec DOES have a confirmed JSON response sample for this
// endpoint — this mock's shape (data.itemList[]) matches that sample
// directly, not an inference. One item matches a real seeded SKU
// (COKE500) so the itemCd -> local Product match path is exercised; the
// other doesn't, to exercise the "no local product" skip/report path —
// same approach as handleStockItemsSelect above.
const handleItemsSelect = (req, res) => {
  console.log('📥 Mock VSDC items select, lastReqDt:', req.body.lastReqDt);
  res.json(
    ok({
      data: {
        itemList: [
          {
            tpin: req.body.tpin,
            itemCd: 'COKE500',
            itemClsCd: 'BVRG001',
            itemTyCd: '2',
            itemNm: 'Coca-Cola 500ml',
            itemStdNm: 'Coca-Cola 500ml',
            orgnNatCd: 'ZM',
            pkgUnitCd: 'EA',
            qtyUnitCd: 'EA',
            vatCatCd: 'A',
            iplCatCd: null,
            tlCatCd: null,
            exciseTxCatCd: null,
            btchNo: null,
            regBhfId: req.body.bhfId,
            bcd: '5449000000996',
            dftPrc: 10,
            manufacturerTpin: null,
            manufacturerItemCd: null,
            rrp: 10,
            svcChargeYn: 'N',
            rentalYn: 'N',
            addInfo: null,
            sftyQty: 0,
            isrcAplcbYn: 'N',
            ZRAModYn: 'N',
            useYn: 'Y',
          },
          {
            tpin: req.body.tpin,
            itemCd: 'ZRA-UNKNOWN-SKU-1',
            itemClsCd: '50101500',
            itemTyCd: '2',
            itemNm: 'Unknown Item',
            itemStdNm: 'Unknown Item',
            orgnNatCd: 'ZM',
            pkgUnitCd: 'EA',
            qtyUnitCd: 'EA',
            vatCatCd: 'A',
            iplCatCd: null,
            tlCatCd: null,
            exciseTxCatCd: null,
            btchNo: null,
            regBhfId: req.body.bhfId,
            bcd: null,
            dftPrc: 5,
            manufacturerTpin: null,
            manufacturerItemCd: null,
            rrp: 5,
            svcChargeYn: 'N',
            rentalYn: 'N',
            addInfo: null,
            sftyQty: 0,
            isrcAplcbYn: 'N',
            ZRAModYn: 'N',
            useYn: 'Y',
          },
        ],
      },
    })
  );
};

app.post('/items/selectItems', handleItemsSelect);
app.post('/api/items/select', handleItemsSelect);

// Section 5.5/5.6 spec-verified endpoints (distinct from the legacy
// /api/branch/save + /api/branch/get below, which target a fabricated
// path — see smart-pos-backend/docs/zra-self-checklist.md item 4-7 notes).
const MOCK_ZRA_BRANCHES = [
  { tin: '1000000000', bhfId: '000', bhfNm: 'Headquarter', bhfSttsCd: '01', prvncNm: 'LUSAKA PROVINCE', dstrtNm: null, sctrNm: 'Lusaka', locDesc: null, mgrNm: 'SMART USER', mgrTelNo: '0977000000', mgrEmail: 'smartuser@email.org.zm', hqYn: 'Y' },
];
const mockZraCustomers = new Map(); // custTpin -> customer record

const handleBranchesSelect = (req, res) => {
  console.log('🏢 Mock VSDC selectBranches:', req.body.tpin, req.body.bhfId);
  res.json(ok({ data: { bhfList: MOCK_ZRA_BRANCHES }, bhfList: MOCK_ZRA_BRANCHES }));
};
app.post('/branches/selectBranches', handleBranchesSelect);
app.post('/api/branches/select', handleBranchesSelect);

const handleBranchUserSave = (req, res) => {
  console.log('👤 Mock VSDC saveBrancheUser:', req.body.userId, req.body.userNm);
  res.json(ok(null));
};
app.post('/branches/saveBrancheUser', handleBranchUserSave);
app.post('/api/branches/user/save', handleBranchUserSave);

const handleBranchCustomerSave = (req, res) => {
  console.log('🧑‍🤝‍🧑 Mock VSDC saveBrancheCustomers:', req.body.custTpin, req.body.custNm);
  mockZraCustomers.set(req.body.custTpin, {
    tpin: req.body.tpin,
    bhfId: req.body.bhfId,
    custNo: req.body.custNo,
    custTpin: req.body.custTpin,
    custNm: req.body.custNm,
    adrs: req.body.adrs ?? null,
    telNo: req.body.custNo ?? null,
    email: req.body.email ?? null,
    faxNo: req.body.faxNo ?? null,
    useYn: req.body.useYn || 'Y',
    remark: req.body.remark ?? null,
    regrId: req.body.regrId ?? null,
    regrNm: req.body.regrNm ?? null,
    modrId: req.body.modrId ?? null,
    modrNm: req.body.modrNm ?? null,
  });
  res.json(ok(null));
};
app.post('/branches/saveBrancheCustomers', handleBranchCustomerSave);
app.post('/api/branches/customer/save', handleBranchCustomerSave);

const handleCustomerSelect = (req, res) => {
  console.log('🔍 Mock VSDC selectCustomer:', req.body.custmTpin);
  const found = mockZraCustomers.get(req.body.custmTpin);
  const custList = found ? [found] : [];
  res.json(ok({ data: { custList }, custList }));
};
app.post('/customers/selectCustomer', handleCustomerSelect);
app.post('/api/customers/select', handleCustomerSelect);

// Item 13* — SAVE PURCHASES (/trnsPurchase/savePurchase, singular — the
// checklist doc had this wrong as plural before this build). Real response
// per the field table is {resultCd,resultMsg,resultDt,data:null} — no
// echoed data, same minimal shape as saveItemComposition/saveStockItems.
// The spec's own JSON SAMPLE for this endpoint includes remark/regrNm/
// regrId/modrNm/modrId/taxTyCd fields absent from the field table — a
// known copy-paste artifact (same class as item 28*'s stock-retrieve
// sample) — not implemented in either direction.
const handleSavePurchase = (req, res) => {
  const items = req.body.itemList || [];
  console.log('🧾 Mock VSDC save purchase:', req.body.cisInvcNo, items.length, 'item(s)');
  res.json(ok({ data: null }));
};
app.post('/trnsPurchase/savePurchase', handleSavePurchase);
app.post('/api/purchase/save', handleSavePurchase);

// Item 14* — GET PURCHASES (/trnsPurchase/selectTrnsPurchaseSales). Two
// levels deep: data.saleList[] (headers) each with itemList[] — one
// nesting level deeper than handleStockItemsSelect/handleItemsSelect. One
// header's item matches a real seeded SKU (COKE500) to exercise the
// downstream code path consistently with the other retrieve mocks; the
// other doesn't, to exercise the "no local match" path (matching is only
// relevant if a caller chooses to correlate — purchaseRetrieveSync.js
// itself never matches against local data by design).
const handleSelectPurchases = (req, res) => {
  console.log('📥 Mock VSDC select purchases, lastReqDt:', req.body.lastReqDt);
  res.json(
    ok({
      data: {
        saleList: [
          {
            spplrTpin: '2000000000',
            spplrNm: 'Mock Beverage Supplier',
            spplrBhfId: '000',
            spplrInvcNo: 4501,
            rcptTyCd: 'P',
            pmtTyCd: '02',
            cfmDt: '20260801102000',
            salesDt: '20260801',
            stockRlsDt: null,
            totItemCnt: 1,
            totTaxblAmt: 20,
            totTaxAmt: 3.2,
            totAmt: 23.2,
            remark: 'Mock purchase record',
            itemList: [
              {
                itemSeq: 1,
                itemCd: 'COKE500',
                itemClsCd: 'BVRG001',
                itemNm: 'Coca-Cola 500ml',
                bcd: '600130800002',
                pkgUnitCd: 'EA',
                pkg: 0,
                qtyUnitCd: 'EA',
                qty: 2,
                prc: 10,
                splyAmt: 20,
                dcRt: 0,
                dcAmt: 0,
                vatCatCd: 'A',
                iplCatCd: null,
                tlCatCd: null,
                exciseTxCatCd: null,
                vatTaxblAmt: 20,
                exciseTaxblAmt: 0,
                iplTaxblAmt: 0,
                tlTaxblAmt: 0,
                taxblAmt: 20,
                vatAmt: 3.2,
                iplAmt: 0,
                tlAmt: 0,
                exciseTxAmt: 0,
                totAmt: 23.2,
              },
            ],
          },
          {
            spplrTpin: '2000000001',
            spplrNm: 'Mock Unregistered Supplier',
            spplrBhfId: null,
            spplrInvcNo: 9002,
            rcptTyCd: 'P',
            pmtTyCd: '01',
            cfmDt: '20260801113000',
            salesDt: '20260801',
            stockRlsDt: null,
            totItemCnt: 1,
            totTaxblAmt: 5,
            totTaxAmt: 0.8,
            totAmt: 5.8,
            remark: 'Mock record for an item not registered locally',
            itemList: [
              {
                itemSeq: 1,
                itemCd: 'ZRA-UNKNOWN-SKU-1',
                itemClsCd: '50101500',
                itemNm: 'Unknown Item',
                bcd: null,
                pkgUnitCd: 'EA',
                pkg: 0,
                qtyUnitCd: 'EA',
                qty: 1,
                prc: 5,
                splyAmt: 5,
                dcRt: 0,
                dcAmt: 0,
                vatCatCd: 'A',
                iplCatCd: null,
                tlCatCd: null,
                exciseTxCatCd: null,
                vatTaxblAmt: 5,
                exciseTaxblAmt: 0,
                iplTaxblAmt: 0,
                tlTaxblAmt: 0,
                taxblAmt: 5,
                vatAmt: 0.8,
                iplAmt: 0,
                tlAmt: 0,
                exciseTxAmt: 0,
                totAmt: 5.8,
              },
            ],
          },
        ],
      },
    })
  );
};
app.post('/trnsPurchase/selectTrnsPurchaseSales', handleSelectPurchases);
app.post('/api/purchase/select', handleSelectPurchases);

// Item 11* — GET IMPORTS (/imports/selectImportItems). Flat data.itemList[]
// (unlike Get Purchases' nested saleList[].itemList[]) — a confirmed JSON
// sample exists for this shape in the spec. Note the response sample's own
// field name is "imptItemsttsCd" (lowercase tts), while the separate
// Update Import Items REQUEST table uses "imptItemSttsCd" (capital S) for
// the same concept — a real casing inconsistency in the spec text itself,
// not a typo introduced here; importRetrieveSync.js accepts either. One
// fixture item matches a real seeded SKU (COKE500) so a reviewer approving
// it can point at an existing product; the other doesn't, exercising the
// "needs a new/different product" path.
const handleSelectImportItems = (req, res) => {
  console.log('📥 Mock VSDC select import items, lastReqDt:', req.body.lastReqDt);
  res.json(
    ok({
      data: {
        itemList: [
          {
            taskCd: '4561614',
            dclDe: '20260801',
            itemSeq: 1,
            dclNo: 'C3460-2026TZDL',
            hsCd: '22029900000',
            itemNm: 'Coca-Cola 500ml Import Batch',
            imptItemsttsCd: '2',
            orgnNatCd: 'ZA',
            exptNatCd: 'ZA',
            pkg: 500,
            pkgUnitCd: 'EA',
            qty: 500,
            qtyUnitCd: 'EA',
            totWt: 275.5,
            netWt: 250.0,
            spplrNm: 'Mock Import Supplier (ZA)',
            agntNm: 'Mock Clearing Agent',
            invcFcurAmt: 1250.0,
            invcFcurCd: 'ZAR',
            invcFcurExcrt: 0.68,
            dclRefNum: 'CX1100096839',
          },
          {
            taskCd: '4561615',
            dclDe: '20260802',
            itemSeq: 1,
            dclNo: 'C3461-2026TZDL',
            hsCd: '85176200000',
            itemNm: 'Unknown Import Item',
            imptItemsttsCd: '2',
            orgnNatCd: 'CN',
            exptNatCd: 'CN',
            pkg: 10,
            pkgUnitCd: 'EA',
            qty: 10,
            qtyUnitCd: 'EA',
            totWt: 15.2,
            netWt: 14.0,
            spplrNm: 'Mock Unknown Supplier (CN)',
            agntNm: 'Mock Clearing Agent',
            invcFcurAmt: 800.0,
            invcFcurCd: 'USD',
            invcFcurExcrt: 24.5,
            dclRefNum: 'CX1100096840',
          },
        ],
      },
    })
  );
};
app.post('/imports/selectImportItems', handleSelectImportItems);
app.post('/api/imports/select', handleSelectImportItems);

// Item 12* — UPDATE IMPORT ITEMS (/imports/updateImportItems). Response
// per the field table is {resultCd,resultMsg,resultDt,data:null} — same
// minimal no-echo shape as Save Purchase/saveItemComposition.
const handleUpdateImportItems = (req, res) => {
  const line = (req.body.importItemList || [])[0] || {};
  console.log('📋 Mock VSDC update import item:', req.body.taskCd, line.itemCd, 'status:', line.imptItemSttsCd);
  res.json(ok({ data: null }));
};
app.post('/imports/updateImportItems', handleUpdateImportItems);
app.post('/api/imports/update', handleUpdateImportItems);

app.post('/api/branch/save', (req, res) => {
  const bhfId = String(req.body.bhfId || '000').padStart(3, '0');
  console.log('🏢 Mock VSDC branch save:', bhfId, req.body.bhfNm);
  const payload = {
    bhfId,
    bhfNm: req.body.bhfNm,
    rcptNo: `MOCK-BHF-${bhfId}`,
    ...req.body,
  };
  registeredBranches.set(bhfId, payload);
  res.json(ok(payload));
});

app.get('/api/branch/get/:bhfId', (req, res) => {
  const bhfId = String(req.params.bhfId || '').padStart(3, '0');
  const found = registeredBranches.get(bhfId);
  if (found) {
    return res.json(ok(found));
  }
  res.json({ resultCd: '001', resultMsg: 'Branch not found', resultDt: ok().resultDt });
});

app.get('/health', (req, res) => {
  res.json({
    message: 'Mock ZRA VSDC Server is running',
    port: PORT,
    timestamp: new Date().toISOString(),
  });
});

const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(
    `Mock VSDC: http://${HOST}:${PORT} (mock + official path shims, saveSales, codes, stock)`
  );
});
