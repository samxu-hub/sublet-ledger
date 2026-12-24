let current = null;

function createMemoryAdapter(seed) {
  const store = Object.assign({}, seed || {});
  return {
    get: function (key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : undefined;
    },
    set: function (key, value) {
      store[key] = value;
    },
    remove: function (key) {
      delete store[key];
    },
    dump: function () {
      return JSON.parse(JSON.stringify(store));
    }
  };
}

function createWxAdapter() {
  return {
    get: function (key) {
      try {
        const value = wx.getStorageSync(key);
        return value === '' ? undefined : value;
      } catch (e) {
        return undefined;
      }
    },
    set: function (key, value) {
      wx.setStorageSync(key, value);
    },
    remove: function (key) {
      wx.removeStorageSync(key);
    }
  };
}

function setAdapter(adapter) {
  current = adapter;
}

function getAdapter() {
  if (current) return current;
  if (typeof wx !== 'undefined' && wx.getStorageSync) {
    current = createWxAdapter();
    return current;
  }
  current = createMemoryAdapter();
  return current;
}

module.exports = {
  createMemoryAdapter,
  createWxAdapter,
  setAdapter,
  getAdapter
};
