-- 二房东账本 v0.5.0 云同步 D1 结构
-- 只存文字与数字账本，不存照片二进制。

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  sync_token TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_records (
  workspace_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  server_updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_records_workspace_server
  ON sync_records (workspace_id, server_updated_at);
