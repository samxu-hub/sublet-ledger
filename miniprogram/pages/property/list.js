const { listProperties, getRoomDetail } = require('../../services/property-service');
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
  data: {
    list: [],
    summary: { properties: 0, rooms: 0, occupied: 0, vacant: 0 }
  },
  onShow: function () {
    const list = listProperties().map(function (item) {
      return Object.assign({}, item, {
        rooms: (item.rooms || []).map(decorateRoom)
      });
    });
    const rooms = list.reduce(function (sum, p) {
      return sum + (p.rooms || []).length;
    }, 0);
    const occupied = list.reduce(function (sum, p) {
      return sum + (p.occupied_count || 0);
    }, 0);
    const vacant = list.reduce(function (sum, p) {
      return sum + (p.vacant_count || 0);
    }, 0);
    this.setData({
      list: list,
      summary: { properties: list.length, rooms: rooms, occupied: occupied, vacant: vacant }
    });
  },
  add: function () {
    go('/pages/property/edit');
  },
  open: function (e) {
    go('/pages/property/detail?id=' + e.currentTarget.dataset.id);
  },
  meter: function (e) {
    go('/pages/meter/batch?property_id=' + e.currentTarget.dataset.id);
  },
  openRoom: function (e) {
    go('/pages/room/detail?id=' + e.currentTarget.dataset.id);
  },
  checkin: function (e) {
    go('/pages/receivable-contract/edit?room_id=' + e.currentTarget.dataset.id);
  },
  landlords: function () {
    go('/pages/landlord/list');
  },
  tenants: function () {
    go('/pages/tenant/list');
  }
});
