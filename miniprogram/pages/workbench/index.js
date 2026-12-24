const { getWorkbench } = require('../../services/workbench-service');
const { go } = require('../../utils/nav');

const AI_TOOLS = [
  { name: '智能入账', sub: '说话拍照就记', icon: '智', tone: 'qi-blue', url: '/pages/ai/smart-entry/index' },
  { name: '维修工单', sub: 'AI 排查分诊', icon: '修', tone: 'qi-orange', url: '/pages/maintenance/list/index' },
  { name: '杂费记账', sub: '算清真实净利', icon: '费', tone: 'qi-green', url: '/pages/expense/list/index' },
  { name: '招租看房', sub: '文案海报意向', icon: '租', tone: 'qi-purple', url: '/pages/marketing/hub/index' },
  { name: '合同验房', sub: '模板与留证', icon: '约', tone: 'qi-cyan', url: '/pages/contract/toolkit/index' },
  { name: '催租体检', sub: '话术与预警', icon: '检', tone: 'qi-red', url: '/pages/ai/insights/index' }
];

Page({
  data: { vm: null, todoFilter: 'all', todos: [], aiTools: AI_TOOLS },
  openTool: function (e) {
    go(e.currentTarget.dataset.url);
  },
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
