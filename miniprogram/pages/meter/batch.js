const { listProperties } = require('../../services/property-service');
const meterService = require('../../services/meter-service');
const { formatYuan } = require('../../utils/money');
const { toast, go } = require('../../utils/nav');
const settingsService = require('../../services/settingsService');
const { parseVoiceCommand, matchMeter, meterTypeLabel } = require('../../domain/voiceParser');
const { tryStartWechatSI, stopWechatSI, isRecording, vibrateIfNeeded } = require('../../utils/voiceInput');

function demoMeterPhrases(meters) {
  const list = meters || [];
  const chips = [];
  list.slice(0, 3).forEach(function (meter) {
    const room = meter.room_name || '整套';
    const typeLabel = meterTypeLabel(meter.meter_type);
    const reading = Math.round(((Number(meter.previous_value) || 0) + 20) * 10) / 10;
    chips.push(room + typeLabel + ' ' + reading);
  });
  if (!chips.length) {
    return ['A间电表 520', 'B间水表 138', '整套电表 1300'];
  }
  return chips;
}

function previewOf(meter, value) {
  if (value === undefined || value === '') return { usage_text: '', fee_text: '' };
  const curr = Number(value);
  const prev = Number(meter.previous_value) || 0;
  if (!isFinite(curr)) return { usage_text: '读数无效', fee_text: '' };
  if (curr < prev) return { usage_text: '小于上次', fee_text: '' };
  const usage = Math.round((curr - prev) * 1000) / 1000;
  const fen = Math.round(usage * (Number(meter.unit_price_yuan) || 0) * 100);
  return { usage_text: '用量 ' + usage, fee_text: formatYuan(fen) };
}

