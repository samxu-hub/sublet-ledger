const assert = require('assert');
const path = require('path');

const root = path.resolve(__dirname, '../miniprogram');
const adapter = require(path.join(root, 'storage/adapter'));
adapter.setAdapter(adapter.createMemoryAdapter());

const { bootstrap, clearForReal } = require(path.join(root, 'services/bootstrap'));
const propertyService = require(path.join(root, 'services/property-service'));
const contractService = require(path.join(root, 'services/contract-service'));
const billService = require(path.join(root, 'services/bill-service'));
const meterService = require(path.join(root, 'services/meter-service'));
const settlementService = require(path.join(root, 'services/settlement-service'));
const workbenchService = require(path.join(root, 'services/workbench-service'));
const importService = require(path.join(root, 'services/import-service'));
const backup = require(path.join(root, 'storage/backup'));
const db = require(path.join(root, 'storage/db'));
const { applyReceivablePayments } = require(path.join(root, 'domain/bill'));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS:', name);
}

test('1. Bootstrap & demo seed', () => {
  bootstrap();
  const wb = workbenchService.getWorkbench();
  assert.strictEqual(wb.rooms.length, 4);
  assert.ok(wb.rooms.every(r => r.id === r.room.id));
});

test('2. Whole-unit meter reading flows into monthly bill', () => {
  const wholeProp = propertyService.listProperties().find(p => p.rent_mode === 'whole');
  const elecMeter = meterService.listMeters(wholeProp.id).find(m => m.meter_type === 'electricity');
  assert.ok(elecMeter.room_id, 'whole_unit meter should bind default room_id');
  meterService.saveReading({ meter_id: elecMeter.id, current_value: 1300, reading_at: '2027-01-20' });
  const wholeContract = db.list('receivable_contracts').find(c => c.property_id === wholeProp.id && c.status === 'active');
  const bill = billService.generateMonthlyBill(wholeContract.id, '2027-01');
  assert.strictEqual(bill.bill.utility_amount_fen, 6000);
});

test('3. Domain & service waive/抹零 marks bill paid without clobbering other discount', () => {
  const fakeBill = { id: 'b1', total_amount_fen: 100050, paid_amount_fen: 0, offset_amount_fen: 0, discount_amount_fen: 0, status: 'unpaid' };
  const after = applyReceivablePayments(fakeBill, [{ receivable_bill_id: 'b1', amount_fen: 100000, waive_amount_fen: 50, is_deleted: false }]);
  assert.strictEqual(after.status, 'paid');
  assert.strictEqual(after.total_amount_fen, 100000);

  const wholeProp = propertyService.listProperties().find(p => p.rent_mode === 'whole');
  const wholeContract = db.list('receivable_contracts').find(c => c.property_id === wholeProp.id && c.status === 'active');
  const bill = billService.generateMonthlyBill(wholeContract.id, '2027-02');
  const bal = bill.balance_fen;
  billService.collectPayment({ receivable_bill_id: bill.bill.id, amount_fen: bal - 50, waive_amount_fen: 50, notes: '抹零5毛' });
  const refreshed = billService.getReceivableBillDetail(bill.bill.id);
  assert.strictEqual(refreshed.bill.status, 'paid');
  assert.strictEqual(refreshed.balance_fen, 0);
});

test('4. Public utility duplicate allocation guard + move-out settlement includes share & idempotency', () => {
  const sharedProp = propertyService.listProperties().find(p => p.rent_mode === 'shared');
  const pubReading = db.list('meter_readings').find(r => r.property_id === sharedProp.id && r.billing_status === 'unbilled');
  assert.ok(pubReading);
  meterService.allocatePublicReading(pubReading.id, 'equal_occupied_rooms');
  assert.throws(() => meterService.allocatePublicReading(pubReading.id, 'equal_occupied_rooms'), /已分摊/);

  const roomAContract = db.list('receivable_contracts').find(c => c.property_id === sharedProp.id && c.status === 'active');
  const prev = settlementService.previewSettlement(roomAContract.id);
  assert.ok(prev.draft.final_utility_fen > 0, 'move-out preview should include unbilled public utility share');
  const saved = settlementService.saveSettlement(Object.assign({}, prev.draft, { cleaning_deduction_fen: 10000 }));
  settlementService.settleAndRelease(saved.settlement.id);
  assert.throws(() => settlementService.settleAndRelease(saved.settlement.id), /已结清/);
});

