const { fenToYuan } = require('../../utils/money');
const { today: realToday, daysBetween } = require('../../utils/date');

const URGENCY_LABEL = { high: '紧急', medium: '尽快', low: '可排期' };

const TRIAGE_RULES = [
  {
    category: 'gas', label: '燃气', re: /燃气|煤气|天然气|漏气/, urgency: 'high',
    causes: ['灶具或软管接口松动、老化', '阀门未关严', '燃气表或管道故障'],
    checklist: ['先关燃气总阀、开窗通风', '不要开关任何电器或打火', '人先离开，到室外拨打燃气公司抢修电话', '确认是否还能闻到气味'],
    tip: '请先关掉燃气总阀、开窗通风，不要碰任何电器开关，人先到室外，再拨打燃气公司抢修电话'
  },
  {
    category: 'electrical', label: '电路', re: /跳闸|没电|停电|短路|插座|电路|漏电|冒火花|烧焦/, urgency: 'high',
    causes: ['大功率电器同时使用导致过载', '某个电器或插座短路', '空开老化或欠费停电'],
    checklist: ['是全屋没电还是只有一处', '看配电箱哪个开关跳下来了', '拔掉所有电器后能否合上闸', '有没有焦味、火花或插座发烫', '电费是否欠费'],
    tip: '请先拔掉大功率电器，不要反复合闸；有焦味或火花就先关总闸，别再碰插座'
  },
  {
    category: 'water_heater', label: '热水器', re: /热水器|没热水|不出热水|洗澡水/, urgency: 'medium',
    causes: ['未通电、未通气或水压不足', '温度设置或遥控面板异常', '点火或加热部件故障'],
    checklist: ['热水器屏幕亮不亮、有没有故障代码', '冷水水压是否正常', '燃气热水器电池或电源是否正常', '拍一张面板和铭牌照片'],
    tip: '麻烦先看下热水器屏幕有没有亮、有没有故障代码，并拍照发我'
  },
  {
    category: 'aircon', label: '空调', re: /空调|不制冷|不制热|外机/, urgency: 'medium',
    causes: ['滤网堵塞或模式设置不对', '缺少制冷剂', '外机或电路故障'],
    checklist: ['遥控器模式和温度是否正确', '出风口有没有风', '滤网是否很久没洗', '外机是否转动', '内机有没有滴水或故障代码'],
    tip: '麻烦先确认遥控器在制冷/制热模式，断电 3 分钟再开试试，并拍下显示屏'
  },
  {
    category: 'drain', label: '下水马桶', re: /马桶|堵|下水|地漏|返水|返味/, urgency: 'medium',
    causes: ['异物或头发油污堵塞', '主管道返水', '水箱配件损坏'],
    checklist: ['是一处堵还是多处都下不去', '有没有污水往外返', '最近有没有掉进异物', '能否先用皮搋子试一次'],
    tip: '请先停止往里冲水；如果正在返水，先关掉就近的水阀并拍照给我'
  },
  {
    category: 'plumbing', label: '漏水', re: /漏水|渗水|滴水|水管|水龙头|爆管|没水|停水|发霉/, urgency: 'high',
    causes: ['接口或软管老化松动', '防水层或楼上渗漏', '阀芯损坏'],
    checklist: ['漏水点在哪里，拍照或短视频', '是一直漏还是用水时才漏', '关掉总水阀后还漏不漏', '楼下或邻居有没有反映', '附近有没有插座或电器'],
    tip: '请先关掉就近水阀或总水阀，移开旁边的电器和贵重物品，再拍一张漏水点照片'
  },
  {
    category: 'lock', label: '门锁', re: /门锁|锁|钥匙|进不去|打不开门/, urgency: 'high',
    causes: ['钥匙断裂或锁芯卡死', '智能锁没电', '门体变形'],
    checklist: ['人现在在屋内还是屋外', '是机械锁还是智能锁', '智能锁有没有低电提示', '拍一张锁的照片'],
    tip: '请先告诉我你现在在屋内还是屋外；智能锁可先用备用电源或机械钥匙试一下'
  },
  {
    category: 'network', label: '网络', re: /网络|宽带|wifi|断网|路由/i, urgency: 'low',
    causes: ['路由器或光猫死机', '宽带欠费', '运营商线路故障'],
    checklist: ['光猫有没有红灯', '重启光猫和路由器后是否恢复', '宽带是否到期', '是全屋断网还是单个设备'],
    tip: '麻烦先把光猫和路由器断电 1 分钟再开，看看有没有红灯'
  },
  {
    category: 'appliance', label: '家电家具', re: /冰箱|洗衣机|油烟机|灶|电视|床|柜|桌|椅|窗|灯/, urgency: 'low',
    causes: ['正常老化磨损', '配件松动或损坏', '使用方式不当'],
    checklist: ['具体哪里坏了，拍照', '什么时候开始的', '是否影响正常使用', '铭牌型号照片（方便配件）'],
    tip: '麻烦拍一张整体和一张损坏处的照片给我'
  }
];
const TRIAGE_DEFAULT = {
  category: 'other', label: '其他', urgency: 'medium',
  causes: ['需要照片和更多描述才能判断'],
  checklist: ['具体位置和现象，拍照', '什么时候开始的', '是否影响居住或有安全风险', '是否已自行处理过'],
  tip: '麻烦拍张照片，并说下是什么时候开始的'
};
const TRIAGE_CATEGORY_LABEL = TRIAGE_RULES.reduce(function (acc, r) {
  acc[r.category] = r.label;
  return acc;
}, { other: '其他' });

