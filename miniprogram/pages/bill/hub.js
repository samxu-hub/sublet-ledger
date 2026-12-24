const { listReceivableBills, listPayableBills } = require('../../services/bill-service');
const { formatYuan, fenToYuan } = require('../../utils/money');
const { BILL_STATUS_LABEL, PAYABLE_STATUS_LABEL } = require('../../domain/constants');
const { go, toast } = require('../../utils/nav');
const { listProperties } = require('../../services/property-service');
const settingsService = require('../../services/settingsService');
const { parseVoiceCommand, matchPayment } = require('../../domain/voiceParser');
const { tryStartWechatSI, stopWechatSI, isRecording, vibrateIfNeeded } = require('../../utils/voiceInput');

function buildDemoPaymentPhrases(openBills) {
  const chips = [];
  (openBills || []).forEach(function (b) {
    if (chips.length >= 3) return;
    if ((b.balance_fen || 0) <= 0) return;
    const label = b.tenant_name || b.room_name;
    if (!label) return;
    const yuan = Math.max(1, Math.round(b.balance_fen / 100));
    const phrase = label + '收款 ' + yuan;
    if (chips.indexOf(phrase) < 0) chips.push(phrase);
  });
  return chips.length ? chips : ['周全收款 2000', '陈安收款 500', '刘北收款 800'];
}

