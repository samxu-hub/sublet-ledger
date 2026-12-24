# 二房东账本云同步 Worker（v0.5.0）

本目录是 **Cloudflare Workers + D1 Free Tier** 的零成本同步后端。只同步文字和数字账本，不接收抄表照片原图或其它二进制。

小程序默认仍是本地账本。未配置、口令为空或云端不可达时，本地记账、JSON 备份与恢复全部照常可用。

## $0 Free Tier 限额（请以 Cloudflare 官网当前说明为准）

Workers Free：

- 每天约 100,000 次请求
- 每次 CPU 时间有上限，本接口只做鉴权、读写 D1，适合 5 人以内家庭账本

D1 Free：

- 每天约 500 万行读取、10 万行写入
- 总存储约 5 GB
- 不绑卡即可使用免费额度

本实现额外做了保护：

- 请求体上限 256 KB
- 单次最多 500 条
- 单条 payload 上限 16 KB
- 自动剥离照片字段和疑似图片 Base64
- 失败不在 Worker 内循环重试

家庭自用、每天少量手动同步，通常不会超出免费额度。若控制台提示接近上限，先停止同步，继续用本地账本和 JSON 备份。

## 1. 准备

1. 注册 [Cloudflare](https://dash.cloudflare.com/) 免费账号，**不要绑定付费套餐**。
2. 本机安装 Node.js 后，在本目录执行依赖安装（仅部署时需要，小程序运行不需要）：

```bash
cd cloud-worker
npm install -g wrangler
```

3. 登录：

```bash
npx wrangler login
```

## 2. 创建 D1 数据库

```bash
npx wrangler d1 create sublet-ledger-sync
```

把命令输出的 `database_id` 填进配置：

```bash
cp wrangler.toml.example wrangler.toml
```

编辑 `wrangler.toml`，替换 `REPLACE_WITH_D1_DATABASE_ID`。不要把真实 `wrangler.toml` 提交到仓库。

执行建表：

```bash
npx wrangler d1 execute sublet-ledger-sync --remote --file=./schema.sql
```

## 3. 设置同步口令 Secret

口令只放在 Cloudflare Secret 和小程序本机设置里，不要写进代码或 Git。

```bash
npx wrangler secret put SYNC_TOKEN
```

按提示输入一串足够长的随机口令。小程序「云同步与线路设置」里填写同一口令。

如需给某个工作区单独口令，可在 D1 的 `workspaces.sync_token` 写入该工作区口令；为空时回退到 `SYNC_TOKEN`。

演示工作区 ID 默认为 `demo-family-space`，不含真实租客或财务数据。

## 4. 部署

```bash
npx wrangler deploy
```

部署后可用下面地址做健康检查：

```bash
curl https://<your-worker>.workers.dev/health
```

应返回：

```json
{ "ok": true, "service": "sublet-ledger-sync", "version": "0.5.0", "ts": "..." }
```

## 5. 绑定自定义域名 `api.sublog.cloud`

1. 把 `sublog.cloud` 接入 Cloudflare DNS（免费套餐即可）。
2. 打开 Workers 服务 → Settings → Domains & Routes → Add → Custom Domain。
3. 填入 `api.sublog.cloud`。
4. 等待证书生效后访问 `https://api.sublog.cloud/health`。

小程序海外线默认就是 `https://api.sublog.cloud`。国内线预留给以后完成 ICP 备案的域名，当前可留空。

微信公众平台需把实际请求域名加到「request 合法域名」。开发者工具可临时关闭校验；未配置域名时，小程序仍 100% 本地运行。

## 6. 接口摘要

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/health` | 无 | 双线探测与测速 |
| POST | `/api/v1/sync/push` | `X-Workspace-Id` + `X-Sync-Token` | 增量 upsert，较新的 `updated_at` 覆盖，相同时间不回退 |
| GET | `/api/v1/sync/pull?since=` | 同上 | `since` 为空则全量，否则按 `server_updated_at` 增量拉取 |

鉴权失败返回 401。请求体过大返回 413。错误结构：

```json
{ "ok": false, "error": { "code": "UNAUTHORIZED", "message": "..." } }
```

## 7. 明确不做的事

- 不上传抄表照片、附件原图或 Base64
- 不使用付费 Workers / D1 套餐、第三方同步或对象存储
- 不在失败后自动循环重试
- 不在仓库中保存真实 `SYNC_TOKEN`、真实租客或真实流水
