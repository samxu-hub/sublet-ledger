// v0.7.0 运营四表：维修工单、杂费、看房意向、验房清单。金额单位为分（*_cents）。
const db = require('../storage/db');
const { today, isInMonth, nowIso, formatDate } = require('../utils/date');
const { EXPENSE_CATEGORIES } = require('../domain/ai/smartEntry');

const URGENCIES = ['high', 'medium', 'low'];
const TICKET_STATUS = ['open', 'in_progress', 'done'];
const LEAD_STATUS = ['new', 'viewed', 'negotiating', 'signed', 'lost'];
const CHECK_TYPES = ['move_in', 'move_out'];
const EXPENSE_SOURCES = ['manual', 'maintenance', 'smart_entry'];
// 云端单个字段上限 4000 字符，超过会被截断导致 JSON 损坏，所以在本机先拦住
const MAX_JSON_CHARS = 3800;

const DEFAULT_INSPECTION_ITEMS = ['大门钥匙/门锁', '墙面地面', '门窗玻璃', '床和床垫', '衣柜桌椅', '空调', '热水器', '冰箱', '洗衣机', '油烟机灶具', '马桶花洒', '灯具插座', '水电表底数已记录'];

function text(value, max) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max || 500);
}

function cents(value, label, positive) {
  const n = value === '' || value === undefined || value === null ? 0 : Number(value);
  if (!Number.isInteger(n)) throw new Error(label + '格式不正确');
  if (n < 0) throw new Error(label + '不能为负数');
  if (positive && n <= 0) throw new Error('请填写大于 0 的' + label);
  return n;
}

function dateOr(value, fallback, label) {
  const v = text(value, 10);
  if (!v) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || formatDate(v) !== v) throw new Error(label + '不是有效的日历日期（YYYY-MM-DD）');
  return v;
}

function place(input, optional) {
  if (!input.property_id) {
    if (optional) return { property_id: '', room_id: '' };
    throw new Error('请选择房源');
  }
  if (!db.get('properties', input.property_id)) throw new Error('找不到该房源');
  const roomId = input.room_id || '';
  if (roomId) {
    const room = db.get('rooms', roomId);
    if (!room || room.property_id !== input.property_id) throw new Error('房间不属于所选房源');
  }
  return { property_id: input.property_id, room_id: roomId };
}

function pick(value, allowed, fallback) {
  return allowed.indexOf(value) >= 0 ? value : fallback;
}

function paths(value) {
  return (Array.isArray(value) ? value : []).filter(function (p) { return typeof p === 'string' && p; }).slice(0, 9);
}

function merged(table, input) {
  if (!input || !input.id) return Object.assign({}, input);
  const old = db.get(table, input.id);
  if (!old) throw new Error('这条记录已被删除，请返回刷新');
  return Object.assign({}, old, input);
}

function decorate(row) {
  const property = db.get('properties', row.property_id);
  const room = db.get('rooms', row.room_id);
  return Object.assign({}, row, {
    place_label: [property && property.name, room && room.name].filter(Boolean).join(' · ') || '未指定房源'
  });
}

function newestFirst(key) {
  return function (a, b) {
    return (String(b[key] || '') + String(b.created_at)).localeCompare(String(a[key] || '') + String(a.created_at));
  };
}

// ---------- 杂费 ----------
function listExpenses(filter) {
  const f = filter || {};
  return db.list('misc_expenses').filter(function (e) {
    return (!f.property_id || e.property_id === f.property_id) &&
      (!f.category || e.category === f.category) &&
      (!f.month || isInMonth(e.expense_date, f.month));
  }).sort(newestFirst('expense_date')).map(decorate);
}

function writeExpense(input) {
  const e = merged('misc_expenses', input);
  const at = place(e);
  return db.upsert('misc_expenses', {
    id: e.id,
    property_id: at.property_id,
    room_id: at.room_id,
    category: pick(e.category, EXPENSE_CATEGORIES, 'other'),
    amount_cents: cents(e.amount_cents, '金额', true),
    expense_date: dateOr(e.expense_date, today(), '日期'),
    notes: text(e.notes, 200),
    source: pick(e.source, EXPENSE_SOURCES, 'manual'),
    receipt_photo_path: text(e.receipt_photo_path, 500)
  });
}

