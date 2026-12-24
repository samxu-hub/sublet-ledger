const { addDays, addMonths, formatDate, today: realToday, pad } = require('../../utils/date');
const { yuanToFen } = require('../../utils/money');

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
const ENTRY_TYPES = ['payment', 'meter', 'expense', 'contract'];

const EXPENSE_CATEGORIES = ['cleaning', 'repair', 'hoa', 'internet', 'broker', 'other'];
const EXPENSE_CATEGORY_LABEL = {
  cleaning: '保洁',
  repair: '维修',
  hoa: '物业',
  internet: '宽带',
  broker: '中介',
  other: '其他'
};
const EXPENSE_RULES = [
  { category: 'cleaning', re: /保洁|打扫|清洁|除螨/ },
  { category: 'internet', re: /宽带|网费|光纤|路由器/ },
  { category: 'hoa', re: /物业|停车费|垃圾费/ },
  { category: 'broker', re: /中介|佣金/ },
  { category: 'repair', re: /维修|修理|修了|换锁|疏通|更换|师傅|漏水|灯泡|配件|水龙头|上门费/ }
];
const METER_TYPE_LABEL = { electricity: '电表', water: '水表', gas: '燃气表' };

function cnToNumber(input) {
  const s = String(input || '');
  if (!s) return NaN;
  if (!/[十百千万]/.test(s)) {
    const digits = s.split('').map(function (c) { return CN_DIGITS[c]; });
    return digits.some(function (d) { return d === undefined; }) ? NaN : Number(digits.join(''));
  }
  let total = 0;
  let section = 0;
  let num = 0;
  let lastUnit = 0;
  let zero = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (CN_DIGITS[ch] !== undefined) {
      num = CN_DIGITS[ch];
      if (num === 0) zero = true;
      continue;
    }
    const unit = CN_UNITS[ch];
    if (!unit) return NaN;
    if (unit === 10000) {
      total += (section + num) * unit;
      section = 0;
    } else {
      section += (num || (unit === 10 ? 1 : 0)) * unit;
    }
    num = 0;
    lastUnit = unit;
    zero = false;
  }
  // 口语省略：一千八 = 1800，一万二 = 12000；带「零」时按个位算
  if (num > 0 && lastUnit >= 100 && !zero) section += (num * lastUnit) / 10;
  else section += num;
  return total + section;
}

function normalizeText(text) {
  return String(text || '')
    .replace(/[！-～]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); })
    .replace(/　/g, ' ')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function convertNumbers(text) {
  return String(text || '')
    .replace(/[零〇一二两三四五六七八九十][零〇一二两三四五六七八九十百千万]+/g, function (m) {
      if (!/[十百千万]/.test(m) && m.length < 3) return m;
      const n = cnToNumber(m);
      return isFinite(n) ? String(n) : m;
    })
    .replace(/([一二两三四五六七八九十])(?=\s*(?:元|块|度|吨))/g, function (m) { return String(cnToNumber(m)); })
    .replace(/(\d+(?:\.\d+)?)\s*(万|千|百|w(?![a-z])|k(?![a-z]))(\d(?!\d))?/gi, function (m, n, unit, tail) {
      const base = /万|w/i.test(unit) ? 10000 : unit === '百' ? 100 : 1000;
      return String(Math.round((Number(n) * base + (tail ? (Number(tail) * base) / 10 : 0)) * 100) / 100);
    });
}

function validDate(y, m, d) {
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return '';
  return y + '-' + pad(m) + '-' + pad(d);
}

// 返回文本中的日期，并给出去掉日期、时间和长单号后的文本，避免误当金额
function extractDates(text, todayStr, options) {
  const dates = [];
  const year = Number(todayStr.slice(0, 4));
  let rest = String(text || '');
  rest = rest.replace(/(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/g, function (m, y, mo, d) {
    const v = validDate(Number(y), Number(mo), Number(d));
    if (!v) return m;
    dates.push(v);
    return ' ';
  });
  rest = rest.replace(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g, function (m, mo, d) {
    let v = validDate(year, Number(mo), Number(d));
    if (!v) return m;
    // 记账日期不会在未来：1 月初说「12月30日」指去年
    if (options && options.past && v > todayStr) v = validDate(year - 1, Number(mo), Number(d)) || v;
    dates.push(v);
    return ' ';
  });
  rest = rest.replace(/大前天|前天|昨天|昨晚|今天|今晚|刚刚|刚才/g, function (m) {
    const back = m === '大前天' ? 3 : m === '前天' ? 2 : m.indexOf('昨') === 0 ? 1 : 0;
    dates.push(addDays(todayStr, -back));
    return ' ';
  });
  rest = rest
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/(^|[^\d.])\d{9,}(?![\d.])/g, '$1 ');
  return { dates: dates, rest: rest };
}

