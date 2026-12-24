const db = require('../storage/db');
const { today, formatMonth, monthStart, monthEnd, dateInMonth, nowIso } = require('../utils/date');
const { fenToYuan } = require('../utils/money');
const {
  recalcBillTotals,
  deriveReceivableStatus,
  derivePayableStatus,
  billBalance,
  isOverdue,
  buildRemindText
} = require('../domain/bill');
const { loadSnapshot, alive } = require('./snapshot');

const WAIVE_ITEM_TITLE = '收款抹零';

function itemsOf(billId) {
  return db.list('receivable_bill_items').filter(function (item) {
    return item.receivable_bill_id === billId;
  });
}

function paymentsOf(billId) {
  return db.list('payment_records').filter(function (p) {
    return p.receivable_bill_id === billId;
  });
}

function refreshReceivableBill(billId) {
  const bill = db.get('receivable_bills', billId);
  if (!bill) throw new Error('找不到账单');
  const items = itemsOf(billId);
  const payments = paymentsOf(billId);
  const waive = payments.reduce(function (sum, p) {
    return sum + (Number(p.waive_amount_fen) || 0);
  }, 0);
  const existingWaive = items.filter(function (i) {
    return i.item_type === 'discount' && (i.title === WAIVE_ITEM_TITLE || i.title === '抹零/优惠');
  });
  if (waive > 0) {
    if (!existingWaive.length) {
      db.upsert('receivable_bill_items', {
        receivable_bill_id: billId,
        item_type: 'discount',
        title: WAIVE_ITEM_TITLE,
        amount_fen: waive,
        sort_order: 99
      });
    } else {
      db.upsert(
        'receivable_bill_items',
        Object.assign({}, existingWaive[0], { amount_fen: waive, title: WAIVE_ITEM_TITLE })
      );
    }
  } else if (existingWaive.length) {
    existingWaive.forEach(function (item) {
      db.softDelete('receivable_bill_items', item.id);
    });
  }
  const next = recalcBillTotals(bill, itemsOf(billId));
  next.paid_amount_fen = payments.reduce(function (sum, p) {
    return sum + (Number(p.amount_fen) || 0);
  }, 0);
  next.waive_amount_fen = waive;
  next.offset_amount_fen = Number(bill.offset_amount_fen) || 0;
  next.status = deriveReceivableStatus(next);
  return db.upsert('receivable_bills', next);
}

function matchesContractReading(reading, contract) {
  if (reading.billing_status !== 'unbilled') return false;
  if (reading.room_id === contract.room_id) return true;
  if (!reading.room_id && reading.property_id === contract.property_id) {
    const meter = db.get('meters', reading.meter_id);
    if (meter && meter.scope === 'whole_unit') return true;
  }
  return false;
}

