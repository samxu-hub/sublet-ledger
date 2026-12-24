const db = require('../storage/db');
const { today, nowIso, formatMonth } = require('../utils/date');
const { fenToYuan } = require('../utils/money');
const { billBalance } = require('../domain/bill');
const { calcNetAmount, describeNet, buildSettlementItems, buildConfirmText } = require('../domain/settlement');
const { loadSnapshot, alive } = require('./snapshot');

function matchesMoveOutReading(reading, contractOrSettlement) {
  if (reading.billing_status !== 'unbilled') return false;
  if (reading.room_id === contractOrSettlement.room_id) return true;
  if (!reading.room_id && reading.property_id === contractOrSettlement.property_id) {
    const meter = db.get('meters', reading.meter_id);
    if (meter && meter.scope === 'whole_unit') return true;
  }
  return false;
}

function previewSettlement(contractId) {
  const contract = db.get('receivable_contracts', contractId);
  if (!contract) throw new Error('找不到出租合同');
  const snapshot = loadSnapshot();
  const unpaidBills = alive(snapshot.receivable_bills).filter(function (b) {
    return b.receivable_contract_id === contractId && b.bill_type !== 'deposit' && b.status !== 'paid' && b.status !== 'cancelled';
  });
  const unpaidRent = unpaidBills
    .filter(function (b) {
      return b.bill_type === 'monthly';
    })
    .reduce(function (sum, b) {
      return sum + Math.max(0, billBalance(b));
    }, 0);
  const unpaidOther = unpaidBills
    .filter(function (b) {
      return b.bill_type !== 'monthly';
    })
    .reduce(function (sum, b) {
      return sum + Math.max(0, billBalance(b));
    }, 0);
  const meterUtility = alive(snapshot.meter_readings)
    .filter(function (r) {
      return matchesMoveOutReading(r, contract);
    })
    .reduce(function (sum, r) {
      return sum + (Number(r.amount_fen) || 0);
    }, 0);
  const shareUtility = alive(snapshot.utility_allocation_items)
    .filter(function (item) {
      return item.room_id === contract.room_id && !item.receivable_bill_id && !item.settled_in_move_out;
    })
    .reduce(function (sum, item) {
      return sum + (Number(item.amount_fen) || 0);
    }, 0);
  const finalUtility = meterUtility + shareUtility;
  const draft = {
    receivable_contract_id: contract.id,
    property_id: contract.property_id,
    room_id: contract.room_id,
    tenant_id: contract.tenant_id,
    move_out_date: today(),
    deposit_fen: (function () {
      const depBills = alive(snapshot.receivable_bills).filter(function (b) {
        return b.receivable_contract_id === contractId && b.bill_type === 'deposit' && b.status !== 'cancelled';
      });
      if (!depBills.length) return contract.deposit_fen || 0;
      return depBills.reduce(function (sum, b) { return sum + (Number(b.paid_amount_fen) || 0); }, 0);
    })(),
    unpaid_rent_fen: unpaidRent,
    unpaid_bill_fen: unpaidOther,
    final_utility_fen: finalUtility,
    cleaning_deduction_fen: 0,
    damage_deduction_fen: 0,
    penalty_fen: 0,
    other_deduction_fen: 0,
    other_refund_fen: 0
  };
  draft.net_amount_fen = calcNetAmount(draft);
  return {
    contract: contract,
    property: db.get('properties', contract.property_id),
    room: db.get('rooms', contract.room_id),
    tenant: db.get('tenants', contract.tenant_id),
    unpaid_bills: unpaidBills,
    draft: draft,
    net: describeNet(draft.net_amount_fen)
  };
}

function saveSettlement(input) {
  const nonNegFields = ['cleaning_deduction_fen', 'damage_deduction_fen', 'penalty_fen', 'other_deduction_fen', 'other_refund_fen'];
  for (let i = 0; i < nonNegFields.length; i++) {
    if ((Number(input[nonNegFields[i]]) || 0) < 0) {
      throw new Error('退租扣款与应退金额不能为负数');
    }
  }
  const payload = Object.assign({}, input);
  payload.net_amount_fen = calcNetAmount(payload);
  payload.status = payload.status || 'draft';
  const settlement = db.upsert('move_out_settlements', payload);
  const items = buildSettlementItems(settlement);
  db.list('move_out_settlement_items')
    .filter(function (item) {
      return item.settlement_id === settlement.id;
    })
    .forEach(function (item) {
      db.softDelete('move_out_settlement_items', item.id);
    });
  items.forEach(function (item, index) {
    db.upsert('move_out_settlement_items', {
      settlement_id: settlement.id,
      item_type: item.item_type,
      title: item.title,
      amount_fen: item.amount_fen || 0,
      direction: item.direction,
      meter_reading_id: '',
      receivable_bill_id: '',
      sort_order: index + 1
    });
  });
  return getSettlementDetail(settlement.id);
}

function getSettlementDetail(id) {
  const settlement = db.get('move_out_settlements', id);
  if (!settlement) return null;
  const items = db.list('move_out_settlement_items').filter(function (i) {
    return i.settlement_id === id;
  });
  const property = db.get('properties', settlement.property_id);
  const room = db.get('rooms', settlement.room_id);
  const tenant = db.get('tenants', settlement.tenant_id);
  const text = buildConfirmText({
    property_name: property ? property.name : '',
    room_name: room ? room.name : '',
    tenant_name: tenant ? tenant.name : '',
    move_out_date: settlement.move_out_date,
    net_amount_fen: settlement.net_amount_fen,
    items: items.map(function (item) {
      return {
        title: item.title,
        direction: item.direction,
        amount_yuan: fenToYuan(item.amount_fen)
      };
    })
  });
  return {
    settlement: settlement,
    items: items,
    property: property,
    room: room,
    tenant: tenant,
    net: describeNet(settlement.net_amount_fen),
    confirm_text: text
  };
}

