// 轻量单测：只验证 AI 返回解析与选项乱序映射，不依赖 DOM
// 用法： node test-parse.js
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'sirui-ai-answer.user.js');
const code = fs.readFileSync(FILE, 'utf8');

// 造一个最小 window，让脚本进入"测试钩子"分支就返回，不碰 DOM
global.window = { __MIAO_TEST__: true };
// eslint-disable-next-line no-eval
eval(code);

const dbg = global.window.__miaoDebug;
if (!dbg) {
  console.error('❌ 没拿到 __miaoDebug');
  process.exit(1);
}

let fail = 0;
function eq(name, got, expect) {
  const g = JSON.stringify(got);
  const e = JSON.stringify(expect);
  if (g !== e) { fail++; console.log(`❌ ${name}\n   期望 ${e}\n   实际 ${g}`); }
  else console.log(`✅ ${name}`);
}

const P = (s) => dbg.parseAIJson(s).answers;

// ---- 1. 各种返回格式 ----
eq('新格式 answers+reasons', P('{"answers":{"1":"D","2":"ABD"},"reasons":{"1":"以上都是"}}'), { 1: 'D', 2: 'ABD' });
eq('markdown 包裹', P('```json\n{"1":"A","2":"ACD"}\n```'), { 1: 'A', 2: 'ACD' });
eq('裸对象', P('{"1":"A"}'), { 1: 'A' });
eq('0 基编号自动 +1', P('{"0":"A","1":"B"}'), { 1: 'A', 2: 'B' });
eq('纯文本 1.A 2.C', P('1.A 2.C'), { 1: 'A', 2: 'C' });
eq('中文答案映射', P('{"1":"正确","2":"错误"}'), { 1: 'A', 2: 'B' });
eq('数组答案拼接', P('{"1":["A","C"]}'), { 1: 'AC' });
eq('包一层"答案"', P('{"答案":{"1":"D"}}'), { 1: 'D' });
eq('小写+空格', P('{"1":"a","2":"b c"}'), { 1: 'A', 2: 'BC' });
eq('嵌套对象带理由', P('{"answers":{"1":{"选项":"B","理由":"不是A"}}}'), { 1: 'B' });

// ---- 2. 理由抽取 ----
const r = dbg.parseAIJson('{"answers":{"1":"D"},"reasons":{"1":"以上都是"}}').reasons;
eq('理由抽取', r[1], '以上都是');

// ---- 3. 空内容不抛错 ----
eq('空字符串', P(''), {});
eq('乱码文本', P('我不知道'), {});

// ---- 4. 缓存：条目归一化 ----
eq('旧格式字符串', dbg.normCacheEntry('AB').a, 'AB');
eq('旧格式 {a,t}', dbg.normCacheEntry({ a: 'c', t: 123 }).a, 'C');
eq('新格式带题干', dbg.normCacheEntry({ a: 'AB', s: '题干', o: ['A. x'], ty: 'multi' }).s, '题干');
eq('非法字符过滤', dbg.normCacheEntry({ a: 'a1b!C' }).a, 'ABC');
eq('null 安全', dbg.normCacheEntry(null).a, '');

// ---- 5. 导出 + 导入往返 ----
{
  const cache = {};
  dbg.cacheSet(cache, 'k1', 'ab', { stem: '题干一', options: [{ letter: 'A', text: 'x' }, { letter: 'B', text: 'y' }], type: 'multi' });
  const text = dbg.buildExportText(cache);
  const back = {};
  const r = dbg.parseImportText(text, back);
  eq('导出/导入 新增条数', r.added, 1);
  eq('导出/导入 答案保留', dbg.cacheGet(back, 'k1'), 'AB');
  eq('导出/导入 题干保留', dbg.normCacheEntry(back.k1).s, '题干一');
}

// ---- 6. 导入数组格式（自动生成 key） ----
{
  const cache = {};
  const r = dbg.parseImportText(JSON.stringify([
    { stem: 'abc', options: ['A. x', 'B. y'], answer: 'b', type: 'single' },
    { stem: '', answer: 'A' },                       // 没题干 → 跳过
    { stem: 'noans', options: ['A. q'] },            // 没答案 → 跳过
  ]), cache);
  const key = dbg.hash('abc' + '|' + 'x|y');
  eq('数组导入 新增', r.added, 1);
  eq('数组导入 跳过', r.skipped, 2);
  eq('数组导入 生成的 key 与脚本一致', !!cache[key], true);
  eq('数组导入 答案大写', dbg.cacheGet(cache, key), 'B');
  eq('数组导入 选项补字母', dbg.normCacheEntry(cache[key]).o[0], 'A. x');
}

// ---- 7. 导入非法内容报错 ----
{
  let msg = '';
  try { dbg.parseImportText('这不是json', {}); } catch (e) { msg = e.message; }
  eq('非法 JSON 报错', msg.indexOf('JSON') >= 0, true);
}

// ---- 8. 覆盖已有 key 记为 updated ----
{
  const cache = {};
  dbg.cacheSet(cache, 'k', 'A', { stem: 's', options: [{ letter: 'A', text: 'x' }, { letter: 'B', text: 'y' }], type: 'single' });
  const r = dbg.parseImportText(JSON.stringify({ k: { a: 'B', s: 's' } }), cache);
  eq('覆盖计数', r.updated, 1);
  eq('覆盖后答案', dbg.cacheGet(cache, 'k'), 'B');
}

