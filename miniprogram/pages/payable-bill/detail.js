const { getPayableBillDetail } = require('../../services/bill-service');
const { PAYABLE_STATUS_LABEL } = require('../../domain/constants');
const { formatYuan } = require('../../utils/money');
const { go, toast } = require('../../utils/nav');
Page({
  data: { detail: null, status_label: '', amount_text: '', paid_text: '', balance_text: '' },
  onLoad: function (q) { this.id = q.id; },
  onShow: function () {
    const detail = getPayableBillDetail(this.id);
    if (!detail) return toast('找不到应付账单');
    this.setData({
      detail: detail,
      status_label: PAYABLE_STATUS_LABEL[detail.bill.status] || detail.bill.status,
      amount_text: formatYuan(detail.bill.amount_fen),
      paid_text: formatYuan(detail.bill.paid_amount_fen),
      balance_text: formatYuan(detail.balance_fen)
    });
  },
  pay: function () { go('/pages/payable-bill/pay?bill_id=' + this.id); }
});