function buildMaintenanceTriageLocal(issueText, roomLabel) {
  const text = String(issueText || '').trim();
  const rule = TRIAGE_RULES.filter(function (r) { return r.re.test(text); })[0] || TRIAGE_DEFAULT;
  let urgency = rule.urgency;
  if (/冒烟|着火|起火|触电|被困|孩子.*锁|爆管|火花|焦味/.test(text)) urgency = 'high';
  const when = urgency === 'high' ? '我马上联系师傅处理' : urgency === 'medium' ? '我会尽快安排师傅，并跟你确认上门时间' : '我这两天安排处理，上门前会先跟你约时间';
  return {
    category: rule.category,
    category_label: rule.label,
    urgency: urgency,
    urgency_label: URGENCY_LABEL[urgency],
    causes: rule.causes.slice(),
    checklist: rule.checklist.slice(),
    responsibility: '一般自然老化由房东维修；经确认属于使用不当造成的，由使用人承担。先查明原因再谈费用。',
    reply: '你好，' + (roomLabel ? roomLabel + '的' : '') + '报修已收到' + (text ? '（' + text.slice(0, 40) + '）' : '') + '。' + rule.tip + '。' + when + '，谢谢配合。'
  };
}

function yuanShort(cents) {
  return fenToYuan(cents).replace(/\.00$/, '');
}

function listingFacts(property, room) {
  const p = property || {};
  const r = room || {};
  const facts = [];
  if (p.layout) facts.push(p.layout);
  const area = r.area_sqm || (p.rent_mode === 'whole' ? p.area_sqm : '');
  if (area) facts.push('约' + area + '㎡');
  facts.push(p.rent_mode === 'shared' ? '合租单间' : '整套出租');
  return {
    place: p.community || p.name || '房源',
    facts: facts,
    rent: Number(r.rent_cents) > 0 ? yuanShort(r.rent_cents) : '',
    highlights: String(r.highlights || '').split(/[,，、;；\n]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 6),
    roomName: r.name && r.name !== '整套' ? r.name : ''
  };
}

