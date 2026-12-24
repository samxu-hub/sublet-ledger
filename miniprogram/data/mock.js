const db = require('../storage/db');
const { today, addDays, addMonths, formatMonth } = require('../utils/date');
const propertyService = require('../services/property-service');
const contractService = require('../services/contract-service');
const billService = require('../services/bill-service');
const meterService = require('../services/meter-service');

function seedMockData() {
  db.clearAll();
  db.upsert('app_settings', {
    reminder_days: 7,
    backup_warn_days: 7,
    currency: 'CNY',
    default_payment_day: 1,
    remind_footer_text: '转账后请告知一声，谢谢。',
    whole_unit_room_name: '整套',
    voice_enabled: true,
    voice_lang: 'zh-CN',
    voice_engine: 'wechat_system_free',
    voice_confirm_vibrate: true
  });

  const landlordA = propertyService.saveLandlord({
    name: '演示房东甲',
    phone: '13800001001',
    wechat_id: 'demo_landlord_a',
    notes: '模拟数据'
  });
  const landlordB = propertyService.saveLandlord({
    name: '演示房东乙',
    phone: '13800001002',
    wechat_id: 'demo_landlord_b',
    notes: '模拟数据'
  });

  const whole = propertyService.saveProperty({
    name: '演示·望京整租',
    address: '示例市示例区望京路 1 号',
    rent_mode: 'whole',
    layout: '2室1厅'
  });
  const shared = propertyService.saveProperty({
    name: '演示·天通苑合租',
    address: '示例市示例区天通苑 8 号楼',
    rent_mode: 'shared',
    layout: '3室1厅',
    room_codes: ['A', 'B', 'C']
  });

  const start = addMonths(today(), -2);
  const end = addMonths(today(), 10);

  contractService.savePayableContract({
    property_id: whole.property.id,
    landlord_id: landlordA.id,
    start_date: start,
    end_date: end,
    monthly_rent_fen: 450000,
    deposit_fen: 450000,
    payment_cycle: 'quarterly',
    payment_day: 5,
    status: 'active'
  });
  contractService.savePayableContract({
    property_id: shared.property.id,
    landlord_id: landlordB.id,
    start_date: start,
    end_date: end,
    monthly_rent_fen: 520000,
    deposit_fen: 520000,
    payment_cycle: 'monthly',
    payment_day: 8,
    status: 'active'
  });

  const tenantWhole = propertyService.saveTenant({ name: '演示租客周全', phone: '13900002001', wechat_id: 'demo_tenant_zhou' });
  const tenantA = propertyService.saveTenant({ name: '演示租客陈安', phone: '13900002002', wechat_id: 'demo_tenant_chen' });
  const tenantB = propertyService.saveTenant({ name: '演示租客刘北', phone: '13900002003', wechat_id: 'demo_tenant_liu' });

  const wholeRoom = whole.rooms[0];
  const roomA = shared.rooms.find(function (r) { return r.room_code === 'A'; });
  const roomB = shared.rooms.find(function (r) { return r.room_code === 'B'; });
  const roomC = shared.rooms.find(function (r) { return r.room_code === 'C'; });

  const cWhole = contractService.saveReceivableContract({
    property_id: whole.property.id,
    room_id: wholeRoom.id,
    tenant_id: tenantWhole.id,
    start_date: start,
    end_date: addDays(today(), 5),
    monthly_rent_fen: 620000,
    deposit_fen: 620000,
    payment_day: 1,
    utility_settle_mode: 'meter_plus_share',
    status: 'active',
    fixed_fees: [{ name: '网费', amount_fen: 5000 }]
  });
  const cA = contractService.saveReceivableContract({
    property_id: shared.property.id,
    room_id: roomA.id,
    tenant_id: tenantA.id,
    start_date: start,
    end_date: end,
    monthly_rent_fen: 220000,
    deposit_fen: 220000,
    payment_day: 3,
    utility_settle_mode: 'meter_plus_share',
    status: 'active',
    fixed_fees: [{ name: '卫生费', amount_fen: 3000 }]
  });
  const cB = contractService.saveReceivableContract({
    property_id: shared.property.id,
    room_id: roomB.id,
    tenant_id: tenantB.id,
    start_date: start,
    end_date: end,
    monthly_rent_fen: 210000,
    deposit_fen: 210000,
    payment_day: 3,
    utility_settle_mode: 'meter_plus_share',
    status: 'active'
  });

  const month = formatMonth(today());
  const billWhole = billService.generateMonthlyBill(cWhole.id, month);
  const billA = billService.generateMonthlyBill(cA.id, month);
  const billB = billService.generateMonthlyBill(cB.id, month);

  db.upsert('receivable_bills', Object.assign({}, billA.bill, { due_date: addDays(today(), -4) }));
  db.upsert('receivable_bills', Object.assign({}, billB.bill, { due_date: addDays(today(), 3) }));
  billService.collectPayment({
    receivable_bill_id: billWhole.bill.id,
    amount_fen: 200000,
    waive_amount_fen: 0,
    method: 'wechat_transfer',
    notes: '演示：先转一部分'
  });

  const payableRent = db.list('payable_bills').find(function (b) {
    return b.property_id === whole.property.id && b.bill_type === 'rent' && b.status !== 'paid';
  });
  if (payableRent) {
    db.upsert('payable_bills', Object.assign({}, payableRent, { due_date: addDays(today(), 2) }));
  }

  meterService.saveMeter({
    property_id: whole.property.id,
    room_id: wholeRoom.id,
    meter_type: 'electricity',
    scope: 'whole_unit',
    name: '整租电表',
    unit_price_yuan: 0.6,
    last_reading_value: 1200
  });
  meterService.saveMeter({
    property_id: whole.property.id,
    room_id: wholeRoom.id,
    meter_type: 'water',
    scope: 'whole_unit',
    name: '整租水表',
    unit_price_yuan: 5,
    last_reading_value: 80
  });
  ['A', 'B', 'C'].forEach(function (code) {
    const room = shared.rooms.find(function (r) { return r.room_code === code; });
    meterService.saveMeter({
      property_id: shared.property.id,
      room_id: room.id,
      meter_type: 'electricity',
      scope: 'room',
      name: code + '间电表',
      unit_price_yuan: 0.6,
      last_reading_value: 300
    });
  });
  const publicMeter = meterService.saveMeter({
    property_id: shared.property.id,
    meter_type: 'water',
    scope: 'public',
    name: '公区水表',
    unit_price_yuan: 5,
    last_reading_value: 50
  });
  meterService.saveReading({
    meter_id: publicMeter.id,
    current_value: 56,
    reading_at: today()
  });

  const meta = db.getMeta();
  meta.demo_mode = true;
  db.setMeta(meta);
  return true;
}

function ensureSettings() {
  if (!db.list('app_settings').length) {
    db.upsert('app_settings', {
      reminder_days: 7,
      backup_warn_days: 7,
      currency: 'CNY',
      default_payment_day: 1,
      remind_footer_text: '转账后请告知一声，谢谢。',
      whole_unit_room_name: '整套',
      voice_enabled: true,
      voice_lang: 'zh-CN',
      voice_engine: 'wechat_system_free',
      voice_confirm_vibrate: true
    });
  }
}

module.exports = {
  seedMockData,
  ensureSettings
};
