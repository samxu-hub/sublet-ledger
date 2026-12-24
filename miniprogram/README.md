# miniprogram

微信小程序源码根目录。用微信开发者工具导入**仓库根目录**即可运行，无需 npm 构建。

## 分层

| 目录 | 职责 |
| --- | --- |
| `pages/` | 页面，路径以仓库根目录 `PAGES.md` 为准 |
| `components/` | 复用 UI |
| `services/` | 用例编排 |
| `domain/` | 账单、分摊、结算、利润等纯规则 |
| `storage/` | 本地集合读写、导入导出、schema 迁移 |
| `utils/` | UUID、日期、金额、CSV |
| `data/` | 模拟演示数据 |
| `assets/` | 静态资源 |

调用方向：`pages` → `services` → `domain` → `storage`。
