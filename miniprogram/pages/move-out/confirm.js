const settlementService = require('../../services/settlement-service');
const { formatYuan } = require('../../utils/money');
const { toast } = require('../../utils/nav');
Page({
  data: { detail: null, refund_lines: [], charge_lines: [], net_text: '', net_label: '', net_type: '' },
  onLoad: function (q) {
    this.saving = false;
    this.id = q.id;
    const detail = settlementService.getSettlementDetail(q.id);
    const items = (detail && detail.items) || [];
    this.setData({
      detail: detail,
      refund_lines: items
        .filter(function (i) { return i.direction === 'refund_to_tenant'; })
        .map(function (i) { return { title: i.title, amount: formatYuan(i.amount_fen) }; }),
      charge_lines: items
        .filter(function (i) { return i.direction !== 'refund_to_tenant'; })
        .map(function (i) { return { title: i.title, amount: formatYuan(i.amount_fen) }; }),
      net_text: detail ? formatYuan(Math.abs(detail.settlement.net_amount_fen || 0)) : '',
      net_label: detail && detail.net ? detail.net.label : '',
      net_type: detail && detail.net ? detail.net.type : ''
    });
  },
  copy: function () {
    if (!this.data.detail) return;
    wx.setClipboardData({ data: this.data.detail.confirm_text });
  },
  settle: function () {
    if (this.saving) return;
    const that = this;
    wx.showModal({
      title: '确认结清',
      content: '结清后将释放房间为空置，是否继续？',
      success: function (res) {
        if (!res.confirm || that.saving) return;
        that.saving = true;
        try {
          settlementService.settleAndRelease(that.id);
          toast('已结清并释放房间');
          wx.switchTab({ url: '/pages/workbench/index' });
        } catch (e) {
          that.saving = false;
          toast(e.message);
        }
      }
    });
  }
});
