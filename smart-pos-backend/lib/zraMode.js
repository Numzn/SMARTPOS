'use strict';

/**
 * ZRA switched off: a server-wide setting for the time before ZRA has granted access to Smart Invoice.
 *
 * Set ZRA_SUBMISSION=off. Products then save and sell without ZRA registration, and sales, refunds and
 * debit notes complete without being sent. Their receipts say they are not ZRA tax invoices, and they
 * are never sent later. Anything else, including unset, means ZRA is on.
 */
const LOCAL_PREFIX = 'NZ-';
const OFF_MESSAGE = 'ZRA is switched off on this server, so nothing is sent to ZRA.';

const zraOff = () => String(process.env.ZRA_SUBMISSION || '').trim().toLowerCase() === 'off';

/** The receipt number of a document that never went to ZRA. It is also how that document is recognised. */
const localReceiptNo = (id) => `${LOCAL_PREFIX}${String(id).slice(-8).toUpperCase()}`;

const isLocalReceiptNo = (rcptNo) => typeof rcptNo === 'string' && rcptNo.startsWith(LOCAL_PREFIX);

/** Stands in for ZRA's answer when a document is completed without being sent. */
const localResult = (id) => ({
  rcptNo: localReceiptNo(id),
  rcptSign: null,
  intrlData: null,
  qrCode: null,
  local: true,
});

module.exports = { OFF_MESSAGE, zraOff, localReceiptNo, isLocalReceiptNo, localResult };
