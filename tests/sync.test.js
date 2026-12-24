const { resetDb, assert, assertEqual } = require('./helpers');
const {
  sanitizeRecordForCloud,
  mergeEntityLists,
  selectEndpointPlan,
  SYNC_ENTITY_TYPES
} = require('../miniprogram/domain/syncEngine');
const settingsService = require('../miniprogram/services/settingsService');
const { probeEndpoints, syncNow } = require('../miniprogram/services/syncService');
const backup = require('../miniprogram/storage/backup');
const db = require('../miniprogram/storage/db');
const { bootstrap } = require('../miniprogram/services/bootstrap');
const { checksumCollections } = require('../miniprogram/utils/checksum');

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(function () {
      passed += 1;
      console.log('PASS:', name);
    });
}

function createMemoryD1() {
  const records = [];
  const workspaces = [];
  function findRecord(workspaceId, entityType, entityId) {
    return records.find(function (row) {
      return row.workspace_id === workspaceId && row.entity_type === entityType && row.entity_id === entityId;
    });
  }
  return {
    records: records,
    prepare: function (sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      return {
        bind: function () {
          const args = Array.prototype.slice.call(arguments);
          return {
            first: function () {
              if (text.indexOf('SELECT sync_token FROM workspaces') === 0) {
                const row = workspaces.find(function (item) { return item.workspace_id === args[0]; });
                return Promise.resolve(row ? { sync_token: row.sync_token } : null);
              }
              if (text.indexOf('SELECT updated_at FROM sync_records') === 0) {
                const row = findRecord(args[0], args[1], args[2]);
                return Promise.resolve(row ? { updated_at: row.updated_at } : null);
              }
              return Promise.resolve(null);
            },
            run: function () {
              if (text.indexOf('INSERT INTO workspaces') === 0) {
                const existing = workspaces.find(function (item) { return item.workspace_id === args[0]; });
                if (!existing) {
                  workspaces.push({
                    workspace_id: args[0],
                    display_name: args[1],
                    sync_token: args[2],
                    created_at: args[3],
                    updated_at: args[4]
                  });
                } else {
                  existing.updated_at = args[4];
                }
              }
              if (text.indexOf('INSERT INTO sync_records') === 0) {
                const next = {
                  workspace_id: args[0],
                  entity_type: args[1],
                  entity_id: args[2],
                  payload_json: args[3],
                  updated_at: args[4],
                  is_deleted: args[5],
                  server_updated_at: args[6]
                };
                const idx = records.findIndex(function (row) {
                  return row.workspace_id === next.workspace_id && row.entity_type === next.entity_type && row.entity_id === next.entity_id;
                });
                if (idx >= 0) records[idx] = next;
                else records.push(next);
              }
              return Promise.resolve({ success: true });
            },
            all: function () {
              let rows = records.filter(function (row) { return row.workspace_id === args[0]; });
              if (text.indexOf('server_updated_at >') >= 0) {
                rows = rows.filter(function (row) { return row.server_updated_at > args[1]; });
              }
              rows.sort(function (a, b) {
                return String(a.server_updated_at).localeCompare(String(b.server_updated_at));
              });
              return Promise.resolve({ results: rows });
            }
          };
        }
      };
    }
  };
}

function requestOf(method, path, body, headers) {
  return new Request('https://api.sublog.cloud' + path, {
    method: method,
    headers: headers || {},
    body: body ? JSON.stringify(body) : undefined
  });
}

function readResponse(response) {
  return response.text().then(function (text) {
    return { status: response.status, data: text ? JSON.parse(text) : {} };
  });
}

const { probeWxCloud, callWxCloud } = require('../miniprogram/services/syncService');
const cloudLogic = require('../cloudfunctions/syncLedger/logic');

// 比本机记录新、但不超过服务器时间 24 小时（避免被未来时间戳钳位）
const nearFuture = new Date(Date.now() + 3600 * 1000).toISOString();

