const { getRoomDetail } = require('../../services/property-service');
const { go } = require('../../utils/nav');

Page({
  data: { detail: null },
  onLoad: function (q) { this.id = q.id; },
  onShow: function () { this.setData({ detail: getRoomDetail(this.id) }); },
  checkin: function () {
    go('/pages/receivable-contract/edit?room_id=' + this.id);
  },
  contract: function () {
    go('/pages/receivable-contract/detail?id=' + this.data.detail.contract.id);
  },
  bill: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  },
  meter: function () {
    go('/pages/meter/batch?property_id=' + this.data.detail.property.id);
  },
  moveout: function () {
    go('/pages/move-out/settle?contract_id=' + this.data.detail.contract.id);
  },
  edit: function () {
    go('/pages/room/edit?id=' + this.id);
  }
});
