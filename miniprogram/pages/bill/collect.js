const { collectPayment, getReceivableBillDetail } = require('../../services/bill-service');
const { yuanToFen, fenToYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');
Page({
  data: { bill_id: '', amount_yuan: '', waive_yuan: '', notes: '', balance_text: '', from_voice: false },
  onLoad: function (q) {
    this.saving = false;
    const detail = getReceivableBillDetail(q.bill_id);
    if (!detail) return toast('找不到账单');
    const bal = Math.max(0, detail.balance_fen);
    const parsedQueryAmount = q.amount_yuan !== undefined ? Number(q.amount_yuan) : NaN;
    const prefill = isFinite(parsedQueryAmount) && parsedQueryAmount > 0
      ? String(q.amount_yuan)
      : fenToYuan(bal);
    this.setData({
      bill_id: q.bill_id,
      amount_yuan: prefill,
      balance_text: fenToYuan(bal),
      from_voice: q.from === 'voice'
    });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  fillAll: function () { this.setData({ amount_yuan: this.data.balance_text, waive_yuan: '' }); },
  save: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      collectPayment({
        receivable_bill_id: this.data.bill_id,
        amount_fen: yuanToFen(this.data.amount_yuan),
        waive_amount_fen: yuanToFen(this.data.waive_yuan),
        notes: this.data.notes,
        method: 'wechat_transfer'
      });
      wx.navigateBack();
    } catch (e) {
      this.saving = false;
      toast(e.message);
    }
  }
});
