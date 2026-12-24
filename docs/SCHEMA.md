# 本地数据表结构（SCHEMA）

> 文档版本：v0.7.0  
> `schema_version`：`1.0.0`  
> 存储形态：微信小程序本地 Storage，按集合分 key；全量备份为单一 JSON  
> 金额：除特别说明外，一律为整数，单位「分」  
> 业务日期：`YYYY-MM-DD`；时间戳：ISO 8601，建议带时区，例如 `2026-12-24T10:30:00+08:00`

---

## 1. 设计原则

1. 所有业务表使用 **UUID v4** 字符串主键 `id`。
2. 所有业务表必须包含：`created_at`、`updated_at`、`is_deleted`。
3. 删除一律软删除：将 `is_deleted` 置为 `true`，并更新 `updated_at`。列表默认隐藏已删除记录；备份包含已删除记录。
4. **支出线**（原房东）与 **收入线**（租客）分表存储，只通过 `property_id` 在房源层汇合。
5. 整租与合租共用 `properties` → `rooms` → `receivable_contracts` → `receivable_bills`。
6. 金额禁止用二进制浮点做加减；界面显示时再格式化为元。
7. 冗余外键（如账单上的 `property_id`、`room_id`、`tenant_id`）用于查询，写入时必须与合同一致。
8. 为云同步预留：每条记录可独立按 `id` 合并；冲突时比较 `updated_at`（二期再实现）。

公共字段（下文各表「公共字段」均指这四项）：

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | string | PK，UUID v4 | 全局唯一 |
| `created_at` | string | 必填，ISO 8601 | 创建时间 |
| `updated_at` | string | 必填，ISO 8601 | 最后修改时间 |
| `is_deleted` | boolean | 必填，默认 `false` | 软删除标记 |

---

## 2. 集合一览

### 2.1 MVP 集合

| 集合 key | 中文名 | 线路 | 说明 |
| --- | --- | --- | --- |
| `properties` | 房源 | 共用 | 整套房屋 |
| `rooms` | 房间 | 共用 | 整租 1 间，合租多间 |
| `landlords` | 原房东 | 支出 | 收房对象 |
| `payable_contracts` | 收房合同 | 支出 | 付给原房东的合同 |
| `payable_bills` | 应付账单 | 支出 | 应付原房东的账 |
| `payable_payment_records` | 付款记录 | 支出 | 应付账单的部分付款 |
| `tenants` | 租客 | 收入 | 承租人 |
| `receivable_contracts` | 出租合同 | 收入 | 向租客收租的合同 |
| `contract_fixed_fees` | 合同固定杂费 | 收入 | 网费、卫生费等 |
| `receivable_bills` | 应收账单 | 收入 | 向租客收取的账 |
| `receivable_bill_items` | 应收账单明细 | 收入 | 租金、水电、杂费分行 |
| `payment_records` | 收款记录 | 收入 | 应收账单的部分收款 |
| `meters` | 表计 | 共用 | 水 / 电 / 燃气表档案 |
| `meter_readings` | 抄表记录 | 共用 | 每次读数、用量、照片 |
| `utility_allocations` | 公摊单 | 共用 | 一次公区费用的分摊头 |
| `utility_allocation_items` | 公摊明细 | 收入 | 分到各房间的金额 |
| `move_out_settlements` | 退租结算单 | 收入 | 独立结算头 |
| `move_out_settlement_items` | 退租结算明细 | 收入 | 押金、扣款、补缴分行 |
| `attachments` | 附件 | 共用 | 照片等本地文件索引 |
| `app_settings` | 应用设置 | 系统 | 单例配置 |
| `schema_migrations` | 结构迁移记录 | 系统 | 已执行的 schema 升级 |

运行时另有 Storage key：`db.meta`（见第 9 节），它不是业务行表，但是备份文件头的来源。

### 2.2 二期 / 三期预留集合（MVP 不写入业务数据）

| 集合 key | 用途 | 主要关联 |
| --- | --- | --- |
| `maintenance_tickets` | 维修工单 | `property_id`，可选 `room_id` |
| `viewing_records` | 带看记录 | `property_id`，可选 `room_id` |
| `occupancy_day_weights` | 按天加权分摊的入住天数 | `allocation_id`，`room_id` |
| `sync_queue` | 云同步待推送变更 | `collection`，`record_id`，`updated_at` |
| `device_registry` | 多设备标识 | `device_id` |

预留集合一旦启用，同样遵守 UUID 与公共字段规范。

---

## 3. 关系总图

```
landlords 1───* payable_contracts *───1 properties 1───* rooms
                      │                      │              │
                      │                      │              │
                      ▼                      │              ▼
               payable_bills                 │     receivable_contracts *───1 tenants
                      │                      │              │
                      ▼                      │              ├──* contract_fixed_fees
          payable_payment_records            │              │
                                             │              ▼
                                             │      receivable_bills 1───* receivable_bill_items
                                             │              │
                                             │              └──* payment_records
                                             │
                                             ├──* meters 1───* meter_readings
                                             │                    │
                                             │                    ▼
                                             ├──* utility_allocations 1───* utility_allocation_items
                                             │
                                             └──* move_out_settlements 1───* move_out_settlement_items
```

四级收入主链：

```
properties → rooms → receivable_contracts（绑定 tenants） → receivable_bills → payment_records
```

---

## 4. 共用主数据

### 4.1 `properties` 房源

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `name` | string | 必填，1–40 字 | 简称，如「望京 12-3-501」 |
| `address` | string | 可空 | 详细地址，手工填写 |
| `community` | string | 可空 | 小区名 |
| `rent_mode` | string | `whole` \| `shared` | 整租 / 合租 |
| `layout` | string | 可空 | 如「3室1厅」 |
| `area_sqm` | number | 可空，≥0 | 建筑面积 |
| `status` | string | `active` \| `archived` | 在管 / 已归档 |
| `notes` | string | 可空 | 备注 |

约束：