function linkedTicket(expenseId) {
  return db.list('maintenance_tickets').filter(function (t) { return t.synced_expense_id === expenseId; })[0] || null;
}

function saveExpense(input) {
  const saved = writeExpense(input || {});
  const ticket = linkedTicket(saved.id);
  if (ticket && ticket.cost_cents !== saved.amount_cents) {
    db.upsert('maintenance_tickets', Object.assign({}, ticket, { cost_cents: saved.amount_cents }));
  }
  return saved;
}

function deleteExpense(id) {
  const ticket = linkedTicket(id);
  const removed = db.softDelete('misc_expenses', id);
  if (ticket) db.upsert('maintenance_tickets', Object.assign({}, ticket, { synced_expense_id: '' }));
  return removed;
}

function sumExpenses(rows) {
  return (rows || []).reduce(function (s, e) { return s + (Number(e.amount_cents) || 0); }, 0);
}

// ---------- 维修工单 ----------
function listTickets(filter) {
  const f = filter || {};
  return db.list('maintenance_tickets').filter(function (t) {
    if (f.property_id && t.property_id !== f.property_id) return false;
    if (f.status === 'active') return t.status !== 'done';
    return !f.status || t.status === f.status;
  }).sort(newestFirst('created_at')).map(decorate);
}

function saveTicket(input) {
  const t = merged('maintenance_tickets', input);
  const at = place(t);
  const title = text(t.title, 60);
  if (!title) throw new Error('请填写报修内容');
  const triage = typeof t.ai_triage_json === 'string' ? t.ai_triage_json : t.ai_triage_json ? JSON.stringify(t.ai_triage_json) : '';
  if (triage.length > MAX_JSON_CHARS) throw new Error('分诊内容过长，请精简后保存');
  const status = pick(t.status, TICKET_STATUS, 'open');
  const saved = db.upsert('maintenance_tickets', {
    id: t.id,
    property_id: at.property_id,
    room_id: at.room_id,
    tenant_id: text(t.tenant_id, 64),
    title: title,
    description: text(t.description, 1000),
    category: text(t.category, 30) || 'other',
    urgency: pick(t.urgency, URGENCIES, 'medium'),
    status: status,
    ai_triage_json: triage,
    cost_cents: cents(t.cost_cents, '维修费用'),
    synced_expense_id: t.synced_expense_id || '',
    photo_paths: paths(t.photo_paths),
    resolved_at: status === 'done' ? t.resolved_at || nowIso() : ''
  });
  if (saved.synced_expense_id) {
    const linked = db.get('misc_expenses', saved.synced_expense_id);
    if (linked && (linked.property_id !== saved.property_id || linked.room_id !== saved.room_id)) {
      db.upsert('misc_expenses', Object.assign({}, linked, { property_id: saved.property_id, room_id: saved.room_id }));
    }
  }
  return saved;
}

// 把工单费用写进杂费。重复点击只更新同一条，不会重复记账；费用改为 0 时撤回关联杂费。
function syncTicketCost(ticketId) {
  const ticket = db.get('maintenance_tickets', ticketId);
  if (!ticket) throw new Error('找不到维修工单');
  const amount = cents(ticket.cost_cents, '维修费用');
  const linked = ticket.synced_expense_id ? db.get('misc_expenses', ticket.synced_expense_id) : null;
  if (!amount) {
    if (linked) db.softDelete('misc_expenses', linked.id);
    if (ticket.synced_expense_id) db.upsert('maintenance_tickets', Object.assign({}, ticket, { synced_expense_id: '' }));
    return null;
  }
  const expense = writeExpense({
    id: linked ? linked.id : undefined,
    property_id: ticket.property_id,
    room_id: ticket.room_id,
    category: linked ? linked.category : 'repair',
    amount_cents: amount,
    expense_date: linked ? linked.expense_date : text(ticket.resolved_at, 10) || today(),
    notes: linked ? linked.notes : '维修：' + ticket.title,
    source: 'maintenance'
  });
  db.upsert('maintenance_tickets', Object.assign({}, ticket, { synced_expense_id: expense.id }));
  return expense;
}

