const db = require('../../storage/db');
const { saveRoom } = require('../../services/property-service');
const { toast } = require('../../utils/nav');

Page({
  data: { id: '', property_id: '', name: '', room_code: '', status: 'vacant' },
  onLoad: function (q) {
    if (q.id) {
      const room = db.get('rooms', q.id);
      this.setData(room);
    } else {
      this.setData({ property_id: q.property_id || '' });
    }
  },
  onInput: function (e) {
    this.setData({ [e.currentTarget.dataset.k]: e.detail.value });
  },
  save: function () {
    if (!this.data.name || !this.data.room_code) return toast('请填写房间名和编号');
    saveRoom(this.data);
    wx.navigateBack();
  }
});