- `status = archived` 时，不应再新签合同；历史账仍可查。
- 删除房源前，须无未结清应收、应付与未完成退租单；否则只允许归档。

### 4.2 `rooms` 房间

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `property_id` | string | FK → `properties.id` | 所属房源 |
| `name` | string | 必填 | 整租默认「整套」；合租如「A间」 |
| `room_code` | string | 必填 | `WHOLE` 或 `A` / `B` / `C` … |
| `is_whole_unit_default` | boolean | 必填 | 是否整租默认房间 |
| `area_sqm` | number | 可空 | 房间面积 |
| `status` | string | `vacant` \| `occupied` \| `reserved` \| `maintenance` | 空置 / 在租 / 预订 / 停用 |
| `sort_order` | integer | 必填，默认 0 | 展示顺序 |
| `notes` | string | 可空 | 备注 |

约束：

- `rent_mode = whole`：该房源下恰好 1 条未删除房间，且 `is_whole_unit_default = true`，`room_code = WHOLE`。
- `rent_mode = shared`：至少 1 条未删除房间；`room_code` 在同一 `property_id` 内不重复。
- 同一房间最多 1 份 `status = active` 的出租合同。
- 存在生效出租合同时，`rooms.status` 应为 `occupied`。

---

## 5. 支出线：原房东

### 5.1 `landlords` 原房东

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `name` | string | 必填 | 姓名或称呼 |
| `phone` | string | 可空 | 电话 |
| `wechat_id` | string | 可空 | 微信号或备注名 |
| `bank_name` | string | 可空 | 开户行 |
| `bank_account` | string | 可空 | 账号，仅本地保存 |
| `notes` | string | 可空 | 备注 |

一位原房东可以对应多套房源，通过收房合同关联。

### 5.2 `payable_contracts` 收房合同

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `property_id` | string | FK → `properties.id` | 收的是哪套房 |
| `landlord_id` | string | FK → `landlords.id` | 原房东 |
| `contract_no` | string | 可空 | 纸质合同编号 |
| `start_date` | string | 必填，日期 | 起租日 |
| `end_date` | string | 必填，日期 | 到期日，≥ `start_date` |
| `monthly_rent_fen` | integer | 必填，≥0 | 月租金，摊销用此字段 |
| `deposit_fen` | integer | 必填，≥0 | 付给原房东的押金 |
| `payment_cycle` | string | `monthly` \| `quarterly` \| `semi_annual` \| `annual` | 付款周期 |
| `payment_day` | integer | 1–28 | 每期付款日 |
| `status` | string | `draft` \| `active` \| `expired` \| `terminated` | 合同状态 |
| `terminated_at` | string | 可空，日期 | 提前终止日 |
| `notes` | string | 可空 | 备注 |

约束：

- 同一 `property_id` 同时最多 1 份 `active` 收房合同。
- `monthly_rent_fen` 是利润摊销的唯一月租金来源；季付不把三个月租金一次性打进摊销利润。

周期月数：

| `payment_cycle` | 月数 `cycle_months` |
| --- | --- |
| `monthly` | 1 |
| `quarterly` | 3 |
| `semi_annual` | 6 |
| `annual` | 12 |

### 5.3 `payable_bills` 应付账单

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `payable_contract_id` | string | FK → `payable_contracts.id` | 来源合同 |
| `property_id` | string | FK → `properties.id` | 冗余，便于按房源汇总 |
| `landlord_id` | string | FK → `landlords.id` | 冗余 |
| `bill_type` | string | `rent` \| `deposit` \| `other` | 租金 / 押金 / 其他 |
| `period_start` | string | 必填，日期 | 账期起 |
| `period_end` | string | 必填，日期 | 账期止 |
| `due_date` | string | 必填，日期 | 应付日 |
| `amount_fen` | integer | 必填，≥0 | 应付总额 |
| `paid_amount_fen` | integer | 必填，≥0 | 已付合计，由付款记录汇总回写 |
| `status` | string | `unpaid` \| `partial` \| `paid` \| `cancelled` | 状态 |
| `notes` | string | 可空 | 备注 |

生成规则（租金类）：

```
amount_fen = monthly_rent_fen * cycle_months
```

若末期不足一个完整周期，系统按实际覆盖月数计费：`amount_fen = monthly_rent_fen * actual_months`，同时把 `period_end` 收到合同结束日。生成期数上限为 120。仍允许事后手工改金额。

状态回写：

```
paid_amount_fen = Σ payable_payment_records.amount_fen
                  （同一 payable_bill_id 且未删除）

unpaid   : paid_amount_fen = 0 且未取消
partial  : 0 < paid_amount_fen < amount_fen
paid     : paid_amount_fen >= amount_fen
cancelled: 人工作废，不参与待办与利润支出
```

押金类应付账单：`bill_type = deposit`，计入现金流中的押金流出，不计入经营利润。

### 5.4 `payable_payment_records` 付款记录

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `payable_bill_id` | string | FK → `payable_bills.id` | 对应应付账单 |
| `property_id` | string | FK → `properties.id` | 冗余 |
| `amount_fen` | integer | 必填，>0 | 本笔实付 |
| `paid_at` | string | 必填，ISO 8601 | 实际付款时间 |
| `method` | string | `wechat` \| `bank` \| `cash` \| `other` | 付款方式 |
| `purpose` | string | `bill` \| `landlord_deposit` \| `other`，默认 `bill` | 区分经营付款与押金 |
| `notes` | string | 可空 | 备注 |

---

## 6. 收入线：租客

### 6.1 `tenants` 租客

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `name` | string | 必填 | 姓名 |
| `phone` | string | 可空 | 电话 |
| `wechat_id` | string | 可空 | 微信号或备注名 |
| `id_number` | string | 可空 | 证件号，可选，仅本地 |
| `emergency_contact_name` | string | 可空 | 紧急联系人 |
| `emergency_contact_phone` | string | 可空 | 紧急联系电话 |
| `notes` | string | 可空 | 备注 |

同一租客可以先后承租不同房间，通过多份出租合同关联。

