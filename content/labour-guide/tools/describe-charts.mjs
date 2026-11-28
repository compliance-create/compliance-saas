/**
 * 调 describe_images 批量把流程图转成"步骤骨架 JSON"。
 * 图像内容不进上下文, 只落盘 —— 33 张图全读一遍的话上下文会爆。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const URLS = process.argv[2];
const OUT = process.argv[3];
const BATCH = Number(process.argv[4] || 4);

const urls = JSON.parse(fs.readFileSync(URLS, 'utf8'));

const PROMPT = [
  '这一页是一本中文劳动用工实务书的扫描页, 其中有一张流程图(可能还有正文段落)。',
  '请只提取**流程图本身**的结构信息, 忽略正文段落、页眉页脚。',
  '如果这一页里没有流程图, 只输出 {"hasChart": false}。',
  '',
  '输出严格 JSON, 不要任何解释文字:',
  '{',
  '  "hasChart": true,',
  '  "title": "流程图标题",',
  '  "steps": [',
  '    { "order": 1, "kind": "start|action|decision|end", "text": "节点里的文字",',
  '      "branch": { "yes": "是分支后继节点的文字", "no": "否分支后继节点的文字" } },',
  '    ...',
  '  ],',
  '  "notes": "图上其它说明性小字(没有就写空字符串)"',
  '}',
  '',
  '要求:',
  '1. steps 按流程的执行顺序排列, 不要漏节点, 也不要把正文段落混进来。',
  '2. decision 节点才有 branch; 其它节点 branch 写 null。',
  '3. 文字照抄图上的字, 不要改写、不要补充。',
].join('\n');

const results = [];
for (let i = 0; i < urls.length; i += BATCH) {
  const batch = urls.slice(i, i + BATCH);
  const image_info = batch.map((u) => ({ url: u.temp_url, prompt: PROMPT, mime_type: 'image/png' }));
  const argsFile = path.join(path.dirname(OUT), `_describe-args-${i}.json`);
  fs.writeFileSync(argsFile, JSON.stringify({ image_info }), 'utf8');
  process.stdout.write(`批次 ${i / BATCH + 1}: ${batch.map((b) => b.id).join(', ')} ... `);
  try {
    const raw = execFileSync('mcode-tools', ['connector', 'call', 'connector__matrix__describe_images', '--args-file', argsFile], {
      encoding: 'utf8',
      shell: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.writeFileSync(argsFile, raw, 'utf8'); // 留原始输出备查
    results.push({ batch: batch.map((b) => ({ id: b.id, name: b.name })), raw });
    console.log('ok');
  } catch (e) {
    console.log('失败:', (e.stderr || e.message || '').toString().slice(0, 200));
    results.push({ batch: batch.map((b) => ({ id: b.id, name: b.name })), error: String(e.message || e).slice(0, 500) });
  }
  fs.renameSync(argsFile, path.join(path.dirname(OUT), `_describe-batch-${i}.json`));
}

fs.writeFileSync(OUT, JSON.stringify(results, null, 2), 'utf8');
console.log(`\n结果 -> ${OUT}`);
