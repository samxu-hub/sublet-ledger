const db = require('../storage/db');
const { today, formatMonth, daysBetween, isInMonth } = require('../utils/date');
const { buildReminders } = require('../domain/reminder');
const { ROOM_STATUS_LABEL, BILL_STATUS_LABEL } = require('../domain/constants');
const { loadSnapshot, alive } = require('./snapshot');
const { formatYuan, fenToYuan } = require('../utils/money');
const { billBalance } = require('../domain/bill');

function countdownLabel(dueDate, todayStr) {
  if (!dueDate) return '';
  const days = daysBetween(todayStr, dueDate);
  if (days < 0) return '逾期' + Math.abs(days) + '天';
  if (days === 0) return '今天到期';
  return days + '天后到期';
}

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
    const overdue = monthBill && monthBill.status !== 'paid' && monthBill.due_date && monthBill.due_date < todayStr;
    return {
      id: room.id,
      room: room,
      property: property,
      tenant: tenant,
      contract: contract || null,
      status_label: ROOM_STATUS_LABEL[room.status] || room.status,
      bill_status_label: monthBill ? BILL_STATUS_LABEL[monthBill.status] : '未出账',
      bill_id: monthBill ? monthBill.id : '',
      rent_text: contract ? formatYuan(contract.monthly_rent_fen) : '',
      tile_tone: overdue ? 'overdue' : room.status === 'occupied' ? (monthBill && monthBill.status !== 'paid' ? 'due' : 'occupied') : 'vacant'
    };
  });

  function decorateRent(item) {
    const bill = item.bill;
    const unpaid = (bill.total_amount_fen || 0) - (bill.paid_amount_fen || 0) - (bill.offset_amount_fen || 0);
    return Object.assign({}, item, {
      kind: 'rent',
      title: ((db.get('properties', bill.property_id) || {}).name || '') + ' ' + ((db.get('rooms', bill.room_id) || {}).name || ''),
      subtitle: ((db.get('tenants', bill.tenant_id) || {}).name || '') + ' · 未收 ' + formatYuan(unpaid),
      due_date: bill.due_date,
      amount_text: formatYuan(unpaid),
      room_badge: ((db.get('rooms', bill.room_id) || {}).name || ''),
      tenant_name: ((db.get('tenants', bill.tenant_id) || {}).name || ''),
      countdown: countdownLabel(bill.due_date, todayStr),
      action_text: '去收租'
    });
  }

  function decoratePayable(item) {
    const bill = item.bill;
    const unpaid = (bill.amount_fen || 0) - (bill.paid_amount_fen || 0);
    return Object.assign({}, item, {
      kind: 'payable',
      title: ((db.get('properties', bill.property_id) || {}).name || '') + ' · 付原房东',
      subtitle: ((db.get('landlords', bill.landlord_id) || {}).name || '') + ' · 未付 ' + formatYuan(unpaid),
      due_date: bill.due_date,
      amount_text: formatYuan(unpaid),
      room_badge: '应付',
      tenant_name: ((db.get('landlords', bill.landlord_id) || {}).name || ''),
      countdown: countdownLabel(bill.due_date, todayStr),
      action_text: '去付款'
    });
  }

  function decorateContract(item) {
    const c = item.contract;
    return Object.assign({}, item, {
      kind: 'expire',
      title: ((db.get('properties', c.property_id) || {}).name || '') + ' ' + ((db.get('rooms', c.room_id) || {}).name || ''),
      subtitle: ((db.get('tenants', c.tenant_id) || {}).name || '') + ' 合同到期',
      due_date: c.end_date,
      amount_text: formatYuan(c.monthly_rent_fen),
      room_badge: ((db.get('rooms', c.room_id) || {}).name || ''),
      tenant_name: ((db.get('tenants', c.tenant_id) || {}).name || ''),
      countdown: countdownLabel(c.end_date, todayStr),
      action_text: '看合同'
    });
  }

  const monthBills = alive(snapshot.receivable_bills).filter(function (b) {
    return b.bill_month === currentMonth && b.bill_type !== 'deposit' && b.status !== 'cancelled';
  });
  const monthDueFen = monthBills.reduce(function (sum, b) {
    return sum + Math.max(0, billBalance(b));
  }, 0);
  const monthReceivedFen = alive(snapshot.payment_records)
    .filter(function (p) {
      if (!isInMonth(p.paid_at, currentMonth)) return false;
      if (p.purpose === 'tenant_deposit') return false;
      const bill = db.get('receivable_bills', p.receivable_bill_id);
      return !bill || bill.bill_type !== 'deposit';
    })
    .reduce(function (sum, p) {
      return sum + (Number(p.amount_fen) || 0);
    }, 0);

  const meta = snapshot.meta || {};
  const occupied = rooms.filter(function (r) {
    return r.room.status === 'occupied';
  }).length;
  return {
    rooms: rooms,
    vacant_count: rooms.filter(function (r) {
      return r.room.status === 'vacant';
    }).length,
    occupied_count: occupied,
    reminders: {
      rent_due: reminders.rent_due.map(decorateRent),
      contract_expire: reminders.contract_expire.map(decorateContract),
      payable_due: reminders.payable_due.map(decoratePayable),
      total: reminders.total
    },
    kpi: {
      month_due_text: fenToYuan(monthDueFen),
      month_received_text: formatYuan(monthReceivedFen),
      occupied_text: occupied + '/' + rooms.length,
      todo_text: String(reminders.total || 0)
    },
    last_backup_at: meta.last_backup_at || '',
    demo_mode: !!meta.demo_mode
  };
}

module.exports = {
  getWorkbench
};