### 6.2 `receivable_contracts` 出租合同

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `property_id` | string | FK → `properties.id` | 房源 |
| `room_id` | string | FK → `rooms.id` | 房间 |
| `tenant_id` | string | FK → `tenants.id` | 租客 |
| `contract_no` | string | 可空 | 合同编号 |
| `start_date` | string | 必填，日期 | 起租日 |
| `end_date` | string | 必填，日期 | 到期日 |
| `monthly_rent_fen` | integer | 必填，≥0 | 月租金 |
| `deposit_fen` | integer | 必填，≥0 | 收取的押金 |
| `payment_cycle` | string | 默认 `monthly` | MVP 按月收租 |
| `payment_day` | integer | 1–28 | 每月收租日 |
| `utility_settle_mode` | string | `meter_plus_share` \| `included_in_rent` \| `tenant_direct` | 水电结算方式 |
| `join_public_share` | boolean | 默认 `true` | 是否参与公区均摊 |
| `status` | string | `draft` \| `active` \| `ended` | 合同状态 |
| `move_out_date` | string | 可空，日期 | 实际退租日 |
| `notes` | string | 可空 | 备注 |

约束：

- `room_id` 必须属于同一 `property_id`。
- 同一 `room_id` 同时最多 1 份 `active` 合同。
- 退租结清后：`status = ended`，写入 `move_out_date`。

### 6.3 `contract_fixed_fees` 合同固定杂费

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `receivable_contract_id` | string | FK → `receivable_contracts.id` | 所属出租合同 |
| `name` | string | 必填 | 如「网费」「卫生费」 |
| `amount_fen` | integer | 必填，≥0 | 每期金额 |
| `cycle` | string | 默认 `monthly` | MVP 按月 |
| `notes` | string | 可空 | 备注 |

### 6.4 `receivable_bills` 应收账单

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `receivable_contract_id` | string | FK → `receivable_contracts.id` | 来源合同 |
| `property_id` | string | FK | 冗余 |
| `room_id` | string | FK | 冗余 |
| `tenant_id` | string | FK | 冗余 |
| `bill_type` | string | `monthly` \| `deposit` \| `other`，默认 `monthly` | 月租账单 / 押金账单 / 其他 |
| `bill_month` | string | `YYYY-MM` | 权责归属月，利润统计用 |
| `period_start` | string | 日期 | 账期起 |
| `period_end` | string | 日期 | 账期止 |
| `due_date` | string | 日期 | 应收日 |
| `rent_amount_fen` | integer | ≥0 | 本期租金 |
| `utility_amount_fen` | integer | ≥0 | 水电燃气合计 |
| `fixed_fee_amount_fen` | integer | ≥0 | 固定杂费合计 |
| `other_amount_fen` | integer | ≥0 | 其他加收 |
| `discount_amount_fen` | integer | ≥0 | 优惠与抹零合计 |
| `total_amount_fen` | integer | ≥0 | 应收合计 |
| `paid_amount_fen` | integer | ≥0 | 已收现金合计 |
| `offset_amount_fen` | integer | ≥0，默认 0 | 退租结算抵扣合计，不是新的现金流入 |
| `status` | string | `unpaid` \| `partial` \| `paid` \| `cancelled` | 状态 |
| `notes` | string | 可空 | 备注 |
| `last_reminded_at` | string | 可空 | 最近一次生成催租内容的时间 |

合计公式：

```
total_amount_fen = rent_amount_fen
                 + utility_amount_fen
                 + fixed_fee_amount_fen
                 + other_amount_fen
                 - discount_amount_fen

约束：total_amount_fen >= 0
```

收款与抹零回写：

```
paid_amount_fen = Σ payment_records.amount_fen
                  （同一 receivable_bill_id 且未删除）

discount_amount_fen = 出账时优惠
                    + Σ payment_records.waive_amount_fen
                    + 账单上手动追加的抹零
                    （具体落在明细行 item_type = discount）

settled_amount_fen = paid_amount_fen + offset_amount_fen

unpaid  : settled_amount_fen = 0 且未取消
partial : 0 < settled_amount_fen < total_amount_fen
paid    : settled_amount_fen >= total_amount_fen
cancelled: 作废，不参与待收与利润
```

逾期展示（不单独存状态值）：

```
is_overdue = status ∈ {unpaid, partial} AND due_date < 今天
```

同一合同同一 `bill_month` 只允许一张未删除且未取消的 `bill_type = monthly` 月账单。退租当月可另出结算，不重复生成第二张月租账单。

押金单独成账：签约后生成一张 `bill_type = deposit` 的应收账单，`rent_amount_fen = 0`，押金金额记入 `other_amount_fen`，明细行 `item_type = deposit`。押金账单可走同一套部分收款，收款记录 `purpose = tenant_deposit`。押金账单不进入经营收入与摊销利润。同一合同最多一张未取消的押金账单。

### 6.5 `receivable_bill_items` 应收账单明细

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `receivable_bill_id` | string | FK → `receivable_bills.id` | 所属账单 |
| `item_type` | string | 见下表 | 明细类型 |
| `title` | string | 必填 | 展示名称 |
| `quantity` | number | 可空 | 用量 |
| `unit_price_yuan` | number | 可空 | 单价快照，单位元，最多 4 位小数 |
| `amount_fen` | integer | 必填 | 本行金额；优惠行为正数，合计时减去 |
| `meter_reading_id` | string | 可空 | 来源抄表 |
| `utility_allocation_item_id` | string | 可空 | 来源公摊明细 |
| `fixed_fee_id` | string | 可空 | 来源固定杂费 |
| `sort_order` | integer | 默认 0 | 展示顺序 |

`item_type` 枚举：