function extractRoomHint(text) {
  if (/整套|整租/.test(text)) return { hint: '整套', matched: (text.match(/整套|整租/) || [''])[0] };
  if (/公区|公共/.test(text)) return { hint: '公区', matched: (text.match(/公区|公共/) || [''])[0] };
  let m = text.match(/(^|[^\dA-Za-z.])(\d{1,4})\s*(?:号房|号室|房间|[间室房])/);
  if (m) return { hint: m[2], matched: m[0].slice(m[1].length) };
  m = text.match(/(^|[^A-Za-z])([A-Za-z]\d{0,3})\s*(?:号房|号室|房间|[间室房])/);
  if (m) return { hint: m[2].toUpperCase(), matched: m[0].slice(m[1].length) };
  m = text.match(/^\s*([A-Za-z]?\d{3,4})(?=\s|[\u4e00-\u9fa5])(?!\s*(?:元|块|度|吨|年|月|日|号|千|万))/);
  if (m) return { hint: m[1].toUpperCase(), matched: m[0] };
  return { hint: '', matched: '' };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}

function roomCodes(room) {
  const codes = [];
  [room.room_code, room.name].forEach(function (v) {
    const code = String(v || '').replace(/\s|号|房间|房|室|间/g, '').toUpperCase();
    if (code && codes.indexOf(code) < 0) codes.push(code);
  });
  return codes;
}

function matchRoom(text, rooms, hint) {
  const src = String(text || '');
  const nick = src.match(/[老小]([\u4e00-\u9fa5])|([\u4e00-\u9fa5])(?:先生|女士|小姐|阿姨|师傅|姐|哥|总)/);
  const surname = nick ? nick[1] || nick[2] : '';
  const scored = (rooms || []).map(function (room) {
    let score = 0;
    const codes = roomCodes(room);
    const codeHit = !!hint && (codes.indexOf(hint) >= 0 || (hint === '整套' && !!room.is_whole_unit_default));
    if (codeHit) score += 5;
    else if (!hint && codes.some(function (c) {
      return /^[A-Z]?\d{3,4}$/.test(c) &&
        new RegExp('(^|[^\\dA-Za-z.¥])' + escapeRe(c) + '(?![\\d.]|\\s*(?:元|块|度|吨))', 'i').test(src);
    })) score += 4;
    const fullName = !!(room.tenant_name && room.tenant_name.length >= 2 && src.indexOf(room.tenant_name) >= 0);
    if (fullName) score += 6;
    else if (surname && room.tenant_name && room.tenant_name[0] === surname) score += 3;
    const byProperty = !!(room.property_name && src.indexOf(room.property_name) >= 0);
    const onlyProperty = byProperty && score === 0;
    if (byProperty) score += 3;
    // 明确说了房号却对不上时，只凭姓氏不能归到别的房间
    if (hint && !codeHit && !fullName) score = 0;
    return { room: room, score: score, onlyProperty: onlyProperty };
  }).filter(function (x) { return x.score > 0; })
    .sort(function (a, b) { return b.score - a.score; });
  if (!scored.length) return { room: null, ambiguous: false };
  if (scored.length > 1 && scored[1].score === scored[0].score) return { room: null, ambiguous: true };
  return { room: scored[0].room, ambiguous: false, onlyProperty: scored[0].onlyProperty };
}

function matchProperty(text, rooms) {
  const hit = (rooms || []).filter(function (r) {
    return r.property_name && String(text).indexOf(r.property_name) >= 0;
  });
  return hit.length ? hit[0].property_id : '';
}

