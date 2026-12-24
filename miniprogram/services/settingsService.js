const db = require('../storage/db');

const VOICE_LANGS = ['zh-CN', 'zh-TW', 'en-US', 'ja-JP'];
const VOICE_ENGINES = ['wechat_system_free', 'cloud_ai_reserved'];
const SYNC_MODES = ['auto', 'domestic_only', 'overseas_only'];
const PET_IDS = ['kaidan', 'magao', 'maqiu'];
const SYNC_PROVIDERS = ['wxcloud', 'http'];

const VOICE_DEFAULTS = {
  voice_enabled: true,
  voice_lang: 'zh-CN',
  voice_engine: 'wechat_system_free',
  voice_confirm_vibrate: true
};

const SYNC_DEFAULTS = {
  sync_enabled: false,
  provider: 'wxcloud',
  sync_mode: 'auto',
  sync_domestic_url: '',
  sync_overseas_url: '',
  sync_workspace_id: 'demo-family-space',
  sync_token: '',
  wxCloudEnvId: 'your-cloud-env-id',
  wxCloudFunctionName: 'syncLedger',
  sync_last_at: '',
  sync_last_endpoint: '',
  sync_last_route_label: ''
};

const PET_DEFAULTS = {
  pet_assistant_enabled: true,
  pet_assistant_active: 'kaidan'
};

// v0.7.0 云端 AI：默认关闭。这里只列微信「小程序成长计划」赠送额度可以抵扣的模型，
// 其他模型（如 deepseek-v3、hunyuan-turbos）不消耗赠送额度，选了可能走套餐计费，因此不开放。
const AI_MODELS = ['deepseek-v4.1-flash', 'hy4-flash', 'hy4'];

const ACCOUNT_TIERS = ['free', 'pro', 'vip'];
const ACCOUNT_ROLES = ['owner', 'member'];
const ACCOUNT_DEFAULTS = {
  account_mode_enabled: false,
  account_logged_in: false,
  account_openid_hash: '',
  account_nickname: '房东本人',
  account_tier: 'free',
  account_expires_at: '',
  account_own_workspace_id: '',
  account_role: 'owner',
  account_members: []
};

const AI_DEFAULTS = {
  ai_cloud_enabled: false,
  ai_model: 'deepseek-v4.1-flash'
};

function asBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return true;
}

