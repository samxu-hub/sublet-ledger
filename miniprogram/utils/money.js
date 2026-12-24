function yuanToFen(value) {
  if (value === '' || value === null || value === undefined) return 0;
  const n = Number(String(value).replace(/,/g, '').trim());
  if (!isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fenToYuan(fen) {
  const n = Number(fen) || 0;
  return (n / 100).toFixed(2);
}

function fenToYuanNumber(fen) {
  return (Number(fen) || 0) / 100;
}

function formatYuan(fen) {
  const n = Number(fen) || 0;
  const sign = n < 0 ? '-' : '';
  return sign + '¥' + fenToYuan(Math.abs(n));
}

function roundFenFromUsage(usage, unitPriceYuan) {
  return Math.round((Number(usage) || 0) * (Number(unitPriceYuan) || 0) * 100);
}

function assertFen(value, name) {
  if (!Number.isInteger(value)) {
    throw new Error((name || '金额') + '必须是整数分');
  }
}

module.exports = {
  yuanToFen,
  fenToYuan,
  fenToYuanNumber,
  formatYuan,
  roundFenFromUsage,
  assertFen
};