Page({
  data: {
    properties: [],
    property_id: '',
    meter_type: 'all',
    sheet: null,
    drafts: {},
    photos: {},
    previews: {},
    filled_count: 0,
    voice_enabled: true,
    voice_engine: 'wechat_system_free',
    voice_lang: 'zh-CN',
    voice_confirm_vibrate: true,
    voice_open: false,
    voice_text: '',
    voice_hint: '',
    voice_preview: null,
    voice_match: null,
    demo_phrases: [],
    highlight_meter_id: ''
  },
  onLoad: function (q) {
    const properties = listProperties();
    const property_id = q.property_id || (properties[0] && properties[0].id) || '';
    this.setData({ properties: properties, property_id: property_id });
    this.loadSheet();
  },
  onShow: function () {
    const properties = listProperties();
    const property_id = this.data.property_id || (properties[0] && properties[0].id) || '';
    const settings = settingsService.getSettings();
    this.setData({
      properties: properties,
      property_id: property_id,
      voice_enabled: settings.voice_enabled,
      voice_engine: settings.voice_engine,
      voice_lang: settings.voice_lang,
      voice_confirm_vibrate: settings.voice_confirm_vibrate
    });
    if (property_id) this.loadSheet();
  },
  pickProperty: function (e) {
    this.setData({ property_id: e.currentTarget.dataset.id, drafts: {}, photos: {}, previews: {}, filled_count: 0 });
    this.loadSheet();
  },
  setType: function (e) {
    this.setData({ meter_type: e.currentTarget.dataset.v });
    this.loadSheet();
  },
  loadSheet: function () {
    if (!this.data.property_id) return;
    const sheet = meterService.getBatchSheet(this.data.property_id);
    const type = this.data.meter_type;
    const meters = (sheet.meters || []).filter(function (m) {
      return type === 'all' || m.meter_type === type;
    });
    const drafts = this.data.drafts || {};
    this.setData({
      sheet: Object.assign({}, sheet, { meters: meters, all_meters: sheet.meters }),
      filled_count: Object.keys(drafts).filter(function (k) {
        return drafts[k] !== '';
      }).length,
      demo_phrases: demoMeterPhrases(sheet.meters)
    });
  },
  openVoice: function () {
    if (!this.data.voice_enabled) return;
    this.setData({
      voice_open: true,
      voice_text: '',
      voice_hint: this.data.voice_engine === 'cloud_ai_reserved'
        ? '云端 AI 为二期预留，当前请用键盘麦克风或输入口令。'
        : '可点键盘麦克风说话，或点下方演示口令。解析后须确认才会填入草稿。',
      voice_preview: null,
      voice_match: null
    });
  },
  closeVoice: function () {
    this.setData({ voice_open: false, voice_preview: null, voice_match: null });
  },
  onVoiceInput: function (e) {
    this.setData({ voice_text: e.detail.value });
    this.parseVoice(e.detail.value);
  },
  useVoicePhrase: function (e) {
    const text = e.currentTarget.dataset.text;
    this.setData({ voice_text: text });
    this.parseVoice(text);
  },
  parseVoice: function (text) {
    const parsed = parseVoiceCommand(text);
    if (!parsed.ok) {
      this.setData({ voice_preview: { ok: false, message: parsed.message }, voice_match: null });
      return;
    }
    if (parsed.intent !== 'meter') {
      this.setData({ voice_preview: { ok: false, message: '这是收款口令，请到账单页使用「语音记收款」' }, voice_match: null });
      return;
    }
    const meters = (this.data.sheet && this.data.sheet.all_meters) || [];
    const matched = matchMeter(parsed, meters);
    if (!matched.ok) {
      this.setData({
        voice_preview: {
          ok: false,
          message: matched.message,
          lines: ['房间：' + parsed.room_hint, '表计：' + meterTypeLabel(parsed.meter_type), '读数：' + parsed.reading]
        },
        voice_match: null
      });
      return;
    }
    vibrateIfNeeded(this.data.voice_confirm_vibrate);
    const meter = matched.meter;
    const warn = Number(parsed.reading) < Number(meter.previous_value || 0) ? '读数小于上次，填入后保存时仍会按原规则校验。' : '';
    this.setData({
      voice_preview: {
        ok: true,
        message: '请核对后再确认填入，不会自动保存。',
        lines: [
          '表计：' + meter.name,
          '房间：' + meter.room_name,
          '上次读数：' + meter.previous_value,
          '本次拟填：' + parsed.reading
        ],
        warn: warn
      },
      voice_match: { meter_id: meter.id, reading: parsed.reading }
    });
  },
  confirmVoiceFill: function () {
    const match = this.data.voice_match;
    if (!match) return toast('请先得到可确认的抄表结果');
    const drafts = Object.assign({}, this.data.drafts);
    drafts[match.meter_id] = String(match.reading);
    const meter = ((this.data.sheet && this.data.sheet.all_meters) || []).find(function (m) {
      return m.id === match.meter_id;
    });
    const previews = Object.assign({}, this.data.previews);
    if (meter) previews[match.meter_id] = previewOf(meter, match.reading);
    const filled_count = Object.keys(drafts).filter(function (k) {
      return drafts[k] !== '';
    }).length;
    this.setData({
      drafts: drafts,
      previews: previews,
      filled_count: filled_count,
      highlight_meter_id: match.meter_id,
      meter_type: 'all',
      voice_open: false,
      voice_preview: null,
      voice_match: null
    });
    this.loadSheet();
    toast('已填入草稿，请再点保存');
  },
  tryVoiceMic: function () {
    const that = this;
    if (this.data.voice_engine === 'cloud_ai_reserved') {
      toast('云端 AI 为二期预留，请用键盘麦克风或输入口令');
      return;
    }
    if (isRecording()) {
      stopWechatSI();
      toast('已停止录音，正在识别…');
      return;
    }
    const started = tryStartWechatSI(this.data.voice_lang, {
      onText: function (text) {
        that.setData({ voice_text: text });
        that.parseVoice(text);
      },
      onError: function (msg) {
        toast(msg);
      }
    });
    if (!started) toast('开发者工具请输入口令或点演示芯片，真机可用键盘麦克风');
    else toast('正在听取口令，说完再点一次停止');
  },
  onReading: function (e) {
    const id = e.currentTarget.dataset.id;
    const drafts = Object.assign({}, this.data.drafts);
    drafts[id] = e.detail.value;
    const meter = ((this.data.sheet && this.data.sheet.all_meters) || []).find(function (m) {
      return m.id === id;
    });
    const previews = Object.assign({}, this.data.previews);
    if (meter) previews[id] = previewOf(meter, e.detail.value);
    const filled_count = Object.keys(drafts).filter(function (k) {
      return drafts[k] !== '';
    }).length;
    this.setData({ drafts: drafts, previews: previews, filled_count: filled_count });
  },
  takePhoto: function (e) {
    const id = e.currentTarget.dataset.id;
    const that = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      success: function (res) {
        const tempPath = res.tempFiles[0].tempFilePath;
        const setPhoto = function (savedPath) {
          const photos = Object.assign({}, that.data.photos);
          photos[id] = savedPath;
          that.setData({ photos: photos });
        };
        if (wx.getFileSystemManager && wx.getFileSystemManager().saveFile) {
          wx.getFileSystemManager().saveFile({
            tempFilePath: tempPath,
            success: function (saved) {
              setPhoto(saved.savedFilePath || tempPath);
            },
            fail: function () {
              setPhoto(tempPath);
            }
          });
        } else {
          setPhoto(tempPath);
        }
      }
    });
  },
  saveMeterReading: function (id, drafts, photos) {
    const value = drafts[id];
    if (value === undefined || value === '') throw new Error('请填写本次读数');
    const reading = meterService.saveReading({
      meter_id: id,
      current_value: Number(value),
      photo_paths: photos[id] ? [photos[id]] : []
    });
    const meter = ((this.data.sheet && this.data.sheet.all_meters) || []).find(function (m) {
      return m.id === id;
    });
    let allocWarn = '';
    if (meter && meter.scope === 'public') {
      try {
        meterService.allocatePublicReading(reading.id, 'equal_occupied_rooms');
      } catch (allocErr) {
        allocWarn = allocErr.message || '暂未分摊';
      }
    }
    return { reading: reading, allocWarn: allocWarn };
  },
  saveOne: function (e) {
    if (this.saving) return;
    this.saving = true;
    const id = e.currentTarget.dataset.id;
    const drafts = Object.assign({}, this.data.drafts);
    const photos = Object.assign({}, this.data.photos);
    const previews = Object.assign({}, this.data.previews);
    try {
      const res = this.saveMeterReading(id, drafts, photos);
      delete drafts[id];
      delete photos[id];
      delete previews[id];
      this.setData({ drafts: drafts, photos: photos, previews: previews });
      toast(res.allocWarn ? '抄表已保存，' + res.allocWarn : '已保存');
      this.loadSheet();
    } catch (err) {
      toast(err.message);
    } finally {
      this.saving = false;
    }
  },
  saveAll: function () {
    if (this.saving) return;
    this.saving = true;
    try {
    const drafts = Object.assign({}, this.data.drafts);
    const photos = Object.assign({}, this.data.photos);
    const previews = Object.assign({}, this.data.previews);
    const ids = Object.keys(drafts).filter(function (k) {
      return drafts[k] !== '';
    });
    if (!ids.length) return toast('请先填写本次读数');
    let savedCount = 0;
    const errors = [];
    ids.forEach(function (id) {
      try {
        const res = this.saveMeterReading(id, drafts, photos);
        savedCount++;
        delete drafts[id];
        delete photos[id];
        delete previews[id];
        if (res.allocWarn) errors.push(res.allocWarn);
      } catch (err) {
        errors.push(err.message || '保存失败');
      }
    }, this);
    this.setData({ drafts: drafts, photos: photos, previews: previews });
    this.loadSheet();
    if (errors.length && savedCount > 0) {
      toast('已保存 ' + savedCount + ' 块表，部分提示：' + errors[0]);
    } else if (errors.length) {
      toast(errors[0]);
    } else {
      toast('已保存 ' + savedCount + ' 块表并入账');
    }
    } finally {
      this.saving = false;
    }
  },
  addMeter: function () {
    go('/pages/meter/edit?property_id=' + this.data.property_id);
  },
  history: function () {
    go('/pages/meter/history?property_id=' + this.data.property_id);
  },
  noop: function () {}
});
