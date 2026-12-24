let activeManager = null;
let recording = false;

function langCode(voiceLang) {
  // WechatSI natively supports zh_CN and en_US; map zh-TW/ja-JP safely to zh_CN
  if (voiceLang === 'en-US') return 'en_US';
  return 'zh_CN';
}

function isRecording() {
  return recording;
}

function stopWechatSI() {
  if (activeManager && recording) {
    try {
      activeManager.stop();
    } catch (e) {}
    recording = false;
    return true;
  }
  recording = false;
  return false;
}

function tryStartWechatSI(voiceLang, handlers) {
  if (recording) {
    stopWechatSI();
    return 'stopped';
  }
  try {
    const plugin = requirePlugin('WechatSI');
    if (!plugin || !plugin.getRecordRecognitionManager) return false;
    const manager = plugin.getRecordRecognitionManager();
    activeManager = manager;
    manager.onStop = function (res) {
      recording = false;
      if (handlers && handlers.onText) handlers.onText((res && res.result) || '');
    };
    manager.onError = function () {
      recording = false;
      if (handlers && handlers.onError) handlers.onError('语音识别未完成，请改用键盘麦克风或直接输入口令');
    };
    recording = true;
    manager.start({ duration: 10000, lang: langCode(voiceLang) });
    return true;
  } catch (e) {
    recording = false;
    return false;
  }
}

function vibrateIfNeeded(enabled) {
  if (!enabled) return;
  if (typeof wx !== 'undefined' && wx.vibrateShort) {
    wx.vibrateShort({ type: 'light' });
  }
}

module.exports = {
  langCode,
  isRecording,
  stopWechatSI,
  tryStartWechatSI,
  vibrateIfNeeded
};
