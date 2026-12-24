const { isInMonth, monthStart, monthEnd, daysBetween } = require('../utils/date');
const { billBalance } = require('./bill');

function active(rows) {
  return (rows || []).filter(function (row) {
    return row && !row.is_deleted;
  });
}

// v0.7.0 房源杂费（misc_expenses），金额单位为分
function miscExpenseForProperty(snapshot, propertyId, monthStr) {
  return active(snapshot.misc_expenses)
    .filter(function (e) {
      return e.property_id === propertyId && isInMonth(e.expense_date, monthStr);
    })
    .reduce(function (sum, e) {
      return sum + (Number(e.amount_cents) || 0);
    }, 0);
}

function cashFlowForProperty(snapshot, propertyId, monthStr) {
  const payments = active(snapshot.payment_records).filter(function (p) {
    return p.property_id === propertyId && isInMonth(p.paid_at, monthStr);
  });
  const payablePays = active(snapshot.payable_payment_records).filter(function (p) {
    return p.property_id === propertyId && isInMonth(p.paid_at, monthStr);
  });
  const billsById = {};
  active(snapshot.receivable_bills).forEach(function (b) {
    billsById[b.id] = b;
  });
  const payableById = {};
  active(snapshot.payable_bills).forEach(function (b) {
    payableById[b.id] = b;
  });

  let cashIn = 0;
  let depositIn = 0;
  payments.forEach(function (p) {
    const bill = billsById[p.receivable_bill_id];
    if (p.purpose === 'tenant_deposit' || (bill && bill.bill_type === 'deposit')) {
      depositIn += Number(p.amount_fen) || 0;
    } else if (p.purpose === 'bill' || p.purpose === 'move_out_topup' || !p.purpose) {
      if (!bill || bill.bill_type !== 'deposit') cashIn += Number(p.amount_fen) || 0;
    }
  });

  let cashOut = 0;
  let depositOut = 0;
  payablePays.forEach(function (p) {
    const bill = payableById[p.payable_bill_id];
    if (p.purpose === 'landlord_deposit' || (bill && bill.bill_type === 'deposit')) {
      depositOut += Number(p.amount_fen) || 0;
    } else if (p.purpose === 'bill' || !p.purpose) {
      cashOut += Number(p.amount_fen) || 0;
    }
  });

  active(snapshot.move_out_settlements).forEach(function (s) {
    if (s.property_id !== propertyId || s.status !== 'settled' || !isInMonth(s.settled_at, monthStr)) return;
    if ((Number(s.net_amount_fen) || 0) > 0) depositOut += Number(s.net_amount_fen) || 0;
  });

  const miscOut = miscExpenseForProperty(snapshot, propertyId, monthStr);

  return {
    misc_cash_out_fen: miscOut,
    cash_net_after_misc_fen: cashIn - cashOut - miscOut,
    cash_in_operating_fen: cashIn,
    cash_out_operating_fen: cashOut,
    operating_cash_net_fen: cashIn - cashOut,
    deposit_in_fen: depositIn,
    deposit_out_fen: depositOut
  };
}

function coversMonth(contract, monthStr) {
  if (!contract || contract.status === 'draft') return false;
  const start = String(contract.start_date || '').slice(0, 7);
  const end = String(contract.terminated_at || contract.end_date || '').slice(0, 7);
  return start <= monthStr && monthStr <= end;
}

function amortizedProfitForProperty(snapshot, propertyId, monthStr) {
  const income = active(snapshot.receivable_bills)
    .filter(function (b) {
      return (
        b.property_id === propertyId &&
        b.bill_month === monthStr &&
        b.status !== 'cancelled' &&
        b.bill_type !== 'deposit'
      );
    })
    .reduce(function (sum, b) {
      return sum + (Number(b.total_amount_fen) || 0);
    }, 0);

  const mStart = monthStart(monthStr);
  const mEnd = monthEnd(monthStr);
  const totalMonthDays = Math.max(1, daysBetween(mStart, mEnd) + 1);
  const landlordRent = active(snapshot.payable_contracts)
    .filter(function (c) {
      return c.property_id === propertyId && (c.status === 'active' || c.status === 'expired' || c.status === 'terminated') && coversMonth(c, monthStr);
    })
    .reduce(function (sum, c) {
      const cStart = String(c.start_date || mStart);
      const cEnd = String(c.terminated_at || c.end_date || mEnd);
      const effStart = cStart > mStart ? cStart : mStart;
      const effEnd = cEnd < mEnd ? cEnd : mEnd;
      if (effEnd < effStart) return sum;
      const coveredDays = daysBetween(effStart, effEnd) + 1;
      const monthly = Number(c.monthly_rent_fen) || 0;
      if (coveredDays >= totalMonthDays) return sum + monthly;
      return sum + Math.round((monthly * coveredDays) / totalMonthDays);
    }, 0);

  const utilityCost = active(snapshot.meter_readings)
    .filter(function (r) {
      return r.property_id === propertyId && String(r.reading_at || '').slice(0, 7) === monthStr;
    })
    .reduce(function (sum, r) {
      return sum + (Number(r.amount_fen) || 0);
    }, 0);

  const utilityIncome = active(snapshot.receivable_bills)
    .filter(function (b) {
      return b.property_id === propertyId && b.bill_month === monthStr && b.status !== 'cancelled' && b.bill_type !== 'deposit';
    })
    .reduce(function (sum, b) {
      return sum + (Number(b.utility_amount_fen) || 0);
    }, 0);

  const unrecovered = Math.max(0, utilityCost - utilityIncome);

  const otherPayable = active(snapshot.payable_bills)
    .filter(function (b) {
      return (
        b.property_id === propertyId &&
        b.bill_type === 'other' &&
        b.status !== 'cancelled' &&
        String(b.period_start || '').slice(0, 7) === monthStr
      );
    })
    .reduce(function (sum, b) {
      return sum + (Number(b.amount_fen) || 0);
    }, 0);

  const amortizedProfit = income - landlordRent - unrecovered - otherPayable;
  const misc = miscExpenseForProperty(snapshot, propertyId, monthStr);
  const totalCost = landlordRent + unrecovered + otherPayable + misc;
  const trueNet = amortizedProfit - misc;

  return {
    misc_expense_fen: misc,
    total_cost_fen: totalCost,
    true_net_profit_fen: trueNet,
    // ROI = 真实净利 ÷ 当月总投入；没有投入时不计算
    roi_pct: totalCost > 0 ? Math.round((trueNet / totalCost) * 1000) / 10 : null,
    accrual_income_fen: income,
    landlord_rent_amortized_fen: landlordRent,
    unrecovered_utility_cost_fen: unrecovered,
    other_payable_cost_fen: otherPayable,
    amortized_profit_fen: amortizedProfit
  };
}

function unpaidBalanceSum(bills) {
  return active(bills).reduce(function (sum, bill) {
    if (bill.status === 'cancelled' || bill.status === 'paid') return sum;
    return sum + Math.max(0, billBalance(bill));
  }, 0);
}

module.exports = {
  miscExpenseForProperty,
  cashFlowForProperty,
  amortizedProfitForProperty,
  unpaidBalanceSum,
  coversMonth
};
