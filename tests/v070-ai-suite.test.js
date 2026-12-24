// v0.7.0 AI 全能管家回归测试。全部为模拟数据，不联网。
const fs = require('fs');
const path = require('path');
const { resetDb, assert, assertEqual, root } = require('./helpers');
const db = require('../miniprogram/storage/db');
const keys = require('../miniprogram/storage/keys');
const backup = require('../miniprogram/storage/backup');
const { checksumCollections } = require('../miniprogram/utils/checksum');
const { today, addDays, formatMonth } = require('../miniprogram/utils/date');
const { isUuid } = require('../miniprogram/utils/uuid');
const { bootstrap } = require('../miniprogram/services/bootstrap');
const propertyService = require('../miniprogram/services/property-service');
const contractService = require('../miniprogram/services/contract-service');
const billService = require('../miniprogram/services/bill-service');
const meterService = require('../miniprogram/services/meter-service');
const settingsService = require('../miniprogram/services/settingsService');
const syncService = require('../miniprogram/services/syncService');
const ops = require('../miniprogram/services/ops-service');
const aiService = require('../miniprogram/services/aiService');
const entryService = require('../miniprogram/services/smart-entry-service');
const insightsService = require('../miniprogram/services/insights-service');
const { getPropertyStats } = require('../miniprogram/services/stats-service');
const engine = require('../miniprogram/domain/aiEngine');
const syncEngine = require('../miniprogram/domain/syncEngine');
const { amortizedProfitForProperty, cashFlowForProperty } = require('../miniprogram/domain/profit');
const cloudLogic = require('../cloudfunctions/syncLedger/logic');

const NEW_TABLES = ['maintenance_tickets', 'misc_expenses', 'prospect_leads', 'inspection_checklists'];
const PET_MD5 = { kaidan: 'b79f947ca5c7c5b6e1368b10ee12da6a', magao: 'f3eb47c74de4d4747ccf3d4a1dcf113b', maqiu: '831c772b2998c4d4d981a972e0803eb4' };
const FAST = { retry_delay_ms: 0 };

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(function () {
    passed += 1;
    console.log('PASS [v0.7.0]:', name);
  });
}

function throws(fn, part) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  assert(err, '应当抛错：' + part);
  assert(String(err.message).indexOf(part) >= 0, '期望包含「' + part + '」，实际：' + err.message);
}

function seedHome() {
  resetDb();
  const home = propertyService.saveProperty({ name: '演示公寓', community: '演示花园', address: '演示路1号', rent_mode: 'shared', layout: '3室1厅', room_codes: ['A', '302'] });
  const landlord = propertyService.saveLandlord({ name: '演示房东' });
  const tenant = propertyService.saveTenant({ name: '王演示', phone: '13800001234' });
  const month = formatMonth(today());
  contractService.savePayableContract({ property_id: home.property.id, landlord_id: landlord.id, start_date: month + '-01', end_date: addDays(month + '-01', 364), monthly_rent_fen: 300000, deposit_fen: 0 });
  const roomA = home.rooms.filter(function (r) { return r.room_code === 'A'; })[0];
  const room302 = home.rooms.filter(function (r) { return r.room_code === '302'; })[0];
  const contract = contractService.saveReceivableContract({ property_id: home.property.id, room_id: room302.id, tenant_id: tenant.id, start_date: month + '-01', end_date: addDays(month + '-01', 364), monthly_rent_fen: 500000, deposit_fen: 0 });
  const bill = billService.generateMonthlyBill(contract.id, month).bill;
  return { pid: home.property.id, roomA: roomA, room302: room302, tenant: tenant, contract: contract, bill: bill, month: month };
}

function enableCloud() { aiService.saveAiConfig({ ai_cloud_enabled: true }); }

function mockAi(handler) {
  const calls = [];
  global.wx = { cloud: { extend: { AI: { createModel: function (provider) {
    return { generateText: function (req) {
      calls.push({ provider: provider, req: req });
      return Promise.resolve().then(function () { return handler(req, calls.length); });
    } };
  } } } } };
  return calls;
}

function say(content) { return { choices: [{ message: { role: 'assistant', content: content } }] }; }

