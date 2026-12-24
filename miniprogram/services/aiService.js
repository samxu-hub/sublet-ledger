// v0.7.0 统一 AI 层：云端 AI（微信云开发赠送额度）可选，任何失败都自动回到本地智能引擎。
const engine = require('../domain/aiEngine');
const settingsService = require('./settingsService');
const db = require('../storage/db');
const { loadSnapshot } = require('./snapshot');
const { today } = require('../utils/date');

const FREE_QUOTA_EXPIRES = '2027-06-24';
const TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 600;
const IMAGE_MODEL = 'hy-image-v3.5-preview';
const BADGE = { cloud: '云端 AI', local: '本地智能引擎' };

function getAiConfig() {
  const s = settingsService.getSettings();
  return { enabled: s.ai_cloud_enabled === true, model: s.ai_model, expires: FREE_QUOTA_EXPIRES };
}

function saveAiConfig(patch) {
  return settingsService.saveSettings(patch || {});
}

function cloudSdk() {
  try {
    if (typeof wx !== 'undefined' && wx.cloud && wx.cloud.extend && wx.cloud.extend.AI && typeof wx.cloud.extend.AI.createModel === 'function') {
      return wx.cloud.extend.AI;
    }
  } catch (e) {}
  return null;
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isExpired() {
  return today() > FREE_QUOTA_EXPIRES;
}

function isTransient(err) {
  if (!err || err.code === 'TIMEOUT') return false; // 已经等了 15 秒，直接用本地结果更快
  const status = Number(err.status || err.statusCode || 0);
  if (status >= 500) return true;
  const msg = [err.code, err.errCode, err.message, err.errMsg].filter(Boolean).join(' ');
  if (/EXCEED_CONCURRENT_REQUEST_LIMIT/i.test(msg)) return true;
  if (status >= 400) return false;
  if (/quota|额度|余额|unauthori|forbidden|permission|denied|invalid|not.?found|not.?support|not.?exist|未开通|未启用/i.test(msg)) return false;
  return /network|request:fail|socket|connection|reset|timeout|busy|temporar|unavailable|5\d\d/i.test(msg);
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () { reject(codedError('TIMEOUT', '云端 AI 响应超时')); }, ms);
    promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e || new Error('云端 AI 调用失败')); });
  });
}

// 唯一的重试入口：最多 1 次，且只针对临时故障
function invokeOnceMore(run, options) {
  const o = options || {};
  const attempt = function () {
    return withTimeout(Promise.resolve().then(run), o.timeout_ms || TIMEOUT_MS);
  };
  return attempt().catch(function (err) {
    if (!isTransient(err)) throw err;
    return new Promise(function (r) { setTimeout(r, o.retry_delay_ms === undefined ? RETRY_DELAY_MS : o.retry_delay_ms); }).then(attempt);
  });
}

function assertCloudReady(force) {
  if (!force && !getAiConfig().enabled) throw codedError('DISABLED', '云端 AI 未开启');
  if (isExpired()) throw codedError('EXPIRED', '赠送额度已到期，已自动停用云端 AI');
  const sdk = cloudSdk();
  if (!sdk) throw codedError('UNAVAILABLE', '当前微信版本不支持云端 AI');
  return sdk;
}

