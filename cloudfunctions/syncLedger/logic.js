const crypto = require('crypto');

// v0.6.1：与 Gemini v0.5.1 cloud-worker/src/index.js 保持同等的安全与同步保证
const SERVICE_NAME = 'sublet-ledger-sync';
const SERVICE_VERSION = '0.8.0';
const MAX_RECORDS_PER_PUSH = 200;
const MAX_PAYLOAD_CHARS = 16 * 1024;
const MAX_FIELD_CHARS = 4000;
const MAX_EVENT_BYTES = 256 * 1024;
const PAGE_SIZE = 100; // 微信云数据库单次 get 上限 100
const DEFAULT_PULL_LIMIT = 100;
const MAX_PULL_LIMIT = 100;
const MAX_PULL_PAGES = 50;
const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const MIN_SYNC_TOKEN_LEN = 8;
const MAX_AUTH_FAILURES = 5;
const AUTH_LOCK_MS = 15 * 60 * 1000;
const TIER_MAX_MEMBERS = { free: 1, pro: 2, vip: 8 };
// 与 cloud-worker 完全一致
const WORKSPACE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

// 28 项实体白名单（与 cloud-worker 一致，v0.7.0 新增 4 张运营表）
const ALLOWED_ENTITY_TYPES = {
  properties: true,
  rooms: true,
  landlords: true,
  landlord_contracts: true,
  landlord_bills: true,
  tenants: true,
  tenant_contracts: true,
  tenant_bills: true,
  payments: true,
  meter_readings: true,
  moveout_settlements: true,
  payable_contracts: true,
  payable_bills: true,
  payable_payment_records: true,
  receivable_contracts: true,
  receivable_bills: true,
  receivable_bill_items: true,
  payment_records: true,
  contract_fixed_fees: true,
  meters: true,
  utility_allocations: true,
  utility_allocation_items: true,
  move_out_settlements: true,
  move_out_settlement_items: true,
  maintenance_tickets: true,
  misc_expenses: true,
  prospect_leads: true,
  inspection_checklists: true
};

const PHOTO_KEYS = {
  photo_path: true,
  photo_paths: true,
  receipt_photo_path: true,
  image_data: true,
  local_path: true,
  photo_attachment_ids: true,
  file_base64: true,
  binary: true
};

function nowIso() {
  return new Date().toISOString();
}

function utf8ByteLength(text) {
  const str = String(text || '');
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  if (typeof Buffer !== 'undefined' && Buffer.byteLength) {
    return Buffer.byteLength(str, 'utf8');
  }
  return str.length;
}

function clampUpdatedAt(rawUpdatedAt, nowMs) {
  const parsed = Date.parse(rawUpdatedAt);
  if (!isFinite(parsed)) return '';
  const now = nowMs == null ? Date.now() : nowMs;
  if (parsed > now + MAX_FUTURE_SKEW_MS) {
    // 超过服务器时间 24 小时以上的未来时间戳，钳位到服务器当前时间，防止 LWW 永久污染
    return new Date(now).toISOString();
  }
  return String(rawUpdatedAt);
}

function fail(code, message) {
  return { ok: false, error: { code: code, message: message } };
}

