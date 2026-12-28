'use strict';

/**
 * Answer a request that failed.
 *
 * A refusal this code made on purpose carries a status, and often a code the
 * app acts on: set up ZRA, ask a supervisor, go to the tills, choose a till.
 * `details` holds the facts behind it (who, which till, when) for the app to
 * word and to show in the reader's own time zone. Anything without a status is
 * a fault, and only ever a message.
 */
function sendError(res, error, fallback) {
  const meant = Boolean(error.status);
  res.status(error.status || 500).json({
    error: error.message || fallback,
    code: meant ? error.code : undefined,
    details: meant ? error.details : undefined,
  });
}

module.exports = { sendError };
