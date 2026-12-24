const db = require('../storage/db');
const { seedMockData, ensureSettings } = require('../data/mock');
const { ensureSettingsDefaults } = require('./settingsService');

function bootstrap() {
  db.ensureInitialized();
  const meta = db.getMeta() || {};
  const hasData = db.list('properties').length > 0;
  if (!hasData && !meta.cleared_for_real) {
    seedMockData();
  } else {
    ensureSettings();
  }
  ensureSettingsDefaults();
  return db.getMeta();
}

function resetDemo() {
  seedMockData();
  ensureSettingsDefaults();
  return db.getMeta();
}

function clearForReal() {
  db.clearAll();
  ensureSettings();
  ensureSettingsDefaults();
  const meta = db.getMeta();
  meta.demo_mode = false;
  meta.cleared_for_real = true;
  db.setMeta(meta);
  return meta;
}

module.exports = {
  bootstrap,
  resetDemo,
  clearForReal
};