function isSafeWorkspaceId(value) {
  return WORKSPACE_ID_RE.test(String(value || ''));
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function timingSafeEqualHex(leftHex, rightHex) {
  const left = Buffer.from(String(leftHex || ''), 'utf8');
  const right = Buffer.from(String(rightHex || ''), 'utf8');
  if (left.length !== right.length) {
    const dummy = Buffer.alloc(left.length || 1);
    crypto.timingSafeEqual(dummy, dummy);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function tokensMatch(token, expectedHash) {
  if (!token || !expectedHash) return false;
  return timingSafeEqualHex(hashToken(token), expectedHash);
}

function hashOpenId(openid) {
  const raw = String(openid || '').trim();
  if (!raw) return '';
  return crypto.createHash('sha256').update('wx-openid:' + raw, 'utf8').digest('hex').slice(0, 32);
}

function resolveAccountTier(account, nowMs) {
  const raw = account && account.tier ? String(account.tier) : 'free';
  if (!TIER_MAX_MEMBERS[raw] || raw === 'free') return 'free';
  if (account && account.expires_at) {
    const expMs = Date.parse(String(account.expires_at));
    const cur = nowMs == null ? Date.now() : nowMs;
    if (isFinite(expMs) && expMs < cur) return 'free';
  }
  return raw;
}

function getTierMaxMembers(tierId) {
  return TIER_MAX_MEMBERS[tierId] || 1;
}

function isMemberOfWorkspace(workspace, openidHash) {
  if (!workspace || !openidHash) return false;
  if (workspace.owner_openid_hash && workspace.owner_openid_hash === openidHash) return true;
  const members = Array.isArray(workspace.members) ? workspace.members : [];
  return members.some(function (m) {
    return m && m.openid_hash === openidHash;
  });
}

function sanitizeMemberList(workspace) {
  const members = Array.isArray(workspace && workspace.members) ? workspace.members : [];
  return members.map(function (m) {
    return {
      openid_hash: String(m.openid_hash || ''),
      nickname: String(m.nickname || (m.role === 'owner' ? '主房东' : '共享成员')).slice(0, 24),
      role: m.role === 'owner' ? 'owner' : 'member',
      joined_at: String(m.joined_at || '')
    };
  });
}

function compareUpdatedAt(left, right) {
  const a = Date.parse(left);
  const b = Date.parse(right);
  if (isFinite(a) && isFinite(b)) {
    if (a > b) return 1;
    if (a < b) return -1;
    return 0;
  }
  const sa = String(left || '');
  const sb = String(right || '');
  if (sa > sb) return 1;
  if (sa < sb) return -1;
  return 0;
}

function looksLikeBinary(value) {
  if (typeof value !== 'string') return false;
  if (value.indexOf('data:image/') === 0) return true;
  if (value.length > MAX_FIELD_CHARS && /^[A-Za-z0-9+/=\s]+$/.test(value.slice(0, 80))) return true;
  return false;
}

function sanitizeValue(value, depth) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (looksLikeBinary(value)) return '';
    return value.length > MAX_FIELD_CHARS ? value.slice(0, MAX_FIELD_CHARS) : value;
  }
  if (Array.isArray(value)) {
    if (depth >= 4) return [];
    return value.slice(0, 100).map(function (item) {
      return sanitizeValue(item, depth + 1);
    });
  }
  if (typeof value === 'object') {
    if (depth >= 4) return {};
    const next = {};
    Object.keys(value).forEach(function (key) {
      if (PHOTO_KEYS[key]) return;
      next[key] = sanitizeValue(value[key], depth + 1);
    });
    return next;
  }
  return String(value);
}

function sanitizePayload(payload) {
  let source = payload;
  if (typeof payload === 'string') {
    try {
      source = JSON.parse(payload);
    } catch (e) {
      source = {};
    }
  }
  const clean = sanitizeValue(source && typeof source === 'object' ? source : {}, 0);
  const text = JSON.stringify(clean);
  if (utf8ByteLength(text) > MAX_PAYLOAD_CHARS) {
    throw new Error('单条账本记录过大，已拒绝写入');
  }
  return clean;
}

function eventTooLarge(event) {
  try {
    return utf8ByteLength(JSON.stringify(event || {})) > MAX_EVENT_BYTES;
  } catch (e) {
    return true;
  }
}

function normalizeRecord(item) {
  const source = item || {};
  const tableName = String(source.table_name || source.entity_type || '').trim();
  const recordId = String(source.record_id || source.entity_id || source.id || '').trim();
  const updatedAt = String(source.updated_at || (source.payload && source.payload.updated_at) || '').trim();
  let payload = source.payload;
  if (!payload && source.payload_json) payload = source.payload_json;
  return {
    table_name: tableName,
    record_id: recordId,
    updated_at: updatedAt,
    is_deleted: source.is_deleted === true || source.is_deleted === 1,
    payload: payload
  };
}

async function authorize(store, event, envToken, options) {
  const opts = options || {};
  const workspaceId = String((event && (event.workspaceId || event.workspace_id)) || '').trim();
  const syncToken = String((event && (event.syncToken || event.sync_token)) || '').trim();
  const openidHash = opts.openid ? hashOpenId(opts.openid) : '';
  if (!workspaceId) {
    return { ok: false, result: fail('UNAUTHORIZED', '缺少工作区 ID') };
  }
  if (!isSafeWorkspaceId(workspaceId)) {
    return { ok: false, result: fail('INVALID_WORKSPACE', '工作区 ID 只能包含字母、数字、点、下划线和短横线（1-64 位）') };
  }
  if (!syncToken) {
    return { ok: false, result: fail('UNAUTHORIZED', '缺少同步口令') };
  }
  if (envToken) {
    if (!tokensMatch(syncToken, hashToken(envToken))) {
      return { ok: false, result: fail('UNAUTHORIZED', '同步口令不正确') };
    }
    return { ok: true, workspaceId: workspaceId, syncToken: syncToken, openidHash: openidHash };
  }
  const workspace = await store.getWorkspace(workspaceId);
  if (!workspace) {
    if (opts.allowCreate) {
      if (syncToken.length < MIN_SYNC_TOKEN_LEN) {
        return { ok: false, result: fail('UNAUTHORIZED', '首次同步请设置至少 ' + MIN_SYNC_TOKEN_LEN + ' 位同步口令') };
      }
      return { ok: true, workspaceId: workspaceId, syncToken: syncToken, create: true, openidHash: openidHash };
    }
    return { ok: false, result: fail('UNAUTHORIZED', '工作区尚未开通，请先成功同步一次') };
  }
  // v0.8.0 暴力破解限流：连续 5 次口令错误锁定 15 分钟
  const nowMs = Date.now();
  if (workspace.auth_locked_until) {
    const lockUntil = Date.parse(String(workspace.auth_locked_until));
    if (isFinite(lockUntil) && lockUntil > nowMs) {
      return { ok: false, result: fail('AUTH_LOCKED', '口令连续输错次数过多，已锁定 15 分钟，请稍后再试') };
    }
  }
  if (!tokensMatch(syncToken, workspace.tokenHash)) {
    if (typeof store.updateWorkspace === 'function') {
      const fails = (Number(workspace.failed_auth_count) || 0) + 1;
      const patch = { failed_auth_count: fails, updated_at: nowIso() };
      if (fails >= MAX_AUTH_FAILURES) {
        patch.auth_locked_until = new Date(nowMs + AUTH_LOCK_MS).toISOString();
      }
      try { await store.updateWorkspace(workspaceId, patch); } catch (e) {}
    }
    return { ok: false, result: fail('UNAUTHORIZED', '同步口令不正确') };
  }
  if ((Number(workspace.failed_auth_count) || 0) > 0 && typeof store.updateWorkspace === 'function') {
    try {
      await store.updateWorkspace(workspaceId, { failed_auth_count: 0, auth_locked_until: '', updated_at: nowIso() });
    } catch (e) {}
  }
  // v0.8.0 OpenID 账本强隔离：若工作区已绑定房东 OpenID，则仅授权成员可读写
  if (!opts.skipMemberCheck && openidHash && workspace.owner_openid_hash) {
    if (!isMemberOfWorkspace(workspace, openidHash)) {
      return {
        ok: false,
        result: fail('FORBIDDEN', '该账本已开启房东账号隔离，请先在「房东账号与会员方案」加入家人共享账本')
      };
    }
  }
  return { ok: true, workspaceId: workspaceId, syncToken: syncToken, workspace: workspace, openidHash: openidHash };
}

async function handleHealth() {
  return {
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    provider: 'wxcloud',
    ts: nowIso()
  };
}

async function handlePush(store, event, envToken, openid) {
  if (eventTooLarge(event)) return fail('PAYLOAD_TOO_LARGE', '请求体超过大小上限');
  const auth = await authorize(store, event, envToken, { allowCreate: true, openid: openid });
  if (!auth.ok) return auth.result;
  const records = Array.isArray(event.records) ? event.records : null;
  if (!records) return fail('INVALID_BODY', 'records 必须是数组');
  if (records.length > MAX_RECORDS_PER_PUSH) return fail('PAYLOAD_TOO_LARGE', '单次推送记录过多');

  if (auth.create) {
    const createdAt = nowIso();
    const extra = auth.openidHash
      ? {
          owner_openid_hash: auth.openidHash,
          members: [{ openid_hash: auth.openidHash, nickname: String(event.nickname || '主房东').slice(0, 24), role: 'owner', joined_at: createdAt }]
        }
      : undefined;
    await store.lockWorkspace(auth.workspaceId, hashToken(auth.syncToken), createdAt, extra);
  }

  const nowMs = Date.now();
  const serverTime = new Date(nowMs).toISOString();
  let accepted = 0;
  let skipped = 0;
  const prepared = [];
  for (let i = 0; i < records.length; i++) {
    const item = normalizeRecord(records[i]);
    if (!item.table_name || !ALLOWED_ENTITY_TYPES[item.table_name] || !item.record_id || !item.updated_at) {
      skipped += 1;
      continue;
    }
    const updatedAt = clampUpdatedAt(item.updated_at, nowMs);
    if (!updatedAt) {
      skipped += 1;
      continue;
    }
    let payload;
    try {
      payload = sanitizePayload(item.payload || {});
    } catch (e) {
      skipped += 1;
      continue;
    }
    payload.id = item.record_id;
    payload.updated_at = updatedAt;
    payload.is_deleted = item.is_deleted || payload.is_deleted === true;
    if (!payload.created_at) payload.created_at = updatedAt;
    prepared.push({
      table_name: item.table_name,
      record_id: item.record_id,
      updated_at: updatedAt,
      is_deleted: payload.is_deleted === true,
      payload_json: JSON.stringify(payload)
    });
  }

  let existingMap = null;
  if (prepared.length && typeof store.batchGetRecords === 'function') {
    existingMap = await store.batchGetRecords(auth.workspaceId, prepared);
  }

  const toWrite = [];
  for (let i = 0; i < prepared.length; i++) {
    const rec = prepared[i];
    const key = rec.table_name + '\0' + rec.record_id;
    const existing = existingMap
      ? existingMap[key] || null
      : await store.getRecord(auth.workspaceId, rec.table_name, rec.record_id);
    if (existing && compareUpdatedAt(rec.updated_at, existing.updated_at) <= 0) {
      skipped += 1;
      continue;
    }
    toWrite.push({
      row: {
        workspace_id: auth.workspaceId,
        table_name: rec.table_name,
        record_id: rec.record_id,
        updated_at: rec.updated_at,
        is_deleted: rec.is_deleted,
        payload_json: rec.payload_json,
        server_updated_at: serverTime
      },
      existingId: existing && existing._id ? existing._id : ''
    });
  }

  const WRITE_CONCURRENCY = 10;
  for (let i = 0; i < toWrite.length; i += WRITE_CONCURRENCY) {
    const wave = toWrite.slice(i, i + WRITE_CONCURRENCY);
    await Promise.all(wave.map(function (entry) {
      return store.upsertRecord(entry.row, entry.existingId);
    }));
    accepted += wave.length;
  }
  return { ok: true, accepted: accepted, skipped: skipped, serverTime: serverTime };
}

function rowKey(row) {
  return String(row.server_updated_at || row.updated_at || '') + '|' + String(row.table_name || '') + '|' + String(row.record_id || '');
}

function sortRows(rows) {
  return rows.slice().sort(function (a, b) {
    const ka = rowKey(a);
    const kb = rowKey(b);
    if (ka < kb) return -1;
    if (ka > kb) return 1;
    return 0;
  });
}

// 分页拉取：server_updated_at >= since（边界记录不漏），配合 skip 偏移；
// 返回本页 rows 以及是否还有更多。
async function pullPage(store, workspaceId, since, skip, limit) {
  const collected = [];
  let offset = skip;
  let exhausted = false;
  while (collected.length < limit + 1 && !exhausted) {
    const want = Math.min(PAGE_SIZE, limit + 1 - collected.length);
    const batch = (await store.listRecords(workspaceId, since, offset, want)) || [];
    for (let i = 0; i < batch.length; i++) collected.push(batch[i]);
    offset += batch.length;
    if (batch.length < want) exhausted = true;
  }
  const sorted = sortRows(collected);
  const hasMore = sorted.length > limit;
  return { rows: hasMore ? sorted.slice(0, limit) : sorted, hasMore: hasMore };
}

async function handlePull(store, event, envToken, openid) {
  const auth = await authorize(store, event, envToken, { allowCreate: false, openid: openid });
  if (!auth.ok) return auth.result;
  const since = String((event && event.since) || '').trim();
  const rawSkip = Number(event && event.skip);
  const skip = isFinite(rawSkip) && rawSkip > 0 ? Math.floor(rawSkip) : 0;
  const rawLimit = Number(event && event.limit);
  const limit = Math.max(1, Math.min(MAX_PULL_LIMIT, isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : DEFAULT_PULL_LIMIT));
  const serverTime = nowIso();
  const page = await pullPage(store, auth.workspaceId, since, skip, limit);
  const records = page.rows.map(function (row) {
    let payload = {};
    try {
      payload = sanitizePayload(row.payload_json || '{}');
    } catch (e) {
      payload = {};
    }
    return {
      entity_type: row.table_name,
      entity_id: row.record_id,
      table_name: row.table_name,
      record_id: row.record_id,
      payload: payload,
      payload_json: JSON.stringify(payload),
      updated_at: row.updated_at,
      is_deleted: row.is_deleted === true || row.is_deleted === 1,
      server_updated_at: row.server_updated_at || row.updated_at
    };
  });
  // 同一批推送的记录 server_updated_at 相同：next_since 取本页最后一条的时间戳（下一页用 >= 查询，
  // 边界记录不会漏），next_skip 表示该时间戳已返回的条数，用于跳过重复的边界记录并避免死循环。
  let nextSkip = 0;
  let nextSince = '';
  if (page.hasMore && records.length) {
    nextSince = String(records[records.length - 1].server_updated_at || '');
    let sameTs = 0;
    for (let i = records.length - 1; i >= 0; i--) {
      if (String(records[i].server_updated_at || '') === nextSince) sameTs += 1;
      else break;
    }
    nextSkip = (since && nextSince === since ? skip : 0) + sameTs;
  }
  return {
    ok: true,
    records: records,
    has_more: page.hasMore,
    next_since: nextSince,
    next_skip: nextSkip,
    serverTime: serverTime
  };
}


async function handleAccountLogin(store, event, openid) {
  const openidHash = hashOpenId(openid);
  if (!openidHash) {
    return fail('NO_OPENID', '无法获取微信身份，请在微信小程序云开发环境中登录');
  }
  const now = nowIso();
  const nickname = String((event && event.nickname) || '房东本人').trim().slice(0, 24) || '房东本人';
  const ownWorkspaceId = 'ws_' + openidHash.slice(0, 12);
  let account = typeof store.getAccount === 'function' ? await store.getAccount(openidHash) : null;
  if (!account) {
    account = {
      openid_hash: openidHash,
      nickname: nickname,
      tier: 'free',
      expires_at: '',
      own_workspace_id: ownWorkspaceId,
      created_at: now,
      updated_at: now
    };
    if (typeof store.upsertAccount === 'function') {
      account = await store.upsertAccount(openidHash, account);
    }
  } else if (event && event.nickname && event.nickname !== account.nickname && typeof store.upsertAccount === 'function') {
    account = await store.upsertAccount(openidHash, Object.assign({}, account, { nickname: nickname, updated_at: now }));
  }
  const effectiveTier = resolveAccountTier(account, Date.now());
  const ownWs = await store.getWorkspace(account.own_workspace_id || ownWorkspaceId);
  return {
    ok: true,
    account: {
      openid_hash: openidHash,
      nickname: account.nickname || nickname,
      tier: effectiveTier,
      raw_tier: account.tier || 'free',
      expires_at: account.expires_at || '',
      own_workspace_id: account.own_workspace_id || ownWorkspaceId,
      max_members: getTierMaxMembers(effectiveTier),
      role: 'owner'
    },
    members: ownWs ? sanitizeMemberList(ownWs) : []
  };
}

async function handleWorkspaceJoin(store, event, envToken, openid) {
  const openidHash = hashOpenId(openid);
  if (!openidHash) return fail('NO_OPENID', '无法获取微信身份，无法加入共享账本');
  const auth = await authorize(store, event, envToken, { allowCreate: false, openid: openid, skipMemberCheck: true });
  if (!auth.ok) return auth.result;
  const workspace = auth.workspace;
  if (!workspace) return fail('NOT_FOUND', '目标共享账本不存在');
  const now = nowIso();
  const nickname = String((event && event.nickname) || '家人成员').trim().slice(0, 24) || '家人成员';
  const members = Array.isArray(workspace.members) ? workspace.members.slice() : [];
  if (isMemberOfWorkspace(workspace, openidHash)) {
    return {
      ok: true,
      workspace_id: auth.workspaceId,
      role: workspace.owner_openid_hash === openidHash ? 'owner' : 'member',
      members: sanitizeMemberList(workspace)
    };
  }
  // 检查主房东账号方案的共享人数上限（普通版 1 人 / 专业版 2 人 / VIP 8 人）
  let ownerTier = 'free';
  if (workspace.owner_openid_hash && typeof store.getAccount === 'function') {
    const ownerAcc = await store.getAccount(workspace.owner_openid_hash);
    ownerTier = resolveAccountTier(ownerAcc, Date.now());
  }
  const maxMembers = getTierMaxMembers(ownerTier);
  if (members.length >= maxMembers) {
    return fail(
      'MEMBER_LIMIT_REACHED',
      '该账本主房东当前方案最多支持 ' + maxMembers + ' 人共享（当前已有 ' + members.length + ' 人），请主房东升级至专业版或 VIP 旗舰版'
    );
  }
  members.push({ openid_hash: openidHash, nickname: nickname, role: 'member', joined_at: now });
  if (typeof store.updateWorkspace === 'function') {
    await store.updateWorkspace(auth.workspaceId, { members: members, updated_at: now });
  }
  return {
    ok: true,
    workspace_id: auth.workspaceId,
    role: 'member',
    owner_tier: ownerTier,
    max_members: maxMembers,
    members: sanitizeMemberList({ members: members })
  };
}

async function handleWorkspaceMembers(store, event, envToken, openid) {
  const auth = await authorize(store, event, envToken, { allowCreate: false, openid: openid });
  if (!auth.ok) return auth.result;
  const workspace = auth.workspace;
  let ownerTier = 'free';
  if (workspace && workspace.owner_openid_hash && typeof store.getAccount === 'function') {
    const ownerAcc = await store.getAccount(workspace.owner_openid_hash);
    ownerTier = resolveAccountTier(ownerAcc, Date.now());
  }
  return {
    ok: true,
    workspace_id: auth.workspaceId,
    owner_tier: ownerTier,
    max_members: getTierMaxMembers(ownerTier),
    members: sanitizeMemberList(workspace)
  };
}

async function handleWorkspaceRemoveMember(store, event, envToken, openid) {
  const openidHash = hashOpenId(openid);
  if (!openidHash) return fail('NO_OPENID', '无法获取微信身份');
  const auth = await authorize(store, event, envToken, { allowCreate: false, openid: openid });
  if (!auth.ok) return auth.result;
  const workspace = auth.workspace;
  if (!workspace || workspace.owner_openid_hash !== openidHash) {
    return fail('FORBIDDEN', '只有主房东可以移除共享成员');
  }
  const target = String((event && event.targetOpenIdHash) || '').trim();
  if (!target) return fail('INVALID_BODY', '缺少要移除的成员标识');
  if (target === openidHash) return fail('INVALID_BODY', '不能移除主房东本人');
  const nextMembers = (Array.isArray(workspace.members) ? workspace.members : []).filter(function (m) {
    return m && m.openid_hash !== target;
  });
  if (typeof store.updateWorkspace === 'function') {
    await store.updateWorkspace(auth.workspaceId, { members: nextMembers, updated_at: nowIso() });
  }
  return {
    ok: true,
    workspace_id: auth.workspaceId,
    members: sanitizeMemberList({ members: nextMembers })
  };
}

async function handleAction(event, deps) {
  const action = String((event && event.action) || '').trim();
  const store = deps && deps.store;
  const envToken = (deps && deps.envToken) || '';
  const openid = (deps && deps.openid) || '';
  if (action === 'health') return handleHealth();
  if (!store) return fail('STORE_UNAVAILABLE', '云数据库未就绪');
  if (action === 'push') return handlePush(store, event || {}, envToken, openid);
  if (action === 'pull') return handlePull(store, event || {}, envToken, openid);
  if (action === 'account.login') return handleAccountLogin(store, event || {}, openid);
  if (action === 'workspace.join') return handleWorkspaceJoin(store, event || {}, envToken, openid);
  if (action === 'workspace.members') return handleWorkspaceMembers(store, event || {}, envToken, openid);
  if (action === 'workspace.removeMember') return handleWorkspaceRemoveMember(store, event || {}, envToken, openid);
  return fail('INVALID_ACTION', '不支持的 action');
}

module.exports = {
  SERVICE_NAME,
  SERVICE_VERSION,
  PAGE_SIZE,
  MAX_PULL_PAGES,
  MAX_RECORDS_PER_PUSH,
  ALLOWED_ENTITY_TYPES,
  WORKSPACE_ID_RE,
  isSafeWorkspaceId,
  hashToken,
  hashOpenId,
  resolveAccountTier,
  getTierMaxMembers,
  TIER_MAX_MEMBERS,
  MAX_AUTH_FAILURES,
  tokensMatch,
  sanitizePayload,
  compareUpdatedAt,
  clampUpdatedAt,
  utf8ByteLength,
  handleAction,
  handleHealth,
  handlePush,
  handlePull
};
