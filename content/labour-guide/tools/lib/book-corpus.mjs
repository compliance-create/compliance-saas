/**
 * =====================================================
 * "书内原文"语料装载器
 *
 * 把内部素材层里**直接来自书**的文本收集成一个语料数组, 供版权扫描比对。
 *
 * ⚠ 法条原文(A 类)也收进语料: 因为"展示层允许引用法条"不等于"允许大段照抄
 *   法条正文"。展示层只应出现 `《劳动合同法》第8条` 这样的**引用**;
 *   若某条 summary 里塞进了 30 字以上的法条正文, 应当判红。
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

/**
 * 内部素材层(书内原文)是否在本机可用。
 *
 * ⚠ 为什么需要这个判断 (2026-11-28):
 *   本仓库是 **public**, 而书内原文**不能**进版本库(见根 .gitignore 的说明),
 *   所以别人克隆仓库后 `datasets/1..4` 与 `data/` 是不存在的。
 *
 *   而"版权相似度守卫"的逻辑本身就是**拿书内原文当基准**, 看展示层有没有抄袭 ——
 *   没有基准, 这个检查在原理上就做不了, 不是"守卫坏了"。
 *
 *   所以: 缺原文时给出**明确的说明**并跳过相似度检查, 而不是抛一堆
 *   "Cannot read properties of undefined" 让后来者以为代码有问题。
 *
 * @returns {{available: boolean, missing: string[]}}
 */
export function bookCorpusAvailability() {
  const required = [
    'datasets/1-charts-tools.json',
    'datasets/2-surveys.json',
    'datasets/3-qa.json',
    'datasets/4-solutions.json',
  ];
  const missing = required.filter((p) => !fs.existsSync(path.join(ROOT, p)));
  return { available: missing.length === 0, missing };
}

/** 缺原文时的统一提示文案 */
export const CORPUS_MISSING_HINT = [
  '',
  '  ⚠ 内部素材层(书内原文)不在本机 —— 相似度检查已跳过。',
  '    这不是守卫坏了: 版权检查需要拿书内原文当基准, 没有基准就做不了这个检查。',
  '    原因: 本仓库是 public, 书内原文按版权要求**不进版本库**(见根 .gitignore)。',
  '    需要完整校验时, 请在有原文的机器上跑本守卫。',
].join('\n');

/**
 * 分成两套语料, 对应 docs/COPYRIGHT.md 的三类分级:
 *   prose   —— 作者自己的文字(B/C 类)。展示层与之重合 >= 30 字 => 判红。
 *   statute —— 法律法规原文(A 类)。可合理引用, 但不允许大段照抄,
 *              所以与之重合 >= 40 字 => 判红(允许出现法定列举等短引用)。
 *
 * @returns {{prose: string[], statute: string[], proseLabels: string[], statuteLabels: string[]}}
 */
export function loadBookCorpus() {
  const prose = [];
  const statute = [];
  // ⚠ 标签必须与各自数组**逐条对齐**。
  //   之前只有一个混在一起的 labels[], 法条标签也推进去了 ——
  //   于是 labels[i] 并不对应 prose[i], 按下标取标签会张冠李戴。
  //   现在分成 proseLabels / statuteLabels, 各自与本数组严格同步。
  const proseLabels = [];
  const statuteLabels = [];
  const push = (t, label) => {
    const s = String(t ?? '').trim();
    if (!s) return;
    prose.push(s);
    proseLabels.push(label);
  };
  const pushStatute = (t, label) => {
    const s = String(t ?? '').trim();
    if (!s) return;
    statute.push(s);
    statuteLabels.push(label);
  };

  // --- 1. 问题及答疑 ---
  const qa = read('datasets/3-qa.json');
  for (const q of qa.qa) {
    push(q.question, `qa:${q.id}.question`);
    push(q.answer, `qa:${q.id}.answer`);
  }
  for (const f of qa.focuses) {
    for (const b of f.bullets || []) push(b, `focus:${f.id}`);
  }
  for (const c of qa.cases || []) {
    push(c.brief, `case:${c.id}.brief`);
    push(c.focus, `case:${c.id}.focus`);
    push(c.judgment, `case:${c.id}.judgment`);
    push(c.analysis, `case:${c.id}.analysis`);
  }

  // --- 2. 解决方案 ---
  const sol = read('datasets/4-solutions.json');
  for (const s of sol.solutions) {
    push(s.overview, `sol:${s.id}.overview`);
    push(s.body, `sol:${s.id}.body`);
  }
  for (const l of sol.laws) {
    pushStatute((l.articles || []).join(''), `law:${l.id}.text`);
  }

  // --- 3. 图表工具 ---
  const ct = read('datasets/1-charts-tools.json');
  for (const t of ct.tools) {
    push(t.title, `tool:${t.id}.title`);
    push(t.body, `tool:${t.id}.body`);
    for (const [k, v] of Object.entries(t.fields || {})) {
      push(`${k} ${v}`, `tool:${t.id}.field.${k}`);
    }
  }
  for (const t of ct.tables) {
    push(t.title, `table:${t.id}.title`);
    for (const h of t.headers || []) push(h, `table:${t.id}.header`);
    for (const r of t.rows || []) push(r.join(' '), `table:${t.id}.row`);
  }
  for (const c of ct.charts) {
    push(c.title, `chart:${c.id}.title`);
  }

  // --- 4. 问卷调查 ---
  const sv = read('datasets/2-surveys.json');
  for (const s of sv.surveys) {
    for (const q of s.questions) {
      push(q.question, `${s.id}:${q.id}.question`);
      push(q.purpose, `${s.id}:${q.id}.purpose`);
      push(q.analysis, `${s.id}:${q.id}.analysis`);
      for (const o of q.options || []) push(o.text, `${s.id}:${q.id}.opt.${o.key}`);
    }
  }

  // --- 5. 流程图骨架(图像理解抽出的节点文字, 贴近书中图上文字) ---
  try {
    const sk = read('data/chart-skeletons.json');
    const walk = (v) => {
      if (typeof v === 'string') push(v, 'skeleton');
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(sk);
  } catch {
    /* 骨架文件缺失不影响其它检查 */
  }

  return { prose, statute, proseLabels, statuteLabels };
}
