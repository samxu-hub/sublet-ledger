// 选图并保存到本机长期目录。照片只留在本机，不上传。
function persist(tempPath) {
  return new Promise(function (resolve) {
    try {
      wx.getFileSystemManager().saveFile({
        tempFilePath: tempPath,
        success: function (res) { resolve(res.savedFilePath || tempPath); },
        fail: function () { resolve(tempPath); }
      });
    } catch (e) {
      resolve(tempPath);
    }
  });
}

/** 返回保存后的本机路径数组；用户取消时返回空数组。 */
function choosePhotos(count) {
  return new Promise(function (resolve, reject) {
    if (typeof wx === 'undefined' || !wx.chooseMedia) {
      reject(new Error('当前微信版本不支持选图'));
      return;
    }
    wx.chooseMedia({
      count: count || 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        Promise.all((res.tempFiles || []).map(function (f) { return persist(f.tempFilePath); })).then(resolve, reject);
      },
      fail: function (err) {
        const msg = String((err && err.errMsg) || '');
        if (/cancel/i.test(msg)) resolve([]);
        else if (/privacy|scope/i.test(msg)) reject(new Error('请先在公众平台「用户隐私保护指引」里勾选照片权限'));
        else reject(new Error('没有拿到照片，请检查相机和相册权限'));
      }
    });
  });
}

module.exports = { choosePhotos };
