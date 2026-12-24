// 发送给云端 AI 之前的脱敏处理。所有云端请求都必须先经过这里。
const ID_CARD_RE = /(^|[^0-9A-Za-z])(\d{6}(?:19|20)\d{2}\d{2}\d{2}\d{3}[\dXx])(?![0-9A-Za-z])/g;
const BANK_CARD_RE = /(^|[^0-9])(\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{3,4}(?:[ -]?\d{1,3})?)(?![0-9])/g;
const PHONE_RE = /(^|[^0-9])((?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4})(?![0-9])/g;
const WECHAT_RE = /(微信号|微信ID|微信|wechat\s*id|wxid)\s*[:：是号]?\s*([A-Za-z][-_A-Za-z0-9]{5,19})/gi;
// 账本里还没有的新租客姓名和地址：只做识别，交给 maskNames 换成可还原的代号。
const SURNAMES = '欧阳|上官|司马|诸葛|王|李|张|刘|陈|杨|黄|赵|吴|周|徐|孙|马|朱|胡|郭|何|高|林|罗|郑|梁|谢|宋|唐|许|韩|冯|邓|曹|彭|曾|肖|萧|田|董|袁|潘|蒋|蔡|余|杜|叶|程|苏|魏|吕|丁|任|沈|姚|卢|姜|崔|钟|谭|陆|汪|范|金|石|廖|贾|夏|韦|傅|方|白|邹|孟|熊|秦|邱|江|尹|薛|闫|段|雷|侯|龙|史|陶|黎|贺|顾|毛|郝|龚|邵|万|钱|严|覃|武|戴|莫|孔|汤|庞|樊|兰|殷|施|陶|洪|翟|安|颜|倪|牛|温|芦|季|俞|章|鲁|葛|伍|尤|毕|聂|焦|柳|邢|骆|岳|齐|梅|庄|涂|祝|左|阿|小|老';
const NAME_STOP = '起租|起|从|于|月租|每月|租期|租金|租|押|交|付|转|欠|退|入住|住|签|电话|手机|微信|身份|的|已|今|明|昨|要|说|催|搬|续|合同|房租|定|订|打|先生|女士';
const LABELED_NAME_RE = new RegExp('(?:租客|承租人|乙方|租户|房客|联系人|姓名)\\s*(?:[:：,，是叫]\\s*)?((?:' + SURNAMES + ')[\\u4e00-\\u9fa5·]{1,3}?)(?=(?:' + NAME_STOP + ')|[^\\u4e00-\\u9fa5·]|$)', 'g');
const TITLED_NAME_RE = new RegExp('((?:' + SURNAMES + ')[\\u4e00-\\u9fa5]{0,2}?)(?=先生|女士)', 'g');
const LABELED_ADDR_RE = /(?:地址|住址|房屋位于|位于|住在)\s*(?:[:：是]\s*)?([^\n，,。；;]{4,40})/g;
const BUILDING_ADDR_RE = /([\u4e00-\u9fa5]{2,16}?(?:花园|小区|家园|公寓|大厦|苑|路|街|里|城|湾|村)\s*[0-9０-９]+\s*(?:号楼|栋|幢|号|弄|座)[0-9０-９A-Za-z\-单元室号楼层]*)/g;

function detectPrivateNames(text) {
  const found = [];
  [LABELED_NAME_RE, TITLED_NAME_RE, LABELED_ADDR_RE, BUILDING_ADDR_RE].forEach(function (re) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) found.push(m[1].trim());
  });
  return found;
}

function toHalfWidthAscii(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); })
    .replace(/　/g, ' ');
}

function sanitizePrivacy(text) {
  return toHalfWidthAscii(text)
    .replace(ID_CARD_RE, '$1[证件号已隐藏]')
    .replace(PHONE_RE, '$1[手机号已隐藏]')
    .replace(BANK_CARD_RE, '$1[卡号已隐藏]')
    .replace(WECHAT_RE, '$1[微信号已隐藏]');
}

// 把租客、房东、房源等名称换成代号；返回的 restore 可把云端结果里的代号换回来。
function maskNames(text, names) {
  let masked = String(text || '');
  const pairs = [];
  const seen = {};
  (names || [])
    .concat(detectPrivateNames(masked))
    .map(function (n) { return String(n || '').trim(); })
    .filter(function (n) {
      if (n.length < 2 || seen[n]) return false;
      seen[n] = true;
      return true;
    })
    .sort(function (a, b) { return b.length - a.length; })
    .forEach(function (name) {
      if (masked.indexOf(name) < 0) return;
      const token = '〔名称' + (pairs.length + 1) + '〕';
      masked = masked.split(name).join(token);
      pairs.push({ token: token, name: name });
    });
  return {
    text: masked,
    restore: function (value) {
      let out = String(value || '');
      pairs.forEach(function (p) {
        out = out.split(p.token).join(p.name);
      });
      return out;
    }
  };
}

module.exports = { sanitizePrivacy, maskNames };
