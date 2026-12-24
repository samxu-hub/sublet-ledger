const settlementService = require('../../services/settlement-service');
const { toast } = require('../../utils/nav');
Page({
  data: { detail: null },
  onLoad: function (q) {
    this.id = q.id;
    this.setData({ detail: settlementService.getSettlementDetail(q.id) });
  },
  copy: function () { wx.setClipboardData({ data: this.data.detail.confirm_text }); },
  settle: function () {
    const that = this;
    wx.showModal({
      title: '确认结清',
      content: '结清后将释放房间为空置，是否继续？',
      success: function (res) {
        if (!res.confirm) return;
        try {
          settlementService.settleAndRelease(that.id);
          toast('已结清并释放房间');
          wx.switchTab({ url: '/pages/workbench/index' });
        } catch (e) { toast(e.message); }
      }
    });
  }
});
