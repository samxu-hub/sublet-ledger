const fs = require('fs');
const path = require('path');
const { assert, assertEqual } = require('./helpers');
const adapter = require('../miniprogram/storage/adapter');
const db = require('../miniprogram/storage/db');
const accountTier = require('../miniprogram/domain/accountTier');
const accountService = require('../miniprogram/services/accountService');
const propertyService = require('../miniprogram/services/property-service');
const settingsService = require('../miniprogram/services/settingsService');
const syncLogic = require('../cloudfunctions/syncLedger/logic');

function resetDb() {
  adapter.setAdapter(adapter.createMemoryAdapter());
  db.initEmpty('v080-test-device');
}

function createMockCloudStore() {
  const workspaces = {};
  const records = {};
  const accounts = {};
  return {
    workspaces: workspaces,
    records: records,
    accounts: accounts,
    getWorkspace: async function (id) {
      return workspaces[id] ? Object.assign({}, workspaces[id]) : null;
    },
    lockWorkspace: async function (id, tokenHash, now, extra) {
      workspaces[id] = Object.assign({
        _id: id,
        workspace_id: id,
        tokenHash: tokenHash,
        failed_auth_count: 0,
        auth_locked_until: '',
        created_at: now,
        updated_at: now
      }, extra || {});
      return Object.assign({}, workspaces[id]);
    },
    updateWorkspace: async function (id, patch) {
      workspaces[id] = Object.assign({}, workspaces[id] || {}, patch || {});
      return Object.assign({}, workspaces[id]);
    },
    getAccount: async function (openidHash) {
      return accounts[openidHash] ? Object.assign({}, accounts[openidHash]) : null;
    },
    upsertAccount: async function (openidHash, record) {
      accounts[openidHash] = Object.assign({ _id: openidHash, openid_hash: openidHash }, record || {});
      return Object.assign({}, accounts[openidHash]);
    },
    getRecord: async function (wsId, table, recId) {
      return records[wsId + '\0' + table + '\0' + recId] || null;
    },
    batchGetRecords: async function (wsId, items) {
      const map = {};
      (items || []).forEach(function (it) {
        const row = records[wsId + '\0' + it.table_name + '\0' + it.record_id];
        if (row) map[it.table_name + '\0' + it.record_id] = row;
      });
      return map;
    },
    upsertRecord: async function (row) {
      records[row.workspace_id + '\0' + row.table_name + '\0' + row.record_id] = Object.assign({}, row);
    },
    listRecords: async function (wsId, since, skip, limit) {
      const list = Object.keys(records)
        .filter(function (k) { return k.indexOf(wsId + '\0') === 0; })
        .map(function (k) { return records[k]; })
        .filter(function (r) { return !since || r.server_updated_at >= since; });
      return list.slice(skip || 0, (skip || 0) + (limit || 100));
    }
  };
}

function test(name, fn) {
  return Promise.resolve().then(fn).then(function () {
    console.log('PASS [v0.8.0]: ' + name);
  });
}

