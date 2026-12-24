const { go, toast } = require('../../../utils/nav');
const { yuanToFen, fenToYuan } = require('../../../utils/money');
const { buildPlaceOptions, placeIndex } = require('../../../utils/pageKit');
const { choosePhotos } = require('../../../utils/localPhoto');
const { recognizeText } = require('../../../utils/localOcr');
const { tryStartWechatSI, stopWechatSI, isRecording, vibrateIfNeeded } = require('../../../utils/voiceInput');
const settingsService = require('../../../services/settingsService');
const aiService = require('../../../services/aiService');
const entryService = require('../../../services/smart-entry-service');
const { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABEL, METER_TYPE_LABEL } = require('../../../domain/ai/smartEntry');

const MODES = [
  { id: '', label: '自动识别' },
  { id: 'payment', label: '收款/转账截图' },
  { id: 'meter', label: '水电表' },
  { id: 'expense', label: '票据杂费' },
  { id: 'contract', label: '合同建档' }
];
const TYPE_LABEL = { payment: '收款', meter: '抄表', expense: '杂费', contract: '合同建档' };
const METHODS = [
  { id: 'wechat_transfer', label: '微信' },
  { id: 'alipay', label: '支付宝' },
  { id: 'cash', label: '现金' },
  { id: 'bank', label: '银行卡' }
];

function yuan(cents) {
  return cents ? fenToYuan(cents).replace(/\.00$/, '') : '';
}

// 草稿 → 表单（金额用元，方便改）
function toForm(d) {
  const f = d.fields;
  return Object.assign({}, f, {
    amount_yuan: yuan(f.amount_cents),
    waive_yuan: yuan(f.waive_cents),
    rent_yuan: yuan(f.rent_cents),
    deposit_yuan: yuan(f.deposit_cents),
    reading: f.reading === undefined ? '' : String(f.reading),
    meter_label: METER_TYPE_LABEL[f.meter_type] || ''
  });
}

function toDraft(type, form) {
  return {
    type: type,
    fields: Object.assign({}, form, {
      amount_cents: yuanToFen(form.amount_yuan),
      waive_cents: yuanToFen(form.waive_yuan),
      rent_cents: yuanToFen(form.rent_yuan),
      deposit_cents: yuanToFen(form.deposit_yuan)
    })
  };
}

