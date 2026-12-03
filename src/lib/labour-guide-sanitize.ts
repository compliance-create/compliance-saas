// =====================================================
// 实务库读取边界的「失效法条剔除」 (2026-12-01)
// =====================================================
// ⚠⚠⚠ **为什么单独一个文件**
//   2026-12-01 线上验收抓到一个真 bug:
//   读取边界只在 `getGuideChapter` 里剔了「法律依据」区的**整部**已废止规范,
//   但**风险答疑卡 / 范本 / 流程图**的 legalBasis 徽章照样把
//   《最高人民法院关于审理劳动争议案件适用法律若干问题的解释(四)》
//   (法释〔2013〕4号, 2021-01-01 已整体废止) 印在页面上 ——
//   等于教用户去查一份已经不能用的文件。
//
//   根因不是"忘了改", 是**过滤逻辑散在读取边界里, 一个载体一个载体地漏**。
//   → 所以把剔除集中到这里, **一个入口**处理全部载体。
//
// ⚠ **按字段名深度遍历, 不枚举载体**
//   第一版这里写的是"章节/图表/范本/风险/法条"五类载体逐个写一遍 ——
//   那还是"漏一个就少剔一个"的结构, 只是把漏的地方从读取边界挪到了这里。
//   现在改成: **凡是叫 legalBasis 的数组, 一律过滤**(深度遍历, 不管它挂在哪)。
//   → 以后新增载体只要沿用 legalBasis 这个字段名, 就自动被覆盖。
//   → 反证组里有一条专门验这件事(新增一个没见过的载体, 必须照样被过滤)。
//
//   唯一需要显式处理的是 `laws[]`: 失效规范是**整条记录**要剔掉(不是剔字段),
//   而且判断依据是记录的 `name`, 不是一个数组 —— 这个只能显式写。
//
// ⚠ **只剔, 不改写**:
//   展示层是**书派生的展示层**(版权红线: 不得改写原始素材, 展示层是唯一入库源),
//   所以这里只在**出口**过滤, 一个字都不改展示层文件。
//
// ⚠ **认不出的法名一律保留**:
//   "认不出"与"已失效"是两件事 —— 认不出的法名是**另一个守卫**的职责
//   (统一层守卫会报红), 这里静默删掉它只会让问题更难查。
// =====================================================

import { isLawDisplayable, parseCitation } from './law-registry';

/**
 * 这条引用指向的规范**还能不能展示**。
 *
 * ⚠ 解析不出来 → 保留(返回 true)。理由见文件头。
 *
 * ⚠ 用 isLawDisplayable 而不是 isLawUsable:
 *   「待核实」的地方司法文件(上海市高院意见等)要**保留并标注**,
 *   只有**已废止 / 已被替代**的才必须剔掉。
 */
export function isCitationDisplayable(raw: string): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return true;
  const p = parseCitation(raw);
  if (!p.ok || !p.lawName) return true;
  return isLawDisplayable(p.lawName);
}

/** 剔掉指向已废止/被替代规范的引用, 其余原样保留(顺序不变) */
export function filterUsableCitations(list: readonly string[] | undefined | null): string[] {
  if (!Array.isArray(list)) return [];
  return list.filter((s) => typeof s === 'string' && isCitationDisplayable(s));
}

/** 载荷里"一部规范"的最小形状 */
type WithLawName = { name: string };

/**
 * 深度遍历: 凡是叫 `legalBasis` 的数组, 一律剔掉指向失效规范的引用。
 *
 * ⚠ 为什么要深度遍历而不是逐个载体写:
 *   逐个写 = 漏一个载体就少剔一类(线上已经因此出过 bug)。
 *   按字段名遍历 = 新增载体只要沿用 legalBasis 字段名就自动覆盖。
 */
function walkAndFilter(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(walkAndFilter);
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'legalBasis' && Array.isArray(v)) {
        out[k] = filterUsableCitations(v as string[]);
      } else {
        out[k] = walkAndFilter(v);
      }
    }
    return out;
  }
  return node;
}

/**
 * 读取边界的**唯一**剔除入口。
 *
 * ⚠ 两件事一起做:
 *   ① 所有 `legalBasis` 数组 → 按字段名深度过滤(见 walkAndFilter)
 *   ② `laws[]` 里 `name` 指向失效规范的**整条记录** → 剔掉
 *      (这是"整部废止", 不是"某一条失效", 记录本身就得出去)
 */
export function sanitiseGuidePayload<T extends object>(payload: T): T {
  const filtered = walkAndFilter(payload) as T;
  // ⚠ 约束是 `T extends object` 而不是 `T extends { laws?: WithLawName[] }`:
  //   后者是**弱类型**(属性全可选), TS 的弱类型检查要求实参**至少有一个同名属性** ——
  //   于是「没有 laws 字段的载体」(比如表单 tool)传进来直接报 TS2559。
  //   laws 的处理本来就是运行时的形状检查(在不在、是不是数组), 不必靠类型约束表达。
  const laws = (filtered as { laws?: WithLawName[] }).laws;
  if (Array.isArray(laws)) {
    (filtered as { laws?: WithLawName[] }).laws = laws.filter(
      (l) => l && typeof l.name === 'string' && isLawDisplayable(l.name),
    );
  }
  return filtered;
}