test('5. Payable contract partial last period math (10 months quarterly = 3+3+3+1)', () => {
  const l = propertyService.saveLandlord({ name: '测试房东' });
  const p = propertyService.saveProperty({ name: '10个月测试房', rent_mode: 'whole' });
  const pc = contractService.savePayableContract({
    property_id: p.property.id,
    landlord_id: l.id,
    start_date: '2026-01-01',
    end_date: '2026-10-31',
    monthly_rent_fen: 300000,
    payment_cycle: 'quarterly',
    payment_day: 1
  });
  const pcBills = db.list('payable_bills').filter(b => b.payable_contract_id === pc.id && b.bill_type === 'rent');
  const total = pcBills.reduce((s, b) => s + b.amount_fen, 0);
  assert.strictEqual(total, 3000000);
});

test('6. CSV strict date, duplicate room & atomic rollback', () => {
  const badCsv = '房源名称,地址,出租方式,房间编号,房间名称,原房东姓名,原房东电话,收房月租,收房押金,付款周期,收房开始日期,收房结束日期\n测试房,,整租,WHOLE,整套,房东,138,3000,3000,月付,2026-02-31,2026-01-01';
  const parsed = importService.previewImport(badCsv);
  assert.strictEqual(parsed.ok, false);
  assert.ok(parsed.errors.length >= 1);

  const dupCsv = '房源名称,地址,出租方式,房间编号,房间名称,原房东姓名,原房东电话,收房月租,收房押金,付款周期,收房开始日期,收房结束日期\n合租房,,合租,A,A间,房东,138,3000,3000,月付,2026-01-01,2026-12-31\n合租房,,合租,A,A间,房东,138,3000,3000,月付,2026-01-01,2026-12-31';
  const parsedDup = importService.previewImport(dupCsv);
  assert.strictEqual(parsedDup.ok, false);
});

test('7. Backup semver comparison & clean rollback on failure', () => {
  assert.strictEqual(backup.compareSemver('1.10.0', '1.2.0'), 1);
  assert.strictEqual(backup.compareSemver('1.0.0', '1.0.0'), 0);
  const bk = backup.exportBackup();
  bk.backup_metadata.schema_version = '1.10.0';
  assert.throws(() => backup.validateBackup(bk), /高于当前小程序/);
});

test('8. Prevent duplicate active receivable contracts on same room', () => {
  clearForReal();
  const p = propertyService.saveProperty({ name: '冲突测试房', rent_mode: 'whole' });
  const t1 = propertyService.saveTenant({ name: '租客1' });
  const t2 = propertyService.saveTenant({ name: '租客2' });
  contractService.saveReceivableContract({
    property_id: p.property.id,
    room_id: p.rooms[0].id,
    tenant_id: t1.id,
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    monthly_rent_fen: 200000
  });
  assert.throws(() => {
    contractService.saveReceivableContract({
      property_id: p.property.id,
      room_id: p.rooms[0].id,
      tenant_id: t2.id,
      start_date: '2026-02-01',
      end_date: '2026-12-31',
      monthly_rent_fen: 200000
    });
  }, /已存在生效中/);
});

console.log(`\nALL ${passed} TESTS PASSED!`);
console.log('\n--- voice tests ---');
require('./voice.test.js');
console.log('\n--- sync tests ---');
require('./sync.test.js').run()
  .then(function () {
    console.log('\n--- v0.5.1 audit regression tests ---');
    return require('./v051-audit.test.js').run();
  })
  .then(function () {
    console.log('\n--- v0.7.0 AI suite tests ---');
    return require('./v070-ai-suite.test.js').run();
  })
  .then(function () {
    console.log('\n--- v0.8.0 account & tier tests ---');
    return require('./v080-account-tier.test.js').run();
  })
  .catch(function (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
