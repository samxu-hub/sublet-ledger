// v0.8.0 房东多账号三档会员权限模型（普通版 / 专业房东版 / VIP 旗舰版）

const TIER_ORDER = ['free', 'pro', 'vip'];

const TIER_CONFIGS = {
  free: {
    id: 'free',
    name: '普通版',
    badge: '普通版',
    tagline: '单机自用入门 · 适合小规模试记账',
    price_label: '免费',
    max_properties: 2,
    max_rooms: 10,
    max_members: 1,
    features: {
      cloud_sync: false,
      family_share: false,
      ai_toolbox: true,
      ai_cloud: false,
      csv_io: false,
      team_manage: false
    },
    highlights: [
      '最多管理 2 套房源 / 10 间房',
      '仅限本人单机使用（1 人）',
      '本地规则引擎抄表、收租与 JSON 备份',
      '不含云同步、家人共享与云端 AI'
    ]
  },
  pro: {
    id: 'pro',
    name: '专业房东版',
    badge: '专业版',
    tagline: '成长型二房东主力方案 · 夫妻双机共享',
    price_label: '专业档',
    max_properties: 15,
    max_rooms: 80,
    max_members: 2,
    features: {
      cloud_sync: true,
      family_share: true,
      ai_toolbox: true,
      ai_cloud: true,
      csv_io: true,
      team_manage: false
    },
    highlights: [
      '最多管理 15 套房源 / 80 间房',
      '支持 2 人双机微信云同步（夫妻/家人共记）',
      '解锁全套 AI 管家 + 免费云端 AI 润色',
      '支持 CSV 批量导入导出与经营体检'
    ]
  },
  vip: {
    id: 'vip',
    name: 'VIP 旗舰版',
    badge: 'VIP 旗舰',
    tagline: '职业二房东与合伙团队 · 不限房源多机协同',
    price_label: 'VIP 档',
    max_properties: -1,
    max_rooms: -1,
    max_members: 8,
    features: {
      cloud_sync: true,
      family_share: true,
      ai_toolbox: true,
      ai_cloud: true,
      csv_io: true,
      team_manage: true
    },
    highlights: [
      '房源数量与房间数量不限',
      '支持最多 8 人合伙人/家人多机协同记账',
      '主房东可随时查看与移除授权共享成员',
      '全量 AI 管家、云端同步、CSV 批量导入导出'
    ]
  }
};

const FEATURE_META = {
  cloud_sync: { label: '微信云同步', required_tier: 'pro' },
  family_share: { label: '家人/合伙人双机共享', required_tier: 'pro' },
  ai_toolbox: { label: 'AI 全能工具箱', required_tier: 'free' },
  ai_cloud: { label: '云端 AI 润色与增强识别', required_tier: 'pro' },
  csv_io: { label: 'CSV 批量导入导出', required_tier: 'pro' },
  team_manage: { label: '多成员团队管理', required_tier: 'vip' }
};

function isValidTier(tierId) {
  return TIER_ORDER.indexOf(String(tierId || '')) >= 0;
}

function getTierConfig(tierId) {
  const key = isValidTier(tierId) ? String(tierId) : 'free';
  return TIER_CONFIGS[key];
}

function listTierConfigs() {
  return TIER_ORDER.map(function (id) {
    return TIER_CONFIGS[id];
  });
}

function isTierExpired(expiresAt, nowIso) {
  if (!expiresAt) return false;
  const expMs = Date.parse(String(expiresAt));
  if (!isFinite(expMs)) return false;
  const nowMs = nowIso ? Date.parse(String(nowIso)) : Date.now();
  return expMs < (isFinite(nowMs) ? nowMs : Date.now());
}

function resolveEffectiveTier(account, nowIso) {
  const raw = account && account.tier ? String(account.tier) : 'free';
  if (!isValidTier(raw) || raw === 'free') return 'free';
  if (isTierExpired(account && account.expires_at, nowIso)) return 'free';
  return raw;
}

function checkQuota(tierId, kind, currentCount) {
  const cfg = getTierConfig(tierId);
  const count = Math.max(0, Number(currentCount) || 0);
  let limit = -1;
  let label = '项目';
  if (kind === 'properties') {
    limit = cfg.max_properties;
    label = '房源';
  } else if (kind === 'rooms') {
    limit = cfg.max_rooms;
    label = '房间';
  } else if (kind === 'members') {
    limit = cfg.max_members;
    label = '共享成员';
  }
  const unlimited = limit < 0;
  const allowed = unlimited || count < limit;
  const nextTier = cfg.id === 'free' ? '专业房东版' : 'VIP 旗舰版';
  return {
    allowed: allowed,
    unlimited: unlimited,
    limit: limit,
    current: count,
    tier: cfg.id,
    tier_name: cfg.name,
    message: allowed
      ? ''
      : '当前「' + cfg.name + '」最多支持 ' + limit + ' 个' + label + '，升级至「' + nextTier + '」即可继续新增'
  };
}

function hasFeature(tierId, featureKey) {
  const cfg = getTierConfig(tierId);
  const meta = FEATURE_META[featureKey] || { label: String(featureKey || '该功能'), required_tier: 'pro' };
  const allowed = !!(cfg.features && cfg.features[featureKey]);
  const reqCfg = getTierConfig(meta.required_tier);
  return {
    allowed: allowed,
    tier: cfg.id,
    tier_name: cfg.name,
    required_tier: reqCfg.id,
    required_tier_name: reqCfg.name,
    message: allowed
      ? ''
      : '「' + meta.label + '」需要「' + reqCfg.name + '」及以上权限，请在「房东账号与会员方案」升级'
  };
}

function maskOpenId(value) {
  const text = String(value || '').trim();
  if (!text) return '未登录';
  if (text.length <= 10) return text;
  return text.slice(0, 6) + '…' + text.slice(-4);
}

module.exports = {
  TIER_ORDER,
  TIER_CONFIGS,
  FEATURE_META,
  isValidTier,
  getTierConfig,
  listTierConfigs,
  isTierExpired,
  resolveEffectiveTier,
  checkQuota,
  hasFeature,
  maskOpenId
};
