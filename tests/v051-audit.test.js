const { resetDb, assert, assertEqual } = require('./helpers');
const db = require('../miniprogram/storage/db');
const backup = require('../miniprogram/storage/backup');
const { bootstrap } = require('../miniprogram/services/bootstrap');
const propertyService = require('../miniprogram/services/property-service');
const contractService = require('../miniprogram/services/contract-service');
const billService = require('../miniprogram/services/bill-service');
const settlementService = require('../miniprogram/services/settlement-service');
const importService = require('../miniprogram/services/import-service');
const settingsService = require('../miniprogram/services/settingsService');
const syncService = require('../miniprogram/services/syncService');
const { deriveReceivableStatus } = require('../miniprogram/domain/bill');
const { amortizedProfitForProperty } = require('../miniprogram/domain/profit');
const { parseVoiceCommand, matchPayment } = require('../miniprogram/domain/voiceParser');

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(function () {
      passed += 1;
      console.log('PASS [v0.5.1]:', name);
    });
}

function assertThrows(fn, msgPart) {
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    if (msgPart && String(e.message || '').indexOf(msgPart) < 0) {
      throw new Error('Expected error containing "' + msgPart + '", got: ' + e.message);
    }
  }
  assert(threw, 'Expected function to throw' + (msgPart ? ' (' + msgPart + ')' : ''));
}

