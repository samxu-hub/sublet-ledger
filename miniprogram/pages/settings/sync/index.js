const accountService = require('../../../services/accountService');
const settingsService = require('../../../services/settingsService');
const { probeEndpoints, probeWxCloud, syncNow } = require('../../../services/syncService');
const { toast } = require('../../../utils/nav');

const MODE_OPTIONS = [
  { value: 'auto', label: '自动选路（优先国内，自动回退海外）' },
  { value: 'domestic_only', label: '仅国内线路' },
  { value: 'overseas_only', label: '仅海外线路' }
];

function modeIndex(value) {
  const idx = MODE_OPTIONS.findIndex(function (item) { return item.value === value; });
  return idx < 0 ? 0 : idx;
}

Page({
  data: {
    provider: 'wxcloud',
    is_wxcloud: true,
    sync_enabled: false,
    sync_mode: 'auto',
    mode_index: 0,
    mode_label: MODE_OPTIONS[0].label,
    mode_options: MODE_OPTIONS,
    sync_domestic_url: '',
    sync_overseas_url: '',
    sync_workspace_id: 'demo-family-space',
    sync_token: '',
    wx_cloud_env_name: 'your-cloud-env',
    wx_cloud_env_id: 'your-cloud-env-id',
    wx_cloud_function_name: 'syncLedger',
    status_mode: '纯本地',
    last_sync_text: '尚未同步',
    route_text: '离线本地',
    probe_results: [],
    sync_result: '',
    busy: false
  },
  onShow: function () {
    this.busy = false;
    this.loadSettings();
  },
  loadSettings: function () {
    const settings = settingsService.getSettings();
    const idx = modeIndex(settings.sync_mode);
    const provider = settings.provider === 'http' ? 'http' : 'wxcloud';
    this.setData({
      provider: provider,
      is_wxcloud: provider === 'wxcloud',
      sync_enabled: settings.sync_enabled,
      sync_mode: settings.sync_mode,
      mode_index: idx,
      mode_label: MODE_OPTIONS[idx].label,
      sync_domestic_url: settings.sync_domestic_url,
      sync_overseas_url: settings.sync_overseas_url,
      sync_workspace_id: settings.sync_workspace_id,
      sync_token: settings.sync_token,
      wx_cloud_env_id: settings.wxCloudEnvId,
      wx_cloud_function_name: settings.wxCloudFunctionName,
      status_mode: settings.sync_enabled ? '云端多端共享' : '纯本地',
      last_sync_text: settings.sync_last_at || '尚未同步',
      route_text: settings.sync_last_route_label || (provider === 'wxcloud' ? '微信云开发' : '离线本地')
    });
  },
  persist: function (patch) {
    settingsService.saveSyncSettings(patch);
    this.loadSettings();
  },
  onEnabled: function (e) {
    this.persist({ sync_enabled: (function (v) { if (v) { const g = accountService.checkFeatureAccess('cloud_sync'); if (!g.allowed) { if (typeof wx !== 'undefined' && wx.showToast) wx.showToast({ title: '需升级专业版开启云同步', icon: 'none' }); return false; } } return v; })(!!e.detail.value) });
  },
  onProvider: function (e) {
    if (this.busy) return;
    const provider = e.currentTarget.dataset.provider === 'http' ? 'http' : 'wxcloud';
    if (provider === this.data.provider) return;
    // 切换通道会由 settingsService 自动重置同步游标
    this.persist({ provider: provider });
    this.setData({ probe_results: [], sync_result: '' });
  },
  onMode: function (e) {
    const idx = Number(e.detail.value) || 0;
    this.persist({ sync_mode: MODE_OPTIONS[idx].value });
  },
  onInput: function (e) {
    this.setData({ [e.currentTarget.dataset.k]: e.detail.value });
  },
  saveForm: function (silent) {
    this.persist({
      provider: this.data.provider,
      sync_enabled: this.data.sync_enabled,
      sync_mode: this.data.sync_mode,
      sync_domestic_url: this.data.sync_domestic_url,
      sync_overseas_url: this.data.sync_overseas_url,
      sync_workspace_id: this.data.sync_workspace_id || 'demo-family-space',
      sync_token: this.data.sync_token,
      wxCloudEnvId: this.data.wx_cloud_env_id,
      wxCloudFunctionName: this.data.wx_cloud_function_name
    });
    if (!silent) toast('已保存到本机');
  },
  onSaveTap: function () {
    this.saveForm(false);
  },
  currentConfig: function () {
    const settings = settingsService.getSettings();
    return {
      provider: this.data.provider,
      sync_enabled: this.data.sync_enabled,
      sync_mode: this.data.sync_mode,
      sync_domestic_url: this.data.sync_domestic_url,
      sync_overseas_url: this.data.sync_overseas_url,
      sync_workspace_id: this.data.sync_workspace_id,
      sync_token: this.data.sync_token,
      wxCloudEnvId: this.data.wx_cloud_env_id,
      wxCloudFunctionName: this.data.wx_cloud_function_name,
      sync_last_at: settings.sync_last_at
    };
  },
  testLines: function () {
    if (this.busy) return;
    const that = this;
    this.busy = true;
    this.saveForm(true);
    this.setData({ busy: true, probe_results: [], sync_result: '正在探测，失败最多重试 1 次…' });
    const config = this.currentConfig();
    const isHttp = config.provider === 'http';
    const runner = isHttp ? probeEndpoints(config) : probeWxCloud(config);
    runner.then(function (probe) {
      const lines = (probe.results || []).map(function (item) {
        return item.label + '：' + (item.ok ? '连通 ' + item.elapsed_ms + 'ms' : '不可达') + ' · ' + item.url;
      });
      if (!lines.length) lines.push(isHttp ? '没有可用的 https 地址，请先填写线路。' : '微信云开发暂不可达。');
      that.busy = false;
      that.setData({
        busy: false,
        probe_results: lines,
        sync_result: probe.ok
          ? (isHttp ? '已选出 ' : '已连通 ') + probe.selected.label
          : (isHttp ? '两条线路都不可达，继续使用本地账本。' : '微信云开发不可达，继续使用本地账本。')
      });
    }).catch(function (err) {
      that.busy = false;
      that.setData({ busy: false });
      toast(err.message || '探测失败');
    });
  },
  fullPullNow: function () {
    this._runSync(true);
  },
  syncNow: function () {
    this._runSync(false);
  },
  _runSync: function (fullPull) {
    if (this.busy) return;
    const that = this;
    if (!this.data.sync_token) {
      toast('请先填写同步口令');
      return;
    }
    this.busy = true;
    if (!this.data.sync_enabled) {
      this.setData({ sync_enabled: true });
    }
    this.saveForm(true);
    this.setData({ busy: true, sync_result: '正在同步，不会上传抄表照片…' });
    syncNow({ config: this.currentConfig(), fullPull: !!fullPull }).then(function (result) {
      that.busy = false;
      that.loadSettings();
      that.setData({ busy: false, sync_result: result.message || (result.ok ? '同步完成' : '同步未完成') });
      toast(result.ok ? '同步完成' : '未同步');
    }).catch(function (err) {
      that.busy = false;
      that.setData({ busy: false, sync_result: err.message || '同步失败，本地账本未改动。' });
      toast('同步失败');
    });
  }
});