function asString(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function firstDefined(values, fallback) {
  for (let i = 0; i < values.length; i++) {
    if (values[i] !== undefined && values[i] !== null) return values[i];
  }
  return fallback;
}

function normalizeSettings(input) {
  const settings = Object.assign({}, input || {});
  settings.voice_enabled = asBool(settings.voice_enabled, VOICE_DEFAULTS.voice_enabled);
  settings.voice_confirm_vibrate = asBool(settings.voice_confirm_vibrate, VOICE_DEFAULTS.voice_confirm_vibrate);
  settings.voice_lang = VOICE_LANGS.indexOf(settings.voice_lang) >= 0 ? settings.voice_lang : VOICE_DEFAULTS.voice_lang;
  settings.voice_engine = VOICE_ENGINES.indexOf(settings.voice_engine) >= 0 ? settings.voice_engine : VOICE_DEFAULTS.voice_engine;
  settings.sync_enabled = asBool(firstDefined([settings.sync_enabled, settings.enabled], SYNC_DEFAULTS.sync_enabled), SYNC_DEFAULTS.sync_enabled);
  settings.enabled = settings.sync_enabled;
  // v0.6.1: 同步通道 wxcloud（微信云开发，国内推荐）/ http（Cloudflare 双线）
  settings.provider = SYNC_PROVIDERS.indexOf(settings.provider) >= 0 ? settings.provider : SYNC_DEFAULTS.provider;
  const modeRaw = firstDefined([settings.sync_mode, settings.routeMode], SYNC_DEFAULTS.sync_mode);
  settings.sync_mode = SYNC_MODES.indexOf(modeRaw) >= 0 ? modeRaw : SYNC_DEFAULTS.sync_mode;
  settings.routeMode = settings.sync_mode;
  settings.sync_domestic_url = asString(firstDefined([settings.sync_domestic_url, settings.domesticUrl], SYNC_DEFAULTS.sync_domestic_url), SYNC_DEFAULTS.sync_domestic_url).trim();
  settings.domesticUrl = settings.sync_domestic_url;
  // Allow explicitly clearing sync_overseas_url ('') instead of silently restoring default
  const overseasRaw = firstDefined([settings.sync_overseas_url, settings.overseasUrl], undefined);
  settings.sync_overseas_url = overseasRaw === undefined
    ? SYNC_DEFAULTS.sync_overseas_url
    : String(overseasRaw).trim();
  settings.overseasUrl = settings.sync_overseas_url;
  settings.sync_workspace_id = asString(firstDefined([settings.sync_workspace_id, settings.workspaceId], SYNC_DEFAULTS.sync_workspace_id), SYNC_DEFAULTS.sync_workspace_id).trim() || SYNC_DEFAULTS.sync_workspace_id;
  settings.workspaceId = settings.sync_workspace_id;
  settings.sync_token = asString(firstDefined([settings.sync_token, settings.syncToken], SYNC_DEFAULTS.sync_token), SYNC_DEFAULTS.sync_token).trim();
  settings.syncToken = settings.sync_token;
  settings.wxCloudEnvId = asString(settings.wxCloudEnvId, SYNC_DEFAULTS.wxCloudEnvId).trim() || SYNC_DEFAULTS.wxCloudEnvId;
  settings.wxCloudFunctionName = asString(settings.wxCloudFunctionName, SYNC_DEFAULTS.wxCloudFunctionName).trim() || SYNC_DEFAULTS.wxCloudFunctionName;
  settings.sync_last_at = asString(settings.sync_last_at, SYNC_DEFAULTS.sync_last_at);
  settings.sync_last_endpoint = asString(settings.sync_last_endpoint, SYNC_DEFAULTS.sync_last_endpoint);
  settings.sync_last_route_label = asString(settings.sync_last_route_label, SYNC_DEFAULTS.sync_last_route_label);
  settings.pet_assistant_enabled = asBool(settings.pet_assistant_enabled, PET_DEFAULTS.pet_assistant_enabled);
  settings.pet_assistant_active = PET_IDS.indexOf(settings.pet_assistant_active) >= 0
    ? settings.pet_assistant_active
    : PET_DEFAULTS.pet_assistant_active;
  settings.ai_cloud_enabled = asBool(settings.ai_cloud_enabled, AI_DEFAULTS.ai_cloud_enabled);
  settings.ai_model = AI_MODELS.indexOf(settings.ai_model) >= 0 ? settings.ai_model : AI_DEFAULTS.ai_model;
  settings.account_mode_enabled = asBool(settings.account_mode_enabled, ACCOUNT_DEFAULTS.account_mode_enabled);
  settings.account_logged_in = asBool(settings.account_logged_in, ACCOUNT_DEFAULTS.account_logged_in);
  settings.account_openid_hash = asString(settings.account_openid_hash, ACCOUNT_DEFAULTS.account_openid_hash).trim();
  settings.account_nickname = asString(settings.account_nickname, ACCOUNT_DEFAULTS.account_nickname).trim() || ACCOUNT_DEFAULTS.account_nickname;
  settings.account_tier = ACCOUNT_TIERS.indexOf(settings.account_tier) >= 0 ? settings.account_tier : ACCOUNT_DEFAULTS.account_tier;
  settings.account_expires_at = asString(settings.account_expires_at, ACCOUNT_DEFAULTS.account_expires_at).trim();
  settings.account_own_workspace_id = asString(settings.account_own_workspace_id, ACCOUNT_DEFAULTS.account_own_workspace_id).trim();
  settings.account_role = ACCOUNT_ROLES.indexOf(settings.account_role) >= 0 ? settings.account_role : ACCOUNT_DEFAULTS.account_role;
  settings.account_members = Array.isArray(settings.account_members) ? settings.account_members : [];
  return settings;
}

function missingManagedFields(current) {
  const keys = Object.keys(VOICE_DEFAULTS)
    .concat(Object.keys(SYNC_DEFAULTS))
    .concat(Object.keys(PET_DEFAULTS))
    .concat(Object.keys(AI_DEFAULTS))
    .concat(Object.keys(ACCOUNT_DEFAULTS));
  return keys.some(function (key) {
    return current[key] === undefined;
  });
}

function getSettings() {
  const current = db.list('app_settings')[0] || {};
  return normalizeSettings(current);
}

function ensureVoiceDefaults() {
  return ensureSettingsDefaults();
}

function ensureSettingsDefaults() {
  const current = db.list('app_settings')[0];
  if (!current) {
    return db.upsert('app_settings', normalizeSettings({
      reminder_days: 7,
      backup_warn_days: 7,
      currency: 'CNY',
      default_payment_day: 1,
      remind_footer_text: '转账后请告知一声，谢谢。',
      whole_unit_room_name: '整套'
    }));
  }
  const next = normalizeSettings(current);
  // v0.7.3：旧安装残留的默认海外地址，未使用 HTTP 通道时清掉
  if (next.provider !== 'http' && next.sync_overseas_url === 'https://api.sublog.cloud') {
    next.sync_overseas_url = '';
    next.overseasUrl = '';
    return db.upsert('app_settings', Object.assign({}, current, next));
  }
  if (missingManagedFields(current)) return db.upsert('app_settings', Object.assign({}, current, next));
  return next;
}

function saveSettings(patch) {
  const current = db.list('app_settings')[0] || {};
  return db.upsert('app_settings', normalizeSettings(Object.assign({}, current, patch || {})));
}

function saveVoiceSettings(patch) {
  return saveSettings(patch || {});
}

function saveSyncSettings(patch) {
  const incoming = Object.assign({}, patch || {});
  const current = normalizeSettings(db.list('app_settings')[0] || {});
  const incomingWorkspace = firstDefined([incoming.sync_workspace_id, incoming.workspaceId], undefined);
  const workspaceChanged = incomingWorkspace !== undefined
    && (String(incomingWorkspace || '').trim() || SYNC_DEFAULTS.sync_workspace_id) !== current.sync_workspace_id;
  const providerChanged = incoming.provider !== undefined
    && SYNC_PROVIDERS.indexOf(incoming.provider) >= 0
    && incoming.provider !== current.provider;
  const incomingMode = firstDefined([incoming.sync_mode, incoming.routeMode], undefined);
  const modeChanged = incomingMode !== undefined
    && SYNC_MODES.indexOf(incomingMode) >= 0
    && incomingMode !== current.sync_mode;
  const domesticChanged = incoming.sync_domestic_url !== undefined
    && String(incoming.sync_domestic_url || '').trim() !== current.sync_domestic_url;
  const incomingOverseas = firstDefined([incoming.sync_overseas_url, incoming.overseasUrl], undefined);
  const overseasChanged = incomingOverseas !== undefined
    && String(incomingOverseas || '').trim() !== current.sync_overseas_url;
  const incomingDomestic = firstDefined([incoming.sync_domestic_url, incoming.domesticUrl], undefined);
  const domesticChanged2 = incomingDomestic !== undefined
    && String(incomingDomestic || '').trim() !== current.sync_domestic_url;
  const wxEnvChanged = incoming.wxCloudEnvId !== undefined
    && (String(incoming.wxCloudEnvId || '').trim() || SYNC_DEFAULTS.wxCloudEnvId) !== current.wxCloudEnvId;
  const wxFnChanged = incoming.wxCloudFunctionName !== undefined
    && (String(incoming.wxCloudFunctionName || '').trim() || SYNC_DEFAULTS.wxCloudFunctionName) !== current.wxCloudFunctionName;
  // 切换工作区、同步通道、云环境、线路模式或线路地址后重置同步游标，确保下次全量比对
  if ((workspaceChanged || domesticChanged || domesticChanged2 || overseasChanged || providerChanged || modeChanged || wxEnvChanged || wxFnChanged) && incoming.sync_last_at === undefined) {
    incoming.sync_last_at = '';
  }
  return saveSettings(incoming);
}

function redactSettingsForBackup(settings) {
  const next = Object.assign({}, settings || {});
  next.sync_token = '';
  if (next.syncToken !== undefined) next.syncToken = '';
  next.sync_token_redacted = true;
  return next;
}

module.exports = {
  VOICE_DEFAULTS,
  SYNC_DEFAULTS,
  PET_DEFAULTS,
  AI_DEFAULTS,
  ACCOUNT_TIERS,
  ACCOUNT_DEFAULTS,
  AI_MODELS,
  VOICE_LANGS,
  VOICE_ENGINES,
  SYNC_MODES,
  SYNC_PROVIDERS,
  PET_IDS,
  normalizeSettings,
  getSettings,
  ensureVoiceDefaults,
  ensureSettingsDefaults,
  saveSettings,
  saveVoiceSettings,
  saveSyncSettings,
  redactSettingsForBackup
};
