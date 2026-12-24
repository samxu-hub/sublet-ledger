const { resetDb, assert, assertEqual } = require('./helpers');
const { calcUsage, calcReadingAmount, allocateEqual } = require('../miniprogram/domain/meter');
const { calcNetAmount, describeNet } = require('../miniprogram/domain/settlement');
const { cashFlowForProperty, amortizedProfitForProperty } = require('../miniprogram/domain/profit');
const { parseImportText } = require('../miniprogram/domain/import-csv');
const billService = require('../miniprogram/services/bill-service');
const propertyService = require('../miniprogram/services/property-service');
const contractService = require('../miniprogram/services/contract-service');
const meterService = require('../miniprogram/services/meter-service');
const settlementService = require('../miniprogram/services/settlement-service');
const backup = require('../miniprogram/storage/backup');
const db = require('../miniprogram/storage/db');
const { loadSnapshot } = require('../miniprogram/services/snapshot');
const { today, formatMonth } = require('../miniprogram/utils/date');

function testMeterAndAllocation() {
  assertEqual(calcUsage(10, 16, false), 6, 'usage');
  let threw = false;
  try {
    calcUsage(10, 8, false);
  } catch (e) {
    threw = true;
  }
  assert(threw, 'should reject decreasing reading');
  assertEqual(calcReadingAmount(6, 0.6), 360, 'amount fen');
  const parts = allocateEqual(100, ['r1', 'r2', 'r3']);
  assertEqual(parts[0].amount_fen + parts[1].amount_fen + parts[2].amount_fen, 100, 'allocation sum');
}

function testSettlementNet() {
  const net = calcNetAmount({
    deposit_fen: 200000,
    unpaid_rent_fen: 50000,
    unpaid_bill_fen: 0,
    final_utility_fen: 3000,
    cleaning_deduction_fen: 2000,
    damage_deduction_fen: 0,
    penalty_fen: 0,
    other_deduction_fen: 0,
    other_refund_fen: 0
  });
  assertEqual(net, 145000, 'refund net');
  assertEqual(describeNet(net).type, 'refund');
  const topup = calcNetAmount({
    deposit_fen: 10000,
    unpaid_rent_fen: 20000,
    final_utility_fen: 0,
    cleaning_deduction_fen: 0,
    damage_deduction_fen: 0,
    penalty_fen: 0,
    other_deduction_fen: 0,
    other_refund_fen: 0,
    unpaid_bill_fen: 0
  });
  assertEqual(describeNet(topup).type, 'topup');
}

function seedSimpleLedger() {
  resetDb();
  const landlord = propertyService.saveLandlord({ name: '测试房东', phone: '13800000000' });
  const property = propertyService.saveProperty({ name: '测试整租', rent_mode: 'whole' });
  contractService.savePayableContract({
    property_id: property.property.id,
    landlord_id: landlord.id,
    start_date: '2026-10-01',
    end_date: '2027-09-30',
    monthly_rent_fen: 300000,
    deposit_fen: 300000,
    payment_cycle: 'quarterly',
    payment_day: 1,
    status: 'active'
  });
  const tenant = propertyService.saveTenant({ name: '测试租客', phone: '13900000000' });
  const contract = contractService.saveReceivableContract({
    property_id: property.property.id,
    room_id: property.rooms[0].id,
    tenant_id: tenant.id,
    start_date: '2026-10-01',
    end_date: '2027-09-30',
    monthly_rent_fen: 400000,
    deposit_fen: 400000,
    payment_day: 1,
    status: 'active'
  });
  return { property: property.property, room: property.rooms[0], contract: contract, landlord: landlord, tenant: tenant };
}

function testPartialPaymentAndIsolation() {
  const ctx = seedSimpleLedger();
  const month = formatMonth(today());
  const detail = billService.generateMonthlyBill(ctx.contract.id, month);
  billService.collectPayment({
    receivable_bill_id: detail.bill.id,
    amount_fen: 100000,
    waive_amount_fen: 0,
    notes: '第一笔'
  });
  let bill = db.get('receivable_bills', detail.bill.id);
  assertEqual(bill.status, 'partial', 'partial after first pay');
  billService.collectPayment({
    receivable_bill_id: detail.bill.id,
    amount_fen: 299000,
    waive_amount_fen: 1000,
    notes: '抹零1元'
  });
  bill = db.get('receivable_bills', detail.bill.id);
  assertEqual(bill.status, 'paid', 'paid after waive');
  const payable = db.list('payable_bills').find(function (b) {
    return b.bill_type === 'rent';
  });
  assert(payable.amount_fen === 900000, 'quarterly payable is 3 months');
  const receivableHasLandlordRent = db.list('receivable_bills').some(function (b) {
    return b.total_amount_fen === 900000;
  });
  assert(!receivableHasLandlordRent, 'payable rent must not enter receivable bills');
}

