// 智能入账：把用户确认过的草稿写进账本。全部走已有的收款、抄表、合同服务，沿用它们的校验。
const db = require('../storage/db');
const { today, formatDate } = require('../utils/date');

function isStrictDate(v) {
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && formatDate(s) === s;
}
const { billBalance } = require('../domain/bill');
const { METER_TYPE_LABEL } = require('../domain/ai/smartEntry');
const billService = require('./bill-service');
const meterService = require('./meter-service');
const contractService = require('./contract-service');
const propertyService = require('./property-service');
const ops = require('./ops-service');

function buildContext() {
  const contracts = db.list('receivable_contracts').filter(function (c) { return c.status === 'active'; });
  const rooms = [];
  propertyService.listProperties().forEach(function (p) {
    p.rooms.forEach(function (r) {
      const contract = contracts.filter(function (c) { return c.room_id === r.id; })[0];
      const tenant = contract ? db.get('tenants', contract.tenant_id) : null;
      rooms.push({
        id: r.id,
        name: r.name,
        room_code: r.room_code,
        is_whole_unit_default: !!r.is_whole_unit_default,
        property_id: p.id,
        property_name: p.name,
        tenant_id: tenant ? tenant.id : '',
        tenant_name: tenant ? tenant.name : '',
        label: p.name + ' · ' + r.name + (tenant ? '（' + tenant.name + '）' : '')
      });
    });
  });
  return { rooms: rooms, today: today() };
}

function openBillsOfRoom(roomId) {
  if (!roomId) return [];
  return db.list('receivable_bills').filter(function (b) {
    return b.room_id === roomId && b.status !== 'paid' && b.status !== 'cancelled' && billBalance(b) > 0;
  }).sort(function (a, b) {
    // 房租账单优先于押金单，再按应付日从早到晚
    const ad = a.bill_type === 'deposit' ? 1 : 0;
    const bd = b.bill_type === 'deposit' ? 1 : 0;
    return ad - bd || String(a.due_date).localeCompare(String(b.due_date));
  });
}

function findMeter(roomId, propertyId, type, isWholeUnitDefault) {
  const list = meterService.listMeters(propertyId).filter(function (m) { return m.meter_type === type; });
  const direct = list.filter(function (m) { return m.room_id === roomId && m.scope !== 'public'; })[0];
  if (direct) return direct;
  if (isWholeUnitDefault) {
    return list.filter(function (m) { return m.scope === 'whole_unit' && !m.room_id; })[0] || null;
  }
  return null;
}

function attach(ownerType, ownerId, path) {
  if (!path) return;
  db.upsert('attachments', { owner_type: ownerType, owner_id: ownerId, local_path: path, mime_type: 'image/jpeg', file_size: 0, notes: '' });
}

function confirmPayment(f, photoPath) {
  if (!f.room_id) throw new Error('请选择房间');
  const bills = openBillsOfRoom(f.room_id);
  const bill = f.bill_id ? bills.filter(function (b) { return b.id === f.bill_id; })[0] : bills[0];
  if (!bill) throw new Error('这个房间没有待收账单，请先到「账单」出账');
  const amount = Number(f.amount_cents) || 0;
  const waive = Number(f.waive_cents) || 0;
  if (amount < 0 || waive < 0) throw new Error('收款或抹零金额不能为负数');
  if (amount + waive <= 0) throw new Error('请填写大于 0 的收款或抹零金额');
  if (f.paid_date && !isStrictDate(f.paid_date)) throw new Error('收款日期不合法，请核对');
  if (amount + waive > billBalance(bill)) throw new Error('金额超过这张账单的待收余额，请核对或换一张账单');
  const before = {};
  db.list('payment_records').forEach(function (p) { before[p.id] = true; });
  billService.collectPayment({
    receivable_bill_id: bill.id,
    amount_fen: amount,
    waive_amount_fen: waive,
    method: f.method,
    paid_at: f.paid_date && f.paid_date !== today() ? f.paid_date : undefined,
    notes: f.notes || (waive ? '抹零' : '')
  });
  const created = db.list('payment_records').filter(function (p) { return !before[p.id]; })[0];
  if (created) attach('payment_record', created.id, photoPath);
  return { message: '收款已入账', ids: created ? [created.id] : [] };
}

