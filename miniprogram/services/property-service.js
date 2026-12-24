const db = require('../storage/db');
const { loadSnapshot, alive } = require('./snapshot');
const accountService = require('./accountService');

function listProperties() {
  const snapshot = loadSnapshot();
  return alive(snapshot.properties)
    .filter(function (p) {
      return p.status !== 'archived';
    })
    .map(function (property) {
      const rooms = alive(snapshot.rooms).filter(function (r) {
        return r.property_id === property.id;
      });
      return Object.assign({}, property, {
        rooms: rooms,
        vacant_count: rooms.filter(function (r) {
          return r.status === 'vacant';
        }).length,
        occupied_count: rooms.filter(function (r) {
          return r.status === 'occupied';
        }).length
      });
    });
}

function getPropertyDetail(id) {
  const snapshot = loadSnapshot();
  const property = db.get('properties', id);
  if (!property || property.is_deleted) return null;
  const rooms = alive(snapshot.rooms)
    .filter(function (r) {
      return r.property_id === id;
    })
    .sort(function (a, b) {
      return (a.sort_order || 0) - (b.sort_order || 0);
    });
  const payable = alive(snapshot.payable_contracts).find(function (c) {
    return c.property_id === id && c.status === 'active';
  });
  const landlord = payable ? db.get('landlords', payable.landlord_id) : null;
  return { property: property, rooms: rooms, payable_contract: payable || null, landlord: landlord };
}

function saveProperty(input) {
  if (!String(input.name || '').trim()) throw new Error('请填写房源名称');
  const existing = input.id ? db.get('properties', input.id) : null;
  const isNew = !existing;
  if (isNew) accountService.assertCanAddProperty();
  const property = db.upsert('properties', {
    id: input.id,
    name: String(input.name).trim(),
    address: input.address !== undefined ? input.address : (existing ? existing.address : ''),
    community: input.community !== undefined ? input.community : (existing ? existing.community : ''),
    rent_mode: input.rent_mode || (existing ? existing.rent_mode : 'whole'),
    layout: input.layout !== undefined ? input.layout : (existing ? existing.layout : ''),
    area_sqm: input.area_sqm !== undefined ? input.area_sqm : (existing ? existing.area_sqm : ''),
    status: input.status || (existing ? existing.status : 'active'),
    notes: input.notes !== undefined ? input.notes : (existing ? existing.notes : '')
  });
  if (isNew && property.rent_mode === 'whole') {
    db.upsert('rooms', {
      property_id: property.id,
      name: '整套',
      room_code: 'WHOLE',
      is_whole_unit_default: true,
      area_sqm: property.area_sqm || '',
      status: 'vacant',
      sort_order: 0,
      notes: ''
    });
  }
  if (isNew && property.rent_mode === 'shared') {
    const codes = input.room_codes && input.room_codes.length ? input.room_codes : ['A', 'B', 'C'];
    codes.forEach(function (code, index) {
      db.upsert('rooms', {
        property_id: property.id,
        name: code + '间',
        room_code: code,
        is_whole_unit_default: false,
        area_sqm: '',
        status: 'vacant',
        sort_order: index + 1,
        notes: ''
      });
    });
  }
  return getPropertyDetail(property.id);
}

function saveRoom(input) {
  if (!String(input.name || '').trim()) throw new Error('请填写房间名称');
  const existing = input.id ? db.get('rooms', input.id) : null;
  if (!existing) accountService.assertCanAddRoom();
  return db.upsert('rooms', {
    id: input.id,
    property_id: input.property_id || (existing ? existing.property_id : ''),
    name: String(input.name).trim(),
    room_code: input.room_code !== undefined ? input.room_code : (existing ? existing.room_code : ''),
    is_whole_unit_default: input.is_whole_unit_default !== undefined ? !!input.is_whole_unit_default : (existing ? !!existing.is_whole_unit_default : false),
    area_sqm: input.area_sqm !== undefined ? input.area_sqm : (existing ? existing.area_sqm : ''),
    status: input.status !== undefined ? input.status : (existing ? existing.status : 'vacant'),
    sort_order: input.sort_order !== undefined ? input.sort_order : (existing ? existing.sort_order : 0),
    notes: input.notes !== undefined ? input.notes : (existing ? existing.notes : '')
  });
}

function getRoomDetail(id) {
  const snapshot = loadSnapshot();
  const room = db.get('rooms', id);
  if (!room || room.is_deleted) return null;
  const property = db.get('properties', room.property_id);
  const contract = alive(snapshot.receivable_contracts).find(function (c) {
    return c.room_id === id && c.status === 'active';
  });
  const tenant = contract ? db.get('tenants', contract.tenant_id) : null;
  const bills = alive(snapshot.receivable_bills)
    .filter(function (b) {
      return b.room_id === id;
    })
    .sort(function (a, b) {
      return String(b.bill_month).localeCompare(String(a.bill_month));
    });
  const meters = alive(snapshot.meters).filter(function (m) {
    return m.property_id === room.property_id && (m.room_id === id || m.scope !== 'room');
  });
  return {
    room: room,
    property: property,
    contract: contract || null,
    tenant: tenant,
    bills: bills,
    meters: meters
  };
}

function listLandlords() {
  return db.list('landlords');
}

function saveLandlord(input) {
  if (!String(input.name || '').trim()) throw new Error('请填写原房东姓名');
  return db.upsert('landlords', {
    id: input.id,
    name: input.name,
    phone: input.phone || '',
    wechat_id: input.wechat_id || '',
    bank_name: input.bank_name || '',
    bank_account: input.bank_account || '',
    notes: input.notes || ''
  });
}

function listTenants() {
  return db.list('tenants');
}

function saveTenant(input) {
  if (!String(input.name || '').trim()) throw new Error('请填写租客姓名');
  return db.upsert('tenants', {
    id: input.id,
    name: input.name,
    phone: input.phone || '',
    wechat_id: input.wechat_id || '',
    id_number: input.id_number || '',
    emergency_contact_name: input.emergency_contact_name || '',
    emergency_contact_phone: input.emergency_contact_phone || '',
    notes: input.notes || ''
  });
}

module.exports = {
  listProperties,
  getPropertyDetail,
  saveProperty,
  saveRoom,
  getRoomDetail,
  listLandlords,
  saveLandlord,
  listTenants,
  saveTenant
};