function run() {
  const savedWx = global.wx;
  let home;
  return import('../cloud-worker/src/index.js').then(function (worker) {
    return test('1. 四张新表：UUID、公共字段、软删除', function () {
      home = seedHome();
      const at = { property_id: home.pid, room_id: home.roomA.id };
      const rows = {
        maintenance_tickets: ops.saveTicket(Object.assign({ title: '空调不制冷' }, at)),
        misc_expenses: ops.saveExpense(Object.assign({ category: 'cleaning', amount_cents: 15000 }, at)),
        prospect_leads: ops.saveLead(Object.assign({ name: '李示例' }, at)),
        inspection_checklists: ops.saveInspection(Object.assign({ check_type: 'move_in', items: ops.defaultInspectionItems() }, at))
      };
      NEW_TABLES.forEach(function (t) {
        const r = rows[t];
        assert(isUuid(r.id), t + ' UUID');
        assert(r.created_at && r.updated_at && r.is_deleted === false, t + ' 公共字段');
      });
      assertEqual(rows.maintenance_tickets.status, 'open');
      assertEqual(rows.misc_expenses.expense_date, today());
      ops.saveLead({ id: rows.prospect_leads.id, status: 'viewed' });
      assertEqual(db.get('prospect_leads', rows.prospect_leads.id).name, '李示例', '局部更新不丢字段');
      ops.deleteTicket(rows.maintenance_tickets.id);
      ops.deleteExpense(rows.misc_expenses.id);
      ops.deleteLead(rows.prospect_leads.id);
      ops.deleteInspection(rows.inspection_checklists.id);
      NEW_TABLES.forEach(function (t) {
        assertEqual(db.list(t).length, 0, t);
        assertEqual(db.list(t, { includeDeleted: true })[0].is_deleted, true, t + ' 软删除');
      });
      throws(function () { ops.saveLead({ id: rows.prospect_leads.id, status: 'lost' }); }, '已被删除');
    }).then(function () {
      return test('2. 金额、归属与长度校验', function () {
        home = seedHome();
        const other = propertyService.saveProperty({ name: '另一套', rent_mode: 'whole' });
        throws(function () { ops.saveExpense({ property_id: home.pid, amount_cents: -100 }); }, '不能为负数');
        throws(function () { ops.saveExpense({ property_id: home.pid, amount_cents: 0 }); }, '大于 0');
        throws(function () { ops.saveExpense({ property_id: home.pid, amount_cents: 'abc' }); }, '格式不正确');
        throws(function () { ops.saveExpense({ amount_cents: 100 }); }, '请选择房源');
        throws(function () { ops.saveExpense({ property_id: home.pid, room_id: other.rooms[0].id, amount_cents: 100 }); }, '不属于');
        throws(function () { ops.saveTicket({ property_id: home.pid, title: '漏水', cost_cents: -1 }); }, '不能为负数');
        throws(function () { ops.saveTicket({ property_id: home.pid, title: '  ' }); }, '报修内容');
        throws(function () { ops.saveLead({ name: '客户', budget_cents: -1 }); }, '不能为负数');
        const long = ops.defaultInspectionItems().concat(Array.from({ length: 80 }, function (_, i) { return { name: '项目' + i, ok: false, note: '备注'.repeat(30) }; }));
        throws(function () { ops.saveInspection({ property_id: home.pid, check_type: 'move_in', items: long }); }, '太长');
      });
    }).then(function () {
      return test('3. 维修费用写入杂费：重复点击不重复记账，双向一致', function () {
        home = seedHome();
        const t = ops.saveTicket({ property_id: home.pid, room_id: home.room302.id, title: '换水龙头' });
        const done = ops.completeTicket(t.id, { cost_cents: 28000, log_expense: true });
        assertEqual(done.ticket.status, 'done');
        assert(done.ticket.resolved_at, 'resolved_at');
        assertEqual(done.expense.source, 'maintenance');
        assertEqual(done.expense.category, 'repair');
        ops.syncTicketCost(t.id);
        ops.completeTicket(t.id, { cost_cents: 30000, log_expense: true });
        assertEqual(ops.listExpenses().length, 1, '仍只有一条');
        assertEqual(ops.listExpenses()[0].amount_cents, 30000);
        ops.saveExpense({ id: done.expense.id, amount_cents: 32000 });
        assertEqual(db.get('maintenance_tickets', t.id).cost_cents, 32000, '改杂费同步工单');
        ops.completeTicket(t.id, { cost_cents: 0, log_expense: true });
        assertEqual(ops.listExpenses().length, 0, '费用清零撤回杂费');
        ops.completeTicket(t.id, { cost_cents: 5000, log_expense: true });
        ops.deleteExpense(ops.listExpenses()[0].id);
        assertEqual(db.get('maintenance_tickets', t.id).synced_expense_id, '', '删杂费后可重新入账');
        ops.syncTicketCost(t.id);
        ops.deleteTicket(t.id);
        assertEqual(ops.listExpenses().length, 1, '删工单保留已花的钱');
      });
    }).then(function () {
      return test('4. 真实净利扣杂费，原有利润字段不变', function () {
        home = seedHome();
        const snap = function () { return db.exportCollections(true); };
        const before = amortizedProfitForProperty(snap(), home.pid, home.month);
        const cashBefore = cashFlowForProperty(snap(), home.pid, home.month);
        assertEqual(before.true_net_profit_fen, before.amortized_profit_fen);
        ops.saveExpense({ property_id: home.pid, category: 'internet', amount_cents: 10000, expense_date: home.month + '-01' });
        const gone = ops.saveExpense({ property_id: home.pid, category: 'other', amount_cents: 99900, expense_date: home.month + '-01' });
        ops.deleteExpense(gone.id);
        ops.saveExpense({ property_id: home.pid, category: 'other', amount_cents: 7700, expense_date: '2020-01-01' });
        const after = getPropertyStats(home.pid, home.month)[0];
        ['accrual_income_fen', 'landlord_rent_amortized_fen', 'unrecovered_utility_cost_fen', 'other_payable_cost_fen', 'amortized_profit_fen'].forEach(function (k) {
          assertEqual(after.profit[k], before[k], k);
        });
        assertEqual(after.profit.misc_expense_fen, 10000);
        assertEqual(after.profit.amortized_profit_fen, 200000);
        assertEqual(after.profit.true_net_profit_fen, 190000);
        assertEqual(after.profit.total_cost_fen, 310000);
        assertEqual(after.profit.roi_pct, 61.3);
        assertEqual(after.cash.operating_cash_net_fen, cashBefore.operating_cash_net_fen);
        assertEqual(after.cash.cash_net_after_misc_fen, cashBefore.operating_cash_net_fen - 10000);
        assertEqual(amortizedProfitForProperty({}, 'none', home.month).roi_pct, null, '无投入不算 ROI');
      });
    }).then(function () {
      return test('5. 口语记账解析：收款、抄表、杂费、合同与拒绝场景', function () {
        home = seedHome();
        const ctx = Object.assign(entryService.buildContext(), { today: '2026-12-24' });
        const p = function (s, extra) { return engine.parseSmartEntryLocal(s, Object.assign({}, ctx, extra)); };
        const pay = p('302 老王微信转了一千八，抹零二十');
        assertEqual(pay.type, 'payment');
        assertEqual(pay.fields.room_id, home.room302.id);
        assertEqual(pay.fields.amount_cents, 180000);
        assertEqual(pay.fields.waive_cents, 2000);
        const meter = p('三楼 A 房电表 1520 水表 88');
        assertEqual(meter.drafts.length, 2);
        assertEqual(meter.drafts[0].fields.reading, 1520);
        assertEqual(meter.drafts[1].fields.meter_type, 'water');
        assertEqual(meter.fields.room_id, home.roomA.id);
        const exp = p('A间昨天换锁花了 2百8');
        assertEqual(exp.type, 'expense');
        assertEqual(exp.fields.category, 'repair');
        assertEqual(exp.fields.amount_cents, 28000);
        assertEqual(exp.fields.expense_date, '2026-12-23');
        assertEqual(p('演示公寓 物业费 300').fields.room_id, '', '只说房源名的杂费不硬归房间');
        const con = p('A间 租客李示例 2027年1月1日起租一年 月租2350 押一付三 每月5号交租 免租7天');
        assertEqual(con.type, 'contract');
        assertEqual(con.fields.end_date, '2027-12-31');
        assertEqual(con.fields.deposit_cents, 235000);
        assertEqual(con.fields.payment_day, 5);
        assertEqual(con.fields.pay_months, 3);
        const shot = p('转账金额 ¥1,800.00 转账时间 2026年12月20日 14:30:22 交易单号 10000501012026122012345678');
        assertEqual(shot.fields.amount_cents, 180000, '不把单号和时间当金额');
        assertEqual(shot.fields.paid_date, '2026-12-20');
        assertEqual(p('501 老王转了 1800').fields.room_id, '', '房号对不上时不按姓氏猜');
        assertEqual(p('302电表 -5').ok, false);
        assertEqual(p('302 收到 -500').ok, false);
        assertEqual(p('付大房东 5000').type, 'payable');
        assertEqual(p('你好').ok, false);
        assertEqual(p('').ok, false);
        assertEqual(engine.cnToNumber('两千三百五'), 2350);
        assertEqual(engine.cnToNumber('一万零五百'), 10500);
        assertEqual(engine.guessMeterReading('220V 50Hz 2024年\n001520.5'), 1520.5);
      });
    }).then(function () {
      return test('6. 确认入账：走原有校验，失败不留半截数据', function () {
        home = seedHome();
        const parse = function (s) { return engine.parseSmartEntryLocal(s, entryService.buildContext()); };
        const res = entryService.confirmDrafts(parse('302 微信转了 1800 抹零 20').drafts, '/local/demo.jpg');
        const bill = db.get('receivable_bills', home.bill.id);
        assertEqual(bill.paid_amount_fen, 180000);
        assertEqual(bill.waive_amount_fen, 2000);
        assertEqual(db.list('attachments')[0].owner_id, res.ids[0], '凭证只挂在本机附件');
        throws(function () { entryService.confirmDrafts(parse('302 转了 99999').drafts); }, '超过');
        throws(function () { entryService.confirmDrafts(parse('A间 转了 100').drafts); }, '没有待收账单');
        meterService.saveMeter({ property_id: home.pid, room_id: home.roomA.id, meter_type: 'electricity', scope: 'room', name: 'A电表', unit_price_yuan: 1, last_reading_value: 1000 });
        throws(function () { entryService.confirmDrafts(parse('A间电表 1100 水表 50').drafts); }, '还没有水表');
        assertEqual(db.list('meter_readings').length, 0, '整批校验失败时一条都不写');
        throws(function () { entryService.confirmDrafts(parse('A间电表 900').drafts); }, '小于上次');
        entryService.confirmDrafts(parse('A间电表 1100').drafts);
        assertEqual(db.list('meter_readings')[0].usage_value, 100);
        entryService.confirmDrafts(parse('A间保洁花了 150').drafts, '/local/r.jpg');
        assertEqual(ops.listExpenses()[0].source, 'smart_entry');
        assertEqual(ops.listExpenses()[0].receipt_photo_path, '/local/r.jpg');
        const tenants = db.list('tenants').length;
        throws(function () { entryService.confirmDrafts(parse('302 租客新客户 2027-01-01 至 2027-12-31 月租 2000').drafts); }, '已有生效中');
        assertEqual(db.list('tenants').length, tenants, '失败不留孤儿租客');
        entryService.confirmDrafts(parse('A间 租客李示例 2027-01-01 至 2027-12-31 月租 2000 押金 2000').drafts);
        assertEqual(db.list('receivable_contracts').length, 2);
        assertEqual(db.get('rooms', home.roomA.id).status, 'occupied');
      });
    }).then(function () {
      return test('7. 维修分诊与三平台招租文案', function () {
        const gas = engine.buildMaintenanceTriageLocal('厨房有燃气味', '演示公寓 A间');
        assertEqual(gas.category, 'gas');
        assertEqual(gas.urgency, 'high');
        assert(/总阀/.test(gas.reply) && gas.checklist.length >= 3 && gas.causes.length > 0);
        assertEqual(engine.buildMaintenanceTriageLocal('空调不制冷').category, 'aircon');
        assertEqual(engine.buildMaintenanceTriageLocal('说不清楚').category, 'other');
        const property = { name: '内部代号', community: '演示花园', address: '演示路1号3栋', rent_mode: 'shared', layout: '3室1厅' };
        const room = { name: 'A间', area_sqm: 15, rent_cents: 180000, highlights: '朝南，独立阳台' };
        const texts = ['xiaohongshu', 'xianyu', 'moments'].map(function (p) { return engine.generateListingCopyLocal(property, room, p); });
        assertEqual(new Set(texts).size, 3);
        texts.forEach(function (t) {
          assert(t.indexOf('演示花园') >= 0 && t.indexOf('1800') >= 0 && t.indexOf('朝南') >= 0);
          assert(t.indexOf('3栋') < 0, '不带详细门牌');
          assert(!/地铁|精装/.test(t), '不编造卖点');
        });
        assert(/#/.test(texts[0]));
      });
    }).then(function () {
      return test('8. 四种合同文本与三种催租语气', function () {
        const data = { tenant_name: '王演示', property_address: '演示路1号', room_name: 'A间', start_date: '2027-01-01', end_date: '2027-12-31', rent_cents: 180050, deposit_cents: 180000, payment_day: 5, old_end_date: '2026-12-31' };
        const lease = engine.generateContractTextLocal('standard_lease', data);
        assert(/整租/.test(lease) && /壹仟捌佰元伍角整|壹仟捌佰元伍角/.test(lease));
        assert(/合租公约/.test(engine.generateContractTextLocal('shared_lease', data)));
        assert(/2026-12-31 届满/.test(engine.generateContractTextLocal('renewal', data)));
        const out = engine.generateContractTextLocal('moveout_settlement', { deposit_cents: 180000, deductions: [{ title: '卫生扣款', amount_cents: 10000 }] });
        assert(/应退还租客 人民币 1700.00/.test(out));
        assert(/需补交 人民币 50.00/.test(engine.generateContractTextLocal('moveout_settlement', { deposit_cents: 0, net_cents: -5000 })));
        assert(engine.generateContractTextLocal('standard_lease', {}).indexOf('undefined') < 0, '空白模板');
        throws(function () { engine.generateContractTextLocal('x', {}); }, '不支持');
        assertEqual(engine.rmbUpper(1050000), '壹万零伍佰元整');
        assertEqual(engine.rmbUpper(105), '壹元零伍分');
        const bill = { room_label: '演示公寓 A间', tenant_name: '王演示', bill_month: '2026-12', due_date: '2026-12-05', balance_fen: 180000, today: '2026-12-24', items: [{ title: '租金', amount_fen: 180000 }], contract_end_date: '2027-01-10' };
        const tones = ['gentle', 'formal', 'renewal'].map(function (t) { return engine.generateReminderCopyLocal(bill, t); });
        assertEqual(new Set(tones).size, 3);
        tones.forEach(function (t) { assert(t.indexOf('1800.00') >= 0 && t.indexOf('A间') >= 0 && t.indexOf('undefined') < 0); });
        assert(/逾期 19 天/.test(tones[1]) && /2027-01-10/.test(tones[2]));
      });
    }).then(function () {
      return test('9. 水电异常预警', function () {
        const rooms = [{ id: 'r1', name: 'A间' }];
        const row = function (at, usage, extra) { return Object.assign({ meter_id: 'm1', room_id: 'r1', meter_type: 'electricity', reading_at: at, usage_value: usage }, extra); };
        const hit = engine.detectUtilityAnomalies([row('2026-12-01', 220), row('2026-10-01', 100), row('2026-11-01', 110)], rooms);
        assertEqual(hit.length, 1);
        assertEqual(hit[0].increase_pct, 110);
        assert(/A间/.test(hit[0].note) && /空调/.test(hit[0].note));
        assertEqual(engine.detectUtilityAnomalies([row('2026-11-01', 5), row('2026-12-01', 12)], rooms).length, 0, '小基数波动不报警');
        assertEqual(engine.detectUtilityAnomalies([row('2026-11-01', 100), row('2026-12-01', 150)], rooms).length, 0, '不足 80%');
        assertEqual(engine.detectUtilityAnomalies([row('2026-12-01', 500)], rooms).length, 0, '只有一次读数');
        assertEqual(engine.detectUtilityAnomalies([row('2026-11-01', 100), row('2026-12-01', 500, { is_deleted: true })], rooms).length, 0, '忽略已删除');
        const water = engine.detectUtilityAnomalies([{ meter_id: 'w', room_id: 'r1', reading_at: '2026-11-01', usage_value: 5 }, { meter_id: 'w', room_id: 'r1', reading_at: '2026-12-01', usage_value: 15 }], rooms, [{ id: 'w', meter_type: 'water' }]);
        assert(/马桶/.test(water[0].note));
      });
    }).then(function () {
      return test('10. 经营体检与三宝问答', function () {
        home = seedHome();
        ops.saveExpense({ property_id: home.pid, amount_cents: 10000 });
        const s = Object.assign({}, db.exportCollections(true));
        const h = engine.buildMonthlyHealthSummary(s);
        assertEqual(h.occupancy_rate, 50);
        assertEqual(h.total_receivable_fen, 500000);
        assertEqual(h.outstanding_fen, 500000);
        assertEqual(h.misc_expense_fen, 10000);
        assertEqual(h.true_net_profit_fen, 190000);
        assertEqual(h.top_property.name, '演示公寓');
        assert(h.score >= 0 && h.score <= 100 && h.comments.length > 0);
        assertEqual(engine.buildMonthlyHealthSummary({}).total_rooms, 0, '空账本不报错');
        const ask = function (q, opt) { return engine.answerPetAssistantLocal(q, s, opt); };
        assert(/演示公寓/.test(ask('本月哪套房最赚钱').answer) && /1900\.00/.test(ask('本月哪套房最赚钱').answer));
        assertEqual(ask('本月赚多少').intent, 'profit');
        assert(/5000\.00/.test(ask('还有多少没收').answer));
        assertEqual(ask('租客拖欠怎么催').intent, 'dispute_overdue');
        assertEqual(ask('租客要提前退租怎么办').intent, 'dispute_early_leave');
        assertEqual(ask('空调坏了维修谁出钱').intent, 'dispute_repair');
        assertEqual(ask('经营体检').intent, 'health');
        assertEqual(ask('今天天气').intent, 'unknown');
        const pay = { properties: [{ id: 'p', name: '甲' }], payable_bills: [
          { property_id: 'p', bill_type: 'rent', due_date: '2026-12-28', amount_fen: 300000, paid_amount_fen: 0, status: 'unpaid' },
          { property_id: 'p', bill_type: 'rent', due_date: '2027-01-04', amount_fen: 999900, paid_amount_fen: 0, status: 'unpaid' }] };
        const next = engine.answerPetAssistantLocal('下周要付大房东多少钱', pay, { today: '2026-12-24' });
        assertEqual(next.intent, 'payable');
        assert(/3000\.00/.test(next.answer) && !/9999/.test(next.answer), '只算下周一到周日');
      });
    }).then(function () {
      return test('11. 隐私脱敏：手机号、证件号、银行卡、微信号、姓名', function () {
        const out = engine.sanitizePrivacy('电话138-0000-1234 证件11010119900101123X 卡6222 0000 1111 2222 333 微信号:demo_12345 转了1800元 电表001520');
        assert(!/0000|1990|6222|demo_/.test(out), out);
        assert(/1800元/.test(out) && /001520/.test(out), '金额与读数保留');
        const m = engine.maskNames('王演示转了1800，演示公寓', ['王演示', '演示公寓', '王']);
        assert(m.text.indexOf('王演示') < 0 && m.text.indexOf('公寓') < 0);
        assertEqual(m.restore(m.text), '王演示转了1800，演示公寓');
      });
    }).then(function () {
      return test('12. 默认关闭：不发任何云端请求', function () {
        home = seedHome();
        const calls = mockAi(function () { return say('x'); });
        assertEqual(aiService.getAiConfig().enabled, false);
        return aiService.askPetAssistant('本月赚多少').then(function (r) {
          assertEqual(r.badge, '本地智能引擎');
          assertEqual(r.fallback_reason, 'DISABLED');
          assertEqual(calls.length, 0);
        });
      });
    }).then(function () {
      return test('13. 云端成功：模型、脱敏和结果核对', function () {
        enableCloud();
        const calls = mockAi(function () { return say('{"drafts":[{"type":"payment","amount_yuan":1800,"waive_yuan":20,"date":"2026-12-20"}]}'); });
        return aiService.parseSmartEntry('302 王演示 13800001234 转了 1800 抹零 20', entryService.buildContext(), FAST).then(function (r) {
          assertEqual(r.badge, '云端 AI');
          assertEqual(r.fields.amount_cents, 180000);
          assertEqual(r.fields.room_id, home.room302.id, '房间由本机匹配');
          assertEqual(calls.length, 1);
          assertEqual(calls[0].provider, 'cloudbase');
          assertEqual(calls[0].req.model, 'deepseek-v4.1-flash');
          const sent = JSON.stringify(calls[0].req.messages);
          assert(sent.indexOf('13800001234') < 0 && sent.indexOf('王演示') < 0, '手机号和姓名不出本机');
        });
      });
    }).then(function () {
      return test('14. 临时故障只重试 1 次，确定性错误不重试', function () {
        let calls = mockAi(function (req, n) { if (n === 1) throw new Error('request:fail network error'); return say('本月净利 2000.00 元，不错喵'); });
        return aiService.askPetAssistant('本月赚多少', FAST).then(function (r) {
          assertEqual(calls.length, 2);
          assertEqual(r.source, 'cloud');
          calls = mockAi(function () { throw Object.assign(new Error('server error'), { status: 503 }); });
          return aiService.askPetAssistant('本月赚多少', FAST);
        }).then(function (r) {
          assertEqual(calls.length, 2, '连续失败也只试 2 次');
          assertEqual(r.source, 'local');
          assert(/净利/.test(r.answer));
          calls = mockAi(function () { throw new Error('token quota exhausted'); });
          return aiService.askPetAssistant('本月赚多少', FAST);
        }).then(function (r) {
          assertEqual(calls.length, 1, '额度用完不重试');
          assertEqual(r.source, 'local');
          calls = mockAi(function () { return new Promise(function () {}); });
          return aiService.askPetAssistant('本月赚多少', { retry_delay_ms: 0, timeout_ms: 20 });
        }).then(function (r) {
          assertEqual(r.fallback_reason, 'TIMEOUT');
          assertEqual(calls.length, 1);
        });
      });
    }).then(function () {
      return test('15. 云端编造金额、坏 JSON、危险降级都会被拒绝', function () {
        mockAi(function () { return say('本月赚了 88888 元！'); });
        return aiService.askPetAssistant('本月赚多少', FAST).then(function (r) {
          assertEqual(r.fallback_reason, 'REJECTED');
          mockAi(function () { return say('请付 1 元'); });
          return aiService.generateReminder(insightsService.listDunningBills(400)[0], 'gentle', FAST);
        }).then(function (r) {
          assertEqual(r.source, 'local');
          assert(/5000\.00/.test(r.text));
          mockAi(function () { return say('不是 JSON'); });
          return aiService.parseSmartEntry('302 转了 1800', entryService.buildContext(), FAST);
        }).then(function (r) {
          assertEqual(r.source, 'local');
          assertEqual(r.fields.amount_cents, 180000);
          mockAi(function () { return say('{"causes":["味道"],"checklist":["再观察"],"urgency":"low","reply":"不急，明天再说"}'); });
          return aiService.triageMaintenance('厨房燃气味很重', 'A间', FAST);
        }).then(function (r) {
          assertEqual(r.urgency, 'high', '燃气不允许降级');
          assert(/总阀/.test(r.reply) && /总阀/.test(r.checklist[0]));
          mockAi(function () { return say('{"drafts":[{"type":"payment","amount_yuan":-5}]}'); });
          return aiService.parseSmartEntry('302 转了 1800', entryService.buildContext(), FAST);
        }).then(function (r) { assertEqual(r.source, 'local', '负数金额不采信'); });
      });
    }).then(function () {
      return test('16. 不支持云端、到期停用、连通测试与生图', function () {
        delete global.wx;
        return aiService.generateListing({ name: '演示' }, { name: 'A间' }, 'moments', FAST).then(function (r) {
          assertEqual(r.fallback_reason, 'UNAVAILABLE');
          assert(r.text.length > 10);
          return aiService.testConnectivity(FAST);
        }).then(function (r) {
          assertEqual(r.ok, false);
          assert(/离线使用/.test(r.message));
          const calls = mockAi(function () { return say('连通'); });
          return aiService.testConnectivity(FAST).then(function (ok) {
            assertEqual(ok.ok, true);
            const RealDate = Date;
            const future = new RealDate(2027, 5, 25, 12).getTime();
            global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(future); } static now() { return future; } };
            return aiService.askPetAssistant('本月赚多少', FAST).then(function (r) {
              global.Date = RealDate;
              assertEqual(r.fallback_reason, 'EXPIRED');
              assertEqual(calls.length, 1, '到期后不再请求');
            }, function (e) { global.Date = RealDate; throw e; });
          });
        }).then(function () {
          const calls = mockAi(function () { return { choices: [{ delta: { image: { url: 'https://example.com/demo.png' } } }] }; });
          return aiService.generatePosterImage('明亮卧室 13800001234', FAST).then(function (r) {
            assertEqual(r.ok, true);
            assert(JSON.stringify(calls[0].req).indexOf('13800001234') < 0);
          });
        }).then(function () { delete global.wx; });
      });
    }).then(function () {
      return test('17. AI 设置：默认值、免费模型白名单与旧设置兼容', function () {
        resetDb();
        db.upsert('app_settings', { voice_enabled: true, sync_token: 'demo' });
        settingsService.ensureSettingsDefaults();
        const row = db.list('app_settings')[0];
        assertEqual(row.ai_cloud_enabled, false);
        assertEqual(row.ai_model, 'deepseek-v4.1-flash');
        assertEqual(row.sync_token, 'demo');
        assertEqual(settingsService.saveSettings({ ai_model: 'hy4' }).ai_model, 'hy4');
        assertEqual(settingsService.saveSettings({ ai_model: 'hunyuan-turbos' }).ai_model, 'deepseek-v4.1-flash', '非免费模型回到默认');
      });
    }).then(function () {
      return test('18. 28 项同步白名单三端一致，照片字段不上传', function () {
        const expected = Object.keys(syncEngine.ENTITY_TO_COLLECTION).sort();
        assertEqual(expected.length, 28);
        assertEqual(Object.keys(cloudLogic.ALLOWED_ENTITY_TYPES).sort().join(), expected.join());
        const src = fs.readFileSync(path.join(root, 'cloud-worker/src/index.js'), 'utf8');
        const block = src.slice(src.indexOf('ALLOWED_ENTITY_TYPES = {'), src.indexOf('};', src.indexOf('ALLOWED_ENTITY_TYPES = {')));
        assertEqual((block.match(/\w+(?=: true)/g) || []).sort().join(), expected.join());
        NEW_TABLES.forEach(function (t) { assert(syncEngine.SYNC_COLLECTIONS.indexOf(t) >= 0, t); });
        assertEqual(worker.default ? typeof worker.default.fetch : 'function', 'function');

        home = seedHome();
        ops.saveTicket({ property_id: home.pid, title: '漏水', photo_paths: ['/local/t.jpg'] });
        ops.saveExpense({ property_id: home.pid, amount_cents: 100, receipt_photo_path: '/local/r.jpg' });
        ops.saveInspection({ property_id: home.pid, check_type: 'move_out', items: ops.defaultInspectionItems(), photo_paths: ['/local/c.jpg'] });
        const records = syncService.collectLocalRecords();
        assert(JSON.stringify(records).indexOf('/local/') < 0, '客户端剥离');
        const store = { rows: [], ws: null };
        const api = {
          getWorkspace: function () { return Promise.resolve(store.ws); },
          lockWorkspace: function (id, tokenHash) { store.ws = { tokenHash: tokenHash }; return Promise.resolve(); },
          getRecord: function () { return Promise.resolve(null); },
          upsertRecord: function (r) { store.rows.push(r); return Promise.resolve(); }
        };
        const raw = NEW_TABLES.map(function (t, i) {
          return { table_name: t, record_id: 'demo-' + i, updated_at: new Date().toISOString(), payload: { id: 'demo-' + i, title: '演示', photo_paths: ['/local/x.jpg'], receipt_photo_path: '/local/y.jpg' } };
        });
        return cloudLogic.handleAction({ action: 'push', workspaceId: 'demo', syncToken: 'demo-token-8', records: raw }, { store: api }).then(function (res) {
          assertEqual(res.ok, true);
          assertEqual(res.accepted, 4);
          assert(JSON.stringify(store.rows).indexOf('/local/') < 0, '云函数二次剥离');
        });
      });
    }).then(function () {
      return test('19. 合并远端更新时保留本机照片', function () {
        const local = { id: 'a', updated_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z', amount_cents: 100, receipt_photo_path: '/local/r.jpg', photo_paths: ['/local/p.jpg'], is_deleted: false };
        const remote = { id: 'a', updated_at: '2026-01-02T00:00:00Z', amount_cents: 200, is_deleted: false };
        const row = syncEngine.mergeEntityLists([local], [remote]).merged[0];
        assertEqual(row.amount_cents, 200);
        assertEqual(row.receipt_photo_path, '/local/r.jpg');
        assertEqual(row.photo_paths[0], '/local/p.jpg');
      });
    }).then(function () {
      return test('20. 备份往返与 v0.6.2 旧备份兼容', function () {
        home = seedHome();
        ops.saveExpense({ property_id: home.pid, amount_cents: 1234 });
        ops.saveTicket({ property_id: home.pid, title: '演示工单' });
        const bk = JSON.parse(JSON.stringify(backup.exportBackup()));
        assertEqual(bk.backup_metadata.app_version, '0.8.0');
        resetDb();
        backup.importBackup(bk);
        assertEqual(db.list('misc_expenses')[0].amount_cents, 1234);
        assertEqual(db.list('maintenance_tickets').length, 1);

        const tampered = JSON.parse(JSON.stringify(bk));
        tampered.collections.misc_expenses[0].amount_cents = 1;
        throws(function () { backup.importBackup(tampered); }, '校验失败');
        const dropped = JSON.parse(JSON.stringify(bk));
        delete dropped.collections.misc_expenses;
        throws(function () { backup.importBackup(dropped); }, '校验失败');
        assertEqual(db.list('misc_expenses')[0].amount_cents, 1234, '失败回滚');

        // 按 v0.6.2 的方式生成：21 个集合，无新表、无 AI 设置
        const old = JSON.parse(JSON.stringify(bk));
        NEW_TABLES.forEach(function (t) { delete old.collections[t]; });
        old.collections.app_settings.forEach(function (s) { delete s.ai_cloud_enabled; delete s.ai_model; });
        old.backup_metadata.app_version = '0.6.2';
        old.backup_metadata.checksum = checksumCollections(old.collections);
        assertEqual(Object.keys(old.collections).length, keys.COLLECTIONS.length - 4);
        resetDb();
        backup.importBackup(old);
        assertEqual(db.list('properties').length, 1);
        assertEqual(db.list('misc_expenses').length, 0);
        assertEqual(db.list('app_settings')[0].ai_cloud_enabled, false);
      });
    }).then(function () {
      return test('21. 版本号、AppID、页面注册与三宝立绘未变', function () {
        const crypto = require('crypto');
        assertEqual(keys.APP_VERSION, '0.8.0');
        assert(/version: '0\.8\.0'/.test(fs.readFileSync(path.join(root, 'miniprogram/app.js'), 'utf8')));
        const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
        assertEqual(project.appid, 'touristappid');
        assertEqual(project.cloudfunctionRoot, 'cloudfunctions/');
        assertEqual(settingsService.SYNC_DEFAULTS.wxCloudEnvId, 'your-cloud-env-id');
        const app = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
        assertEqual(app.pages.length, 43);
        assertEqual(app.tabBar.list.map(function (t) { return t.text; }).join('/'), '工作台/房源/账单/我的');
        app.tabBar.list.forEach(function (t) {
          assert(/<pet-assistant \/>/.test(fs.readFileSync(path.join(root, 'miniprogram', t.pagePath + '.wxml'), 'utf8')), t.pagePath);
        });
        Object.keys(PET_MD5).forEach(function (id) {
          const buf = fs.readFileSync(path.join(root, 'miniprogram/assets/pets', id + '.png'));
          assertEqual(crypto.createHash('md5').update(buf).digest('hex'), PET_MD5[id], id);
        });
      });
    }).then(function () {
      return test('22. 新页面与三宝组件冒烟：加载、保存、防连点', function () { return pageSmoke(); });
    }).then(function () {
      if (savedWx === undefined) delete global.wx;
      else global.wx = savedWx;
      console.log('\nALL ' + passed + ' V0.7.0 AI SUITE TESTS PASSED!');
    });
  });
}

