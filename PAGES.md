# 页面路由与导航清单（PAGES）

> 文档版本：v0.7.0  
> 启动页：`pages/workbench/index`（房态与收租工作台）  
> 原则：无启动广告、无隐私弹窗、无强制登录；打开即进入工作台。

---

## 1. 导航总览

### 1.1 底部 tabBar（4 项）

| 顺序 | 文案 | 页面路径 | 作用 |
| --- | --- | --- | --- |
| 1 | 工作台 | `pages/workbench/index` | 房态总览、7 天待办、收租与抄表快捷入口 |
| 2 | 房源 | `pages/property/list` | 房源、房间、合同、原房东与租客入口 |
| 3 | 账单 | `pages/bill/hub` | 应收 / 应付分栏，筛选未结清与逾期 |
| 4 | 我的 | `pages/mine/index` | 利润统计、备份恢复、导出、设置、语音功能设置、云同步与线路设置 |

抄表是高频动作，但不单独占 tab：从工作台、房源详情、账单中心进入 `pages/meter/batch`。

### 1.2 启动与返回

- `app.json` 中 `pages` 数组第一项必须是 `pages/workbench/index`。
- tabBar 页面之间用 `wx.switchTab`。工作台「快速收租」进入账单 tab 时也必须用 `wx.switchTab`。
- 其余页面用 `wx.navigateTo`；提交成功后 `wx.navigateBack` 或 `wx.redirectTo` 到详情。
- 不使用需要登录态的拦截器。

### 1.3 页面分层

- **tab 页**：可直接从底部进入。
- **业务页**：列表、详情、表单、结算、抄表。
- **结果页**：催租文本/图片、退租确认明细。也可做成详情页内的弹层；MVP 为便于转发，催租与退租确认使用独立页。

---

## 2. MVP 页面全表

路径均相对于 `miniprogram/`。

### 2.1 工作台

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 工作台 | `pages/workbench/index` | 启动、tabBar | 蓝色 KPI 头图、快捷入口、7 天待办筛选与房态速览 | 房间详情、应收详情、应付详情、出租合同、集中抄表、利润看板、备份页 |

工作台房间卡片展示：房源名、房间名、状态、当前租客、本月账单状态。点空置房间可去办理入住；点在租房间进入房间详情。

### 2.2 房源与房间

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 房源列表 | `pages/property/list` | tabBar「房源」 | 在管房源、整租/合租标记、空置数 | 房源详情、新建房源、原房东列表、租客列表 |
| 房源编辑 | `pages/property/edit` | 列表「新建」、详情「编辑」 | 名称、地址、整租/合租、户型；整租保存时自动生成「整套」房间 | 保存后回房源详情 |
| 房源详情 | `pages/property/detail` | 列表、工作台 | 房间列表、当前收房合同摘要、本月双视角利润入口 | 房间详情、收房合同、集中抄表、应付账单、统计页 |
| 房间编辑 | `pages/room/edit` | 房源详情「添加房间」、房间详情「编辑」 | 房间名、编号、面积、状态 | 保存后回房源或房间详情 |
| 房间详情 | `pages/room/detail` | 工作台卡片、房源详情 | 当前租客与合同、近期账单、表计 | 办理入住、出租合同、应收账单、抄表、退租结算 |

### 2.3 原房东与支出线

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 原房东列表 | `pages/landlord/list` | 房源列表、收房合同表单 | 搜索、新建 | 编辑、详情 |
| 原房东编辑 | `pages/landlord/edit` | 列表、合同表单「新建房东」 | 姓名、电话、微信、收款备注 | 保存后返回 |
| 原房东详情 | `pages/landlord/detail` | 列表 | 名下收房合同与未付应付 | 收房合同、应付详情 |
| 收房合同编辑 | `pages/payable-contract/edit` | 房源详情「登记收房合同」、合同详情「编辑」 | 租期、月租金、押金、付款周期、付款日 | 保存后可生成应付计划，回房源详情 |
| 收房合同详情 | `pages/payable-contract/detail` | 房源详情、原房东详情 | 合同要素、应付账单列表 | 编辑、应付详情、付款登记 |
| 应付账单详情 | `pages/payable-bill/detail` | 工作台待办、账单中心、合同详情 | 应付、已付、余额、付款记录 | 付款登记 |
| 付款登记 | `pages/payable-bill/pay` | 应付详情 | 部分付款：金额、时间、方式、备注 | 保存后回应付详情 |