function findAmount(text) {
  const NUM = '(\\d+(?:\\.\\d{1,2})?)';
  const tries = [
    new RegExp('[¥￥]\\s*' + NUM),
    new RegExp(NUM + '\\s*(?:元|块|圆)'),
    new RegExp('(?:转账金额|实付|实收|金额|合计|共计|总计)[^\\d-]{0,6}' + NUM),
    new RegExp('(?:转了|转来|转账|转|收到|收了|收|付了|付|花了|花|交了|交|房租|租金|费)[^\\d-]{0,6}' + NUM)
  ];
  for (let i = 0; i < tries.length; i++) {
    const m = String(text).match(tries[i]);
    if (m) return { value: Number(m[1]), strong: i < 3 };
  }
  const all = String(text).match(/\d+(?:\.\d{1,2})?/g) || [];
  if (!all.length) return null;
  return { value: Number(all[all.length - 1]), strong: false };
}

function findMethod(text) {
  if (/支付宝|alipay/i.test(text)) return 'alipay';
  if (/现金|cash/i.test(text)) return 'cash';
  if (/银行|网银|工行|建行|招行|农行/.test(text)) return 'bank';
  return 'wechat_transfer';
}

function expenseCategory(text) {
  const hit = EXPENSE_RULES.filter(function (r) { return r.re.test(text); })[0];
  return hit ? hit.category : '';
}

function detectType(text) {
  if (/(?:付|转|交)(?:给|了)?.{0,4}(?:原房东|大房东|上家房东)/.test(text)) return 'payable';
  if (/电表|水表|气表|燃气表|抄表|读数|表底/.test(text)) return 'meter';
  if (/租期|起租|签约|租赁合同|承租人|押[一二两三1-3]付|租[一二两三半\d]+\s*(?:年|个月)/.test(text) ||
      (/合同/.test(text) && /月租|租金|押金/.test(text)) ||
      (/月租/.test(text) && /\d{4}\s*[-\/.年]\s*\d{1,2}\s*[-\/.月]\s*\d{1,2}\s*[日号]?\s*(?:至|到|~|—|-)+\s*\d{4}/.test(text))) return 'contract';
  const income = /收到|收了|转来|交租|交了|交了房租|入账|已收|到账|收款|房租|租金|抹零|少收/.test(text);
  if (!income && (expenseCategory(text) || /花了|买了|支出|杂费|付给|开销/.test(text))) return 'expense';
  if (income || /转|微信|支付宝|付款|paid|rent/i.test(text)) return 'payment';
  return '';
}

function fail(raw, message, type) {
  return { ok: false, type: type || 'unknown', confidence: 0, fields: {}, drafts: [], warnings: [], raw: raw, message: message };
}

function success(raw, drafts, warnings) {
  return {
    ok: true,
    type: drafts[0].type,
    confidence: drafts[0].confidence,
    fields: drafts[0].fields,
    drafts: drafts,
    warnings: warnings || [],
    raw: raw,
    message: ''
  };
}

function roomFields(match, hint) {
  const room = match.room;
  return {
    room_id: room ? room.id : '',
    property_id: room ? room.property_id : '',
    tenant_id: room ? room.tenant_id || '' : '',
    room_label: room ? [room.property_name, room.name].filter(Boolean).join(' · ') : '',
    room_hint: hint || ''
  };
}

function guessMeterReading(text) {
  const nums = (normalizeText(text).match(/\d+(?:\.\d{1,3})?/g) || []).filter(function (n) {
    const v = Number(n);
    return n.length <= 9 && v !== 220 && v !== 380 && v !== 50 && !/^20[12]\d$/.test(n);
  });
  if (!nums.length) return null;
  nums.sort(function (a, b) { return b.split('.')[0].length - a.split('.')[0].length; });
  return Number(nums[0]);
}

