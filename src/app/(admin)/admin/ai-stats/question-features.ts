// =====================================================
// 提问特征统计(纯函数, 无副作用)
// =====================================================
// 为什么要有这个:
//   《平台能力架构与数据安全分析报告》#11 —— 后台「AI 用量统计」原来把用户
//   提问原文截前 50 字返回给管理员。提问里经常含商业秘密 / 个人信息,
//   管理员账号一旦失守(或接口被误调用), 这些内容就等于直接外泄。
//
// 这里只输出**不可还原的聚合统计特征**: 条数 / 去重数 / 平均长度 / 中位长度 /
//   长度分桶 / 含数字占比。
//   运营关心的「问得多长、问得多重复、是不是在问金额」这些信号依然拿得到,
//   但拿不到任何一个字的原文。
//
// 约束(改这个文件前先看):
//   1. 返回值里**永远不能**出现任何与原文相关的字段;
//   2. 新增字段一律要是数字 / 计数 / 固定标签这类不可还原的特征;
//   3. 不要在这里做「取前 N 条」「截断」「脱敏后回显」—— 那等于把原文换个形式送出去。
// =====================================================

/** 长度分桶边界(按字符数, 从小到大) */
const LENGTH_BUCKETS: { label: string; max: number }[] = [
  { label: '0-30 字', max: 30 },
  { label: '31-80 字', max: 80 },
  { label: '81-200 字', max: 200 },
  { label: '201-500 字', max: 500 },
  { label: '500 字以上', max: Number.POSITIVE_INFINITY },
];

export type QuestionFeatures = {
  /** 统计样本数(用户提问条数) */
  sampleSize: number;
  /** 去重后的提问条数 */
  distinctCount: number;
  /** 平均字数 */
  avgLength: number;
  /** 中位字数 */
  medianLength: number;
  /** 最长一条的字数 */
  maxLength: number;
  /** 长度分桶分布 */
  lengthBuckets: { label: string; count: number }[];
  /** 含数字的提问条数(约等于「在问金额 / 年限 / 日期」的比例) */
  withNumberCount: number;
  /** 含数字的提问占比(0~1, 保留两位小数) */
  withNumberRatio: number;
};

function bucketIndex(length: number): number {
  for (let i = 0; i < LENGTH_BUCKETS.length; i++) {
    if (length <= LENGTH_BUCKETS[i].max) return i;
  }
  return LENGTH_BUCKETS.length - 1;
}

/**
 * 把一批用户提问原文汇总成一组**不可还原**的统计特征。
 * @param contents 用户提问原文(只在内存里参与统计, 不会出现在返回值里)
 */
export function summarizeQuestionFeatures(contents: string[]): QuestionFeatures {
  const buckets = LENGTH_BUCKETS.map((b) => ({ label: b.label, count: 0 }));
  if (!contents || contents.length === 0) {
    return {
      sampleSize: 0,
      distinctCount: 0,
      avgLength: 0,
      medianLength: 0,
      maxLength: 0,
      lengthBuckets: buckets,
      withNumberCount: 0,
      withNumberRatio: 0,
    };
  }

  const lengths: number[] = [];
  const distinct = new Set<string>();
  let withNumberCount = 0;

  for (const raw of contents) {
    const text = typeof raw === 'string' ? raw : '';
    distinct.add(text);
    const len = text.length;
    lengths.push(len);
    buckets[bucketIndex(len)].count += 1;
    // 含数字 ≈ 用户在问金额 / 年限 / 日期这类「要算账」的问题 —— 只留比例, 不留内容
    if (/\d/.test(text)) withNumberCount += 1;
  }

  const sorted = lengths.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  const total = lengths.reduce((a, b) => a + b, 0);

  return {
    sampleSize: lengths.length,
    distinctCount: distinct.size,
    avgLength: Math.round(total / lengths.length),
    medianLength: median,
    maxLength: sorted[sorted.length - 1],
    lengthBuckets: buckets,
    withNumberCount,
    withNumberRatio: Math.round((withNumberCount / lengths.length) * 100) / 100,
  };
}
