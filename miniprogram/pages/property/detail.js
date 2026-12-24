const { getPropertyDetail, getRoomDetail } = require('../../services/property-service');
const { formatYuan } = require('../../utils/money');
const { BILL_STATUS_LABEL } = require('../../domain/constants');
const { formatMonth, today } = require('../../utils/date');
const { go } = require('../../utils/nav');

function decorateRoom(room) {
  const detail = getRoomDetail(room.id) || {};
  const month = formatMonth(today());
  const bills = detail.bills || [];
  const contractId = detail.contract ? detail.contract.id : '';
  const monthBill =
    contractId
      ? bills.find(function (b) {
          return (
            b.receivable_contract_id === contractId &&
            b.bill_month === month &&
            b.bill_type === 'monthly' &&
            b.status !== 'cancelled'
          );
        }) || null
      : null;
  const overdue = room.status === 'occupied' && monthBill && monthBill.status !== 'paid' && monthBill.due_date && monthBill.due_date < today();
  let tone = room.status === 'occupied' ? 'occupied' : 'vacant';
  if (overdue) tone = 'overdue';
  else if (room.status === 'occupied' && monthBill && monthBill.status !== 'paid') tone = 'due';
  return Object.assign({}, room, {
    tenant_name: detail.tenant ? detail.tenant.name : '',
    rent_text: detail.contract ? formatYuan(detail.contract.monthly_rent_fen) : '',
    bill_label: monthBill ? BILL_STATUS_LABEL[monthBill.status] || monthBill.status : '未出账',
    tone: tone
  });
}

Page({
  data: { detail: null },
  onLoad: function (q) {
    this.id = q.id;
  },
  onShow: function () {
    const detail = getPropertyDetail(this.id);
    if (detail) {
      detail.rooms = (detail.rooms || []).map(decorateRoom);
    }
    this.setData({ detail: detail });
  },
  edit: function () {
    go('/pages/property/edit?id=' + this.id);
  },
  addRoom: function () {
    go('/pages/room/edit?property_id=' + this.id);
  },
  openRoom: function (e) {
    go('/pages/room/detail?id=' + e.currentTarget.dataset.id);
  },
  checkin: function (e) {
    go('/pages/receivable-contract/edit?room_id=' + e.currentTarget.dataset.id);
  },
  meter: function () {
    go('/pages/meter/batch?property_id=' + this.id);
  },
  payable: function () {
    const c = this.data.detail.payable_contract;
    if (c) go('/pages/payable-contract/detail?id=' + c.id);
    else go('/pages/payable-contract/edit?property_id=' + this.id);
  },
  stats: function () {
    go('/pages/stats/index?property_id=' + this.id);
  }
});
