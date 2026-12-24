const settingsService = require('../../services/settingsService');
const { listReceivableBills, listPayableBills } = require('../../services/bill-service');
const { listProperties } = require('../../services/property-service');
const { formatYuan } = require('../../utils/money');
const { go, toast } = require('../../utils/nav');
const aiService = require('../../services/aiService');

const ASK_PRESETS = [
  { label: '本月赚多少', q: '本月赚多少' },
  { label: '拖欠怎么催', q: '租客拖欠怎么催' },
  { label: '经营体检', q: '经营体检' }
];

const PETS = [
  {
    id: 'kaidan',
    name: '开单',
    role: '收租催账小管家',
    avatar: '/assets/pets/kaidan.png',
    accent: '#1677FF',
    bg: '#EEF4FF',
    tagline: '盯紧每一笔房租，准时开单不漏账！'
  },
  {
    id: 'magao',
    name: '麻糕',
    role: '抄表核对小能手',
    avatar: '/assets/pets/magao.png',
    accent: '#00B578',
    bg: '#E8F8F0',
    tagline: '水电燃气仔细核，抄表分摊稳稳的！'
  },
  {
    id: 'maqiu',
    name: '麻球',
    role: '利润备忘暖心客服',
    avatar: '/assets/pets/maqiu.png',
    accent: '#FF8F1F',
    bg: '#FFF4E6',
    tagline: '账本备份别忘记，净赚多少我帮你算！'
  }
];

function getPetById(id) {
  return PETS.find(function (p) { return p.id === id; }) || PETS[0];
}

function buildLiveDigest(petId) {
  let unpaidReceivable = [];
  let overdueReceivable = [];
  let unpaidPayable = [];
  let vacantRooms = 0;
  let totalUnpaidFen = 0;

  try {
    const rBills = listReceivableBills(null) || [];
    unpaidReceivable = rBills.filter(function (b) {
      return b.status === 'unpaid' || b.status === 'partial';
    });
    overdueReceivable = unpaidReceivable.filter(function (b) { return b.overdue; });
    totalUnpaidFen = unpaidReceivable.reduce(function (s, b) {
      return s + Math.max(0, Number(b.balance_fen) || 0);
    }, 0);

    const pBills = listPayableBills(null) || [];
    unpaidPayable = pBills.filter(function (b) {
      return b.status === 'unpaid' || b.status === 'partial';
    });

    const props = listProperties() || [];
    props.forEach(function (p) {
      vacantRooms += Number(p.vacant_count) || 0;
    });
  } catch (e) {
    // Graceful fallback if DB is not initialized yet
  }

  let speech = '';
  let bubble = '';
  if (petId === 'kaidan') {
    if (overdueReceivable.length > 0) {
      speech = '喵！有 ' + overdueReceivable.length + ' 笔房租已逾期，共待收 ' + formatYuan(totalUnpaidFen) + '，快去催一下租吧~';
      bubble = '有' + overdueReceivable.length + '笔逾期';
    } else if (unpaidReceivable.length > 0) {
      speech = '目前有 ' + unpaidReceivable.length + ' 笔待收账单（合计 ' + formatYuan(totalUnpaidFen) + '），开单陪你一起收齐！';
      bubble = '待收' + unpaidReceivable.length + '笔';
    } else {
      speech = '太棒啦！当前没有未结应收账单，开单给你点个大大的赞！';
      bubble = '全收齐啦';
    }
  } else if (petId === 'magao') {
    speech = '水电表记得按月集中抄录哦，公摊会自动分到在租房间；当前还有 ' + vacantRooms + ' 间空置房可随时安排招租。';
    bubble = '去抄表吗';
  } else {
    if (unpaidPayable.length > 0) {
      speech = '温馨提醒：还有 ' + unpaidPayable.length + ' 笔付大房东账单待结清，记得顺手看看本月利润和做一次备份哦~';
      bubble = '待付' + unpaidPayable.length + '笔';
    } else {
      speech = '大房东账单都结清啦！麻球提醒你常看利润看板，重要账本记得同步或导出备份~';
      bubble = '看看利润';
    }
  }

  return {
    unpaid_count: unpaidReceivable.length,
    overdue_count: overdueReceivable.length,
    unpaid_text: formatYuan(totalUnpaidFen),
    payable_count: unpaidPayable.length,
    vacant_count: vacantRooms,
    speech: speech,
    bubble: bubble
  };
}

Component({
  data: {
    enabled: true,
    open: false,
    bouncing: false,
    pets: PETS,
    active: PETS[0],
    presets: ASK_PRESETS,
    ask_text: '',
    ask_busy: false,
    ask_answer: '',
    ask_badge: '',
    digest: {
      unpaid_count: 0,
      overdue_count: 0,
      unpaid_text: '¥0.00',
      payable_count: 0,
      vacant_count: 0,
      speech: '三宝小客服随时待命！',
      bubble: '点我呀'
    }
  },
  lifetimes: {
    attached: function () {
      this.refresh();
    }
  },
  pageLifetimes: {
    show: function () {
      this.refresh();
    }
  },
  methods: {
    refresh: function () {
      const settings = settingsService.getSettings();
      const enabled = settings.pet_assistant_enabled !== false;
      const active = getPetById(settings.pet_assistant_active);
      const digest = buildLiveDigest(active.id);
      this.setData({
        enabled: enabled,
        active: active,
        digest: digest
      });
    },
    toggleDrawer: function () {
      const nextOpen = !this.data.open;
      this.refresh();
      this.setData({ open: nextOpen, bouncing: true });
      const that = this;
      setTimeout(function () {
        that.setData({ bouncing: false });
      }, 360);
    },
    closeDrawer: function () {
      this.setData({ open: false });
    },
    switchPet: function (e) {
      const id = e.currentTarget.dataset.id;
      const active = getPetById(id);
      settingsService.saveSettings({ pet_assistant_active: active.id });
      const digest = buildLiveDigest(active.id);
      this.setData({ active: active, digest: digest });
      toast(active.name + '来值班啦~');
    },
    onAskInput: function (e) {
      this.setData({ ask_text: e.detail.value });
    },
    askPreset: function (e) {
      this.ask(e.currentTarget.dataset.q);
    },
    submitAsk: function () {
      this.ask(this.data.ask_text);
    },
    ask: function (question) {
      const q = String(question || '').trim();
      if (!q) return toast('先输入想问的问题');
      if (this.data.ask_busy) return;
      const that = this;
      this.setData({ ask_text: q, ask_busy: true, ask_answer: '' });
      aiService.askPetAssistant(q).then(function (res) {
        that.setData({ ask_busy: false, ask_answer: res.answer, ask_badge: res.badge });
      }).catch(function () {
        that.setData({ ask_busy: false, ask_answer: '账本暂时读不出来，请稍后再问一次。', ask_badge: '' });
      });
    },
    goMeter: function () {
      this.setData({ open: false });
      const list = listProperties();
      if (!list.length) return go('/pages/property/edit');
      go('/pages/meter/batch?property_id=' + list[0].id);
    },
    goBills: function () {
      this.setData({ open: false });
      wx.switchTab({ url: '/pages/bill/hub' });
    },
    goProfit: function () {
      this.setData({ open: false });
      go('/pages/stats/index');
    },
    goBackup: function () {
      this.setData({ open: false });
      go('/pages/backup/index');
    },
    goSettings: function () {
      this.setData({ open: false });
      go('/pages/settings/index');
    },
    noop: function () {}
  }
});
