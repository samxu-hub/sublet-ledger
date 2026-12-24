const { getPropertyDetail } = require('../../services/property-service');
const { go } = require('../../utils/nav');

Page({
  data: { detail: null },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    this.setData({ detail: getPropertyDetail(this.id) });
  },
  edit: function () {
    go('/pages/property/edit?id=' + this.id);
  },
  addRoom: function () {
    go('/pages/room/edit?property_id=' + this.id);
  },
  openRoom: function (e) {
    go('/pages/room/detail?id=' + e.currentTarget.dataset.id);
  },
  meter: function () {
    go('/pages/meter/batch?property_id=' + this.id);
  },
  payable: function () {
    const c = this.data.detail.payable_contract;
    if (c) go('/pages/payable-contract/detail?id=' + c.id);
    else go('/pages/payable-contract/edit?property_id=' + this.id);
  },
  stats: function () {
    go('/pages/stats/index?property_id=' + this.id);
  }
});
