const { addDays } = require('../utils/date');
const { isOverdue } = require('./bill');

function withinWindow(dateStr, today, days) {
  if (!dateStr) return false;
  const end = addDays(today, days);
  return dateStr <= end;
}

function buildReminders(snapshot, today, days) {
  const windowDays = days || 7;
  const rentDue = (snapshot.receivable_bills || [])
    .filter(function (b) {
      return (
        !b.is_deleted &&
        b.status !== 'paid' &&
        b.status !== 'cancelled' &&
        b.bill_type !== 'deposit' &&
        withinWindow(b.due_date, today, windowDays)
      );
    })
    .map(function (b) {
      return {
        type: 'rent',
        id: b.id,
        due_date: b.due_date,
        overdue: isOverdue(b, today),
        bill: b
      };
    });

  const contractExpire = (snapshot.receivable_contracts || [])
    .filter(function (c) {
      return !c.is_deleted && c.status === 'active' && withinWindow(c.end_date, today, windowDays);
    })
    .map(function (c) {
      return {
        type: 'contract',
        id: c.id,
        due_date: c.end_date,
        overdue: c.end_date < today,
        contract: c
      };
    });

  const payableDue = (snapshot.payable_bills || [])
    .filter(function (b) {
      return (
        !b.is_deleted &&
        b.status !== 'paid' &&
        b.status !== 'cancelled' &&
        (b.bill_type === 'rent' || b.bill_type === 'other') &&
        withinWindow(b.due_date, today, windowDays)
      );
    })
    .map(function (b) {
      return {
        type: 'payable',
        id: b.id,
        due_date: b.due_date,
        overdue: isOverdue(b, today),
        bill: b
      };
    });

  return {
    rent_due: rentDue,
    contract_expire: contractExpire,
    payable_due: payableDue,
    total: rentDue.length + contractExpire.length + payableDue.length
  };
}

module.exports = {
  withinWindow,
  buildReminders
};
