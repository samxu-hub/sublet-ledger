const { getPayableContractDetail } = require('../../services/contract-service');
const { PAYABLE_STATUS_LABEL } = require('../../domain/constants');
const { formatYuan } = require('../../utils/money');
const { go } = require('../../utils/nav');
Page({
  data: { detail: null },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    const detail = getPayableContractDetail(this.id);
    if (detail) {
      detail.bills = detail.bills.map(function (b) {
        return Object.assign({}, b, {
          amount_text: formatYuan(b.amount_fen),
          status_label: PAYABLE_STATUS_LABEL[b.status] || b.status
        });
      });
    }
    this.setData({ detail: detail });
  },
  openBill: function (e) {
    go('/pages/payable-bill/detail?id=' + e.currentTarget.dataset.id);
  }
});
