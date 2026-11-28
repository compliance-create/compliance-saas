/**
 * 对 3 张"流程表/要素表"类图片做**表格**抽取(它们不是流程图)。
 * 输出的表内容属法律要素/计算规则(A/B 类), 展示层按自有版式重排。
 *
 * 用法: node tools/describe-chart-tables.mjs [workDir]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WORK = process.argv[2] || '_work';
const OUT = path.join(WORK, 'chart-tables-raw.json');
const IDS = ['chart-14', 'chart-15', 'chart-19'];

const urls = JSON.parse(fs.readFileSync(path.join(WORK, 'chart-temp-urls.json'), 'utf8')).filter((u) => IDS.includes(u.id));
if (!urls.length) {
  console.error('没找到目标图的 temp_url');
  process.exit(1);
}

const PROMPT = [
  '这一页是一本中文劳动用工实务书的扫描页, 其中有一张**表格**(不是流程图)。',
  '请只提取这张表格的内容, 忽略正文段落、页眉页脚。',
  '如果这一页没有表格, 只输出 {"hasTable": false}。',
  '',
  '输出严格 JSON, 不要解释文字:',
  '{',
  '  "hasTable": true,',
  '  "title": "表格标题",',
  '  "headers": ["第一列列名", "第二列列名"],',
  '  "rows": [["单元格文本", "单元格文本"], ...],',
  '}',
  '',
  '要求:',
  '1. rows 按表格原有顺序, 每一行是一个数组, 长度与 headers 一致(合并的单元格留空字符串)。',
  '2. 单元格文字照抄图上的字, 不要改写、不要补充。',
  '3. 表格里的换行用空格连接成一行。',
].join('\n');

const image_info = urls.map((u) => ({ url: u.temp_url, prompt: PROMPT, mime_type: 'image/png' }));
const argsFile = path.join(WORK, '_table-args.json');
fs.writeFileSync(argsFile, JSON.stringify({ image_info }), 'utf8');
const raw = execFileSync('mcode-tools', ['connector', 'call', 'connector__matrix__describe_images', '--args-file', argsFile], {
  encoding: 'utf8',
  shell: true,
  maxBuffer: 64 * 1024 * 1024,
});
fs.writeFileSync(OUT, raw, 'utf8');
console.log(raw.slice(0, 300));