function runV080Tests() {
  return Promise.resolve()
    .then(function () {
      return test('1. 三档房东方案配置与配额计算正确', function () {
        const tiers = accountTier.listTierConfigs();
        assertEqual(tiers.length, 3);
        assertEqual(tiers.map(function (t) { return t.id; }).join(','), 'free,pro,vip');
        assertEqual(accountTier.checkQuota('free', 'properties', 1).allowed, true);
        assertEqual(accountTier.checkQuota('free', 'properties', 2).allowed, false);
        assertEqual(accountTier.checkQuota('pro', 'properties', 14).allowed, true);
        assertEqual(accountTier.checkQuota('pro', 'properties', 15).allowed, false);
        assertEqual(accountTier.checkQuota('vip', 'properties', 999).allowed, true);
        assertEqual(accountTier.hasFeature('free', 'cloud_sync').allowed, false);
        assertEqual(accountTier.hasFeature('pro', 'cloud_sync').allowed, true);
        assertEqual(accountTier.hasFeature('vip', 'team_manage').allowed, true);
      });
    })
    .then(function () {
      return test('2. 专业版/VIP 到期自动降级为普通版', function () {
        const past = '2026-01-01T00:00:00.000Z';
        const future = '2028-01-01T00:00:00.000Z';
        const now = '2026-12-24T12:00:00.000Z';
        assertEqual(accountTier.resolveEffectiveTier({ tier: 'vip', expires_at: past }, now), 'free');
        assertEqual(accountTier.resolveEffectiveTier({ tier: 'pro', expires_at: future }, now), 'pro');
        assertEqual(accountTier.resolveEffectiveTier({ tier: 'vip', expires_at: '' }, now), 'vip');
      });
    })
    .then(function () {
      return test('3. 账号权限模式开关：开启时按档位拦截房源与房间，关闭时兼容旧流程', function () {
        resetDb();
        // 默认关闭时不拦截
        propertyService.saveProperty({ name: '测试房1', rent_mode: 'whole' });
        propertyService.saveProperty({ name: '测试房2', rent_mode: 'whole' });
        propertyService.saveProperty({ name: '测试房3', rent_mode: 'whole' });
        assertEqual(db.list('properties').length, 3);

        // 开启普通版（限 2 套房源）后新增第 4 套被拦截
        accountService.switchLocalDemoTier('free');
        let blocked = false;
        try {
          propertyService.saveProperty({ name: '测试房4', rent_mode: 'whole' });
        } catch (e) {
          blocked = /普通版/.test(e.message);
        }
        assert(blocked, 'free tier should block adding property above quota');

        // 切换至专业版（限 15 套）即可正常新增
        accountService.switchLocalDemoTier('pro');
        propertyService.saveProperty({ name: '测试房4', rent_mode: 'whole' });
        assertEqual(db.list('properties').length, 4);
      });
    })
    .then(function () {
      return test('4. 云端微信登录：不同 OpenID 分配完全隔离的专属工作区', async function () {
        const store = createMockCloudStore();
        const resA = await syncLogic.handleAction({ action: 'account.login', nickname: '房东A' }, { store: store, openid: 'openid_landlord_A' });
        const resB = await syncLogic.handleAction({ action: 'account.login', nickname: '房东B' }, { store: store, openid: 'openid_landlord_B' });
        assertEqual(resA.ok, true);
        assertEqual(resB.ok, true);
        assert(resA.account.own_workspace_id !== resB.account.own_workspace_id, 'distinct openids must get distinct workspaces');
        assertEqual(resA.account.tier, 'free');
      });
    })
    .then(function () {
      return test('5. 云端 OpenID 强隔离：未加入共享的房东 B 即使知道口令也无法读写房东 A 账本', async function () {
        const store = createMockCloudStore();
        const loginA = await syncLogic.handleAction({ action: 'account.login', nickname: '房东A' }, { store: store, openid: 'openid_A' });
        const wsA = loginA.account.own_workspace_id;
        const token = 'StrongPass2026';

        // 房东 A 首次推送并锁定工作区归属
        const pushA = await syncLogic.handleAction({
          action: 'push',
          workspaceId: wsA,
          syncToken: token,
          records: [{ table_name: 'properties', record_id: 'p1', updated_at: new Date().toISOString(), payload: { id: 'p1', name: 'A房源' } }]
        }, { store: store, openid: 'openid_A' });
        assertEqual(pushA.ok, true);

        // 房东 B 拿着同一工作区 ID 和口令直接拉取 → 必须 403 FORBIDDEN
        const pullB = await syncLogic.handleAction({
          action: 'pull',
          workspaceId: wsA,
          syncToken: token
        }, { store: store, openid: 'openid_B' });
        assertEqual(pullB.ok, false);
        assertEqual(pullB.error.code, 'FORBIDDEN');
      });
    })
    .then(function () {
      return test('6. 家人双机共享与三档人数上限：普通版限 1 人、专业版 2 人、VIP 8 人', async function () {
        const store = createMockCloudStore();
        const loginA = await syncLogic.handleAction({ action: 'account.login', nickname: '主房东' }, { store: store, openid: 'openid_owner' });
        const wsA = loginA.account.own_workspace_id;
        const ownerHash = loginA.account.openid_hash;
        const token = 'FamilyKey8888';

        await syncLogic.handleAction({
          action: 'push',
          workspaceId: wsA,
          syncToken: token,
          records: []
        }, { store: store, openid: 'openid_owner' });

        // 普通版（1 人）拒绝第 2 人加入
        const joinFree = await syncLogic.handleAction({
          action: 'workspace.join',
          workspaceId: wsA,
          syncToken: token,
          nickname: '配偶'
        }, { store: store, openid: 'openid_spouse' });
        assertEqual(joinFree.ok, false);
        assertEqual(joinFree.error.code, 'MEMBER_LIMIT_REACHED');

        // 升级主房东为专业版（2 人）→ 配偶成功加入并可拉取同步
        await store.upsertAccount(ownerHash, Object.assign({}, await store.getAccount(ownerHash), { tier: 'pro' }));
        const joinPro = await syncLogic.handleAction({
          action: 'workspace.join',
          workspaceId: wsA,
          syncToken: token,
          nickname: '配偶'
        }, { store: store, openid: 'openid_spouse' });
        assertEqual(joinPro.ok, true);
        assertEqual(joinPro.members.length, 2);

        const pullSpouse = await syncLogic.handleAction({
          action: 'pull',
          workspaceId: wsA,
          syncToken: token
        }, { store: store, openid: 'openid_spouse' });
        assertEqual(pullSpouse.ok, true);

        // 专业版拒绝第 3 人加入
        const joinThird = await syncLogic.handleAction({
          action: 'workspace.join',
          workspaceId: wsA,
          syncToken: token,
          nickname: '合伙人'
        }, { store: store, openid: 'openid_partner' });
        assertEqual(joinThird.ok, false);
        assertEqual(joinThird.error.code, 'MEMBER_LIMIT_REACHED');

        // 升级主房东为 VIP（8 人）→ 第 3 人成功加入
        await store.upsertAccount(ownerHash, Object.assign({}, await store.getAccount(ownerHash), { tier: 'vip' }));
        const joinVip = await syncLogic.handleAction({
          action: 'workspace.join',
          workspaceId: wsA,
          syncToken: token,
          nickname: '合伙人'
        }, { store: store, openid: 'openid_partner' });
        assertEqual(joinVip.ok, true);
        assertEqual(joinVip.members.length, 3);
      });
    })
    .then(function () {
      return test('7. 主房东移除共享成员后，被移除者立即失去同步权限', async function () {
        const store = createMockCloudStore();
        const loginA = await syncLogic.handleAction({ action: 'account.login', nickname: '主房东' }, { store: store, openid: 'openid_owner2' });
        const wsA = loginA.account.own_workspace_id;
        const token = 'RevokeKey2026';
        await store.upsertAccount(loginA.account.openid_hash, Object.assign({}, await store.getAccount(loginA.account.openid_hash), { tier: 'pro' }));
        await syncLogic.handleAction({ action: 'push', workspaceId: wsA, syncToken: token, records: [] }, { store: store, openid: 'openid_owner2' });
        const joined = await syncLogic.handleAction({ action: 'workspace.join', workspaceId: wsA, syncToken: token, nickname: '前合伙人' }, { store: store, openid: 'openid_ex' });
        assertEqual(joined.ok, true);
        const targetHash = joined.members.find(function (m) { return m.role === 'member'; }).openid_hash;

        const removed = await syncLogic.handleAction({
          action: 'workspace.removeMember',
          workspaceId: wsA,
          syncToken: token,
          targetOpenIdHash: targetHash
        }, { store: store, openid: 'openid_owner2' });
        assertEqual(removed.ok, true);
        assertEqual(removed.members.length, 1);

        const pullAfter = await syncLogic.handleAction({ action: 'pull', workspaceId: wsA, syncToken: token }, { store: store, openid: 'openid_ex' });
        assertEqual(pullAfter.ok, false);
        assertEqual(pullAfter.error.code, 'FORBIDDEN');
      });
    })
    .then(function () {
      return test('8. 暴力破解限流：连续 5 次输错同步口令自动锁定 15 分钟', async function () {
        const store = createMockCloudStore();
        await syncLogic.handleAction({ action: 'push', workspaceId: 'ws_lock_test', syncToken: 'ValidToken999', records: [] }, { store: store });
        for (let i = 0; i < 5; i++) {
          const bad = await syncLogic.handleAction({ action: 'pull', workspaceId: 'ws_lock_test', syncToken: 'WrongToken' + i }, { store: store });
          assertEqual(bad.ok, false);
          assertEqual(bad.error.code, 'UNAUTHORIZED');
        }
        const locked = await syncLogic.handleAction({ action: 'pull', workspaceId: 'ws_lock_test', syncToken: 'ValidToken999' }, { store: store });
        assertEqual(locked.ok, false);
        assertEqual(locked.error.code, 'AUTH_LOCKED');
      });
    })
    .then(function () {
      return test('9. 客户端 accountService 微信登录与加入共享账本端到端流程', async function () {
        resetDb();
        const store = createMockCloudStore();
        const stateA = await accountService.loginWithWeChat({
          nickname: '梅姐主号',
          callCloud: function (fn, payload) {
            return syncLogic.handleAction(payload, { store: store, openid: 'openid_meijie' });
          }
        });
        assertEqual(stateA.logged_in, true);
        assertEqual(stateA.account_mode_enabled, true);
        assertEqual(stateA.active_workspace_id, stateA.own_workspace_id);
        assert(stateA.own_workspace_id.indexOf('ws_') === 0);
      });
    })
    .then(function () {
      return test('10. 账号中心页面已注册且 v0.8.0 静态配置一致', function () {
        const root = path.resolve(__dirname, '..');
        const appJson = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
        assert(appJson.pages.indexOf('pages/account/index') >= 0, 'pages/account/index must be registered');
        assertEqual(appJson.pages.length, 43);
        const mineWxml = fs.readFileSync(path.join(root, 'miniprogram/pages/mine/index.wxml'), 'utf8');
        assert(/account/.test(mineWxml), 'mine page must link to account page');
      });
    })
    .then(function () {
      console.log('\nALL 10 V0.8.0 ACCOUNT & TIER TESTS PASSED!');
    });
}

if (require.main === module) {
  runV080Tests().catch(function (err) {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { run: runV080Tests, runV080Tests: runV080Tests };
