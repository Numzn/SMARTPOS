'use strict';

/**
 * Sends one test message through the configured mail settings, so delivery can be
 * checked BEFORE EMAIL_ENABLED is switched on (like EventPass's send-test-email).
 * It prints only a result: never the address, the settings or the provider's reply.
 *
 * Run inside the backend container, with the address you want to receive it:
 *   docker exec smart-pos-backend node scripts/send-test-email.js <address>
 */
const mailer = require('../lib/mailer');

async function main() {
  const to = process.argv[2];
  if (!mailer.isMailbox(to)) {
    console.error('Usage: node scripts/send-test-email.js <one email address>');
    process.exit(2);
  }
  const cfg = mailer.readConfig();
  try {
    mailer.assertReady(cfg);
  } catch (error) {
    console.error(error.message); // names the settings that are wrong, never their values
    process.exit(3);
  }
  try {
    const result = await mailer.send(
      {
        to,
        subject: 'NUMZ POS test message',
        text: 'This is a test message from NUMZ POS. If you can read it, email delivery works. Nothing needs to be done.',
        html: '<p>This is a test message from NUMZ POS. If you can read it, email delivery works. Nothing needs to be done.</p>',
      },
      cfg
    );
    if (result && result.logged) console.log(`LOGGED: provider is "log", nothing left the server (${mailer.hideAddress(to)})`);
    else console.log(`SENT: the relay accepted the message for ${mailer.hideAddress(to)}`);
  } catch (error) {
    console.error(`FAILED: ${mailer.failureCode(error)}`);
    process.exit(1);
  }
}

main();
