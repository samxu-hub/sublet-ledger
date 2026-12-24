const db = require('../../storage/db');
const { go, toast } = require('../../utils/nav');
Page({
  data: { landlord: null, contracts: [] },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    const landlord = db.get('landlords', this.id);
    if (!landlord) return toast('找不到原房东');
    const contracts = db.list('payable_contracts').filter(function (c) {
      return c.landlord_id === landlord.id;
    }).map(function (c) {
      return Object.assign({}, c, {
        status_label: c.status === 'active' ? '生效中' : c.status === 'ended' ? '已结束' : c.status
      });
    });
    this.setData({ landlord: landlord, contracts: contracts });
  },
  edit: function () {
    go('/pages/landlord/edit?id=' + this.id);
  },
  open: function (e) {
    go('/pages/payable-contract/detail?id=' + e.currentTarget.dataset.id);
  }
});