function completeTicket(id, options) {
  const o = options || {};
  const patch = { id: id, status: 'done' };
  if (o.cost_cents !== undefined) patch.cost_cents = o.cost_cents;
  saveTicket(patch);
  const expense = o.log_expense ? syncTicketCost(id) : null;
  return { ticket: db.get('maintenance_tickets', id), expense: expense };
}

function setTicketStatus(id, status) {
  if (TICKET_STATUS.indexOf(status) < 0) throw new Error('工单状态不正确');
  return saveTicket({ id: id, status: status });
}

// 钱已经花出去了，删工单时保留对应杂费
function deleteTicket(id) {
  return db.softDelete('maintenance_tickets', id);
}

// ---------- 看房意向 ----------
function listLeads(filter) {
  const f = filter || {};
  return db.list('prospect_leads').filter(function (l) {
    return !f.status || l.status === f.status;
  }).sort(newestFirst('updated_at')).map(decorate);
}

function saveLead(input) {
  const l = merged('prospect_leads', input);
  const at = place(l, true);
  const name = text(l.name, 30);
  if (!name) throw new Error('请填写称呼');
  return db.upsert('prospect_leads', {
    id: l.id,
    property_id: at.property_id,
    room_id: at.room_id,
    name: name,
    contact_hint: text(l.contact_hint, 60),
    budget_cents: cents(l.budget_cents, '预算'),
    expected_move_in: dateOr(l.expected_move_in, '', '入住日期'),
    status: pick(l.status, LEAD_STATUS, 'new'),
    notes: text(l.notes, 500)
  });
}

function deleteLead(id) {
  return db.softDelete('prospect_leads', id);
}

// ---------- 验房清单 ----------
function defaultInspectionItems() {
  return DEFAULT_INSPECTION_ITEMS.map(function (name) { return { name: name, ok: true, note: '' }; });
}

function parseItems(json) {
  try {
    const list = typeof json === 'string' ? JSON.parse(json || '[]') : json;
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function listInspections(filter) {
  const f = filter || {};
  return db.list('inspection_checklists').filter(function (c) {
    return (!f.room_id || c.room_id === f.room_id) && (!f.check_type || c.check_type === f.check_type);
  }).sort(newestFirst('checked_at')).map(function (c) {
    const items = parseItems(c.items_json);
    return Object.assign(decorate(c), { items: items, issue_count: items.filter(function (i) { return !i.ok; }).length });
  });
}

function saveInspection(input) {
  const c = merged('inspection_checklists', input);
  const at = place(c);
  if (CHECK_TYPES.indexOf(c.check_type) < 0) throw new Error('请选择入住或退房验房');
  const items = parseItems(input.items || c.items_json).map(function (i) {
    return { name: text(i.name, 30), ok: i.ok !== false, note: text(i.note, 60) };
  }).filter(function (i) { return i.name; });
  if (!items.length) throw new Error('验房清单不能为空');
  const json = JSON.stringify(items);
  if (json.length > MAX_JSON_CHARS) throw new Error('验房备注太长，请精简后保存');
  return db.upsert('inspection_checklists', {
    id: c.id,
    property_id: at.property_id,
    room_id: at.room_id,
    contract_id: text(c.contract_id, 64),
    check_type: c.check_type,
    items_json: json,
    summary_notes: text(c.summary_notes, 500),
    photo_paths: paths(c.photo_paths),
    checked_at: dateOr(c.checked_at, today(), '验房日期')
  });
}

function deleteInspection(id) {
  return db.softDelete('inspection_checklists', id);
}

module.exports = {
  TICKET_STATUS,
  LEAD_STATUS,
  CHECK_TYPES,
  listExpenses,
  saveExpense,
  deleteExpense,
  sumExpenses,
  listTickets,
  saveTicket,
  syncTicketCost,
  completeTicket,
  setTicketStatus,
  deleteTicket,
  listLeads,
  saveLead,
  deleteLead,
  defaultInspectionItems,
  listInspections,
  saveInspection,
  deleteInspection
};
