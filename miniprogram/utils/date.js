function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function toDate(value) {
  if (!value) return new Date();
  if (value instanceof Date) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parts = value.split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }
  return new Date(value);
}

function formatDate(value) {
  const d = toDate(value);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function formatMonth(value) {
  const d = toDate(value);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}

function nowIso() {
  const d = new Date();
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    'T' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes()) +
    ':' +
    pad(d.getSeconds()) +
    sign +
    pad(Math.floor(abs / 60)) +
    ':' +
    pad(abs % 60)
  );
}

function today() {
  return formatDate(new Date());
}

function addDays(dateStr, days) {
  const d = toDate(dateStr);
  d.setDate(d.getDate() + days);
  return formatDate(d);
}

function addMonths(dateStr, months) {
  const d = toDate(dateStr);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0);
  return formatDate(d);
}

function monthStart(monthStr) {
  return monthStr + '-01';
}

function monthEnd(monthStr) {
  const parts = monthStr.split('-');
  const d = new Date(Number(parts[0]), Number(parts[1]), 0);
  return formatDate(d);
}

function clampDay(year, monthIndex, day) {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return Math.min(Math.max(1, day), last);
}

function dateInMonth(monthStr, day) {
  const parts = monthStr.split('-');
  const year = Number(parts[0]);
  const monthIndex = Number(parts[1]) - 1;
  return year + '-' + pad(monthIndex + 1) + '-' + pad(clampDay(year, monthIndex, day));
}

function compareDate(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function isInMonth(isoOrDate, monthStr) {
  if (!isoOrDate) return false;
  return String(isoOrDate).slice(0, 7) === monthStr;
}

function daysBetween(a, b) {
  const ms = toDate(b).getTime() - toDate(a).getTime();
  return Math.round(ms / 86400000);
}

module.exports = {
  pad,
  toDate,
  formatDate,
  formatMonth,
  nowIso,
  today,
  addDays,
  addMonths,
  monthStart,
  monthEnd,
  dateInMonth,
  compareDate,
  isInMonth,
  daysBetween
};
