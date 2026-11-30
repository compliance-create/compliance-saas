// =====================================================
// 原文 vs 改后文本 的字符级 diff
// =====================================================
// 用途:
//   Excel「修改/新增/删除建议」列 —— 黑色保留 / 蓝色新增 / 蓝色删除线 删除
//   Word 修订版          —— w:del 标删除, w:ins 标新增
//
// 算法: 标准 LCS 动态规划, 字符粒度 (中文合同按字切分最自然)
// 保护: 任一侧超过 MAX_LEN 时降级为「整句替换」(全删 + 全增), 避免 O(n*m) 爆内存
// =====================================================
import type { DiffSeg } from './types';

/** LCS 规模上限; 超过则降级 */
const MAX_LEN = 1500;

export function diffSegments(original: string, revised: string): DiffSeg[] {
  const a = original || '';
  const b = revised || '';

  if (!a && !b) return [];
  if (!a) return [{ type: 'insert', text: b }];
  if (!b) return [{ type: 'delete', text: a }];

  // 规模过大 → 整句替换
  if (a.length > MAX_LEN || b.length > MAX_LEN) {
    return [
      { type: 'delete', text: a },
      { type: 'insert', text: b },
    ];
  }

  const n = a.length;
  const m = b.length;

  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i];
    const next = dp[i + 1];
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? next[j + 1] + 1 : Math.max(next[j], row[j + 1]);
    }
  }

  const segs: DiffSeg[] = [];
  const push = (type: DiffSeg['type'], text: string) => {
    if (!text) return;
    const last = segs[segs.length - 1];
    if (last && last.type === type) last.text += text;
    else segs.push({ type, text } as DiffSeg);
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('equal', a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push('delete', a[i]);
      i++;
    } else {
      push('insert', b[j]);
      j++;
    }
  }
  while (i < n) push('delete', a[i++]);
  while (j < m) push('insert', b[j++]);

  return segs;
}

/** 把某风险项的修改转成 diff 片段 (整条删除/新增时也能正确表达) */
export function riskToDiffSegs(
  originalText: string,
  revisedText: string,
  isAdd: boolean,
): DiffSeg[] {
  if (isAdd) return revisedText ? [{ type: 'insert', text: revisedText }] : [];
  return diffSegments(originalText, revisedText);
}

/** 供 Word / Excel 展示用的可读摘要 */
export function summarizeSegs(segs: DiffSeg[]): { deleted: string; inserted: string } {
  let deleted = '';
  let inserted = '';
  for (const s of segs) {
    if (s.type === 'delete') deleted += s.text;
    if (s.type === 'insert') inserted += s.text;
  }
  return { deleted, inserted };
}
