const SERVICE_NAME = 'sublet-ledger-sync';
const SERVICE_VERSION = '0.8.0';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_RECORDS_PER_PUSH = 500;
const MAX_PAYLOAD_CHARS = 16 * 1024;
const MAX_FIELD_CHARS = 4000;
const DEFAULT_PULL_LIMIT = 500;
const MAX_PULL_LIMIT = 1000;
const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const WORKSPACE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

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
  return str.length;
}

function clampUpdatedAt(rawUpdatedAt) {
  const parsed = Date.parse(rawUpdatedAt);
  if (!isFinite(parsed)) return '';
  const maxAllowed = Date.now() + MAX_FUTURE_SKEW_MS;
  if (parsed > maxAllowed) {
    return new Date(maxAllowed).toISOString();
  }
  return String(rawUpdatedAt);
}

function jsonResponse(status, body, extraHeaders) {
  const headers = Object.assign(
    {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'Content-Type, X-Workspace-Id, X-Sync-Token',
      'access-control-allow-methods': 'GET, POST, OPTIONS'
    },
    extraHeaders || {}
  );
  return new Response(JSON.stringify(body), { status: status, headers: headers });
}

function errorResponse(status, code, message) {
  return jsonResponse(status, {
    ok: false,
    error: { code: code, message: message }
  });
}

function timingSafeEqual(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  const len = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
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
  const source = payload && typeof payload === 'object' ? payload : {};
  const clean = sanitizeValue(source, 0);
  const text = JSON.stringify(clean);
  if (utf8ByteLength(text) > MAX_PAYLOAD_CHARS) {
    throw new Error('单条账本记录过大，已拒绝写入');
  }
  return clean;
}

function readHeader(request, name) {
  return String(request.headers.get(name) || '').trim();
}

async function readJsonBody(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY_BYTES) {
    const err = new Error('请求体超过大小上限');
    err.status = 413;
    err.code = 'PAYLOAD_TOO_LARGE';
    throw err;
  }
  const text = await request.text();
  if (utf8ByteLength(text) > MAX_BODY_BYTES) {
    const err = new Error('请求体超过大小上限');
    err.status = 413;
    err.code = 'PAYLOAD_TOO_LARGE';
    throw err;
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (e) {
    const err = new Error('请求体不是有效 JSON');
    err.status = 400;
    err.code = 'INVALID_JSON';
    throw err;
  }
}

async function loadWorkspaceToken(env, workspaceId) {
  if (!env || !env.DB) return '';
  const row = await env.DB.prepare(
    'SELECT sync_token FROM workspaces WHERE workspace_id = ?'
  )
    .bind(workspaceId)
    .first();
  return row && row.sync_token ? String(row.sync_token) : '';
}

async function authorize(request, env) {
  const workspaceId = readHeader(request, 'X-Workspace-Id');
  const token = readHeader(request, 'X-Sync-Token');
  if (!workspaceId) {
    return { ok: false, response: errorResponse(401, 'UNAUTHORIZED', '缺少 X-Workspace-Id') };
  }
  if (!WORKSPACE_ID_RE.test(workspaceId)) {
    return { ok: false, response: errorResponse(400, 'INVALID_WORKSPACE', 'X-Workspace-Id 格式无效，仅允许字母、数字、点、横线和下划线（1-64位）') };
  }
  if (!token) {
    return { ok: false, response: errorResponse(401, 'UNAUTHORIZED', '缺少 X-Sync-Token') };
  }
  if (!env || !env.DB) {
    return { ok: false, response: errorResponse(500, 'DB_UNAVAILABLE', 'D1 数据库未绑定') };
  }
  const workspaceToken = await loadWorkspaceToken(env, workspaceId);
  const expected = workspaceToken || String((env && env.SYNC_TOKEN) || '');
  if (!expected || !timingSafeEqual(token, expected)) {
    return { ok: false, response: errorResponse(401, 'UNAUTHORIZED', '工作区或同步口令不正确') };
  }
  return { ok: true, workspaceId: workspaceId };
}

async function ensureWorkspace(env, workspaceId) {
  const now = nowIso();
  await env.DB.prepare(
    'INSERT INTO workspaces (workspace_id, display_name, sync_token, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET updated_at = excluded.updated_at'
  )
    .bind(workspaceId, '', '', now, now)
    .run();
}

async function handleHealth() {
  return jsonResponse(200, {
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    ts: nowIso()
  });
}

