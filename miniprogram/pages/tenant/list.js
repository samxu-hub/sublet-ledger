const { listTenants } = require('../../services/property-service');
const { go } = require('../../utils/nav');
Page({
  data: { list: [] },
  onShow: function () { this.setData({ list: listTenants() }); },
  add: function () { go('/pages/tenant/edit'); },
  open: function (e) { go('/pages/tenant/detail?id=' + e.currentTarget.dataset.id); }
});
