const { toast } = require('../../../utils/nav');
const { today, addDays, addMonths } = require('../../../utils/date');
const { yuanToFen, fenToYuan } = require('../../../utils/money');
const { copyText, buildPlaceOptions, placeIndex, confirmBox } = require('../../../utils/pageKit');
const { choosePhotos } = require('../../../utils/localPhoto');
const db = require('../../../storage/db');
const ops = require('../../../services/ops-service');
const { previewSettlement } = require('../../../services/settlement-service');
const { generateContractTextLocal } = require('../../../domain/ai/templates');

const TEMPLATES = [
  { id: 'standard_lease', label: '整租合同' },
  { id: 'shared_lease', label: '合租协议' },
  { id: 'renewal', label: '续租协议' },
  { id: 'moveout_settlement', label: '退房结算' }
];
const TYPE_LABEL = { move_in: '入住验房', move_out: '退房验房' };
const DEDUCTIONS = [
  ['unpaid_rent_fen', '未结租金'],
  ['unpaid_bill_fen', '未结账单'],
  ['final_utility_fen', '退租水电'],
  ['cleaning_deduction_fen', '卫生扣款'],
  ['damage_deduction_fen', '损坏扣款'],
  ['penalty_fen', '违约金'],
  ['other_deduction_fen', '其他扣款']
];

function listContracts() {
  return db.list('receivable_contracts').map(function (c) {
    const p = db.get('properties', c.property_id);
    const r = db.get('rooms', c.room_id);
    const t = db.get('tenants', c.tenant_id);
    return {
      id: c.id,
      active: c.status === 'active',
      end: c.end_date,
      label: [p && p.name, r && r.name].filter(Boolean).join(' · ') + '（' + (t ? t.name : '租客') + '）' + (c.status === 'active' ? '' : ' 已结束')
    };
  }).sort(function (a, b) { return Number(b.active) - Number(a.active) || String(a.end).localeCompare(String(b.end)); });
}

