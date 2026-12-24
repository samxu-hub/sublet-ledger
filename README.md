# 个人二房东专用微信小程序

面向自己和家人（5 人以内）的收房、出租、抄表、收租与利润记账工具。仅以微信**体验版**自用，不公开上架。

当前进度：**v0.5.0 零成本云同步与双线切换已完成，可导入微信开发者工具运行**。仓库为私有仓库 `sublet-ledger`。

---

## 项目定位

- 打开即进入「房态与收租工作台」，不做隐私弹窗、强制登录或应付审核的页面。
- 账目上把「付给原房东」和「向租客收租」分成两条线，按单套房源核算。
- 第一版纯本地存储、零成本；用 JSON 备份防止清缓存丢账。
- 任何可能产生费用的云服务、API、服务器，须先确认再做。

详细需求见 [PRD.md](./PRD.md)。数据表见 [SCHEMA.md](./SCHEMA.md)。页面路由见 [PAGES.md](./PAGES.md)。选型对比见 [TECH_STACK.md](./TECH_STACK.md)。版本记录见 [CHANGELOG.md](./CHANGELOG.md)。

---

## 协作约定

使用者本人不写代码。每一轮交付都包含：

1. 可直接导入微信开发者工具的完整压缩包，以及简要步骤和变更摘要。
2. 房源/租客批量导入模板，以及小程序内的批量导入。
3. 现场单手操作界面：大字体、大按钮、少打字。
4. 严格隐私：代码、模板、测试只用模拟数据；仓库保持私有。

---

## 技术选型（摘要）

**原生微信小程序 + 本地存储。** 可直接导入微信开发者工具，无额外编译。完整对比见 [TECH_STACK.md](./TECH_STACK.md)。

---

## 目录结构

```
.
├── README.md
├── PRD.md
├── SCHEMA.md
├── PAGES.md
├── TECH_STACK.md
├── CHANGELOG.md
├── 使用说明.txt
├── project.config.json          微信开发者工具工程配置
├── sitemap.json
├── templates/                   批量导入模板与填写说明
├── tests/                       Node 自动化测试
├── cloud-worker/                Cloudflare Workers + D1 同步后端
├── docs/
├── scripts/
└── miniprogram/                 小程序源码
    ├── pages/
    ├── services/
    ├── domain/
    ├── storage/
    ├── utils/
    ├── data/                    模拟演示数据
    ├── styles/
    └── assets/
```

---

## 在微信开发者工具中运行

1. 安装[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)。
2. 选择「导入项目」，目录选**本仓库根目录**或交付 zip 解压后的根目录。
3. AppID 可先用测试号 / `touristappid`，即可编译预览。
4. 换成自己的 AppID：打开项目详情，填入自己的小程序 AppID，再上传为体验版。
5. 点「预览」，用手机微信扫码。
6. 首次打开会写入模拟数据。熟悉后到「我的 → 备份、恢复与批量导入」清空，再正式记账。

更短的图文步骤见根目录 `使用说明.txt`。

---

## 本地测试

无需安装依赖：

```
node tests/domain.test.js
node tests/voice.test.js
node tests/sync.test.js
node tests/run-tests.js
```

---

## 成本与隐私红线

- 默认只使用免费能力：本地存储、本地文件、Canvas、体验版。
- 不接微信支付，不接付费云开发，不买服务器。
- 代码、模板、测试禁止写入真实租客或账务数据。
- 若发生网络请求，失败最多重试 1 次。

---

## 当前状态与下一步

| 步骤 | 内容 | 状态 |
| --- | --- | --- |
| Step 1 | 独立仓库、选型、PRD、SCHEMA、页面清单 | 已确认 |
| Step 2 | 可导入开发者工具的 MVP 前端与本地模拟数据 | 已完成 |
| v0.2.1 | 审计修复基线 | 已完成 |
| v0.3.0 | 界面视觉升级，业务规则保持不变 | 已完成 |
| v0.3.1 | 界面改版后的抄表、筛选、房态与催租修复 | 已完成 |
| v0.4.0 | 零成本语音设置、口令解析、抄表与收款确认入口 | 已完成 |
| v0.5.0 | Cloudflare Workers + D1 文字数字同步，国内/海外双线 | 已完成，待扫码体验 |
