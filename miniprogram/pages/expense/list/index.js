const { toast } = require('../../../utils/nav');
const { yuanToFen, fenToYuan, formatYuan } = require('../../../utils/money');
const { formatMonth, today, addMonths } = require('../../../utils/date');
const { buildPlaceOptions, placeIndex, confirmBox } = require('../../../utils/pageKit');
const { choosePhotos } = require('../../../utils/localPhoto');
const { listProperties } = require('../../../services/property-service');
const ops = require('../../../services/ops-service');
const db = require('../../../storage/db');
const { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABEL } = require('../../../domain/ai/smartEntry');

const CATEGORIES = EXPENSE_CATEGORIES.map(function (id) { return { id: id, label: EXPENSE_CATEGORY_LABEL[id] }; });
const SOURCE_LABEL = { manual: '', maintenance: '来自维修工单', smart_entry: '智能入账' };

Page({
  data: {
    month: formatMonth(today()),
    property_id: '',
    category: '',
    properties: [],
    categories: CATEGORIES,
    list: [],
    total_text: '¥0.00',
    form_open: false,
    form: {},
    places: [],
    place_index: 0
  },
  onLoad: function (q) {
    if (q && q.property_id) this.setData({ property_id: q.property_id });
    if (q && /^\d{4}-\d{2}$/.test(q.month || '')) this.setData({ month: q.month });
  },
  onShow: function () {
    this.setData({ properties: listProperties() });
    this.reload();
  },
  reload: function () {
    const rows = ops.listExpenses({ property_id: this.data.property_id, month: this.data.month, category: this.data.category });
    this.setData({
      list: rows.map(function (e) {
        return Object.assign({}, e, { amount_text: formatYuan(e.amount_cents), category_label: EXPENSE_CATEGORY_LABEL[e.category], source_label: SOURCE_LABEL[e.source] || '' });
      }),
      total_text: formatYuan(ops.sumExpenses(rows))
    });
  },
  shiftMonth: function (e) {
    const base = /^\d{4}-\d{2}$/.test(this.data.month || '') ? this.data.month : formatMonth(today());
    this.setData({ month: formatMonth(addMonths(base + '-01', Number(e.currentTarget.dataset.n) || 0)) });
    this.reload();
  },
  onMonth: function (e) {
    this.setData({ month: e.detail.value });
    this.reload();
  },
  pickProperty: function (e) {
    this.setData({ property_id: e.currentTarget.dataset.id });
    this.reload();
  },
  pickCategory: function (e) {
    this.setData({ category: e.currentTarget.dataset.id });
    this.reload();
  },
  openAdd: function () {
    const places = buildPlaceOptions();
    if (!places.length) return toast('请先新增房源');
    this.setData({
      form_open: true,
      places: places,
      place_index: placeIndex(places, this.data.property_id, ''),
      form: { id: '', amount_yuan: '', category: this.data.category || 'cleaning', expense_date: today(), notes: '', receipt_photo_path: '' }
    });
  },
  openEdit: function (e) {
    const row = db.get('misc_expenses', e.currentTarget.dataset.id);
    if (!row) return this.reload();
    const places = buildPlaceOptions();
    this.setData({
      form_open: true,
      places: places,
      place_index: placeIndex(places, row.property_id, row.room_id),
      form: { id: row.id, amount_yuan: fenToYuan(row.amount_cents), category: row.category, expense_date: row.expense_date, notes: row.notes, receipt_photo_path: row.receipt_photo_path || '' }
    });
  },
  closeForm: function () { this.setData({ form_open: false }); },
  onField: function (e) {
    const patch = {};
    patch['form.' + e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  onFormCategory: function (e) { this.setData({ 'form.category': e.currentTarget.dataset.id }); },
  onPlace: function (e) { this.setData({ place_index: Number(e.detail.value) || 0 }); },
  addPhoto: function () {
    const that = this;
    choosePhotos(1).then(function (list) {
      if (list.length) that.setData({ 'form.receipt_photo_path': list[0] });
    }).catch(function (e) { toast(e.message); });
  },
  previewPhoto: function () { wx.previewImage({ urls: [this.data.form.receipt_photo_path] }); },
  removePhoto: function () { this.setData({ 'form.receipt_photo_path': '' }); },
  save: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      const f = this.data.form;
      const place = this.data.places[this.data.place_index];
      const input = {
        property_id: place.property_id,
        room_id: place.room_id,
        category: f.category,
        amount_cents: yuanToFen(f.amount_yuan),
        expense_date: f.expense_date,
        notes: f.notes,
        receipt_photo_path: f.receipt_photo_path
      };
      if (f.id) input.id = f.id;
      ops.saveExpense(input);
      this.setData({ form_open: false });
      toast('杂费已保存');
      this.reload();
    } catch (e) {
      toast(e.message);
    } finally {
      this.saving = false;
    }
  },
  remove: function () {
    const that = this;
    confirmBox('删除这笔杂费？净利会重新计算。', function () {
      ops.deleteExpense(that.data.form.id);
      that.setData({ form_open: false });
      that.reload();
    });
  },
  noop: function () {}
});