function run() {
  return import('../cloud-worker/src/index.js').then(function (worker) {
    return test('1. Mid-month payable contract anniversary periods & duplicate active block', function () {
      resetDb();
      const landlord = propertyService.saveLandlord({ name: '王房东' });
      const savedProp = propertyService.saveProperty({ name: '金陵花园1栋', address: '测试路1号', rent_mode: 'whole' });
      const contract = contractService.savePayableContract({
        property_id: savedProp.property.id,
        landlord_id: landlord.id,
        start_date: '2026-03-15',
        end_date: '2026-06-14',
        monthly_rent_fen: 300000,
        payment_cycle: 'quarterly',
        payment_day: 15
      });
      const bills = db.list('payable_bills').filter(function (b) {
        return b.payable_contract_id === contract.id && b.bill_type === 'rent';
      });
      assertEqual(bills.length, 1, 'exact 3 months mid-month should produce 1 quarterly bill');
      assertEqual(bills[0].period_start, '2026-03-15');
      assertEqual(bills[0].period_end, '2026-06-14');
      assertEqual(bills[0].amount_fen, 900000);

      assertThrows(function () {
        contractService.savePayableContract({
          property_id: savedProp.property.id,
          landlord_id: landlord.id,
          start_date: '2026-04-01',
          end_date: '2026-12-31',
          monthly_rent_fen: 300000,
          payment_cycle: 'monthly'
        });
      }, '已存在生效中');
    }).then(function () {
      return test('2. Unpaid deposit settlement, negative deduction rejection & deposit cancel on move-out', function () {
        resetDb();
        const savedProp = propertyService.saveProperty({ name: '测试公馆', rent_mode: 'whole' });
        const room = savedProp.rooms[0];
        const tenant = propertyService.saveTenant({ name: '张三' });
        const rc = contractService.saveReceivableContract({
          property_id: savedProp.property.id,
          room_id: room.id,
          tenant_id: tenant.id,
          start_date: '2026-01-01',
          end_date: '2026-12-31',
          monthly_rent_fen: 200000,
          deposit_fen: 200000,
          payment_cycle: 'monthly'
        });
        // Deposit bill is unpaid -> preview must show 0 actual paid deposit
        const preview = settlementService.previewSettlement(rc.id, '2026-02-01');
        assertEqual(preview.draft.deposit_fen, 0, 'unpaid deposit must not be refunded');

        // Reject negative deductions
        assertThrows(function () {
          settlementService.saveSettlement(Object.assign({}, preview.draft, {
            damage_deduction_fen: -5000
          }));
        }, '不能为负数');

        // Save valid settlement and release -> unpaid deposit bill should be cancelled
        const saved = settlementService.saveSettlement(Object.assign({}, preview.draft, {
          cleaning_deduction_fen: 10000
        }));
        settlementService.settleAndRelease(saved.settlement.id);
        const depBills = db.list('receivable_bills').filter(function (b) {
          return b.receivable_contract_id === rc.id && b.bill_type === 'deposit';
        });
        assertEqual(depBills[0].status, 'cancelled', 'unpaid deposit bill cancelled on move-out');
      });
    }).then(function () {
      return test('3. Overpayment guard on collectPayment & payPayable + zero-yuan bill status', function () {
        resetDb();
        bootstrap();
        const rBill = billService.listReceivableBills(null).find(function (b) { return b.balance_fen > 0; });
        assertThrows(function () {
          billService.collectPayment({
            receivable_bill_id: rBill.id,
            amount_fen: rBill.balance_fen + 10000,
            method: 'wechat_transfer'
          });
        }, '超过');

        const pBill = billService.listPayableBills(null).find(function (b) { return b.balance_fen > 0; });
        assertThrows(function () {
          billService.payPayable({
            payable_bill_id: pBill.id,
            amount_fen: pBill.balance_fen + 10000
          });
        }, '超过');

        assertEqual(deriveReceivableStatus({ total_amount_fen: 0, paid_amount_fen: 0, offset_amount_fen: 0, status: 'unpaid' }), 'paid');
      });
    }).then(function () {
      return test('4. Partial-month landlord rent proration in profit calculation', function () {
        const result = amortizedProfitForProperty({
          payable_contracts: [{
            id: 'pc1',
            property_id: 'p1',
            status: 'active',
            start_date: '2026-04-16',
            end_date: '2026-10-15',
            monthly_rent_fen: 300000
          }],
          receivable_bills: []
        }, 'p1', '2026-04');
        // April has 30 days, April 16..30 inclusive = 15 days => 150000 fen
        assertEqual(result.landlord_rent_amortized_fen, 150000);
      });
    }).then(function () {
      return test('5. db.get soft-delete filter, room edit preserves status, non-empty validation', function () {
        resetDb();
        const savedProp = propertyService.saveProperty({ name: '阳光公寓', rent_mode: 'whole' });
        const room = savedProp.rooms[0];
        db.upsert('rooms', Object.assign({}, room, { status: 'occupied', notes: '朝阳主卧' }));
        const updated = propertyService.saveRoom({ id: room.id, property_id: savedProp.property.id, name: 'A间-主卧', list_rent_fen: 220000 });
        assertEqual(updated.status, 'occupied');
        assertEqual(updated.notes, '朝阳主卧');

        assertThrows(function () { propertyService.saveRoom({ property_id: savedProp.property.id, name: '   ' }); }, '房间名');
        assertThrows(function () { propertyService.saveLandlord({ name: '' }); }, '姓名');
        assertThrows(function () { propertyService.saveTenant({ name: '' }); }, '姓名');

        db.softDelete('rooms', room.id);
        assertEqual(db.get('rooms', room.id), null);
        assert(db.get('rooms', room.id, { includeDeleted: true }) !== null);
      });
    }).then(function () {
      return test('6. Backup mandatory checksum & rollback preserves sync_token', function () {
        resetDb();
        bootstrap();
        settingsService.saveSyncSettings({ sync_token: 'keep-me-secret' });
        const exported = backup.exportBackup();
        delete exported.backup_metadata.checksum;
        assertThrows(function () {
          backup.importBackup(exported);
        }, '校验');
        assertEqual(settingsService.getSettings().sync_token, 'keep-me-secret');
      });
    }).then(function () {
      return test('7. CSV re-import idempotency (no duplicate properties/contracts)', function () {
        resetDb();
        const csv = [
          '房源名称,地址,出租方式,房间编号,房间名称,原房东姓名,原房东电话,收房月租,收房押金,付款周期,收房开始日期,收房结束日期,租客姓名,租客电话,出租月租,出租押金,出租开始日期,出租结束日期,收租日',
          '星河湾3栋,武进路88号,合租,101,101室,赵总,13900001111,4000,4000,月付,2026-01-01,2027-01-01,李明,13800001111,1800,1800,2026-01-01,2026-12-31,5'
        ].join('\n');
        const p1 = importService.previewImport(csv);
        assert(p1.ok, 'first CSV preview should be ok: ' + JSON.stringify(p1.errors));
        importService.applyImport(csv);
        const p2 = importService.previewImport(csv);
        importService.applyImport(csv);
        assertEqual(db.list('properties').length, 1);
        assertEqual(db.list('payable_contracts').length, 1);
        assertEqual(db.list('receivable_contracts').length, 1);
      });
    }).then(function () {
      return test('8. Voice parser: fullwidth, negative rejection, numeric room, AND tenant+room match', function () {
        const fw = parseVoiceCommand('Ａ间电表 ５２０.５');
        assert(fw.ok && fw.room_hint === 'A间' && fw.reading === 520.5);

        const numRoom = parseVoiceCommand('101室电表 360');
        assert(numRoom.ok && numRoom.room_hint === '101室' && numRoom.reading === 360);

        const negPay = parseVoiceCommand('周全收款 -500');
        assert(!negPay.ok);

        const negMeter = parseVoiceCommand('A间电表 -12');
        assert(!negMeter.ok);

        const parsedBoth = parseVoiceCommand('A间 周全收款 1500');
        assert(parsedBoth.ok && parsedBoth.room_hint === 'A间' && parsedBoth.tenant_hint === '周全');
        const matched = matchPayment(parsedBoth, [
          { id: 'b1', status: 'unpaid', balance_fen: 150000, room_name: 'A间', tenant_name: '周全' },
          { id: 'b2', status: 'unpaid', balance_fen: 150000, room_name: 'B间', tenant_name: '周全' }
        ]);
        assert(matched.ok && matched.bill.id === 'b1', 'AND filter should uniquely match A间 + 周全');
      });
    }).then(function () {
      return test('9. Sync chunking, 401 no-retry, clear overseas URL, workspace reset & Worker hardening', function () {
        resetDb();
        bootstrap();
        // Chunking 320 records -> 3 batches (150 + 150 + 20)
        const many = [];
        for (let i = 0; i < 320; i++) many.push({ entity_type: 'rooms', entity_id: 'r' + i, payload: { name: 'R' + i } });
        const chunks = syncService.chunkRecords(many);
        assertEqual(chunks.length, 3);

        // 401 must NOT retry
        let calls = 0;
        return syncService.requestWithOneRetry(function () {
          calls += 1;
          return Promise.resolve({ status: 401, data: { ok: false } });
        }, { url: 'https://api.sublog.cloud/api/v1/sync/push' }).then(function () {
          throw new Error('should have rejected 401');
        }, function () {
          assertEqual(calls, 1, 'HTTP 401 should not retry');
        }).then(function () {
          // Clear sync_overseas_url & workspace switch resets sync_last_at
          settingsService.saveSyncSettings({ sync_overseas_url: '', sync_last_at: '2026-05-01T00:00:00Z' });
          assertEqual(settingsService.getSettings().sync_overseas_url, '');
          settingsService.saveSyncSettings({ sync_workspace_id: 'new-family-space' });
          assertEqual(settingsService.getSettings().sync_last_at, '');

          // Worker rejects invalid workspace_id and clamps 2099 updated_at
          const env = { DB: { prepare: function () { return { bind: function () { return { first: function () { return Promise.resolve(null); } }; } }; } }, SYNC_TOKEN: 't' };
          return worker.handleRequest(new Request('https://api.sublog.cloud/api/v1/sync/pull', {
            method: 'GET',
            headers: { 'X-Workspace-Id': 'bad space/id!', 'X-Sync-Token': 't' }
          }), env).then(function (res) {
            assertEqual(res.status, 400);
            const clamped = worker.clampUpdatedAt('2099-01-01T00:00:00.000Z');
            assert(Date.parse(clamped) <= Date.now() + 25 * 3600 * 1000, 'future timestamp clamped');
          });
        });
      });
    }).then(function () {
      return test('10. Pet assistant settings defaults and persistence', function () {
        resetDb();
        bootstrap();
        const s1 = settingsService.getSettings();
        assertEqual(s1.pet_assistant_enabled, true);
        assertEqual(s1.pet_assistant_active, 'kaidan');
        settingsService.saveSettings({ pet_assistant_enabled: false, pet_assistant_active: 'maqiu' });
        const s2 = settingsService.getSettings();
        assertEqual(s2.pet_assistant_enabled, false);
        assertEqual(s2.pet_assistant_active, 'maqiu');
      });
    }).then(function () {
      console.log('\nALL ' + passed + ' V0.5.1 AUDIT REGRESSION TESTS PASSED!');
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
