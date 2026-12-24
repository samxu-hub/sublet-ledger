const crypto = require('crypto');
const cloud = require('wx-server-sdk');
const logic = require('./logic');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const WORKSPACES = 'sublet_sync_workspaces';
const RECORDS = 'sublet_sync_records';
const ACCOUNTS = 'sublet_sync_accounts';

function makeRecordDocId(workspaceId, tableName, recordId) {
  return crypto
    .createHash('sha256')
    .update(String(workspaceId) + '\0' + String(tableName) + '\0' + String(recordId), 'utf8')
    .digest('hex')
    .slice(0, 32);
}

function createStore() {
  return {
    getWorkspace: async function (workspaceId) {
      try {
        const byId = await db.collection(WORKSPACES).doc(workspaceId).get();
        if (byId && byId.data) return byId.data;
      } catch (e) {
        // Not found by _id or legacy random _id; fall back to query
      }
      const res = await db.collection(WORKSPACES).where({ workspace_id: workspaceId }).limit(1).get();
      return (res.data && res.data[0]) || null;
    },
    lockWorkspace: async function (workspaceId, tokenHash, now, extra) {
      // 使用 workspaceId 作为文档 _id，利用主键唯一性避免双端首次并发同步产生重复工作区
      const doc = Object.assign({
        _id: workspaceId,
        workspace_id: workspaceId,
        tokenHash: tokenHash,
        failed_auth_count: 0,
        auth_locked_until: '',
        created_at: now,
        updated_at: now
      }, extra || {});
      try {
        await db.collection(WORKSPACES).add({ data: doc });
        return doc;
      } catch (e) {
        const existing = await this.getWorkspace(workspaceId);
        if (existing) return existing;
        throw e;
      }
    },
    updateWorkspace: async function (workspaceId, patch) {
      const data = Object.assign({}, patch || {});
      delete data._id;
      await db.collection(WORKSPACES).doc(workspaceId).update({ data: data });
      return this.getWorkspace(workspaceId);
    },
    getAccount: async function (openidHash) {
      if (!openidHash) return null;
      try {
        const res = await db.collection(ACCOUNTS).doc(openidHash).get();
        if (res && res.data) return res.data;
      } catch (e) {
        // not found
      }
      return null;
    },
    upsertAccount: async function (openidHash, record) {
      const data = Object.assign({}, record || {}, { openid_hash: openidHash });
      delete data._id;
      await db.collection(ACCOUNTS).doc(openidHash).set({ data: data });
      return Object.assign({ _id: openidHash }, data);
    },
    getRecord: async function (workspaceId, tableName, recordId) {
      const docId = makeRecordDocId(workspaceId, tableName, recordId);
      try {
        const byId = await db.collection(RECORDS).doc(docId).get();
        if (byId && byId.data) return byId.data;
      } catch (e) {
        // Fall back to query for legacy random-_id records
      }
      const res = await db.collection(RECORDS).where({
        workspace_id: workspaceId,
        table_name: tableName,
        record_id: recordId
      }).limit(1).get();
      return (res.data && res.data[0]) || null;
    },
    batchGetRecords: async function (workspaceId, items) {
      const map = {};
      if (!items || !items.length) return map;
      const docIds = items.map(function (it) {
        return makeRecordDocId(workspaceId, it.table_name, it.record_id);
      });
      // 云数据库单次 get 上限 100，按 100 分批一次查出已有记录，避免逐条查库触发 3 秒超时
      for (let i = 0; i < docIds.length; i += logic.PAGE_SIZE) {
        const slice = docIds.slice(i, i + logic.PAGE_SIZE);
        const res = await db.collection(RECORDS)
          .where({ _id: _.in(slice), workspace_id: workspaceId })
          .limit(logic.PAGE_SIZE)
          .get();
        const rows = (res && res.data) || [];
        rows.forEach(function (row) {
          map[row.table_name + '\0' + row.record_id] = row;
        });
      }
      return map;
    },
    upsertRecord: async function (row, existingId) {
      const targetId = existingId || makeRecordDocId(row.workspace_id, row.table_name, row.record_id);
      if (existingId) {
        await db.collection(RECORDS).doc(existingId).update({
          data: {
            updated_at: row.updated_at,
            is_deleted: row.is_deleted,
            payload_json: row.payload_json,
            server_updated_at: row.server_updated_at
          }
        });
        return;
      }
      // 确定性 _id 直接 set（原子 upsert，省去多余一次 where 查询）
      await db.collection(RECORDS).doc(targetId).set({
        data: {
          workspace_id: row.workspace_id,
          table_name: row.table_name,
          record_id: row.record_id,
          updated_at: row.updated_at,
          is_deleted: row.is_deleted,
          payload_json: row.payload_json,
          server_updated_at: row.server_updated_at
        }
      });
    },
    listRecords: async function (workspaceId, since, skip, limit) {
      const where = { workspace_id: workspaceId };
      // >= 游标：边界时间戳上的记录不会漏掉（客户端按 next_skip 跳过重复）
      if (since) where.server_updated_at = _.gte(since);
      try {
        const ordered = await db.collection(RECORDS)
          .where(where)
          .orderBy('server_updated_at', 'asc')
          .orderBy('table_name', 'asc')
          .orderBy('record_id', 'asc')
          .skip(skip || 0)
          .limit(limit || logic.PAGE_SIZE)
          .get();
        return ordered.data || [];
      } catch (e) {
        // 降级时仍保留单字段 server_updated_at 升序排序（无需复合索引），防止分页错乱漏数据
        const fallback = await db.collection(RECORDS)
          .where(where)
          .orderBy('server_updated_at', 'asc')
          .skip(skip || 0)
          .limit(limit || logic.PAGE_SIZE)
          .get();
        return fallback.data || [];
      }
    }
  };
}

exports.main = async function (event) {
  try {
    const wxContext = cloud.getWXContext ? (cloud.getWXContext() || {}) : {};
    return await logic.handleAction(event || {}, {
      store: createStore(),
      envToken: process.env.SYNC_TOKEN || '',
      openid: wxContext.OPENID || ''
    });
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: (err && err.message) || '云函数处理失败'
      }
    };
  }
};
