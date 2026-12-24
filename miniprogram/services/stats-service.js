const { formatMonth, today } = require('../utils/date');
const { cashFlowForProperty, amortizedProfitForProperty } = require('../domain/profit');
const { loadSnapshot, alive } = require('./snapshot');
const db = require('../storage/db');

function getPropertyStats(propertyId, monthStr) {
  const snapshot = loadSnapshot();
  const month = monthStr || formatMonth(today());
  const properties = propertyId
    ? [db.get('properties', propertyId)].filter(Boolean)
    : alive(snapshot.properties);
  return properties.map(function (property) {
    return {
      property: property,
      month: month,
      cash: cashFlowForProperty(snapshot, property.id, month),
      profit: amortizedProfitForProperty(snapshot, property.id, month)
    };
  });
}

module.exports = {
  getPropertyStats
};
