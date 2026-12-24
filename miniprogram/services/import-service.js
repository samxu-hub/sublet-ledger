const db = require('../storage/db');
const { parseImportText } = require('../domain/import-csv');
const propertyService = require('./property-service');
const contractService = require('./contract-service');

function previewImport(text) {
  return parseImportText(text);
}

function applyImport(text) {
  const parsed = parseImportText(text);
  if (!parsed.ok) {
    const err = new Error(parsed.errors.join('\n'));
    err.parsed = parsed;
    throw err;
  }
  const prevCollections = db.exportCollections(true);
  const prevMeta = JSON.parse(JSON.stringify(db.getMeta() || {}));
  try {
    const propertyMap = {};
    const landlordMap = {};
    parsed.records.forEach(function (row) {
      const landlordKey = row.landlord_name + '::' + (row.landlord_phone || '');
      let landlord = landlordMap[landlordKey];
      if (!landlord) {
        landlord = db.list('landlords').find(function (l) {
          return l.name === row.landlord_name && (!row.landlord_phone || l.phone === row.landlord_phone);
        });
        if (!landlord) {
          landlord = propertyService.saveLandlord({
            name: row.landlord_name,
            phone: row.landlord_phone
          });
        }
        landlordMap[landlordKey] = landlord;
      }

      let property = propertyMap[row.property_name];
      if (!property) {
        property = db.list('properties').find(function (p) {
          return p.name === row.property_name && p.status !== 'archived';
        });
        if (!property) {
          const saved = propertyService.saveProperty({
            name: row.property_name,
            address: row.address,
            rent_mode: row.rent_mode,
            room_codes: row.rent_mode === 'shared' ? [row.room_code] : undefined
          });
          property = saved.property;
        }
        propertyMap[row.property_name] = property;
        const hasActivePayable = db.list('payable_contracts').some(function (c) {
          return c.property_id === property.id && c.status === 'active';
        });
        if (!hasActivePayable) {
          contractService.savePayableContract({
            property_id: property.id,
            landlord_id: landlord.id,
            start_date: row.payable_start,
            end_date: row.payable_end,
            monthly_rent_fen: row.payable_monthly_rent_fen,
            deposit_fen: row.payable_deposit_fen,
            payment_cycle: row.payment_cycle,
            payment_day: 1,
            status: 'active'
          });
        }
      }

      let room = db.list('rooms').find(function (r) {
        return r.property_id === property.id && r.room_code === row.room_code;
      });
      if (!room) {
        room = propertyService.saveRoom({
          property_id: property.id,
          name: row.room_name,
          room_code: row.room_code,
          is_whole_unit_default: row.rent_mode === 'whole',
          status: 'vacant',
          sort_order: 0
        });
      } else if (row.room_name && room.name !== row.room_name) {
        room = propertyService.saveRoom(Object.assign({}, room, { name: row.room_name }));
      }

      if (row.tenant_name) {
        let tenant = db.list('tenants').find(function (t) {
          return t.name === row.tenant_name && (!row.tenant_phone || t.phone === row.tenant_phone);
        });
        if (!tenant) {
          tenant = propertyService.saveTenant({
            name: row.tenant_name,
            phone: row.tenant_phone
          });
        }
        const hasActiveLease = db.list('receivable_contracts').some(function (c) {
          return c.room_id === room.id && c.status === 'active';
        });
        if (!hasActiveLease) contractService.saveReceivableContract({
          property_id: property.id,
          room_id: room.id,
          tenant_id: tenant.id,
          start_date: row.lease_start,
          end_date: row.lease_end,
          monthly_rent_fen: row.monthly_rent_fen,
          deposit_fen: row.deposit_fen,
          payment_day: row.payment_day,
          utility_settle_mode: 'meter_plus_share',
          status: 'active'
        });
      }
    });
    return {
      property_count: Object.keys(propertyMap).length,
      row_count: parsed.records.length
    };
  } catch (err) {
    db.importCollections(prevCollections);
    db.setMeta(prevMeta);
    throw err;
  }
}

module.exports = {
  previewImport,
  applyImport
};
