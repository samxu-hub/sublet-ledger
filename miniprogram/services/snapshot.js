const db = require('../storage/db');

function loadSnapshot() {
  db.ensureInitialized();
  const snapshot = {};
  db.COLLECTIONS.forEach(function (name) {
    snapshot[name] = db.list(name, { includeDeleted: true });
  });
  snapshot.meta = db.getMeta();
  snapshot.settings = (db.list('app_settings')[0]) || null;
  return snapshot;
}

function alive(rows) {
  return (rows || []).filter(function (row) {
    return row && !row.is_deleted;
  });
}

function byId(rows, id) {
  const list = rows || [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return null;
}

module.exports = {
  loadSnapshot,
  alive,
  byId
};