| 值 | 含义 | 计入账单哪一栏 |
| --- | --- | --- |
| `rent` | 租金 | `rent_amount_fen` |
| `deposit` | 押金 | 押金账单计入 `other_amount_fen`，统计时排除 |
| `water` | 房间水费 | `utility_amount_fen` |
| `electricity` | 房间电费 | `utility_amount_fen` |
| `gas` | 房间燃气费 | `utility_amount_fen` |
| `public_utility` | 公摊水电燃气 | `utility_amount_fen` |
| `fixed_fee` | 固定杂费 | `fixed_fee_amount_fen` |
| `other` | 其他加收 | `other_amount_fen` |
| `discount` | 优惠 / 抹零 | `discount_amount_fen` |

账单头上的分项金额必须等于对应明细行之和，保存时校验。

### 6.6 `payment_records` 收款记录

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `receivable_bill_id` | string | FK → `receivable_bills.id` | 对应应收账单 |
| `property_id` | string | FK | 冗余 |
| `room_id` | string | FK | 冗余 |
| `tenant_id` | string | FK | 冗余 |
| `amount_fen` | integer | 必填，≥0 | 本笔实收；允许为 0（仅抹零时） |
| `waive_amount_fen` | integer | 必填，默认 0，≥0 | 本笔同时抹零的金额 |
| `paid_at` | string | 必填，ISO 8601 | 实际收款时间 |
| `method` | string | `wechat_transfer` \| `cash` \| `bank` \| `other` | 收款方式 |
| `purpose` | string | `bill` \| `tenant_deposit` \| `move_out_topup` \| `other`，默认 `bill` | 区分账单收款、押金与退租补缴 |
| `notes` | string | 可空 | 备注；抹零时必填原因 |

约束：

- `amount_fen + waive_amount_fen > 0`。
- 保存后回写账单 `paid_amount_fen`、`discount_amount_fen`、`total_amount_fen`、`status`。
- 已结清账单不允许再登记超额实收；若需调整，先软删除错误收款再重记。结清判断使用 `paid_amount_fen + offset_amount_fen`。

---

## 7. 抄表、公摊与退租

### 7.1 `meters` 表计

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `property_id` | string | FK → `properties.id` | 所属房源 |
| `room_id` | string | 可空，FK → `rooms.id` | 房间表必填；公区表为空；整租总表写入该房源默认房间 |
| `meter_type` | string | `water` \| `electricity` \| `gas` | 表类型 |
| `scope` | string | `room` \| `public` \| `whole_unit` | 房间表 / 公区表 / 整租总表 |
| `name` | string | 必填 | 如「A间电表」「公区水表」 |
| `unit` | string | `kWh` \| `m3` | 计量单位 |
| `unit_price_yuan` | number | ≥0，最多 4 位小数 | 当前单价（元） |
| `last_reading_value` | number | 可空 | 最近一次有效读数 |
| `last_reading_at` | string | 可空，日期 | 最近抄表日 |
| `is_active` | boolean | 默认 `true` | 停用后不再出现在集中抄表页 |
| `notes` | string | 可空 | 备注 |

约束：

- `scope = room` ⇒ `room_id` 必填，且房间属于该房源。
- `scope = public` ⇒ `room_id` 为空。
- `scope = whole_unit` ⇒ 保存时绑定该房源默认房间；历史数据若 `room_id` 为空，入账与退租仍按整租总表归集到该房源。
- `scope = whole_unit` ⇒ 用于整租总表，费用记入该房源唯一房间。

### 7.2 `meter_readings` 抄表记录

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `meter_id` | string | FK → `meters.id` | 表计 |
| `property_id` | string | FK | 冗余 |
| `room_id` | string | 可空 | 冗余 |
| `reading_at` | string | 必填，日期 | 抄表日 |
| `previous_value` | number | 必填，≥0 | 上次读数 |
| `current_value` | number | 必填，≥0 | 本次读数 |
| `usage_value` | number | 必填，≥0 | 用量 |
| `unit_price_yuan` | number | 必填 | 单价快照 |
| `amount_fen` | integer | 必填，≥0 | 本表本次费用 |
| `is_meter_reset` | boolean | 默认 `false` | 换表或归零 |
| `photo_attachment_ids` | string[] | 默认 `[]` | 拍照存证 |
| `billing_status` | string | `unbilled` \| `allocated` \| `billed` \| `settled_in_move_out` | 入账状态 |
| `receivable_bill_id` | string | 可空 | 已并入的应收账单 |
| `notes` | string | 可空 | 备注 |

用量与金额：

```
若 is_meter_reset = false：
    要求 current_value >= previous_value
    usage_value = current_value - previous_value

若 is_meter_reset = true：
    usage_value 由人工确认，且 notes 必填

amount_fen = round(usage_value * unit_price_yuan * 100)
```

`round` 为四舍五入到分。保存成功后回写 `meters.last_reading_value` 与 `last_reading_at`。

同一表计同一天允许补抄，但后一次的 `previous_value` 必须等于该表当前 `last_reading_value`。

### 7.3 `utility_allocations` 公摊单

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `property_id` | string | FK → `properties.id` | 房源 |
| `source_meter_reading_id` | string | FK → `meter_readings.id` | 公区表本次抄表 |
| `period_start` | string | 日期 | 分摊所属期起 |
| `period_end` | string | 日期 | 分摊所属期止 |
| `method` | string | `equal_occupied_rooms` \| `manual` \| `by_occupied_days` | MVP 仅前两种可选用；第三种预留二期 |
| `total_amount_fen` | integer | ≥0 | 待分摊总额，通常等于来源抄表 `amount_fen` |
| `occupied_room_count` | integer | ≥0 | 参与分摊的在租房间数 |
| `notes` | string | 可空 | 备注 |

均摊算法（`equal_occupied_rooms`）：

```
参与房间 = 该房源下 status = occupied
         且生效合同 join_public_share = true
         且合同 utility_settle_mode = meter_plus_share
         的房间，按 room_code 排序

n = 参与房间数
若 n = 0：不允许保存均摊，改为手工指定或暂不分摊

base = floor(total_amount_fen / n)
remainder = total_amount_fen - base * n

按排序后的房间依次分配：
  前 remainder 间：amount_fen = base + 1
  其余：amount_fen = base
share_ratio = 1 / n
```

手工分摊（`manual`）：

