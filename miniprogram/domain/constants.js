const CYCLE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12
};

const ROOM_STATUS_LABEL = {
  vacant: '空置',
  occupied: '在租',
  reserved: '预订',
  maintenance: '停用'
};

const BILL_STATUS_LABEL = {
  unpaid: '未收',
  partial: '部分已收',
  paid: '已结清',
  cancelled: '已取消'
};

const PAYABLE_STATUS_LABEL = {
  unpaid: '未付',
  partial: '部分已付',
  paid: '已付清',
  cancelled: '已取消'
};

module.exports = {
  CYCLE_MONTHS,
  ROOM_STATUS_LABEL,
  BILL_STATUS_LABEL,
  PAYABLE_STATUS_LABEL
};
