const PHOTO_FIELDS = [
  'photo_path',
  'photo_paths',
  'receipt_photo_path',
  'image_data',
  'local_path',
  'photo_attachment_ids',
  'file_base64',
  'binary'
];

const SYNC_ENTITY_TYPES = [
  'properties',
  'rooms',
  'landlords',
  'landlord_contracts',
  'landlord_bills',
  'tenants',
  'tenant_contracts',
  'tenant_bills',
  'payments',
  'meter_readings',
  'moveout_settlements'
];

const ENTITY_TO_COLLECTION = {
  properties: 'properties',
  rooms: 'rooms',
  landlords: 'landlords',
  landlord_contracts: 'payable_contracts',
  landlord_bills: 'payable_bills',
  tenants: 'tenants',
  tenant_contracts: 'receivable_contracts',
  tenant_bills: 'receivable_bills',
  payments: 'payment_records',
  meter_readings: 'meter_readings',
  moveout_settlements: 'move_out_settlements',
  payable_contracts: 'payable_contracts',
  payable_bills: 'payable_bills',
  payable_payment_records: 'payable_payment_records',
  receivable_contracts: 'receivable_contracts',
  receivable_bills: 'receivable_bills',
  receivable_bill_items: 'receivable_bill_items',
  payment_records: 'payment_records',
  contract_fixed_fees: 'contract_fixed_fees',
  meters: 'meters',
  utility_allocations: 'utility_allocations',
  utility_allocation_items: 'utility_allocation_items',
  move_out_settlements: 'move_out_settlements',
  move_out_settlement_items: 'move_out_settlement_items',
  maintenance_tickets: 'maintenance_tickets',
  misc_expenses: 'misc_expenses',
  prospect_leads: 'prospect_leads',
  inspection_checklists: 'inspection_checklists'
};

const SYNC_COLLECTIONS = [
  'properties',
  'rooms',
  'landlords',
  'payable_contracts',
  'payable_bills',
  'payable_payment_records',
  'tenants',
  'receivable_contracts',
  'contract_fixed_fees',
  'receivable_bills',
  'receivable_bill_items',
  'payment_records',
  'meters',
  'meter_readings',
  'utility_allocations',
  'utility_allocation_items',
  'move_out_settlements',
  'move_out_settlement_items',
  'maintenance_tickets',
  'misc_expenses',
  'prospect_leads',
  'inspection_checklists'
];

const SYNC_MODES = ['auto', 'domestic_only', 'overseas_only'];

function isPhotoField(key) {
  return PHOTO_FIELDS.indexOf(key) >= 0;
}

function clonePlain(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value));
}

function compareUpdatedAt(left, right) {
  const a = Date.parse(left);
  const b = Date.parse(right);
  if (isFinite(a) && isFinite(b)) {
    if (a > b) return 1;
    if (a < b) return -1;
    return 0;
  }
  const sa = String(left || '');
  const sb = String(right || '');
  if (sa > sb) return 1;
  if (sa < sb) return -1;
  return 0;
}

function resolveCollection(entityType) {
  return ENTITY_TO_COLLECTION[entityType] || '';
}

function sanitizeRecordForCloud(entityType, record) {
  const source = record && typeof record === 'object' ? record : {};
  const clean = {};
  Object.keys(source).forEach(function (key) {
    if (isPhotoField(key)) return;
    clean[key] = clonePlain(source[key]);
  });
  if (source.id) clean.id = source.id;
  if (source.created_at) clean.created_at = source.created_at;
  if (source.updated_at) clean.updated_at = source.updated_at;
  clean.is_deleted = source.is_deleted === true;
  return clean;
}

function preserveLocalMedia(winner, localRecord) {
  const next = Object.assign({}, winner);
  if (!localRecord) return next;
  PHOTO_FIELDS.forEach(function (key) {
    if (localRecord[key] !== undefined) next[key] = clonePlain(localRecord[key]);
  });
  return next;
}

function mergeEntityLists(localList, remoteList) {
  const localMap = {};
  const remoteMap = {};
  (localList || []).forEach(function (row) {
    if (row && row.id) localMap[row.id] = row;
  });
  (remoteList || []).forEach(function (row) {
    if (row && row.id) remoteMap[row.id] = row;
  });

  const ids = {};
  Object.keys(localMap).forEach(function (id) { ids[id] = true; });
  Object.keys(remoteMap).forEach(function (id) { ids[id] = true; });

  const merged = [];
  const added = [];
  const updated = [];
  const keptLocal = [];

  Object.keys(ids).sort().forEach(function (id) {
    const local = localMap[id];
    const remote = remoteMap[id];
    if (local && !remote) {
      merged.push(clonePlain(local));
      keptLocal.push(id);
      return;
    }
    if (!local && remote) {
      const incoming = sanitizeRecordForCloud('', remote);
      incoming.id = remote.id;
      incoming.created_at = remote.created_at || remote.updated_at;
      incoming.updated_at = remote.updated_at;
      incoming.is_deleted = remote.is_deleted === true;
      merged.push(incoming);
      added.push(id);
      return;
    }
    const cmp = compareUpdatedAt(remote.updated_at, local.updated_at);
    if (cmp > 0) {
      const winner = preserveLocalMedia(sanitizeRecordForCloud('', remote), local);
      winner.id = local.id;
      winner.created_at = local.created_at || remote.created_at;
      winner.updated_at = remote.updated_at;
      winner.is_deleted = remote.is_deleted === true;
      merged.push(winner);
      updated.push(id);
      return;
    }
    merged.push(clonePlain(local));
    keptLocal.push(id);
  });

  return {
    merged: merged,
    added: added,
    updated: updated,
    keptLocal: keptLocal
  };
}

function normalizeHttpsUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(raw)) return '';
  return raw.replace(/\/+$/, '');
}

function selectEndpointPlan(config) {
  const settings = config || {};
  const modeRaw = settings.sync_mode !== undefined && settings.sync_mode !== null ? settings.sync_mode : settings.routeMode;
  const mode = SYNC_MODES.indexOf(modeRaw) >= 0 ? modeRaw : 'auto';
  const domestic = normalizeHttpsUrl(settings.sync_domestic_url !== undefined && settings.sync_domestic_url !== null ? settings.sync_domestic_url : settings.domesticUrl);
  // 保留 v0.5.1：显式清空的海外地址（''）不会被别名或默认值覆盖
  const overseas = normalizeHttpsUrl(settings.sync_overseas_url !== undefined && settings.sync_overseas_url !== null ? settings.sync_overseas_url : settings.overseasUrl);
  const plan = [];

  function pushCandidate(route, url) {
    if (!url) return;
    if (plan.some(function (item) { return item.url === url; })) return;
    plan.push({
      route: route,
      url: url,
      label: route === 'domestic' ? '国内线' : '海外线'
    });
  }

  if (mode === 'domestic_only') {
    pushCandidate('domestic', domestic);
  } else if (mode === 'overseas_only') {
    pushCandidate('overseas', overseas);
  } else {
    pushCandidate('domestic', domestic);
    pushCandidate('overseas', overseas);
  }
  return plan;
}

module.exports = {
  PHOTO_FIELDS,
  SYNC_ENTITY_TYPES,
  SYNC_COLLECTIONS,
  SYNC_MODES,
  ENTITY_TO_COLLECTION,
  sanitizeRecordForCloud,
  mergeEntityLists,
  selectEndpointPlan,
  normalizeHttpsUrl,
  compareUpdatedAt,
  resolveCollection
};