function parseMeter(raw, text, match, hint, dateStr, context) {
  const NUM = '[^\\d-]{0,8}(\\d+(?:\\.\\d+)?)';
  const rules = [
    { type: 'electricity', re: new RegExp('(?:电表|电度|用电|电)' + NUM) },
    { type: 'water', re: new RegExp('(?:水表|用水|水)' + NUM) },
    { type: 'gas', re: new RegExp('(?:燃气表|天然气|燃气|煤气|气表)' + NUM) }
  ];
  const drafts = [];
  rules.forEach(function (rule) {
    const m = text.match(rule.re);
    if (!m) return;
    drafts.push({
      type: 'meter',
      confidence: match.room ? 0.92 : 0.6,
      fields: Object.assign(roomFields(match, hint), { meter_type: rule.type, reading: Number(m[1]), reading_at: dateStr })
    });
  });
  if (!drafts.length) {
    const guess = guessMeterReading(text);
    if (guess !== null) {
      drafts.push({
        type: 'meter',
        confidence: 0.4,
        fields: Object.assign(roomFields(match, hint), { meter_type: context.meter_type || 'electricity', reading: guess, reading_at: dateStr })
      });
    }
  }
  if (!drafts.length) return fail(raw, '没有认出表的读数，请补一句，例如「A间电表 1520」', 'meter');
  return success(raw, drafts);
}

function parseContract(raw, text, dates, match, hint, todayStr) {
  let rest = text;
  let paymentDay = 1;
  rest = rest.replace(/每月\s*(\d{1,2})\s*[日号]/, function (m, d) {
    if (Number(d) >= 1 && Number(d) <= 31) paymentDay = Number(d);
    return ' ';
  });
  let freeDays = 0;
  rest = rest.replace(/免租期?\s*(\d+)\s*[天日]/, function (m, d) { freeDays = Number(d); return ' '; });
  const depositM = rest.match(/押金[^\d押付]{0,5}(\d+(?:\.\d{1,2})?)/);
  if (depositM) rest = rest.replace(depositM[0], ' ');
  const rentM = rest.match(/(?:月租金|月租|租金|房租|每月|每个月)[^\d押付]{0,5}(\d+(?:\.\d{1,2})?)/) ||
    rest.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块)?\s*(?:\/|每|一个)月/);
  const rentCents = rentM ? yuanToFen(rentM[1]) : 0;
  const CN = { 一: 1, 二: 2, 两: 2, 三: 3, 半: 6, 六: 6, 年: 12 };
  const pay = text.match(/押\s*([一二两三\d])\s*付\s*([一二两三半六年\d]{1,2})/);
  let depositCents = depositM ? yuanToFen(depositM[1]) : 0;
  let payMonths = 1;
  if (pay) {
    const months = CN[pay[1]] || Number(pay[1]) || 1;
    payMonths = CN[pay[2]] || Number(pay[2]) || 1;
    if (!depositM) depositCents = rentCents * months;
  }
  const start = dates[0] || '';
  let end = dates[1] || '';
  const term = text.match(/([一二两三半\d]+)\s*(年|个月)/);
  if (start && !end && term) {
    const n = term[1] === '半' ? 0.5 : CN[term[1]] || Number(term[1]) || cnToNumber(term[1]) || 0;
    const months = Math.round(term[2] === '年' ? n * 12 : n);
    if (months > 0) end = addDays(addMonths(start, months), -1);
  }
  const nameM = text.match(/(?:租客|承租人|乙方|租户)\s*(?:\((?:乙方|承租人)\))?\s*[:是叫]?\s*([\u4e00-\u9fa5]{2,4})/);
  const tenantName = nameM ? nameM[1].replace(/(?:身份|电话|手机|月租|租金|租期|合同|签|住).*$/, '') : '';
  const filled = [start, end, rentCents, depositCents, tenantName].filter(Boolean).length;
  if (!filled) return fail(raw, '没有认出合同信息，请补充起止日期和月租', 'contract');
  const warnings = [];
  if (start && end && end < start) warnings.push('结束日期早于开始日期，请核对');
  if (freeDays) warnings.push('免租期 ' + freeDays + ' 天已写入备注，首月账单请自行调整');
  return success(raw, [{
    type: 'contract',
    confidence: Math.min(0.95, 0.3 + filled * 0.13),
    fields: Object.assign(roomFields(match, hint), {
      tenant_id: '',
      tenant_name: tenantName,
      start_date: start,
      end_date: end,
      rent_cents: rentCents,
      deposit_cents: depositCents,
      payment_day: paymentDay,
      pay_months: payMonths,
      rent_free_days: freeDays
    })
  }], warnings);
}

