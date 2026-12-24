const accountService = require('../../services/accountService');
const { toast } = require('../../utils/nav');

function calcPct(cur, max) {
  if (max < 0) return Math.min(100, cur > 0 ? 25 : 0);
  if (max <= 0) return 100;
  return Math.min(100, Math.round((cur / max) * 100));
}

Page({
  data: {
    state: null,
    prop_pct: 0,
    room_pct: 0,
    prop_limit_text: '2 套',
    room_limit_text: '10 间',
    logging_in: false,
    joining: false,
    join_workspace_id: '',
    join_token: ''
  },
  onShow: function () {
    this.refresh();
  },
  refresh: function () {
    const state = accountService.getAccountState();
    this.setData({
      state: state,
      prop_pct: calcPct(state.property_count, state.tier_config.max_properties),
      room_pct: calcPct(state.room_count, state.tier_config.max_rooms),
      prop_limit_text: state.tier_config.max_properties < 0 ? '不限' : state.tier_config.max_properties + ' 套',
      room_limit_text: state.tier_config.max_rooms < 0 ? '不限' : state.tier_config.max_rooms + ' 间'
    });
  },
  onInput: function (e) {
    const k = e.currentTarget.dataset.k;
    const patch = {};
    patch[k] = e.detail.value;
    this.setData(patch);
  },
  onToggleMode: function (e) {
    accountService.setAccountModeEnabled(!!e.detail.value);
    this.refresh();
    toast(e.detail.value ? '已开启房东账号权限模式' : '已关闭权限限制');
  },
  onWeChatLogin: function () {
    if (this.data.logging_in) return;
    const self = this;
    this.setData({ logging_in: true });
    accountService.loginWithWeChat()
      .then(function () {
        self.refresh();
        toast('微信账号已同步');
      })
      .catch(function (err) {
        toast((err && err.message) || '登录失败');
      })
      .then(function () {
        self.setData({ logging_in: false });
      });
  },
  onPreviewTier: function (e) {
    const tier = e.currentTarget.dataset.tier;
    accountService.switchLocalDemoTier(tier);
    this.refresh();
    toast('已切换体验方案');
  },
  onCopyWorkspace: function () {
    const wsId = (this.data.state && this.data.state.active_workspace_id) || '';
    if (!wsId) return toast('当前还没有工作区 ID');
    if (typeof wx !== 'undefined' && wx.setClipboardData) {
      wx.setClipboardData({ data: wsId });
    }
  },
  onJoinWorkspace: function () {
    if (this.data.joining) return;
    const self = this;
    this.setData({ joining: true });
    accountService.joinFamilyWorkspace(this.data.join_workspace_id, this.data.join_token)
      .then(function () {
        self.setData({ join_token: '' });
        self.refresh();
        toast('已加入共享账本，请到云同步页执行一次全量拉取');
      })
      .catch(function (err) {
        toast((err && err.message) || '加入失败');
      })
      .then(function () {
        self.setData({ joining: false });
      });
  },
  onRefreshMembers: function () {
    const self = this;
    accountService.fetchWorkspaceMembers()
      .then(function () {
        self.refresh();
        toast('成员列表已更新');
      })
      .catch(function (err) {
        toast((err && err.message) || '刷新成员失败');
      });
  },
  onRemoveMember: function (e) {
    const hash = e.currentTarget.dataset.hash;
    const self = this;
    accountService.removeWorkspaceMember(hash)
      .then(function () {
        self.refresh();
        toast('已移除该共享成员');
      })
      .catch(function (err) {
        toast((err && err.message) || '移除失败');
      });
  }
});