function decorateReceivable(b) {
  const total = Number(b.total_amount_fen) || 0;
  const paid = (Number(b.paid_amount_fen) || 0) + (Number(b.offset_amount_fen) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  return Object.assign({}, b, {
    balance_text: formatYuan(b.balance_fen),
    total_text: formatYuan(total),
    paid_text: formatYuan(paid),
    status_label: b.overdue ? '逾期' : BILL_STATUS_LABEL[b.status] || b.status,
    progress: pct,
    tone: b.overdue ? 'overdue' : b.status === 'paid' ? 'paid' : b.status === 'partial' ? 'partial' : 'unpaid',
    property_name: b.property ? b.property.name : '',
    room_name: b.room ? b.room.name : '',
    tenant_name: b.tenant ? b.tenant.name : ''
  });
}

function decoratePayable(b) {
  const total = Number(b.amount_fen) || 0;
  const paid = Number(b.paid_amount_fen) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  return Object.assign({}, b, {
    balance_text: formatYuan(b.balance_fen),
    total_text: formatYuan(total),
    paid_text: formatYuan(paid),
    status_label: b.overdue ? '逾期' : PAYABLE_STATUS_LABEL[b.status] || b.status,
    progress: pct,
    tone: b.overdue ? 'overdue' : b.status === 'paid' ? 'paid' : b.status === 'partial' ? 'partial' : 'unpaid',
    property_name: b.property ? b.property.name : '',
    landlord_name: b.landlord ? b.landlord.name : ''
  });
}

Page({
  data: {
    tab: 'receivable',
    filter: 'unpaid',
    receivable: [],
    payable: [],
    summary_text: '',
    voice_enabled: true,
    voice_engine: 'wechat_system_free',
    voice_lang: 'zh-CN',
    voice_confirm_vibrate: true,
    voice_open: false,
    voice_text: '',
    voice_hint: '',
    voice_preview: null,
    voice_match: null,
    voice_choices: [],
    voice_amount_yuan: '',
    demo_phrases: ['周全收款 2000', '陈安收款 500', '刘北收款 800']
  },
  onLoad: function (q) {
    if (q.tab) this.setData({ tab: q.tab });
  },
  onShow: function () {
    const settings = settingsService.getSettings();
    this.setData({
      voice_enabled: settings.voice_enabled,
      voice_engine: settings.voice_engine,
      voice_lang: settings.voice_lang,
      voice_confirm_vibrate: settings.voice_confirm_vibrate
    });
    this.reload();
  },
  setTab: function (e) {
    this.setData({ tab: e.currentTarget.dataset.v });
    this.reload();
  },
  setFilter: function (e) {
    this.setData({ filter: e.currentTarget.dataset.v });
    this.reload();
  },
  reload: function () {
    const filter = this.data.filter;
    let receivable = listReceivableBills(filter === 'overdue' ? { status: 'overdue' } : null).map(decorateReceivable);
    let payable = listPayableBills(filter === 'overdue' ? { status: 'overdue' } : null).map(decoratePayable);
    if (filter === 'unpaid') {
      receivable = receivable.filter(function (b) { return b.status === 'unpaid' || b.status === 'partial'; });
      payable = payable.filter(function (b) { return b.status === 'unpaid' || b.status === 'partial'; });
    } else if (filter === 'partial') {
      receivable = receivable.filter(function (b) { return b.status === 'partial'; });
      payable = payable.filter(function (b) { return b.status === 'partial'; });
    } else if (filter === 'paid') {
      receivable = receivable.filter(function (b) { return b.status === 'paid'; });
      payable = payable.filter(function (b) { return b.status === 'paid'; });
    }
    const list = this.data.tab === 'receivable' ? receivable : payable;
    const due = list.reduce(function (sum, b) { return sum + Math.max(0, b.balance_fen || 0); }, 0);
    const allOpen = listReceivableBills(null).map(decorateReceivable).filter(function (b) {
      return b.status === 'unpaid' || b.status === 'partial';
    });
    this.setData({
      receivable: receivable,
      payable: payable,
      summary_text: list.length + ' 笔 · 未结 ' + formatYuan(due),
      demo_phrases: buildDemoPaymentPhrases(allOpen)
    });
  },
  openR: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  },
  openP: function (e) {
    go('/pages/payable-bill/detail?id=' + e.currentTarget.dataset.id);
  },
  remind: function (e) {
    go('/pages/bill/remind?bill_id=' + e.currentTarget.dataset.id);
  },
  collect: function (e) {
    go('/pages/bill/collect?bill_id=' + e.currentTarget.dataset.id);
  },
  pay: function (e) {
    go('/pages/payable-bill/pay?bill_id=' + e.currentTarget.dataset.id);
  },
  meter: function () {
    const list = listProperties();
    if (!list.length) return go('/pages/property/edit');
    go('/pages/meter/batch?property_id=' + list[0].id);
  },
  openVoice: function () {
    if (!this.data.voice_enabled || this.data.tab !== 'receivable') return;
    this.setData({
      voice_open: true,
      voice_text: '',
      voice_hint: this.data.voice_engine === 'cloud_ai_reserved'
        ? '云端 AI 为二期预留，当前请用键盘麦克风或输入口令。'
        : '可点键盘麦克风说话，或点下方演示口令。确认后才会进入收款登记。',
      voice_preview: null,
      voice_match: null,
      voice_choices: [],
      voice_amount_yuan: ''
    });
  },
  closeVoice: function () {
    this.setData({ voice_open: false, voice_preview: null, voice_match: null, voice_choices: [], voice_amount_yuan: '' });
  },
  onVoiceInput: function (e) {
    this.setData({ voice_text: e.detail.value });
    this.parseVoice(e.detail.value);
  },
  useVoicePhrase: function (e) {
    const text = e.currentTarget.dataset.text;
    this.setData({ voice_text: text });
    this.parseVoice(text);
  },
  parseVoice: function (text) {
    const parsed = parseVoiceCommand(text);
    if (!parsed.ok) {
      this.setData({ voice_preview: { ok: false, message: parsed.message }, voice_match: null, voice_choices: [] });
      return;
    }
    if (parsed.intent !== 'payment') {
      this.setData({ voice_preview: { ok: false, message: '这是抄表口令，请到集中抄表页使用「语音抄表」' }, voice_match: null, voice_choices: [] });
      return;
    }
    const bills = listReceivableBills(null).map(decorateReceivable);
    const matched = matchPayment(parsed, bills);
    if (!matched.ok && matched.multiple) {
      this.setData({
        voice_preview: {
          ok: false,
          message: matched.message,
          lines: ['对象：' + (parsed.tenant_hint || parsed.room_hint), '拟记金额：' + fenToYuan(parsed.amount_fen) + ' 元']
        },
        voice_match: null,
        voice_choices: matched.bills.map(function (bill) {
          return {
            id: bill.id,
            title: (bill.property_name || '') + ' ' + (bill.room_name || '') + ' · ' + (bill.bill_type === 'deposit' ? '押金' : (bill.bill_month || '账单')),
            balance_text: bill.balance_text || formatYuan(bill.balance_fen),
            tenant_name: bill.tenant_name || ''
          };
        }),
        voice_amount_yuan: fenToYuan(parsed.amount_fen)
      });
      return;
    }
    if (!matched.ok) {
      this.setData({
        voice_preview: {
          ok: false,
          message: matched.message,
          lines: ['对象：' + (parsed.tenant_hint || parsed.room_hint), '拟记金额：' + fenToYuan(parsed.amount_fen) + ' 元']
        },
        voice_match: null,
        voice_choices: []
      });
      return;
    }
    this.showPaymentPreview(matched.bill, parsed.amount_fen);
  },
  pickVoiceBill: function (e) {
    const id = e.currentTarget.dataset.id;
    const bills = listReceivableBills(null).map(decorateReceivable);
    const bill = bills.find(function (item) { return item.id === id; });
    if (!bill) return toast('找不到账单');
    const amountFen = Math.round(Number(this.data.voice_amount_yuan) * 100);
    this.showPaymentPreview(bill, amountFen);
  },
  showPaymentPreview: function (bill, amountFen) {
    vibrateIfNeeded(this.data.voice_confirm_vibrate);
    const warn = amountFen > (Number(bill.balance_fen) || 0) ? '拟记金额大于待收余额，进入登记页后仍可改金额，保存时走原有校验。' : '';
    this.setData({
      voice_preview: {
        ok: true,
        message: '请核对后再去确认收款，不会自动入账。',
        lines: [
          '账单：' + (bill.property_name || '') + ' ' + (bill.room_name || ''),
          '租客：' + (bill.tenant_name || ''),
          '待收余额：' + (bill.balance_text || formatYuan(bill.balance_fen)),
          '本次拟记：' + fenToYuan(amountFen) + ' 元'
        ],
        warn: warn
      },
      voice_match: { bill_id: bill.id, amount_yuan: fenToYuan(amountFen) },
      voice_choices: []
    });
  },
  confirmVoiceCollect: function () {
    const match = this.data.voice_match;
    if (!match) return toast('请先得到可确认的收款结果');
    this.setData({ voice_open: false });
    go('/pages/bill/collect?bill_id=' + match.bill_id + '&amount_yuan=' + encodeURIComponent(match.amount_yuan) + '&from=voice');
  },
  tryVoiceMic: function () {
    const that = this;
    if (this.data.voice_engine === 'cloud_ai_reserved') {
      toast('云端 AI 为二期预留，请用键盘麦克风或输入口令');
      return;
    }
    if (isRecording()) {
      stopWechatSI();
      toast('已停止录音，正在识别…');
      return;
    }
    const started = tryStartWechatSI(this.data.voice_lang, {
      onText: function (text) {
        that.setData({ voice_text: text });
        that.parseVoice(text);
      },
      onError: function (msg) {
        toast(msg);
      }
    });
    if (!started) toast('开发者工具请输入口令或点演示芯片，真机可用键盘麦克风');
    else toast('正在听取口令，说完再点一次停止');
  },
  noop: function () {}
});