function generateMonthlyBill(contractId, monthStr, rentOverrideFen) {
  const contract = db.get('receivable_contracts', contractId);
  if (!contract) throw new Error('找不到出租合同');
  const month = monthStr || formatMonth(today());
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('账期格式须为 YYYY-MM');
  const exists = db.list('receivable_bills').find(function (b) {
    return b.receivable_contract_id === contractId && b.bill_month === month && b.bill_type === 'monthly' && b.status !== 'cancelled';
  });
  if (exists) return getReceivableBillDetail(exists.id);

  const snapshot = loadSnapshot();
  const rentFen = rentOverrideFen === undefined || rentOverrideFen === null ? contract.monthly_rent_fen : rentOverrideFen;
  if (rentFen < 0) throw new Error('租金不能为负数');
  const bill = db.upsert('receivable_bills', {
    receivable_contract_id: contract.id,
    property_id: contract.property_id,
    room_id: contract.room_id,
    tenant_id: contract.tenant_id,
    bill_type: 'monthly',
    bill_month: month,
    period_start: monthStart(month),
    period_end: monthEnd(month),
    due_date: dateInMonth(month, contract.payment_day || 1),
    rent_amount_fen: rentFen,
    utility_amount_fen: 0,
    fixed_fee_amount_fen: 0,
    other_amount_fen: 0,
    discount_amount_fen: 0,
    total_amount_fen: rentFen,
    paid_amount_fen: 0,
    offset_amount_fen: 0,
    status: 'unpaid',
    notes: '',
    last_reminded_at: ''
  });

  db.upsert('receivable_bill_items', {
    receivable_bill_id: bill.id,
    item_type: 'rent',
    title: month + ' 租金',
    amount_fen: rentFen,
    sort_order: 1
  });

  alive(snapshot.contract_fixed_fees)
    .filter(function (f) {
      return f.receivable_contract_id === contract.id;
    })
    .forEach(function (fee, index) {
      db.upsert('receivable_bill_items', {
        receivable_bill_id: bill.id,
        item_type: 'fixed_fee',
        title: fee.name,
        amount_fen: fee.amount_fen,
        fixed_fee_id: fee.id,
        sort_order: 10 + index
      });
    });

  if (contract.utility_settle_mode === 'meter_plus_share') {
    alive(snapshot.meter_readings)
      .filter(function (r) {
        return matchesContractReading(r, contract);
      })
      .forEach(function (reading, index) {
        const meter = db.get('meters', reading.meter_id);
        const type = meter ? meter.meter_type : 'electricity';
        db.upsert('receivable_bill_items', {
          receivable_bill_id: bill.id,
          item_type: type,
          title: (meter ? meter.name : '抄表') + ' ' + reading.usage_value,
          quantity: reading.usage_value,
          unit_price_yuan: reading.unit_price_yuan,
          amount_fen: reading.amount_fen,
          meter_reading_id: reading.id,
          sort_order: 20 + index
        });
        db.upsert('meter_readings', Object.assign({}, reading, { billing_status: 'billed', receivable_bill_id: bill.id }));
      });

    alive(snapshot.utility_allocation_items)
      .filter(function (item) {
        return item.room_id === contract.room_id &&
          (!item.receivable_contract_id || item.receivable_contract_id === contract.id) &&
          !item.receivable_bill_id && !item.settled_in_move_out;
      })
      .forEach(function (item, index) {
        db.upsert('receivable_bill_items', {
          receivable_bill_id: bill.id,
          item_type: 'public_utility',
          title: '公区水电分摊',
          amount_fen: item.amount_fen,
          utility_allocation_item_id: item.id,
          sort_order: 40 + index
        });
        db.upsert('utility_allocation_items', Object.assign({}, item, { receivable_bill_id: bill.id }));
      });
  }

  refreshReceivableBill(bill.id);
  return getReceivableBillDetail(bill.id);
}

function collectPayment(input) {
  const bill = db.get('receivable_bills', input.receivable_bill_id);
  if (!bill) throw new Error('找不到账单');
  if (bill.status === 'cancelled') throw new Error('已取消的账单不能收款');
  if (bill.status === 'paid') throw new Error('该账单已结清，无需重复收款');
  const amount = Number(input.amount_fen) || 0;
  const waive = Number(input.waive_amount_fen) || 0;
  if (amount < 0 || waive < 0) throw new Error('收款金额和抹零金额不能为负数');
  if (amount + waive <= 0) throw new Error('请填写收款金额或抹零金额');
  if (waive > 0 && !String(input.notes || '').trim()) throw new Error('抹零时请填写备注');
  const balance = Math.max(0, billBalance(bill));
  if (!input.allow_overpay && balance > 0 && amount + waive > balance) {
    throw new Error('收款与抹零合计超过待收余额，请核对金额');
  }
  const purpose = bill.bill_type === 'deposit' ? 'tenant_deposit' : input.purpose || 'bill';
  db.upsert('payment_records', {
    receivable_bill_id: bill.id,
    property_id: bill.property_id,
    room_id: bill.room_id,
    tenant_id: bill.tenant_id,
    amount_fen: amount,
    waive_amount_fen: waive,
    paid_at: input.paid_at || nowIso(),
    method: input.method || 'wechat_transfer',
    purpose: purpose,
    notes: input.notes || ''
  });
  return refreshReceivableBill(bill.id);
}

function payPayable(input) {
  const bill = db.get('payable_bills', input.payable_bill_id);
  if (!bill) throw new Error('找不到应付账单');
  if (bill.status === 'cancelled') throw new Error('已取消的应付账单不能付款');
  if (bill.status === 'paid') throw new Error('该应付账单已付清');
  const amount = Number(input.amount_fen) || 0;
  if (amount <= 0) throw new Error('请填写大于 0 的付款金额');
  const payBal = Math.max(0, (Number(bill.amount_fen) || 0) - (Number(bill.paid_amount_fen) || 0));
  if (!input.allow_overpay && payBal > 0 && amount > payBal) {
    throw new Error('付款金额超过待付余额，请核对金额');
  }
  db.upsert('payable_payment_records', {
    payable_bill_id: bill.id,
    property_id: bill.property_id,
    amount_fen: amount,
    paid_at: input.paid_at || nowIso(),
    method: input.method || 'wechat',
    purpose: bill.bill_type === 'deposit' ? 'landlord_deposit' : 'bill',
    notes: input.notes || ''
  });
  const payments = db.list('payable_payment_records').filter(function (p) {
    return p.payable_bill_id === bill.id;
  });
  const paid = payments.reduce(function (sum, p) {
    return sum + (Number(p.amount_fen) || 0);
  }, 0);
  const next = Object.assign({}, bill, { paid_amount_fen: paid });
  next.status = derivePayableStatus(next);
  return db.upsert('payable_bills', next);
}

