'use strict';

/**
 * Merchant isolation at the one place every business query passes through.
 *
 * lib/prisma.js wraps the Prisma client with this extension. For every model
 * that has an owning merchant ("tenantId"):
 *
 *   reads / updates / deletes   the merchant is added to the filter, so a row
 *                               owned by anyone else is simply not found;
 *   creates                     the merchant is stamped on the new row AND on
 *                               every nested create, and any row it connects to
 *                               must belong to the same merchant;
 *   updates                     moving a row to another merchant is refused.
 *
 * With no merchant context the request is refused (fail closed). Deliberate
 * cross-merchant jobs say so with runAsSystem(). Raw SQL ($queryRaw) is NOT
 * covered; every raw query in this codebase works by row ids that were already
 * found through this scope.
 *
 * Which models are scoped is read from the Prisma schema itself, not a list
 * that could drift: a model with a "tenant" relation, minus the platform's own
 * tables, whose tenantId means "the customer this concerns".
 */
const { Prisma } = require('@prisma/client');
const context = require('./tenantContext');
const { defaultBranchCode, isOriginal } = require('./branchCode');

// Platform tables carry a tenantId that names the customer they are ABOUT. The
// platform code reads them across customers on purpose.
const PLATFORM_MODELS = new Set([
  'Tenant',
  'CustomerRegistration',
  'TenantMembership',
  'AdminInvitation',
  'EmailOutbox',
  'PlatformAccess',
  'PlatformAuditLog',
  'RevokedSession',
  'UserMfa',
]);

// Rows that may legitimately have no merchant: events from before anyone is
// signed in (a failed login). With a merchant context they are scoped like the
// rest; without one they belong to the platform and no merchant can see them.
const OPTIONAL_MODELS = new Set(['AuditLog']);

const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const scoped = new Set(
  [...models.values()]
    .filter((m) => !PLATFORM_MODELS.has(m.name))
    .filter((m) => m.fields.some((f) => f.name === 'tenantId' && f.kind === 'scalar'))
    .map((m) => m.name)
);

class TenantScopeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TenantScopeError';
    this.code = code;
  }
}

const FILTERED = new Set([
  'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy',
  'updateMany', 'updateManyAndReturn', 'deleteMany',
]);
const UNIQUE = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete', 'upsert']);
const CREATING = new Set(['create', 'createMany', 'createManyAndReturn']);

const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function scopeWhere(where, tenantId, what) {
  const w = where ? { ...where } : {};
  if (w.tenantId !== undefined && w.tenantId !== tenantId) {
    throw new TenantScopeError('TENANT_MISMATCH', `${what}: filter names another merchant`);
  }
  w.tenantId = tenantId;
  return w;
}

/**
 * Per-merchant uniqueness. A rule like "product code is unique" is really
 * "unique within one merchant" (a unique index on tenantId + sku). Existing code
 * looks rows up by the old selector, e.g. { sku: '001' } or { role_permission: {...} };
 * this turns those into the per-merchant selector Prisma now expects. A lookup by
 * id (or any other still-unique field) is left alone: it only gains the merchant filter.
 */
const perMerchantUniques = new Map(); // model -> [{ legacy, name, fields }]
for (const m of models.values()) {
  const list = [];
  for (const u of m.uniqueIndexes || []) {
    if (u.fields[0] === 'tenantId' && u.fields.length > 1) {
      const rest = u.fields.slice(1);
      list.push({ legacy: rest.join('_'), name: u.fields.join('_'), fields: rest });
    }
  }
  if (list.length) perMerchantUniques.set(m.name, list);
}

