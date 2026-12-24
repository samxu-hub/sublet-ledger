const METER_KEYWORDS = [
  { type: 'electricity', words: ['电表', '电錶', '電表', '電錶', 'electricity', 'electric', '電気メーター', '電気', '电气'] },
  { type: 'water', words: ['水表', '水錶', 'water', '水道'] },
  { type: 'gas', words: ['燃气表', '燃氣表', '燃气', '燃氣', '煤气', '煤氣', 'gas', 'ガス'] }
];

const PAYMENT_KEYWORDS = ['收款', '收租', '转账', '轉賬', '轉帳', '交租', '已收', 'paid', 'rent', '入金', 'payment', 'pay'];

function toHalfWidth(text) {
  return String(text || '').replace(/[０-９Ａ-Ｚａ-ｚ．－]/g, function (ch) {
    if (ch === '．') return '.';
    if (ch === '－') return '-';
    return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
  });
}

function normalize(text) {
  return toHalfWidth(text).replace(/\s+/g, ' ').trim();
}

function includesWord(haystack, word) {
  if (!word) return false;
  if (/^[a-z]+$/i.test(word)) {
    return new RegExp('(^|[^a-z])' + word + '([^a-z]|$)', 'i').test(haystack);
  }
  return haystack.indexOf(word) >= 0;
}

function findMeterType(text) {
  const lower = text.toLowerCase();
  for (let i = 0; i < METER_KEYWORDS.length; i++) {
    const group = METER_KEYWORDS[i];
    for (let j = 0; j < group.words.length; j++) {
      if (includesWord(lower, group.words[j].toLowerCase()) || text.indexOf(group.words[j]) >= 0) {
        return group.type;
      }
    }
  }
  return '';
}

function findPaymentKeyword(text) {
  const lower = text.toLowerCase();
  for (let i = 0; i < PAYMENT_KEYWORDS.length; i++) {
    const word = PAYMENT_KEYWORDS[i];
    if (includesWord(lower, word.toLowerCase()) || text.indexOf(word) >= 0) return word;
  }
  return '';
}

function extractRoomToken(text) {
  if (/整套/.test(text) || /whole(?:\s*unit)?/i.test(text)) {
    return { hint: '整套', matched: (text.match(/整套|whole(?:\s*unit)?/i) || [''])[0] };
  }
  if (/公[区區]/.test(text) || /\bpublic\b/i.test(text)) {
    return { hint: '公区', matched: (text.match(/公[区區]|\bpublic\b/i) || [''])[0] };
  }
  let m = text.match(/room\s*([a-z0-9]+)/i);
  if (m) {
    const code = m[1].toUpperCase();
    return { hint: /^[A-Z]$/.test(code) ? code + '间' : code + '室', matched: m[0] };
  }
  m = text.match(/(\d{1,4})\s*(?:号房|號房|号室|號室|房间|房間|[间間室房])/);
  if (m) return { hint: m[1] + '室', matched: m[0] };
  m = text.match(/([a-z])\s*(?:号房|號房|号室|號室|房间|房間|[间間室房])/i);
  if (m) return { hint: m[1].toUpperCase() + '间', matched: m[0] };
  return { hint: '', matched: '' };
}

function extractNumbers(text) {
  const matches = text.match(/-?\d+(?:\.\d+)?/g) || [];
  return matches.map(function (item) {
    return Number(item);
  }).filter(function (n) {
    return isFinite(n);
  });
}

function stripKnownTokens(text, matchedRoomToken) {
  let next = text;
  if (matchedRoomToken) {
    next = next.replace(matchedRoomToken, ' ');
  }
  METER_KEYWORDS.forEach(function (group) {
    group.words.forEach(function (word) {
      next = next.replace(new RegExp(word, 'ig'), ' ');
    });
  });
  PAYMENT_KEYWORDS.forEach(function (word) {
    next = next.replace(new RegExp(word, 'ig'), ' ');
  });
  next = next.replace(/整套|whole(?:\s*unit)?|公[区區]|public|room\s*[a-z0-9]+|\d{1,4}\s*(?:号房|號房|号室|號室|房间|房間|[间間室房])|[a-z]\s*(?:号房|號房|号室|號室|房间|房間|[间間室房])/gi, ' ');
  next = next.replace(/-?\d+(?:\.\d+)?/g, ' ');
  next = next.replace(/[元块塊円¥￥,，。.!！]/g, ' ');
  return next.replace(/\s+/g, ' ').trim();
}

function fail(message, raw) {
  return {
    ok: false,
    intent: 'unknown',
    message: message,
    room_hint: '',
    meter_type: '',
    reading: null,
    tenant_hint: '',
    amount_fen: null,
    raw: raw
  };
}