```
Σ items.amount_fen = total_amount_fen
每条 amount_fen >= 0
```

### 7.4 `utility_allocation_items` 公摊明细

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `allocation_id` | string | FK → `utility_allocations.id` | 公摊单 |
| `property_id` | string | FK | 冗余 |
| `room_id` | string | FK → `rooms.id` | 分到哪一间 |
| `tenant_id` | string | 可空 | 当时租客 |
| `receivable_contract_id` | string | 可空 | 当时合同 |
| `share_ratio` | number | 可空 | 均摊时为 1/n；手工可空 |
| `amount_fen` | integer | ≥0 | 该房间承担金额 |
| `is_manual_override` | boolean | 默认 `false` | 是否手工改过 |
| `receivable_bill_id` | string | 可空 | 已并入的账单 |
| `settled_in_move_out` | boolean | 默认 `false` | 退租结清时标记，避免转给下一任租客 |

### 7.5 `move_out_settlements` 退租结算单

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `receivable_contract_id` | string | FK → `receivable_contracts.id` | 退租合同 |
| `property_id` | string | FK | 冗余 |
| `room_id` | string | FK | 冗余 |
| `tenant_id` | string | FK | 冗余 |
| `move_out_date` | string | 必填，日期 | 退租日 |
| `deposit_fen` | integer | ≥0 | 自动带出合同押金 |
| `unpaid_rent_fen` | integer | ≥0 | 未结租金（可与历史未结账单合并展示） |
| `unpaid_bill_fen` | integer | ≥0 | 其他未结清应收账单余额 |
| `final_utility_fen` | integer | ≥0 | 最后一次抄表尚未入账的水电 |
| `cleaning_deduction_fen` | integer | ≥0 | 卫生扣款 |
| `damage_deduction_fen` | integer | ≥0 | 损坏扣款 |
| `penalty_fen` | integer | ≥0 | 违约金 |
| `other_deduction_fen` | integer | ≥0 | 其他扣款 |
| `other_refund_fen` | integer | ≥0 | 其他应退 |
| `net_amount_fen` | integer | 可正可负可零 | 净额 |
| `status` | string | `draft` \| `confirmed` \| `settled` \| `cancelled` | 状态 |
| `settled_at` | string | 可空 | 结清时间 |
| `confirmation_text` | string | 可空 | 确认明细文本快照 |
| `notes` | string | 可空 | 备注 |

净额公式：

```
net_amount_fen = deposit_fen
               + other_refund_fen
               - unpaid_rent_fen
               - unpaid_bill_fen
               - final_utility_fen
               - cleaning_deduction_fen
               - damage_deduction_fen
               - penalty_fen
               - other_deduction_fen
```

解释：

| `net_amount_fen` | 含义 | 结清时资金动作 |
| --- | --- | --- |
| > 0 | 应退租客 | 登记一笔退押金/退款现金流出 |
| < 0 | 租客需补缴 | 登记一笔补缴现金流入，金额为绝对值 |
| = 0 | 两清 | 无额外收付 |

未结清余额：

```
某应收账单余额 = total_amount_fen - paid_amount_fen - offset_amount_fen
unpaid_bill_fen 默认带出该合同下所有未结清账单余额之和
```

为避免与「最后水电」重复，已计入 `unpaid_bill_fen` 的水电不再计入 `final_utility_fen`。`final_utility_fen` 只含 `billing_status = unbilled` 的退租抄表。

状态与房间：

- `draft` / `confirmed`：房间保持在租。
- `settled`：合同 `ended`，房间 `vacant`，相关抄表改为 `settled_in_move_out`。
- 同一合同同时最多 1 张未取消且未结清的结算单。

### 7.6 `move_out_settlement_items` 退租结算明细

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `settlement_id` | string | FK → `move_out_settlements.id` | 结算单 |
| `item_type` | string | 见下 | 明细类型 |
| `title` | string | 必填 | 展示名 |
| `amount_fen` | integer | 必填 | 正数表示金额绝对值 |
| `direction` | string | `refund_to_tenant` \| `charge_tenant` | 退给租客 / 向租客扣或收 |
| `meter_reading_id` | string | 可空 | 来源抄表 |
| `receivable_bill_id` | string | 可空 | 来源未结账单 |
| `sort_order` | integer | 默认 0 | 展示顺序 |

`item_type`：`deposit` \| `unpaid_rent` \| `unpaid_bill` \| `final_utility` \| `cleaning` \| `damage` \| `penalty` \| `other_deduction` \| `other_refund`。

### 7.7 `attachments` 附件

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| 公共字段 |  |  |  |
| `owner_type` | string | `meter_reading` \| `receivable_contract` \| `payable_contract` \| `settlement` \| `property` | 所属对象类型 |
| `owner_id` | string | 必填 | 所属对象 id |
| `local_path` | string | 必填 | 小程序本地文件路径 |
| `mime_type` | string | 可空 | 如 `image/jpeg` |
| `file_size` | integer | 可空 | 字节数 |
| `notes` | string | 可空 | 备注 |

---

## 8. 利润与现金流公式

统计范围：指定 `property_id` + 自然月 `YYYY-MM`。已删除、已取消记录一律排除。

### 8.1 视角 A：本月实收实付现金流

按**资金实际发生时间**落入该月统计。

经营性流入：

```
cash_in_operating =
    Σ payment_records.amount_fen
      （paid_at 落在该月，
        purpose ∈ {bill, move_out_topup}，
        对应账单未取消，
        且对应账单 bill_type ≠ deposit）
```

退租补缴使用 `purpose = move_out_topup` 的收款记录，不再另从结算单重复加总。

经营性流出：

```
cash_out_operating =
    Σ payable_payment_records.amount_fen
      （paid_at 落在该月，
        purpose = bill，
        对应应付账单 bill_type ∈ {rent, other}）
```

退给租客的净额视为退还押金（扣除未结费用后的余额），计入押金流出，不计入经营现金流出。若扣款大于押金，差额由租客补缴，补缴记经营流入。