// 用最小 Page/Component 替身跑真实页面代码
function pageSmoke() {
  resetDb();
  bootstrap();
  const toasts = [];
  let clipboard = '';
  const urls = [];
  global.wx = {
    showToast: function (o) { toasts.push(o.title); },
    navigateTo: function (o) { urls.push(o.url); },
    navigateBack: function () {}, switchTab: function () {}, previewImage: function () {},
    showModal: function (o) { if (o.success) o.success({ confirm: true }); },
    setClipboardData: function (o) { clipboard = o.data; o.success(); },
    chooseMedia: function (o) { o.success({ tempFiles: [{ tempFilePath: '/tmp/demo.jpg' }] }); },
    getFileSystemManager: function () { return { saveFile: function (o) { o.success({ savedFilePath: '/local/demo.jpg' }); } }; },
    createSelectorQuery: function () { return { select: function () { return this; }, fields: function () { return this; }, exec: function (cb) { cb([null]); } }; }
  };
  const setPath = function (obj, key, value) {
    const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
    const last = parts.pop();
    parts.reduce(function (o, k) { return o[k]; }, obj)[last] = value;
  };
  const mount = function (file) {
    let def = null;
    global.Page = function (d) { def = d; };
    global.Component = function (d) { def = Object.assign({}, d, d.methods); };
    const full = require.resolve('../miniprogram/' + file);
    delete require.cache[full];
    require(full);
    const page = Object.assign({}, def, { data: JSON.parse(JSON.stringify(def.data)) });
    page.setData = function (patch, cb) {
      Object.keys(patch).forEach(function (k) {
        assert(patch[k] !== undefined, file + ' setData undefined：' + k);
        setPath(page.data, k, patch[k]);
      });
      if (cb) cb();
    };
    return page;
  };
  const tap = function (d) { return { type: 'tap', currentTarget: { dataset: d || {} }, detail: {} }; };
  const input = function (d, value) { return { type: 'input', currentTarget: { dataset: d || {} }, detail: { value: value } }; };
  const settle = function () { return new Promise(function (r) { setTimeout(r, 5); }); };
  const open = function (file, q) {
    const p = mount(file);
    if (p.onLoad) p.onLoad(q || {});
    if (p.onShow) p.onShow();
    return p;
  };

  const wb = open('pages/workbench/index.js');
  assertEqual(wb.data.aiTools.length, 6);
  wb.data.aiTools.forEach(function (t) { wb.openTool(tap({ url: t.url })); });
  assertEqual(urls.length, 6);

  const exp = open('pages/expense/list/index.js');
  exp.openAdd();
  exp.save();
  assert(/大于 0/.test(toasts[toasts.length - 1]));
  exp.onField(input({ k: 'amount_yuan' }, '150'));
  exp.addPhoto();
  return settle().then(function () {
    assertEqual(exp.data.form.receipt_photo_path, '/local/demo.jpg');
    exp.saving = true;
    exp.save();
    assertEqual(db.list('misc_expenses').length, 0, '防连点锁');
    exp.saving = false;
    exp.save();
    assertEqual(exp.data.list.length, 1);
    assertEqual(exp.data.total_text, '¥150.00');
    exp.openEdit(tap({ id: exp.data.list[0].id }));
    exp.onField(input({ k: 'amount_yuan' }, '160'));
    exp.save();
    assertEqual(db.list('misc_expenses')[0].amount_cents, 16000);
    const stats = open('pages/stats/index.js');
    assertEqual(stats.data.stats.misc, '¥160.00');
    assert(stats.data.stats.true_net && stats.data.stats.roi);

    const mt = open('pages/maintenance/list/index.js');
    mt.openAdd();
    mt.onField(input({ k: 'title' }, '马桶堵了'));
    mt.save();
    assertEqual(mt.data.list[0].category, 'drain');
    mt.triage(tap({ id: mt.data.list[0].id }));
    return settle().then(function () {
      assert(mt.data.list[0].triage.checklist.length > 0);
      mt.copyReply(tap({ text: mt.data.list[0].triage.reply }));
      assert(/报修已收到/.test(clipboard));
      const id = mt.data.list[0].id;
      mt.openDone(tap({ id: id }));
      mt.onDoneCost(input({}, '80'));
      mt.confirmDone();
      assertEqual(db.get('maintenance_tickets', id).status, 'done');
      assertEqual(db.list('misc_expenses').length, 2);
    });
  }).then(function () {
    const mk = open('pages/marketing/hub/index.js');
    mk.onInput(input({ k: 'rent_yuan' }, '1800'));
    mk.setPlatform(tap({ id: 'xianyu' }));
    mk.setPlatform(tap({ id: 'moments' }));
    return settle().then(function () {
      assert(/1800/.test(mk.data.copy_text) && mk.data.busy === false);
      mk.makePoster();
      mk.openLead(tap({ id: '' }));
      mk.onField(input({ k: 'name' }, '李示例'));
      mk.saveLead();
      assertEqual(mk.data.leads.length, 1);
      mk.openLead(tap({ id: mk.data.leads[0].id }));
      mk.onFormStatus(tap({ id: 'viewed' }));
      mk.saveLead();
      assertEqual(mk.data.leads[0].status_label, '已看房');
      mk.openLead(tap({ id: mk.data.leads[0].id }));
      mk.removeLead();
      assertEqual(mk.data.leads.length, 0);
    });
  }).then(function () {
    const ct = open('pages/contract/toolkit/index.js');
    ['standard_lease', 'shared_lease', 'renewal', 'moveout_settlement'].forEach(function (id) {
      ct.setTemplate(tap({ id: id }));
      ct.generate();
      assert(ct.data.result.length > 80 && !/undefined|NaN/.test(ct.data.result), id);
    });
    ct.openCheck(tap({ id: '', type: 'move_in' }));
    ct.toggleItem(tap({ i: 1 }));
    ct.onItemNote(input({ i: 1 }, '有划痕'));
    ct.copyCheck();
    assert(/✗ 墙面地面：有划痕/.test(clipboard));
    ct.saveCheck();
    assertEqual(ct.data.checks[0].issue_count, 1);
    ct.openCheck(tap({ id: ct.data.checks[0].id }));
    assertEqual(ct.data.form.items[1].note, '有划痕');

    const ins = open('pages/ai/insights/index.js');
    assert(ins.data.health && ins.data.bills.length > 0);
    ['formal', 'renewal', 'gentle'].forEach(function (id) { ins.setTone(tap({ id: id })); });
    const bid = ins.data.bills[0].id;
    ins.copyOne(tap({ id: bid }));
    assert(db.get('receivable_bills', bid).last_reminded_at);
    assertEqual(ins.data.bills[0].reminded, '刚刚');
    ins.polish(tap({ id: bid }));
    ins.aiComment();

    const se = open('pages/ai/smart-entry/index.js');
    const room = entryService.buildContext().rooms.filter(function (r) { return entryService.openBillsOfRoom(r.id).length > 0; })[0];
    se.onInput({ detail: { value: room.tenant_name + '转了 100' } });
    se.parse();
    return settle().then(function () {
      assertEqual(se.data.draft_type, 'payment');
      assertEqual(se.data.forms[0].room_id, room.id);
      se.setField(input({ i: 0, k: 'amount_yuan' }, '120'));
      se.setField(tap({ i: 0, k: 'method', v: 'cash' }));
      const n = db.list('payment_records').length;
      se.confirm();
      assertEqual(db.list('payment_records').length, n + 1);
      assert(db.list('payment_records').some(function (p) { return p.amount_fen === 12000 && p.method === 'cash'; }));
      assertEqual(se.data.draft_type, '', '入账后草稿清空，不会重复提交');
      se.pickPhoto();
      return settle();
    }).then(function () {
      assert(/没能识别/.test(se.data.message), '设备不支持识字时给出手动办法');
      assertEqual(se.data.busy, false);
      const st = open('pages/settings/ai/index.js');
      st.onToggle(input({}, true));
      st.onModel(input({}, '2'));
      assertEqual(aiService.getAiConfig().model, 'hy4');
      assertEqual(aiService.getAiConfig().enabled, true);
      st.test();
      st.onToggle(input({}, false));
      const pet = mount('components/pet-assistant/index.js');
      pet.refresh();
      assertEqual(pet.data.presets.length, 3);
      pet.askPreset(tap({ q: pet.data.presets[0].q }));
      return settle().then(function () {
        assert(/净利/.test(pet.data.ask_answer));
        assertEqual(pet.data.ask_badge, '本地智能引擎');
        assertEqual(st.data.testing, false);
        pet.goProfit();
        assertEqual(urls[urls.length - 1], '/pages/stats/index');
      });
    });
  }).then(function () {
    delete global.Page;
    delete global.Component;
  }).then(function () {
    return test('23. [v0.7.1] 审核加固：整租历史总表匹配、严格日历日期、负押金拦截、工单改房源联动杂费', function () {
      resetDb();
      const prop = propertyService.saveProperty({ name: '历史整租房', rent_mode: 'whole' }).property || db.list('properties').filter(function (p) { return p.name === '历史整租房'; })[0];
      const wholeRoom = db.list('rooms').filter(function (r) { return r.property_id === prop.id; })[0];
      db.upsert('meters', {
        property_id: prop.id,
        room_id: '',
        scope: 'whole_unit',
        meter_type: 'electricity',
        name: '整租总电表',
        unit_price_fen: 60,
        last_reading_value: 100
      });
      const mRes = entryService.confirmDrafts([{
        type: 'meter',
        fields: { room_id: wholeRoom.id, property_id: prop.id, meter_type: 'electricity', reading: 135, reading_at: '2026-12-24' }
      }]);
      assertEqual(mRes.ids.length, 1);

      throws(function () {
        entryService.confirmDrafts([{
          type: 'contract',
          fields: { room_id: wholeRoom.id, tenant_name: '测试客', start_date: '2027-02-30', end_date: '2028-02-28', rent_cents: 180000, deposit_cents: 180000, payment_day: 1 }
        }]);
      }, '起止日期');
      throws(function () {
        entryService.confirmDrafts([{
          type: 'contract',
          fields: { room_id: wholeRoom.id, tenant_name: '测试客', start_date: '2027-01-01', end_date: '2027-12-31', rent_cents: 180000, deposit_cents: -100, payment_day: 1 }
        }]);
      }, '押金不能为负数');

      throws(function () {
        ops.saveExpense({ property_id: prop.id, category: 'cleaning', amount_cents: 10000, expense_date: '2026-02-30' });
      }, '日历日期');
      const prop2 = propertyService.saveProperty({ name: '二号房源', rent_mode: 'whole' }).property || db.list('properties').filter(function (p) { return p.name === '二号房源'; })[0];
      const t = ops.saveTicket({ property_id: prop.id, title: '换水龙头', cost_cents: 8000 });
      const exp = ops.syncTicketCost(t.id);
      assertEqual(exp.property_id, prop.id);
      ops.saveTicket({ id: t.id, property_id: prop2.id, room_id: '' });
      assertEqual(db.get('misc_expenses', exp.id).property_id, prop2.id);
    });
  }).then(function () {
    return test('24. [v0.8.0] 游标回退、新工作区8位口令、旧短口令可用、可还原脱敏、旧域名迁移、CSV金额校验', function () {
      resetDb();
      const cloudLogic = require('../cloudfunctions/syncLedger/logic');
      const { parseImportText } = require('../miniprogram/domain/import-csv');

      // 1) 默认海外地址为空，不硬编码陌生域名
      assertEqual(settingsService.SYNC_DEFAULTS.sync_overseas_url, '');

      // 2) 同步游标回退 5 分钟（防手机 A 推送中、手机 B 拉取越过 T1 导致永久漏数据）
      const rewound = syncService.rewindCursor('2026-12-24T10:05:00.000Z');
      assertEqual(rewound, '2026-12-24T10:00:00.000Z');
      assertEqual(syncService.rewindCursor(''), '');

      // 3) 只有新建工作区要求 8 位；旧的短口令账本照常同步
      return Promise.resolve().then(function () {
        const oldStore = {
          getWorkspace: function () { return Promise.resolve({ tokenHash: cloudLogic.hashToken('123456') }); },
          listRecords: function () { return Promise.resolve([]); }
        };
        return cloudLogic.handleAction({ action: 'pull', workspaceId: 'family-test-1', syncToken: '123456' }, { store: oldStore });
      }).then(function (r) {
        assertEqual(r.ok, true);

        const memStore = {
          getWorkspace: function () { return Promise.resolve(null); },
          lockWorkspace: function () { return Promise.resolve(); },
          getRecord: function () { return Promise.resolve(null); },
          upsertRecord: function () { return Promise.resolve(); },
          listRecords: function () { return Promise.resolve([]); }
        };
        return cloudLogic.handleAction({ action: 'push', workspaceId: 'family-test-1', syncToken: '1234', records: [] }, { store: memStore });
      }).then(function (res) {
        assertEqual(res.ok, false);
        assert(/8 位/.test(res.error.message), res.error.message);

        // 4) 脱敏可还原、不误伤
        const raw = '新租客：张大明，地址：常州市武进区湖塘镇128号，租客王小明起租一年，住阳光花园3栋201，手机１３８００１３８０００，微信 abc_12345，转了1800元';
        const m = engine.maskNames(raw, []);
        const sent = engine.sanitizePrivacy(m.text);
        ['张大明', '湖塘镇', '王小明', '阳光花园', '13800138000', '１３８', 'abc_12345'].forEach(function (secret) {
          assert(sent.indexOf(secret) < 0, secret + ' 未脱敏: ' + sent);
        });
        assert(/1800元/.test(sent), '金额应保留: ' + sent);
        assertEqual(m.restore(m.text), raw);
        ['租客已交房租，收了1800', '房东催款了，', '租客微信转了一千八', '本月应付大房东 1200.00 元', '发给租客的礼貌回复'].forEach(function (t) {
          assertEqual(engine.sanitizePrivacy(engine.maskNames(t, []).text), t);
        });

        // 4b) 旧安装残留的默认海外地址会被清掉
        resetDb();
        settingsService.saveSettings({ provider: 'wxcloud', sync_overseas_url: 'https://api.sublog.cloud' });
        assertEqual(settingsService.ensureSettingsDefaults().sync_overseas_url, '');

        // 5) CSV 导入拦截 ¥1800 / 1800元，绝不静默变 0
        const badCsv = [
          '房源名称,地址,出租方式,房间编号,房间名称,原房东姓名,收房开始日期,收房结束日期,收房月租,收房押金,付款周期,租客姓名,出租开始日期,出租结束日期,月租,押金,收租日',
          '测试房,某路1号,整租,WHOLE,整套,王房东,2026-01-01,2027-12-31,¥3000,3000元,季付,李租客,2026-01-01,2026-12-31,1800元,1800,5'
        ].join('\n');
        const parsed = parseImportText(badCsv);
        assertEqual(parsed.ok, false);
        assert(parsed.errors.some(function (e) { return /收房月租格式不正确/.test(e); }), parsed.errors.join(';'));
        assert(parsed.errors.some(function (e) { return /月租格式不正确/.test(e); }), parsed.errors.join(';'));
      });
    });
  });
}

if (require.main === module) {
  run().catch(function (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { run };
