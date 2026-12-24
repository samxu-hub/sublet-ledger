const { toast } = require('../../../utils/nav');
const { yuanToFen, fenToYuan } = require('../../../utils/money');
const { copyText, buildPlaceOptions, placeIndex, confirmBox } = require('../../../utils/pageKit');
const db = require('../../../storage/db');
const ops = require('../../../services/ops-service');
const aiService = require('../../../services/aiService');
const { buildPosterPromptLocal } = require('../../../domain/ai/templates');

const PLATFORMS = [
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'xianyu', label: '闲鱼' },
  { id: 'moments', label: '朋友圈' }
];
const LEAD_STATUS = [
  { id: 'new', label: '新咨询' },
  { id: 'viewed', label: '已看房' },
  { id: 'negotiating', label: '在谈' },
  { id: 'signed', label: '已签约' },
  { id: 'lost', label: '没成' }
];
const STATUS_LABEL = LEAD_STATUS.reduce(function (acc, s) { acc[s.id] = s.label; return acc; }, {});
const POSTER_W = 600;
const POSTER_H = 800;

function wrapText(ctx, text, maxWidth, maxLines) {
  const lines = [];
  let line = '';
  String(text || '').split('').forEach(function (ch) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else line += ch;
  });
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
  }
  return lines;
}

