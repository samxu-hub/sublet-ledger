const db = require('../../storage/db');
const { BILL_STATUS_LABEL } = require('../../domain/constants');
const { formatYuan } = require('../../utils/money');
const { go, toast } = require('../../utils/nav');
Page({
  data: { tenant: null, contracts: [], bills: [] },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    const tenant = db.get('tenants', this.id);
    if (!tenant) return toast('找不到租客');
    this.setData({
      tenant: tenant,
      contracts: db.list('receivable_contracts').filter(function (c) {
        return c.tenant_id === tenant.id;
      }).map(function (c) {
        return Object.assign({}, c, {
          status_label: c.status === 'active' ? '在租' : c.status === 'ended' ? '已退租' : c.status
        });
      }),
      bills: db.list('receivable_bills').filter(function (b) {
        return b.tenant_id === tenant.id;
      }).map(function (b) {
        return Object.assign({}, b, {
          status_label: BILL_STATUS_LABEL[b.status] || b.status,
          amount_text: formatYuan(b.total_amount_fen)
        });
      })
    });
  },
  edit: function () {
    go('/pages/tenant/edit?id=' + this.id);
  },
  openContract: function (e) {
    go('/pages/receivable-contract/detail?id=' + e.currentTarget.dataset.id);
  },
  openBill: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  }
});
