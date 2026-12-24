const { getWorkbench } = require('../../services/workbench-service');
const { go } = require('../../utils/nav');

Page({
  data: { vm: null, todoFilter: 'all', todos: [] },
  onShow: function () {
    const vm = getWorkbench();
    this.setData({ vm: vm });
    this.applyFilter(this.data.todoFilter, vm);
  },
  applyFilter: function (filter, vm) {
    vm = vm || this.data.vm;
    if (!vm) return;
    let todos = [];
    if (filter === 'rent') todos = vm.reminders.rent_due;
    else if (filter === 'expire') todos = vm.reminders.contract_expire;
    else if (filter === 'payable') todos = vm.reminders.payable_due;
    else todos = vm.reminders.rent_due.concat(vm.reminders.contract_expire).concat(vm.reminders.payable_due);
    this.setData({ todoFilter: filter, todos: todos });
  },
  setTodoFilter: function (e) {
    this.applyFilter(e.currentTarget.dataset.v);
  },
  goMeter: function () {
    const rooms = (this.data.vm && this.data.vm.rooms) || [];
    const first = rooms[0];
    if (!first || !first.property) return go('/pages/property/edit');
    go('/pages/meter/batch?property_id=' + first.property.id);
  },
  goCollect: function () {
    wx.switchTab({ url: '/pages/bill/hub' });
  },
  goAdd: function () {
    go('/pages/property/edit');
  },
  goStats: function () {
    go('/pages/stats/index');
  },
  goRooms: function () {
    wx.switchTab({ url: '/pages/property/list' });
  },
  goBackup: function () {
    go('/pages/backup/index');
  },
  openRoom: function (e) {
    go('/pages/room/detail?id=' + e.currentTarget.dataset.id);
  },
  openRent: function (e) {
    go('/pages/bill/detail?id=' + e.currentTarget.dataset.id);
  },
  openPayable: function (e) {
    go('/pages/payable-bill/detail?id=' + e.currentTarget.dataset.id);
  },
  openContract: function (e) {
    go('/pages/receivable-contract/detail?id=' + e.currentTarget.dataset.id);
  },
  openTodo: function (e) {
    const kind = e.currentTarget.dataset.kind;
    const id = e.currentTarget.dataset.id;
    if (kind === 'rent') this.openRent({ currentTarget: { dataset: { id: id } } });
    else if (kind === 'payable') this.openPayable({ currentTarget: { dataset: { id: id } } });
    else this.openContract({ currentTarget: { dataset: { id: id } } });
  }
});
