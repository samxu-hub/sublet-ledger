const db = require('../../storage/db');
const { go } = require('../../utils/nav');
Page({
  data: { last_backup_at: '', demo_mode: false },
  onShow: function () {
    const meta = db.getMeta() || {};
    this.setData({ last_backup_at: meta.last_backup_at || '', demo_mode: !!meta.demo_mode });
  },
  stats: function () { go('/pages/stats/index'); },
  backup: function () { go('/pages/backup/index'); },
  exportCsv: function () { go('/pages/export/index'); },
  settings: function () { go('/pages/settings/index'); }
});