function getReceivableBillDetail(id) {
  const bill = db.get('receivable_bills', id);
  if (!bill) return null;
  const snapshot = loadSnapshot();
  const items = alive(snapshot.receivable_bill_items).filter(function (i) {
    return i.receivable_bill_id === id;
  });
  const payments = alive(snapshot.payment_records).filter(function (p) {
    return p.receivable_bill_id === id;
  });
  return {
    bill: bill,
    items: items,
    payments: payments,
    property: db.get('properties', bill.property_id),
    room: db.get('rooms', bill.room_id),
    tenant: db.get('tenants', bill.tenant_id),
    balance_fen: billBalance(bill),
    overdue: isOverdue(bill, today())
  };
}

function getPayableBillDetail(id) {
  const bill = db.get('payable_bills', id);
  if (!bill) return null;
  const snapshot = loadSnapshot();
  return {
    bill: bill,
    payments: alive(snapshot.payable_payment_records).filter(function (p) {
      return p.payable_bill_id === id;
    }),
    property: db.get('properties', bill.property_id),
    landlord: db.get('landlords', bill.landlord_id),
    balance_fen: (bill.amount_fen || 0) - (bill.paid_amount_fen || 0),
    overdue: isOverdue(bill, today())
  };
}

function listReceivableBills(filter) {
  const snapshot = loadSnapshot();
  return alive(snapshot.receivable_bills)
    .filter(function (b) {
      if (!filter) return true;
      if (filter.status === 'overdue') return isOverdue(b, today());
      if (filter.status && b.status !== filter.status) return false;
      if (filter.bill_type && b.bill_type !== filter.bill_type) return false;
      return true;
    })
    .map(function (b) {
      return Object.assign({}, b, {
        property: db.get('properties', b.property_id),
        room: db.get('rooms', b.room_id),
        tenant: db.get('tenants', b.tenant_id),
        balance_fen: billBalance(b),
        overdue: isOverdue(b, today())
      });
    })
    .sort(function (a, b) {
      return String(b.due_date).localeCompare(String(a.due_date));
    });
}

function listPayableBills(filter) {
  const snapshot = loadSnapshot();
  return alive(snapshot.payable_bills)
    .filter(function (b) {
      if (!filter) return true;
      if (filter.status === 'overdue') return isOverdue(b, today());
      if (filter.status && b.status !== filter.status) return false;
      return true;
    })
    .map(function (b) {
      return Object.assign({}, b, {
        property: db.get('properties', b.property_id),
        landlord: db.get('landlords', b.landlord_id),
        balance_fen: (b.amount_fen || 0) - (b.paid_amount_fen || 0),
        overdue: isOverdue(b, today())
      });
    })
    .sort(function (a, b) {
      return String(b.due_date).localeCompare(String(a.due_date));
    });
}

function buildRemindPayload(billId) {
  const detail = getReceivableBillDetail(billId);
  if (!detail) throw new Error('找不到账单');
  const settings = db.list('app_settings')[0] || {};
  const text = buildRemindText({
    property_name: detail.property ? detail.property.name : '',
    room_name: detail.room ? detail.room.name : '',
    tenant_name: detail.tenant ? detail.tenant.name : '',
    bill_month: detail.bill.bill_month,
    due_date: detail.bill.due_date,
    items: detail.items.map(function (item) {
      return { title: item.title, item_type: item.item_type, amount_yuan: fenToYuan(item.amount_fen) };
    }),
    total_yuan: fenToYuan(detail.bill.total_amount_fen),
    paid_yuan: fenToYuan(detail.bill.paid_amount_fen),
    balance_yuan: fenToYuan(detail.balance_fen),
    footer: settings.remind_footer_text || '转账后请告知一声，谢谢。'
  });
  db.upsert('receivable_bills', Object.assign({}, detail.bill, { last_reminded_at: nowIso() }));
  return { detail: detail, text: text };
}

module.exports = {
  generateMonthlyBill,
  collectPayment,
  payPayable,
  refreshReceivableBill,
  getReceivableBillDetail,
  getPayableBillDetail,
  listReceivableBills,
  listPayableBills,
  buildRemindPayload
};
