const db = require('../storage/db');
const { today } = require('../utils/date');
const { calcUsage, calcReadingAmount, allocateEqual, validateManualAllocation } = require('../domain/meter');
const { loadSnapshot, alive } = require('./snapshot');

function listMeters(propertyId) {
  return db.list('meters').filter(function (m) {
    return m.property_id === propertyId && m.is_active !== false;
  });
}

function resolveWholeUnitRoomId(propertyId) {
  const rooms = db.list('rooms').filter(function (r) {
    return r.property_id === propertyId;
  });
  const def = rooms.find(function (r) {
    return r.is_whole_unit_default;
  });
  return (def && def.id) || (rooms[0] && rooms[0].id) || '';
}

function saveMeter(input) {
  const scope = input.scope || 'room';
  let roomId = '';
  if (scope === 'room') {
    roomId = input.room_id || '';
  } else if (scope === 'whole_unit') {
    roomId = input.room_id || resolveWholeUnitRoomId(input.property_id);
  }
  const unitPrice = Number(input.unit_price_yuan);
  if (isFinite(unitPrice) && unitPrice < 0) {
    throw new Error('表计单价不能为负数');
  }
  const lastVal = input.last_reading_value === undefined || input.last_reading_value === '' ? 0 : Number(input.last_reading_value);
  if (!isFinite(lastVal) || lastVal < 0) {
    throw new Error('初始读数须为非负数字');
  }
  return db.upsert('meters', {
    id: input.id,
    property_id: input.property_id,
    room_id: roomId,
    meter_type: input.meter_type,
    scope: scope,
    name: input.name,
    unit: input.meter_type === 'electricity' ? 'kWh' : 'm3',
    unit_price_yuan: isFinite(unitPrice) ? unitPrice : 0,
    last_reading_value: lastVal,
    last_reading_at: input.last_reading_at || '',
    is_active: input.is_active !== false,
    notes: input.notes || ''
  });
}

function getBatchSheet(propertyId) {
  const snapshot = loadSnapshot();
  const property = db.get('properties', propertyId);
  const rooms = alive(snapshot.rooms).filter(function (r) {
    return r.property_id === propertyId;
  });
  const meters = listMeters(propertyId).map(function (meter) {
    const room = meter.room_id ? db.get('rooms', meter.room_id) : null;
    return Object.assign({}, meter, {
      room_name: room ? room.name : meter.scope === 'public' ? '公区' : '整套',
      room_code: room ? room.room_code : meter.scope === 'public' ? 'PUBLIC' : 'WHOLE',
      previous_value: meter.last_reading_value || 0
    });
  });
  return { property: property, rooms: rooms, meters: meters };
}

function saveReading(input) {
  const meter = db.get('meters', input.meter_id);
  if (!meter) throw new Error('找不到表计');
  if (input.current_value === undefined || input.current_value === null || input.current_value === '') {
    throw new Error('请填写本次读数');
  }
  const currNum = Number(input.current_value);
  if (!isFinite(currNum) || currNum < 0) {
    throw new Error('本次读数须为非负数字');
  }
  const previous = input.previous_value === undefined ? meter.last_reading_value || 0 : Number(input.previous_value);
  const usage = calcUsage(previous, currNum, !!input.is_meter_reset, input.usage_value);
  if (input.is_meter_reset && !input.notes) throw new Error('换表或归零时请填写说明');
  const unitPrice = Number(input.unit_price_yuan === undefined ? meter.unit_price_yuan : input.unit_price_yuan);
  const amount = calcReadingAmount(usage, unitPrice);
  const resolvedRoomId = meter.room_id || (meter.scope === 'whole_unit' ? resolveWholeUnitRoomId(meter.property_id) : '');
  const reading = db.upsert('meter_readings', {
    meter_id: meter.id,
    property_id: meter.property_id,
    room_id: resolvedRoomId,
    reading_at: input.reading_at || today(),
    previous_value: previous,
    current_value: currNum,
    usage_value: usage,
    unit_price_yuan: unitPrice,
    amount_fen: amount,
    is_meter_reset: !!input.is_meter_reset,
    photo_attachment_ids: input.photo_attachment_ids || [],
    billing_status: 'unbilled',
    receivable_bill_id: '',
    notes: input.notes || ''
  });
  db.upsert(
    'meters',
    Object.assign({}, meter, {
      room_id: resolvedRoomId,
      last_reading_value: currNum,
      last_reading_at: reading.reading_at
    })
  );
  (input.photo_paths || []).forEach(function (path) {
    const att = db.upsert('attachments', {
      owner_type: 'meter_reading',
      owner_id: reading.id,
      local_path: path,
      mime_type: 'image/jpeg',
      file_size: 0,
      notes: ''
    });
    reading.photo_attachment_ids = (reading.photo_attachment_ids || []).concat([att.id]);
  });
  if ((input.photo_paths || []).length) {
    db.upsert('meter_readings', reading);
  }
  return reading;
}