function testProfitViews() {
  const ctx = seedSimpleLedger();
  const month = '2026-12';
  const detail = billService.generateMonthlyBill(ctx.contract.id, month);
  billService.collectPayment({
    receivable_bill_id: detail.bill.id,
    amount_fen: 400000,
    notes: '全额'
  });
  const payable = db.list('payable_bills').find(function (b) {
    return b.bill_type === 'rent';
  });
  billService.payPayable({ payable_bill_id: payable.id, amount_fen: 900000 });
  const snapshot = loadSnapshot();
  const cash = cashFlowForProperty(snapshot, ctx.property.id, formatMonth(require('../miniprogram/utils/date').today()));
  const profit = amortizedProfitForProperty(snapshot, ctx.property.id, month);
  assert(cash.cash_out_operating_fen >= 900000, 'cash flow sees quarterly payment');
  assertEqual(profit.landlord_rent_amortized_fen, 300000, 'amortize one month');
  assertEqual(profit.accrual_income_fen, 400000, 'income excludes deposit');
  assertEqual(profit.amortized_profit_fen, 100000, 'amortized profit');
}

function testMoveOutRelease() {
  const ctx = seedSimpleLedger();
  const preview = settlementService.previewSettlement(ctx.contract.id);
  const saved = settlementService.saveSettlement(
    Object.assign({}, preview.draft, {
      cleaning_deduction_fen: 1000,
      status: 'confirmed'
    })
  );
  settlementService.settleAndRelease(saved.settlement.id);
  const room = db.get('rooms', ctx.room.id);
  const contract = db.get('receivable_contracts', ctx.contract.id);
  assertEqual(room.status, 'vacant', 'room released');
  assertEqual(contract.status, 'ended', 'contract ended');
}

function testBackupRollback() {
  seedSimpleLedger();
  const before = db.list('properties').length;
  let threw = false;
  try {
    backup.importBackup({ backup_metadata: { format: 'bad' }, collections: {} });
  } catch (e) {
    threw = true;
  }
  assert(threw, 'invalid backup rejected');
  assertEqual(db.list('properties').length, before, 'ledger unchanged');
  const exported = backup.exportBackup();
  db.clearAll();
  assertEqual(db.list('properties').length, 0);
  backup.importBackup(exported);
  assertEqual(db.list('properties').length, before, 'restore ok');
}

function testCsvParser() {
  const csv =
    '房源名称,地址,出租方式,房间编号,房间名称,原房东姓名,原房东电话,收房月租,收房押金,付款周期,收房开始日期,收房结束日期,租客姓名,租客电话,月租,押金,出租开始日期,出租结束日期,收租日\n' +
    '示例整租房,示例地址1,整租,WHOLE,整套,示例房东甲,13800001001,4500,4500,季付,2026-01-01,2026-12-31,示例租客甲,13900002001,6200,6200,2026-01-01,2026-12-31,1\n';
  const parsed = parseImportText(csv);
  assert(parsed.ok, parsed.errors.join(';'));
  assertEqual(parsed.preview.row_count, 1);
  assertEqual(parsed.records[0].payment_cycle, 'quarterly');
  assertEqual(parsed.records[0].payable_monthly_rent_fen, 450000);
}

function testMockAndImport() {
  resetDb();
  const { seedMockData } = require('../miniprogram/data/mock');
  seedMockData();
  assertEqual(db.list('properties').length, 2, 'mock properties');
  assertEqual(db.list('rooms').length, 4, 'mock rooms');
  const fs = require('fs');
  const path = require('path');
  db.clearAll();
  const csv = fs.readFileSync(path.join(__dirname, '../templates/房源租客批量导入模板.csv'), 'utf8');
  const { applyImport } = require('../miniprogram/services/import-service');
  const result = applyImport(csv);
  assertEqual(result.property_count, 2, 'import property count');
  assertEqual(db.list('tenants').length, 3, 'import tenants');
}

function testMeterServiceFlow() {
  const ctx = seedSimpleLedger();
  const meter = meterService.saveMeter({
    property_id: ctx.property.id,
    room_id: ctx.room.id,
    meter_type: 'electricity',
    scope: 'whole_unit',
    name: '电表',
    unit_price_yuan: 0.5,
    last_reading_value: 10
  });
  const reading = meterService.saveReading({ meter_id: meter.id, current_value: 18 });
  assertEqual(reading.usage_value, 8);
  assertEqual(reading.amount_fen, 400);
}

const tests = [
  ['meter and allocation', testMeterAndAllocation],
  ['settlement net', testSettlementNet],
  ['partial payment and dual-line isolation', testPartialPaymentAndIsolation],
  ['cash flow vs amortized profit', testProfitViews],
  ['move-out settlement release', testMoveOutRelease],
  ['backup restore rollback', testBackupRollback],
  ['csv batch import parser', testCsvParser],
  ['meter service flow', testMeterServiceFlow],
  ['mock seed and csv import apply', testMockAndImport]
];

let failed = 0;
tests.forEach(function (item) {
  try {
    item[1]();
    console.log('PASS', item[0]);
  } catch (err) {
    failed += 1;
    console.error('FAIL', item[0], err && err.stack ? err.stack : err);
  }
});

if (failed) {
  console.error(failed + ' failed');
  process.exit(1);
}
console.log('All tests passed');
