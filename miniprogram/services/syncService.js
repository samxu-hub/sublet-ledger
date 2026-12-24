const PULL_OVERLAP_MS = 5 * 60 * 1000;

function rewindCursor(isoStr, overlapMs) {
  if (!isoStr) return '';
  const ms = Date.parse(String(isoStr));
  if (!isFinite(ms)) return String(isoStr);
  const back = overlapMs === undefined ? PULL_OVERLAP_MS : overlapMs;
  return new Date(Math.max(0, ms - back)).toISOString();
}

const db = require('../storage/db');
const settingsService = require('./settingsService');
const {
  SYNC_COLLECTIONS,
  sanitizeRecordForCloud,
  mergeEntityLists,
  selectEndpointPlan,
  resolveCollection
} = require('../domain/syncEngine');

const HEALTH_TIMEOUT_MS = 2500;
const SYNC_TIMEOUT_MS = 8000;
const PUSH_MAX_RECORDS = 150;
const PUSH_MAX_BYTES = 160 * 1024;
const WX_PUSH_MAX_RECORDS = 50;
const WX_PUSH_MAX_BYTES = 120 * 1024;
const MAX_PULL_PAGES = 50;

function nowMs() {
  return Date.now();
}

function utf8ByteLength(str) {
  const text = String(str || '');
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined' && Buffer.byteLength) {
    return Buffer.byteLength(text, 'utf8');
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdfff) { bytes += 4; i += 1; }
    else bytes += 3;
  }
  return bytes;
}

function chunkRecords(records, maxRecords, maxBytes) {
  const limitCount = maxRecords || PUSH_MAX_RECORDS;
  const limitBytes = maxBytes || PUSH_MAX_BYTES;
  const list = Array.isArray(records) ? records : [];
  if (!list.length) return [[]];
  const chunks = [];
  let current = [];
  let currentBytes = 16; // {"records":[]}

  list.forEach(function (rec) {
    const itemBytes = utf8ByteLength(JSON.stringify(rec)) + 1;
    if (current.length > 0 && (current.length >= limitCount || currentBytes + itemBytes > limitBytes)) {
      chunks.push(current);
      current = [];
      currentBytes = 16;
    }
    current.push(rec);
    currentBytes += itemBytes;
  });

  if (current.length) chunks.push(current);
  return chunks;
}

function wxRequest(options) {
  return new Promise(function (resolve, reject) {
    if (typeof wx === 'undefined' || !wx.request) {
      reject(new Error('当前环境不能发起网络请求'));
      return;
    }
    wx.request({
      url: options.url,
      method: options.method || 'GET',
      header: options.headers || {},
      data: options.body,
      timeout: options.timeout || SYNC_TIMEOUT_MS,
      success: function (res) {
        resolve({
          status: res.statusCode,
          data: res.data,
          elapsed_ms: options._elapsed_ms
        });
      },
      fail: function (err) {
        reject(new Error((err && (err.errMsg || err.message)) || '网络请求失败'));
      }
    });
  });
}

function requestWithOneRetry(requestFn, options) {
  const runner = requestFn || wxRequest;
  function attempt() {
    const started = nowMs();
    return Promise.resolve()
      .then(function () {
        return runner(options);
      })
      .then(function (res) {
        const next = res || {};
        if (next.elapsed_ms == null) next.elapsed_ms = nowMs() - started;
        if (!next.status || next.status < 200 || next.status >= 300) {
          const err = new Error('HTTP ' + (next.status || 0));
          err.status = next.status || 0;
          err.response = next;
          throw err;
        }
        return next;
      });
  }
  return attempt().catch(function (err) {
    // Do not retry deterministic 4xx client errors (auth/validation/payload too large)
    if (err && err.status >= 400 && err.status < 500) {
      throw err;
    }
    return attempt();
  });
}

function parseBody(data) {
  if (!data) return {};
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch (e) {
      return {};
    }
  }
  return data;
}

function getSyncConfig() {
  return settingsService.getSettings();
}

function saveSyncConfig(patch) {
  return settingsService.saveSyncSettings(patch || {});
}

