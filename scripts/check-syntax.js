// 全仓静态体检：node scripts/check-syntax.js
// JS 语法、JSON 解析、WXML 标签配对 / 表达式 / 事件函数存在性、WXSS 结构、app.json 页面完整性、require 路径。
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const mini = path.join(root, 'miniprogram');
const errors = [];
const counts = { js: 0, json: 0, wxml: 0, wxss: 0 };

function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    if (['.git', 'node_modules', '__MACOSX'].indexOf(e.name) >= 0) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  });
  return out;
}

function report(file, msg) {
  errors.push(path.relative(root, file) + ': ' + msg);
}

function checkJs(file) {
  const src = fs.readFileSync(file, 'utf8');
  const esm = /^export\s/m.test(src);
  const r = spawnSync(process.execPath, ['--input-type=' + (esm ? 'module' : 'commonjs'), '--check', '-'], { input: src, encoding: 'utf8' });
  if (r.status !== 0) report(file, (r.stderr || '').split('\n').slice(0, 5).join(' '));
  const re = /require\('(\.[^']+)'\)/g;
  let m;
  while ((m = re.exec(src))) {
    const target = path.resolve(path.dirname(file), m[1]);
    if (!fs.existsSync(target) && !fs.existsSync(target + '.js') && !fs.existsSync(target + '/index.js')) report(file, '找不到 require：' + m[1]);
  }
}

function checkWxml(file) {
  const src = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const jsFile = file.replace(/\.wxml$/, '.js');
  const js = fs.existsSync(jsFile) ? fs.readFileSync(jsFile, 'utf8') : '';
  const stack = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? src.length : lt;
    checkMustache(file, src.slice(i, textEnd));
    if (lt < 0) break;
    const m = /^<(\/?)([a-z][a-z0-9-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/.exec(src.slice(lt));
    if (!m) {
      report(file, '无法解析的标签：' + src.slice(lt, lt + 60).replace(/\n/g, ' '));
      return;
    }
    if (m[1]) {
      const open = stack.pop();
      if (open !== m[2]) return report(file, '标签不配对：</' + m[2] + '> 对应 <' + open + '>');
    } else {
      const seen = {};
      const attrRe = /([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
      let a;
      while ((a = attrRe.exec(m[3]))) {
        const value = a[2] === undefined ? a[3] || '' : a[2];
        if (seen[a[1]]) report(file, '重复属性 ' + a[1]);
        seen[a[1]] = true;
        checkMustache(file, value);
        if (/^(bind|catch)/.test(a[1]) && value && !/\{\{/.test(value) &&
            !new RegExp('(^|[^\\w.])' + value + '\\s*(:|\\()', 'm').test(js)) report(file, '事件函数不存在：' + value);
      }
      if (seen['wx:elif'] || seen['wx:else']) {
        // 前一个兄弟节点必须带 wx:if / wx:elif
        if (!stack.lastClosedHadIf) report(file, 'wx:else 前面没有 wx:if');
      }
      if (!m[4]) stack.push(m[2]);
      (stack.ifs = stack.ifs || []).push(!!(seen['wx:if'] || seen['wx:elif']));
      if (m[4]) stack.lastClosedHadIf = stack.ifs.pop();
    }
    if (m[1]) stack.lastClosedHadIf = stack.ifs.pop();
    i = lt + m[0].length;
  }
  if (stack.length) report(file, '未闭合标签：' + stack.join(','));
}

function checkMustache(file, text) {
  const open = (text.match(/\{\{/g) || []).length;
  const close = (text.match(/\}\}/g) || []).length;
  if (open !== close) return report(file, '{{ }} 不配对：' + text.trim().slice(0, 60));
  (text.match(/\{\{[\s\S]*?\}\}/g) || []).forEach(function (part) {
    const exp = part.slice(2, -2);
    if (/[\w\])]\s*\(/.test(exp.replace(/'[^']*'/g, "''"))) report(file, 'WXML 表达式不能调用函数：' + exp);
    try {
      new Function('return (' + exp + ')');
    } catch (e) {
      try {
        new Function('return ({' + exp + '})');
      } catch (e2) {
        report(file, '表达式语法错误：' + exp);
      }
    }
  });
}

function checkWxss(file) {
  const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  if (/\/\*/.test(src)) report(file, '注释未闭合');
  let depth = 0;
  let buf = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      if (!buf.trim()) report(file, '缺少选择器');
      if (/;/.test(buf)) report(file, '选择器前有残留声明：' + buf.trim().slice(0, 40));
      depth += 1;
      buf = '';
    } else if (ch === '}') {
      if (buf.trim()) decl(file, buf);
      depth -= 1;
      buf = '';
      if (depth < 0) return report(file, '多余的 }');
    } else if (ch === ';') {
      if (depth > 0) decl(file, buf);
      buf = '';
    } else buf += ch;
  }
  if (depth !== 0) report(file, '大括号不配对');
  if (buf.trim()) report(file, '末尾有残留内容');
}

function decl(file, text) {
  if (!/^\s*[-a-z]+\s*:\s*\S[\s\S]*$/.test(text)) report(file, '声明错误：' + text.trim().slice(0, 40));
  if ((text.match(/\(/g) || []).length !== (text.match(/\)/g) || []).length) report(file, '括号不配对：' + text.trim());
}

walk(root, []).forEach(function (file) {
  const ext = path.extname(file).slice(1);
  if (counts[ext] === undefined) return;
  counts[ext] += 1;
  if (ext === 'js') checkJs(file);
  else if (ext === 'json') {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      report(file, e.message);
    }
  } else if (ext === 'wxml') checkWxml(file);
  else checkWxss(file);
});

const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json'), 'utf8'));
app.pages.forEach(function (p) {
  ['js', 'json', 'wxml', 'wxss'].forEach(function (ext) {
    if (!fs.existsSync(path.join(mini, p + '.' + ext))) report(path.join(mini, 'app.json'), '页面缺文件：' + p + '.' + ext);
  });
});
if (new Set(app.pages).size !== app.pages.length) report(path.join(mini, 'app.json'), '页面重复注册');
// 代码里跳转的页面必须已注册
walk(mini, []).filter(function (f) { return /\.js$/.test(f); }).forEach(function (f) {
  (fs.readFileSync(f, 'utf8').match(/['"]\/pages\/[\w\/-]+/g) || []).forEach(function (hit) {
    const p = hit.slice(2);
    if (app.pages.indexOf(p) < 0) report(f, '跳转到未注册页面：' + p);
  });
});

console.log('checked: JS ' + counts.js + ', JSON ' + counts.json + ', WXML ' + counts.wxml + ', WXSS ' + counts.wxss + ', pages ' + app.pages.length);
if (errors.length) {
  errors.forEach(function (e) { console.error('ERROR ' + e); });
  process.exit(1);
}
console.log('0 errors');