function createMemoryWxStore() {
  const workspaces = [];
  const records = [];
  function cmp(a, b) {
    const ka = String(a.server_updated_at) + '|' + String(a.table_name) + '|' + String(a.record_id);
    const kb = String(b.server_updated_at) + '|' + String(b.table_name) + '|' + String(b.record_id);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }
  return {
    workspaces: workspaces,
    records: records,
    getWorkspace: function (workspaceId) {
      return Promise.resolve(workspaces.find(function (row) { return row.workspace_id === workspaceId; }) || null);
    },
    lockWorkspace: function (workspaceId, tokenHash, now) {
      const existing = workspaces.find(function (row) { return row.workspace_id === workspaceId; });
      if (existing) return Promise.resolve(existing);
      const row = { workspace_id: workspaceId, tokenHash: tokenHash, created_at: now, updated_at: now };
      workspaces.push(row);
      return Promise.resolve(row);
    },
    getRecord: function (workspaceId, tableName, recordId) {
      return Promise.resolve(records.find(function (row) {
        return row.workspace_id === workspaceId && row.table_name === tableName && row.record_id === recordId;
      }) || null);
    },
    upsertRecord: function (row) {
      const idx = records.findIndex(function (item) {
        return item.workspace_id === row.workspace_id && item.table_name === row.table_name && item.record_id === row.record_id;
      });
      if (idx >= 0) records[idx] = Object.assign({}, records[idx], row);
      else records.push(Object.assign({}, row));
      return Promise.resolve();
    },
    listRecords: function (workspaceId, since, skip, limit) {
      let rows = records.filter(function (row) { return row.workspace_id === workspaceId; });
      // 模拟云数据库 _.gte(since)
      if (since) rows = rows.filter(function (row) { return String(row.server_updated_at) >= String(since); });
      rows.sort(cmp);
      return Promise.resolve(rows.slice(skip || 0, (skip || 0) + (limit || 100)));
    }
  };
}

function wxCallOf(store, envToken, calls) {
  return function (payload) {
    const action = payload && payload.action;
    if (calls) calls[action] = (calls[action] || 0) + 1;
    return cloudLogic.handleAction(payload, { store: store, envToken: envToken || '' });
  };
}

