const db = require('../storage/db');
const settingsService = require('./settingsService');
const {
  getTierConfig,
  listTierConfigs,
  resolveEffectiveTier,
  isTierExpired,
  checkQuota,
  hasFeature,
  maskOpenId
} = require('../domain/accountTier');

function countActivePropertiesAndRooms() {
  const props = db.list('properties').filter(function (p) {
    return p.status !== 'archived';
  });
  const rooms = db.list('rooms');
  return {
    property_count: props.length,
    room_count: rooms.length
  };
}

function getAccountState(nowIso) {
  const s = settingsService.getSettings();
  const rawTier = s.account_tier || 'free';
  const expired = rawTier !== 'free' && isTierExpired(s.account_expires_at, nowIso);
  const effectiveTier = resolveEffectiveTier(
    { tier: rawTier, expires_at: s.account_expires_at },
    nowIso
  );
  const tierConfig = getTierConfig(effectiveTier);
  const counts = countActivePropertiesAndRooms();
  const members = Array.isArray(s.account_members) ? s.account_members : [];
  const memberCount = members.length || 1;
  return {
    account_mode_enabled: !!s.account_mode_enabled,
    logged_in: !!s.account_logged_in,
    openid_hash: s.account_openid_hash || '',
    masked_id: maskOpenId(s.account_openid_hash || ''),
    nickname: s.account_nickname || '房东本人',
    raw_tier: rawTier,
    effective_tier: effectiveTier,
    expired: expired,
    expires_at: s.account_expires_at || '',
    role: s.account_role || 'owner',
    own_workspace_id: s.account_own_workspace_id || '',
    active_workspace_id: s.sync_workspace_id || '',
    members: members,
    member_count: memberCount,
    property_count: counts.property_count,
    room_count: counts.room_count,
    tier_config: tierConfig,
    all_tiers: listTierConfigs()
  };
}

function setAccountModeEnabled(enabled) {
  settingsService.saveSettings({ account_mode_enabled: !!enabled });
  return getAccountState();
}

function switchLocalDemoTier(tierId, expiresAt) {
  const cfg = getTierConfig(tierId);
  settingsService.saveSettings({
    account_mode_enabled: true,
    account_tier: cfg.id,
    account_expires_at: expiresAt !== undefined ? String(expiresAt || '') : ''
  });
  return getAccountState();
}

function defaultCallCloud(functionName, payload) {
  return new Promise(function (resolve, reject) {
    if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      reject(new Error('当前环境未开启微信云开发，请先在微信开发者工具开通云环境'));
      return;
    }
    wx.cloud.callFunction({
      name: functionName || 'syncLedger',
      data: payload,
      success: function (res) {
        resolve((res && res.result) || { ok: false, error: { code: 'EMPTY', message: '云函数无返回' } });
      },
      fail: function (err) {
        reject(new Error((err && (err.errMsg || err.message)) || '调用云函数失败'));
      }
    });
  });
}

function loginWithWeChat(options) {
  const opts = options || {};
  const s = settingsService.getSettings();
  const fnName = s.wxCloudFunctionName || 'syncLedger';
  const caller = opts.callCloud || defaultCallCloud;
  const nickname = String(opts.nickname || s.account_nickname || '房东本人').trim().slice(0, 24);
  return Promise.resolve()
    .then(function () {
      return caller(fnName, { action: 'account.login', nickname: nickname });
    })
    .then(function (res) {
      if (!res || !res.ok || !res.account) {
        const msg = (res && res.error && res.error.message) || '微信账号登录失败';
        throw new Error(msg);
      }
      const acc = res.account;
      const patch = {
        account_mode_enabled: true,
        account_logged_in: true,
        account_openid_hash: acc.openid_hash || '',
        account_nickname: acc.nickname || nickname,
        account_tier: acc.tier || 'free',
        account_expires_at: acc.expires_at || '',
        account_own_workspace_id: acc.own_workspace_id || '',
        account_role: acc.role || 'owner',
        account_members: Array.isArray(res.members) ? res.members : []
      };
      // 如果当前还是默认 demo 工作区或为空，自动切到该房东的专属隔离工作区
      if (!s.sync_workspace_id || s.sync_workspace_id === 'demo-family-space') {
        if (acc.own_workspace_id) {
          patch.sync_workspace_id = acc.own_workspace_id;
          patch.workspaceId = acc.own_workspace_id;
        }
      }
      settingsService.saveSettings(patch);
      return getAccountState();
    });
}

