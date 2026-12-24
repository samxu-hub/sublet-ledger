const { listProperties } = require('../../services/property-service');
const { go } = require('../../utils/nav');

Page({
  data: { list: [] },
  onShow: function () {
    this.setData({ list: listProperties() });
  },
  add: function () {
    go('/pages/property/edit');
  },
  open: function (e) {
    go('/pages/property/detail?id=' + e.currentTarget.dataset.id);
  },
  landlords: function () {
    go('/pages/landlord/list');
  },
  tenants: function () {
    go('/pages/tenant/list');
  }
});