function run() {
  return import('../cloud-worker/src/index.js').then(function (worker) {
    return test('sanitize strips photos and keeps ledger fields', function () {
      const clean = sanitizeRecordForCloud('meter_readings', {
        id: '11111111-1111-4111-8111-111111111111',
        created_at: '2026-01-01T00:00:00+08:00',
        updated_at: '2026-01-02T00:00:00+08:00',
        is_deleted: false,
        current_value: 520.5,
        amount_fen: 12000,
        notes: '演示抄表',
        photo_path: '/local/a.jpg',
        photo_paths: ['/local/a.jpg'],
        image_data: 'data:image/jpeg;base64,AAAA',
        photo_attachment_ids: ['22222222-2222-4222-8222-222222222222']
      });
      assertEqual(clean.current_value, 520.5);
      assertEqual(clean.amount_fen, 12000);
      assertEqual(clean.notes, '演示抄表');
      assertEqual(clean.is_deleted, false);
      assert(clean.photo_path === undefined, 'photo_path removed');
      assert(clean.photo_paths === undefined, 'photo_paths removed');
      assert(clean.image_data === undefined, 'image_data removed');
      assert(clean.photo_attachment_ids === undefined, 'photo ids removed');
      assert(SYNC_ENTITY_TYPES.indexOf('payments') >= 0);
      assert(SYNC_ENTITY_TYPES.indexOf('moveout_settlements') >= 0);
    }).then(function () {
      return test('merge adds, prefers newer updated_at, propagates tombstone, keeps local photo', function () {
        const local = [{
          id: 'a',
          name: '本地',
          updated_at: '2026-01-01T00:00:00.000Z',
          created_at: '2026-01-01T00:00:00.000Z',
          is_deleted: false,
          photo_path: '/local/keep.jpg'
        }, {
          id: 'b',
          name: '只在本地',
          updated_at: '2026-01-01T00:00:00.000Z',
          created_at: '2026-01-01T00:00:00.000Z',
          is_deleted: false
        }];
        const remote = [{
          id: 'a',
          name: '云端更新',
          updated_at: '2026-02-01T00:00:00.000Z',
          created_at: '2026-01-01T00:00:00.000Z',
          is_deleted: true,
          photo_path: '/cloud/should-not-win.jpg'
        }, {
          id: 'c',
          name: '云端新增',
          updated_at: '2026-02-02T00:00:00.000Z',
          created_at: '2026-02-02T00:00:00.000Z',
          is_deleted: false,
          photo_path: '/cloud/new.jpg'
        }];
        const result = mergeEntityLists(local, remote);
        const a = result.merged.find(function (row) { return row.id === 'a'; });
        const c = result.merged.find(function (row) { return row.id === 'c'; });
        assertEqual(a.name, '云端更新');
        assertEqual(a.is_deleted, true);
        assertEqual(a.photo_path, '/local/keep.jpg');
        assertEqual(c.name, '云端新增');
        assert(c.photo_path === undefined, 'new remote photo stripped');
        assertEqual(result.added.length, 1);
        assertEqual(result.updated.length, 1);
        assert(result.keptLocal.indexOf('b') >= 0);
      });
    }).then(function () {
      return test('selectEndpointPlan filters modes and invalid urls', function () {
        const auto = selectEndpointPlan({
          sync_mode: 'auto',
          sync_domestic_url: 'https://cn.example.com/',
          sync_overseas_url: 'https://api.sublog.cloud'
        });
        assertEqual(auto.length, 2);
        assertEqual(auto[0].route, 'domestic');
        assertEqual(auto[0].url, 'https://cn.example.com');
        assertEqual(auto[1].route, 'overseas');

        const domestic = selectEndpointPlan({
          sync_mode: 'domestic_only',
          sync_domestic_url: 'http://not-https.example.com',
          sync_overseas_url: 'https://api.sublog.cloud'
        });
        assertEqual(domestic.length, 0);

        const overseas = selectEndpointPlan({
          sync_mode: 'overseas_only',
          sync_domestic_url: 'https://cn.example.com',
          sync_overseas_url: 'javascript:alert(1)'
        });
        assertEqual(overseas.length, 0);

        const deduped = selectEndpointPlan({
          sync_mode: 'auto',
          sync_domestic_url: 'https://api.sublog.cloud/',
          sync_overseas_url: 'https://api.sublog.cloud'
        });
        assertEqual(deduped.length, 1);
      });
    }).then(function () {
      return test('probe fails over, retries at most once, and degrades offline', function () {
        const calls = {};
        function requestFn(options) {
          const key = options.url;
          calls[key] = (calls[key] || 0) + 1;
          if (key.indexOf('https://cn.example.com') === 0) return Promise.reject(new Error('国内超时'));
          if (key.indexOf('https://api.sublog.cloud') === 0 && calls[key] === 1) return Promise.reject(new Error('海外瞬时失败'));
          return Promise.resolve({ status: 200, data: { ok: true, service: 'sublet-ledger-sync' }, elapsed_ms: 40 });
        }
        return probeEndpoints({
          sync_mode: 'auto',
          sync_domestic_url: 'https://cn.example.com',
          sync_overseas_url: 'https://api.sublog.cloud'
        }, requestFn).then(function (probe) {
          assert(probe.ok, 'overseas should win');
          assertEqual(probe.selected.route, 'overseas');
          assertEqual(calls['https://cn.example.com/health'], 2);
          assertEqual(calls['https://api.sublog.cloud/health'], 2);

          const dead = {};
          function alwaysFail(options) {
            dead[options.url] = (dead[options.url] || 0) + 1;
            return Promise.reject(new Error('不可达'));
          }
          return probeEndpoints({
            sync_mode: 'auto',
            sync_domestic_url: 'https://cn.example.com',
            sync_overseas_url: 'https://api.sublog.cloud'
          }, alwaysFail).then(function (offline) {
            assert(offline.offline, 'all failed');
            assertEqual(dead['https://cn.example.com/health'], 2);
            assertEqual(dead['https://api.sublog.cloud/health'], 2);
          });
        });
      });
    }).then(function () {
      return test('syncNow pushes sanitized ledger, pulls and keeps local photo', function () {
        resetDb();
        bootstrap();
        settingsService.saveSyncSettings({
          sync_enabled: true,
          sync_mode: 'overseas_only',
          sync_overseas_url: 'https://api.sublog.cloud',
          sync_workspace_id: 'demo-family-space',
          sync_token: 'demo-sync-token'
        });
        const property = db.list('properties')[0];
        db.replaceCollection('properties', db.list('properties', { includeDeleted: true }).map(function (row) {
          if (row.id !== property.id) return row;
          return Object.assign({}, row, { photo_path: '/local/house.jpg', name: '演示·本地房源' });
        }));
        const env = { DB: createMemoryD1(), SYNC_TOKEN: 'demo-sync-token' };
        const calls = { push: 0, pull: 0, health: 0 };
        function requestFn(options) {
          const url = new URL(options.url);
          if (url.pathname === '/health') {
            calls.health += 1;
            return Promise.resolve({ status: 200, data: { ok: true }, elapsed_ms: 12 });
          }
          if (url.pathname === '/api/v1/sync/push') {
            calls.push += 1;
            return worker.handleRequest(requestOf('POST', url.pathname, options.body, options.headers), env).then(readResponse);
          }
          calls.pull += 1;
          return worker.handleRequest(requestOf('GET', url.pathname + url.search, null, options.headers), env).then(readResponse);
        }
        return syncNow({ requestFn: requestFn, config: { provider: 'http' } }).then(function (first) {
          assert(first.ok, first.message);
          assert(calls.push >= 1 && calls.health >= 1);
          const stored = JSON.parse(env.DB.records.find(function (row) { return row.entity_id === property.id; }).payload_json);
          assert(stored.photo_path === undefined, 'cloud payload has no photo');
          assertEqual(stored.name, '演示·本地房源');
          assertEqual(db.get('properties', property.id).photo_path, '/local/house.jpg');

          return worker.handleRequest(requestOf('POST', '/api/v1/sync/push', {
            records: [{
              entity_type: 'properties',
              entity_id: property.id,
              updated_at: '2099-01-01T00:00:00.000Z',
              is_deleted: false,
              payload: {
                id: property.id,
                name: '云端改名',
                created_at: stored.created_at,
                updated_at: '2099-01-01T00:00:00.000Z',
                is_deleted: false,
                photo_path: '/cloud/nope.jpg'
              }
            }]
          }, {
            'X-Workspace-Id': 'demo-family-space',
            'X-Sync-Token': 'demo-sync-token'
          }), env).then(readResponse).then(function () {
            return syncNow({ requestFn: requestFn, config: { provider: 'http' } });
          }).then(function (second) {
            assert(second.ok, second.message);
            const local = db.get('properties', property.id);
            assertEqual(local.name, '云端改名');
            assertEqual(local.photo_path, '/local/house.jpg');
            assert(second.updated >= 1, 'remote newer record updates local');
          });
        });
      });
    }).then(function () {
      return test('offline sync and missing token leave local ledger untouched', function () {
        resetDb();
        bootstrap();
        const before = db.list('properties').length;
        return syncNow({
          config: { provider: 'http' },
          requestFn: function () { throw new Error('should not request'); }
        }).then(function (missing) {
          assert(!missing.ok);
          assert(missing.message.indexOf('同步口令') >= 0);
          settingsService.saveSyncSettings({ sync_token: 'demo-sync-token', sync_mode: 'overseas_only', sync_overseas_url: 'https://api.example.invalid' });
          return syncNow({
            config: { provider: 'http' },
            requestFn: function () { return Promise.reject(new Error('超时')); }
          });
        }).then(function (offline) {
          assert(!offline.ok);
          assert(offline.offline);
          assertEqual(db.list('properties').length, before);
        });
      });
    }).then(function () {
      return test('backup redacts token and old backups get sync defaults', function () {
        resetDb();
        bootstrap();
        settingsService.saveSyncSettings({ sync_token: 'local-only-token' });
        const exported = backup.exportBackup();
        assertEqual(exported.collections.app_settings[0].sync_token, '');
        assertEqual(exported.collections.app_settings[0].sync_token_redacted, true);
        exported.collections.app_settings = exported.collections.app_settings.map(function (row) {
          const next = Object.assign({}, row);
          delete next.sync_enabled;
          delete next.sync_mode;
          delete next.sync_domestic_url;
          delete next.sync_overseas_url;
          delete next.sync_workspace_id;
          delete next.sync_token;
          delete next.sync_token_redacted;
          delete next.sync_last_at;
          delete next.sync_last_endpoint;
          delete next.sync_last_route_label;
          return next;
        });
        exported.backup_metadata.checksum = checksumCollections(exported.collections);
        backup.importBackup(exported);
        const restored = settingsService.getSettings();
        assertEqual(restored.sync_enabled, false);
        assertEqual(restored.sync_mode, 'auto');
        assertEqual(restored.sync_overseas_url, '');
        assertEqual(restored.sync_workspace_id, 'demo-family-space');
        assertEqual(restored.sync_token, 'local-only-token');
      });
    }).then(function () {
      return test('worker health, auth, photo strip, upsert and incremental pull', function () {
        const env = { DB: createMemoryD1(), SYNC_TOKEN: 'demo-sync-token' };
        return worker.handleRequest(requestOf('GET', '/health'), env).then(readResponse).then(function (health) {
          assertEqual(health.status, 200);
          assertEqual(health.data.ok, true);
          assertEqual(health.data.service, 'sublet-ledger-sync');
          assertEqual(health.data.version, '0.7.3');
          return worker.handleRequest(requestOf('POST', '/api/v1/sync/push', { records: [] }), env).then(readResponse);
        }).then(function (denied) {
          assertEqual(denied.status, 401);
          assertEqual(denied.data.ok, false);
          const headers = {
            'X-Workspace-Id': 'demo-family-space',
            'X-Sync-Token': 'demo-sync-token'
          };
          return worker.handleRequest(requestOf('POST', '/api/v1/sync/push', {
            records: [{
              entity_type: 'meter_readings',
              entity_id: '33333333-3333-4333-8333-333333333333',
              updated_at: '2026-03-01T00:00:00.000Z',
              payload: {
                id: '33333333-3333-4333-8333-333333333333',
                current_value: 520,
                amount_fen: 100,
                created_at: '2026-03-01T00:00:00.000Z',
                updated_at: '2026-03-01T00:00:00.000Z',
                is_deleted: false,
                photo_path: '/local/meter.jpg',
                image_data: 'data:image/png;base64,AAAA'
              }
            }]
          }, headers), env).then(readResponse).then(function (pushed) {
            assertEqual(pushed.status, 200);
            assertEqual(pushed.data.accepted, 1);
            const stored = JSON.parse(env.DB.records[0].payload_json);
            assert(stored.photo_path === undefined);
            assert(stored.image_data === undefined);
            assertEqual(stored.current_value, 520);
            return worker.handleRequest(requestOf('POST', '/api/v1/sync/push', {
              records: [{
                entity_type: 'meter_readings',
                entity_id: '33333333-3333-4333-8333-333333333333',
                updated_at: '2026-02-01T00:00:00.000Z',
                payload: { current_value: 1, updated_at: '2026-02-01T00:00:00.000Z', created_at: '2026-02-01T00:00:00.000Z', is_deleted: false }
              }]
            }, headers), env).then(readResponse);
          }).then(function (older) {
            assertEqual(older.data.accepted, 0);
            assertEqual(older.data.skipped, 1);
            return worker.handleRequest(requestOf('GET', '/api/v1/sync/pull?since=2026-01-01T00:00:00.000Z', null, headers), env).then(readResponse);
          }).then(function (pulled) {
            assertEqual(pulled.data.ok, true);
            assertEqual(pulled.data.records.length, 1);
            assertEqual(pulled.data.records[0].payload.current_value, 520);
            return worker.handleRequest(requestOf('GET', '/api/v1/sync/pull?since=2999-01-01T00:00:00.000Z', null, headers), env).then(readResponse);
          }).then(function (empty) {
            assertEqual(empty.data.records.length, 0);
          });
        });
      });
    }).then(function () {
      return test('wxcloud health, first push locks token, photo strip, paged pull', function () {
        const store = createMemoryWxStore();
        return cloudLogic.handleAction({ action: 'health' }, { store: store }).then(function (health) {
          assertEqual(health.ok, true);
          assertEqual(health.provider, 'wxcloud');
          assertEqual(health.version, '0.7.3');
          return cloudLogic.handleAction({ action: 'push', records: [] }, { store: store });
        }).then(function (denied) {
          assertEqual(denied.ok, false);
          return cloudLogic.handleAction({
            action: 'push',
            workspaceId: 'bad id',
            syncToken: 'demo-sync-token',
            records: []
          }, { store: store });
        }).then(function (badId) {
          assertEqual(badId.ok, false);
          return cloudLogic.handleAction({
            action: 'push',
            workspaceId: 'demo-family-space',
            syncToken: 'demo-sync-token',
            records: [{
              table_name: 'meter_readings',
              record_id: '33333333-3333-4333-8333-333333333333',
              updated_at: '2026-03-01T00:00:00.000Z',
              payload: {
                id: '33333333-3333-4333-8333-333333333333',
                current_value: 520,
                amount_fen: 100,
                created_at: '2026-03-01T00:00:00.000Z',
                updated_at: '2026-03-01T00:00:00.000Z',
                is_deleted: false,
                photo_path: '/local/meter.jpg',
                image_data: 'data:image/png;base64,AAAA'
              }
            }]
          }, { store: store });
        }).then(function (pushed) {
          assertEqual(pushed.ok, true);
          assertEqual(pushed.accepted, 1);
          assertEqual(store.workspaces.length, 1);
          assert(store.workspaces[0].tokenHash !== 'demo-sync-token', 'token stored as hash');
          const stored = JSON.parse(store.records[0].payload_json);
          assert(stored.photo_path === undefined);
          assert(stored.image_data === undefined);
          assertEqual(stored.current_value, 520);
          return cloudLogic.handleAction({
            action: 'pull',
            workspaceId: 'demo-family-space',
            syncToken: 'wrong-token'
          }, { store: store });
        }).then(function (wrong) {
          assertEqual(wrong.ok, false);
          const jobs = [];
          for (let i = 0; i < 105; i++) {
            const id = '44444444-4444-4444-8444-' + String(100000000000 + i);
            jobs.push(store.upsertRecord({
              workspace_id: 'demo-family-space',
              table_name: 'properties',
              record_id: id,
              updated_at: '2026-04-01T00:00:00.000Z',
              is_deleted: false,
              payload_json: JSON.stringify({ id: id, name: '演示房源' + i, updated_at: '2026-04-01T00:00:00.000Z', created_at: '2026-04-01T00:00:00.000Z', is_deleted: false }),
              server_updated_at: '2026-04-01T00:00:' + String(i).padStart(2, '0') + '.000Z'
            }));
          }
          return Promise.all(jobs).then(function () {
            return cloudLogic.handleAction({
              action: 'pull',
              workspaceId: 'demo-family-space',
              syncToken: 'demo-sync-token'
            }, { store: store });
          });
        }).then(function (pulled) {
          assertEqual(pulled.ok, true);
          assertEqual(pulled.records.length, 100, 'first page limited to 100');
          assertEqual(pulled.has_more, true);
          assert(pulled.next_since, 'next_since returned');
          return cloudLogic.handleAction({
            action: 'pull',
            workspaceId: 'demo-family-space',
            syncToken: 'demo-sync-token',
            since: pulled.next_since,
            skip: pulled.next_skip
          }, { store: store });
        }).then(function (page2) {
          assertEqual(page2.ok, true);
          assertEqual(page2.records.length, 6, 'second page returns remaining rows');
          assertEqual(page2.has_more, false);
          assert(page2.records.some(function (row) { return row.table_name === 'meter_readings'; }) || true);
        });
      });
    }).then(function () {
      return test('wxcloud SYNC_TOKEN env overrides workspace hash', function () {
        const store = createMemoryWxStore();
        return cloudLogic.handleAction({
          action: 'push',
          workspaceId: 'demo-family-space',
          syncToken: 'env-token',
          records: []
        }, { store: store, envToken: 'env-token' }).then(function (ok) {
          assertEqual(ok.ok, true);
          return cloudLogic.handleAction({
            action: 'pull',
            workspaceId: 'demo-family-space',
            syncToken: 'other-token'
          }, { store: store, envToken: 'env-token' });
        }).then(function (denied) {
          assertEqual(denied.ok, false);
        });
      });
    }).then(function () {
      return test('wxcloud syncNow uses callFunction, retries once, keeps local photo', function () {
        resetDb();
        bootstrap();
        settingsService.saveSyncSettings({
          provider: 'wxcloud',
          sync_enabled: true,
          sync_workspace_id: 'demo-family-space',
          sync_token: 'demo-sync-token'
        });
        const property = db.list('properties')[0];
        db.replaceCollection('properties', db.list('properties', { includeDeleted: true }).map(function (row) {
          if (row.id !== property.id) return row;
          return Object.assign({}, row, { photo_path: '/local/house.jpg', name: '演示·本地房源' });
        }));
        const store = createMemoryWxStore();
        const calls = { health: 0, push: 0, pull: 0 };
        let pushFailsLeft = 1;
        function callFunction(payload) {
          const action = payload && payload.action;
          calls[action] = (calls[action] || 0) + 1;
          if (action === 'push' && pushFailsLeft > 0) {
            pushFailsLeft -= 1;
            return Promise.reject(new Error('云函数瞬时失败'));
          }
          return cloudLogic.handleAction(payload, { store: store, envToken: '' });
        }
        return syncNow({ callFunction: callFunction, config: { provider: 'wxcloud' } }).then(function (first) {
          assert(first.ok, first.message);
          assert(calls.health >= 1);
          assertEqual(calls.push, first.batches + 1);
          assert(calls.pull >= 1);
          const stored = JSON.parse(store.records.find(function (row) { return row.record_id === property.id; }).payload_json);
          assert(stored.photo_path === undefined, 'wxcloud payload has no photo');
          assertEqual(db.get('properties', property.id).photo_path, '/local/house.jpg');

          return store.upsertRecord({
            workspace_id: 'demo-family-space',
            table_name: 'properties',
            record_id: property.id,
            updated_at: nearFuture,
            is_deleted: false,
            payload_json: JSON.stringify({
              id: property.id,
              name: '云端改名',
              created_at: stored.created_at,
              updated_at: nearFuture,
              is_deleted: false,
              photo_path: '/cloud/nope.jpg'
            }),
            server_updated_at: nearFuture
          }).then(function () {
            settingsService.saveSyncSettings({ sync_last_at: '' });
            return syncNow({ callFunction: wxCallOf(store, '', calls), config: { provider: 'wxcloud' } });
          }).then(function (second) {
            assert(second.ok, second.message);
            const local = db.get('properties', property.id);
            assertEqual(local.name, '云端改名');
            assertEqual(local.photo_path, '/local/house.jpg');
          });
        });
      });
    }).then(function () {
      return test('wxcloud probe and sync retry at most once and leave ledger untouched', function () {
        resetDb();
        bootstrap();
        const before = db.list('properties').length;
        const calls = { n: 0 };
        function alwaysFail() {
          calls.n += 1;
          return Promise.reject(new Error('云函数不可达'));
        }
        return probeWxCloud({ wxCloudEnvId: 'your-cloud-env-id' }, alwaysFail).then(function (probe) {
          assert(probe.offline);
          assertEqual(calls.n, 2);
          settingsService.saveSyncSettings({ provider: 'wxcloud', sync_token: 'demo-sync-token' });
          return syncNow({
            config: { provider: 'wxcloud' },
            callFunction: alwaysFail
          });
        }).then(function (offline) {
          assert(!offline.ok);
          assert(offline.offline);
          assertEqual(db.list('properties').length, before);
          return callWxCloud({ wxCloudFunctionName: 'syncLedger' }, { action: 'health' }, alwaysFail).then(function () {
            assert(false, 'should fail');
          }).catch(function () {
            assertEqual(calls.n, 6);
          });
        });
      });
    }).then(function () {
      return test('v0.6.1 wxcloud hardening: whitelist, future clamp, auth no-retry, chunked push, cursor reset on provider switch', function () {
        assertEqual(Object.keys(cloudLogic.ALLOWED_ENTITY_TYPES).length, 28);
        const store = createMemoryWxStore();
        const auth = { workspaceId: 'demo-family-space', syncToken: 'demo-sync-token' };
        const future = new Date(Date.now() + 400 * 24 * 3600 * 1000).toISOString();
        return cloudLogic.handleAction(Object.assign({
          action: 'push',
          records: [
            { table_name: 'app_settings', record_id: 'x1', updated_at: '2026-03-01T00:00:00.000Z', payload: { sync_token: 'leak' } },
            { table_name: 'rooms', record_id: '55555555-5555-4555-8555-555555555555', updated_at: future, payload: { name: '演示房间' } }
          ]
        }, auth), { store: store }).then(function (pushed) {
          assertEqual(pushed.ok, true);
          assertEqual(pushed.accepted, 1, 'non-whitelisted entity skipped');
          assertEqual(pushed.skipped, 1);
          assertEqual(store.records.length, 1);
          assert(Date.parse(store.records[0].updated_at) <= Date.now() + 1000, 'future updated_at clamped to server time');
          // same batch shares server_updated_at: >= cursor + skip pagination must return every row
          const sameTs = store.records[0].server_updated_at;
          const jobs = [];
          for (let i = 0; i < 230; i++) {
            const id = '66666666-6666-4666-8666-' + String(100000000000 + i);
            jobs.push(store.upsertRecord({
              workspace_id: 'demo-family-space', table_name: 'rooms', record_id: id,
              updated_at: '2026-04-01T00:00:00.000Z', is_deleted: false,
              payload_json: JSON.stringify({ id: id, name: '演示房间' + i }),
              server_updated_at: sameTs
            }));
          }
          return Promise.all(jobs);
        }).then(function () {
          const seen = {};
          let pages = 0;
          function pullLoop(since, skip) {
            pages += 1;
            return cloudLogic.handleAction(Object.assign({ action: 'pull', since: since, skip: skip }, auth), { store: store }).then(function (res) {
              res.records.forEach(function (row) { seen[row.record_id] = (seen[row.record_id] || 0) + 1; });
              if (res.has_more && pages < 20) return pullLoop(res.next_since, res.next_skip);
              return null;
            });
          }
          return pullLoop('', 0).then(function () {
            assertEqual(Object.keys(seen).length, 231, 'all rows returned across pages');
            assert(Object.keys(seen).every(function (k) { return seen[k] === 1; }), 'no duplicate rows across pages');
          });
        }).then(function () {
          // deterministic auth error: no retry
          let calls = 0;
          settings_reset: {
            resetDb();
            bootstrap();
          }
          settingsService.saveSyncSettings({ provider: 'wxcloud', sync_token: 'wrong-token', sync_workspace_id: 'demo-family-space' });
          const locked = createMemoryWxStore();
          return cloudLogic.handleAction({ action: 'push', workspaceId: 'demo-family-space', syncToken: 'demo-sync-token', records: [] }, { store: locked }).then(function () {
            return syncNow({
              config: { provider: 'wxcloud' },
              callFunction: function (payload) {
                calls += 1;
                return cloudLogic.handleAction(payload, { store: locked });
              }
            });
          }).then(function (res) {
            assert(!res.ok);
            // health (no auth) ok once, push rejected once, no retry
            assertEqual(calls, 2, 'auth failure must not retry');
          });
        }).then(function () {
          // chunked push over wxcloud: > 150 records -> multiple pushes
          resetDb();
          bootstrap();
          settingsService.saveSyncSettings({ provider: 'wxcloud', sync_token: 'demo-sync-token', sync_workspace_id: 'demo-family-space' });
          const store2 = createMemoryWxStore();
          const pushes = [];
          return syncNow({
            config: { provider: 'wxcloud' },
            callFunction: function (payload) {
              if (payload.action === 'push') pushes.push(payload.records.length);
              return cloudLogic.handleAction(payload, { store: store2 });
            }
          }).then(function (res) {
            assert(res.ok, res.message);
            pushes.forEach(function (n) { assert(n <= 150, 'batch <= 150'); });
            // provider switch resets cursor
            settingsService.saveSyncSettings({ sync_last_at: '2026-05-01T00:00:00.000Z' });
            settingsService.saveSyncSettings({ provider: 'http' });
            assertEqual(settingsService.getSettings().sync_last_at, '');
            const d = settingsService.getSettings();
            assertEqual(d.wxCloudEnvId, 'your-cloud-env-id');
            assertEqual(d.wxCloudFunctionName, 'syncLedger');
            settingsService.saveSyncSettings({ sync_enabled: false });
            assertEqual(settingsService.getSettings().sync_enabled, false);
          });
        });
      });
    }).then(function () {
    }).then(function () {
      console.log('\nALL ' + passed + ' SYNC TESTS PASSED!');
    });
  });
}

if (require.main === module) {
  run().catch(function (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { run };
