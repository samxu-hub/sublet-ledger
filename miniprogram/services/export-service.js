const db = require('../storage/db');
const { toCsv } = require('../utils/csv');
const { fenToYuan } = require('../utils/money');

function exportCollectionCsv(name, headers, mapper) {
  const rows = db.list(name).map(mapper);
  return toCsv(headers, rows);
}

function exportAllCsv() {
  return {
    properties: exportCollectionCsv(
      'properties',
      ['名称', '地址', '出租方式', '状态'],
      function (p) {
        return { 名称: p.name, 地址: p.address, 出租方式: p.rent_mode === 'whole' ? '整租' : '合租', 状态: p.status };
      }
    ),
    rooms: exportCollectionCsv(
      'rooms',
      ['房源ID', '房间', '编号', '状态'],
      function (r) {
        return { 房源ID: r.property_id, 房间: r.name, 编号: r.room_code, 状态: r.status };
      }
    ),
    receivable_bills: exportCollectionCsv(
      'receivable_bills',
      ['账期', '类型', '应收元', '已收元', '状态', '应收日'],
      function (b) {
        return {
          账期: b.bill_month,
          类型: b.bill_type,
          应收元: fenToYuan(b.total_amount_fen),
          已收元: fenToYuan(b.paid_amount_fen),
          状态: b.status,
          应收日: b.due_date
        };
      }
    ),
    payable_bills: exportCollectionCsv(
      'payable_bills',
      ['类型', '应付元', '已付元', '状态', '应付日'],
      function (b) {
        return {
          类型: b.bill_type,
          应付元: fenToYuan(b.amount_fen),
          已付元: fenToYuan(b.paid_amount_fen),
          状态: b.status,
          应付日: b.due_date
        };
      }
    )
  };
}

module.exports = {
  exportAllCsv
};
