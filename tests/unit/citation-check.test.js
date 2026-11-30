// 法条校验器单测 (2026-11-13 改版后)
const { checkCitation, checkCitations, normalizeLawName, normalizeArticle } = require('./legal-citation-check.js');

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => { FAIL++; console.log('  FAIL  ' + m); if (d !== undefined) console.log('        ' + String(d).slice(0, 220)); };
function eq(expected, actual, label) {
  if (expected === actual) ok(label); else bad(label, `期望=[${expected}] 实际=[${actual}]`);
}
function statusOf(input, expected, label) {
  const r = checkCitation(input);
  if (r.status === expected) ok(`${label} (${r.status})`);
  else bad(`${label} 期望=${expected}`, `实际=${r.status} | ${r.message}`);
}

console.log('\n=== 一、法律名称归一 (劳动法系) ===');
eq('劳动合同法', normalizeLawName('《劳动合同法》'), '《劳动合同法》');
eq('劳动合同法', normalizeLawName('中华人民共和国劳动合同法'), '中华人民共和国劳动合同法');
eq('劳动合同法实施条例', normalizeLawName('《劳动合同法实施条例》'), '《劳动合同法实施条例》不能被《劳动合同法》截胡');
eq('劳动争议调解仲裁法', normalizeLawName('《劳动争议调解仲裁法》'), '《劳动争议调解仲裁法》不能被《仲裁法》截胡');
eq('劳动法', normalizeLawName('《劳动法》'), '《劳动法》');
eq('社会保险法', normalizeLawName('《社会保险法》'), '《社会保险法》');
eq('民法典', normalizeLawName('《中华人民共和国民法典》'), '《中华人民共和国民法典》');
eq('民诉法', normalizeLawName('《中华人民共和国民事诉讼法》'), '《中华人民共和国民事诉讼法》');
eq(null, normalizeLawName('《火星法》'), '不存在的法名认不出');

console.log('\n=== 二、法条库索引 (正则修复: 无空格写法要能入库) ===');
// 《劳动合同法》第87条 在 labour-items 里被引用 → 修之前索引是空的, 永远查不到
statusOf({ name: '《劳动合同法》', article: '第八十七条' }, 'in_library', '《劳动合同法》第87条 → 已收录');
statusOf({ name: '《劳动法》', article: '第五十条' }, 'in_library', '《劳动法》第50条 → 已收录');
statusOf({ name: '《劳动合同法》', article: '第四十条' }, 'in_library', '《劳动合同法》第40条 → 已收录');
statusOf({ name: '《社会保险法》', article: '第五十八条' }, 'in_library', '《社会保险法》第58条 → 已收录');

console.log('\n=== 三、基准条文表回归 (原始 bug: 667 写成 677) ===');
eq(667, normalizeArticle('第六百六十七条')[0], 'normalizeArticle 中文数字');
eq(677, normalizeArticle('第六百七十七条')[0], 'normalizeArticle 677');
statusOf(
  { name: '《民法典》', article: '第六百六十七条', content: '借款合同是借款人向贷款人借款，到期返还借款并支付利息的合同。' },
  'verified',
  '民法典667 条号与内容一致 → 已核验',
);
const mism = checkCitation({
  name: '《民法典》',
  article: '第六百七十七条',
  content: '借款合同是借款人向贷款人借款，到期返还借款并支付利息的合同。',
});
if (mism.status === 'mismatch' && mism.expectedArticle === 667) {
  ok('民法典677 配 667 的内容 → 报不符并指出 667');
} else {
  bad('民法典677 配 667 的内容 → 报不符并指出 667', `${mism.status} expected=${mism.expectedArticle}`);
}

console.log('\n=== 四、劳动法系内容核验 (第二层: 平台审核清单要点) ===');
const c87 = checkCitation({
  name: '《劳动合同法》',
  article: '第八十七条',
  content: '用人单位违法解除劳动合同的，应当依照经济补偿标准的二倍向劳动者支付赔偿金。',
});
console.log('        第87条 →', c87.status, '|', c87.message);
if (c87.status === 'verified' || c87.status === 'in_library') ok('第87条 不再是 unverified');
else bad('第87条 不再是 unverified', c87.status);

const c48 = checkCitation({
  name: '《劳动合同法》',
  article: '第四十八条',
  content: '用人单位违法解除劳动合同，劳动者要求继续履行的应当支持，赔偿金依照第八十七条的规定支付。',
});
console.log('        第48条 →', c48.status, '|', c48.message);
eq('劳动合同法', c48.law, '第48条: 法律名称被正确识别为《劳动合同法》');
if (c48.status !== 'unverified' || c48.law !== null) ok('第48条 不再是「无法识别法律名称」');
else bad('第48条 不再是「无法识别法律名称」', c48.message);

console.log('\n=== 五、AI 只写条号不写法律名 ===');
const inferred = checkCitation({ article: '第八十七条' });
console.log('        无名第87条 →', inferred.status, '|', inferred.message);
if (inferred.law === '劳动合同法' || inferred.status !== 'unverified') ok('无名时可按条号推断');
else bad('无名时可按条号推断', `${inferred.law} ${inferred.status}`);

const unknown = checkCitation({ name: '《火星法》', article: '第三百条' });
console.log('        《火星法》第三百条 →', unknown.status, '|', unknown.message);
if (unknown.law === null && /不在平台法条库覆盖范围/.test(unknown.message)) {
  ok('认不出的法律名不会被偷偷换成别的法');
} else {
  bad('认不出的法律名不会被偷偷换成别的法', `${unknown.law} | ${unknown.message}`);
}

console.log('\n=== 六、误伤防护: 相邻条文不能互相打架 ===');
// 第46条(经济补偿) vs 第47条(经济补偿标准) 要点高度相似, 不能报「不符」
const c46 = checkCitation({
  name: '《劳动合同法》',
  article: '第四十六条',
  content: '劳动者依照第三十八条规定解除劳动合同的，用人单位应当向劳动者支付经济补偿。',
});
console.log('        第46条 →', c46.status, '|', c46.message);
if (c46.status !== 'mismatch') ok('相邻条文不误报不符');
else bad('相邻条文不误报不符', c46.message);

console.log('\n=== 七、批量接口 ===');
const batch = checkCitations([
  { name: '《劳动合同法》', article: '第四十条' },
  { name: '《民法典》', article: '第六百七十七条', content: '借款合同是借款人向贷款人借款，到期返还借款并支付利息的合同。' },
]);
eq(2, batch.length, 'checkCitations 批量返回条数');
eq('in_library', batch[0].status, '批量第1条');
eq('mismatch', batch[1].status, '批量第2条');

console.log('\n════════════════════════════════');
console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
console.log('════════════════════════════════');
process.exit(FAIL === 0 ? 0 : 1);
