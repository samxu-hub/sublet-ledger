const { billBalance, isOverdue } = require('../bill');
const { amortizedProfitForProperty } = require('../profit');
const { today: realToday, addDays, formatMonth, addMonths, daysBetween, toDate, isInMonth } = require('../../utils/date');
const { formatYuan } = require('../../utils/money');

const METER_LABEL = { electricity: '电', water: '水', gas: '燃气' };
const METER_UNIT = { electricity: '度', water: '吨', gas: '方' };
// 绝对增量门槛：低于它的波动即使比例高也不报警
const SPIKE_MIN_DELTA = { electricity: 30, water: 3, gas: 5 };
const SPIKE_RATIO = 0.8;

function alive(rows) {
  return (rows || []).filter(function (r) { return r && !r.is_deleted; });
}

function sum(rows, fn) {
  return rows.reduce(function (s, r) { return s + (Number(fn(r)) || 0); }, 0);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/** 每块表：最近一次用量 vs 之前最多 3 次的平均值。meters 可选，用来补全表类型。 */
function detectUtilityAnomalies(meterReadings, rooms, meters) {
  const roomMap = {};
  (rooms || []).forEach(function (r) { roomMap[r.id] = r; });
  const meterMap = {};
  (meters || []).forEach(function (m) { meterMap[m.id] = m; });
  const groups = {};
  alive(meterReadings).forEach(function (r) {
    const meter = meterMap[r.meter_id] || {};
    const type = r.meter_type || meter.meter_type || 'electricity';
    const key = (r.meter_id || r.room_id || '') + '|' + type;
    const usage = r.usage_value !== undefined ? Number(r.usage_value) : Number(r.current_value) - Number(r.previous_value);
    if (!isFinite(usage) || usage < 0) return;
    (groups[key] = groups[key] || { type: type, rows: [], meter: meter }).rows.push({ usage: usage, at: String(r.reading_at || ''), created: String(r.created_at || ''), room_id: r.room_id, property_id: r.property_id });
  });
  const alerts = [];
  Object.keys(groups).forEach(function (key) {
    const g = groups[key];
    if (g.rows.length < 2) return;
    g.rows.sort(function (a, b) { return (a.at + a.created).localeCompare(b.at + b.created); });
    const latest = g.rows[g.rows.length - 1];
    const prior = g.rows.slice(0, -1).slice(-3);
    const avg = sum(prior, function (r) { return r.usage; }) / prior.length;
    const delta = latest.usage - avg;
    const threshold = SPIKE_MIN_DELTA[g.type] || 30;
    if (delta <= threshold || (avg > 0 && delta / avg < SPIKE_RATIO)) return;
    const pct = avg > 0 ? Math.round((delta / avg) * 100) : null;
    const room = roomMap[latest.room_id] || {};
    const label = room.label || room.name || g.meter.name || '该表';
    const unit = METER_UNIT[g.type] || '';
    const days = daysBetween(prior[prior.length - 1].at, latest.at);
    const advice = g.type === 'water' ? '先查马桶、水龙头有没有漏水' : g.type === 'gas' ? '先查灶具和热水器，留意有没有燃气味' : '先查空调、热水器是否长开，或有没有漏电、接错线';
    alerts.push({
      room_id: latest.room_id || '',
      property_id: latest.property_id || '',
      room_label: label,
      meter_type: g.type,
      latest_usage: latest.usage,
      average_usage: round1(avg),
      delta: round1(delta),
      increase_pct: pct,
      reading_at: latest.at,
      note: label + ' 本次用' + (METER_LABEL[g.type] || '量') + ' ' + latest.usage + ' ' + unit + '，' +
        (pct === null ? '之前几乎没有用量，突然升高' : '比之前平均 ' + round1(avg) + ' ' + unit + ' 多了 ' + pct + '%') +
        (days > 45 ? '（距上次抄表 ' + days + ' 天，间隔较长，请一并考虑）' : '') + '。' + advice + '。'
    });
  });
  return alerts.sort(function (a, b) { return b.delta - a.delta; });
}

function openReceivables(snapshot) {
  return alive(snapshot.receivable_bills).filter(function (b) {
    return b.bill_type !== 'deposit' && b.status !== 'paid' && b.status !== 'cancelled' && billBalance(b) > 0;
  });
}

function openPayables(snapshot) {
  return alive(snapshot.payable_bills).filter(function (b) {
    return b.bill_type !== 'deposit' && b.status !== 'paid' && b.status !== 'cancelled' && payableBalance(b) > 0;
  });
}

function payableBalance(b) {
  return (Number(b.amount_fen) || 0) - (Number(b.paid_amount_fen) || 0);
}

function propertyResults(snapshot, month) {
  return alive(snapshot.properties).filter(function (p) { return p.status !== 'archived'; }).map(function (p) {
    const r = amortizedProfitForProperty(snapshot, p.id, month);
    return { id: p.id, name: p.name, profit_fen: r.true_net_profit_fen, income_fen: r.accrual_income_fen, roi_pct: r.roi_pct, detail: r };
  }).sort(function (a, b) { return b.profit_fen - a.profit_fen; });
}

function buildMonthlyHealthSummary(snapshot, options) {
  const snap = snapshot || {};
  const todayStr = (options && options.today) || realToday();
  const month = (options && options.month) || formatMonth(todayStr);
  const liveProps = {};
  alive(snap.properties).forEach(function (p) { if (p.status !== 'archived') liveProps[p.id] = true; });
  const rooms = alive(snap.rooms).filter(function (r) { return liveProps[r.property_id] && r.status !== 'maintenance'; });
  const occupied = rooms.filter(function (r) { return r.status === 'occupied'; }).length;
  const occupancy = rooms.length ? Math.round((occupied / rooms.length) * 100) : 0;

  const monthBills = alive(snap.receivable_bills).filter(function (b) {
    return b.bill_month === month && b.bill_type !== 'deposit' && b.status !== 'cancelled';
  });
  const receivable = sum(monthBills, function (b) { return b.total_amount_fen; });
  const outstanding = sum(monthBills, function (b) { return Math.max(0, billBalance(b)); });
  const collectRate = receivable > 0 ? Math.round(((receivable - outstanding) / receivable) * 100) : 100;
  const payable = sum(alive(snap.payable_bills).filter(function (b) {
    return isInMonth(b.due_date, month) && b.bill_type !== 'deposit' && b.status !== 'cancelled';
  }), function (b) { return b.amount_fen; });

  const results = propertyResults(snap, month);
  const misc = sum(results, function (r) { return r.detail.misc_expense_fen; });
  const net = sum(results, function (r) { return r.profit_fen; });

  const horizon = addDays(todayStr, 30);
  const open = openReceivables(snap);
  const overdue = open.filter(function (b) { return isOverdue(b, todayStr); });
  const incoming = sum(open.filter(function (b) { return b.due_date <= horizon; }), billBalance);
  const upcoming = sum(openPayables(snap).filter(function (b) { return b.due_date <= horizon; }), payableBalance);
  const coverage = upcoming > 0 ? Math.round((incoming / upcoming) * 100) : null;

  const score = Math.max(0, Math.min(100, Math.round(
    occupancy * 0.4 + collectRate * 0.3 + (coverage === null ? 100 : Math.min(100, coverage)) * 0.2 + (net > 0 ? 10 : 0)
  )));
  const comments = [];
  if (!results.length) comments.push('还没有房源数据，先建一套房源再来体检。');
  else {
    if (rooms.length - occupied > 0) comments.push('有 ' + (rooms.length - occupied) + ' 间空置，优先去「招租看房」发一条招租。');
    if (overdue.length) comments.push(overdue.length + ' 笔账单已逾期，合计 ' + formatYuan(sum(overdue, billBalance)) + '，建议今天就催。');
    if (coverage !== null && coverage < 100) comments.push('未来 30 天待收 ' + formatYuan(incoming) + '，不够付大房东的 ' + formatYuan(upcoming) + '，缺口 ' + formatYuan(upcoming - incoming) + '，请提前备款。');
    if (net < 0) comments.push('本月扣完杂费后亏 ' + formatYuan(-net) + '，看看是空置还是杂费偏高。');
    const last = results[results.length - 1];
    if (results.length > 1 && last.profit_fen < 0) comments.push('拖后腿的是「' + last.name + '」，本月 ' + formatYuan(last.profit_fen) + '。');
    if (!comments.length) comments.push('收租、出租率和付款都正常，继续保持。');
  }
  return {
    month: month,
    score: score,
    level: score >= 85 ? '良好' : score >= 65 ? '一般' : '需要关注',
    total_rooms: rooms.length,
    occupied_rooms: occupied,
    vacant_rooms: rooms.length - occupied,
    occupancy_rate: occupancy,
    collection_rate: collectRate,
    total_receivable_fen: receivable,
    outstanding_fen: outstanding,
    total_payable_fen: payable,
    misc_expense_fen: misc,
    true_net_profit_fen: net,
    overdue_count: overdue.length,
    overdue_fen: sum(overdue, billBalance),
    incoming_30d_fen: incoming,
    upcoming_payable_fen: upcoming,
    cash_coverage_pct: coverage,
    top_property: results[0] || null,
    bottom_property: results.length > 1 ? results[results.length - 1] : null,
    properties: results,
    comments: comments
  };
}

function nameOf(rows, id) {
  const hit = (rows || []).filter(function (r) { return r.id === id; })[0];
  return hit ? hit.name : '';
}

function reply(intent, answer) {
  return { ok: true, intent: intent, answer: answer };
}

const DISCLAIMER = '（以上仅供沟通参考，具体以合同约定为准）';

function answerPetAssistantLocal(question, snapshot, options) {
  const q = String(question || '').trim();
  const snap = snapshot || {};
  const todayStr = (options && options.today) || realToday();
  let month = formatMonth(todayStr);
  let monthLabel = '本月';
  if (/上个?月/.test(q)) {
    month = formatMonth(addMonths(month + '-01', -1));
    monthLabel = '上月';
  }
  if (!q) return reply('help', '可以问我：本月赚多少、还有多少没收、下周要付大房东多少钱、租客拖欠怎么办。');

  // 纠纷场景
  if (/(提前|中途|违约).{0,4}(退租|搬走|退房|解约)|退租.{0,4}(押金|违约)/.test(q)) {
    return reply('dispute_early_leave', ['提前退租可以这样谈：', '1. 先看合同里提前退租、违约金和押金的约定，按约定办。', '2. 给出两个选择：提前 30 天通知并配合带看，或帮忙找人接租。', '3. 押金和违约金分开算，扣款要有依据，水电结到实际搬走那天。', '4. 谈好的结果用微信文字确认，再去「合同验房」生成结算说明。', DISCLAIMER].join('\n'));
  }
  if (/(维修|修|坏).{0,10}(谁|责任|承担|出钱|出)|谁.{0,4}(修|出钱)/.test(q)) {
    return reply('dispute_repair', ['维修费谁出，先分清原因：', '1. 自然老化、正常使用坏的，一般由房东负责。', '2. 租客使用不当弄坏的，由租客承担，要有照片或师傅说明。', '3. 合同另有约定的，按合同来。', '4. 漏水、断电、燃气先处理安全，再谈费用。', '可在「维修工单」里拍照留底，修完一键记进杂费。', DISCLAIMER].join('\n'));
  }
  if (/(拖欠|欠租|不交|不给|逾期|赖账|催).{0,8}(怎么|咋|办|处理|催|说)|怎么催/.test(q)) {
    const late = openReceivables(snap).filter(function (b) { return isOverdue(b, todayStr); });
    return reply('dispute_overdue', [late.length ? '现在有 ' + late.length + ' 笔逾期，合计 ' + formatYuan(sum(late, billBalance)) + '。' : '目前没有逾期账单，先记住这个步骤：', '1. 逾期 1～3 天：发温和提醒，附上账单明细。', '2. 逾期 4～7 天：电话沟通，约定具体付款日，用文字确认。', '3. 超过 7 天：发正式催缴，写清金额和期限，保留记录。', '4. 催告后合理期限内仍不付，可按合同协商解除；不要自行换锁、断水断电或扔东西。', '到「催租体检」可以直接复制话术。', DISCLAIMER].join('\n'));
  }
  if (/体检|经营(情况|状况|怎么样)|健康/.test(q)) {
    const h = buildMonthlyHealthSummary(snap, { today: todayStr, month: month });
    return reply('health', ['经营体检 ' + h.score + ' 分（' + h.level + '）', '出租率 ' + h.occupancy_rate + '%，' + monthLabel + '收款率 ' + h.collection_rate + '%', monthLabel + '真实净利 ' + formatYuan(h.true_net_profit_fen) + '（已扣杂费 ' + formatYuan(h.misc_expense_fen) + '）'].concat(h.comments.map(function (c) { return '· ' + c; })).join('\n'));
  }
  if (/水电|电费|水费|用量|漏水/.test(q) && /异常|暴涨|突然|偏高|不对/.test(q)) {
    const a = detectUtilityAnomalies(snap.meter_readings, snap.rooms, snap.meters);
    return reply('utility', a.length ? '发现 ' + a.length + ' 处用量异常：\n' + a.slice(0, 3).map(function (x) { return '· ' + x.note; }).join('\n') : '最近抄表没有发现用量暴涨。每块表至少抄两次才能对比。');
  }
  if (/(付|给|交).{0,8}(大?房东|上家)|(大房东|原房东).{0,8}(付|多少|钱)|应付|待付/.test(q)) {
    const weekday = (toDate(todayStr).getDay() + 6) % 7;
    let from = todayStr;
    let to = addDays(todayStr, 30);
    let label = '未来 30 天';
    if (/下周|下星期/.test(q)) {
      from = addDays(todayStr, 7 - weekday);
      to = addDays(from, 6);
      label = '下周（' + from.slice(5) + ' 至 ' + to.slice(5) + '）';
    } else if (/本周|这周|这星期/.test(q)) {
      to = addDays(todayStr, 6 - weekday);
      label = '本周内';
    } else if (/本月|这个月/.test(q)) {
      to = addDays(addMonths(month + '-01', 1), -1);
      label = '本月剩余时间';
    }
    const all = openPayables(snap);
    const due = all.filter(function (b) { return b.due_date >= from && b.due_date <= to; });
    const late = all.filter(function (b) { return b.due_date < todayStr; });
    const lines = [due.length ? label + '要付大房东 ' + formatYuan(sum(due, payableBalance)) + '，共 ' + due.length + ' 笔：' : label + '没有要付大房东的账单。'];
    due.slice(0, 5).forEach(function (b) { lines.push('· ' + b.due_date + ' ' + nameOf(snap.properties, b.property_id) + ' ' + formatYuan(payableBalance(b))); });
    if (late.length) lines.push('另外有 ' + late.length + ' 笔已过应付日，合计 ' + formatYuan(sum(late, payableBalance)) + '，请先处理。');
    return reply('payable', lines.join('\n'));
  }
  if (/没收|未收|待收|没交|欠.{0,3}(多少|租)|谁.{0,3}(没交|欠)|逾期/.test(q)) {
    const open = openReceivables(snap).sort(function (a, b) { return String(a.due_date).localeCompare(String(b.due_date)); });
    if (!open.length) return reply('receivable', '账单都收齐啦，没有待收款。');
    const late = open.filter(function (b) { return isOverdue(b, todayStr); });
    return reply('receivable', ['还有 ' + formatYuan(sum(open, billBalance)) + ' 没收，共 ' + open.length + ' 笔，其中逾期 ' + late.length + ' 笔：'].concat(open.slice(0, 5).map(function (b) {
      return '· ' + [nameOf(snap.properties, b.property_id), nameOf(snap.rooms, b.room_id), nameOf(snap.tenants, b.tenant_id)].filter(Boolean).join(' ') + ' ' + formatYuan(billBalance(b)) + '（应付日 ' + b.due_date + '）';
    })).join('\n'));
  }
  if (/空置|空房|没租出去/.test(q)) {
    const vacant = alive(snap.rooms).filter(function (r) { return r.status === 'vacant'; });
    return reply('vacancy', vacant.length ? '现在有 ' + vacant.length + ' 间空置：\n' + vacant.slice(0, 8).map(function (r) { return '· ' + nameOf(snap.properties, r.property_id) + ' ' + r.name; }).join('\n') + '\n可以去「招租看房」一键写招租文案。' : '没有空置房，全部租出去啦！');
  }
  if (/赚|利润|净利|盈利|收益|亏|roi/i.test(q)) {
    const list = propertyResults(snap, month);
    if (!list.length) return reply('profit', '还没有房源数据，先建一套房源吧。');
    if (/哪|最/.test(q)) {
      const worst = /亏|最少|最差|拖后腿/.test(q);
      const pick = worst ? list[list.length - 1] : list[0];
      return reply('best_property', monthLabel + (worst ? '赚得最少' : '最赚钱') + '的是「' + pick.name + '」，扣杂费后净利 ' + formatYuan(pick.profit_fen) + (pick.roi_pct === null ? '' : '，投入回报 ' + pick.roi_pct + '%') + '。\n' + list.slice(0, 5).map(function (p, i) { return (i + 1) + '. ' + p.name + ' ' + formatYuan(p.profit_fen); }).join('\n'));
    }
    const misc = sum(list, function (r) { return r.detail.misc_expense_fen; });
    const net = sum(list, function (r) { return r.profit_fen; });
    return reply('profit', monthLabel + '真实净利 ' + formatYuan(net) + '（账单收入 ' + formatYuan(sum(list, function (r) { return r.income_fen; })) + '，已扣房东租金摊销、未收回水电和杂费 ' + formatYuan(misc) + '）。\n最好的是「' + list[0].name + '」，' + formatYuan(list[0].profit_fen) + '。\n按账单应收计算，不等于已到账现金。');
  }
  return reply('unknown', '这个问题我还答不上来。可以问：本月赚多少、哪套房最赚钱、还有多少没收、下周要付大房东多少钱、谁家水电异常、拖欠或提前退租怎么办。');
}

module.exports = { alive, detectUtilityAnomalies, buildMonthlyHealthSummary, answerPetAssistantLocal };
