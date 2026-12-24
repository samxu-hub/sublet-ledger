const db = require('../../storage/db');
const { saveTenant } = require('../../services/property-service');
const { toast } = require('../../utils/nav');
Page({
  data: { id: '', name: '', phone: '', wechat_id: '', emergency_contact_name: '', emergency_contact_phone: '' },
  onLoad: function (q) { if (q.id) this.setData(db.get('tenants', q.id) || {}); },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  save: function () {
    if (!this.data.name) return toast('请填写姓名');
    const tenant = saveTenant(this.data);
    const pages = getCurrentPages();
    const prev = pages[pages.length - 2];
    if (prev && prev.onTenantCreated) prev.onTenantCreated(tenant);
    wx.navigateBack();
  }
});