function collectLocalRecords() {
  const records = [];
  SYNC_COLLECTIONS.forEach(function (collection) {
    db.list(collection, { includeDeleted: true }).forEach(function (row) {
      records.push({
        entity_type: collection,
        entity_id: row.id,
        payload: sanitizeRecordForCloud(collection, row),
        updated_at: row.updated_at,
        is_deleted: row.is_deleted === true
      });
    });
  });
  return records;
}

function remoteRecordToLocal(record) {
  let payload = record.payload;
  if (!payload && record.payload_json) {
    try {
      payload = JSON.parse(record.payload_json);
    } catch (e) {
      payload = {};
    }
  }
  const entityType = record.entity_type || record.table_name;
  const local = sanitizeRecordForCloud(entityType, payload || {});
  local.id = record.entity_id || record.record_id || local.id;
  local.updated_at = record.updated_at || local.updated_at;
  local.is_deleted = record.is_deleted === true || record.is_deleted === 1 || local.is_deleted === true;
  if (!local.created_at) local.created_at = local.updated_at;
  return local;
}

function applyPulledRecords(records) {
  const grouped = {};
  SYNC_COLLECTIONS.forEach(function (name) {
    grouped[name] = [];
  });
  (records || []).forEach(function (record) {
    const collection = resolveCollection(record.entity_type || record.table_name);
    if (!collection || !grouped[collection]) return;
    grouped[collection].push(remoteRecordToLocal(record));
  });

  let added = 0;
  let updated = 0;
  let keptLocal = 0;
  SYNC_COLLECTIONS.forEach(function (collection) {
    const local = db.list(collection, { includeDeleted: true });
    const result = mergeEntityLists(local, grouped[collection]);
    db.replaceCollection(collection, result.merged);
    added += result.added.length;
    updated += result.updated.length;
    keptLocal += result.keptLocal.length;
  });
  if (added > 0 || updated > 0) {
    db.touchMeta();
  }
  return { added: added, updated: updated, keptLocal: keptLocal };
}

function probeEndpoints(config, requestFn) {
  const plan = selectEndpointPlan(config || getSyncConfig());
  const results = [];
  let chain = Promise.resolve();

  plan.forEach(function (candidate) {
    chain = chain.then(function () {
      const started = nowMs();
      return requestWithOneRetry(requestFn, {
        url: candidate.url + '/health',
        method: 'GET',
        timeout: HEALTH_TIMEOUT_MS,
        headers: {}
      })
        .then(function (res) {
          const body = parseBody(res && res.data);
          const ok = !!(res && res.status >= 200 && res.status < 300 && body && body.ok);
          results.push({
            route: candidate.route,
            label: candidate.label,
            url: candidate.url,
            ok: ok,
            elapsed_ms: res && res.elapsed_ms != null ? res.elapsed_ms : nowMs() - started,
            message: ok ? '连通' : '健康检查未通过'
          });
        })
        .catch(function (err) {
          results.push({
            route: candidate.route,
            label: candidate.label,
            url: candidate.url,
            ok: false,
            elapsed_ms: nowMs() - started,
            message: (err && err.message) || '不可达'
          });
        });
    });
  });

  return chain.then(function () {
    const available = results.filter(function (item) { return item.ok; });
    available.sort(function (a, b) {
      if (a.elapsed_ms !== b.elapsed_ms) return a.elapsed_ms - b.elapsed_ms;
      if (a.route === 'domestic') return -1;
      if (b.route === 'domestic') return 1;
      return 0;
    });
    return {
      ok: available.length > 0,
      plan: plan,
      results: results,
      selected: available[0] || null,
      offline: available.length === 0
    };
  });
}

function authHeaders(config) {
  return {
    'content-type': 'application/json',
    'X-Workspace-Id': config.sync_workspace_id || config.workspaceId || 'demo-family-space',
    'X-Sync-Token': config.sync_token || config.syncToken || ''
  };
}

