const db = require('../storage/db');
const { today, formatMonth } = require('../utils/date');
const { buildReminders } = require('../domain/reminder');
const { ROOM_STATUS_LABEL, BILL_STATUS_LABEL } = require('../domain/constants');
const { loadSnapshot, alive } = require('./snapshot');
const { formatYuan } = require('../utils/money');

function getWorkbench() {
  const snapshot = loadSnapshot();
  const settings = snapshot.settings || {};
  const todayStr = today();
  const currentMonth = formatMonth(todayStr);
  const reminders = buildReminders(snapshot, todayStr, settings.reminder_days || 7);
  const rooms = alive(snapshot.rooms).map(function (room) {
    const property = db.get('properties', room.property_id);
    const contract = alive(snapshot.receivable_contracts).find(function (c) {
      return c.room_id === room.id && c.status === 'active';
    });
    const tenant = contract ? db.get('tenants', contract.tenant_id) : null;
    const roomBills = alive(snapshot.receivable_bills)
      .filter(function (b) {
        if (b.room_id !== room.id || b.bill_type !== 'monthly' || b.status === 'cancelled') return false;
        if (contract && b.receivable_contract_id !== contract.id) return false;
        return true;
      })
      .sort(function (a, b) {
        return String(b.bill_month || '').localeCompare(String(a.bill_month || ''));
      });
    const monthBill =
      roomBills.find(function (b) {
        return b.bill_month === currentMonth;
      }) ||
      roomBills[0] ||
      null;
    return {
      id: room.id,
      room: room,
      property: property,
      tenant: tenant,
      contract: contract || null,
      status_label: ROOM_STATUS_LABEL[room.status] || room.status,
      bill_status_label: monthBill ? BILL_STATUS_LABEL[monthBill.status] : '未出账',
      bill_id: monthBill ? monthBill.id : ''
    };
  });

  function decorateRent(item) {
    const bill = item.bill;
    return Object.assign({}, item, {
      title: ((db.get('properties', bill.property_id) || {}).name || '') + ' ' + ((db.get('rooms', bill.room_id) || {}).name || ''),
      subtitle: ((db.get('tenants', bill.tenant_id) || {}).name || '') + ' · 未收 ' + formatYuan((bill.total_amount_fen || 0) - (bill.paid_amount_fen || 0) - (bill.offset_amount_fen || 0)),
      due_date: bill.due_date
    });
  }

  function decoratePayable(item) {
    const bill = item.bill;
    return Object.assign({}, item, {
      title: ((db.get('properties', bill.property_id) || {}).name || '') + ' · 付原房东',
      subtitle: ((db.get('landlords', bill.landlord_id) || {}).name || '') + ' · 未付 ' + formatYuan((bill.amount_fen || 0) - (bill.paid_amount_fen || 0)),
      due_date: bill.due_date
    });
  }

  function decorateContract(item) {
    const c = item.contract;
    return Object.assign({}, item, {
      title: ((db.get('properties', c.property_id) || {}).name || '') + ' ' + ((db.get('rooms', c.room_id) || {}).name || ''),
      subtitle: ((db.get('tenants', c.tenant_id) || {}).name || '') + ' 合同到期',
      due_date: c.end_date
    });
  }

  const meta = snapshot.meta || {};
  return {
    rooms: rooms,
    vacant_count: rooms.filter(function (r) {
      return r.room.status === 'vacant';
    }).length,
    occupied_count: rooms.filter(function (r) {
      return r.room.status === 'occupied';
    }).length,
    reminders: {
      rent_due: reminders.rent_due.map(decorateRent),
      contract_expire: reminders.contract_expire.map(decorateContract),
      payable_due: reminders.payable_due.map(decoratePayable),
      total: reminders.total
    },
    last_backup_at: meta.last_backup_at || '',
    demo_mode: !!meta.demo_mode
  };
}

module.exports = {
  getWorkbench
};
