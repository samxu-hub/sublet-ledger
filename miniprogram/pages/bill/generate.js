const db = require('../../storage/db');
const { generateMonthlyBill } = require('../../services/bill-service');
const { formatMonth, today } = require('../../utils/date');
const { yuanToFen, fenToYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');
Page({
  data: { contract_id: '', month: '', rent_yuan: '', contract: null },
  onLoad: function (q) {
    const contract = db.get('receivable_contracts', q.contract_id);
    if (!contract) return toast('找不到出租合同');
    this.setData({ contract_id: q.contract_id, month: formatMonth(today()), contract: contract, rent_yuan: fenToYuan(contract.monthly_rent_fen) });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  save: function () {
    try {
      const detail = generateMonthlyBill(this.data.contract_id, this.data.month, yuanToFen(this.data.rent_yuan));
      wx.redirectTo({ url: '/pages/bill/detail?id=' + detail.bill.id });
    } catch (e) { toast(e.message); }
  }
});
