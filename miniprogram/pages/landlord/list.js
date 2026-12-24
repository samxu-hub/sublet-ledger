const { listLandlords } = require('../../services/property-service');
const { go } = require('../../utils/nav');
Page({
  data: { list: [] },
  onShow: function () { this.setData({ list: listLandlords() }); },
  add: function () { go('/pages/landlord/edit'); },
  open: function (e) { go('/pages/landlord/detail?id=' + e.currentTarget.dataset.id); }
});
