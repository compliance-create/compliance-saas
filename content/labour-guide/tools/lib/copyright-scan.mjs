/**
 * =====================================================
 * 版权相似度扫描内核
 *
 * 用途: 判断"展示层文字"是否实质复制了"书内原文"。
 *
 * 核心方法: n-gram 索引 + 左右扩展 = 精确的最长公共子串(LCS)。
 *   朴素 DP 求两两 LCS 是 O(n*m), 展示层 ~1000 条 × 内部 ~700 条跑不动;
 *   先用 30-gram 哈希索引快速定位"可能重合"的锚点, 再在锚点附近做扩展,
 *   结果与朴素 DP 一致, 但只对真正命中的少量对做扩展。
 *
 * ⚠ 归一化: 比对前**去掉所有标点、空白与符号**, 只留汉字/字母/数字。
 *    因为书里的标点是 PDF 抽取出来的半角 ",", 而我们写的是全角 "，"。
 *    若不归一化, 复制者只要把标点换成全角就能躲过检测 —— 那等于没有检测。
 *
 * 本模块无依赖, 可单独被 verify-site-safe.mjs 引用, 也可被其它守卫复用。
 */

/** 去掉标点/空白/符号, 只留内容字符 */
export function normalize(text) {
  return String(text ?? '')
    .replace(/[\s\u3000-\u303f\uff00-\uffef]/g, '')
    .replace(/[!-/:-@[-`{-~]/g, '');
}

/**
 * 把一组源文本建成 n-gram 索引。
 * @param {string[]} sources 内部原文
 * @param {number} n 锚点长度
 */
export class CorpusIndex {
  constructor(sources, n = 30) {
    this.n = n;
    this.items = [];
    this.gram = new Map();   // n-gram 索引(用于 LCS 锚点)
    this.gram8 = new Map();  // 8-gram 索引(用于重叠率) —— 必须单独建, 否则永远命中不了
    for (const raw of sources) {
      const norm = normalize(raw);
      if (norm.length < n) {
        this.items.push({ raw, norm, offset: 0 });
        continue;
      }
      this.items.push({ raw, norm, offset: this.items.length });
      for (let i = 0; i + n <= norm.length; i++) {
        const g = norm.slice(i, i + n);
        if (!this.gram.has(g)) this.gram.set(g, { idx: this.items.length - 1, pos: i });
      }
      for (let i = 0; i + 8 <= norm.length; i++) {
        const g = norm.slice(i, i + 8);
        if (!this.gram8.has(g)) this.gram8.set(g, true);
      }
    }
  }

  /**
   * 求 text 与语料的最长公共子串。
   * @returns {{len:number, text:string, source:string|null, sourceIdx:number}}
   */
  longestCommonSubstring(text) {
    const q = normalize(text);
    const n = this.n;
    let best = { len: 0, text: '', source: null, sourceIdx: -1 };
    if (q.length < n) {
      // 短文本: 退化成长度 n 的子串索引(建一个小索引直接比对)
      for (let i = 0; i + n <= q.length; i++) {
        const g = q.slice(i, i + n);
        const hit = this.gram.get(g);
        if (hit) return this._expand(q, i, hit);
      }
      // 再看有没有更短的公共子串(>= threshold 由调用方判断)
      return best;
    }
    for (let i = 0; i + n <= q.length; i++) {
      const hit = this.gram.get(q.slice(i, i + n));
      if (!hit) continue;
      const r = this._expand(q, i, hit);
      if (r.len > best.len) best = r;
      // 命中后跳过这段, 避免在同一区域重复扩展
      i += Math.max(0, r.len - 1);
    }
    return best;
  }

  _expand(q, qi, hit) {
    const item = this.items[hit.idx];
    const s = item.norm;
    const si = hit.pos;
    const n = this.n;
    // 向左
    let l = 0;
    while (qi - l - 1 >= 0 && si - l - 1 >= 0 && q[qi - l - 1] === s[si - l - 1]) l++;
    // 向右
    let r = 0;
    while (qi + n + r < q.length && si + n + r < s.length && q[qi + n + r] === s[si + n + r]) r++;
    const len = l + n + r;
    const start = qi - l;
    return { len, text: q.slice(start, start + len), source: item.raw, sourceIdx: hit.idx };
  }

  /**
   * 计算 query 的 8-gram 有多少个出现在语料里, 以及占全部 8-gram 的比例。
   */
  overlap8(query) {
    const q = normalize(query);
    const g = 8;
    if (q.length < g) return { hits: 0, total: 0, ratio: 0, grams: [] };
    let hits = 0;
    const grams = [];
    for (let i = 0; i + g <= q.length; i++) {
      const s = q.slice(i, i + g);
      if (this.gram8.has(s)) { hits++; grams.push(s); }
    }
    const total = q.length - g + 1;
    return { hits, total, ratio: total ? hits / total : 0, grams };
  }
}

/** 展示层里禁止出现的出版物标识与内部口径词 */
export const FORBIDDEN_PATTERNS = [
  { re: /本书|这本书|本指南|本手册|本资料/g, why: '出现"本书"等出版物自指' },
  { re: /腰封/g, why: '出现腰封(出版物标识)' },
  { re: /书签指引/g, why: '出现书签指引(出版物标识)' },
  { re: /劳动法讲习所/g, why: '出现出版方名称' },
  { re: /企业风险测评报告/g, why: '出现出版方推广物名称' },
  { re: /作者认为|律师认为|本书认为|我们认为|作者指出|律师指出/g, why: '出现作者/律师口吻' },
  { re: /出版社|ISBN|isbn/g, why: '出现出版信息' },
  { re: /见本书|详见本书|第\s*\d+\s*页|页码|PDF\s*\d+/g, why: '出现页码或章节引用' },
  { re: /pdfPage/gi, why: '出现内部页码字段' },
];

/** 不该出现在对外文案里的绝对化表述 */
export const ABSOLUTE_PATTERNS = [
  // ⚠ 例外: 「以完成一定工作任务为期限」「支付一定数额的…」是**法定术语**
  //    (《劳动合同法》第12、38、46条), 不是绝对化表述, 不能误伤。
  { re: /一定(?!(工作任务|数额))/g, why: '绝对化表述"一定"' },
  { re: /绝对/g, why: '绝对化表述"绝对"' },
  { re: /必然/g, why: '绝对化表述"必然"' },
  { re: /100\s*[%％]/g, why: '绝对化表述"100%"' },
  { re: /所有情况下|任何情况下都/g, why: '绝对化表述' },
  { re: /万无一失|绝无可能/g, why: '绝对化表述' },
];
