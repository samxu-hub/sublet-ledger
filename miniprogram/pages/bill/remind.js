const { buildRemindPayload } = require('../../services/bill-service');
const { toast } = require('../../utils/nav');
Page({
  data: { text: '', bill_id: '' },
  onLoad: function (q) {
    const payload = buildRemindPayload(q.bill_id);
    this.setData({ text: payload.text, bill_id: q.bill_id });
  },
  copy: function () {
    wx.setClipboardData({ data: this.data.text });
  },
  draw: function () {
    const that = this;
    const ctx = wx.createCanvasContext('billCanvas', this);
    ctx.setFillStyle('#ffffff');
    ctx.fillRect(0, 0, 600, 900);
    ctx.setFillStyle('#1f1f1f');
    ctx.setFontSize(22);
    const lines = this.data.text.split('\n');
    lines.forEach(function (line, i) {
      ctx.fillText(line, 24, 48 + i * 36);
    });
    ctx.draw(false, function () {
      wx.canvasToTempFilePath({
        canvasId: 'billCanvas',
        success: function (res) {
          wx.saveImageToPhotosAlbum({
            filePath: res.tempFilePath,
            success: function () { toast('已保存到相册'); },
            fail: function () {
              wx.previewImage({ urls: [res.tempFilePath] });
            }
          });
        },
        fail: function () { toast('生成图片失败'); }
      }, that);
    });
  }
});
