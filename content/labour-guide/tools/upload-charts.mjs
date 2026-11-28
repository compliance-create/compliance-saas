/**
 * 批量上传 33 张流程图, 收集 temp_url, 落盘成 JSON 供 describe_images 批量调用。
 * ⚠ temp_url 有效期 1 小时, 所以这一步要紧接着跑图像理解。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHARTS = path.resolve(__dirname, '..', 'assets', 'charts');
const OUT = path.resolve(__dirname, '..', '..', '..', '_work', 'chart-temp-urls.json');

const manifest = JSON.parse(fs.readFileSync(path.join(CHARTS, 'manifest.json'), 'utf8'));
const out = [];
for (const m of manifest) {
  const file = path.join(CHARTS, m.file);
  const raw = execFileSync('mcode-tools', ['upload_temp_url', file], { encoding: 'utf8', shell: true });
  const j = JSON.parse(raw);
  out.push({ id: m.id, name: m.name, chapterId: m.chapterId, file: m.file, temp_url: j.temp_url });
  process.stdout.write(`${m.id} ${m.name}\n`);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
console.log(`\n${out.length} 个 temp_url -> ${OUT}`);
