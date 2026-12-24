const { listHistory } = require('../../services/meter-service');
const { formatYuan } = require('../../utils/money');
Page({
  data: { list: [] },
  onLoad: function (q) {
    const list = listHistory(q.property_id).map(function (item) {
      return Object.assign({}, item, {
        amount_text: formatYuan(item.amount_fen),
        meter_name: item.meter ? item.meter.name : '表计',
        status_label:
          item.billing_status === 'unbilled'
            ? '未入账'
            : item.billing_status === 'billed'
              ? '已入账'
              : item.billing_status === 'allocated'
                ? '已分摊'
                : item.billing_status === 'settled_in_move_out'
                  ? '退租已结'
                  : item.billing_status
      });
    });
    this.setData({ list: list });
  }
});
