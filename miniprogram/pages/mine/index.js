const db = require('../../storage/db');
const { listProperties } = require('../../services/property-service');
const { listReceivableBills } = require('../../services/bill-service');
const { go } = require('../../utils/nav');
const accountService = require('../../services/accountService');
Page({
  data: { last_backup_at: '', demo_mode: false, property_count: 0, room_count: 0, unpaid_count: 0, account_nickname: '我的账本', tier_badge: '普通版', tier_name: '普通版' },
  onShow: function () {
    const meta = db.getMeta() || {};
    const properties = listProperties();
    const rooms = properties.reduce(function (sum, p) { return sum + (p.rooms || []).length; }, 0);
    const unpaid = listReceivableBills(null).filter(function (b) {
      return b.status === 'unpaid' || b.status === 'partial';
    }).length;
    const acct = accountService.getAccountState();
    this.setData({
      account_nickname: acct.nickname || '我的账本',
      tier_badge: acct.tier_config.badge,
      tier_name: acct.tier_config.name,
      last_backup_at: meta.last_backup_at || '',
      demo_mode: !!meta.demo_mode,
      property_count: properties.length,
      room_count: rooms,
      unpaid_count: unpaid
    });
  },
  account: function () { go('/pages/account/index'); },
  stats: function () { go('/pages/stats/index'); },
  backup: function () { go('/pages/backup/index'); },
  exportCsv: function () { go('/pages/export/index'); },
  settings: function () { go('/pages/settings/index'); },
  voiceSettings: function () { go('/pages/settings/voice/index'); },
  aiSettings: function () { go('/pages/settings/ai/index'); },
  syncSettings: function () { go('/pages/settings/sync/index'); }
});
