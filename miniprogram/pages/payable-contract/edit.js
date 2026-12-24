const { listLandlords } = require('../../services/property-service');
const { savePayableContract } = require('../../services/contract-service');
const { yuanToFen } = require('../../utils/money');
const { today, addMonths } = require('../../utils/date');
const { toast } = require('../../utils/nav');

Page({
  data: {
    property_id: '',
    landlords: [],
    landlord_id: '',
    start_date: '',
    end_date: '',
    monthly_rent_yuan: '',
    deposit_yuan: '',
    payment_cycle: 'monthly',
    payment_day: '1'
  },
  onLoad: function (q) {
    const t = today();
    this.setData({
      property_id: q.property_id || '',
      landlords: listLandlords(),
      start_date: t,
      end_date: addMonths(t, 12)
    });
  },
  onShow: function () {
    this.setData({ landlords: listLandlords() });
  },
  onLandlordCreated: function (landlord) {
    this.setData({ landlord_id: landlord.id, landlords: listLandlords() });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  setCycle: function (e) { this.setData({ payment_cycle: e.currentTarget.dataset.v }); },
  pickLandlord: function (e) { this.setData({ landlord_id: e.currentTarget.dataset.id }); },
  addLandlord: function () { wx.navigateTo({ url: '/pages/landlord/edit' }); },
  save: function () {
    if (!this.data.landlord_id) return toast('请选择原房东');
    if (!this.data.monthly_rent_yuan) return toast('请填写月租金');
    try {
      const contract = savePayableContract({
        property_id: this.data.property_id,
        landlord_id: this.data.landlord_id,
        start_date: this.data.start_date,
        end_date: this.data.end_date,
        monthly_rent_fen: yuanToFen(this.data.monthly_rent_yuan),
        deposit_fen: yuanToFen(this.data.deposit_yuan),
        payment_cycle: this.data.payment_cycle,
        payment_day: Number(this.data.payment_day) || 1,
        status: 'active'
      });
      wx.redirectTo({ url: '/pages/payable-contract/detail?id=' + contract.id });
    } catch (e) {
      toast(e.message || '保存收房合同失败');
    }
  }
});
