const { CYCLE_MONTHS } = require('./constants');

function sumItems(items, type) {
  return (items || [])
    .filter(function (item) {
      return !item.is_deleted && item.item_type === type;
    })
    .reduce(function (sum, item) {
      return sum + (Number(item.amount_fen) || 0);
    }, 0);
}

function recalcBillTotals(bill, items) {
  const rent = sumItems(items, 'rent');
  const utility =
    sumItems(items, 'water') +
    sumItems(items, 'electricity') +
    sumItems(items, 'gas') +
    sumItems(items, 'public_utility');
  const fixed = sumItems(items, 'fixed_fee');
  const other = sumItems(items, 'other') + sumItems(items, 'deposit');
  const discount = sumItems(items, 'discount');
  const total = rent + utility + fixed + other - discount;
  return Object.assign({}, bill, {
    rent_amount_fen: rent,
    utility_amount_fen: utility,
    fixed_fee_amount_fen: fixed,
    other_amount_fen: other,
    discount_amount_fen: discount,
    total_amount_fen: Math.max(0, total)
  });
}

function billBalance(bill) {
  return (
    (Number(bill.total_amount_fen) || 0) -
    (Number(bill.paid_amount_fen) || 0) -
    (Number(bill.offset_amount_fen) || 0)
  );
}

function deriveReceivableStatus(bill) {
  if (bill.status === 'cancelled') return 'cancelled';
  const total = Number(bill.total_amount_fen) || 0;
  const settled = (Number(bill.paid_amount_fen) || 0) + (Number(bill.offset_amount_fen) || 0);
  if (total <= 0 && (Number(bill.discount_amount_fen) || 0) > 0) return 'paid';
  if (settled <= 0) return 'unpaid';
  if (settled < total) return 'partial';
  return 'paid';
}

function derivePayableStatus(bill) {
  if (bill.status === 'cancelled') return 'cancelled';
  const paid = Number(bill.paid_amount_fen) || 0;
  if (paid <= 0) return 'unpaid';
  if (paid < (Number(bill.amount_fen) || 0)) return 'partial';
  return 'paid';
}

function applyReceivablePayments(bill, payments) {
  const matched = (payments || []).filter(function (p) {
    return !p.is_deleted && p.receivable_bill_id === bill.id;
  });
  const paid = matched.reduce(function (sum, p) {
    return sum + (Number(p.amount_fen) || 0);
  }, 0);
  const waive = matched.reduce(function (sum, p) {
    return sum + (Number(p.waive_amount_fen) || 0);
  }, 0);
  const prevWaive = Number(bill.waive_amount_fen) || 0;
  const waiveDelta = waive - prevWaive;
  const nextDiscount = Math.max(0, (Number(bill.discount_amount_fen) || 0) + waiveDelta);
  const nextTotal = Math.max(0, (Number(bill.total_amount_fen) || 0) - waiveDelta);
  const next = Object.assign({}, bill, {
    paid_amount_fen: paid,
    waive_amount_fen: waive,
    discount_amount_fen: nextDiscount,
    total_amount_fen: nextTotal
  });
  next.status = deriveReceivableStatus(next);
  return next;
}

function applyPayablePayments(bill, payments) {
  const paid = (payments || [])
    .filter(function (p) {
      return !p.is_deleted && p.payable_bill_id === bill.id;
    })
    .reduce(function (sum, p) {
      return sum + (Number(p.amount_fen) || 0);
    }, 0);
  const next = Object.assign({}, bill, { paid_amount_fen: paid });
  next.status = derivePayableStatus(next);
  return next;
}

function cycleMonths(cycle) {
  return CYCLE_MONTHS[cycle] || 1;
}

function isOverdue(bill, today) {
  if (!bill || bill.status === 'paid' || bill.status === 'cancelled') return false;
  return bill.due_date < today;
}

function buildRemindText(payload) {
  const lines = [
    '【房租水电明细】',
    '房屋：' + (payload.property_name || '') + ' ' + (payload.room_name || ''),
    '租客：' + (payload.tenant_name || ''),
    '账期：' + (payload.bill_month || ''),
    '应收日：' + (payload.due_date || ''),
    '----------------'
  ];
  (payload.items || []).forEach(function (item) {
    const prefix = item.item_type === 'discount' ? '-' : '';
    lines.push(item.title + '：' + prefix + item.amount_yuan + ' 元');
  });
  lines.push('----------------');
  lines.push('合计：' + payload.total_yuan + ' 元');
  lines.push('已收：' + payload.paid_yuan + ' 元');
  lines.push('未收：' + payload.balance_yuan + ' 元');
  if (payload.footer) lines.push(payload.footer);
  return lines.join('\n');
}

module.exports = {
  sumItems,
  recalcBillTotals,
  billBalance,
  deriveReceivableStatus,
  derivePayableStatus,
  applyReceivablePayments,
  applyPayablePayments,
  cycleMonths,
  isOverdue,
  buildRemindText
};
