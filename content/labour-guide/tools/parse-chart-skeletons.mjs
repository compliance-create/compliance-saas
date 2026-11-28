#!/usr/bin/env node
/**
 * 把 describe_images 的原始输出解析成"流程骨架 JSON"(内部素材层)。
 * 输出: data/chart-skeletons.json —— 只给内部核查用, **不进展示层**。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORK = path.resolve(ROOT, '..', '..', '_work');

const rawFiles = fs.readdirSync(WORK).filter((f) => f.startsWith('_describe-batch-')).sort((a, b) => Number(a.match(/-(\d+)\./)[1]) - Number(b.match(/-(\d+)\./)[1]));
const meta = JSON.parse(fs.readFileSync(path.join(WORK, 'chart-temp-urls.json'), 'utf8'));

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

const out = [];
let cursor = 0;
let missing = 0;
for (const f of rawFiles) {
  const j = JSON.parse(fs.readFileSync(path.join(WORK, f), 'utf8'));
  const results = j.results || [];
  for (const r of results) {
    const item = meta[cursor++];
    if (!item) break;
    if (!r.success) {
      missing++;
      out.push({ id: item.id, name: item.name, ok: false, error: String(r.error || '').slice(0, 200) });
      continue;
    }
    const parsed = parseJsonFromText(r.description || '');
    if (!parsed || parsed.hasChart === false) {
      missing++;
      out.push({ id: item.id, name: item.name, ok: false, error: '未能解析出流程图结构' });
      continue;
    }
    out.push({
      id: item.id,
      name: item.name,
      ok: true,
      title: parsed.title || item.name,
      steps: (parsed.steps || []).map((s, i) => ({
        order: s.order ?? i + 1,
        kind: s.kind || 'action',
        // ⚠ 这里保存的是**图上原文**, 属受保护表达 —— 只用于内部核查与交叉验证,
        //    展示层一律用重绘后的自有表述, 由 verify-site-safe.mjs 把关。
        text: s.text || '',
        branch: s.branch || null,
      })),
      notes: parsed.notes || '',
    });
  }
}

fs.writeFileSync(path.join(ROOT, 'data', 'chart-skeletons.json'), JSON.stringify(out, null, 2), 'utf8');
const ok = out.filter((x) => x.ok).length;
console.log(`解析 ${out.length} 张, 成功 ${ok}, 失败 ${missing}`);
for (const x of out.filter((y) => !y.ok)) console.log('  ✗', x.id, x.name, x.error);
const totalSteps = out.reduce((s, x) => s + (x.steps || []).length, 0);
console.log(`步骤总数 ${totalSteps}`);
