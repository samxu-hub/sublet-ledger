const { getReceivableBillDetail } = require('../../services/bill-service');
const { BILL_STATUS_LABEL } = require('../../domain/constants');
const { formatYuan, fenToYuan } = require('../../utils/money');
const { go, toast } = require('../../utils/nav');
Page({
  data: { detail: null, status_label: '', total_text: '', paid_text: '', balance_text: '' },
  onLoad: function (q) { this.id = q.id; },
  onShow: function () {
    const detail = getReceivableBillDetail(this.id);
    if (!detail) return toast('找不到账单');
    detail.items = detail.items.map(function (i) {
      return Object.assign({}, i, { amount_text: (i.item_type === 'discount' ? '-' : '') + fenToYuan(i.amount_fen) });
    });
    detail.payments = detail.payments.map(function (p) {
      return Object.assign({}, p, {
        amount_text: fenToYuan(p.amount_fen),
        waive_text: p.waive_amount_fen > 0 ? '（抹零 ' + fenToYuan(p.waive_amount_fen) + ' 元）' : ''
      });
    });
    this.setData({
      detail: detail,
      status_label: BILL_STATUS_LABEL[detail.bill.status] || detail.bill.status,
      total_text: formatYuan(detail.bill.total_amount_fen),
      paid_text: formatYuan(detail.bill.paid_amount_fen),
      balance_text: formatYuan(detail.balance_fen)
    });
  },
  collect: function () { go('/pages/bill/collect?bill_id=' + this.id); },
  remind: function () { go('/pages/bill/remind?bill_id=' + this.id); }
});