function joinFamilyWorkspace(workspaceId, syncToken, options) {
  const opts = options || {};
  const wsId = String(workspaceId || '').trim();
  const token = String(syncToken || '').trim();
  if (!wsId) return Promise.reject(new Error('请填写要加入的共享工作区 ID'));
  if (token.length < 8) return Promise.reject(new Error('共享同步口令至少 8 位'));
  const s = settingsService.getSettings();
  const fnName = s.wxCloudFunctionName || 'syncLedger';
  const caller = opts.callCloud || defaultCallCloud;
  const nickname = String(opts.nickname || s.account_nickname || '家人成员').trim().slice(0, 24);
  return Promise.resolve()
    .then(function () {
      return caller(fnName, {
        action: 'workspace.join',
        workspaceId: wsId,
        syncToken: token,
        nickname: nickname
      });
    })
    .then(function (res) {
      if (!res || !res.ok) {
        const msg = (res && res.error && res.error.message) || '加入共享账本失败';
        throw new Error(msg);
      }
      settingsService.saveSettings({
        account_mode_enabled: true,
        account_logged_in: true,
        account_role: res.role || 'member',
        account_members: Array.isArray(res.members) ? res.members : [],
        sync_workspace_id: wsId,
        workspaceId: wsId,
        sync_token: token,
        token: token,
        sync_last_at: ''
      });
      return {
        state: getAccountState(),
        workspace_id: wsId,
        members: Array.isArray(res.members) ? res.members : []
      };
    });
}

function fetchWorkspaceMembers(options) {
  const opts = options || {};
  const s = settingsService.getSettings();
  const wsId = String(opts.workspaceId || s.sync_workspace_id || '').trim();
  const token = String(opts.syncToken || s.sync_token || '').trim();
  if (!wsId || !token) return Promise.reject(new Error('请先在云同步设置中配置工作区 ID 和口令'));
  const fnName = s.wxCloudFunctionName || 'syncLedger';
  const caller = opts.callCloud || defaultCallCloud;
  return Promise.resolve()
    .then(function () {
      return caller(fnName, {
        action: 'workspace.members',
        workspaceId: wsId,
        syncToken: token
      });
    })
    .then(function (res) {
      if (!res || !res.ok) {
        throw new Error((res && res.error && res.error.message) || '获取成员列表失败');
      }
      const members = Array.isArray(res.members) ? res.members : [];
      settingsService.saveSettings({ account_members: members });
      return { members: members, owner_tier: res.owner_tier || 'free', max_members: res.max_members || 1 };
    });
}

function removeWorkspaceMember(targetOpenIdHash, options) {
  const opts = options || {};
  const s = settingsService.getSettings();
  const wsId = String(opts.workspaceId || s.sync_workspace_id || '').trim();
  const token = String(opts.syncToken || s.sync_token || '').trim();
  if (!wsId || !token) return Promise.reject(new Error('缺少工作区 ID 或同步口令'));
  if (!targetOpenIdHash) return Promise.reject(new Error('缺少要移除的成员标识'));
  const fnName = s.wxCloudFunctionName || 'syncLedger';
  const caller = opts.callCloud || defaultCallCloud;
  return Promise.resolve()
    .then(function () {
      return caller(fnName, {
        action: 'workspace.removeMember',
        workspaceId: wsId,
        syncToken: token,
        targetOpenIdHash: targetOpenIdHash
      });
    })
    .then(function (res) {
      if (!res || !res.ok) {
        throw new Error((res && res.error && res.error.message) || '移除成员失败');
      }
      const members = Array.isArray(res.members) ? res.members : [];
      settingsService.saveSettings({ account_members: members });
      return { members: members };
    });
}

function assertCanAddProperty(nowIso) {
  const state = getAccountState(nowIso);
  if (!state.account_mode_enabled) return { allowed: true, bypassed: true };
  const res = checkQuota(state.effective_tier, 'properties', state.property_count);
  if (!res.allowed) throw new Error(res.message);
  return res;
}

function assertCanAddRoom(nowIso) {
  const state = getAccountState(nowIso);
  if (!state.account_mode_enabled) return { allowed: true, bypassed: true };
  const res = checkQuota(state.effective_tier, 'rooms', state.room_count);
  if (!res.allowed) throw new Error(res.message);
  return res;
}

function checkFeatureAccess(featureKey, nowIso) {
  const state = getAccountState(nowIso);
  if (!state.account_mode_enabled) return { allowed: true, bypassed: true, tier: state.effective_tier };
  return hasFeature(state.effective_tier, featureKey);
}

function assertFeature(featureKey, nowIso) {
  const res = checkFeatureAccess(featureKey, nowIso);
  if (!res.allowed) throw new Error(res.message);
  return res;
}

module.exports = {
  getAccountState,
  setAccountModeEnabled,
  switchLocalDemoTier,
  loginWithWeChat,
  joinFamilyWorkspace,
  fetchWorkspaceMembers,
  removeWorkspaceMember,
  assertCanAddProperty,
  assertCanAddRoom,
  checkFeatureAccess,
  assertFeature
};