// 只使用已填写的事实，不编造地铁、装修等卖点；也不带出详细门牌地址
function generateListingCopyLocal(property, room, platform) {
  const f = listingFacts(property, room);
  const priceLine = f.rent ? f.rent + ' 元/月' : '租金私信';
  const spots = f.highlights.length ? f.highlights : ['看房时间好约', '水电按表算，账单透明'];
  if (platform === 'xiaohongshu') {
    return [
      '🏠' + f.place + '｜' + (f.rent ? f.rent + '元租到' : '好房') + '｜' + f.facts[f.facts.length - 1] + '等你来住',
      '',
      '最近有一间房空出来啦，认真找一位爱干净的室友/租客～',
      '',
      '📍位置：' + f.place + (f.roomName ? '（' + f.roomName + '）' : ''),
      '📐房子：' + f.facts.join(' · '),
      '💰租金：' + priceLine,
      '',
      '✨我最想说的几点：',
      spots.map(function (s) { return '✅ ' + s; }).join('\n'),
      '',
      '想看房的宝子直接私信我，说下几个人住、什么时候搬～',
      '',
      '#租房 #' + f.place.replace(/\s/g, '') + '租房 #转租 #看房日记'
    ].join('\n');
  }
  if (platform === 'xianyu') {
    return [
      '【' + f.place + '】' + f.facts.join(' ') + ' ' + priceLine,
      '',
      '房源：' + f.place + (f.roomName ? ' ' + f.roomName : ''),
      '户型：' + f.facts.join('，'),
      '租金：' + priceLine + '，水电按表实结，每月账单有明细',
      '亮点：' + spots.join('；'),
      '',
      '真实房源，价格可谈，随时约看。留言请说明：入住时间、人数、租多久。'
    ].join('\n');
  }
  return [
    f.place + (f.roomName ? ' ' + f.roomName : '') + ' 空出来了，' + priceLine + '。',
    f.facts.join('，') + '。' + spots.slice(0, 3).join('，') + '。',
    '身边有朋友找房的帮忙推一下，直接微信我约看房，谢谢🙏'
  ].join('\n');
}

function buildPosterPromptLocal(property, room) {
  const f = listingFacts(property, room);
  return '写实室内摄影风格，明亮整洁的' + (f.facts[f.facts.length - 1] === '合租单间' ? '卧室单间' : '客厅') +
    '，自然采光，米白与原木色软装，构图干净，画面上方留白用于排版，竖版 3:4。' +
    '不要出现文字、水印、人物和门牌号。';
}

const BLANK = '＿＿＿＿＿＿';

function rmbUpper(cents) {
  let n = Math.round(Math.abs(Number(cents) || 0));
  if (!n) return '零元整';
  const D = '零壹贰叁肆伍陆柒捌玖';
  const jiao = Math.floor(n / 10) % 10;
  const fen = n % 10;
  n = Math.floor(n / 100);
  let out = '';
  if (n > 0) {
    const groups = ['', '万', '亿'];
    const units = ['', '拾', '佰', '仟'];
    let gi = 0;
    let needZero = false;
    while (n > 0) {
      const sec = n % 10000;
      let part = '';
      let zero = false;
      let s = sec;
      for (let i = 0; i < 4; i++) {
        const d = s % 10;
        if (d) {
          part = D[d] + units[i] + (zero && part ? '零' : '') + part;
          zero = false;
        } else zero = true;
        s = Math.floor(s / 10);
      }
      if (part) out = part + groups[gi] + (needZero && out ? '零' : '') + out;
      needZero = sec > 0 ? sec < 1000 : needZero || !!out;
      n = Math.floor(n / 10000);
      gi += 1;
    }
    out += '元';
  }
  if (!jiao && !fen) return out + '整';
  if (jiao) out += D[jiao] + '角';
  else if (out) out += '零';
  if (fen) out += D[fen] + '分';
  return out;
}

function money(cents) {
  if (cents === undefined || cents === null || cents === '') return BLANK + ' 元';
  return '人民币 ' + fenToYuan(cents) + ' 元（大写：' + rmbUpper(cents) + '）';
}

function leaseHead(title, d) {
  return [
    title,
    '',
    '甲方（出租方）：' + (d.landlord_name || BLANK),
    '乙方（承租方）：' + (d.tenant_name || BLANK),
    '乙方联系电话：' + (d.tenant_phone || BLANK),
    ''
  ];
}

function signTail() {
  return ['', '甲方签字：' + BLANK + '    乙方签字：' + BLANK, '签订日期：' + BLANK, '', '（本文本为常用条款模板，签署前请双方逐条核对。）'];
}

