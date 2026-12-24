const accountService = require('../../../services/accountService');
const { toast } = require('../../../utils/nav');
const aiService = require('../../../services/aiService');

const MODELS = [
  { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash（推荐）' },
  { id: 'hy4-flash', label: '混元 Hy4 Flash（更快）' },
  { id: 'hy4', label: '混元 Hy4（更细致）' }
];

function modelIndex(id) {
  const i = MODELS.findIndex(function (m) { return m.id === id; });
  return i < 0 ? 0 : i;
}

Page({
  data: { enabled: false, models: MODELS, model_index: 0, expires: aiService.FREE_QUOTA_EXPIRES, testing: false, test_result: '', test_ok: false },
  onShow: function () {
    const c = aiService.getAiConfig();
    this.setData({ enabled: c.enabled, model_index: modelIndex(c.model) });
  },
  onToggle: function (e) {
    const enabled = !!e.detail.value;
    aiService.saveAiConfig({ ai_cloud_enabled: enabled });
    this.setData({ enabled: enabled });
    toast(enabled ? '已开启云端 AI' : '已切回本地智能引擎');
  },
  onModel: function (e) {
    const i = Number(e.detail.value) || 0;
    aiService.saveAiConfig({ ai_model: MODELS[i].id });
    this.setData({ model_index: i, test_result: '' });
    toast('已保存');
  },
  test: function () {
    const that = this;
    if (this.data.testing) return;
    this.setData({ testing: true, test_result: '' });
    aiService.testConnectivity().then(function (res) {
      that.setData({ testing: false, test_ok: res.ok, test_result: res.message });
    }).catch(function () {
      that.setData({ testing: false, test_ok: false, test_result: '连通测试异常，已自动使用本地智能引擎。' });
    });
  }
});
