const { resetDb, assert, assertEqual } = require('./helpers');
const { parseVoiceCommand, matchMeter, matchPayment } = require('../miniprogram/domain/voiceParser');
const settingsService = require('../miniprogram/services/settingsService');
const backup = require('../miniprogram/storage/backup');
const db = require('../miniprogram/storage/db');
const { bootstrap, clearForReal } = require('../miniprogram/services/bootstrap');
const { checksumCollections } = require('../miniprogram/utils/checksum');
const meterService = require('../miniprogram/services/meter-service');
const propertyService = require('../miniprogram/services/property-service');
const billService = require('../miniprogram/services/bill-service');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS:', name);
}

function expectMeter(text, room, type, reading) {
  const parsed = parseVoiceCommand(text);
  assert(parsed.ok, text + ' should parse: ' + parsed.message);
  assertEqual(parsed.intent, 'meter', text + ' intent');
  assertEqual(parsed.room_hint, room, text + ' room');
  assertEqual(parsed.meter_type, type, text + ' type');
  assertEqual(parsed.reading, reading, text + ' reading');
}

function expectPayment(text, amountFen, hintPart) {
  const parsed = parseVoiceCommand(text);
  assert(parsed.ok, text + ' should parse: ' + parsed.message);
  assertEqual(parsed.intent, 'payment', text + ' intent');
  assertEqual(parsed.amount_fen, amountFen, text + ' amount');
  const blob = (parsed.tenant_hint || '') + (parsed.room_hint || '');
  assert(blob.indexOf(hintPart) >= 0, text + ' hint ' + blob);
}

function expectFail(text, part) {
  const parsed = parseVoiceCommand(text);
  assert(!parsed.ok, text + ' should fail');
  assert(String(parsed.message).indexOf(part) >= 0, text + ' message: ' + parsed.message);
}

test('simplified chinese meter phrases', () => {
  expectMeter('A间电表 520', 'A间', 'electricity', 520);
  expectMeter('B间水表 138', 'B间', 'water', 138);
  expectMeter('C间燃气 12.5', 'C间', 'gas', 12.5);
  expectMeter('整套电表 1300', '整套', 'electricity', 1300);
});

test('traditional chinese meter phrases', () => {
  expectMeter('A間電錶 520', 'A间', 'electricity', 520);
  expectMeter('B間水錶 138.6', 'B间', 'water', 138.6);
  expectMeter('整套燃氣 9', '整套', 'gas', 9);
});

test('english and japanese meter phrases', () => {
  expectMeter('Room A electric 520', 'A间', 'electricity', 520);
  expectMeter('Room B water 138', 'B间', 'water', 138);
  expectMeter('A室電気 520', 'A间', 'electricity', 520);
  expectMeter('B室水道 138', 'B间', 'water', 138);
  expectMeter('C室ガス 11', 'C间', 'gas', 11);
});

test('payment phrases convert yuan to fen', () => {
  expectPayment('周全收款 2000', 200000, '周全');
  expectPayment('陈安收租 500.5', 50050, '陈安');
  expectPayment('刘北转账 800元', 80000, '刘北');
  expectPayment('周全已收 2000', 200000, '周全');
  expectPayment('A间交租 1200', 120000, 'A间');
  expectPayment('Zhou paid 2000', 200000, 'Zhou');
  expectPayment('周全 rent 2000', 200000, '周全');
  expectPayment('周全入金 2000', 200000, '周全');
  expectPayment('周全轉賬 2000', 200000, '周全');
});

test('fullwidth digits and decimals', () => {
  expectMeter('A间电表 ５２０．５', 'A间', 'electricity', 520.5);
  expectPayment('周全收款 ２０００．５', 200050, '周全');
});

test('unclear phrases never guess', () => {
  expectFail('', '请先说出或输入口令');
  expectFail('电表 520', '没有听清房间');
  expectFail('A间 520', '没有听清表计类型');
  expectFail('A间电表', '没有听清抄表读数');
  expectFail('收款 2000', '没有听清租客或房间');
  expectFail('周全收款', '没有听清收款金额');
  expectFail('随便说一句', '没听清是抄表还是收款');
  expectFail('A间电表 520 上次 300', '多个数字');
  expectFail('周全收款 2000 又 100', '多个数字');
  expectFail('A间电表收款 520', '分开说');
  expectFail('周全收款 0', '大于 0');
});

test('match meter and payment against mock ledger', () => {
  resetDb();
  bootstrap();
  const shared = propertyService.listProperties().find(function (p) { return p.rent_mode === 'shared'; });
  const meters = meterService.getBatchSheet(shared.id).meters;
  const meterHit = matchMeter(parseVoiceCommand('A间电表 520'), meters);
  assert(meterHit.ok, meterHit.message);
  assertEqual(meterHit.meter.room_name, 'A间');
  const miss = matchMeter(parseVoiceCommand('B间水表 138'), meters);
  assert(!miss.ok, 'shared B room has no water meter in demo data');

  const bills = billService.listReceivableBills(null).map(function (b) {
    return Object.assign({}, b, {
      tenant_name: b.tenant ? b.tenant.name : '',
      room_name: b.room ? b.room.name : ''
    });
  });
  const pay = matchPayment(parseVoiceCommand('周全收款 2000'), bills);
  assert(!pay.ok && pay.multiple, 'demo tenant usually has more than one open bill');
  assert(pay.bills.length > 1, 'should ask user to pick');
});

test('voice settings defaults and persistence', () => {
  resetDb();
  clearForReal();
  const settings = settingsService.getSettings();
  assertEqual(settings.voice_enabled, true);
  assertEqual(settings.voice_lang, 'zh-CN');
  assertEqual(settings.voice_engine, 'wechat_system_free');
  assertEqual(settings.voice_confirm_vibrate, true);
  settingsService.saveVoiceSettings({
    voice_enabled: false,
    voice_lang: 'ja-JP',
    voice_engine: 'cloud_ai_reserved',
    voice_confirm_vibrate: false
  });
  const saved = settingsService.getSettings();
  assertEqual(saved.voice_enabled, false);
  assertEqual(saved.voice_lang, 'ja-JP');
  assertEqual(saved.voice_engine, 'cloud_ai_reserved');
  assertEqual(saved.voice_confirm_vibrate, false);
  settingsService.saveSettings({ reminder_days: 9 });
  const kept = settingsService.getSettings();
  assertEqual(kept.reminder_days, 9);
  assertEqual(kept.voice_lang, 'ja-JP');
});

test('v0.3.1 backup without voice fields gets defaults', () => {
  resetDb();
  bootstrap();
  const exported = backup.exportBackup();
  exported.collections.app_settings = (exported.collections.app_settings || []).map(function (row) {
    const next = Object.assign({}, row);
    delete next.voice_enabled;
    delete next.voice_lang;
    delete next.voice_engine;
    delete next.voice_confirm_vibrate;
    return next;
  });
  exported.backup_metadata.app_version = '0.3.1';
  exported.backup_metadata.checksum = checksumCollections(exported.collections);
  db.clearAll();
  backup.importBackup(exported);
  const restored = settingsService.getSettings();
  assertEqual(restored.voice_enabled, true);
  assertEqual(restored.voice_lang, 'zh-CN');
  assertEqual(restored.voice_engine, 'wechat_system_free');
  assertEqual(restored.voice_confirm_vibrate, true);
  const raw = db.list('app_settings')[0];
  assertEqual(raw.voice_enabled, true);
});

console.log('\nALL ' + passed + ' VOICE TESTS PASSED!');
