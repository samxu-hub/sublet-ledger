const { exportAllCsv } = require('../../services/export-service');
const { stripBom, withBom } = require('../../utils/csv');
const { toast } = require('../../utils/nav');

function shareCsvFile(filename, text) {
  wx.setClipboardData({ data: text });
  const path = wx.env.USER_DATA_PATH + '/' + filename;
  wx.getFileSystemManager().writeFile({
    filePath: path,
    data: text,
    encoding: 'utf8',
    success: function () {
      if (wx.shareFileMessage) wx.shareFileMessage({ filePath: path, fail: function () {} });
      else toast('已复制 CSV');
    }
  });
}

Page({
  data: { text: '' },
  exportBills: function () {
    const all = exportAllCsv();
    const text = withBom('【应收账单】\n' + stripBom(all.receivable_bills) + '\n\n【应付账单】\n' + stripBom(all.payable_bills));
    this.setData({ text: text });
    shareCsvFile('bills-export.csv', text);
  },
  exportProperties: function () {
    const all = exportAllCsv();
    const text = withBom('【房源列表】\n' + stripBom(all.properties) + '\n\n【房间列表】\n' + stripBom(all.rooms));
    this.setData({ text: text });
    shareCsvFile('properties-export.csv', text);
  }
});