function pushInChunks(endpoint, headers, localRecords, requestFn) {
  const batches = chunkRecords(localRecords);
  let totalAccepted = 0;
  let totalSkipped = 0;
  let lastServerTime = '';
  let chain = Promise.resolve();

  batches.forEach(function (batch) {
    chain = chain.then(function () {
      return requestWithOneRetry(requestFn, {
        url: endpoint + '/api/v1/sync/push',
        method: 'POST',
        headers: headers,
        body: { records: batch },
        timeout: SYNC_TIMEOUT_MS
      }).then(function (pushRes) {
        const pushBody = parseBody(pushRes && pushRes.data);
        if (!pushRes || pushRes.status < 200 || pushRes.status >= 300 || !pushBody.ok) {
          throw new Error((pushBody.error && pushBody.error.message) || '推送失败');
        }
        totalAccepted += pushBody.accepted || 0;
        totalSkipped += pushBody.skipped || 0;
        if (pushBody.serverTime) lastServerTime = pushBody.serverTime;
      });
    });
  });

  return chain.then(function () {
    return {
      accepted: totalAccepted,
      skipped: totalSkipped,
      serverTime: lastServerTime,
      batches: batches.length
    };
  });
}

function pullAllPages(endpoint, headers, initialSince, requestFn) {
  const collected = [];
  let cursor = initialSince || '';
  let page = 0;
  let lastServerTime = '';

  function nextPage() {
    page += 1;
    const pullUrl = endpoint + '/api/v1/sync/pull' + (cursor ? '?since=' + encodeURIComponent(cursor) : '');
    return requestWithOneRetry(requestFn, {
      url: pullUrl,
      method: 'GET',
      headers: headers,
      timeout: SYNC_TIMEOUT_MS
    }).then(function (pullRes) {
      const pullBody = parseBody(pullRes && pullRes.data);
      if (!pullRes || pullRes.status < 200 || pullRes.status >= 300 || !pullBody.ok) {
        throw new Error((pullBody.error && pullBody.error.message) || '拉取失败');
      }
      if (pullBody.serverTime) lastServerTime = pullBody.serverTime;
      const rows = Array.isArray(pullBody.records) ? pullBody.records : [];
      rows.forEach(function (row) { collected.push(row); });
      if (pullBody.has_more && pullBody.next_since && pullBody.next_since !== cursor && page < MAX_PULL_PAGES) {
        cursor = pullBody.next_since;
        return nextPage();
      }
      return {
        records: collected,
        serverTime: lastServerTime
      };
    });
  }

  return nextPage();
}

// ---------------------------------------------------------------------------
// v0.6.1 微信云开发通道（wxcloud）：沿用 v0.5.1 的分片推送、确定性错误不重试、
// 分页拉取（>= 游标 + has_more/next_since）与合并失败回滚。
// ---------------------------------------------------------------------------
const WXCLOUD_DETERMINISTIC_CODES = {
  UNAUTHORIZED: true,
  INVALID_WORKSPACE: true,
  INVALID_BODY: true,
  INVALID_ACTION: true,
  PAYLOAD_TOO_LARGE: true
};

function isDeterministicCloudError(err) {
  if (!err) return false;
  if (err.status >= 400 && err.status < 500) return true;
  if (err.code && WXCLOUD_DETERMINISTIC_CODES[err.code]) return true;
  return false;
}

function callWxCloud(config, data, callFn) {
  const cfg = config || {};
  const runner = callFn || function (payload) {
    return new Promise(function (resolve, reject) {
      if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.callFunction !== 'function') {
        const err = new Error('当前环境不能调用微信云函数');
        err.code = 'WXCLOUD_UNAVAILABLE';
        reject(err);
        return;
      }
      wx.cloud.callFunction({
        name: cfg.wxCloudFunctionName || 'syncLedger',
        data: payload,
        config: { env: cfg.wxCloudEnvId || 'your-cloud-env-id' },
        success: function (res) {
          resolve(res && res.result ? res.result : res);
        },
        fail: function (err) {
          reject(new Error((err && (err.errMsg || err.message)) || '云函数调用失败'));
        }
      });
    });
  };
  function attempt() {
    return Promise.resolve().then(function () {
      return runner(data);
    }).then(function (result) {
      const body = parseBody(result);
      if (!body || body.ok !== true) {
        const err = new Error((body && body.error && body.error.message) || '云函数返回失败');
        err.code = (body && body.error && body.error.code) || '';
        err.result = body;
        throw err;
      }
      return body;
    });
  }
  return attempt().catch(function (err) {
    // 口令错误、工作区无效、参数错误等确定性失败不重试；仅瞬时失败最多重试 1 次
    if (isDeterministicCloudError(err) || (err && err.code === 'WXCLOUD_UNAVAILABLE')) {
      throw err;
    }
    return attempt();
  });
}