Page({
  data: {
    tab: 'text',
    templates: TEMPLATES,
    template: 'standard_lease',
    contracts: [],
    contract_index: 0,
    landlord_name: '',
    renew_months: ['3 个月', '6 个月', '12 个月', '24 个月'],
    renew_index: 2,
    renew_rent: '',
    result: '',
    checks: [],
    form_open: false,
    form: {},
    places: [],
    place_index: 0
  },
  onLoad: function (q) {
    this.query = q || {};
    if (this.query.tab) this.setData({ tab: this.query.tab });
  },
  onShow: function () {
    const contracts = listContracts();
    const want = this.query.contract_id;
    let idx = want ? contracts.findIndex(function (c) { return c.id === want; }) : this.data.contract_index;
    if (idx < 0 || idx >= contracts.length) idx = 0;
    this.setData({ contracts: contracts, contract_index: idx });
    this.presetTemplate();
    this.reloadChecks();
  },
  current: function () {
    const c = this.data.contracts[this.data.contract_index];
    return c ? db.get('receivable_contracts', c.id) : null;
  },
  presetTemplate: function () {
    const c = this.current();
    if (!c) return;
    const p = db.get('properties', c.property_id) || {};
    if (this.data.template === 'standard_lease' || this.data.template === 'shared_lease') {
      this.setData({ template: p.rent_mode === 'shared' ? 'shared_lease' : 'standard_lease' });
    }
    this.setData({ renew_rent: fenToYuan(c.monthly_rent_fen).replace(/\.00$/, ''), result: '' });
  },
  setTab: function (e) { this.setData({ tab: e.currentTarget.dataset.v }); },
  setTemplate: function (e) { this.setData({ template: e.currentTarget.dataset.id, result: '' }); },
  onContract: function (e) {
    this.setData({ contract_index: Number(e.detail.value) || 0 });
    this.presetTemplate();
  },
  onInput: function (e) {
    const patch = {};
    patch[e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  onRenew: function (e) { this.setData({ renew_index: Number(e.detail.value) || 0, result: '' }); },
  generate: function () {
    try {
      const c = this.current();
      const data = { landlord_name: this.data.landlord_name };
      if (c) {
        const p = db.get('properties', c.property_id) || {};
        const r = db.get('rooms', c.room_id) || {};
        const t = db.get('tenants', c.tenant_id) || {};
        Object.assign(data, {
          tenant_name: t.name,
          tenant_phone: t.phone,
          property_address: p.address || p.name,
          room_name: r.name,
          start_date: c.start_date,
          end_date: c.end_date,
          rent_cents: c.monthly_rent_fen,
          deposit_cents: c.deposit_fen,
          payment_day: c.payment_day
        });
        if (this.data.template === 'renewal') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(c.end_date || ''))) throw new Error('原合同缺少有效的到期日期');
          const start = addDays(c.end_date, 1);
          const months = parseInt(this.data.renew_months[this.data.renew_index], 10);
          const rent = yuanToFen(this.data.renew_rent);
          if (rent <= 0) throw new Error('请填写续租月租金');
          Object.assign(data, { old_end_date: c.end_date, start_date: start, end_date: addDays(addMonths(start, months), -1), rent_cents: rent });
        }
        if (this.data.template === 'moveout_settlement') Object.assign(data, this.settlementData(c));
      } else if (this.data.template === 'moveout_settlement') {
        throw new Error('退房结算需要先有出租合同');
      }
      this.setData({ result: generateContractTextLocal(this.data.template, data) });
    } catch (e) {
      toast(e.message);
    }
  },
  // 已保存过退租结算单就用它，否则按当前账本试算
  settlementData: function (c) {
    const saved = db.list('move_out_settlements').filter(function (s) { return s.receivable_contract_id === c.id; })
      .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })[0];
    const s = saved || previewSettlement(c.id).draft;
    return {
      move_out_date: s.move_out_date,
      deposit_cents: s.deposit_fen,
      other_refund_cents: s.other_refund_fen,
      net_cents: s.net_amount_fen,
      deductions: DEDUCTIONS.map(function (d) { return { title: d[1], amount_cents: Number(s[d[0]]) || 0 }; })
    };
  },
  onResult: function (e) { this.setData({ result: e.detail.value }); },
  copy: function () { copyText(this.data.result); },

  reloadChecks: function () {
    this.setData({
      checks: ops.listInspections().map(function (c) {
        return Object.assign({}, c, { type_label: TYPE_LABEL[c.check_type], ok_count: c.items.length - c.issue_count });
      })
    });
  },
  openCheck: function (e) {
    const d = e.currentTarget.dataset;
    const places = buildPlaceOptions({ roomsOnly: true });
    if (!places.length) return toast('请先新增房源');
    const row = d.id ? ops.listInspections().filter(function (x) { return x.id === d.id; })[0] : null;
    const c = this.current();
    const form = row || {
      id: '',
      check_type: d.type,
      items: ops.defaultInspectionItems(),
      summary_notes: '',
      photo_paths: [],
      checked_at: today()
    };
    this.setData({
      form_open: true,
      places: places,
      place_index: row ? placeIndex(places, row.property_id, row.room_id) : c ? placeIndex(places, c.property_id, c.room_id) : 0,
      form: Object.assign({}, form, { type_label: TYPE_LABEL[form.check_type] })
    });
  },
  closeForm: function () { this.setData({ form_open: false }); },
  onPlace: function (e) { this.setData({ place_index: Number(e.detail.value) || 0 }); },
  toggleItem: function (e) {
    const i = Number(e.currentTarget.dataset.i);
    const patch = {};
    patch['form.items[' + i + '].ok'] = !this.data.form.items[i].ok;
    this.setData(patch);
  },
  onItemNote: function (e) {
    const patch = {};
    patch['form.items[' + e.currentTarget.dataset.i + '].note'] = e.detail.value;
    this.setData(patch);
  },
  onField: function (e) {
    const patch = {};
    patch['form.' + e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  addPhoto: function () {
    const that = this;
    choosePhotos(9).then(function (list) {
      if (list.length) that.setData({ 'form.photo_paths': (that.data.form.photo_paths || []).concat(list).slice(0, 9) });
    }).catch(function (e) { toast(e.message); });
  },
  removePhoto: function (e) {
    const i = Number(e.currentTarget.dataset.i);
    this.setData({ 'form.photo_paths': this.data.form.photo_paths.filter(function (p, idx) { return idx !== i; }) });
  },
  preview: function (e) { wx.previewImage({ current: e.currentTarget.dataset.src, urls: this.data.form.photo_paths }); },
  saveCheck: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      const f = this.data.form;
      const place = this.data.places[this.data.place_index];
      const contract = db.list('receivable_contracts').filter(function (c) { return c.room_id === place.room_id && c.status === 'active'; })[0];
      const input = {
        property_id: place.property_id,
        room_id: place.room_id,
        contract_id: f.contract_id || (contract ? contract.id : ''),
        check_type: f.check_type,
        items: f.items,
        summary_notes: f.summary_notes,
        photo_paths: f.photo_paths,
        checked_at: f.checked_at
      };
      if (f.id) input.id = f.id;
      ops.saveInspection(input);
      this.setData({ form_open: false });
      toast('验房清单已保存');
      this.reloadChecks();
    } catch (e) {
      toast(e.message);
    } finally {
      this.saving = false;
    }
  },
  removeCheck: function () {
    const that = this;
    confirmBox('删除这份验房清单？', function () {
      ops.deleteInspection(that.data.form.id);
      that.setData({ form_open: false });
      that.reloadChecks();
    });
  },
  copyCheck: function () {
    const f = this.data.form;
    const place = this.data.places[this.data.place_index];
    copyText(['【' + f.type_label + '清单】' + place.label, '日期：' + f.checked_at].concat(f.items.map(function (i) {
      return (i.ok ? '✓ ' : '✗ ') + i.name + (i.note ? '：' + i.note : i.ok ? '' : '：有问题');
    }), f.summary_notes ? ['备注：' + f.summary_notes] : [], ['请核对，无误请回复“确认”。']).join('\n'));
  },
  noop: function () {}
});