function confirmMeters(list, photoPath) {
  // 先全部校验再写入，避免电表存了、水表失败的半截状态
  const jobs = list.map(function (f) {
    if (!f.room_id) throw new Error('请选择房间');
    const room = db.get('rooms', f.room_id);
    const label = METER_TYPE_LABEL[f.meter_type] || '表计';
    const meter = room && findMeter(room.id, room.property_id, f.meter_type, !!room.is_whole_unit_default);
    if (!meter) throw new Error('这个房间还没有' + label + '，请先到房间详情里添加表计');
    const reading = f.reading === '' || f.reading === null || f.reading === undefined ? NaN : Number(f.reading);
    if (!isFinite(reading) || reading < 0) throw new Error('请填写正确的' + label + '读数');
    const last = Number(meter.last_reading_value) || 0;
    if (reading < last) throw new Error(label + '读数小于上次的 ' + last + '，请核对；换表请到「集中抄表」处理');
    return { meter: meter, reading: reading, at: f.reading_at };
  });
  const ids = jobs.map(function (j) {
    return meterService.saveReading({ meter_id: j.meter.id, current_value: j.reading, reading_at: j.at || today(), photo_paths: photoPath ? [photoPath] : [] }).id;
  });
  return { message: '已保存 ' + ids.length + ' 条抄表', ids: ids };
}

function confirmExpense(f, photoPath) {
  const saved = ops.saveExpense(Object.assign({}, f, { id: undefined, source: 'smart_entry', receipt_photo_path: photoPath || '' }));
  return { message: '杂费已入账', ids: [saved.id] };
}

function confirmContract(f, photoPath) {
  const room = f.room_id && db.get('rooms', f.room_id);
  if (!room) throw new Error('请选择房间');
  const name = String(f.tenant_name || '').trim();
  if (!name) throw new Error('请填写租客姓名');
  if (!isStrictDate(f.start_date) || !isStrictDate(f.end_date) || f.end_date < f.start_date) throw new Error('请核对合同起止日期');
  if (!(Number(f.rent_cents) > 0)) throw new Error('请填写月租金');
  if ((Number(f.deposit_cents) || 0) < 0) throw new Error('押金不能为负数');
  const payDay = Number(f.payment_day) || 1;
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) throw new Error('收租日须在 1 到 31 之间');
  const conflict = db.list('receivable_contracts').some(function (c) { return c.room_id === room.id && c.status === 'active'; });
  if (conflict) throw new Error('该房间已有生效中的合同，请先办理退租');
  const tenant = propertyService.saveTenant({ name: name });
  const notes = ['智能入账建档'];
  if (Number(f.pay_months) > 1) notes.push('每 ' + f.pay_months + ' 个月付一次');
  if (Number(f.rent_free_days) > 0) notes.push('免租期 ' + f.rent_free_days + ' 天');
  try {
    const contract = contractService.saveReceivableContract({
      property_id: room.property_id,
      room_id: room.id,
      tenant_id: tenant.id,
      start_date: f.start_date,
      end_date: f.end_date,
      monthly_rent_fen: Number(f.rent_cents),
      deposit_fen: Number(f.deposit_cents) || 0,
      payment_day: Number(f.payment_day) || 1,
      notes: notes.join('；')
    });
    attach('receivable_contract', contract.id, photoPath);
    return { message: '合同已建档', ids: [contract.id] };
  } catch (e) {
    db.softDelete('tenants', tenant.id);
    throw e;
  }
}

/** drafts: 同一类型的草稿数组（抄表可一次多条，其余只取第一条） */
function confirmDrafts(drafts, photoPath) {
  const list = (drafts || []).filter(Boolean);
  if (!list.length) throw new Error('没有可入账的内容');
  const f = list[0].fields;
  if (list[0].type === 'payment') return confirmPayment(f, photoPath);
  if (list[0].type === 'meter') return confirmMeters(list.map(function (d) { return d.fields; }), photoPath);
  if (list[0].type === 'expense') return confirmExpense(f, photoPath);
  if (list[0].type === 'contract') return confirmContract(f, photoPath);
  throw new Error('不支持的入账类型');
}

module.exports = { buildContext, openBillsOfRoom, confirmDrafts };