function readContent(res) {
  const choice = res && res.choices && res.choices[0];
  const content = (choice && choice.message && choice.message.content) || (res && res.text) || '';
  return String(content).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/** 发送前统一脱敏。返回云端文字；失败时抛错，由 withFallback 接住。 */
function callCloud(messages, options) {
  const o = options || {};
  return Promise.resolve().then(function () {
    const sdk = assertCloudReady(o.force);
    const model = getAiConfig().model;
    const safe = messages.map(function (m) {
      return { role: m.role, content: engine.sanitizePrivacy(m.content) };
    });
    return invokeOnceMore(function () {
      return sdk.createModel('cloudbase').generateText({ model: model, messages: safe });
    }, o);
  }).then(function (res) {
    const content = readContent(res);
    if (!content) throw codedError('EMPTY', '云端 AI 没有返回内容');
    return content;
  });
}

function knownNames() {
  const names = [];
  ['tenants', 'landlords', 'properties'].forEach(function (table) {
    db.list(table).forEach(function (r) {
      if (r.name) names.push(r.name);
      if (r.address) names.push(r.address);
      if (r.community) names.push(r.community);
    });
  });
  return names;
}

function result(source, data, reason) {
  return Object.assign({}, data, { source: source, badge: BADGE[source], fallback_reason: reason || '' });
}

/** task: { system, user, local(), accept(text) → data | null }。accept 返回空值即视为云端结果不可用。 */
function withFallback(task, options) {
  const local = task.local();
  const masked = engine.maskNames(task.user, knownNames());
  return callCloud([
    { role: 'system', content: task.system },
    { role: 'user', content: masked.text }
  ], options).then(function (text) {
    const restored = masked.restore(text);
    const data = /名称\d/.test(restored) ? null : task.accept(restored, local);
    if (!data) throw codedError('REJECTED', '云端结果未通过核对');
    return result('cloud', data);
  }).catch(function (err) {
    return result('local', local, (err && (err.code || err.message)) || 'ERROR');
  });
}

function parseSmartEntry(text, context, options) {
  const ctx = Object.assign({ today: today() }, context || {});
  const local = engine.parseSmartEntryLocal(text, ctx);
  // 付大房东、负数等明确拒绝的输入不再请求云端
  if (!String(text || '').trim() || local.type === 'payable' || /负数/.test(local.message)) {
    return Promise.resolve(result('local', local));
  }
  return withFallback({
    system: '你是二房东记账助手。把用户的话或识别出的文字转成 JSON，只输出 JSON，不要解释。今天是 ' + ctx.today + '。' +
      '格式：{"drafts":[{"type":"payment|meter|expense|contract", ...}]}。' +
      'payment: amount_yuan, waive_yuan, date；' +
      'meter: meter_type(electricity|water|gas), reading, date；' +
      'expense: category(cleaning|repair|hoa|internet|broker|other), amount_yuan, date, notes；' +
      'contract: tenant_name, start_date, end_date, rent_yuan, deposit_yuan, payment_day, pay_months, rent_free_days。' +
      '日期用 YYYY-MM-DD，金额用数字（元）。原文没有的信息留空，不要猜。' +
      (ctx.force_type ? '类型固定为 ' + ctx.force_type + '。' : ''),
    user: String(text).slice(0, 1500),
    local: function () { return local; },
    accept: function (out) {
      const json = engine.extractJson(out);
      const parsed = json && engine.normalizeCloudEntry(json, text, ctx);
      return parsed && (!ctx.force_type || parsed.type === ctx.force_type) ? parsed : null;
    }
  }, options);
}

function strings(list, max) {
  return (Array.isArray(list) ? list : []).map(function (s) { return String(s || '').trim().slice(0, 80); }).filter(Boolean).slice(0, max);
}

function triageMaintenance(issueText, roomLabel, options) {
  return withFallback({
    system: '你是出租房维修分诊助手。只输出 JSON：{"causes":["可能原因"],"checklist":["排查问题"],"urgency":"high|medium|low","reply":"发给租客的礼貌回复"}。' +
      'causes 最多 4 条，checklist 最多 6 条，reply 不超过 120 字，不承诺费用由谁承担，不给具体报价。涉及燃气、漏电先提醒安全。',
    user: '位置：' + (roomLabel || '出租房') + '\n问题：' + String(issueText || '').slice(0, 500),
    local: function () { return engine.buildMaintenanceTriageLocal(issueText, roomLabel); },
    accept: function (out, local) {
      const json = engine.extractJson(out);
      const checklist = json && strings(json.checklist, 6);
      const reply = json && String(json.reply || '').trim().slice(0, 300);
      if (!checklist || !checklist.length || !reply) return null;
      // 本地判定为紧急的（燃气、漏电、漏水）不允许云端降级，安全提示也必须保留
      const danger = local.urgency === 'high';
      const urgency = danger ? 'high' : engine.URGENCY_LABEL[json.urgency] ? json.urgency : local.urgency;
      return Object.assign({}, local, {
        causes: strings(json.causes, 4).length ? strings(json.causes, 4) : local.causes,
        checklist: danger ? local.checklist.slice(0, 2).concat(checklist).slice(0, 8) : checklist,
        urgency: urgency,
        urgency_label: engine.URGENCY_LABEL[urgency],
        reply: danger ? local.reply : reply
      });
    }
  }, options);
}

function generateListing(property, room, platform, options) {
  const styles = { xiaohongshu: '小红书种草风，有标题、少量表情和话题标签', xianyu: '闲鱼高性价比风，信息直接、突出价格', moments: '朋友圈简洁风，三四句话' };
  const local = engine.generateListingCopyLocal(property, room, platform);
  return withFallback({
    system: '你是租房文案写手。根据给出的事实改写一篇招租文案，风格：' + (styles[platform] || styles.moments) + '。' +
      '只能用给出的事实，不得新增地铁、装修、家电、价格等信息，不写详细门牌号。直接输出文案。',
    user: local,
    local: function () { return { text: local }; },
    accept: function (out) {
      return out.length >= 20 && out.length <= 1200 && engine.amountsSupported(out, local) ? { text: out } : null;
    }
  }, options);
}

function generateReminder(bill, tone, options) {
  const local = engine.generateReminderCopyLocal(bill, tone);
  const names = { gentle: '温和体贴', formal: '正式但不威胁', renewal: '商量续租' };
  return withFallback({
    system: '你帮房东润色一条发给租客的微信消息，语气：' + (names[tone] || names.gentle) + '。' +
      '必须原样保留房间、金额、日期，不得新增金额或威胁性内容。直接输出消息。',
    user: local,
    local: function () { return { text: local }; },
    accept: function (out) {
      const cents = Number(bill.balance_cents !== undefined ? bill.balance_cents : bill.balance_fen) || 0;
      const yuan = String(cents / 100);
      const keepsAmount = !cents || tone === 'renewal' || out.replace(/,/g, '').indexOf(yuan) >= 0;
      return keepsAmount && out.length <= 800 && engine.amountsSupported(out, local) ? { text: out } : null;
    }
  }, options);
}

function healthFacts(h) {
  const y = function (fen) { return ((Number(fen) || 0) / 100).toFixed(2) + ' 元'; };
  return ['月份 ' + h.month, '健康分 ' + h.score, '出租率 ' + h.occupancy_rate + '%', '收款率 ' + h.collection_rate + '%',
    '本月应收 ' + y(h.total_receivable_fen), '本月未收 ' + y(h.outstanding_fen), '本月应付大房东 ' + y(h.total_payable_fen),
    '杂费 ' + y(h.misc_expense_fen), '真实净利 ' + y(h.true_net_profit_fen), '逾期 ' + h.overdue_count + ' 笔共 ' + y(h.overdue_fen),
    '未来30天待收 ' + y(h.incoming_30d_fen), '未来30天待付 ' + y(h.upcoming_payable_fen)]
    .concat(h.comments).join('\n');
}

function commentHealth(summary, options) {
  const local = summary.comments.join('\n');
  const facts = healthFacts(summary);
  return withFallback({
    system: '你是二房东经营顾问。根据事实给出 3 条以内、可马上执行的建议，每条一行，不超过 40 字。不得编造或重新计算金额。',
    user: facts,
    local: function () { return { text: local }; },
    accept: function (out) { return out.length <= 600 && engine.amountsSupported(out, facts) ? { text: out } : null; }
  }, options);
}

function askPetAssistant(question, options) {
  const snapshot = loadSnapshot();
  const local = engine.answerPetAssistantLocal(question, snapshot);
  if (!String(question || '').trim()) return Promise.resolve(result('local', local));
  let facts = '';
  try {
    facts = healthFacts(engine.buildMonthlyHealthSummary(snapshot));
  } catch (e) {}
  const material = '账本事实：\n' + facts + '\n\n本地引擎的回答：\n' + (local.intent === 'unknown' ? '（无）' : local.answer);
  return withFallback({
    system: '你是二房东账本里的猫咪管家，说话简短亲切。只能依据给出的账本事实和本地引擎回答，不得编造或重新计算金额；事实里没有就直说不知道。' +
      '遇到纠纷只给沟通建议，不建议换锁、断水断电。不超过 180 字。',
    user: material + '\n\n问题：' + String(question).slice(0, 200),
    local: function () { return local; },
    accept: function (out) {
      return out.length <= 800 && engine.amountsSupported(out, material + question) ? { ok: true, intent: local.intent, answer: out } : null;
    }
  }, options);
}

/** 可选：用赠送的生图额度出一张招租配图。只发文字描述，不上传任何照片。 */
function generatePosterImage(prompt, options) {
  return Promise.resolve().then(function () {
    const sdk = assertCloudReady(false);
    const text = engine.sanitizePrivacy(engine.maskNames(prompt, knownNames()).text).slice(0, 500);
    return invokeOnceMore(function () {
      return sdk.createModel({
        modelName: IMAGE_MODEL,
        modelPath: 'cloudbase/wand/hunyuan-image/v35-generation',
        extractPath: 'choices.0.delta.image'
      }).generateText({ model: IMAGE_MODEL, messages: [{ role: 'user', content: [{ type: 'text', text: text }] }] });
    }, Object.assign({ timeout_ms: 90000 }, options || {}));
  }).then(function (res) {
    const image = res && res.choices && res.choices[0] && res.choices[0].delta && res.choices[0].delta.image;
    if (!image || !image.url) throw codedError('EMPTY', '没有生成图片');
    return { ok: true, url: image.url };
  }).catch(function (err) {
    return { ok: false, url: '', reason: (err && err.code) || 'ERROR', message: explain(err && (err.code || err.message)) };
  });
}

function explain(reason) {
  const map = {
    DISABLED: '云端 AI 未开启，正在使用本地智能引擎',
    EXPIRED: '赠送额度已到期，已自动停用云端 AI',
    UNAVAILABLE: '当前微信版本或开发者工具不支持云端 AI（需基础库 3.15.1 以上）',
    TIMEOUT: '云端 AI 响应超时，已改用本地结果',
    REJECTED: '云端结果没通过金额或格式核对，已改用本地结果',
    EMPTY: '云端没有返回内容，已改用本地结果'
  };
  return map[reason] || '云端 AI 暂时不可用，已改用本地结果';
}

function testConnectivity(options) {
  const started = Date.now();
  return callCloud([{ role: 'user', content: '请只回复两个字：连通' }], Object.assign({ force: true }, options || {}))
    .then(function () {
      return { ok: true, elapsed_ms: Date.now() - started, message: '云端 AI 连通正常，用时 ' + (Date.now() - started) + ' 毫秒' };
    })
    .catch(function (err) {
      return { ok: false, elapsed_ms: Date.now() - started, reason: err.code || '', message: explain(err.code) + '。所有功能仍可离线使用。' };
    });
}

module.exports = {
  FREE_QUOTA_EXPIRES,
  BADGE,
  getAiConfig,
  saveAiConfig,
  isTransient,
  callCloud,
  explain,
  parseSmartEntry,
  triageMaintenance,
  generateListing,
  generateReminder,
  commentHealth,
  askPetAssistant,
  generatePosterImage,
  testConnectivity
};