function scopeUnique(modelName, where, tenantId, what) {
  const w = scopeWhere(where, tenantId, what);
  const rules = perMerchantUniques.get(modelName);
  if (!rules) return w;
  const model = models.get(modelName);
  const stillUnique = (key) => {
    const f = model.fields.find((x) => x.name === key);
    return key === 'id' || (f && (f.isId || f.isUnique));
  };
  if (Object.keys(w).some((k) => k !== 'tenantId' && stillUnique(k) && w[k] !== undefined)) return w;
  for (const rule of rules) {
    if (rule.fields.length > 1 && w[rule.legacy] && typeof w[rule.legacy] === 'object') {
      const { [rule.legacy]: legacyValue, ...others } = w; // old compound selector
      return { ...others, [rule.name]: { tenantId, ...legacyValue } };
    }
    if (rule.fields.length === 1 && w[rule.fields[0]] !== undefined && w[rule.fields[0]] !== null) {
      const { [rule.fields[0]]: value, ...others } = w;
      return { ...others, [rule.name]: { tenantId, [rule.fields[0]]: value } };
    }
    if (rule.fields.length > 1 && rule.fields.every((f) => w[f] !== undefined)) {
      const compound = { tenantId };
      const others = { ...w };
      for (const f of rule.fields) { compound[f] = w[f]; delete others[f]; }
      return { ...others, [rule.name]: compound };
    }
  }
  return w;
}

/** A create payload for `modelName`, stamped for `tenantId`, including nested writes. */
function scopeCreate(modelName, data, tenantId) {
  const model = models.get(modelName);
  const out = { ...data };

  if (scoped.has(modelName)) {
    if (out.tenantId !== undefined && out.tenantId !== tenantId) {
      throw new TenantScopeError('TENANT_MISMATCH', `${modelName}: create names another merchant`);
    }
    if (out.tenant !== undefined) {
      const named = out.tenant && out.tenant.connect && out.tenant.connect.id;
      if (named !== tenantId) {
        throw new TenantScopeError('TENANT_MISMATCH', `${modelName}: create names another merchant`);
      }
    } else {
      // Prisma accepts either "checked" input (relations written as connect) or
      // "unchecked" input (scalar foreign keys), never a mix.
      const checked = model.fields.some(
        (f) => f.kind === 'object' && f.relationFromFields && f.relationFromFields.length > 0 && out[f.name] !== undefined
      );
      if (checked) out.tenant = { connect: { id: tenantId } };
      else out.tenantId = tenantId;
    }
  }

  // A row that names no branch falls to the schema's default branch ("main"), which belongs to the
  // original business. Another business's rows go to its own default branch instead.
  if (scoped.has(modelName) && !isOriginal(tenantId)) {
    const branchField = model.fields.find((f) => f.name === 'branchId' && f.kind === 'scalar' && f.default === 'main');
    if (branchField && out.branchId === undefined && out.branch === undefined) {
      // A foreign key written as a relation (checked input) must be a connect; a plain column is just set.
      const isRelation = model.fields.some((f) => f.name === 'branch' && f.kind === 'object');
      if (out.tenant !== undefined && isRelation) out.branch = { connect: { code: defaultBranchCode(tenantId) } };
      else out.branchId = defaultBranchCode(tenantId);
    }
  }

  for (const f of model.fields) {
    if (f.kind === 'object' && f.name !== 'tenant' && out[f.name] && typeof out[f.name] === 'object') {
      out[f.name] = scopeNested(f.type, out[f.name], tenantId);
    }
  }
  return out;
}

