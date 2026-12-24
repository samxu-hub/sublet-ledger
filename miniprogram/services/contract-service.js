const db = require('../storage/db');
const { today, monthEnd, formatMonth, dateInMonth, addMonths, addDays } = require('../utils/date');
const { cycleMonths } = require('../domain/bill');
const { loadSnapshot, alive } = require('./snapshot');

function calcPeriodAmountFen(periodStart, periodEnd, fullPeriodEnd, fullMonths, monthlyRentFen) {
  if (periodEnd >= fullPeriodEnd) return monthlyRentFen * fullMonths;
  // Count exact full months covered from periodStart
  let wholeMonths = 0;
  let cursor = periodStart;
  while (wholeMonths < fullMonths) {
    const nextEnd = addDays(addMonths(cursor, 1), -1);
    if (nextEnd <= periodEnd) {
      wholeMonths += 1;
      cursor = addDays(nextEnd, 1);
    } else {
      break;
    }
  }
  let amount = monthlyRentFen * wholeMonths;
  if (cursor <= periodEnd) {
    const segFullEnd = addDays(addMonths(cursor, 1), -1);
    const totalDays = Math.max(1, Math.round((new Date(segFullEnd) - new Date(cursor)) / 86400000) + 1);
    const coveredDays = Math.max(1, Math.round((new Date(periodEnd) - new Date(cursor)) / 86400000) + 1);
    amount += Math.round((monthlyRentFen * coveredDays) / totalDays);
  }
  return amount;
}

function generatePayableBills(contract) {
  const months = cycleMonths(contract.payment_cycle);
  let cursor = contract.start_date;
  const created = [];
  while (cursor <= contract.end_date) {
    const periodStart = cursor;
    const fullPeriodEnd = addDays(addMonths(periodStart, months), -1);
    const periodEnd = fullPeriodEnd > contract.end_date ? contract.end_date : fullPeriodEnd;
    const amountFen = calcPeriodAmountFen(periodStart, periodEnd, fullPeriodEnd, months, contract.monthly_rent_fen);
    const due = dateInMonth(formatMonth(periodStart), contract.payment_day || 1);
    const bill = db.upsert('payable_bills', {
      payable_contract_id: contract.id,
      property_id: contract.property_id,
      landlord_id: contract.landlord_id,
      bill_type: 'rent',
      period_start: periodStart,
      period_end: periodEnd,
      due_date: due < periodStart ? periodStart : due,
      amount_fen: amountFen,
      paid_amount_fen: 0,
      status: 'unpaid',
      notes: ''
    });
    created.push(bill);
    const nextCursor = addDays(periodEnd, 1);
    if (nextCursor <= periodStart) break;
    cursor = nextCursor;
    if (created.length >= 120) break;
  }
  if (contract.deposit_fen > 0) {
    db.upsert('payable_bills', {
      payable_contract_id: contract.id,
      property_id: contract.property_id,
      landlord_id: contract.landlord_id,
      bill_type: 'deposit',
      period_start: contract.start_date,
      period_end: contract.start_date,
      due_date: contract.start_date,
      amount_fen: contract.deposit_fen,
      paid_amount_fen: 0,
      status: 'unpaid',
      notes: '付给原房东的押金'
    });
  }
  return created;
}

function savePayableContract(input) {
  if (!input.property_id) throw new Error('请选择房源');
  if (!input.landlord_id) throw new Error('请选择原房东');
  if (!input.start_date || !input.end_date || input.end_date < input.start_date) {
    throw new Error('收房结束日期不能早于开始日期');
  }
  if ((Number(input.monthly_rent_fen) || 0) < 0 || (Number(input.deposit_fen) || 0) < 0) {
    throw new Error('租金和押金不能为负数');
  }
  const nextPayableStatus = input.status || 'active';
  if (nextPayableStatus === 'active') {
    const conflict = db.list('payable_contracts').find(function (c) {
      return c.property_id === input.property_id && c.status === 'active' && c.id !== input.id;
    });
    if (conflict) {
      throw new Error('该房源已存在生效中的收房合同，请先结束旧合同');
    }
  }
  const contract = db.upsert('payable_contracts', {
    id: input.id,
    property_id: input.property_id,
    landlord_id: input.landlord_id,
    contract_no: input.contract_no || '',
    start_date: input.start_date,
    end_date: input.end_date,
    monthly_rent_fen: Number(input.monthly_rent_fen) || 0,
    deposit_fen: Number(input.deposit_fen) || 0,
    payment_cycle: input.payment_cycle || 'monthly',
    payment_day: input.payment_day || 1,
    status: input.status || 'active',
    terminated_at: input.terminated_at || '',
    notes: input.notes || ''
  });
  if (!input.id) generatePayableBills(contract);
  return contract;
}

