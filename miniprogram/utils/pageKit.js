// v0.7.0 新页面共用的小工具：复制、房间下拉、确认框。
const { listProperties } = require('../services/property-service');
const { toast } = require('./nav');

function copyText(text, done) {
  if (!text) return toast('还没有可复制的内容');
  wx.setClipboardData({
    data: String(text),
    success: function () {
      toast('已复制，去微信粘贴');
      if (done) done();
    },
    fail: function () { toast('复制失败，请长按文字手动复制'); }
  });
}

/** 房源 + 房间合成一个下拉。options.roomsOnly 时不出现「整套房源」选项。 */
function buildPlaceOptions(options) {
  const o = options || {};
  const list = o.placeholder ? [{ label: o.placeholder, property_id: '', room_id: '' }] : [];
  listProperties().forEach(function (p) {
    if (!o.roomsOnly) list.push({ label: p.name + '（整套/不分房间）', property_id: p.id, room_id: '' });
    p.rooms.forEach(function (r) {
      if (!o.roomsOnly && r.is_whole_unit_default) return;
      list.push({ label: p.name + ' · ' + r.name, property_id: p.id, room_id: r.id });
    });
  });
  return list;
}

function placeIndex(list, propertyId, roomId) {
  let idx = list.findIndex(function (x) { return x.property_id === (propertyId || '') && x.room_id === (roomId || ''); });
  if (idx < 0) idx = list.findIndex(function (x) { return x.property_id === propertyId; });
  return idx < 0 ? 0 : idx;
}

function confirmBox(content, onOk) {
  wx.showModal({ title: '请确认', content: content, success: function (res) { if (res.confirm) onOk(); } });
}

module.exports = { copyText, buildPlaceOptions, placeIndex, confirmBox };
