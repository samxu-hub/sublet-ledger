const { getPropertyDetail } = require('../../services/property-service');
const { saveMeter } = require('../../services/meter-service');
const { toast } = require('../../utils/nav');
Page({
  data: { property_id: '', rooms: [], room_id: '', name: '', meter_type: 'electricity', scope: 'room', unit_price_yuan: '0.6', last_reading_value: '0' },
  onLoad: function (q) {
    const detail = getPropertyDetail(q.property_id);
    this.setData({ property_id: q.property_id, rooms: detail ? detail.rooms : [], room_id: detail && detail.rooms[0] ? detail.rooms[0].id : '' });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  setType: function (e) { this.setData({ meter_type: e.currentTarget.dataset.v }); },
  setScope: function (e) { this.setData({ scope: e.currentTarget.dataset.v }); },
  pickRoom: function (e) { this.setData({ room_id: e.currentTarget.dataset.id }); },
  save: function () {
    if (!this.data.name) return toast('请填写表计名称');
    try {
      saveMeter(this.data);
      wx.navigateBack();
    } catch (e) {
      toast(e.message || '保存失败');
    }
  }
});