Page({
  data: {
    modes: MODES,
    mode: '',
    text: '',
    photo: '',
    busy: false,
    busy_text: '',
    draft_type: '',
    draft_label: '',
    forms: [],
    badge: '',
    confidence_text: '',
    warnings: [],
    message: '',
    places: [],
    place_index: 0,
    bills: [],
    bill_index: 0,
    categories: EXPENSE_CATEGORIES.map(function (id) { return { id: id, label: EXPENSE_CATEGORY_LABEL[id] }; }),
    methods: METHODS,
    examples: ['302 微信转了一千八，抹零二十', 'A间电表 1520 水表 88', 'A间保洁花了 150', 'A间 租客王演示 2027年1月1日起租一年 月租1800 押一付三']
  },
  onLoad: function (q) {
    if (q && q.mode) this.setData({ mode: q.mode });
  },
  onUnload: function () {
    if (isRecording()) stopWechatSI();
  },
  onInput: function (e) { this.setData({ text: e.detail.value }); },
  pickMode: function (e) { this.setData({ mode: e.currentTarget.dataset.id }); },
  useExample: function (e) {
    this.setData({ text: e.currentTarget.dataset.text, mode: '' });
    this.parse();
  },
  clearAll: function () {
    this.setData({ text: '', photo: '', draft_type: '', forms: [], warnings: [], message: '', badge: '' });
  },
  speak: function () {
    const that = this;
    if (isRecording()) {
      stopWechatSI();
      toast('已停止录音，正在识别…');
      return;
    }
    const started = tryStartWechatSI(settingsService.getSettings().voice_lang, {
      onText: function (text) {
        that.setData({ text: text });
        that.parse();
      },
      onError: function (msg) { toast(msg); }
    });
    toast(started ? '正在听，说完再点一次' : '请点输入框，用键盘上的麦克风说话');
  },
  pickPhoto: function () {
    const that = this;
    if (this.data.busy) return;
    choosePhotos(1).then(function (list) {
      if (!list.length) return null;
      that.setData({ photo: list[0], busy: true, busy_text: '正在手机本机识字…', message: '' });
      return recognizeText(list[0]).then(function (text) {
        that.setData({ text: text, busy: false });
        that.parse();
      }).catch(function () {
        that.setData({ busy: false, message: '照片已附上，但这台设备没能识别出文字。请看着照片补一句话，例如「A间电表 1520」。' });
      });
    }).catch(function (e) {
      that.setData({ busy: false });
      toast(e.message);
    });
  },
  previewPhoto: function () { wx.previewImage({ urls: [this.data.photo] }); },
  removePhoto: function () { this.setData({ photo: '' }); },
  parse: function () {
    const that = this;
    if (this.data.busy) return;
    if (!String(this.data.text).trim()) return toast('先说一句话、输入文字或选张照片');
    this.setData({ busy: true, busy_text: '正在识别…', message: '', draft_type: '', forms: [] });
    const context = entryService.buildContext();
    if (this.data.mode) context.force_type = this.data.mode;
    aiService.parseSmartEntry(this.data.text, context).then(function (res) {
      if (!res.ok) {
        that.setData({ busy: false, message: res.message, badge: res.badge });
        return;
      }
      vibrateIfNeeded(settingsService.getSettings().voice_confirm_vibrate);
      const first = res.drafts[0].fields;
      const places = buildPlaceOptions({ roomsOnly: res.type !== 'expense', placeholder: '请选择' });
      that.setData({
        busy: false,
        badge: res.badge,
        draft_type: res.type,
        draft_label: TYPE_LABEL[res.type],
        forms: res.drafts.map(toForm),
        warnings: res.warnings,
        confidence_text: Math.round(res.confidence * 100) + '%',
        places: places,
        place_index: placeIndex(places, first.property_id, first.room_id)
      });
      that.loadBills(first.room_id);
    }).catch(function (e) {
      that.setData({ busy: false, message: e.message || '识别失败，请重试' });
    });
  },
  loadBills: function (roomId) {
    if (this.data.draft_type !== 'payment') return;
    const bills = entryService.openBillsOfRoom(roomId).map(function (b) {
      const left = (b.total_amount_fen || 0) - (b.paid_amount_fen || 0) - (b.offset_amount_fen || 0);
      return { id: b.id, label: (b.bill_type === 'deposit' ? '押金' : b.bill_month + ' 账单') + ' · 待收 ' + fenToYuan(left) + ' 元' };
    });
    this.setData({ bills: bills, bill_index: 0 });
  },
  onPlace: function (e) {
    const idx = Number(e.detail.value) || 0;
    const place = this.data.places[idx];
    this.setData({
      place_index: idx,
      forms: this.data.forms.map(function (f) { return Object.assign({}, f, { room_id: place.room_id, property_id: place.property_id }); })
    });
    this.loadBills(place.room_id);
  },
  onBill: function (e) { this.setData({ bill_index: Number(e.detail.value) || 0 }); },
  setField: function (e) {
    const i = Number(e.currentTarget.dataset.i) || 0;
    const forms = this.data.forms.slice();
    const patch = {};
    patch[e.currentTarget.dataset.k] = e.detail.value === undefined || e.type === 'tap' ? e.currentTarget.dataset.v : e.detail.value;
    forms[i] = Object.assign({}, forms[i], patch);
    this.setData({ forms: forms });
  },
  confirm: function () {
    if (this.saving) return;
    this.saving = true;
    const that = this;
    try {
      const type = this.data.draft_type;
      const bill = this.data.bills[this.data.bill_index];
      const drafts = this.data.forms.map(function (f) {
        const d = toDraft(type, f);
        if (type === 'payment' && bill) d.fields.bill_id = bill.id;
        return d;
      });
      const res = entryService.confirmDrafts(drafts, this.data.photo);
      this.clearAll();
      wx.showModal({
        title: res.message,
        content: '还要继续记下一笔吗？',
        confirmText: '继续记',
        cancelText: '返回',
        success: function (r) { if (!r.confirm) wx.navigateBack(); }
      });
    } catch (e) {
      toast(e.message);
    } finally {
      that.saving = false;
    }
  },
  goAiSettings: function () { go('/pages/settings/ai/index'); }
});
