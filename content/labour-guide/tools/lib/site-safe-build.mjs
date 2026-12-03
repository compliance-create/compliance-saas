/**
 * =====================================================
 * 展示层构建逻辑(共享模块)
 *
 * 归拢在这里的原因(2026-12-03):
 *   `build-site-safe.mjs`(生成/比对)与 `backfill-site-safe-source.mjs`(回填源)
 *   必须用**同一套**归一规则 —— 两处各写一份, 迟早分叉,
 *   回填就会把已经一致的东西判成"有差异", 越修越乱。
 *
 * ⚠ 本模块只读、不写: 写文件的事交给两个 CLI 脚本。
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';

// ---------- 法条引用格式统一 ----------
// 站点现有 79 项用的口径是阿拉伯数字(《劳动合同法》第8条 / 第10、14、82条),
// 站点 prompt 也要求【法律名称-第xx条】渲染成 chip。
// 各篇撰写时有的用中文数字, 这里统一成阿拉伯数字, 免得页面上一半一半。
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 中文数字 -> 阿拉伯数字(支持到 万) */
export function cn2num(cn) {
  if (/^\d+$/.test(cn)) return cn;
  let total = 0;
  let section = 0;
  let num = 0;
  for (const ch of cn) {
    if (ch in CN_DIGIT) num = CN_DIGIT[ch];
    else if (ch === '十') {
      section += (num || 1) * 10;
      num = 0;
    } else if (ch === '百') {
      section += (num || 1) * 100;
      num = 0;
    } else if (ch === '千') {
      section += (num || 1) * 1000;
      num = 0;
    } else if (ch === '万') {
      total = (total + section + num) * 10000;
      section = 0;
      num = 0;
    }
  }
  return String(total + section + num);
}

/** 把 "《劳动合同法》第七条" 规范成 "《劳动合同法》第7条"; 并把 "第7条、第8条" 收成 "第7、8条" */
export function normalizeCitation(s) {
  return String(s ?? '')
    .replace(/第([零〇一二两三四五六七八九十百千万\d]+)条/g, (_m, num) => `第${cn2num(num)}条`)
    .replace(/第(\d+)条、第(\d+)条/g, '$1、$2')
    .trim();
}

export function normalizeCitations(list) {
  return (list || []).map(normalizeCitation).filter(Boolean);
}

// ⚠ 2026-12-02: 散文里的条号也要归一。
//   原来只归一了 legalBasis / articles / invalidArticles 这些**数组**,
//   于是「其中第五条已标注失效」这类写在 point / issue / action 里的条号漏网 ——
//   而 point 是直接印在公开页上的, 客户看到的就是「第五条」。
//   数组专用的「第7条、第8条」→「第7、8条」收拢对散文不合适, 所以散文只做数字替换。
export function normalizeNumeralInText(s) {
  return String(s ?? '').replace(/第([零〇一二两三四五六七八九十百千万\d]+)条/g, (_m, num) => `第${cn2num(num)}条`);
}

/** 把对象里的字符串字段与字符串数组字段都做一次条号数字替换 */
export function normalizeTextFields(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') obj[k] = normalizeNumeralInText(v);
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
      obj[k] = v.map(normalizeNumeralInText);
    }
  }
}

/**
 * 从撰写源构建展示层数据集(纯计算, 不写文件)。
 *
 * @param {string} root content/labour-guide 目录
 * @returns {{dataset: object, serialized: string, partFiles: string[]}}
 */