function generateContractTextLocal(templateType, data) {
  const d = data || {};
  const home = [d.property_address || d.property_name, d.room_name && d.room_name !== '整套' ? d.room_name : ''].filter(Boolean).join(' ') || BLANK;
  const period = '自 ' + (d.start_date || BLANK) + ' 起至 ' + (d.end_date || BLANK) + ' 止';
  const day = d.payment_day || BLANK;
  const freeLine = Number(d.rent_free_days) > 0 ? '免租期 ' + d.rent_free_days + ' 天，自起租日起算，免租期内水电等费用由乙方承担。' : '';

  if (templateType === 'renewal') {
    return leaseHead('房屋租赁续租补充协议', d).concat([
      '甲乙双方就 ' + home + ' 的房屋续租，达成如下补充约定：',
      '一、原合同租期至 ' + (d.old_end_date || BLANK) + ' 届满，双方同意续租，续租期限' + period + '。',
      '二、续租期间月租金为 ' + money(d.rent_cents) + '，每月 ' + day + ' 日前支付。',
      '三、原合同押金 ' + money(d.deposit_cents) + ' 转为续租期间押金，不再重复收取。',
      '四、除本协议另有约定外，原合同其他条款继续有效；两者不一致的，以本协议为准。',
      '五、本协议一式两份，双方各执一份，签字后生效。'
    ], signTail()).join('\n');
  }

  if (templateType === 'moveout_settlement') {
    const deductions = (d.deductions || []).filter(function (x) { return x && Number(x.amount_cents) > 0; });
    const total = deductions.reduce(function (s, x) { return s + Number(x.amount_cents); }, 0);
    const refundExtra = Number(d.other_refund_cents) || 0;
    const net = d.net_cents === undefined ? (Number(d.deposit_cents) || 0) + refundExtra - total : Number(d.net_cents);
    const lines = ['退房押金结算说明', '', '房屋：' + home, '租客：' + (d.tenant_name || BLANK), '退房日期：' + (d.move_out_date || BLANK), '',
      '一、已收押金：' + fenToYuan(d.deposit_cents) + ' 元', '二、扣除项目：'];
    if (!deductions.length) lines.push('    无扣款');
    deductions.forEach(function (x, i) {
      lines.push('    ' + (i + 1) + '. ' + x.title + '：' + fenToYuan(x.amount_cents) + ' 元' + (x.reason ? '（' + x.reason + '）' : ''));
    });
    lines.push('    扣除合计：' + fenToYuan(total) + ' 元');
    if (refundExtra > 0) lines.push('三、其他应退：' + fenToYuan(refundExtra) + ' 元');
    lines.push(refundExtra > 0 ? '四、结算结果：' : '三、结算结果：');
    lines.push(net > 0 ? '    应退还租客 ' + money(net) : net < 0 ? '    租客需补交 ' + money(-net) : '    双方互不补退');
    lines.push('', '以上金额依据抄表读数、账单及退房验房记录计算，照片凭证可随时查看。如有疑问请在 3 天内告诉我，我们一起核对。', '', '甲方签字：' + BLANK + '    乙方签字：' + BLANK, '日期：' + BLANK);
    return lines.join('\n');
  }

  const shared = templateType === 'shared_lease';
  if (!shared && templateType !== 'standard_lease') throw new Error('不支持的合同模板');
  const terms = [
    '房屋情况：甲方将位于 ' + home + ' 的' + (shared ? '单间出租给乙方居住，客厅、厨房、卫生间等公共区域与其他合租人共同使用' : '房屋整套出租给乙方居住使用') + '。甲方确认有权出租（转租）该房屋。',
    '租赁期限：' + period + '。' + freeLine,
    '租金与支付：月租金为 ' + money(d.rent_cents) + '，' + (Number(d.pay_months) > 1 ? '每 ' + d.pay_months + ' 个月支付一次，应于每期首月 ' : '每月 ') + day + ' 日前支付。',
    '押金：乙方于签约时支付押金 ' + money(d.deposit_cents) + '。退房时结清费用、归还钥匙且房屋设施无人为损坏的，甲方应无息退还。',
    shared ? '费用分摊：房间独立电表按表计费，公共区域水电燃气、宽带等由实际在住租客平均分摊，每月以抄表和账单为准。' : '其他费用：租期内水、电、燃气、宽带等费用由乙方承担，按表或账单据实结算。',
    '维修责任：房屋及设施自然损坏由甲方负责维修；因乙方使用不当造成的损坏，由乙方承担费用。',
    shared ? '合租公约：保持公共区域卫生，22:30 后请降低音量；不得留宿他人长期居住，不得使用违规大功率电器，不得私自更换门锁。' : '使用约定：乙方不得擅自改变房屋结构和用途，未经甲方书面同意不得转租；注意用电、用火、用气安全。',
    '提前退租与续租：任何一方需提前解除合同或续租的，应提前 30 天告知对方协商；违约责任：' + (d.penalty_text || BLANK) + '。',
    '入住与退房交接：双方以验房清单和照片作为房屋及设施状况依据，水电表底数在交接时共同确认。',
    '争议解决：双方先友好协商，协商不成的，可向房屋所在地人民法院起诉。'
  ];
  const nums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  return leaseHead(shared ? '房屋合租协议' : '房屋租赁合同（整租）', d)
    .concat(terms.map(function (t, i) { return nums[i] + '、' + t; }), signTail())
    .join('\n');
}

