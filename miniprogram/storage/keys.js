const COLLECTIONS = [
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
  'inspection_checklists',
  'attachments',
  'app_settings',
  'schema_migrations'
];

// v0.7.0 新增集合：旧备份里没有它们，校验和按缺省处理
const COLLECTIONS_ADDED_V070 = [
  'maintenance_tickets',
  'misc_expenses',
  'prospect_leads',
  'inspection_checklists'
];

const META_KEY = 'db.meta';
const SCHEMA_VERSION = '1.0.0';
const APP_VERSION = '0.8.0';

function collectionKey(name) {
  return 'db.' + name;
}

module.exports = {
  COLLECTIONS,
  COLLECTIONS_ADDED_V070,
  META_KEY,
  SCHEMA_VERSION,
  APP_VERSION,
  collectionKey
};
