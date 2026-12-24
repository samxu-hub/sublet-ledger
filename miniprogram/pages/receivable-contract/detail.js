const { getReceivableContractDetail } = require('../../services/contract-service');
const { BILL_STATUS_LABEL } = require('../../domain/constants');
const { formatYuan } = require('../../utils/money');
const { go } = require('../../utils/nav');
Page({
  data: { detail: null, rent_text: '' },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    const detail = getReceivableContractDetail(this.id);
    if (detail) {
      detail.bills = (detail.bills || []).map(function (b) {
        return Object.assign({}, b, {
          status_label: BILL_STATUS_LABEL[b.status] || b.status,
          amount_text: formatYuan(b.total_amount_fen),
          type_label: b.bill_type === 'deposit' ? '押金' : '月账'
        });
      });
    }
    this.setData({
      detail: detail,
      rent_text: detail && detail.contract ? formatYuan(detail.contract.monthly_rent_fen) : ''
    });
  },
  generate: function () {
    go('/pages/bill/generate?contract_id=' + this.id);
  },
  moveout: function () {
    go('/pages/move-out/settle?contract_id=' + this.id);
  },
  openBill: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  }
});
