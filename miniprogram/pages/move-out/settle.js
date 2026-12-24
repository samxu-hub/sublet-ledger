const settlementService = require('../../services/settlement-service');
const { calcNetAmount, describeNet } = require('../../domain/settlement');
const { yuanToFen, fenToYuan, formatYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');

Page({
  data: { preview: null, form: {}, net_text: '', net_label: '', preview_text: '' },
  onLoad: function (q) {
    try {
      const preview = settlementService.previewSettlement(q.contract_id);
      this.setData({
        preview: preview,
        form: {
          cleaning_yuan: '0',
          damage_yuan: '0',
          penalty_yuan: '0',
          other_deduction_yuan: '0',
          other_refund_yuan: '0'
        }
      });
      this.recalc();
    } catch (e) {
      toast(e.message || '加载退租信息失败');
    }
  },
  onInput: function (e) {
    this.setData({ ['form.' + e.currentTarget.dataset.k]: e.detail.value });
    this.recalc();
  },
  buildPayload: function () {
    const d = this.data.preview.draft;
    const f = this.data.form;
    return Object.assign({}, d, {
      id: this.settlementId || undefined,
      cleaning_deduction_fen: yuanToFen(f.cleaning_yuan),
      damage_deduction_fen: yuanToFen(f.damage_yuan),
      penalty_fen: yuanToFen(f.penalty_yuan),
      other_deduction_fen: yuanToFen(f.other_deduction_yuan),
      other_refund_fen: yuanToFen(f.other_refund_yuan),
      status: 'draft'
    });
  },
  recalc: function () {
    if (!this.data.preview) return;
    const d = this.data.preview.draft;
    const payload = this.buildPayload();
    const netFen = calcNetAmount(payload);
    const net = describeNet(netFen);
    this.setData({
      net_text: formatYuan(Math.abs(netFen)),
      net_label: net.label,
      preview_text: '押金 ' + fenToYuan(d.deposit_fen) + ' · 未结租金 ' + fenToYuan(d.unpaid_rent_fen) + ' · 最后水电 ' + fenToYuan(d.final_utility_fen)
    });
  },
  next: function () {
    if (!this.data.preview) return toast('请先加载合同');
    try {
      const saved = settlementService.saveSettlement(this.buildPayload());
      this.settlementId = saved.settlement.id;
      wx.navigateTo({ url: '/pages/move-out/confirm?id=' + this.settlementId });
    } catch (e) {
      toast(e.message || '生成确认明细失败');
    }
  }
});
