const { payPayable, getPayableBillDetail } = require('../../services/bill-service');
const { yuanToFen, fenToYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');
Page({
  data: { bill_id: '', amount_yuan: '', notes: '', balance_text: '' },
  onLoad: function (q) {
    this.saving = false;
    const detail = getPayableBillDetail(q.bill_id);
    if (!detail) return toast('找不到应付账单');
    const bal = Math.max(0, detail.balance_fen);
    this.setData({ bill_id: q.bill_id, amount_yuan: fenToYuan(bal), balance_text: fenToYuan(bal) });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  fillAll: function () { this.setData({ amount_yuan: this.data.balance_text }); },
  save: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      payPayable({ payable_bill_id: this.data.bill_id, amount_fen: yuanToFen(this.data.amount_yuan), notes: this.data.notes });
      wx.navigateBack();
    } catch (e) {
      this.saving = false;
      toast(e.message);
    }
  }
});