Page({
  data: {
    tab: 'copy',
    platforms: PLATFORMS,
    platform: 'xiaohongshu',
    places: [],
    place_index: 0,
    rent_yuan: '',
    highlights: '',
    contact: '',
    copy_text: '',
    badge: '',
    busy: false,
    poster_open: false,
    poster_prompt: '',
    ai_image: '',
    ai_image_busy: false,
    cloud_enabled: false,
    statuses: LEAD_STATUS,
    lead_filter: '',
    leads: [],
    form_open: false,
    form: {},
    lead_places: [],
    lead_place_index: 0
  },
  onLoad: function (q) {
    this.query = q || {};
    if (this.query.tab) this.setData({ tab: this.query.tab });
  },
  onShow: function () {
    const places = buildPlaceOptions({ roomsOnly: true });
    let idx = this.data.place_index;
    if (!this.data.places.length) {
      // 默认选中第一间空置房
      const vacant = db.list('rooms').filter(function (r) { return r.status === 'vacant'; }).map(function (r) { return r.id; });
      const want = this.query.room_id;
      idx = places.findIndex(function (p) { return want ? p.room_id === want : vacant.indexOf(p.room_id) >= 0; });
    }
    if (idx < 0 || idx >= places.length) idx = 0;
    this.setData({ places: places, place_index: idx, cloud_enabled: aiService.getAiConfig().enabled });
    this.reloadLeads();
  },
  setTab: function (e) { this.setData({ tab: e.currentTarget.dataset.v }); },
  onPlace: function (e) {
    this.setData({ place_index: Number(e.detail.value) || 0, copy_text: '', poster_open: false, poster_prompt: '', ai_image: '' });
  },
  onInput: function (e) {
    const patch = {};
    patch[e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  setPlatform: function (e) {
    this.setData({ platform: e.currentTarget.dataset.id });
    this.generate();
  },
  target: function () {
    const place = this.data.places[this.data.place_index];
    if (!place) return null;
    return {
      property: db.get('properties', place.property_id) || {},
      room: Object.assign({}, db.get('rooms', place.room_id), { rent_cents: yuanToFen(this.data.rent_yuan), highlights: this.data.highlights })
    };
  },
  generate: function () {
    const that = this;
    const t = this.target();
    if (!t) return toast('请先新增房源');
    if (Number(this.data.rent_yuan) < 0) return toast('租金不能为负数');
    // 连点切换平台时，只采用最后一次的结果
    const ticket = (this.genTicket = (this.genTicket || 0) + 1);
    this.setData({ busy: true, copy_text: '' });
    aiService.generateListing(t.property, t.room, this.data.platform).then(function (res) {
      if (ticket === that.genTicket) that.setData({ busy: false, copy_text: res.text, badge: res.badge });
    }).catch(function (e) {
      if (ticket === that.genTicket) that.setData({ busy: false });
      toast(e.message);
    });
  },
  onCopyEdit: function (e) { this.setData({ copy_text: e.detail.value }); },
  copy: function () { copyText(this.data.copy_text); },
  makePoster: function () {
    const that = this;
    const t = this.target();
    if (!t) return toast('请先新增房源');
    this.setData({ poster_open: true, poster_prompt: buildPosterPromptLocal(t.property, t.room) }, function () { that.drawPoster(t); });
  },
  drawPoster: function (t) {
    const that = this;
    wx.createSelectorQuery().select('#poster').fields({ node: true, size: true }).exec(function (res) {
      if (!res || !res[0] || !res[0].node) return toast('海报绘制失败，请重试');
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      canvas.width = POSTER_W * 2;
      canvas.height = POSTER_H * 2;
      ctx.scale(2, 2);
      const p = t.property;
      const r = t.room;
      ctx.fillStyle = '#F4F6F9';
      ctx.fillRect(0, 0, POSTER_W, POSTER_H);
      ctx.fillStyle = '#1677FF';
      ctx.fillRect(0, 0, POSTER_W, 300);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '26px sans-serif';
      ctx.fillText(p.rent_mode === 'shared' ? '合租单间 · 直租' : '整套出租 · 直租', 44, 70);
      ctx.font = 'bold 50px sans-serif';
      wrapText(ctx, p.community || p.name || '好房出租', POSTER_W - 88, 2).forEach(function (l, i) { ctx.fillText(l, 44, 140 + i * 62); });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(32, 250, POSTER_W - 64, 440);
      ctx.fillStyle = '#FF4D4F';
      ctx.font = 'bold 64px sans-serif';
      const rent = r.rent_cents > 0 ? fenToYuan(r.rent_cents).replace(/\.00$/, '') : '';
      ctx.fillText(rent ? '¥' + rent : '租金面议', 64, 344);
      if (rent) {
        const w = ctx.measureText('¥' + rent).width;
        ctx.font = '28px sans-serif';
        ctx.fillText('/月', 72 + w, 344);
      }
      ctx.fillStyle = '#1F2329';
      ctx.font = 'bold 30px sans-serif';
      const area = r.area_sqm || (p.rent_mode === 'whole' ? p.area_sqm : '');
      const facts = [r.name && r.name !== '整套' ? r.name : '', p.layout, area ? '约' + area + '㎡' : ''].filter(Boolean).join('  |  ');
      ctx.fillText(facts || '欢迎咨询房间详情', 64, 406);
      ctx.fillStyle = '#5B6472';
      ctx.font = '28px sans-serif';
      const points = String(that.data.highlights || '').split(/[,，、;；\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
      (points.length ? points : ['水电按表算，账单透明', '看房时间好约']).slice(0, 5).forEach(function (s, i) {
        ctx.fillText('✓ ' + wrapText(ctx, s, POSTER_W - 170, 1)[0], 64, 466 + i * 46);
      });
      ctx.fillStyle = '#1677FF';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(that.data.contact ? '联系：' + wrapText(ctx, that.data.contact, POSTER_W - 180, 1)[0] : '微信私聊约看房', 44, 746);
      that.posterCanvas = canvas;
    });
  },
  savePoster: function () {
    if (!this.posterCanvas) return toast('海报还没画好，请稍等');
    wx.canvasToTempFilePath({
      canvas: this.posterCanvas,
      fileType: 'png',
      success: function (res) {
        wx.saveImageToPhotosAlbum({
          filePath: res.tempFilePath,
          success: function () { toast('海报已存到相册'); },
          fail: function (err) {
            const msg = String((err && err.errMsg) || '');
            if (/cancel/i.test(msg)) return;
            if (/auth|deny/i.test(msg)) {
              wx.showModal({ title: '需要相册权限', content: '打开「保存到相册」权限后再试一次', success: function (r) { if (r.confirm) wx.openSetting(); } });
              return;
            }
            toast('保存失败，请截图保存');
          }
        });
      },
      fail: function () { toast('导出失败，请截图保存'); }
    });
  },
  copyPrompt: function () { copyText(this.data.poster_prompt); },
  makeAiImage: function () {
    const that = this;
    if (this.data.ai_image_busy) return;
    this.setData({ ai_image_busy: true, ai_image: '' });
    aiService.generatePosterImage(this.data.poster_prompt).then(function (res) {
      that.setData({ ai_image_busy: false, ai_image: res.url });
      if (!res.ok) toast(res.reason === 'DISABLED' ? '请先在「AI 管家设置」开启云端 AI' : '配图没有生成，可先用上面的海报');
    });
  },

  reloadLeads: function () {
    this.setData({
      leads: ops.listLeads({ status: this.data.lead_filter }).map(function (l) {
        return Object.assign({}, l, { budget_text: l.budget_cents ? fenToYuan(l.budget_cents).replace(/\.00$/, '') + ' 元/月' : '预算未填', status_label: STATUS_LABEL[l.status] });
      })
    });
  },
  filterLeads: function (e) {
    this.setData({ lead_filter: e.currentTarget.dataset.id });
    this.reloadLeads();
  },
  openLead: function (e) {
    const id = e.currentTarget.dataset.id;
    const row = id ? db.get('prospect_leads', id) : null;
    const places = buildPlaceOptions({ placeholder: '还没定房间' });
    this.setData({
      form_open: true,
      lead_places: places,
      lead_place_index: row ? placeIndex(places, row.property_id, row.room_id) : 0,
      form: row
        ? Object.assign({}, row, { budget_yuan: row.budget_cents ? fenToYuan(row.budget_cents).replace(/\.00$/, '') : '' })
        : { id: '', name: '', contact_hint: '', budget_yuan: '', expected_move_in: '', status: 'new', notes: '' }
    });
  },
  closeForm: function () { this.setData({ form_open: false }); },
  onField: function (e) {
    const patch = {};
    patch['form.' + e.currentTarget.dataset.k] = e.detail.value;
    this.setData(patch);
  },
  onFormStatus: function (e) { this.setData({ 'form.status': e.currentTarget.dataset.id }); },
  onLeadPlace: function (e) { this.setData({ lead_place_index: Number(e.detail.value) || 0 }); },
  saveLead: function () {
    if (this.saving) return;
    this.saving = true;
    try {
      const f = this.data.form;
      const place = this.data.lead_places[this.data.lead_place_index];
      const input = {
        property_id: place.property_id,
        room_id: place.room_id,
        name: f.name,
        contact_hint: f.contact_hint,
        budget_cents: yuanToFen(f.budget_yuan),
        expected_move_in: f.expected_move_in,
        status: f.status,
        notes: f.notes
      };
      if (f.id) input.id = f.id;
      ops.saveLead(input);
      this.setData({ form_open: false });
      toast('已保存');
      this.reloadLeads();
    } catch (e) {
      toast(e.message);
    } finally {
      this.saving = false;
    }
  },
  removeLead: function () {
    const that = this;
    confirmBox('删除这位看房客户？', function () {
      ops.deleteLead(that.data.form.id);
      that.setData({ form_open: false });
      that.reloadLeads();
    });
  },
  noop: function () {}
});
