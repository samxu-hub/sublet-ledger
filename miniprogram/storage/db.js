const { COLLECTIONS, META_KEY, SCHEMA_VERSION, APP_VERSION, collectionKey } = require('./keys');
const { getAdapter } = require('./adapter');
const { nowIso } = require('../utils/date');
const { uuid } = require('../utils/uuid');

function readRaw(name) {
  const value = getAdapter().get(collectionKey(name));
  return Array.isArray(value) ? value : [];
}

function writeRaw(name, rows) {
  getAdapter().set(collectionKey(name), rows);
}

function getMeta() {
  return getAdapter().get(META_KEY) || null;
}

function setMeta(meta) {
  getAdapter().set(META_KEY, meta);
}

function touchMeta() {
  const meta = getMeta();
  if (!meta) return;
  meta.updated_at = nowIso();
  meta.record_counts = countRecords();
  setMeta(meta);
}

function countRecords() {
  const counts = {};
  COLLECTIONS.forEach(function (name) {
    counts[name] = readRaw(name).filter(function (row) {
      return !row.is_deleted;
    }).length;
  });
  return counts;
}

function initEmpty(deviceLabel) {
  COLLECTIONS.forEach(function (name) {
    writeRaw(name, []);
  });
  const now = nowIso();
  setMeta({
    schema_version: SCHEMA_VERSION,
    app_version: APP_VERSION,
    created_at: now,
    updated_at: now,
    last_backup_at: '',
    last_backup_checksum: '',
    device_label: deviceLabel || '主记账手机',
    record_counts: countRecords(),
    demo_mode: false
  });
}

function ensureInitialized() {
  if (!getMeta()) initEmpty();
}

function list(name, options) {
  ensureInitialized();
  const includeDeleted = options && options.includeDeleted;
  const rows = readRaw(name);
  return includeDeleted
    ? rows.slice()
    : rows.filter(function (row) {
        return !row.is_deleted;
      });
}

function get(name, id, options) {
  if (!id) return null;
  const includeDeleted = !!(options && options.includeDeleted);
  const rows = readRaw(name);
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].id === id) {
      if (!includeDeleted && rows[i].is_deleted) return null;
      return rows[i];
    }
  }
  return null;
}

function find(name, predicate, options) {
  return list(name, options).filter(predicate);
}

function upsert(name, record) {
  ensureInitialized();
  const rows = readRaw(name);
  const now = nowIso();
  let next;
  if (!record.id) {
    next = Object.assign({}, record, {
      id: uuid(),
      created_at: record.created_at || now,
      updated_at: now,
      is_deleted: record.is_deleted === true
    });
    rows.push(next);
  } else {
    const idx = rows.findIndex(function (row) {
      return row.id === record.id;
    });
    if (idx >= 0) {
      next = Object.assign({}, rows[idx], record, {
        id: rows[idx].id,
        created_at: rows[idx].created_at,
        updated_at: now
      });
      rows[idx] = next;
    } else {
      next = Object.assign({}, record, {
        created_at: record.created_at || now,
        updated_at: now,
        is_deleted: record.is_deleted === true
      });
      rows.push(next);
    }
  }
  writeRaw(name, rows);
  touchMeta();
  return next;
}

function softDelete(name, id) {
  const row = get(name, id);
  if (!row) return null;
  return upsert(name, Object.assign({}, row, { is_deleted: true }));
}

function replaceCollection(name, rows) {
  writeRaw(name, Array.isArray(rows) ? rows : []);
}

function exportCollections(includeDeleted) {
  const collections = {};
  COLLECTIONS.forEach(function (name) {
    collections[name] = includeDeleted === false ? list(name) : readRaw(name).slice();
  });
  return collections;
}

function importCollections(collections) {
  COLLECTIONS.forEach(function (name) {
    writeRaw(name, Array.isArray(collections[name]) ? collections[name] : []);
  });
  touchMeta();
}

function clearAll() {
  const meta = getMeta() || {};
  initEmpty(meta.device_label);
}

module.exports = {
  COLLECTIONS,
  getMeta,
  setMeta,
  touchMeta,
  countRecords,
  initEmpty,
  ensureInitialized,
  list,
  get,
  find,
  upsert,
  softDelete,
  replaceCollection,
  exportCollections,
  importCollections,
  clearAll,
  readRaw
};