function probeWxCloud(config, callFn) {
  const cfg = config || getSyncConfig();
  const started = nowMs();
  const envId = cfg.wxCloudEnvId || 'your-cloud-env-id';
  return callWxCloud(cfg, { action: 'health' }, callFn)
    .then(function (body) {
      return {
        ok: true,
        offline: false,
        results: [{ route: 'wxcloud', label: '微信云开发', url: envId, ok: true, elapsed_ms: nowMs() - started, message: '连通' }],
        selected: { route: 'wxcloud', label: '微信云开发', url: envId },
        health: body
      };
    })
    .catch(function (err) {
      return {
        ok: false,
        offline: !isDeterministicCloudError(err),
        results: [{ route: 'wxcloud', label: '微信云开发', url: envId, ok: false, elapsed_ms: nowMs() - started, message: (err && err.message) || '不可达' }],
        selected: null
      };
    });
}

function toWxRecords(records) {
  return (records || []).map(function (item) {
    return {
      table_name: item.entity_type,
      record_id: item.entity_id,
      entity_type: item.entity_type,
      entity_id: item.entity_id,
      updated_at: item.updated_at,
      is_deleted: item.is_deleted === true,
      payload: item.payload
    };
  });
}

function wxAuth(config) {
  return {
    workspaceId: config.sync_workspace_id || config.workspaceId || 'demo-family-space',
    syncToken: config.sync_token || config.syncToken || ''
  };
}

function pushWxInChunks(config, auth, localRecords, callFn) {
  const batches = chunkRecords(toWxRecords(localRecords), WX_PUSH_MAX_RECORDS, WX_PUSH_MAX_BYTES);
  let totalAccepted = 0;
  let totalSkipped = 0;
  let lastServerTime = '';
  let chain = Promise.resolve();
  batches.forEach(function (batch) {
    chain = chain.then(function () {
      return callWxCloud(config, Object.assign({ action: 'push', records: batch }, auth), callFn).then(function (body) {
        totalAccepted += body.accepted || 0;
        totalSkipped += body.skipped || 0;
        if (body.serverTime) lastServerTime = body.serverTime;
      });
    });
  });
  return chain.then(function () {
    return { accepted: totalAccepted, skipped: totalSkipped, serverTime: lastServerTime, batches: batches.length };
  });
}

function pullWxAllPages(config, auth, initialSince, callFn) {
  const collected = [];
  let cursor = initialSince || '';
  let skip = 0;
  let page = 0;
  let lastServerTime = '';
  function nextPage() {
    page += 1;
    return callWxCloud(config, Object.assign({ action: 'pull', since: cursor, skip: skip }, auth), callFn).then(function (body) {
      if (body.serverTime) lastServerTime = body.serverTime;
      const rows = Array.isArray(body.records) ? body.records : [];
      rows.forEach(function (row) { collected.push(row); });
      const nextSkip = Number(body.next_skip) || 0;
      if (body.has_more && body.next_since && page < MAX_PULL_PAGES
        && (body.next_since !== cursor || nextSkip !== skip)) {
        cursor = body.next_since;
        skip = nextSkip;
        return nextPage();
      }
      return { records: collected, serverTime: lastServerTime };
    });
  }
  return nextPage();
}

function mergePulledSafely(records) {
  const snapshot = {};
  SYNC_COLLECTIONS.forEach(function (name) {
    snapshot[name] = db.list(name, { includeDeleted: true });
  });
  try {
    return applyPulledRecords(records || []);
  } catch (mergeErr) {
    SYNC_COLLECTIONS.forEach(function (name) {
      db.replaceCollection(name, snapshot[name] || []);
    });
    throw mergeErr;
  }
}