押金现金流（单独展示，不进入经营利润）：

```
deposit_in  =
    Σ payment_records.amount_fen
      （paid_at 落在该月，purpose = tenant_deposit）
  + 当月原房东退回的押金（若发生，用 purpose = landlord_deposit 的反向记录或备注登记）

deposit_out =
    Σ 当月已结清退租单中实际退给租客的金额
      （status = settled，settled_at 落在该月，net_amount_fen > 0，取 net_amount_fen）
  + Σ payable_payment_records.amount_fen
      （paid_at 落在该月，purpose = landlord_deposit）
```

```
operating_cash_net = cash_in_operating - cash_out_operating
```

`purpose` 口径：

| 收款 `purpose` | 含义 | 计入经营现金流入 | 计入押金流入 |
| --- | --- | --- | --- |
| `bill` | 月租或其他经营账单收款 | 是 | 否 |
| `tenant_deposit` | 收租客押金 | 否 | 是 |
| `move_out_topup` | 退租补缴 | 是 | 否 |
| `other` | 其他 | 默认否 | 默认否 |

| 付款 `purpose` | 含义 | 计入经营现金流出 | 计入押金流出 |
| --- | --- | --- | --- |
| `bill` | 付原房东租金或其他经营应付 | 是 | 否 |
| `landlord_deposit` | 付给原房东的押金 | 否 | 是 |
| `other` | 其他 | 默认否 | 默认否 |

### 8.2 视角 B：摊销后真实利润

按**权责归属月**统计，回答「这套房这个月经营上赚不赚」。

收入：

```
accrual_income =
    Σ receivable_bills.total_amount_fen
      （bill_month = 该月，
        bill_type ∈ {monthly, other}，
        status ≠ cancelled）
```

`total_amount_fen` 已扣除优惠与抹零，已包含租金、水电、杂费。`bill_type = deposit` 的押金账单不进入收入。

支出：

```
landlord_rent_amortized = 该月覆盖到的生效收房合同之 monthly_rent_fen
```

若该月合同只覆盖部分天数，MVP 仍按整月 `monthly_rent_fen` 摊销；若需按天折算，作为待确认增强，不在默认公式内。

```
unrecovered_utility_cost =
    当月该房源已抄表确认的水电燃气成本
  - 当月已向租客入账的水电燃气收入
```

家庭自用简化口径（MVP 默认）：

- 若水电均向租客按抄表收取，且公摊已分完，则 `unrecovered_utility_cost` 通常接近 0。
- 空置房间应承担但未向租客收取的公摊或总表费用，计入未收回水电成本。
- 无总表、水电由租客自理时，该项为 0。

```
other_payable_cost = 当月 bill_type = other 且已确认的应付金额
                     （按账单 period 归属月；若跨月，MVP 计入 period_start 所在月）

amortized_profit = accrual_income
                 - landlord_rent_amortized
                 - unrecovered_utility_cost
                 - other_payable_cost
```

### 8.3 两视角为何会不同

| 情形 | 现金流 | 摊销利润 |
| --- | --- | --- |
| 本月向原房东季付三个月租金 | 流出三个月租金 | 只扣一个月租金 |
| 租客本月预付了下月房租 | 本月流入增加 | 仍记在下月 `bill_month` |
| 租客本月只付了部分租金 | 只计入已收部分 | 仍按账单全额计入收入 |
| 收取或退还押金 | 押金栏变动 | 不影响 |

看板必须同时给出两个数字，并附简短说明，避免误判。

### 8.4 工作台 7 天提醒（计算规则，不单建表）

窗口：`今天` 至 `今天+7天`，并包含已逾期未完成事项。

```
待收租：receivable_bills
        status ∈ {unpaid, partial}
        AND bill_type ∈ {monthly, other}
        AND due_date <= 今天+7天
        （含已逾期仍未结清）

租客合同到期：receivable_contracts
        status = active
        AND end_date <= 今天+7天
        （含已过期但仍未办理退租的合同）

应付原房东：payable_bills
        status ∈ {unpaid, partial}
        AND bill_type ∈ {rent, other}
        AND due_date <= 今天+7天
        （含已逾期仍未付清）
```

### 8.5 退租结算的入账口径

退租结清时按净额处理，避免押金与经营收支混在一起：

1. 结算单把未结月租、未结水电、扣款从押金中扣减，得到 `net_amount_fen`。
2. 被扣减的未结应收账单，增加 `offset_amount_fen` 直至结清，并在账单 `notes` 写明「退租结算抵扣」。`paid_amount_fen` 保持原现金收款不变。抵扣**不计入**当月经营现金流入。
3. `net_amount_fen > 0`：实际退给租客，计入当月押金流出。
4. `net_amount_fen < 0`：登记 `purpose = move_out_topup` 的收款，计入当月经营现金流入。
5. 卫生、损坏、违约金等扣款：计入退租当月摊销利润的其他收入。实现上生成一张 `bill_type = other` 的应收账单，`bill_month` 为退租月，并用结算抵扣结清；该账单计入 `accrual_income`，不产生新的经营现金流入。
6. 押金本身始终不进入 `accrual_income`。

---

## 9. 系统配置、备份与导入导出

### 9.1 `db.meta`（Storage 单例，不按行软删除）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `schema_version` | string | 当前库结构版本，初始 `1.0.0` |
| `app_version` | string | 写出该库时的应用版本 |
| `created_at` | string | 本机账本初始化时间 |
| `updated_at` | string | 最近一次业务写入时间 |
| `last_backup_at` | string | 最近一次成功导出备份的时间 |
| `last_backup_checksum` | string | 最近一次备份校验值 |
| `device_label` | string | 本机备注名，如「主记账手机」 |
| `record_counts` | object | 各集合未删除条数，便于核对 |

