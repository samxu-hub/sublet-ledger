const db = require('../../storage/db');
const { saveLandlord } = require('../../services/property-service');
const { toast } = require('../../utils/nav');
Page({
  data: { id: '', name: '', phone: '', wechat_id: '', notes: '' },
  onLoad: function (q) {
    if (q.id) this.setData(db.get('landlords', q.id) || {});
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  save: function () {
    if (!this.data.name) return toast('请填写姓名');
    const landlord = saveLandlord(this.data);
    const pages = getCurrentPages();
    const prev = pages[pages.length - 2];
    if (prev && prev.onLandlordCreated) prev.onLandlordCreated(landlord);
    wx.navigateBack();
  }
});
