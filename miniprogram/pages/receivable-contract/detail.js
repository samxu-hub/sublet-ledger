const { getReceivableContractDetail } = require('../../services/contract-service');
const { go } = require('../../utils/nav');
Page({
  data: { detail: null },
  onLoad: function (q) { this.id = q.id; },
  onShow: function () { this.setData({ detail: getReceivableContractDetail(this.id) }); },
  generate: function () { go('/pages/bill/generate?contract_id=' + this.id); },
  moveout: function () { go('/pages/move-out/settle?contract_id=' + this.id); },
  openBill: function (e) { go('/pages/bill/detail?id=' + e.currentTarget.dataset.id); }
});