### 9.2 `app_settings`（建议单行）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| 公共字段 |  |  |
| `reminder_days` | integer | 默认 7 |
| `backup_warn_days` | integer | 超过多少天未备份则提示，默认 7 |
| `currency` | string | 默认 `CNY` |
| `default_payment_day` | integer | 默认收租日，默认 1 |
| `remind_footer_text` | string | 催租文本结尾句 |
| `whole_unit_room_name` | string | 默认「整套」 |
| `voice_enabled` | boolean | 是否开启语音快捷录入，默认 `true` |
| `voice_lang` | string | `zh-CN` / `zh-TW` / `en-US` / `ja-JP`，默认 `zh-CN` |
| `voice_engine` | string | `wechat_system_free`（默认免费）或 `cloud_ai_reserved`（二期预留，不发起网络请求） |
| `voice_confirm_vibrate` | boolean | 解析成功时震动并二次确认，默认 `true` |
| `sync_enabled` | boolean | 是否开启云端多端共享，默认 `false` |
| `provider` | string | `wxcloud`（默认，微信云开发）或 `http`（Cloudflare / HTTP 双线） |
| `wxCloudEnvId` | string | 微信云环境 ID，默认 `your-cloud-env-id` |
| `wxCloudFunctionName` | string | 云函数名，默认 `syncLedger` |
| `sync_mode` | string | `auto` / `domestic_only` / `overseas_only`，默认 `auto` |
| `sync_domestic_url` | string | 国内线路，默认空 |
| `sync_overseas_url` | string | 海外线路，默认 `https://api.sublog.cloud` |
| `sync_workspace_id` | string | 工作区 ID，默认 `demo-family-space` |
| `sync_token` | string | 同步口令，只存本机；导出 JSON 备份时清空 |
| `sync_last_at` | string | 上次成功同步的服务端时间 |
| `sync_last_endpoint` | string | 上次成功线路地址 |
| `sync_last_route_label` | string | 上次成功线路名称 |

v0.3.1 / v0.4.0 / v0.5.0 / v0.5.1 备份若缺少语音、同步或通道字段，导入后自动补默认值。导出备份不包含同步口令明文；导入时强制校验 `checksum`。切换 `sync_workspace_id`、`provider`、`sync_mode` 或线路地址后，`sync_last_at` 自动重置。

微信云开发集合（v0.6.1，不在小程序本地 Storage 内）：

| 集合 | 用途 | 关键字段 |
| --- | --- | --- |
| `sublet_sync_workspaces` | 首次推送时锁定工作区口令哈希 | `workspace_id`，`tokenHash`（SHA-256） |
| `sublet_sync_records` | 文字/数字同步记录 | `workspace_id`，`table_name`，`record_id`，`updated_at`，`is_deleted`，`payload_json`，`server_updated_at` |

集合权限须为「仅管理端可读写」。云函数 `syncLedger` 提供 `health` / `push` / `pull`，安全规则与 v0.5.1 `cloud-worker` 一致：`workspace_id` 正则、24 项实体白名单、超过服务器时间 24 小时的 `updated_at` 钳位到服务器时间、按 UTF-8 字节计算大小上限、`server_updated_at >= since` 分页拉取并返回 `has_more` / `next_since` / `next_skip`、剥离照片字段、`tokenHash` 以 `crypto.timingSafeEqual` 比较。

### 9.3 `schema_migrations`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| 公共字段 |  |  |
| `from_version` | string | 升级前版本 |
| `to_version` | string | 升级后版本 |
| `applied_at` | string | 执行时间 |
| `notes` | string | 说明 |

### 9.4 备份文件 `backup_metadata`（位于 JSON 文件头，不入库）

全量备份 JSON 结构：

```json
{
  "backup_metadata": {
    "format": "personal-sublet-backup",
    "schema_version": "1.0.0",
    "app_version": "0.2.0",
    "exported_at": "2026-12-24T21:00:00+08:00",
    "device_label": "主记账手机",
    "checksum": "fnv1a-xxxxxxxx",
    "record_counts": {
      "properties": 0,
      "rooms": 0
    },
    "includes_soft_deleted": true,
    "includes_photo_binaries": false
  },
  "collections": {
    "properties": [],
    "rooms": [],
    "landlords": [],
    "payable_contracts": [],
    "payable_bills": [],
    "payable_payment_records": [],
    "tenants": [],
    "receivable_contracts": [],
    "contract_fixed_fees": [],
    "receivable_bills": [],
    "receivable_bill_items": [],
    "payment_records": [],
    "meters": [],
    "meter_readings": [],
    "utility_allocations": [],
    "utility_allocation_items": [],
    "move_out_settlements": [],
    "move_out_settlement_items": [],
    "attachments": [],
    "app_settings": [],
    "schema_migrations": []
  }
}
```

校验规则：

1. `format` 必须为 `personal-sublet-backup`。
2. `schema_version` 高于当前应用支持版本：按数值 semver 比较后拒绝导入，提示先升级小程序。
3. `schema_version` 低于当前版本：先按迁移链升级到当前版本，再导入。
4. 每条记录必须有合法 UUID `id` 与公共字段。
5. 外键必须能在同文件对应集合中找到（软删除记录也算存在）。
6. `checksum` 与 `collections` 重算结果不一致：拒绝导入。MVP 使用稳定的 FNV-1a 校验值，格式为 `fnv1a-` 加 8 位十六进制。
7. 任一校验失败：保持当前账本不变。

导入策略（MVP）：

1. 先自动把当前账本导出为本地快照。
2. 用户确认后整库替换。
3. 写入新的 `db.meta`，`last_backup_at` 可保留为本次导入时间，并提示再导出一份。

照片：默认 `includes_photo_binaries = false`，只备份 `attachments.local_path`。换机恢复后，旧路径通常失效，账本数字仍完整。若确认需要含图备份，再扩展为包内 Base64 或另行导出图片清单。

### 9.5 CSV 导出

每种业务表一个 CSV，UTF-8（带 BOM，便于 Excel 直接打开）。金额同时给出「分」与「元」两列。日期保持 `YYYY-MM-DD`。不导出软删除记录（备份 JSON 仍保留）。

建议首批 CSV：