### 2.4 租客与收入线

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 租客列表 | `pages/tenant/list` | 房源 tab、入住流程 | 搜索、新建 | 详情、编辑 |
| 租客编辑 | `pages/tenant/edit` | 列表、入住流程 | 姓名、电话、微信、紧急联系人 | 保存后返回 |
| 租客详情 | `pages/tenant/detail` | 列表、房间详情 | 当前与历史合同、未结账单 | 合同详情、应收详情 |
| 办理入住 / 出租合同编辑 | `pages/receivable-contract/edit` | 空置房间、房间详情 | 选或建租客、租期、租金、押金、收租日、水电方式、固定杂费 | 保存后房间变在租，回房间详情 |
| 出租合同详情 | `pages/receivable-contract/detail` | 房间详情、租客详情、到期提醒 | 合同要素、账单列表 | 编辑、出账、退租结算 |
| 生成本月账单 | `pages/bill/generate` | 合同详情、账单中心、房间详情 | 预览租金+水电+杂费，允许改首期或加减项后确认 | 应收详情 |

### 2.5 抄表与分摊

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 集中抄表 | `pages/meter/batch` | 工作台、房源详情、账单中心 | 选房源；同页列出全部表；录入读数；拍照；算用量；公区均摊或手工分摊。开启语音后可「语音抄表」，确认后只填草稿 | 抄表历史、表计编辑、出账 |
| 表计编辑 | `pages/meter/edit` | 集中抄表、房间详情 | 新增/编辑水电气表、单价、公区或房间 | 保存后回抄表页 |
| 抄表历史 | `pages/meter/history` | 集中抄表、表计 | 按房源/表计查看历史读数与照片 | 只读详情（可与历史页合并） |

### 2.6 应收账单、收款与催租

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 账单中心 | `pages/bill/hub` | tabBar「账单」 | 应收/应付切换；筛选未收、部分已收、逾期、已结清。开启语音后，租客应收视图可「语音记收款」 | 应收详情、应付详情、出账、抄表、收款登记 |
| 应收账单详情 | `pages/bill/detail` | 工作台、账单中心、房间、合同 | 明细、已收、余额、收款记录 | 收款登记、催租页 |
| 收款登记 | `pages/bill/collect` | 应收详情、工作台快捷收租、语音记收款 | 部分收款、多笔登记、抹零及备注；语音流程可预填金额，仍须点保存才入账 | 保存后回应收详情 |
| 催租 | `pages/bill/remind` | 应收详情、工作台待收租 | 预览明细；一键复制文本；生成账单图片并保存相册 | 留在本页继续转发 |

### 2.7 退租结算

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 退租结算 | `pages/move-out/settle` | 房间详情、出租合同详情 | 带出押金与未结项；最后抄表；卫生/损坏/违约金；计算应退或应补 | 确认明细页 |
| 退租确认明细 | `pages/move-out/confirm` | 结算页「生成确认明细」 | 展示净额；复制文本或生成图片；确认结清后释放房间 | 房间详情（已空置） |

### 2.8 统计、备份与设置

| 页面 | 路径 | 入口 | 关键内容与动作 | 主要跳出 |
| --- | --- | --- | --- | --- |
| 我的 | `pages/mine/index` | tabBar | 上次备份时间、入口列表 | 统计、备份、导出、设置、语音功能设置、云同步 |
| 利润统计 | `pages/stats/index` | 我的、房源详情 | 选房源与月份；同时展示现金流与摊销利润；押金单列 | 可下钻到当月账单 |
| 备份恢复 | `pages/backup/index` | 我的、工作台未备份提示 | 导出 JSON、导入恢复、CSV 批量导入、重置演示数据、清空后正式记账 | 导入成功后回工作台 |
| 数据导出 | `pages/export/index` | 我的 | 导出各类 CSV | 通过微信转发文件 |
| 设置 | `pages/settings/index` | 我的 | 提醒天数、催租结尾句、默认收租日、本机备注名；入口进入语音与云同步设置 | 语音功能设置、云同步 |
| 语音功能设置 | `pages/settings/voice/index` | 我的、设置 | 语音开关、语言、免费/预留引擎、震动确认、口令即时测试 | 留在本页测试，不写账 |
| 云同步与线路设置 | `pages/settings/sync/index` | 我的、设置 | 线路模式、国内/海外地址、工作区与口令；测试连通性；立即同步 | 留在本页查看结果 |

---

## 3. 页面路径清单（便于写入 app.json）

tabBar 页：

```
pages/workbench/index
pages/property/list
pages/bill/hub
pages/mine/index
```

非 tab 页：

