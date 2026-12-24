const { go, toast } = require('../../../utils/nav');
const { formatYuan } = require('../../../utils/money');
const { copyText } = require('../../../utils/pageKit');
const insights = require('../../../services/insights-service');
const aiService = require('../../../services/aiService');
const { generateReminderCopyLocal } = require('../../../domain/ai/templates');

const TONES = [
  { id: 'gentle', label: '温和提醒' },
  { id: 'formal', label: '正式催缴' },
  { id: 'renewal', label: '续约沟通' }
];

Page({
  data: {
    tab: 'dunning',
    tones: TONES,
    tone: 'gentle',
    bills: [],
    total_text: '',
    polishing_id: '',
    cloud_enabled: false,
    health: null,
    alerts: [],
    comment: '',
    comment_badge: '',
    comment_busy: false
  },
  onLoad: function (q) {
    if (q && q.tab) this.setData({ tab: q.tab });
  },
  onShow: function () {
    this.setData({ cloud_enabled: aiService.getAiConfig().enabled });
    this.reload();
  },
  reload: function () {
    const tone = this.data.tone;
    const rows = insights.listDunningBills(7);
    this.raw = {};
    const that = this;
    const bills = rows.map(function (b) {
      that.raw[b.id] = b;
      return {
        id: b.id,
        room_label: b.room_label,
        tenant_name: b.tenant_name,
        bill_month: b.bill_month,
        due_text: b.due_text,
        overdue: b.overdue,
        amount_text: formatYuan(b.balance_fen),
        reminded: b.last_reminded_at ? String(b.last_reminded_at).slice(0, 10) : '',
        copy: generateReminderCopyLocal(b, tone),
        badge: aiService.BADGE.local
      };
    });
    const h = insights.getHealth();
    this.summary = h;
    this.setData({
      bills: bills,
      total_text: formatYuan(rows.reduce(function (s, b) { return s + b.balance_fen; }, 0)),
      alerts: insights.getUtilityAnomalies(),
      comment: h.comments.join('\n'),
      comment_badge: aiService.BADGE.local,
      health: {
        score: h.score,
        level: h.level,
        occupancy: h.occupancy_rate + '%',
        occupancy_detail: h.occupied_rooms + '/' + h.total_rooms + ' 间在租',
        collection: h.collection_rate + '%',
        receivable: formatYuan(h.total_receivable_fen),
        outstanding: formatYuan(h.outstanding_fen),
        payable: formatYuan(h.total_payable_fen),
        misc: formatYuan(h.misc_expense_fen),
        net: formatYuan(h.true_net_profit_fen),
        incoming: formatYuan(h.incoming_30d_fen),
        upcoming: formatYuan(h.upcoming_payable_fen),
        coverage: h.cash_coverage_pct === null ? '未来 30 天没有待付' : h.cash_coverage_pct + '%',
        short: h.cash_coverage_pct !== null && h.cash_coverage_pct < 100,
        top: h.top_property ? h.top_property.name + ' ' + formatYuan(h.top_property.profit_fen) : '',
        bottom: h.bottom_property ? h.bottom_property.name + ' ' + formatYuan(h.bottom_property.profit_fen) : ''
      }
    });
  },
  setTab: function (e) { this.setData({ tab: e.currentTarget.dataset.v }); },
  setTone: function (e) {
    this.setData({ tone: e.currentTarget.dataset.id });
    this.reload();
  },
  copyOne: function (e) {
    const that = this;
    const id = e.currentTarget.dataset.id;
    const row = this.data.bills.filter(function (b) { return b.id === id; })[0];
    if (!row) return;
    copyText(row.copy, function () {
      insights.markReminded(id);
      that.setData({ bills: that.data.bills.map(function (b) { return b.id === id ? Object.assign({}, b, { reminded: '刚刚' }) : b; }) });
    });
  },
  polish: function (e) {
    const that = this;
    const id = e.currentTarget.dataset.id;
    const bill = this.raw[id];
    const tone = this.data.tone;
    if (this.data.polishing_id || !bill) return;
    this.setData({ polishing_id: id });
    aiService.generateReminder(bill, tone).then(function (res) {
      that.setData({ polishing_id: '' });
      if (tone !== that.data.tone) return;
      that.setData({ bills: that.data.bills.map(function (b) { return b.id === id ? Object.assign({}, b, { copy: res.text, badge: res.badge }) : b; }) });
      if (res.source === 'local') toast(aiService.explain(res.fallback_reason));
    }).catch(function () { that.setData({ polishing_id: '' }); });
  },
  openBill: function (e) { go('/pages/bill/detail?id=' + e.currentTarget.dataset.id); },
  aiComment: function () {
    const that = this;
    if (this.data.comment_busy || !this.summary) return;
    this.setData({ comment_busy: true });
    aiService.commentHealth(this.summary).then(function (res) {
      that.setData({ comment_busy: false, comment: res.text, comment_badge: res.badge });
      if (res.source === 'local') toast(aiService.explain(res.fallback_reason));
    }).catch(function () { that.setData({ comment_busy: false }); });
  }
});