- 房源、房间、原房东、租客
- 收房合同、应付账单、付款记录
- 出租合同、应收账单、账单明细、收款记录
- 抄表记录、公摊明细
- 退租结算单

---

## 10. 完整性约束汇总

1. 所有 FK 指向的记录必须存在；被引用记录软删除后，历史账单仍保留原 id，界面显示「已删除资料」快照名。
2. 合同上的 `property_id` / `room_id` / `tenant_id` / `landlord_id` 与主数据一致。
3. 账单冗余外键与合同一致。
4. 金额字段为整数分；单价为元、最多 4 位小数。
5. 收款、付款金额不得为负。
6. 账单头金额与明细合计一致；`offset_amount_fen` 只来自已结清退租单，且不超过账单余额。
7. 公摊明细合计等于公摊单总额。
8. 退租净额与头字段公式一致。
9. 同一房间、同一房源的生效合同唯一性见上文。
10. 导入导出以 `schema_version` 为准，禁止静默丢字段。

---

## 11. 本地 Storage key 约定

| key | 内容 |
| --- | --- |
| `db.meta` | 元数据单例 |
| `db.properties` | `properties` 数组 |
| `db.rooms` | `rooms` 数组 |
| `db.landlords` | `landlords` 数组 |
| `db.payable_contracts` | 数组 |
| `db.payable_bills` | 数组 |
| `db.payable_payment_records` | 数组 |
| `db.tenants` | 数组 |
| `db.receivable_contracts` | 数组 |
| `db.contract_fixed_fees` | 数组 |
| `db.receivable_bills` | 数组 |
| `db.receivable_bill_items` | 数组 |
| `db.payment_records` | 数组 |
| `db.meters` | 数组 |
| `db.meter_readings` | 数组 |
| `db.utility_allocations` | 数组 |
| `db.utility_allocation_items` | 数组 |
| `db.move_out_settlements` | 数组 |
| `db.move_out_settlement_items` | 数组 |
| `db.attachments` | 数组 |
| `db.app_settings` | 数组（通常 1 条） |
| `db.schema_migrations` | 数组 |

Step 2 起，业务代码只通过 `storage` 适配层访问这些 key。

---

## 12. 与页面的对应关系（摘要）

| 页面动作 | 主要读写集合 |
| --- | --- |
| 工作台房态与 7 天待办 | `rooms` `receivable_bills` `receivable_contracts` `payable_bills` |
| 新建房源 | `properties` `rooms`，整租时自动写默认房间 |
| 收房合同 | `landlords` `payable_contracts` `payable_bills` |
| 入住签约 | `tenants` `receivable_contracts` `contract_fixed_fees` `rooms` |
| 集中抄表 | `meters` `meter_readings` `attachments` `utility_allocations` `utility_allocation_items` |
| 出账 | `receivable_bills` `receivable_bill_items` |
| 部分收款 | `payment_records` 回写 `receivable_bills` |
| 退租结算 | `move_out_settlements` `move_out_settlement_items` 回写合同与房间 |
| 利润统计 | 按第 8 节只读汇总 |
| 备份恢复 | 全部集合 + `db.meta` |

完整路由见 [PAGES.md](./PAGES.md)。


---

## 13. v0.7.0 新增表与字段

四张新表都带公共字段 `id`（UUID）、`created_at`、`updated_at`、`is_deleted`。金额为整数分，字段名以 `_cents` 结尾，不允许负数。除 `prospect_leads` 外 `property_id` 必填；`room_id` 可空，填写时必须属于该房源。

### 13.1 maintenance_tickets 维修工单
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| property_id / room_id / tenant_id | string | 归属 |
| title / description | string | 报修内容，title 必填 |
| category | string | 分诊类别，未填时由本地引擎判断 |
| urgency | string | high / medium / low |
| status | string | open / in_progress / done |
| ai_triage_json | string | 分诊结果 JSON |
| cost_cents | integer | 维修费用 |
| synced_expense_id | string | 已写入的杂费 id，用于防止重复记账 |
| photo_paths | string[] | 仅本机，不同步 |
| resolved_at | string | 完工时间 |

### 13.2 misc_expenses 杂费
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| property_id / room_id | string | 归属 |
| category | string | 见 `EXPENSE_CATEGORIES` |
| amount_cents | integer | 大于 0 |
| expense_date | string | YYYY-MM-DD，决定计入哪个月 |
| notes | string | 备注 |
| source | string | manual / maintenance / smart_entry |
| receipt_photo_path | string | 仅本机，不同步 |

### 13.3 prospect_leads 看房客户
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| property_id / room_id | string | 意向房源，可空 |
| name / contact_hint | string | 称呼（必填）、联系方式备注 |
| budget_cents | integer | 预算 |
| expected_move_in | string | 期望入住日 |
| status | string | new / viewed / negotiating / signed / lost |
| notes | string | 备注 |

### 13.4 inspection_checklists 验房清单
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| property_id / room_id / contract_id | string | 归属 |
| check_type | string | move_in / move_out |
| items_json | string | `[{name, ok, note}]`，上限 3800 字符 |
| summary_notes | string | 总结 |
| photo_paths | string[] | 仅本机，不同步 |
| checked_at | string | 验房日期 |

### 13.5 app_settings 新增
| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| ai_cloud_enabled | false | 云端 AI 开关 |
| ai_model | deepseek-v4.1-flash | 另可选 hy4-flash、hy4；其它值回到默认 |

### 13.6 同步与备份
- 同步白名单共 28 项（原 24 项 + 上述 4 张表），三端一致。
- 上传前剥离 `photo_paths`、`receipt_photo_path` 等照片字段，服务端再次剥离；合并时保留本机值。
- 备份包含 4 张新表。导入缺少这些表的旧备份时按空表处理，校验和按旧格式计算；新备份缺表则校验失败。

### 13.7 利润计算新增输出
`misc_expense_fen`、`total_cost_fen`、`true_net_profit_fen`、`roi_pct`；现金流新增 `misc_cash_out_fen`、`cash_net_after_misc_fen`。原有字段不变。
