function stripBom(text) {
  if (!text) return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function withBom(text) {
  return '\ufeff' + (text || '');
}

function parseCsv(text) {
  const src = stripBom(String(text || '')).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(function (r) {
    return r.some(function (c) {
      return String(c).trim() !== '';
    });
  });
}

function escapeCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv(headers, records) {
  const lines = [headers.map(escapeCell).join(',')];
  (records || []).forEach(function (record) {
    lines.push(
      headers
        .map(function (h) {
          return escapeCell(record[h]);
        })
        .join(',')
    );
  });
  return withBom(lines.join('\n'));
}

function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map(function (h) {
    return String(h).trim();
  });
  return rows.slice(1).map(function (row) {
    const obj = {};
    headers.forEach(function (h, i) {
      obj[h] = row[i] === undefined ? '' : String(row[i]).trim();
    });
    return obj;
  });
}

module.exports = {
  stripBom,
  withBom,
  parseCsv,
  toCsv,
  rowsToObjects,
  escapeCell
};
