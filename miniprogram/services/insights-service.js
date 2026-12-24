// 催租体检页的数据：只读汇总，唯一写操作是记录「已提醒」时间。
const db = require('../storage/db');
const { today, addDays, nowIso, daysBetween } = require('../utils/date');
const { listReceivableBills } = require('./bill-service');
const { loadSnapshot, alive } = require('./snapshot');
const { detectUtilityAnomalies, buildMonthlyHealthSummary } = require('../domain/aiEngine');

function listDunningBills(windowDays) {
  const todayStr = today();
  const horizon = addDays(todayStr, windowDays || 7);
  return listReceivableBills(null).filter(function (b) {
    return b.bill_type !== 'deposit' && b.status !== 'paid' && b.status !== 'cancelled' && b.balance_fen > 0 && b.due_date && b.due_date <= horizon;
  }).sort(function (a, b) {
    return String(a.due_date).localeCompare(String(b.due_date));
  }).map(function (b) {
    const contract = db.get('receivable_contracts', b.receivable_contract_id);
    const days = daysBetween(b.due_date, todayStr);
    return Object.assign({}, b, {
      room_label: [b.property && b.property.name, b.room && b.room.name].filter(Boolean).join(' · '),
      tenant_name: b.tenant ? b.tenant.name : '',
      contract_end_date: contract ? contract.end_date : '',
      items: db.list('receivable_bill_items').filter(function (i) { return i.receivable_bill_id === b.id; }),
      due_text: days > 0 ? '逾期 ' + days + ' 天' : days === 0 ? '今天到期' : -days + ' 天后到期'
    });
  });
}

function markReminded(billId) {
  const bill = db.get('receivable_bills', billId);
  if (bill) db.upsert('receivable_bills', Object.assign({}, bill, { last_reminded_at: nowIso() }));
}

function getUtilityAnomalies() {
  const s = loadSnapshot();
  const names = {};
  alive(s.properties).forEach(function (p) { names[p.id] = p.name; });
  const rooms = alive(s.rooms).map(function (r) {
    return Object.assign({}, r, { label: [names[r.property_id], r.name].filter(Boolean).join(' · ') });
  });
  return detectUtilityAnomalies(s.meter_readings, rooms, s.meters);
}

function getHealth(month) {
  return buildMonthlyHealthSummary(loadSnapshot(), month ? { month: month } : undefined);
}

module.exports = { listDunningBills, markReminded, getUtilityAnomalies, getHealth };
