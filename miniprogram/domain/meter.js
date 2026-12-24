const { roundFenFromUsage } = require('../utils/money');

function calcUsage(previousValue, currentValue, isMeterReset, manualUsage) {
  const prev = Number(previousValue) || 0;
  const curr = Number(currentValue) || 0;
  if (isMeterReset) {
    const usage = Number(manualUsage);
    if (!isFinite(usage) || usage < 0) {
      throw new Error('换表或归零时请填写本次用量');
    }
    return usage;
  }
  if (curr < prev) {
    throw new Error('本次读数小于上次读数，如已换表请勾选归零');
  }
  return Math.round((curr - prev) * 1000) / 1000;
}

function calcReadingAmount(usage, unitPriceYuan) {
  return roundFenFromUsage(usage, unitPriceYuan);
}

function allocateEqual(totalFen, roomIds) {
  const ids = (roomIds || []).slice();
  const n = ids.length;
  if (n <= 0) throw new Error('没有可分摊的在租房间');
  const total = Number(totalFen) || 0;
  const base = Math.floor(total / n);
  let remainder = total - base * n;
  return ids.map(function (roomId) {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    return {
      room_id: roomId,
      amount_fen: base + extra,
      share_ratio: 1 / n
    };
  });
}

function validateManualAllocation(totalFen, items) {
  const sum = (items || []).reduce(function (acc, item) {
    return acc + (Number(item.amount_fen) || 0);
  }, 0);
  if (sum !== Number(totalFen)) {
    throw new Error('手工分摊合计必须等于公区费用');
  }
  return true;
}

module.exports = {
  calcUsage,
  calcReadingAmount,
  allocateEqual,
  validateManualAllocation
};
