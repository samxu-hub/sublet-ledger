function fnv1a(text) {
  let hash = 0x811c9dc5;
  const str = String(text || '');
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
}

function canonicalCollections(collections) {
  const keys = Object.keys(collections || {}).sort();
  const ordered = {};
  keys.forEach(function (key) {
    const rows = (collections[key] || []).slice().sort(function (a, b) {
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
    ordered[key] = rows;
  });
  return JSON.stringify(ordered);
}

function checksumCollections(collections) {
  return 'fnv1a-' + fnv1a(canonicalCollections(collections));
}

module.exports = {
  fnv1a,
  canonicalCollections,
  checksumCollections
};
