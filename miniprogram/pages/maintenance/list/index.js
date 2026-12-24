const { toast } = require('../../../utils/nav');
const { yuanToFen, fenToYuan, formatYuan } = require('../../../utils/money');
const { copyText, buildPlaceOptions, placeIndex, confirmBox } = require('../../../utils/pageKit');
const { choosePhotos } = require('../../../utils/localPhoto');
const ops = require('../../../services/ops-service');
const aiService = require('../../../services/aiService');
const db = require('../../../storage/db');
const { URGENCY_LABEL, TRIAGE_CATEGORY_LABEL, buildMaintenanceTriageLocal } = require('../../../domain/ai/templates');

const STATUS_LABEL = { open: '待处理', in_progress: '处理中', done: '已完成' };

function parseTriage(json) {
  try {
    return json ? JSON.parse(json) : null;
  } catch (e) {
    return null;
  }
}

function decorate(t) {
  return Object.assign({}, t, {
    status_label: STATUS_LABEL[t.status],
    urgency_label: URGENCY_LABEL[t.urgency],
    category_label: TRIAGE_CATEGORY_LABEL[t.category] || '其他',
    cost_text: t.cost_cents ? formatYuan(t.cost_cents) : '',
    created_text: String(t.created_at).slice(0, 10),
    triage: parseTriage(t.ai_triage_json)
  });
}

const EMPTY = { id: '', title: '', description: '', photo_paths: [] };

Page({
  data: {
    filter: 'active',
    list: [],
    open_count: 0,
    form_open: false,
    form: EMPTY,
    places: [],
    place_index: 0,
    triaging_id: '',
    done_open: false,
    done_id: '',
    done_title: '',
    done_cost: '',
    log_expense: true
  },
  onShow: function () { this.reload(); },
  reload: function () {
    this.setData({
      list: ops.listTickets({ status: this.data.filter }).map(decorate),
      open_count: ops.listTickets({ status: 'active' }).length
    });
  },
  setFilter: function (e) {
    this.setData({ filter: e.currentTarget.dataset.v });
    this.reload();
  },
  openAdd: function () {
    const places = buildPlaceOptions();
    if (!places.length) return toast('请先新增房源');
    this.setData({ form_open: true, form: Object.assign({}, EMPTY), places: places, place_index: 0 });
  },
  openEdit: function (e) {
    const t = db.get('maintenance_tickets', e.currentTarget.dataset.id);
    if (!t) return this.reload();
    const places = buildPlaceOptions();
    this.setData({ form_open: true, form: Object.assign({}, t), places: places, place_index: placeIndex(places, t.property_id, t.room_id) });
  },
  closeForm: function () { this.setData({ form_open: false }); },
  onField: function (e) {
    const patch = {};
    patch['form.' + e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  onPlace: function (e) { this.setData({ place_index: Number(e.detail.value) || 0 }); },
  addPhoto: function () {
    const that = this;
    choosePhotos(3).then(function (list) {
      if (list.length) that.setData({ 'form.photo_paths': (that.data.form.photo_paths || []).concat(list).slice(0, 9) });
    }).catch(function (e) { toast(e.message); });
  },
  removePhoto: function (e) {
    const i = Number(e.currentTarget.dataset.i);
    this.setData({ 'form.photo_paths': this.data.form.photo_paths.filter(function (p, idx) { return idx !== i; }) });
  },
  preview: function (e) { wx.previewImage({ current: e.currentTarget.dataset.src, urls: e.currentTarget.dataset.all }); },
  save: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      const place = this.data.places[this.data.place_index];
      const form = this.data.form;
      const contract = place.room_id && db.list('receivable_contracts').filter(function (c) { return c.room_id === place.room_id && c.status === 'active'; })[0];
      const patch = {
        title: form.title,
        description: form.description,
        photo_paths: form.photo_paths,
        property_id: place.property_id,
        room_id: place.room_id
      };
      if (form.id) patch.id = form.id;
      else {
        const guess = buildMaintenanceTriageLocal(form.title + ' ' + form.description, '');
        patch.category = guess.category;
        patch.urgency = guess.urgency;
        patch.tenant_id = contract ? contract.tenant_id : '';
      }
      ops.saveTicket(patch);
      this.setData({ form_open: false });
      toast('工单已保存');
      this.reload();
    } catch (e) {
      toast(e.message);
    } finally {
      this.saving = false;
    }
  },
  triage: function (e) {
    const that = this;
    const id = e.currentTarget.dataset.id;
    if (this.data.triaging_id) return;
    const t = ops.listTickets().filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    this.setData({ triaging_id: id });
    aiService.triageMaintenance([t.title, t.description].filter(Boolean).join('，'), t.place_label).then(function (res) {
      ops.saveTicket({
        id: id,
        category: res.category,
        urgency: res.urgency,
        ai_triage_json: { causes: res.causes, checklist: res.checklist, reply: res.reply, responsibility: res.responsibility, badge: res.badge }
      });
      that.setData({ triaging_id: '' });
      that.reload();
    }).catch(function (err) {
      that.setData({ triaging_id: '' });
      toast(err.message);
    });
  },
  copyReply: function (e) { copyText(e.currentTarget.dataset.text); },
  start: function (e) {
    ops.setTicketStatus(e.currentTarget.dataset.id, 'in_progress');
    this.reload();
  },
  reopen: function (e) {
    ops.setTicketStatus(e.currentTarget.dataset.id, 'open');
    this.reload();
  },
  openDone: function (e) {
    const t = db.get('maintenance_tickets', e.currentTarget.dataset.id);
    if (!t) return;
    this.setData({ done_open: true, done_id: t.id, done_title: t.title, done_cost: t.cost_cents ? fenToYuan(t.cost_cents) : '', log_expense: true });
  },
  closeDone: function () { this.setData({ done_open: false }); },
  onDoneCost: function (e) { this.setData({ done_cost: e.detail.value }); },
  onLogExpense: function (e) { this.setData({ log_expense: !!e.detail.value }); },
  confirmDone: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      const rawCost = String(this.data.done_cost === undefined || this.data.done_cost === null ? '' : this.data.done_cost).trim();
      if (rawCost && !/^\d+(?:\.\d{1,2})?$/.test(rawCost)) throw new Error('维修费用请输入非负数字（最多两位小数）');
      const res = ops.completeTicket(this.data.done_id, { cost_cents: rawCost ? yuanToFen(rawCost) : 0, log_expense: this.data.log_expense });
      this.setData({ done_open: false });
      toast(res.expense ? '已完成，费用已记入杂费' : '工单已完成');
      this.reload();
    } catch (e) {
      toast(e.message);
    } finally {
      this.saving = false;
    }
  },
  logCost: function (e) {
    try {
      const expense = ops.syncTicketCost(e.currentTarget.dataset.id);
      toast(expense ? '已记入杂费' : '维修费用为 0，无需记账');
      this.reload();
    } catch (err) {
      toast(err.message);
    }
  },
  remove: function (e) {
    const that = this;
    const id = e.currentTarget.dataset.id;
    confirmBox('删除这张工单？已记入杂费的费用会保留。', function () {
      ops.deleteTicket(id);
      that.reload();
    });
  },
  noop: function () {}
});