/**
 * 口语 / 识别文字 → 待确认草稿。只解析，不写账本。
 * context: { rooms:[{id,name,room_code,property_id,property_name,tenant_id,tenant_name}], today, force_type, meter_type }
 */
function parseSmartEntryLocal(input, context) {
  const ctx = context || {};
  const raw = String(input || '');
  const base = normalizeText(raw);
  if (!base) return fail(raw, '请先说一句话或输入文字');
  const todayStr = ctx.today || realToday();
  const type = ENTRY_TYPES.indexOf(ctx.force_type) >= 0 ? ctx.force_type : detectType(base);
  if (type === 'payable') {
    return fail(raw, '付大房东的租金请到「账单 → 付原房东」里登记，避免和收租混在一起', 'payable');
  }
  const roomInfo = extractRoomHint(base);
  let match = matchRoom(base, ctx.rooms, roomInfo.hint);
  // 只说了房源名的杂费记在整套房源上，不硬归到某个房间
  if (type === 'expense' && (match.onlyProperty || match.ambiguous)) match = { room: null, ambiguous: false };
  const warnings = [];
  if (match.ambiguous) warnings.push('有多个房间都对得上，请手动选择房间');
  else if (!match.room && type !== 'expense') warnings.push('没有匹配到房间，请手动选择');

  let work = roomInfo.matched ? base.replace(roomInfo.matched, ' ') : base;
  if (match.room) {
    [match.room.tenant_name, match.room.property_name].forEach(function (n) {
      if (n) work = work.split(n).join(' ');
    });
  }
  work = convertNumbers(work);
  const dated = extractDates(work, todayStr, { past: type !== 'contract' });
  const dateStr = dated.dates[0] || todayStr;

  if (type === 'meter') {
    if (/-\s*\d/.test(dated.rest)) return fail(raw, '读数不能是负数，请核对后重新输入', 'meter');
    const res = parseMeter(raw, dated.rest, match, roomInfo.hint, dateStr, ctx);
    if (res.ok) res.warnings = warnings;
    return res;
  }
  if (type === 'contract') {
    const res = parseContract(raw, dated.rest, dated.dates, match, roomInfo.hint, todayStr);
    if (res.ok) res.warnings = warnings.concat(res.warnings);
    return res;
  }

  let rest = dated.rest;
  let waiveCents = 0;
  rest = rest.replace(/(?:抹零|抹掉|抹了|抹|优惠|减免|少收了?|免了)\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块)?/, function (m, n) {
    waiveCents = yuanToFen(n);
    return ' ';
  });
  if (type !== 'expense' && /(^|[^\d])-\s*[¥￥]?\s*\d/.test(rest)) {
    return fail(raw, '金额不能是负数。若这是付出去的钱，请选「票据杂费」', type || 'unknown');
  }
  const amount = findAmount(rest);
  if (!type) return fail(raw, '没听懂要记什么，可以说「302 微信转了 1800」或「A间电表 1520」');
  if (!amount || !(amount.value > 0)) {
    return fail(raw, '没有认出金额，请补一句，例如「转了 1800」', type);
  }
  const amountCents = yuanToFen(amount.value);
  if (type === 'expense') {
    const category = expenseCategory(base) || 'other';
    return success(raw, [{
      type: 'expense',
      confidence: (amount.strong ? 0.75 : 0.65) + (match.room ? 0.15 : 0),
      fields: Object.assign(roomFields(match, roomInfo.hint), {
        property_id: match.room ? match.room.property_id : matchProperty(base, ctx.rooms),
        category: category,
        amount_cents: amountCents,
        expense_date: dateStr,
        notes: raw.trim().replace(/\s+/g, ' ').slice(0, 60)
      })
    }], warnings);
  }
  return success(raw, [{
    type: 'payment',
    confidence: (amount.strong ? 0.7 : 0.6) + (match.room ? 0.25 : 0),
    fields: Object.assign(roomFields(match, roomInfo.hint), {
      amount_cents: amountCents,
      waive_cents: waiveCents,
      method: findMethod(base),
      paid_date: dateStr,
      notes: waiveCents ? '抹零' : ''
    })
  }], warnings);
}

