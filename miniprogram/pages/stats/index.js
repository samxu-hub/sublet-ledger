const { getPropertyStats } = require('../../services/stats-service');
const { listProperties } = require('../../services/property-service');
const { formatMonth, today } = require('../../utils/date');
const { formatYuan } = require('../../utils/money');

Page({
  data: { properties: [], property_id: '', month: formatMonth(today()), stats: null },
  onLoad: function (q) {
    const properties = listProperties();
    this.setData({
      properties: properties,
      property_id: q.property_id || (properties[0] && properties[0].id) || '',
      month: q.month || formatMonth(today())
    });
  },
  onShow: function () {
    const properties = listProperties();
    const property_id = this.data.property_id || (properties[0] && properties[0].id) || '';
    this.setData({ properties: properties, property_id: property_id });
    this.reload();
  },
  pick: function (e) { this.setData({ property_id: e.currentTarget.dataset.id }); this.reload(); },
  onMonth: function (e) { this.setData({ month: e.detail.value }); this.reload(); },
  reload: function () {
    if (!this.data.property_id) return;
    const row = getPropertyStats(this.data.property_id, this.data.month)[0];
    if (!row) return;
    this.setData({
      stats: {
        cash_in: formatYuan(row.cash.cash_in_operating_fen),
        cash_out: formatYuan(row.cash.cash_out_operating_fen),
        cash_net: formatYuan(row.cash.operating_cash_net_fen),
        deposit_in: formatYuan(row.cash.deposit_in_fen),
        deposit_out: formatYuan(row.cash.deposit_out_fen),
        income: formatYuan(row.profit.accrual_income_fen),
        landlord: formatYuan(row.profit.landlord_rent_amortized_fen),
        utility: formatYuan(row.profit.unrecovered_utility_cost_fen),
        other_payable: formatYuan(row.profit.other_payable_cost_fen),
        profit: formatYuan(row.profit.amortized_profit_fen)
      }
    });
  }
});
