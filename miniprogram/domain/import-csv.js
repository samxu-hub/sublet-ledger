const { parseCsv, rowsToObjects } = require('../utils/csv');
const { yuanToFen } = require('../utils/money');

function parseCsvMoneyFen(raw, label, line, errors, required) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!text) {
    if (required) errors.push('第' + line + '行：' + label + '不能为空');
    return 0;
  }
  if (!/^-?\d+(?:,\d{3})*(?:\.\d{1,2})?$/.test(text)) {
    errors.push('第' + line + '行：' + label + '格式不正确（请只填纯数字，不要带¥或元）');
    return 0;
  }
  const fen = yuanToFen(text);
  if (fen < 0) {
    errors.push('第' + line + '行：' + label + '不能为负数');
  }
  return fen;
}

const REQUIRED_HEADERS = [
  '房源名称',
  '出租方式',
  '房间编号',
  '房间名称',
  '原房东姓名',
  '收房月租',
  '付款周期',
  '收房开始日期',
  '收房结束日期'
];

const CYCLE_MAP = {
  月付: 'monthly',
  季付: 'quarterly',
  半年付: 'semi_annual',
  年付: 'annual',
  monthly: 'monthly',
  quarterly: 'quarterly',
  semi_annual: 'semi_annual',
  annual: 'annual'
};

const MODE_MAP = {
  整租: 'whole',
  合租: 'shared',
  whole: 'whole',
  shared: 'shared'
};

function parseCycle(value) {
  return CYCLE_MAP[String(value || '').trim()] || '';
}

function parseMode(value) {
  return MODE_MAP[String(value || '').trim()] || '';
}

function isDate(value) {
  const s = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parts = s.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function parseImportText(text) {
  const rows = parseCsv(text);
  if (!rows.length) {
    return { ok: false, errors: ['文件是空的'], records: [], preview: null };
  }
  const objects = rowsToObjects(rows);
  const headers = rows[0].map(function (h) {
    return String(h).trim();
  });
  const missing = REQUIRED_HEADERS.filter(function (h) {
    return headers.indexOf(h) < 0;
  });
  if (missing.length) {
    return { ok: false, errors: ['缺少表头：' + missing.join('、')], records: [], preview: null };
  }

  const errors = [];
  const records = [];
  const seenRoomKey = {};
  objects.forEach(function (row, index) {
    const line = index + 2;
    const propertyName = row['房源名称'];
    const mode = parseMode(row['出租方式']);
    const roomCode = row['房间编号'] || (mode === 'whole' ? 'WHOLE' : '');
    const landlordName = row['原房东姓名'];
    const cycle = parseCycle(row['付款周期'] || '月付');
    const payableRentFen = parseCsvMoneyFen(row['收房月租'], '收房月租', line, errors, true);
    const payableDepositFen = parseCsvMoneyFen(row['收房押金'], '收房押金', line, errors, false);
    const monthlyRentFen = parseCsvMoneyFen(row['月租'], '月租', line, errors, false);
    const depositFen = parseCsvMoneyFen(row['押金'], '押金', line, errors, false);
    const rawPayDay = row['收租日'] === '' || row['收租日'] === undefined ? 1 : Number(row['收租日']);

    if (!propertyName) errors.push('第' + line + '行：房源名称不能为空');
    if (!mode) errors.push('第' + line + '行：出租方式须为整租或合租');
    if (!roomCode) errors.push('第' + line + '行：房间编号不能为空');
    if (!landlordName) errors.push('第' + line + '行：原房东姓名不能为空');
    if (!cycle) errors.push('第' + line + '行：付款周期须为月付/季付/半年付/年付');
    if (payableRentFen < 0 || payableDepositFen < 0 || monthlyRentFen < 0 || depositFen < 0) {
      errors.push('第' + line + '行：租金或押金不能为负数');
    }
    if (!Number.isInteger(rawPayDay) || rawPayDay < 1 || rawPayDay > 31) {
      errors.push('第' + line + '行：收租日须为 1~31 的整数');
    }

    const payableStartValid = isDate(row['收房开始日期']);
    const payableEndValid = isDate(row['收房结束日期']);
    if (!payableStartValid || !payableEndValid) {
      errors.push('第' + line + '行：收房起止日期须为有效 YYYY-MM-DD');
    } else if (row['收房结束日期'] < row['收房开始日期']) {
      errors.push('第' + line + '行：收房结束日期不能早于开始日期');
    }

    if (row['租客姓名']) {
      const leaseStartValid = isDate(row['出租开始日期']);
      const leaseEndValid = isDate(row['出租结束日期']);
      if (!leaseStartValid || !leaseEndValid) {
        errors.push('第' + line + '行：有租客时出租起止日期须为有效 YYYY-MM-DD');
      } else if (row['出租结束日期'] < row['出租开始日期']) {
        errors.push('第' + line + '行：出租结束日期不能早于开始日期');
      }
    }

    if (propertyName && roomCode) {
      const rk = propertyName + '::' + roomCode;
      if (seenRoomKey[rk]) {
        errors.push('第' + line + '行：同房源下房间编号「' + roomCode + '」重复（与第' + seenRoomKey[rk] + '行冲突）');
      } else {
        seenRoomKey[rk] = line;
      }
    }

    records.push({
      line: line,
      property_name: propertyName,
      address: row['地址'] || '',
      rent_mode: mode,
      room_code: roomCode,
      room_name: row['房间名称'] || (mode === 'whole' ? '整套' : roomCode + '间'),
      landlord_name: landlordName,
      landlord_phone: row['原房东电话'] || '',
      payable_monthly_rent_fen: payableRentFen,
      payable_deposit_fen: payableDepositFen,
      payment_cycle: cycle,
      payable_start: row['收房开始日期'],
      payable_end: row['收房结束日期'],
      tenant_name: row['租客姓名'] || '',
      tenant_phone: row['租客电话'] || '',
      monthly_rent_fen: monthlyRentFen,
      deposit_fen: depositFen,
      lease_start: row['出租开始日期'] || '',
      lease_end: row['出租结束日期'] || '',
      payment_day: Number.isInteger(rawPayDay) && rawPayDay >= 1 && rawPayDay <= 31 ? rawPayDay : 1
    });
  });

  const propertyNames = {};
  records.forEach(function (r) {
    if (r.property_name) propertyNames[r.property_name] = true;
  });

  return {
    ok: errors.length === 0,
    errors: errors,
    records: records,
    preview: {
      row_count: records.length,
      property_count: Object.keys(propertyNames).length,
      tenant_count: records.filter(function (r) {
        return !!r.tenant_name;
      }).length
    }
  };
}

module.exports = {
  REQUIRED_HEADERS,
  parseImportText,
  parseCycle,
  parseMode,
  isDate
};
