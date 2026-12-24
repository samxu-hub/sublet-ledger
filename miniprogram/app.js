const { bootstrap } = require('./services/bootstrap');
const settingsService = require('./services/settingsService');

const DEFAULT_WX_CLOUD_ENV = 'your-cloud-env-id';

// v0.6.1: 安全初始化微信云开发；基础库不支持或初始化失败时静默跳过，纯本地模式不受影响
function initWxCloud() {
  try {
    if (typeof wx === 'undefined' || !wx.cloud || typeof wx.cloud.init !== 'function') return;
    let env = DEFAULT_WX_CLOUD_ENV;
    try {
      const settings = settingsService.getSettings();
      if (settings && settings.wxCloudEnvId) env = settings.wxCloudEnvId;
    } catch (e) {}
    wx.cloud.init({
      env: env,
      traceUser: true
    });
  } catch (e) {}
}


App({
  globalData: {
    version: '0.6.2'
  },
  onLaunch: function () {
    bootstrap();
    initWxCloud();
  }
});
