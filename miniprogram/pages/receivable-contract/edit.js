const db = require('../../storage/db');
const { listTenants } = require('../../services/property-service');
const { saveReceivableContract } = require('../../services/contract-service');
const { yuanToFen } = require('../../utils/money');
const { today, addMonths } = require('../../utils/date');
const { toast, go } = require('../../utils/nav');

Page({
  data: {
    room_id: '',
    property_id: '',
    tenants: [],
    tenant_id: '',
    start_date: '',
    end_date: '',
    monthly_rent_yuan: '',
    deposit_yuan: '',
    payment_day: '1',
    fee_name: '网费',
    fee_yuan: ''
  },
  onLoad: function (q) {
    const room = db.get('rooms', q.room_id);
    if (!room) return toast('找不到房间');
    const t = today();
    this.setData({
      room_id: q.room_id,
      property_id: room.property_id,
      tenants: listTenants(),
      start_date: t,
      end_date: addMonths(t, 12)
    });
  },
  onShow: function () { this.setData({ tenants: listTenants() }); },
  onTenantCreated: function (tenant) { this.setData({ tenant_id: tenant.id, tenants: listTenants() }); },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  pickTenant: function (e) { this.setData({ tenant_id: e.currentTarget.dataset.id }); },
  addTenant: function () { go('/pages/tenant/edit'); },
  save: function () {
    if (!this.data.tenant_id) return toast('请选择租客');
    if (!this.data.monthly_rent_yuan) return toast('请填写月租');
    const fees = [];
    if (this.data.fee_yuan) fees.push({ name: this.data.fee_name || '杂费', amount_fen: yuanToFen(this.data.fee_yuan) });
    try {
      const contract = saveReceivableContract({
        property_id: this.data.property_id,
        room_id: this.data.room_id,
        tenant_id: this.data.tenant_id,
        start_date: this.data.start_date,
        end_date: this.data.end_date,
        monthly_rent_fen: yuanToFen(this.data.monthly_rent_yuan),
        deposit_fen: yuanToFen(this.data.deposit_yuan),
        payment_day: Number(this.data.payment_day) || 1,
        utility_settle_mode: 'meter_plus_share',
        status: 'active',
        fixed_fees: fees
      });
      wx.redirectTo({ url: '/pages/receivable-contract/detail?id=' + contract.id });
    } catch (e) {
      toast(e.message || '保存合同失败');
    }
  }
});
