const { listReceivableBills, listPayableBills } = require('../../services/bill-service');
const { formatYuan } = require('../../utils/money');
const { go } = require('../../utils/nav');
const { listProperties } = require('../../services/property-service');

Page({
  data: { tab: 'receivable', filter: 'open', receivable: [], payable: [] },
  onLoad: function (q) { if (q.tab) this.setData({ tab: q.tab }); },
  onShow: function () { this.reload(); },
  setTab: function (e) { this.setData({ tab: e.currentTarget.dataset.v }); this.reload(); },
  setFilter: function (e) { this.setData({ filter: e.currentTarget.dataset.v }); this.reload(); },
  reload: function () {
    const filter = this.data.filter === 'all' ? null : this.data.filter === 'overdue' ? { status: 'overdue' } : null;
    let receivable = listReceivableBills(filter);
    let payable = listPayableBills(filter);
    if (this.data.filter === 'open') {
      receivable = receivable.filter(function (b) { return b.status === 'unpaid' || b.status === 'partial'; });
      payable = payable.filter(function (b) { return b.status === 'unpaid' || b.status === 'partial'; });
    }
    this.setData({
      receivable: receivable.map(function (b) { return Object.assign({}, b, { balance_text: formatYuan(b.balance_fen) }); }),
      payable: payable.map(function (b) { return Object.assign({}, b, { balance_text: formatYuan(b.balance_fen) }); })
    });
  },
  openR: function (e) { go('/pages/bill/detail?id=' + e.currentTarget.dataset.id); },
  openP: function (e) { go('/pages/payable-bill/detail?id=' + e.currentTarget.dataset.id); },
  meter: function () {
    const list = listProperties();
    if (!list.length) return go('/pages/property/edit');
    go('/pages/meter/batch?property_id=' + list[0].id);
  }
});
