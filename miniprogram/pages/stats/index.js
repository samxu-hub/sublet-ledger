const { getPropertyStats } = require('../../services/stats-service');
const { listProperties } = require('../../services/property-service');
const { formatMonth, today, addMonths } = require('../../utils/date');
const { formatYuan } = require('../../utils/money');

function barPct(value, max) {
  const n = Math.abs(Number(value) || 0);
  if (!max) return 0;
  return Math.max(6, Math.round((n / max) * 100));
}

function roiText(netFen, costFen) {
  if (!(Number(costFen) > 0)) return '—';
  return (Math.round((Number(netFen) / Number(costFen)) * 1000) / 10) + '%';
}

function decorateRow(row) {
  const income = Number(row.profit.accrual_income_fen) || 0;
  const expense =
    (Number(row.profit.landlord_rent_amortized_fen) || 0) +
    (Number(row.profit.unrecovered_utility_cost_fen) || 0) +
    (Number(row.profit.other_payable_cost_fen) || 0) +
    (Number(row.profit.misc_expense_fen) || 0);
  const max = Math.max(income, expense, 1);
  return {
    property_id: row.property.id,
    property_name: row.property.name,
    cash_in: formatYuan(row.cash.cash_in_operating_fen),
    cash_out: formatYuan(row.cash.cash_out_operating_fen),
    cash_net: formatYuan(row.cash.operating_cash_net_fen),
    deposit_in: formatYuan(row.cash.deposit_in_fen),
    deposit_out: formatYuan(row.cash.deposit_out_fen),
    income: formatYuan(row.profit.accrual_income_fen),
    landlord: formatYuan(row.profit.landlord_rent_amortized_fen),
    utility: formatYuan(row.profit.unrecovered_utility_cost_fen),
    other_payable: formatYuan(row.profit.other_payable_cost_fen),
    expense_total: formatYuan(expense),
    profit: formatYuan(row.profit.amortized_profit_fen),
    misc: formatYuan(row.profit.misc_expense_fen),
    true_net: formatYuan(row.profit.true_net_profit_fen),
    roi: roiText(row.profit.true_net_profit_fen, row.profit.total_cost_fen),
    cash_after_misc: formatYuan(row.cash.cash_net_after_misc_fen),
    income_pct: barPct(income, max),
    expense_pct: barPct(expense, max)
  };
}

Page({
  data: {
    properties: [],
    property_id: '',
    month: formatMonth(today()),
    stats: null,
    cards: []
  },
  onLoad: function (q) {
    const properties = listProperties();
    this.setData({
      properties: properties,
      property_id: q.property_id || '',
      month: q.month || formatMonth(today())
    });
  },
  onShow: function () {
    const properties = listProperties();
    this.setData({ properties: properties });
    this.reload();
  },
  pick: function (e) {
    this.setData({ property_id: e.currentTarget.dataset.id || '' });
    this.reload();
  },
  onMonth: function (e) {
    this.setData({ month: e.detail.value });
    this.reload();
  },
  prevMonth: function () {
    const base = /^\d{4}-\d{2}$/.test(this.data.month) ? this.data.month : formatMonth(today());
    this.setData({ month: formatMonth(addMonths(base + '-01', -1)) });
    this.reload();
  },
  nextMonth: function () {
    const base = /^\d{4}-\d{2}$/.test(this.data.month) ? this.data.month : formatMonth(today());
    this.setData({ month: formatMonth(addMonths(base + '-01', 1)) });
    this.reload();
  },
  goExpense: function () {
    wx.navigateTo({ url: '/pages/expense/list/index?month=' + this.data.month + '&property_id=' + (this.data.property_id || '') });
  },
  reload: function () {
    const source = getPropertyStats(this.data.property_id || '', this.data.month);
    const rows = source.map(decorateRow);
    let stats = rows[0] || null;
    if (!this.data.property_id && source.length) {
      const sum = source.reduce(
        function (acc, row) {
          acc.cash_in += Number(row.cash.cash_in_operating_fen) || 0;
          acc.cash_out += Number(row.cash.cash_out_operating_fen) || 0;
          acc.cash_net += Number(row.cash.operating_cash_net_fen) || 0;
          acc.deposit_in += Number(row.cash.deposit_in_fen) || 0;
          acc.deposit_out += Number(row.cash.deposit_out_fen) || 0;
          acc.income += Number(row.profit.accrual_income_fen) || 0;
          acc.landlord += Number(row.profit.landlord_rent_amortized_fen) || 0;
          acc.utility += Number(row.profit.unrecovered_utility_cost_fen) || 0;
          acc.other_payable += Number(row.profit.other_payable_cost_fen) || 0;
          acc.profit += Number(row.profit.amortized_profit_fen) || 0;
          acc.misc += Number(row.profit.misc_expense_fen) || 0;
          acc.true_net += Number(row.profit.true_net_profit_fen) || 0;
          acc.total_cost += Number(row.profit.total_cost_fen) || 0;
          return acc;
        },
        { cash_in: 0, cash_out: 0, cash_net: 0, deposit_in: 0, deposit_out: 0, income: 0, landlord: 0, utility: 0, other_payable: 0, profit: 0, misc: 0, true_net: 0, total_cost: 0 }
      );
      stats = {
        cash_in: formatYuan(sum.cash_in),
        cash_out: formatYuan(sum.cash_out),
        cash_net: formatYuan(sum.cash_net),
        deposit_in: formatYuan(sum.deposit_in),
        deposit_out: formatYuan(sum.deposit_out),
        income: formatYuan(sum.income),
        landlord: formatYuan(sum.landlord),
        utility: formatYuan(sum.utility),
        other_payable: formatYuan(sum.other_payable),
        profit: formatYuan(sum.profit),
        misc: formatYuan(sum.misc),
        true_net: formatYuan(sum.true_net),
        roi: roiText(sum.true_net, sum.total_cost),
        cash_after_misc: formatYuan(sum.cash_net - sum.misc)
      };
    }
    this.setData({
      cards: rows,
      stats: stats
    });
  }
});