function cleanDate(value, fallback) {
  const v = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return fallback;
  return formatDate(v) === v ? v : fallback;
}

function cleanCents(value) {
  const n = Number(value);
  if (value === '' || value === null || value === undefined || !isFinite(n) || n < 0 || n > 10000000) return null;
  return Math.round(n * 100);
}

// 云端 JSON → 与本地引擎一致的草稿结构。房间始终由本机匹配，不采信云端给的 id。
function normalizeCloudEntry(json, rawText, context) {
  const ctx = context || {};
  const todayStr = ctx.today || realToday();
  const list = (json && Array.isArray(json.drafts) ? json.drafts : [json]).filter(Boolean).slice(0, 4);
  const base = normalizeText(rawText);
  const hint = extractRoomHint(base).hint;
  let match = matchRoom(base, ctx.rooms, hint);
  const local = parseSmartEntryLocal(rawText, ctx);
  const warnings = [];
  const isExpense = !!(list[0] && list[0].type === 'expense');
  if (isExpense && (match.onlyProperty || match.ambiguous)) match = { room: null, ambiguous: false };
  if (!match.room && !isExpense) warnings.push(match.ambiguous ? '有多个房间都对得上，请手动选择房间' : '没有匹配到房间，请手动选择');
  const drafts = [];
  list.forEach(function (d) {
    if (ENTRY_TYPES.indexOf(d.type) < 0) return;
    const f = roomFields(match, hint);
    if (d.type === 'payment' || d.type === 'expense') {
      const cents = cleanCents(d.amount_yuan);
      if (!cents) return;
      if (local.ok && local.type === d.type && local.fields.amount_cents !== cents) {
        warnings.push('云端和本地识别的金额不一致，请务必核对');
      }
      if (d.type === 'payment') {
        const waive = cleanCents(d.waive_yuan) || 0;
        Object.assign(f, {
          amount_cents: cents,
          waive_cents: waive,
          method: findMethod(base),
          paid_date: cleanDate(d.date, todayStr),
          notes: waive ? '抹零' : ''
        });
      } else {
        Object.assign(f, {
          property_id: match.room ? match.room.property_id : matchProperty(base, ctx.rooms),
          category: EXPENSE_CATEGORIES.indexOf(d.category) >= 0 ? d.category : 'other',
          amount_cents: cents,
          expense_date: cleanDate(d.date, todayStr),
          notes: String(d.notes || rawText).trim().slice(0, 60)
        });
      }
    } else if (d.type === 'meter') {
      const reading = Number(d.reading);
      if (d.reading === '' || d.reading === null || !isFinite(reading) || reading < 0 || !METER_TYPE_LABEL[d.meter_type]) return;
      Object.assign(f, { meter_type: d.meter_type, reading: reading, reading_at: cleanDate(d.date, todayStr) });
    } else {
      const rent = cleanCents(d.rent_yuan);
      if (!rent) return;
      const day = Math.round(Number(d.payment_day));
      Object.assign(f, {
        tenant_id: '',
        tenant_name: String(d.tenant_name || '').slice(0, 20),
        start_date: cleanDate(d.start_date, ''),
        end_date: cleanDate(d.end_date, ''),
        rent_cents: rent,
        deposit_cents: cleanCents(d.deposit_yuan) || 0,
        payment_day: day >= 1 && day <= 31 ? day : 1,
        pay_months: Math.round(Number(d.pay_months)) || 1,
        rent_free_days: Math.max(0, Math.round(Number(d.rent_free_days)) || 0)
      });
    }
    drafts.push({ type: d.type, confidence: match.room ? 0.95 : 0.7, fields: f });
  });
  // 一次只确认一种类型，避免混合入账
  const same = drafts.filter(function (d) { return d.type === drafts[0].type; });
  return same.length ? success(String(rawText || ''), drafts[0].type === 'meter' ? same : same.slice(0, 1), warnings) : null;
}

module.exports = {
  ENTRY_TYPES,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABEL,
  METER_TYPE_LABEL,
  cnToNumber,
  convertNumbers,
  guessMeterReading,
  matchRoom,
  parseSmartEntryLocal,
  normalizeCloudEntry
};
