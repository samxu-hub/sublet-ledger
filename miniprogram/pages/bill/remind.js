const db = require('../../storage/db');
const { buildRemindPayload } = require('../../services/bill-service');
const { fenToYuan, formatYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');
Page({
  data: { text: '', bill_id: '', detail: null, balance_text: '' },
  onLoad: function (q) {
    try {
      const payload = buildRemindPayload(q.bill_id);
      this.setData({
        text: payload.text,
        bill_id: q.bill_id,
        detail: payload.detail,
        balance_text: formatYuan(payload.detail.balance_fen)
      });
    } catch (e) {
      toast(e.message || '找不到账单');
    }
  },
  copy: function () {
    wx.setClipboardData({ data: this.data.text });
  },
  draw: function () {
    if (!this.data.detail || !this.data.detail.bill) return toast('找不到账单');
    const that = this;
    const detail = this.data.detail || {};
    const bill = detail.bill || {};
    const items = (detail.items || []).slice(0, 10);
    const settings = db.list('app_settings')[0] || {};
    const footerText = settings.remind_footer_text || '请核对后转账，谢谢。';
    const ctx = wx.createCanvasContext('billCanvas', this);
    ctx.setFillStyle('#F4F6F9');
    ctx.fillRect(0, 0, 600, 900);
    ctx.setFillStyle('#1677FF');
    ctx.fillRect(0, 0, 600, 180);
    ctx.setFillStyle('#FFFFFF');
    ctx.setFontSize(22);
    ctx.fillText('二房东账本 · 收租账单', 36, 56);
    ctx.setFontSize(36);
    ctx.fillText((detail.property && detail.property.name) || '', 36, 108);
    ctx.setFontSize(22);
    ctx.fillText(((detail.room && detail.room.name) || '') + '  ' + ((detail.tenant && detail.tenant.name) || ''), 36, 148);

    ctx.setFillStyle('#FFFFFF');
    ctx.fillRect(24, 204, 552, 660);
    ctx.setFillStyle('#8C95A6');
    ctx.setFontSize(20);
    ctx.fillText('账期 ' + (bill.bill_month || '') + '    应收日 ' + (bill.due_date || ''), 48, 244);

    let y = 292;
    const rowStep = items.length > 7 ? 32 : 40;
    items.forEach(function (item) {
      ctx.setFillStyle('#1F2329');
      ctx.setFontSize(items.length > 7 ? 20 : 22);
      ctx.fillText(item.title || '', 48, y);
      const amount = (item.item_type === 'discount' ? '-' : '') + fenToYuan(item.amount_fen);
      ctx.fillText(amount, 430, y);
      y += rowStep;
    });

    ctx.setStrokeStyle('#E6EAF0');
    ctx.beginPath();
    ctx.moveTo(48, y);
    ctx.lineTo(552, y);
    ctx.stroke();
    y += 44;
    ctx.setFillStyle('#5B6472');
    ctx.setFontSize(22);
    ctx.fillText('合计', 48, y);
    ctx.fillText(fenToYuan(bill.total_amount_fen), 430, y);
    y += 38;
    ctx.fillText('已收', 48, y);
    ctx.fillText(fenToYuan(bill.paid_amount_fen), 430, y);
    y += 52;
    ctx.setFillStyle('#1677FF');
    ctx.setFontSize(28);
    ctx.fillText('未收', 48, y);
    ctx.setFontSize(36);
    ctx.fillText(fenToYuan(detail.balance_fen), 400, y);

    ctx.setFillStyle('#8C95A6');
    ctx.setFontSize(18);
    ctx.fillText(footerText, 48, Math.min(846, Math.max(y + 48, 820)));

    ctx.draw(false, function () {
      wx.canvasToTempFilePath({
        canvasId: 'billCanvas',
        success: function (res) {
          wx.saveImageToPhotosAlbum({
            filePath: res.tempFilePath,
            success: function () {
              toast('已保存到相册');
            },
            fail: function () {
              wx.previewImage({ urls: [res.tempFilePath] });
            }
          });
        },
        fail: function () {
          toast('生成图片失败');
        }
      }, that);
    });
  }
});
