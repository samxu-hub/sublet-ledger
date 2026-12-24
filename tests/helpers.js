const path = require('path');
const adapter = require('../miniprogram/storage/adapter');
const db = require('../miniprogram/storage/db');

function resetDb() {
  adapter.setAdapter(adapter.createMemoryAdapter());
  db.initEmpty('test-device');
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'not equal') + ' | actual=' + actual + ' expected=' + expected);
  }
}

module.exports = {
  resetDb,
  assert,
  assertEqual,
  root: path.join(__dirname, '..')
};
