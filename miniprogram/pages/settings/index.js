const db = require('../../storage/db');
const { toast, go } = require('../../utils/nav');
const settingsService = require('../../services/settingsService');

const PET_OPTIONS = [
  { id: 'kaidan', label: '开单（收租催账小管家）' },
  { id: 'magao', label: '麻糕（抄表核对小能手）' },
  { id: 'maqiu', label: '麻球（利润备忘暖心客服）' }
];

function petIndex(id) {
  const idx = PET_OPTIONS.findIndex(function (p) { return p.id === id; });
  return idx < 0 ? 0 : idx;
}

Page({
  data: {
    reminder_days: '7',
    remind_footer_text: '',
    device_label: '',
    pet_assistant_enabled: true,
    pet_options: PET_OPTIONS,
    pet_index: 0,
    pet_label: PET_OPTIONS[0].label
  },
  onShow: function () {
    const settings = settingsService.getSettings();
    const meta = db.getMeta() || {};
    const idx = petIndex(settings.pet_assistant_active);
    this.setData({
      reminder_days: String(settings.reminder_days || 7),
      remind_footer_text: settings.remind_footer_text || '',
      device_label: meta.device_label || '',
      pet_assistant_enabled: settings.pet_assistant_enabled !== false,
      pet_index: idx,
      pet_label: PET_OPTIONS[idx].label
    });
  },
  onInput: function (e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  onPetEnabled: function (e) {
    const enabled = !!e.detail.value;
    settingsService.saveSettings({ pet_assistant_enabled: enabled });
    this.setData({ pet_assistant_enabled: enabled });
    toast(enabled ? '已开启三宝动态小客服' : '已隐藏三宝动态小客服');
  },
  onPetPick: function (e) {
    const idx = Number(e.detail.value) || 0;
    const chosen = PET_OPTIONS[idx] || PET_OPTIONS[0];
    settingsService.saveSettings({ pet_assistant_active: chosen.id });
    this.setData({ pet_index: idx, pet_label: chosen.label });
    toast('已切换默认小客服为「' + chosen.label.slice(0, 2) + '」');
  },
  save: function () {
    settingsService.saveSettings({
      reminder_days: Number(this.data.reminder_days) || 7,
      remind_footer_text: this.data.remind_footer_text,
      pet_assistant_enabled: this.data.pet_assistant_enabled,
      pet_assistant_active: PET_OPTIONS[this.data.pet_index].id
    });
    const meta = db.getMeta() || {};
    meta.device_label = this.data.device_label;
    db.setMeta(meta);
    toast('已保存');
  },
  openVoice: function () {
    go('/pages/settings/voice/index');
  },
  openAi: function () {
    go('/pages/settings/ai/index');
  },
  openSync: function () {
    go('/pages/settings/sync/index');
  }
});
