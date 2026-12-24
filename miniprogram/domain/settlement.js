function calcNetAmount(input) {
  const deposit = Number(input.deposit_fen) || 0;
  const otherRefund = Number(input.other_refund_fen) || 0;
  const unpaidRent = Number(input.unpaid_rent_fen) || 0;
  const unpaidBill = Number(input.unpaid_bill_fen) || 0;
  const finalUtility = Number(input.final_utility_fen) || 0;
  const cleaning = Number(input.cleaning_deduction_fen) || 0;
  const damage = Number(input.damage_deduction_fen) || 0;
  const penalty = Number(input.penalty_fen) || 0;
  const otherDeduction = Number(input.other_deduction_fen) || 0;
  return (
    deposit +
    otherRefund -
    unpaidRent -
    unpaidBill -
    finalUtility -
    cleaning -
    damage -
    penalty -
    otherDeduction
  );
}

function describeNet(netFen) {
  if (netFen > 0) return { type: 'refund', label: '应退租客', amount_fen: netFen };
  if (netFen < 0) return { type: 'topup', label: '租客需补缴', amount_fen: Math.abs(netFen) };
  return { type: 'even', label: '两清', amount_fen: 0 };
}

function buildSettlementItems(settlement) {
  const items = [
    { item_type: 'deposit', title: '原押金', amount_fen: settlement.deposit_fen, direction: 'refund_to_tenant' },
    { item_type: 'unpaid_rent', title: '未结租金', amount_fen: settlement.unpaid_rent_fen, direction: 'charge_tenant' },
    { item_type: 'unpaid_bill', title: '未结账单', amount_fen: settlement.unpaid_bill_fen, direction: 'charge_tenant' },
    { item_type: 'final_utility', title: '退租水电', amount_fen: settlement.final_utility_fen, direction: 'charge_tenant' },
    { item_type: 'cleaning', title: '卫生扣款', amount_fen: settlement.cleaning_deduction_fen, direction: 'charge_tenant' },
    { item_type: 'damage', title: '损坏扣款', amount_fen: settlement.damage_deduction_fen, direction: 'charge_tenant' },
    { item_type: 'penalty', title: '违约金', amount_fen: settlement.penalty_fen, direction: 'charge_tenant' },
    { item_type: 'other_deduction', title: '其他扣款', amount_fen: settlement.other_deduction_fen, direction: 'charge_tenant' },
    { item_type: 'other_refund', title: '其他应退', amount_fen: settlement.other_refund_fen, direction: 'refund_to_tenant' }
  ];
  return items.filter(function (item) {
    return (Number(item.amount_fen) || 0) !== 0 || item.item_type === 'deposit';
  });
}

function buildConfirmText(payload) {
  const net = describeNet(payload.net_amount_fen);
  const lines = [
    '【退租结算确认】',
    '房屋：' + (payload.property_name || '') + ' ' + (payload.room_name || ''),
    '租客：' + (payload.tenant_name || ''),
    '退租日：' + (payload.move_out_date || ''),
    '----------------'
  ];
  (payload.items || []).forEach(function (item) {
    const sign = item.direction === 'refund_to_tenant' ? '+' : '-';
    lines.push(item.title + '：' + sign + item.amount_yuan + ' 元');
  });
  lines.push('----------------');
  lines.push(net.label + '：' + (Math.abs(payload.net_amount_fen) / 100).toFixed(2) + ' 元');
  return lines.join('\n');
}

module.exports = {
  calcNetAmount,
  describeNet,
  buildSettlementItems,
  buildConfirmText
};