function occupiedShareRooms(propertyId) {
  const snapshot = loadSnapshot();
  return alive(snapshot.rooms)
    .filter(function (room) {
      if (room.property_id !== propertyId || room.status !== 'occupied') return false;
      const contract = alive(snapshot.receivable_contracts).find(function (c) {
        return c.room_id === room.id && c.status === 'active';
      });
      return contract && contract.join_public_share !== false && contract.utility_settle_mode === 'meter_plus_share';
    })
    .sort(function (a, b) {
      return String(a.room_code).localeCompare(String(b.room_code));
    });
}

function allocatePublicReading(readingId, method, manualItems) {
  const reading = db.get('meter_readings', readingId);
  if (!reading) throw new Error('找不到抄表记录');
  if (reading.billing_status && reading.billing_status !== 'unbilled') {
    throw new Error('该抄表记录已分摊或已出账，请勿重复分摊');
  }
  const rooms = occupiedShareRooms(reading.property_id);
  let items;
  if (method === 'manual') {
    validateManualAllocation(reading.amount_fen, manualItems || []);
    items = manualItems;
  } else {
    items = allocateEqual(
      reading.amount_fen,
      rooms.map(function (r) {
        return r.id;
      })
    );
  }
  const allocation = db.upsert('utility_allocations', {
    property_id: reading.property_id,
    source_meter_reading_id: reading.id,
    period_start: reading.reading_at,
    period_end: reading.reading_at,
    method: method === 'manual' ? 'manual' : 'equal_occupied_rooms',
    total_amount_fen: reading.amount_fen,
    occupied_room_count: items.length,
    notes: ''
  });
  const saved = items.map(function (item) {
    const contract = db.list('receivable_contracts').find(function (c) {
      return c.room_id === item.room_id && c.status === 'active';
    });
    return db.upsert('utility_allocation_items', {
      allocation_id: allocation.id,
      property_id: reading.property_id,
      room_id: item.room_id,
      tenant_id: contract ? contract.tenant_id : '',
      receivable_contract_id: contract ? contract.id : '',
      share_ratio: item.share_ratio || '',
      amount_fen: item.amount_fen,
      is_manual_override: method === 'manual',
      receivable_bill_id: ''
    });
  });
  db.upsert('meter_readings', Object.assign({}, reading, { billing_status: 'allocated' }));
  return { allocation: allocation, items: saved };
}

function listHistory(propertyId) {
  return db
    .list('meter_readings')
    .filter(function (r) {
      return !propertyId || r.property_id === propertyId;
    })
    .sort(function (a, b) {
      return String(b.reading_at).localeCompare(String(a.reading_at));
    })
    .map(function (r) {
      return Object.assign({}, r, {
        meter: db.get('meters', r.meter_id),
        property: db.get('properties', r.property_id)
      });
    });
}

module.exports = {
  listMeters,
  saveMeter,
  getBatchSheet,
  saveReading,
  allocatePublicReading,
  occupiedShareRooms,
  listHistory
};
