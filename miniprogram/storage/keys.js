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
  'attachments',
  'app_settings',
  'schema_migrations'
];

const META_KEY = 'db.meta';
const SCHEMA_VERSION = '1.0.0';
const APP_VERSION = '0.6.2';

function collectionKey(name) {
  return 'db.' + name;
}

module.exports = {
  COLLECTIONS,
  META_KEY,
  SCHEMA_VERSION,
  APP_VERSION,
  collectionKey
};