function saveReceivableContract(input) {
  if (!input.property_id || !input.room_id) throw new Error('请选择房源和房间');
  if (!input.tenant_id) throw new Error('请选择租客');
  if (!input.start_date || !input.end_date || input.end_date < input.start_date) {
    throw new Error('出租结束日期不能早于开始日期');
  }
  if ((Number(input.monthly_rent_fen) || 0) < 0 || (Number(input.deposit_fen) || 0) < 0) {
    throw new Error('租金和押金不能为负数');
  }
  const nextStatus = input.status || 'active';
  if (nextStatus === 'active') {
    const conflict = db.list('receivable_contracts').find(function (c) {
      return c.room_id === input.room_id && c.status === 'active' && c.id !== input.id;
    });
    if (conflict) {
      throw new Error('该房间已存在生效中的出租合同，请先办理退租');
    }
  }
  const contract = db.upsert('receivable_contracts', {
    id: input.id,
    property_id: input.property_id,
    room_id: input.room_id,
    tenant_id: input.tenant_id,
    contract_no: input.contract_no || '',
    start_date: input.start_date,
    end_date: input.end_date,
    monthly_rent_fen: Number(input.monthly_rent_fen) || 0,
    deposit_fen: Number(input.deposit_fen) || 0,
    payment_cycle: 'monthly',
    payment_day: input.payment_day || 1,
    utility_settle_mode: input.utility_settle_mode || 'meter_plus_share',
    join_public_share: input.join_public_share !== false,
    status: nextStatus,
    move_out_date: input.move_out_date || '',
    notes: input.notes || ''
  });
  if (contract.status === 'active') {
    const room = db.get('rooms', contract.room_id);
    if (room) {
      db.upsert('rooms', Object.assign({}, room, { status: 'occupied' }));
    }
  }
  (input.fixed_fees || []).forEach(function (fee) {
    if (!fee.name) return;
    db.upsert('contract_fixed_fees', {
      id: fee.id,
      receivable_contract_id: contract.id,
      name: fee.name,
      amount_fen: fee.amount_fen || 0,
      cycle: 'monthly',
      notes: ''
    });
  });
  if (!input.id && contract.deposit_fen > 0) {
    const bill = db.upsert('receivable_bills', {
      receivable_contract_id: contract.id,
      property_id: contract.property_id,
      room_id: contract.room_id,
      tenant_id: contract.tenant_id,
      bill_type: 'deposit',
      bill_month: formatMonth(contract.start_date),
      period_start: contract.start_date,
      period_end: contract.start_date,
      due_date: contract.start_date,
      rent_amount_fen: 0,
      utility_amount_fen: 0,
      fixed_fee_amount_fen: 0,
      other_amount_fen: contract.deposit_fen,
      discount_amount_fen: 0,
      total_amount_fen: contract.deposit_fen,
      paid_amount_fen: 0,
      offset_amount_fen: 0,
      status: 'unpaid',
      notes: '租客押金',
      last_reminded_at: ''
    });
    db.upsert('receivable_bill_items', {
      receivable_bill_id: bill.id,
      item_type: 'deposit',
      title: '押金',
      quantity: '',
      unit_price_yuan: '',
      amount_fen: contract.deposit_fen,
      meter_reading_id: '',
      utility_allocation_item_id: '',
      fixed_fee_id: '',
      sort_order: 1
    });
  }
  return contract;
}

function getPayableContractDetail(id) {
  const contract = db.get('payable_contracts', id);
  if (!contract) return null;
  const snapshot = loadSnapshot();
  return {
    contract: contract,
    landlord: db.get('landlords', contract.landlord_id),
    property: db.get('properties', contract.property_id),
    bills: alive(snapshot.payable_bills).filter(function (b) {
      return b.payable_contract_id === id;
    })
  };
}

function getReceivableContractDetail(id) {
  const contract = db.get('receivable_contracts', id);
  if (!contract) return null;
  const snapshot = loadSnapshot();
  return {
    contract: contract,
    tenant: db.get('tenants', contract.tenant_id),
    room: db.get('rooms', contract.room_id),
    property: db.get('properties', contract.property_id),
    fees: alive(snapshot.contract_fixed_fees).filter(function (f) {
      return f.receivable_contract_id === id;
    }),
    bills: alive(snapshot.receivable_bills).filter(function (b) {
      return b.receivable_contract_id === id;
    })
  };
}

function listActivePayableByProperty(propertyId) {
  return db.list('payable_contracts').filter(function (c) {
    return c.property_id === propertyId && c.status === 'active';
  })[0] || null;
}

module.exports = {
  savePayableContract,
  saveReceivableContract,
  generatePayableBills,
  getPayableContractDetail,
  getReceivableContractDetail,
  listActivePayableByProperty,
  today
};
