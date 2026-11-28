/**
 * 把 3 张表的抽取结果并进 chart-skeletons.json, 并输出一份**紧凑的撰写输入**
 * (步骤骨架压成一行一条), 供撰写展示层自有表述时对照。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORK = path.resolve(ROOT, '..', '..', '_work');

function parseJsonFromText(t) {
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = m ? m[1] : t;
  const s = body.indexOf('{');
  const e = body.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try {
    return JSON.parse(body.slice(s, e + 1));
  } catch {
    return null;
  }
}

// ---- 表 ----
const tableRaw = JSON.parse(fs.readFileSync(path.join(WORK, 'chart-tables-raw.json'), 'utf8'));
const tableResults = tableRaw.results || [];
const tableIds = ['chart-14', 'chart-15', 'chart-19'];
const tables = [];
tableResults.forEach((r, i) => {
  const parsed = parseJsonFromText(r.description || '');
  if (!parsed || parsed.hasTable === false) {
    console.log('表抽取失败:', tableIds[i]);
    return;
  }
  tables.push({
    id: tableIds[i],
    kind: 'table',
    title: parsed.title || '',
    headers: parsed.headers || [],
    rows: parsed.rows || [],
  });
});

// ---- 骨架 ----
const skel = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'chart-skeletons.json'), 'utf8'));
const skelById = new Map(skel.map((s) => [s.id, s]));
for (const t of tables) skelById.set(t.id, { ...t, ok: true, steps: [] });

const merged = [...skelById.values()].sort((a, b) => a.id.localeCompare(b.id));
fs.writeFileSync(path.join(ROOT, 'data', 'chart-skeletons.json'), JSON.stringify(merged, null, 2), 'utf8');

// ---- 紧凑撰写输入 ----
let out = '# 流程图骨架(紧凑)\n\n> 每行一张图; 步骤用 "n|类型|文字" 竖线分隔; D=判定(带分支)\n\n';
for (const s of merged) {
  out += `\n## ${s.id} ${s.title}\n`;
  if (s.kind === 'table') {
    out += `- 表头: ${(s.headers || []).join(' | ')}\n`;
    for (const row of s.rows || []) out += `- 行: ${row.join(' | ')}\n`;
    continue;
  }
  for (const st of s.steps || []) {
    const br = st.branch ? `  <= 分支 是:${st.branch.yes || ''} 否:${st.branch.no || ''}` : '';
    out += `- ${st.order}${st.kind === 'decision' ? 'D' : ''}|${st.text}${br}\n`;
  }
}
fs.writeFileSync(path.join(WORK, 'chart-skeletons-brief.md'), out, 'utf8');
console.log(`骨架 ${merged.length} 张(流程图 ${merged.filter((m) => m.kind !== 'table').length} / 表 ${tables.length})`);
console.log(`紧凑输入 ${(out.length / 1024).toFixed(1)} KB -> ${path.join(WORK, 'chart-skeletons-brief.md')}`);