function settleAndRelease(id) {
  const detail = getSettlementDetail(id);
  if (!detail || !detail.settlement) throw new Error('找不到退租结算单');
  const settlement = detail.settlement;
  if (settlement.status === 'settled') {
    throw new Error('该退租结算单已结清，请勿重复操作');
  }
  const snapshot = loadSnapshot();
  alive(snapshot.receivable_bills)
    .filter(function (b) {
      return b.receivable_contract_id === settlement.receivable_contract_id && b.bill_type !== 'deposit' && b.status !== 'paid' && b.status !== 'cancelled';
    })
    .forEach(function (bill) {
      const balance = Math.max(0, billBalance(bill));
      db.upsert(
        'receivable_bills',
        Object.assign({}, bill, {
          offset_amount_fen: (Number(bill.offset_amount_fen) || 0) + balance,
          status: 'paid',
          notes: (bill.notes ? bill.notes + '；' : '') + '退租结算抵扣'
        })
      );
    });

  const finalUtilFen = Number(settlement.final_utility_fen) || 0;
  const otherDeductFen =
    (Number(settlement.cleaning_deduction_fen) || 0) +
    (Number(settlement.damage_deduction_fen) || 0) +
    (Number(settlement.penalty_fen) || 0) +
    (Number(settlement.other_deduction_fen) || 0);
  const extraCharge = finalUtilFen + otherDeductFen;
  if (extraCharge > 0) {
    const bill = db.upsert('receivable_bills', {
      receivable_contract_id: settlement.receivable_contract_id,
      property_id: settlement.property_id,
      room_id: settlement.room_id,
      tenant_id: settlement.tenant_id,
      bill_type: 'other',
      bill_month: formatMonth(settlement.move_out_date),
      period_start: settlement.move_out_date,
      period_end: settlement.move_out_date,
      due_date: settlement.move_out_date,
      rent_amount_fen: 0,
      utility_amount_fen: finalUtilFen,
      fixed_fee_amount_fen: 0,
      other_amount_fen: otherDeductFen,
      discount_amount_fen: 0,
      total_amount_fen: extraCharge,
      paid_amount_fen: 0,
      offset_amount_fen: extraCharge,
      status: 'paid',
      notes: '退租扣款与最后水电，结算抵扣',
      last_reminded_at: ''
    });
    if (finalUtilFen > 0) {
      db.upsert('receivable_bill_items', {
        receivable_bill_id: bill.id,
        item_type: 'public_utility',
        title: '退租最后水电',
        amount_fen: finalUtilFen,
        sort_order: 1
      });
    }
    if (otherDeductFen > 0) {
      db.upsert('receivable_bill_items', {
        receivable_bill_id: bill.id,
        item_type: 'other',
        title: '退租扣款',
        amount_fen: otherDeductFen,
        sort_order: 2
      });
    }
  }

  if (settlement.net_amount_fen < 0) {
    db.upsert('payment_records', {
      receivable_bill_id: '',
      property_id: settlement.property_id,
      room_id: settlement.room_id,
      tenant_id: settlement.tenant_id,
      amount_fen: Math.abs(settlement.net_amount_fen),
      waive_amount_fen: 0,
      paid_at: nowIso(),
      method: 'wechat_transfer',
      purpose: 'move_out_topup',
      notes: '退租补缴'
    });
  }

  alive(snapshot.meter_readings)
    .filter(function (r) {
      return matchesMoveOutReading(r, settlement);
    })
    .forEach(function (r) {
      db.upsert('meter_readings', Object.assign({}, r, { billing_status: 'settled_in_move_out' }));
    });

  alive(snapshot.utility_allocation_items)
    .filter(function (item) {
      return item.room_id === settlement.room_id && !item.receivable_bill_id && !item.settled_in_move_out;
    })
    .forEach(function (item) {
      db.upsert('utility_allocation_items', Object.assign({}, item, { settled_in_move_out: true }));
    });

  alive(snapshot.receivable_bills)
    .filter(function (b) {
      return b.receivable_contract_id === settlement.receivable_contract_id && b.bill_type === 'deposit' && b.status !== 'paid' && b.status !== 'cancelled';
    })
    .forEach(function (depBill) {
      db.upsert('receivable_bills', Object.assign({}, depBill, {
        status: 'cancelled',
        notes: (depBill.notes ? depBill.notes + '；' : '') + '退租结清自动作废未收押金单'
      }));
    });
  const contractRow = db.get('receivable_contracts', settlement.receivable_contract_id);
  if (contractRow) {
    db.upsert('receivable_contracts', Object.assign({}, contractRow, {
      status: 'ended',
      move_out_date: settlement.move_out_date
    }));
  }
  const roomRow = db.get('rooms', settlement.room_id);
  if (roomRow) {
    db.upsert('rooms', Object.assign({}, roomRow, { status: 'vacant' }));
  }
  db.upsert(
    'move_out_settlements',
    Object.assign({}, settlement, {
      status: 'settled',
      settled_at: nowIso(),
      confirmation_text: detail.confirm_text
    })
  );
  return getSettlementDetail(id);
}

module.exports = {
  previewSettlement,
  saveSettlement,
  getSettlementDetail,
  settleAndRelease
};