async function handlePush(request, env) {
  const auth = await authorize(request, env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody(request);
  const records = Array.isArray(body.records) ? body.records : null;
  if (!records) {
    return errorResponse(400, 'INVALID_BODY', 'records 必须是数组');
  }
  if (records.length > MAX_RECORDS_PER_PUSH) {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', '单次推送记录过多');
  }

  await ensureWorkspace(env, auth.workspaceId);
  const serverTime = nowIso();
  let accepted = 0;
  let skipped = 0;
  const pendingUpserts = [];

  for (let i = 0; i < records.length; i++) {
    const item = records[i] || {};
    const entityType = String(item.entity_type || '').trim();
    const entityId = String(item.entity_id || item.id || '').trim();
    const rawUpdatedAt = String(item.updated_at || (item.payload && item.payload.updated_at) || '').trim();
    if (!entityType || !ALLOWED_ENTITY_TYPES[entityType] || !entityId || !rawUpdatedAt) {
      skipped += 1;
      continue;
    }
    const updatedAt = clampUpdatedAt(rawUpdatedAt);
    if (!updatedAt) {
      skipped += 1;
      continue;
    }
    let payload;
    try {
      if (item.payload && typeof item.payload === 'object') {
        payload = sanitizePayload(item.payload);
      } else if (typeof item.payload_json === 'string') {
        payload = sanitizePayload(JSON.parse(item.payload_json));
      } else {
        payload = sanitizePayload({});
      }
    } catch (e) {
      skipped += 1;
      continue;
    }
    payload.id = entityId;
    payload.updated_at = updatedAt;
    payload.is_deleted = item.is_deleted === true || item.is_deleted === 1 || payload.is_deleted === true;
    if (!payload.created_at) payload.created_at = updatedAt;

    const existing = await env.DB.prepare(
      'SELECT updated_at FROM sync_records WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?'
    )
      .bind(auth.workspaceId, entityType, entityId)
      .first();

    if (existing && compareUpdatedAt(updatedAt, existing.updated_at) <= 0) {
      skipped += 1;
      continue;
    }

    const stmt = env.DB.prepare(
      'INSERT INTO sync_records (workspace_id, entity_type, entity_id, payload_json, updated_at, is_deleted, server_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(workspace_id, entity_type, entity_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at, is_deleted = excluded.is_deleted, server_updated_at = excluded.server_updated_at'
    ).bind(
      auth.workspaceId,
      entityType,
      entityId,
      JSON.stringify(payload),
      updatedAt,
      payload.is_deleted ? 1 : 0,
      serverTime
    );
    pendingUpserts.push(stmt);
    accepted += 1;
  }

  if (pendingUpserts.length > 0) {
    if (typeof env.DB.batch === 'function') {
      await env.DB.batch(pendingUpserts);
    } else {
      for (let j = 0; j < pendingUpserts.length; j++) {
        await pendingUpserts[j].run();
      }
    }
  }

  return jsonResponse(200, {
    ok: true,
    accepted: accepted,
    skipped: skipped,
    serverTime: serverTime
  });
}

async function handlePull(request, env) {
  const auth = await authorize(request, env);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const since = String(url.searchParams.get('since') || '').trim();
  const rawLimit = Number(url.searchParams.get('limit') || DEFAULT_PULL_LIMIT);
  const limit = Math.max(1, Math.min(MAX_PULL_LIMIT, isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : DEFAULT_PULL_LIMIT));
  const serverTime = nowIso();
  let result;
  if (since) {
    result = await env.DB.prepare(
      'SELECT entity_type, entity_id, payload_json, updated_at, is_deleted, server_updated_at FROM sync_records WHERE workspace_id = ? AND server_updated_at >= ? ORDER BY server_updated_at ASC LIMIT ?'
    )
      .bind(auth.workspaceId, since, limit + 1)
      .all();
  } else {
    result = await env.DB.prepare(
      'SELECT entity_type, entity_id, payload_json, updated_at, is_deleted, server_updated_at FROM sync_records WHERE workspace_id = ? ORDER BY server_updated_at ASC LIMIT ?'
    )
      .bind(auth.workspaceId, limit + 1)
      .all();
  }
  const allRows = (result && result.results) || [];
  const hasMore = allRows.length > limit;
  const rows = hasMore ? allRows.slice(0, limit) : allRows;
  const records = rows.map(function (row) {
    let payload = {};
    try {
      payload = JSON.parse(row.payload_json || '{}');
    } catch (e) {
      payload = {};
    }
    const clean = sanitizePayload(payload);
    return {
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      payload: clean,
      payload_json: JSON.stringify(clean),
      updated_at: row.updated_at,
      is_deleted: row.is_deleted === 1 || row.is_deleted === true,
      server_updated_at: row.server_updated_at
    };
  });
  const nextSince = hasMore && rows.length ? rows[rows.length - 1].server_updated_at : '';
  return jsonResponse(200, {
    ok: true,
    records: records,
    has_more: hasMore,
    next_since: nextSince,
    serverTime: serverTime
  });
}

async function handleRequest(request, env) {
  try {
    if (request.method === 'OPTIONS') {
      return jsonResponse(204, {});
    }
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return handleHealth();
    }
    if (request.method === 'POST' && url.pathname === '/api/v1/sync/push') {
      return handlePush(request, env);
    }
    if (request.method === 'GET' && url.pathname === '/api/v1/sync/pull') {
      return handlePull(request, env);
    }
    return errorResponse(404, 'NOT_FOUND', '接口不存在');
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    const code = err && err.code ? err.code : 'INTERNAL_ERROR';
    const message = err && err.message ? err.message : '服务器处理失败';
    return errorResponse(status, code, message);
  }
}

export {
  handleRequest,
  sanitizePayload,
  timingSafeEqual,
  compareUpdatedAt,
  clampUpdatedAt,
  ALLOWED_ENTITY_TYPES,
  MAX_BODY_BYTES
};

export default {
  fetch: handleRequest
};
