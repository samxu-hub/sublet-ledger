const { saveProperty, getPropertyDetail } = require('../../services/property-service');
const { toast } = require('../../utils/nav');

Page({
  data: {
    id: '',
    name: '',
    address: '',
    layout: '',
    rent_mode: 'whole',
    notes: ''
  },
  onLoad: function (q) {
    if (!q.id) return;
    const detail = getPropertyDetail(q.id);
    if (!detail) return;
    this.setData({
      id: detail.property.id,
      name: detail.property.name,
      address: detail.property.address,
      layout: detail.property.layout,
      rent_mode: detail.property.rent_mode,
      notes: detail.property.notes
    });
  },
  onInput: function (e) {
    this.setData({ [e.currentTarget.dataset.k]: e.detail.value });
  },
  setMode: function (e) {
    this.setData({ rent_mode: e.currentTarget.dataset.v });
  },
  save: function () {
    if (!this.data.name) return toast('请填写房源名称');
    const detail = saveProperty(this.data);
    wx.redirectTo({ url: '/pages/property/detail?id=' + detail.property.id });
  }
});