function parseVoiceCommand(input) {
  const raw = String(input || '');
  const text = normalize(raw);
  if (!text) return fail('请先说出或输入口令', raw);

  const meterType = findMeterType(text);
  const paymentWord = findPaymentKeyword(text);
  const roomInfo = extractRoomToken(text);
  const roomHint = roomInfo.hint;
  const textWithoutRoom = roomInfo.matched ? text.replace(roomInfo.matched, ' ') : text;
  const numbers = extractNumbers(textWithoutRoom);

  if (paymentWord && meterType) {
    return fail('口令里同时出现抄表和收款，请分开说', raw);
  }

  if (paymentWord) {
    if (!numbers.length) return fail('没有听清收款金额，请再说一次，例如「周全收款 2000」', raw);
    if (numbers.length > 1) return fail('口令里有多个数字，请只说一个收款金额', raw);
    const amount = numbers[0];
    if (!(amount > 0)) return fail('收款金额必须大于 0', raw);
    const tenantHint = stripKnownTokens(text, roomInfo.matched);
    if (!tenantHint && !roomHint) {
      return fail('没有听清租客或房间，请带上姓名或房间，例如「周全收款 2000」', raw);
    }
    return {
      ok: true,
      intent: 'payment',
      message: '已识别收款口令',
      room_hint: roomHint,
      meter_type: '',
      reading: null,
      tenant_hint: tenantHint,
      amount_fen: Math.round(amount * 100),
      raw: raw
    };
  }

  if (meterType || roomHint) {
    if (!roomHint) return fail('没有听清房间，请带上房间，例如「A间电表 520」或「101室电表 520」', raw);
    if (!meterType) return fail('没有听清表计类型，请说明电表、水表或燃气', raw);
    if (!numbers.length) return fail('没有听清抄表读数，请再说一次，例如「A间电表 520」', raw);
    if (numbers.length > 1) return fail('口令里有多个数字，请只说一个抄表读数', raw);
    const reading = numbers[0];
    if (reading < 0) return fail('抄表读数不能为负数', raw);
    return {
      ok: true,
      intent: 'meter',
      message: '已识别抄表口令',
      room_hint: roomHint,
      meter_type: meterType,
      reading: reading,
      tenant_hint: '',
      amount_fen: null,
      raw: raw
    };
  }

  return fail('没听清是抄表还是收款。抄表请说「A间电表 520」，收款请说「周全收款 2000」', raw);
}

function roomMatches(hint, roomName, roomCode) {
  if (!hint) return false;
  const name = String(roomName || '').toUpperCase();
  const code = String(roomCode || '').toUpperCase();
  if (hint === '整套') return name.indexOf('整套') >= 0 || code === 'WHOLE';
  if (hint === '公区') return name.indexOf('公区') >= 0 || name.indexOf('公區') >= 0 || code === 'PUBLIC';
  const stripped = hint.replace(/[间室房]/g, '').toUpperCase();
  return name === hint.toUpperCase() || name.indexOf(hint.toUpperCase()) >= 0 || code === stripped || name.indexOf(stripped) >= 0;
}

function matchMeter(parsed, meters) {
  if (!parsed || !parsed.ok || parsed.intent !== 'meter') {
    return { ok: false, message: (parsed && parsed.message) || '口令无法用于抄表' };
  }
  const list = meters || [];
  const hits = list.filter(function (meter) {
    return meter.meter_type === parsed.meter_type && roomMatches(parsed.room_hint, meter.room_name, meter.room_code);
  });
  if (!hits.length) {
    return { ok: false, message: '当前房源没有匹配的「' + parsed.room_hint + '」' + meterTypeLabel(parsed.meter_type) };
  }
  if (hits.length > 1) {
    return { ok: false, message: '匹配到多块表，请改口令或手动填写' };
  }
  return { ok: true, meter: hits[0], reading: parsed.reading };
}

function meterTypeLabel(type) {
  if (type === 'water') return '水表';
  if (type === 'gas') return '燃气表';
  return '电表';
}

function nameMatches(hint, fullName) {
  const a = String(hint || '').replace(/\s+/g, '');
  const b = String(fullName || '').replace(/\s+/g, '');
  if (!a || !b) return false;
  return b.indexOf(a) >= 0 || a.indexOf(b) >= 0;
}

function matchPayment(parsed, bills) {
  if (!parsed || !parsed.ok || parsed.intent !== 'payment') {
    return { ok: false, message: (parsed && parsed.message) || '口令无法用于收款' };
  }
  const open = (bills || []).filter(function (bill) {
    return bill.status === 'unpaid' || bill.status === 'partial';
  });
  const hasTenant = !!parsed.tenant_hint;
  const hasRoom = !!parsed.room_hint;
  const hits = open.filter(function (bill) {
    const tenantOk = hasTenant && nameMatches(parsed.tenant_hint, bill.tenant_name || (bill.tenant && bill.tenant.name));
    const roomOk = hasRoom && roomMatches(parsed.room_hint, bill.room_name || (bill.room && bill.room.name), bill.room && bill.room.room_code);
    if (hasTenant && hasRoom) return tenantOk && roomOk;
    return tenantOk || roomOk;
  });
  if (!hits.length) {
    return { ok: false, message: '没有找到对应的未结账单，请核对租客或房间' };
  }
  if (hits.length > 1) {
    return {
      ok: false,
      multiple: true,
      bills: hits,
      amount_fen: parsed.amount_fen,
      message: '找到多笔未结账单，请点选要登记的那一笔'
    };
  }
  return { ok: true, bill: hits[0], amount_fen: parsed.amount_fen };
}

module.exports = {
  parseVoiceCommand,
  matchMeter,
  matchPayment,
  meterTypeLabel
};
