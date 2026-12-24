const db = require('../../storage/db');
const backup = require('../../storage/backup');
const { previewImport, applyImport } = require('../../services/import-service');
const { resetDemo, clearForReal } = require('../../services/bootstrap');
const { toast } = require('../../utils/nav');

Page({
  data: { jsonText: '', csvText: '', preview: null, last_backup_at: '' },
  onShow: function () {
    const meta = db.getMeta() || {};
    this.setData({ last_backup_at: meta.last_backup_at || '' });
  },
  exportJson: function () {
    const payload = backup.exportBackup();
    const text = JSON.stringify(payload);
    backup.markBackupDone(payload.backup_metadata.checksum);
    const meta = db.getMeta() || {};
    this.setData({ jsonText: text, last_backup_at: meta.last_backup_at || payload.backup_metadata.exported_at });
    wx.setClipboardData({ data: text });
    const fs = wx.getFileSystemManager();
    const path = wx.env.USER_DATA_PATH + '/sublet-ledger-backup.json';
    fs.writeFile({
      filePath: path,
      data: text,
      encoding: 'utf8',
      success: function () {
        if (wx.shareFileMessage) {
          wx.shareFileMessage({ filePath: path, fail: function () {} });
        }
      }
    });
  },
  onJson: function (e) { this.setData({ jsonText: e.detail.value }); },
  importJson: function () {
    const that = this;
    if (!String(this.data.jsonText || '').trim()) return toast('请先粘贴备份 JSON 或选择文件');
    wx.showModal({
      title: '确认从 JSON 恢复',
      content: '将用备份内容覆盖当前账本全部数据，是否继续？',
      success: function (res) {
        if (!res.confirm) return;
        try {
          backup.importBackup(that.data.jsonText);
          const meta = db.getMeta() || {};
          that.setData({ last_backup_at: meta.last_backup_at || '' });
          toast('恢复成功');
        } catch (e) {
          toast(e.message || '恢复失败，账本未改动');
        }
      }
    });
  },
  pickFile: function () {
    const that = this;
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      success: function (res) {
        const file = res.tempFiles[0];
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: function (r) {
            const text = r.data;
            if ((file.name || '').indexOf('.json') >= 0 || String(text).trim()[0] === '{') {
              that.setData({ jsonText: text });
              toast('已读取 JSON，请点校验并恢复');
            } else {
              that.setData({ csvText: text });
              that.previewCsv();
            }
          },
          fail: function () {
            toast('读取文件失败，请确认文件为 UTF-8 编码');
          }
        });
      }
    });
  },
  onCsv: function (e) { this.setData({ csvText: e.detail.value }); },
  previewCsv: function () {
    const preview = previewImport(this.data.csvText);
    this.setData({ preview: preview });
    if (!preview.ok) toast(preview.errors[0] || '校验失败');
  },
  applyCsv: function () {
    const that = this;
    if (!String(this.data.csvText || '').trim()) return toast('请先选择或粘贴 CSV 内容');
    wx.showModal({
      title: '确认批量导入',
      content: '将把校验通过的房源与租客追加写入当前账本，是否继续？',
      success: function (res) {
        if (!res.confirm) return;
        try {
          const result = applyImport(that.data.csvText);
          that.setData({ preview: null, csvText: '' });
          toast('已导入 ' + result.row_count + ' 行');
        } catch (e) {
          toast(e.message || '导入失败，账本未改动');
        }
      }
    });
  },
  resetDemo: function () {
    const that = this;
    wx.showModal({
      title: '重置演示数据',
      content: '将覆盖当前账本为模拟数据，是否继续？',
      success: function (res) {
        if (res.confirm) {
          resetDemo();
          const meta = db.getMeta() || {};
          that.setData({ last_backup_at: meta.last_backup_at || '' });
          toast('已重置演示数据');
        }
      }
    });
  },
  clearReal: function () {
    const that = this;
    wx.showModal({
      title: '清空并正式记账',
      content: '将删除当前全部数据，且不可从本机找回。请先确认已备份。',
      success: function (res) {
        if (res.confirm) {
          clearForReal();
          that.setData({ last_backup_at: '' });
          toast('已清空');
        }
      }
    });
  }
});