export function buildDataset(root) {
  const SRC_DIR = path.join(root, 'data', 'site-safe');
  const read = (p) => JSON.parse(fs.readFileSync(path.resolve(root, p), 'utf8'));

  // ---- 1. 收集各篇撰写结果 ----
  const partFiles = fs
    .readdirSync(SRC_DIR)
    .filter((f) => /^part-\d+\.json$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  if (partFiles.length === 0) {
    throw new Error('找不到 data/site-safe/part-N.json —— 先跑撰写流程');
  }

  const chapters = [];
  const tools = [];
  const risks = [];
  const laws = [];
  const seen = { chapters: new Set(), tools: new Set(), risks: new Set(), laws: new Set() };

  for (const f of partFiles) {
    const p = JSON.parse(fs.readFileSync(path.join(SRC_DIR, f), 'utf8'));
    for (const c of p.chapters || []) {
      if (seen.chapters.has(c.chapterId)) throw new Error(`chapterId 重复: ${c.chapterId}`);
      seen.chapters.add(c.chapterId);
      chapters.push(c);
    }
    for (const t of p.tools || []) {
      if (seen.tools.has(t.id)) throw new Error(`tool id 重复: ${t.id}`);
      seen.tools.add(t.id);
      tools.push(t);
    }
    for (const r of p.risks || []) {
      if (seen.risks.has(r.id)) throw new Error(`risk id 重复: ${r.id}`);
      seen.risks.add(r.id);
      risks.push(r);
    }
    for (const l of p.laws || []) {
      if (seen.laws.has(l.id)) throw new Error(`law id 重复: ${l.id}`);
      seen.laws.add(l.id);
      laws.push(l);
    }
  }

  chapters.sort((a, b) => String(a.chapterId).localeCompare(String(b.chapterId)));
  tools.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  risks.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  laws.sort((a, b) => String(a.id).localeCompare(String(b.id)));

  // ---- 1b. 补齐派生字段: 章归属 / 篇信息 ----
  // 内部层的 solutions 里已经有权威的 篇/章 名称, 展示层直接对齐(主题标签不是作品)。
  const solMeta = new Map(read('datasets/4-solutions.json').solutions.map((s) => [s.chapterId, s]));
  for (const c of chapters) {
    const m = solMeta.get(c.chapterId);
    if (!m) throw new Error(`内部层找不到章: ${c.chapterId}`);
    c.partNo = m.partNo;
    c.partName = m.partName;
    c.chapterNo = m.chapterNo;
    c.chapterName = m.chapterName;
    c.chapterTitle = `第${m.partNo}篇  ${m.partName} · 第${m.chapterNo}章  ${m.chapterName}`;
  }
  // id 形如 tool-p1c1-01 / qa-p1c1-01 / law-p1c1-01 -> 章 id 是第 2 段
  const chapterOfId = (id) => {
    const seg = String(id).split('-')[1];
    return seg && seg.startsWith('p') && /^p\d+c\d+$/.test(seg) ? seg : null;
  };
  for (const t of tools) t.chapterId = chapterOfId(t.id);
  for (const r of risks) r.chapterId = chapterOfId(r.id);
  for (const l of laws) l.chapterId = chapterOfId(l.id);
  for (const [label, list] of [
    ['tools', tools],
    ['risks', risks],
    ['laws', laws],
  ]) {
    for (const item of list) {
      if (!item.chapterId) throw new Error(`${label} id 无法解析章归属: ${item.id}`);
      if (!solMeta.has(item.chapterId)) throw new Error(`${label} id 的章不存在于内部层: ${item.id}`);
    }
  }

  // ---- 1c. 法条引用统一成阿拉伯数字 ----
  for (const c of chapters) c.legalBasis = normalizeCitations(c.legalBasis);
  for (const t of tools) t.legalBasis = normalizeCitations(t.legalBasis);
  for (const r of risks) r.legalBasis = normalizeCitations(r.legalBasis);
  for (const l of laws) l.articles = normalizeCitations(l.articles);
  // ---- 1c-2. 失效条号同样归一化 ----
  // ⚠ 已标注失效的条文**不得**作为依据引用(端口会把它们排除出 legalBasis 池),
  //   所以失效条号与有效条号必须是同一种格式 —— 否则排除逻辑会失效。
  for (const l of laws) {
    if (Array.isArray(l.invalidArticles)) {
      l.invalidArticles = normalizeCitations(l.invalidArticles);
    }
  }
  // ---- 1c-3. 散文里的条号同样归一(2026-12-02) ----
  // ⚠ point / issue / action / summary 这些自由文本是**直接印给客户看**的,
  //   只归一数组会漏掉它们(实测: 公开页印着中文条号)。
  for (const c of chapters) normalizeTextFields(c);
  for (const t of tools) normalizeTextFields(t);
  for (const r of risks) normalizeTextFields(r);
  for (const l of laws) normalizeTextFields(l);

  // ---- 2. 图表: 只收重绘版, 并指向自绘 SVG ----
  const redrawn = read(path.join('data', 'charts-redrawn.json'));
  const charts = redrawn.map((c) => ({
    id: c.id,
    title: c.title,
    subtitle: c.subtitle || '',
    kind: c.kind === 'table' ? 'table' : 'flow',
    svg: `assets/charts-redrawn/${c.id}.svg`,
    legalBasis: c.legalBasis || [],
    sourceNote: c.sourceNote || '依据《中华人民共和国劳动合同法》等现行规定整理',
  }));

  // ---- 3. 组装 ----
  const dataset = {
    meta: {
      datasetId: 'site-safe',
      title: '可对外展示层',
      version: '1.0.0',
      policy:
        '本站公开页面只允许使用本数据集。本数据集的全部文字均为依据现行法律法规重新组织的自有表述，' +
        '不含任何第三方出版物的原文；流程图为本方自绘版式（assets/charts-redrawn），不是出版物中的图。',
      disclaimer:
        '本文档为一般性用工合规提示，不构成法律意见。具体案件请结合事实与现行法规另行判断。',
      generatedBy: 'content/labour-guide/tools/build-site-safe.mjs',
      counts: {
        chapters: chapters.length,
        tools: tools.length,
        charts: charts.length,
        risks: risks.length,
        laws: laws.length,
      },
      notes: [
        '案例(cases)刻意不收录: 案例是叙事性文字 + 律师评析, 著作权风险最高; 站内已有自有案例库。',
        '问卷(2-surveys.json)留在内部素材层, 由 AI 端口 PORT_SURVEY_EVAL 生成反馈, 不直接公开展示原题。',
        '内部素材层 datasets/1..4 保留书内原文, 仅供检索与 AI 端口使用, 不得进入页面渲染。',
        '发布前必须跑 tools/verify-site-safe.mjs: 相似度、出版物标识、原图引用、字数、id 对齐。',
      ],
      sourceParts: partFiles.map((f) => `data/site-safe/${f}`),
    },
    chapters,
    tools,
    charts,
    risks,
    laws,
  };

  const serialized = JSON.stringify(dataset, null, 2);
  return { dataset, serialized, partFiles };
}

/**
 * 比对「构建出来的」与「已入库的」产物, 逐条列出差异。
 *
 * @param {object} built buildDataset() 的 dataset
 * @param {object} current 已入库的 dataset(JSON.parse 之后)
 * @returns {Array<{section: string, id: string, field: string, built: any, current: any}>}
 */
export function diffDatasets(built, current) {
  const diffs = [];
  for (const [section, key] of [
    ['chapters', 'chapterId'],
    ['tools', 'id'],
    ['risks', 'id'],
    ['laws', 'id'],
  ]) {
    const a = new Map((current[section] || []).map((x) => [x[key], x]));
    const b = new Map((built[section] || []).map((x) => [x[key], x]));
    for (const [id, B] of b) {
      if (!a.has(id)) {
        diffs.push({ section, id, field: '(整条)', built: B, current: undefined });
        continue;
      }
      const A = a.get(id);
      for (const f of new Set([...Object.keys(A), ...Object.keys(B)])) {
        const sa = JSON.stringify(A[f]);
        const sb = JSON.stringify(B[f]);
        if (sa !== sb) {
          diffs.push({ section, id, field: f, built: B[f], current: A[f] });
        }
      }
    }
    for (const [id, A] of a) {
      if (!b.has(id)) {
        diffs.push({ section, id, field: '(整条)', built: undefined, current: A });
      }
    }
  }
  return diffs;
}