```
pages/property/edit
pages/property/detail
pages/room/edit
pages/room/detail
pages/landlord/list
pages/landlord/edit
pages/landlord/detail
pages/payable-contract/edit
pages/payable-contract/detail
pages/payable-bill/detail
pages/payable-bill/pay
pages/tenant/list
pages/tenant/edit
pages/tenant/detail
pages/receivable-contract/edit
pages/receivable-contract/detail
pages/bill/generate
pages/bill/detail
pages/bill/collect
pages/bill/remind
pages/meter/batch
pages/meter/edit
pages/meter/history
pages/move-out/settle
pages/move-out/confirm
pages/stats/index
pages/backup/index
pages/export/index
pages/settings/index
pages/settings/voice/index
pages/settings/sync/index
```

合计：**4 个 tab 页 + 31 个非 tab 页 = 35 页**。

Step 2 可先做可点击的核心链路页面，其余页保留路由与占位，但 `app.json` 应按上表预留路径，避免后期改跳转。

---

## 4. 关键跳转流

### 4.1 首次使用建档

```
工作台（空状态）
  → 房源列表 → 新建房源
  → 房源详情 → 登记原房东与收房合同
  → 房间详情（空置） → 办理入住 / 出租合同
  → 工作台可见该房间「在租」
```

### 4.2 月底抄表出账收租

```
工作台 → 集中抄表（选房源，同页抄完）
  → 确认公摊
  → 生成本月账单
  → 应收详情 → 催租（复制文本 / 账单图片）
  → 收款登记（可多次部分收款）
  → 账单变为已结清
```

### 4.3 7 天待办

```
工作台待收租     → 应收详情 → 催租或收款
工作台合同到期   → 出租合同详情 → 续租（编辑到期日）或退租结算
工作台应付房东   → 应付详情 → 付款登记
```

### 4.4 退租

```
房间详情 → 退租结算
  → 如需补抄表，先跳转集中抄表再返回
  → 生成确认明细
  → 确认结清
  → 房间详情显示空置
```

### 4.5 看利润与防丢账

```
我的 → 利润统计 → 选房源与月份 → 同时看现金流与摊销利润
我的 → 备份恢复 → 导出 JSON → 发到微信文件
工作台未备份提示 → 备份恢复
```

---

## 5. 页面参数约定

跳转时使用 query，id 一律为 UUID。

| 页面 | 主要参数 |
| --- | --- |
| 房源详情 / 编辑 | `id`（新建编辑页可无 id） |
| 房间详情 / 编辑 | `id`，编辑时新建需带 `property_id` |
| 收房合同编辑 | `property_id`，编辑时加 `id` |
| 出租合同编辑 | `room_id`，编辑时加 `id` |
| 集中抄表 | `property_id` |
| 应收 / 应付详情 | `id` |
| 收款 / 付款 | `bill_id`；语音预填时可加 `amount_yuan`、`from=voice` |
| 催租 | `bill_id` |
| 退租结算 | `contract_id` |
| 利润统计 | 可选 `property_id`、`month=YYYY-MM` |

---

## 6. 二期预留路由（MVP 不注册、不展示入口）

| 页面 | 建议路径 | 说明 |
| --- | --- | --- |
| 维修工单列表 / 详情 | `pages/maintenance/list` `pages/maintenance/detail` | 挂 `property_id` / `room_id` |
| 带看记录 | `pages/viewing/list` `pages/viewing/edit` | 招租文案从房间详情生成 |
| 云同步 | `pages/sync/index` | 须先确认费用后再做 |
| 设备读数 | 仍写入现有抄表页 | 智能表作为抄表来源，不单开主流程 |

---

## 7. 交互与文案约束

- 所有金额展示为元，保留两位小数；内部仍按分计算。
- 危险操作（导入覆盖、确认退租结清、作废账单）必须二次确认。
- 空状态给出下一步按钮，例如「还没有房源，先新建一套」。
- 不出现「请登录」「请同意隐私政策」之类拦截。
- 体验版自用文案用家人能看懂的词：收租、付房东、抄表、退租结算，不用「应收应付凭证」这类财务后台用语作为主标题；详情里可以同时显示规范名称。

---

## v0.7.0 新增页面

| 页面 | 路径 |
| --- | --- |
| AI 智能录入 | pages/ai/smart-entry/index |
| 催租与预警 | pages/ai/insights/index |
| 维修工单 | pages/maintenance/list/index |
| 杂费 | pages/expense/list/index |
| 招租文案 | pages/marketing/hub/index |
| 合同与验房 | pages/contract/toolkit/index |
| AI 设置 | pages/settings/ai/index |
