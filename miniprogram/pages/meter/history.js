const { listHistory } = require('../../services/meter-service');
Page({
  data: { list: [] },
  onLoad: function (q) {
    this.setData({ list: listHistory(q.property_id) });
  }
});