/** A write to a related row: new rows are stamped, existing rows must be this merchant's. */
function scopeNested(childName, op, tenantId) {
  const o = { ...op };
  const owned = scoped.has(childName);
  const owns = (where) => (owned && where ? scopeUnique(childName, where, tenantId, `${childName} link`) : where);

  if (o.create) {
    o.create = Array.isArray(o.create)
      ? o.create.map((d) => scopeCreate(childName, d, tenantId))
      : scopeCreate(childName, o.create, tenantId);
  }
  if (o.createMany) {
    o.createMany = { ...o.createMany, data: asArray(o.createMany.data).map((d) => scopeCreate(childName, d, tenantId)) };
  }
  if (o.connect) o.connect = Array.isArray(o.connect) ? o.connect.map(owns) : owns(o.connect);
  if (o.connectOrCreate) {
    const one = (x) => ({ ...x, where: owns(x.where), create: scopeCreate(childName, x.create, tenantId) });
    o.connectOrCreate = Array.isArray(o.connectOrCreate) ? o.connectOrCreate.map(one) : one(o.connectOrCreate);
  }
  if (o.upsert) {
    const one = (x) => ({ ...x, where: owns(x.where), create: scopeCreate(childName, x.create, tenantId) });
    o.upsert = Array.isArray(o.upsert) ? o.upsert.map(one) : one(o.upsert);
  }
  if (owned) {
    // update / updateMany: { where, data } (one or a list). The bare-data form of a
    // to-one update has no "where" and can only reach the already-scoped parent's child.
    const holder = (isFilter) => (x) => {
      if (!x || typeof x !== 'object' || !('data' in x)) return x;
      const where = isFilter ? scopeWhere(x.where, tenantId, `${childName} link`) : owns(x.where);
      return { ...x, where, data: scopeNestedOnUpdate(childName, x.data, tenantId) };
    };
    for (const key of ['update', 'updateMany']) {
      const fn = holder(key === 'updateMany');
      if (o[key]) o[key] = Array.isArray(o[key]) ? o[key].map(fn) : fn(o[key]);
    }
    // delete / deleteMany / disconnect / set: the value IS the filter (or `true` for to-one).
    const filter = (x) => (x && typeof x === 'object' ? owns(x) : x);
    for (const key of ['delete', 'disconnect', 'set']) {
      if (o[key]) o[key] = Array.isArray(o[key]) ? o[key].map(filter) : filter(o[key]);
    }
    const plain = (x) => (x && typeof x === 'object' ? scopeWhere(x, tenantId, `${childName} link`) : x);
    if (o.deleteMany) o.deleteMany = Array.isArray(o.deleteMany) ? o.deleteMany.map(plain) : plain(o.deleteMany);
  }
  return o;
}

function refuseMovingRows(data, modelName) {
  if (data && (data.tenantId !== undefined || data.tenant !== undefined)) {
    throw new TenantScopeError('TENANT_MISMATCH', `${modelName}: a row cannot be moved to another merchant`);
  }
}

/** Pure function: the arguments to run instead, for this merchant. Exported for tests. */
function scopeArgs(modelName, operation, args, tenantId) {
  const a = { ...(args || {}) };
  const what = `${modelName}.${operation}`;

  if (FILTERED.has(operation)) {
    a.where = scopeWhere(a.where, tenantId, what);
    if (a.data) {
      refuseMovingRows(a.data, modelName);
      a.data = scopeNestedOnUpdate(modelName, a.data, tenantId);
    }
    return a;
  }
  if (UNIQUE.has(operation)) {
    a.where = scopeUnique(modelName, a.where, tenantId, what);
    if (operation === 'upsert') {
      a.create = scopeCreate(modelName, a.create || {}, tenantId);
      refuseMovingRows(a.update, modelName);
      a.update = scopeNestedOnUpdate(modelName, a.update || {}, tenantId);
    } else if (operation === 'update') {
      refuseMovingRows(a.data, modelName);
      a.data = scopeNestedOnUpdate(modelName, a.data || {}, tenantId);
    }
    return a;
  }
  if (CREATING.has(operation)) {
    if (operation === 'create') a.data = scopeCreate(modelName, a.data || {}, tenantId);
    else a.data = asArray(a.data).map((d) => scopeCreate(modelName, d, tenantId));
    return a;
  }
  return a; // anything else (none today) passes through untouched
}

function scopeNestedOnUpdate(modelName, data, tenantId) {
  const model = models.get(modelName);
  const out = { ...data };
  for (const f of model.fields) {
    if (f.kind === 'object' && out[f.name] && typeof out[f.name] === 'object') {
      out[f.name] = scopeNested(f.type, out[f.name], tenantId);
    }
  }
  return out;
}

const extension = Prisma.defineExtension({
  name: 'tenant-scope',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!scoped.has(model)) return query(args);

        const c = context.current();
        if (c && c.system) return query(args); // deliberate cross-merchant work

        const tenantId = context.currentTenantId();
        if (!tenantId) {
          if (OPTIONAL_MODELS.has(model)) return query(args); // platform-level event
          throw new TenantScopeError(
            'TENANT_CONTEXT_MISSING',
            `${model}.${operation} needs a merchant: run it inside a signed-in request or runAsSystem()`
          );
        }
        return query(scopeArgs(model, operation, args, tenantId));
      },
    },
  },
});

module.exports = { extension, scopeArgs, scopeCreate, scopeUnique, scoped, perMerchantUniques, TenantScopeError, PLATFORM_MODELS, OPTIONAL_MODELS };
