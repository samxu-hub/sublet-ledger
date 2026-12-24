// v0.7.0 本地智能引擎：全部为纯函数，不联网、不读写账本，可在 Node 里直接测试。
const privacy = require('./ai/privacy');
const smartEntry = require('./ai/smartEntry');
const templates = require('./ai/templates');
const insights = require('./ai/insights');

function moneyNumbers(text) {
  const out = [];
  String(text || '').replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/[¥￥]\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:元|块)/g, function (m, a, b) {
      out.push(Math.round(Number(a || b) * 100));
      return m;
    });
  return out;
}

// 云端生成的文字里，每一个金额都必须能在本地事实中找到，否则弃用云端结果
function amountsSupported(text, facts) {
  const allowed = moneyNumbers(facts);
  return moneyNumbers(text).every(function (n) { return allowed.indexOf(n) >= 0; });
}

function extractJson(text) {
  const src = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = src.indexOf('{');
  const end = src.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(src.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

module.exports = Object.assign({}, privacy, smartEntry, templates, insights, { amountsSupported, extractJson });
