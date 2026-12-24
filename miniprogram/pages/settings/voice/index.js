const settingsService = require('../../../services/settingsService');
const { parseVoiceCommand, meterTypeLabel } = require('../../../domain/voiceParser');
const { fenToYuan } = require('../../../utils/money');
const { toast } = require('../../../utils/nav');
const { tryStartWechatSI, vibrateIfNeeded } = require('../../../utils/voiceInput');

const LANG_OPTIONS = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
  { value: 'ja-JP', label: '日本語' }
];

const ENGINE_OPTIONS = [
  { value: 'wechat_system_free', label: '免费模式：微信同声传译 / 系统键盘语音' },
  { value: 'cloud_ai_reserved', label: '云端 AI 语音（二期预留）' }
];

const DEMO_PHRASES = ['A间电表 520', 'B间水表 138', '周全收款 2000', 'Room A electric 520'];

function langIndex(value) {
  const idx = LANG_OPTIONS.findIndex(function (item) { return item.value === value; });
  return idx < 0 ? 0 : idx;
}

function engineIndex(value) {
  const idx = ENGINE_OPTIONS.findIndex(function (item) { return item.value === value; });
  return idx < 0 ? 0 : idx;
}

function formatResult(parsed) {
  if (!parsed) return null;
  if (!parsed.ok) {
    return { ok: false, title: '未能识别', lines: [parsed.message] };
  }
  if (parsed.intent === 'meter') {
    return {
      ok: true,
      title: '抄表口令',
      lines: [
        '房间：' + parsed.room_hint,
        '表计：' + meterTypeLabel(parsed.meter_type),
        '读数：' + parsed.reading
      ]
    };
  }
  return {
    ok: true,
    title: '收款口令',
    lines: [
      '对象：' + (parsed.tenant_hint || parsed.room_hint),
      '金额：' + fenToYuan(parsed.amount_fen) + ' 元',
      '金额分：' + parsed.amount_fen
    ]
  };
}

Page({
  data: {
    voice_enabled: true,
    voice_lang: 'zh-CN',
    voice_engine: 'wechat_system_free',
    voice_confirm_vibrate: true,
    lang_options: LANG_OPTIONS,
    engine_options: ENGINE_OPTIONS,
    lang_index: 0,
    engine_index: 0,
    lang_label: '简体中文',
    engine_label: ENGINE_OPTIONS[0].label,
    reserved_hint: '',
    test_text: '',
    demo_phrases: DEMO_PHRASES,
    parse_result: null
  },
  onShow: function () {
    this.loadSettings();
  },
  loadSettings: function () {
    const settings = settingsService.getSettings();
    const li = langIndex(settings.voice_lang);
    const ei = engineIndex(settings.voice_engine);
    this.setData({
      voice_enabled: settings.voice_enabled,
      voice_lang: settings.voice_lang,
      voice_engine: settings.voice_engine,
      voice_confirm_vibrate: settings.voice_confirm_vibrate,
      lang_index: li,
      engine_index: ei,
      lang_label: LANG_OPTIONS[li].label,
      engine_label: ENGINE_OPTIONS[ei].label,
      reserved_hint: settings.voice_engine === 'cloud_ai_reserved' ? '二期预留，需单独确认费用后开启。当前不会发起任何网络请求，仍使用免费键盘语音或文字口令。' : ''
    });
  },
  persist: function (patch) {
    settingsService.saveVoiceSettings(patch);
    this.loadSettings();
  },
  onEnabled: function (e) {
    this.persist({ voice_enabled: !!e.detail.value });
  },
  onVibrate: function (e) {
    this.persist({ voice_confirm_vibrate: !!e.detail.value });
  },
  onLang: function (e) {
    const idx = Number(e.detail.value) || 0;
    this.persist({ voice_lang: LANG_OPTIONS[idx].value });
  },
  onEngine: function (e) {
    const idx = Number(e.detail.value) || 0;
    const engine = ENGINE_OPTIONS[idx].value;
    this.persist({ voice_engine: engine });
    if (engine === 'cloud_ai_reserved') {
      toast('二期预留，需单独确认费用后开启');
    }
  },
  onTestInput: function (e) {
    this.setData({ test_text: e.detail.value });
    this.runParse(e.detail.value);
  },
  usePhrase: function (e) {
    const text = e.currentTarget.dataset.text;
    this.setData({ test_text: text });
    this.runParse(text);
  },
  runParse: function (text) {
    const parsed = parseVoiceCommand(text);
    if (parsed.ok) vibrateIfNeeded(this.data.voice_confirm_vibrate);
    this.setData({ parse_result: formatResult(parsed) });
  },
  tryMic: function () {
    const that = this;
    if (this.data.voice_engine === 'cloud_ai_reserved') {
      toast('云端 AI 为二期预留，请用键盘麦克风或输入口令');
      return;
    }
    const started = tryStartWechatSI(this.data.voice_lang, {
      onText: function (text) {
        that.setData({ test_text: text });
        that.runParse(text);
      },
      onError: function (msg) {
        toast(msg);
      }
    });
    if (!started) toast('开发者工具请直接输入口令，真机可用键盘麦克风');
  }
});
