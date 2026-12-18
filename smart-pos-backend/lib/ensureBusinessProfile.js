/**
 * Default business profile for receipts (singleton id = default).
 */

const prisma = require('./prisma');
const { currentTenantId, runWithTenant } = require('./tenantContext');

// The original workspace keeps its historic row id; every other merchant's row is named after it.
const ORIGINAL_WORKSPACE = 'tenant_legacy_default';
const profileIdFor = (tenantId) => (tenantId === ORIGINAL_WORKSPACE ? 'default' : `profile_${tenantId}`);

// The original workspace keeps its existing footer. Another merchant starts with only a thanks: a phone number
// or a returns policy it never chose must not appear on its tax receipts. It adds its own under Settings.
const DEFAULT_FOOTER_LINES = [
  'Thank you for shopping!',
  'Returns within 7 days.',
  'For support call: +260 97 123 4567',
];
const NEW_MERCHANT_FOOTER_LINES = ['Thank you for shopping!'];

/**
 * Creates the merchant's receipt profile if it has none. With no merchant named
 * (startup, the seed) it is the original workspace's.
 */
async function ensureDefaultBusinessProfile(tenantId = currentTenantId() || ORIGINAL_WORKSPACE, client = prisma) {
  const original = tenantId === ORIGINAL_WORKSPACE;
  // Another merchant starts from its own registered name and TPIN, never the demo store's.
  const own = original ? null : await client.tenant.findUnique({ where: { id: tenantId } });
  const tpin = original ? process.env.BUSINESS_TPIN || '1000000000' : (own && own.tpin) || '';
  const tradingName = original
    ? process.env.BUSINESS_TRADING_NAME || 'NUMZPAY DEMO STORE'
    : (own && own.tradingName) || 'My business';
  const id = profileIdFor(tenantId);

  return runWithTenant(tenantId, () =>
    client.businessProfile.upsert({
      where: { id },
      update: {},
      create: {
        id,
        tradingName,
        tpin,
        logoUrl: original ? process.env.BUSINESS_LOGO_URL || null : null,
        footerLines: original ? DEFAULT_FOOTER_LINES : NEW_MERCHANT_FOOTER_LINES,
        showPoweredBy: true,
        receiptVersion: '1.0',
      },
    })
  );
}

async function getBusinessProfile() {
  const tenantId = currentTenantId() || ORIGINAL_WORKSPACE;
  let profile = await prisma.businessProfile.findUnique({ where: { id: profileIdFor(tenantId) } });
  if (!profile) {
    profile = await ensureDefaultBusinessProfile(tenantId);
  }
  return profile;
}

module.exports = {
  ensureDefaultBusinessProfile,
  getBusinessProfile,
  profileIdFor,
  ORIGINAL_WORKSPACE,
  DEFAULT_FOOTER_LINES,
};
