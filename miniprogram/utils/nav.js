function go(url) {
  wx.navigateTo({ url: url });
}

function back() {
  wx.navigateBack({ fail: function () { wx.switchTab({ url: '/pages/workbench/index' }); } });
}

function toast(title) {
  wx.showToast({ title: title, icon: 'none' });
}

module.exports = { go, back, toast };
