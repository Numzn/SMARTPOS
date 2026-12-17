#!/usr/bin/env node
'use strict';

/**
 * Creates or refreshes the restricted database account the running app uses:
 * read and write rows, nothing else. Run with the OWNER's DATABASE_URL, after
 * migrations. Safe to run on every deploy.
 */
const { Client } = require('pg');

async function main() {
  const user = process.env.APP_DB_USER || 'smartpos_app';
  const password = process.env.APP_DB_PASSWORD;
  if (!password || password.length < 16) throw new Error('APP_DB_PASSWORD must be set (16+ characters)');

  const db = new Client({ connectionString: process.env.DATABASE_URL.split('?')[0] });
  await db.connect();
  try {
    const role = db.escapeIdentifier(user);
    const attributes = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
    const exists = (await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user])).rowCount > 0;
    await db.query(`${exists ? 'ALTER' : 'CREATE'} ROLE ${role} WITH ${attributes} PASSWORD ${db.escapeLiteral(password)}`);
    await db.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
    await db.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
    await db.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`);
    await db.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${role}`);
    // The migration history is for the owner only.
    await db.query(`REVOKE INSERT, UPDATE, DELETE ON TABLE "_prisma_migrations" FROM ${role}`);
    console.log(`Database role ${user} is ready`);
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
});
