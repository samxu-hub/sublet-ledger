const db = require('./db');
const { COLLECTIONS, COLLECTIONS_ADDED_V070, SCHEMA_VERSION, APP_VERSION } = require('./keys');
const { checksumCollections } = require('../utils/checksum');
const { nowIso } = require('../utils/date');
const { isUuid } = require('../utils/uuid');

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map(function (n) { return parseInt(n, 10) || 0; });
  const pb = String(b || '0.0.0').split('.').map(function (n) { return parseInt(n, 10) || 0; });
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function countCollections(collections) {
  const counts = {};
  COLLECTIONS.forEach(function (name) {
    counts[name] = (collections[name] || []).length;
  });
  return counts;
}

function exportBackup() {
  db.ensureInitialized();
  const collections = db.exportCollections(true);
  const settingsService = require('../services/settingsService');
  collections.app_settings = (collections.app_settings || []).map(function (row) {
    return settingsService.redactSettingsForBackup(row);
  });
  const meta = db.getMeta() || {};
  const checksum = checksumCollections(collections);
  return {
    backup_metadata: {
      format: 'personal-sublet-backup',
      schema_version: meta.schema_version || SCHEMA_VERSION,
      app_version: APP_VERSION,
      exported_at: nowIso(),
      device_label: meta.device_label || '',
      checksum: checksum,
      record_counts: countCollections(collections),
      includes_soft_deleted: true,
      includes_photo_binaries: false
    },
    collections: collections
  };
}

function validateBackup(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('备份内容不是有效对象');
  }
  const meta = payload.backup_metadata;
  if (!meta || meta.format !== 'personal-sublet-backup') {
    throw new Error('不是本账本的备份文件');
  }
  if (!meta.schema_version) {
    throw new Error('备份缺少 schema_version');
  }
  if (compareSemver(meta.schema_version, SCHEMA_VERSION) > 0) {
    throw new Error('备份版本高于当前小程序，请先升级后再导入');
  }
  const collections = payload.collections;
  if (!collections || typeof collections !== 'object') {
    throw new Error('备份缺少 collections');
  }
  COLLECTIONS.forEach(function (name) {
    if (collections[name] && !Array.isArray(collections[name])) {
      throw new Error('集合格式错误：' + name);
    }
    (collections[name] || []).forEach(function (row) {
      if (!row || !isUuid(row.id)) {
        throw new Error('记录缺少合法 UUID：' + name);
      }
      if (!row.created_at || !row.updated_at || typeof row.is_deleted !== 'boolean') {
        throw new Error('记录缺少公共字段：' + name);
      }
    });
  });
  const checksum = checksumCollections(
    COLLECTIONS.reduce(function (acc, name) {
      // v0.6.2 及更早备份没有这 4 张表，当时的校验和也不包含它们
      if (!collections[name] && COLLECTIONS_ADDED_V070.indexOf(name) >= 0) return acc;
      acc[name] = collections[name] || [];
      return acc;
    }, {})
  );
  if (!meta.checksum) {
    throw new Error('备份缺少校验和 checksum，拒绝导入');
  }
  if (meta.checksum !== checksum) {
    throw new Error('备份校验失败，文件可能已损坏');
  }
  return true;
}

function importBackup(payload) {
  db.ensureInitialized();
  const prevMeta = JSON.parse(JSON.stringify(db.getMeta() || {}));
  const prevRawCollections = JSON.parse(JSON.stringify(db.exportCollections(true)));
  try {
    const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
    validateBackup(parsed);
    const previousSettings = db.list('app_settings')[0] || {};
    const previousToken = previousSettings.sync_token || previousSettings.syncToken || '';
    const collections = {};
    COLLECTIONS.forEach(function (name) {
      collections[name] = parsed.collections[name] || [];
    });
    collections.app_settings = (collections.app_settings || []).map(function (row) {
      const next = Object.assign({}, row);
      if (!next.sync_token && !next.syncToken && previousToken) next.sync_token = previousToken;
      if (next.syncToken !== undefined && !next.syncToken && next.sync_token) next.syncToken = next.sync_token;
      delete next.sync_token_redacted;
      return next;
    });
    db.importCollections(collections);
    const settingsService = require('../services/settingsService');
    settingsService.ensureSettingsDefaults();
    const meta = db.getMeta() || {};
    meta.schema_version = parsed.backup_metadata.schema_version || SCHEMA_VERSION;
    meta.app_version = APP_VERSION;
    meta.last_backup_at = parsed.backup_metadata.exported_at || nowIso();
    meta.demo_mode = false;
    db.setMeta(meta);
    return { ok: true };
  } catch (err) {
    db.importCollections(prevRawCollections);
    db.setMeta(prevMeta);
    throw err;
  }
}

function markBackupDone(checksum) {
  const meta = db.getMeta() || {};
  meta.last_backup_at = nowIso();
  meta.last_backup_checksum = checksum || '';
  db.setMeta(meta);
}

module.exports = {
  compareSemver,
  exportBackup,
  validateBackup,
  importBackup,
  markBackupDone
};
