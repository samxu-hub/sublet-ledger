const { listProperties } = require('../../services/property-service');
const meterService = require('../../services/meter-service');
const { toast, go } = require('../../utils/nav');

Page({
  data: { properties: [], property_id: '', sheet: null, drafts: {}, photos: {} },
  onLoad: function (q) {
    const properties = listProperties();
    const property_id = q.property_id || (properties[0] && properties[0].id) || '';
    this.setData({ properties: properties, property_id: property_id });
    this.loadSheet();
  },
  onShow: function () {
    const properties = listProperties();
    const property_id = this.data.property_id || (properties[0] && properties[0].id) || '';
    this.setData({ properties: properties, property_id: property_id });
    if (property_id) this.loadSheet();
  },
  pickProperty: function (e) {
    this.setData({ property_id: e.currentTarget.dataset.id, drafts: {}, photos: {} });
    this.loadSheet();
  },
  loadSheet: function () {
    if (!this.data.property_id) return;
    this.setData({ sheet: meterService.getBatchSheet(this.data.property_id) });
  },
  onReading: function (e) {
    const drafts = Object.assign({}, this.data.drafts);
    drafts[e.currentTarget.dataset.id] = e.detail.value;
    this.setData({ drafts: drafts });
  },
  takePhoto: function (e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      success: function (res) {
        const tempPath = res.tempFiles[0].tempFilePath;
        const setPhoto = function (savedPath) {
          const photos = Object.assign({}, that.data.photos);
          photos[id] = savedPath;
          that.setData({ photos: photos });
        };
        if (wx.getFileSystemManager && wx.getFileSystemManager().saveFile) {
          wx.getFileSystemManager().saveFile({
            tempFilePath: tempPath,
            success: function (saved) { setPhoto(saved.savedFilePath || tempPath); },
            fail: function () { setPhoto(tempPath); }
          });
        } else {
          setPhoto(tempPath);
        }
      }
    });
  },
  saveOne: function (e) {
    const id = e.currentTarget.dataset.id;
    const value = this.data.drafts[id];
    if (value === undefined || value === '') return toast('请填写本次读数');
    try {
      const reading = meterService.saveReading({
        meter_id: id,
        current_value: Number(value),
        photo_paths: this.data.photos[id] ? [this.data.photos[id]] : []
      });
      const drafts = Object.assign({}, this.data.drafts);
      const photos = Object.assign({}, this.data.photos);
      delete drafts[id];
      delete photos[id];
      this.setData({ drafts: drafts, photos: photos });

      const meter = (this.data.sheet.meters || []).find(function (m) { return m.id === id; });
      if (meter && meter.scope === 'public') {
        try {
          meterService.allocatePublicReading(reading.id, 'equal_occupied_rooms');
          toast('已保存并按在租房间均摊');
        } catch (allocErr) {
          toast('抄表已保存，' + (allocErr.message || '暂未分摊'));
        }
      } else {
        toast('已保存');
      }
      this.loadSheet();
    } catch (err) {
      toast(err.message);
    }
  },
  addMeter: function () { go('/pages/meter/edit?property_id=' + this.data.property_id); },
  history: function () { go('/pages/meter/history?property_id=' + this.data.property_id); }
});