// ---- 9. 从"有答案的页面"抓题（纯文本驱动，模拟错题解析页） ----
const PAGE_TEXT = [
  '考试结果',
  '电商数据化运营试题一',
  '错误：4',
  '80 分数',
  '3 （单选）下面哪一项属于用户自主访问流量？',
  'A. 通过淘宝搜索来的流量',
  'B. 用户从自己的购物车，收藏夹里来的流量',
  'C. 通过一淘搜索来的流量',
  'D. 从商城首页来的流量',
  '正确答案：B    学生答案：B',
  '说明：B',
  '4 （单选）淘宝搜索综合排序销量的计量单位是',
  'A. 付款笔数',
  'B. 付款人数',
  'C. 收货人数',
  'D. 付款件数',
  '正确答案：C',
  '学生答案：B',
  '说明：C',
  '5 （多选）电商数据采集的常见方式包括',
  'A. 平台公开接口',
  'B. 网页抓取',
  'C. 人工整理',
  'D. 购买第三方数据',
  '正确答案：ABCD',
  '说明：A 是接口，B 是抓取，C/D 也常见',
  '6 （判断）商品标题越长越有利于搜索排名',
  'A. 正确',
  'B. 错误',
  '正确答案：错误',
  '学生答案：正确',
  '说明：标题过长会被截断',
].join('\n');

const parsed = dbg.parseAnswersFromPage(PAGE_TEXT);
eq('抓取题数', parsed.length, 4);
eq('抓取第1题答案', parsed[0] && parsed[0].answer, 'B');
eq('抓取第1题题型', parsed[0] && parsed[0].type, 'single');
eq('抓取第1题题干去题号', !/^\d/.test(parsed[0] ? parsed[0].stem : ''), true);
eq('抓取第1题选项数', parsed[0] && parsed[0].options.length, 4);
eq('抓取第2题答案（学生答案在前也不串）', parsed[1] && parsed[1].answer, 'C');
eq('抓取第2题选项A文本', parsed[1] && parsed[1].options[0].text, '付款笔数');
eq('抓取第3题多选答案', parsed[2] && parsed[2].answer, 'ABCD');
eq('抓取第3题题型', parsed[2] && parsed[2].type, 'multi');
eq('判断题中文答案→字母B', parsed[3] && parsed[3].answer, 'B');
eq('题干不被说明污染', parsed[3] && parsed[3].stem.indexOf('说明'), -1);

// ---- 10. 指纹匹配（题干排版不同也能命中） ----
const fakeCache = {};
dbg.cacheSet(fakeCache, 'k1', 'c', {
  stem: '3 （单选）下面哪一项属于用户自主访问流量？',
  options: [{ letter: 'A', text: '甲' }, { letter: 'B', text: '乙' }],
  type: 'single',
});
const variant = '（单选） 下面哪一项属于 用户自主访问流量 ?';
const hitByFingerprint = dbg.lookupCache(fakeCache, { key: 'no-such-key', stem: variant });
eq('指纹兜底命中', hitByFingerprint, 'C');
eq('指纹一致', dbg.normalizeStemKey('3 （单选）下列哪项？'), dbg.normalizeStemKey('（单选）下列哪项'));

// ---- 11. 实验序号解析（中文数字） ----
const NO = [
  ['实验一 HTML源码解析', 1],
  ['实验九 统计分析', 9],
  ['实验十 分析竞店', 10],
  ['实验十一 分析竞店价格', 11],
  ['实验十九 分析客户问题', 19],
  ['实验二十 撰写报告', 20],
  ['实验三十 业绩分解表', 30],
  ['实验三十四 AI竞品价格', 34],
  ['实验12 数字序号', 12],
];
NO.forEach(([t, expect]) => {
  const got = dbg.experimentNo(t);
  if (got !== expect) fail++, console.log(`❌ 序号解析「${t}」期望 ${expect}，实际 ${got}`);
  else console.log(`✅ 序号解析 ${expect}`);
});

// ---- 12. 答题页标题解析（实训N / 已答题N次 / 还可答题N次 / 最高分） ----
const HEADER_TEXT = '实训二十 (共5题,判断 20分/题，单选 20分/题，多选 20分/题，共100 分，' +
  '已答题1次，还可答题2次，已答题最高60 分) 实训任务> 分析客户问题';
{
  const h = dbg.parseAnswerHeader(HEADER_TEXT);
  eq('标题解析：实验序号', h.no, 20);
  eq('标题解析：已答题次数', h.answered, 1);
  eq('标题解析：还可答题', h.left, 2);
  eq('标题解析：最高分', h.best, 60);
  const h2 = dbg.parseAnswerHeader('实训十 (共5题,判断 20分/题，已答题0次，还可答题3次)');
  eq('标题解析：未答题', h2.answered, 0);
  eq('标题解析：序号十', h2.no, 10);
}

console.log(fail ? `\n❌ 共 ${fail} 个用例失败` : '\n✅ 全部用例通过');
process.exit(fail ? 1 : 0);
