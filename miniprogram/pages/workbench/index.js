const { getWorkbench } = require('../../services/workbench-service');
const { go } = require('../../utils/nav');

Page({
  data: { vm: null },
  onShow: function () {
    this.setData({ vm: getWorkbench() });
  },
  goMeter: function () {
    const rooms = (this.data.vm && this.data.vm.rooms) || [];
    const first = rooms[0];
    if (!first || !first.property) return go('/pages/property/edit');
    go('/pages/meter/batch?property_id=' + first.property.id);
  },
  goCollect: function () {
    wx.switchTab({ url: '/pages/bill/hub' });
  },
  goRooms: function () {
    wx.pageScrollTo({ selector: '#rooms', duration: 200 });
  },
  goBackup: function () {
    go('/pages/backup/index');
  },
  openRoom: function (e) {
    go('/pages/room/detail?id=' + e.currentTarget.dataset.id);
  },
  openRent: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  },
  openPayable: function (e) {
    go('/pages/payable-bill/detail?id=' + e.currentTarget.dataset.id);
  },
  openContract: function (e) {
    go('/pages/receivable-contract/detail?id=' + e.currentTarget.dataset.id);
  }
});
