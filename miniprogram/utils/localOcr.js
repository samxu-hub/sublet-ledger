// 用微信 VisionKit 在手机本机识别图片文字（基础库 2.27.0 以上，免费）。照片不上传到任何服务器。
const MAX_SIDE = 1280;
const TIMEOUT_MS = 8000;

function supported() {
  return typeof wx !== 'undefined' && !!wx.createVKSession && !!wx.createOffscreenCanvas;
}

function loadPixels(path) {
  return new Promise(function (resolve, reject) {
    wx.getImageInfo({
      src: path,
      success: function (info) {
        const scale = Math.min(1, MAX_SIDE / Math.max(info.width, info.height));
        const width = Math.max(1, Math.round(info.width * scale));
        const height = Math.max(1, Math.round(info.height * scale));
        const canvas = wx.createOffscreenCanvas({ type: '2d', width: width, height: height });
        const ctx = canvas.getContext('2d');
        const image = canvas.createImage();
        image.onload = function () {
          try {
            ctx.drawImage(image, 0, 0, width, height);
            resolve({ frameBuffer: ctx.getImageData(0, 0, width, height).data.buffer, width: width, height: height });
          } catch (e) {
            reject(e);
          }
        };
        image.onerror = function () { reject(new Error('图片读取失败')); };
        image.src = path;
      },
      fail: function () { reject(new Error('图片读取失败')); }
    });
  });
}

function recognizeText(path) {
  if (!supported()) return Promise.reject(new Error('当前设备不支持本机识字'));
  return loadPixels(path).then(function (pixels) {
    return new Promise(function (resolve, reject) {
      const session = wx.createVKSession({ track: { OCR: { mode: 2 } } });
      let finished = false;
      const finish = function (fn, value) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { session.destroy(); } catch (e) {}
        fn(value);
      };
      const timer = setTimeout(function () { finish(reject, new Error('没有识别到文字')); }, TIMEOUT_MS);
      session.on('updateAnchors', function (anchors) {
        const text = (anchors || []).map(function (a) { return a.text; }).filter(Boolean).join('\n');
        if (text) finish(resolve, text);
      });
      session.start(function (errno) {
        if (errno) finish(reject, new Error('本机识字启动失败'));
        else session.runOCR(pixels);
      });
    });
  });
}

module.exports = { supported, recognizeText };