function syncWxCloud(config, callFn, opts) {
  return probeWxCloud(config, callFn).then(function (probe) {
    if (!probe.ok) {
      return {
        ok: false,
        offline: probe.offline !== false,
        probe: probe,
        message: '微信云开发不可达，已继续使用本地账本，未改动任何本地数据。'
      };
    }
    const auth = wxAuth(config);
    const envId = config.wxCloudEnvId || 'your-cloud-env-id';
    return pushWxInChunks(config, auth, collectLocalRecords(), callFn).then(function (pushSummary) {
      const pullSince = (opts && opts.fullPull) ? '' : rewindCursor(config.sync_last_at || '');
      return pullWxAllPages(config, auth, pullSince, callFn).then(function (pullSummary) {
        const merged = mergePulledSafely(pullSummary.records || []);
        saveSyncConfig({
          sync_last_at: pullSummary.serverTime || pushSummary.serverTime || '',
          sync_last_endpoint: envId,
          sync_last_route_label: '微信云开发'
        });
        return {
          ok: true,
          offline: false,
          endpoint: envId,
          route_label: '微信云开发',
          probe: probe,
          batches: pushSummary.batches,
          accepted: pushSummary.accepted,
          skipped: pushSummary.skipped,
          added: merged.added,
          updated: merged.updated,
          keptLocal: merged.keptLocal,
          message: '同步完成：新增 ' + merged.added + ' 条，更新 ' + merged.updated + ' 条。线路：微信云开发'
        };
      });
    }).catch(function (err) {
      return {
        ok: false,
        offline: !isDeterministicCloudError(err),
        probe: probe,
        message: ((err && err.message) || '同步失败') + '。本地账本未改动。'
      };
    });
  });
}

function syncNow(options) {
  const opts = options || {};
  const config = settingsService.normalizeSettings(Object.assign({}, getSyncConfig(), opts.config || {}));
  const requestFn = opts.requestFn;
  const callFn = opts.callFunction;

  const rawToken = String(config.sync_token || config.syncToken || '').trim();
  if (!rawToken) {
    return Promise.resolve({
      ok: false,
      offline: false,
      message: '请先填写同步口令。未配置时账本仍只保存在本机。'
    });
  }
  if (config.provider === 'wxcloud') {
    return syncWxCloud(config, callFn, opts);
  }

  return probeEndpoints(config, requestFn).then(function (probe) {
    if (!probe.ok || !probe.selected) {
      return {
        ok: false,
        offline: true,
        probe: probe,
        message: '云端线路都不可达，已继续使用本地账本，未改动任何本地数据。'
      };
    }

    const endpoint = probe.selected.url;
    const headers = authHeaders(config);
    const localRecords = collectLocalRecords();

    return pushInChunks(endpoint, headers, localRecords, requestFn).then(function (pushSummary) {
      const pullSince = opts.fullPull ? '' : rewindCursor(config.sync_last_at || '');
      return pullAllPages(endpoint, headers, pullSince, requestFn).then(function (pullSummary) {
        const snapshot = {};
        SYNC_COLLECTIONS.forEach(function (name) {
          snapshot[name] = db.list(name, { includeDeleted: true });
        });
        let merged;
        try {
          merged = applyPulledRecords(pullSummary.records || []);
        } catch (mergeErr) {
          SYNC_COLLECTIONS.forEach(function (name) {
            db.replaceCollection(name, snapshot[name] || []);
          });
          throw mergeErr;
        }
        const routeLabel = probe.selected.label;
        saveSyncConfig({
          sync_last_at: pullSummary.serverTime || pushSummary.serverTime || '',
          sync_last_endpoint: endpoint,
          sync_last_route_label: routeLabel
        });
        return {
          ok: true,
          offline: false,
          endpoint: endpoint,
          route_label: routeLabel,
          probe: probe,
          batches: pushSummary.batches,
          accepted: pushSummary.accepted,
          skipped: pushSummary.skipped,
          added: merged.added,
          updated: merged.updated,
          keptLocal: merged.keptLocal,
          message: '同步完成：新增 ' + merged.added + ' 条，更新 ' + merged.updated + ' 条。线路：' + routeLabel
        };
      });
    }).catch(function (err) {
      return {
        ok: false,
        offline: !(err && err.status >= 400 && err.status < 500),
        probe: probe,
        message: ((err && err.message) || '同步失败') + '。本地账本未改动。'
      };
    });
  });
}

module.exports = {
  HEALTH_TIMEOUT_MS,
  PUSH_MAX_RECORDS,
  PUSH_MAX_BYTES,
  WX_PUSH_MAX_RECORDS,
  WX_PUSH_MAX_BYTES,
  chunkRecords,
  getSyncConfig,
  saveSyncConfig,
  collectLocalRecords,
  probeEndpoints,
  probeWxCloud,
  callWxCloud,
  rewindCursor,
  PULL_OVERLAP_MS,
  syncNow,
  requestWithOneRetry
};