function generateReminderCopyLocal(bill, tone) {
  const b = bill || {};
  const cents = b.balance_cents !== undefined ? b.balance_cents : b.balance_fen;
  const room = b.room_label || [b.property_name || (b.property && b.property.name), b.room_name || (b.room && b.room.name)].filter(Boolean).join(' ') || '房间';
  const tenant = b.tenant_name || (b.tenant && b.tenant.name) || '';
  const todayStr = b.today || realToday();
  const late = b.due_date ? daysBetween(b.due_date, todayStr) : 0;
  const items = (b.items || []).filter(function (i) { return i && Number(i.amount_fen || i.amount_cents); }).map(function (i) {
    return '· ' + i.title + '：' + (i.item_type === 'discount' ? '-' : '') + fenToYuan(i.amount_fen !== undefined ? i.amount_fen : i.amount_cents) + ' 元';
  });
  const month = b.bill_month ? b.bill_month + ' ' : '';
  const amount = fenToYuan(cents) + ' 元';
  if (tone === 'renewal') {
    return [
      (tenant ? tenant + '，' : '') + '你好！' + room + '的合同' + (b.contract_end_date ? '到 ' + b.contract_end_date + ' 到期' : '快到期了') + '，想提前问下你这边的打算。',
      '如果愿意续租，我优先留给你，租期和租金我们可以聊；如果准备搬，也麻烦提前 30 天告诉我，方便安排交接。',
      Number(cents) > 0 ? '另外' + month + '账单还有 ' + amount + ' 待付，方便时一起处理下，谢谢！' : '等你回复，谢谢！'
    ].join('\n');
  }
  if (tone === 'formal') {
    return ['【房租催缴通知】', '房间：' + room, tenant ? '租客：' + tenant : '', '账期：' + (b.bill_month || '-'), '应付日：' + (b.due_date || '-') + (late > 0 ? '（已逾期 ' + late + ' 天）' : ''), items.length ? '明细：\n' + items.join('\n') : '', '待付金额：' + amount, '',
      late > 0 ? '请于收到本通知后 3 日内付清。如有特殊情况请主动联系我说明并约定付款时间；仍未支付的，将按合同约定处理。' : '请于应付日前完成支付，付款后请告知，谢谢配合。'
    ].filter(function (l, i, arr) { return l !== '' || (i > 0 && arr[i - 1] !== ''); }).join('\n');
  }
  return [
    (tenant ? tenant + '，' : '') + '你好～' + room + ' ' + month + '的房租账单出来啦，还有 ' + amount + ' 待付' + (b.due_date ? '（应付日 ' + b.due_date + '）' : '') + '。',
    items.length ? items.join('\n') : '',
    late > 0 ? '可能是最近忙忘记了，方便的时候转我一下就好。如果这几天手头紧，也直接跟我说声，咱们商量。' : '方便的时候转我就好，转完说一声，我来登记。谢谢！'
  ].filter(Boolean).join('\n');
}

module.exports = {
  URGENCY_LABEL,
  TRIAGE_CATEGORY_LABEL,
  buildMaintenanceTriageLocal,
  generateListingCopyLocal,
  buildPosterPromptLocal,
  generateContractTextLocal,
  generateReminderCopyLocal,
  rmbUpper
};
