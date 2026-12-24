const db = require('../../storage/db');
const { toast } = require('../../utils/nav');
Page({
  data: { reminder_days: '7', remind_footer_text: '', device_label: '' },
  onShow: function () {
    const settings = db.list('app_settings')[0] || {};
    const meta = db.getMeta() || {};
    this.setData({
      reminder_days: String(settings.reminder_days || 7),
      remind_footer_text: settings.remind_footer_text || '',
      device_label: meta.device_label || ''
    });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  save: function () {
    const settings = db.list('app_settings')[0] || {};
    db.upsert('app_settings', Object.assign({}, settings, {
      reminder_days: Number(this.data.reminder_days) || 7,
      remind_footer_text: this.data.remind_footer_text
    }));
    const meta = db.getMeta() || {};
    meta.device_label = this.data.device_label;
    db.setMeta(meta);
    toast('已保存');
  }
});
