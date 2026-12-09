// =====================================================
// 法律文书生成引擎 (legal-engine.ts)
// 两个核心功能:
//   1. 要素式诉状生成 (基于模板 prompt, 替换占位符, 调 LLM)
//   2. 案件分析 (输入案情 + 案由, LLM 输出结构化分析)
// =====================================================

import { chat } from './llm';
import { checkCitations, type CitationCheck } from './legal-citation-check';
import {
  buildMaskedPrompt,
  restoreMaskedValues,
  restoreMaskedValuesDeep,
  scrubFreeText,
} from './pii-mask';

export type LegalDocument = {
  text: string;
  tokensIn?: number;
  tokensOut?: number;
  /** 2026-11-19: 本次脱敏掉的字段数量(审计用) */
  maskedFieldCount?: number;
  /** 2026-11-19: 没能还原回去的占位符(文书中会保留待补标记) */
  unrestored?: string[];
};

/**
 * 1. 要素式诉状生成
 * @param promptTemplate 模板的 prompt 模板 (含 {{key}} 占位符)
 * @param formData 表单填写的 key-value
 * @returns 生成的诉状文本
 *
 * ⚠ 2026-11-19 安全整改(高风险 #2):
 *   原来是把表单字段**原样**替换进提示词再发给第三方大模型,
 *   身份证号、手机号、住所地、统一社会信用代码全都出去了。
 *   现在改成「发出去时脱敏, 回来时还原」:
 *     · 发给大模型的提示词里, PII 已经是【原告证件号】这类占位符;
 *     · 大模型把占位符抄回文书后, 在本地还原成真实值。
 *   → 第三方模型永远看不到身份标识, 用户拿到的文书照样是完整的。
 */
export async function generateLegalDocument(
  promptTemplate: string,
  formData: Record<string, any>,
): Promise<LegalDocument> {
  // 1. 脱敏后替换占位符
  const { prompt, entries } = buildMaskedPrompt(promptTemplate, formData);

  // 2. 调 LLM
  const messages = [
    {
      role: 'system' as const,
      content:
        '你是一位资深中国执业律师, 严格依据中国现行法律法规起草法律文书。输出格式: 纯文本, 不用 Markdown, 不用代码块, 不用任何解释性话语。只输出法律文书本身。',
    },
    { role: 'user' as const, content: prompt },
  ];

  const text = await chat(messages, {
    temperature: 0.3, // 法律文书需要严谨, 降低随机性
    maxTokens: 4000,
    // ⚠ 出站通道: documented —— 表单字段已在 pii-mask 里脱敏(占位符往返)
    channel: 'legal-generate',
  });

  // 3. 在本地把占位符还原成真实值(大模型全程没见过真值)
  const restored = restoreMaskedValues(text, entries);
  if (restored.unrestored.length > 0) {
    console.warn(
      '[legal-engine] 有占位符没能还原, 文书中会保留待补标记:',
      restored.unrestored.join(', '),
    );
  }

  return {
    text: restored.text,
    maskedFieldCount: entries.length,
    unrestored: restored.unrestored,
  };
}

// ==================== 案件分析 ====================

export type SimilarCase = {
  name: string; // 案名
  court: string; // 法院
  year: string; // 年份
  docNumber?: string; // 文书号
  summary: string; // 简要
  reasoning: string; // 裁判要旨
};

// ==================== 参考案例脱敏兜底 (2026-11-13) ====================
//
// 提示词已经要求「案号用（20XX）某民初某号、法院用某市某区人民法院」,
// 但**不能只靠提示词** —— 2026-11-13 线上实测 LLM 返回的是半角括号的
// "(2023)某民初某号"。更要防的是: 万一某次它编出一个**真能检索到的案号**
// (如 (2023)京0105民初12345号), 那平台等于替用户伪造了判例出处。
//
// 所以做服务端兜底, 不依赖 LLM 自觉:
//   1. 文书号命中「真实案号」特征 → 直接换成占位形式
//   2. 年份式前缀统一成 20XX, 括号统一成全角
//   3. 法院名里没有「某」 → 认为是具体法院名 → 脱敏
const DOC_NUMBER_PLACEHOLDER = '（20XX）某民初某号';
const COURT_PLACEHOLDER = '某市某区人民法院';

/** 命中「真实可检索案号」特征: 年份 + 法院代字 + 审级 + 序号 */
const REAL_CASE_NO_RE =
  /[(（]\s*20\d{2}\s*[)）][^，。；;、]{0,14}?(民|刑|行|商|知|执|仲)[^，。；;、]{0,14}?\d/;

export function sanitizeDocNumber(raw: string | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  // 真能检索的案号 → 一律占位
  if (REAL_CASE_NO_RE.test(s)) return DOC_NUMBER_PLACEHOLDER;
  // 「(2023)某民初某号」→「（20XX）某民初某号」: 半角转全角 + 年份占位
  const m = s.match(/^[(（]\s*20\d{2}\s*[)）]\s*(.*)$/);
  if (m) return `（20XX）${m[1]}`;
  // 其它带数字的文书号一律占位
  if (/\d/.test(s)) return DOC_NUMBER_PLACEHOLDER;
  return s;
}

export function sanitizeCourt(raw: string | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return COURT_PLACEHOLDER;
  if (s.includes('某')) return s; // 已经脱敏过
  return COURT_PLACEHOLDER; // 出现了具体法院名 → 脱敏
}

export type LegalBasis = {
  name: string; // 法律名称
  article: string; // 条款
  content: string; // 内容
  type: 'law' | 'judicial_interpret' | 'regulation' | 'other';
};

export type Strategy = {
  winningChance: 'high' | 'medium' | 'low' | 'uncertain';
  winningChanceText: string; // "较高" / "中等" / "较低" / "视情况"
  keyEvidence: string[]; // 关键证据
  warnings: string[]; // 注意事项 / 风险
  suggestions: string[]; // 行动建议
};

export type CaseAnalysisResult = {
  overview: string; // 案情摘要 (200 字)
  disputeType: string; // 案由识别
  similarCases: SimilarCase[];
  legalBasis: LegalBasis[];
  strategy: Strategy;
  /**
   * 法条引用校验结果 (2026-11-08)
   * AI 出现过「内容是第667条、条号写成第677条」的错误, 这里逐条核对并给出提示。
   * 字段与 legalBasis 一一对应, 由 UI 渲染成提示条。
   */
  citationChecks?: CitationCheck[];
};

/**
 * 2. 案件分析
 * @param caseDescription 用户输入的案情描述
 * @param caseType 案由 (可选)
 * @returns 结构化分析结果
 */
export async function analyzeCase(
  caseDescription: string,
  caseType?: string,
): Promise<CaseAnalysisResult> {
  // ⚠ 2026-11-19 安全整改(高风险 #2): 案情描述是用户自由输入,
  //   里面很可能夹着身份证号/手机号/账号 —— 发给第三方大模型前先脱敏,
  //   分析结果回来后在本地还原(结果只有本人看得到)。
  const scrubbed = scrubFreeText(caseDescription);

  const sysPrompt = `你是一位资深中国律师, 擅长案件分析。请根据用户描述的案情, 输出一份结构化分析报告。

严格要求:
1. 严格依据中国现行法律, 不得编造法条或判例
2. 参考案例: 依据训练数据中的一般裁判思路, 生成**示意性的参考案例**, 用于说明争议焦点与裁判倾向;
   不得编造可被检索的具体案号, 案号一律使用"（20XX）某民初某号"占位形式, 法院一律使用"某市某区人民法院"脱敏形式;
   并在案例列表末尾统一加一句"以下为 AI 生成的参考案例, 非真实裁判文书, 具体案件请以中国裁判文书网检索结果为准"
3. 法律依据: 法条名称、条款号、内容必须准确; **必须写明完整法律名称(如《劳动合同法》《民法典》), 只写条号不写法律名一律视为不合格**(平台要按「法律+条号」逐条核验, 写不全没法核);
4. 胜诉可能性: 客观评估, 不要一味唱多
5. 必须返回 JSON 格式, 不要包含任何解释性文字`;

  const userPrompt = `请分析以下案件:

【案由】${caseType || '未指定'}

【案情描述】${scrubbed.masked}

请按以下 JSON 结构返回 (不要包含其他内容):
{
  "overview": "案情摘要 (200 字以内)",
  "disputeType": "识别的案由",
  "similarCases": [
    {
      "name": "案名",
      "court": "审理法院",
      "year": "年份",
      "docNumber": "文书号 (如有)",
      "summary": "简要 (50 字内)",
      "reasoning": "裁判要旨 (100 字内)"
    }
  ],
  "legalBasis": [
    {
      "name": "法律名称 (如《民法典》)",
      "article": "条款 (如第 X 条)",
      "content": "内容摘要",
      "type": "law | judicial_interpret | regulation | other"
    }
  ],
  "strategy": {
    "winningChance": "high | medium | low | uncertain",
    "winningChanceText": "中文 (如: 较高 / 中等 / 较低 / 视证据情况)",
    "keyEvidence": ["关键证据 1", "关键证据 2"],
    "warnings": ["风险 1", "风险 2"],
    "suggestions": ["建议 1", "建议 2"]
  }
}`;

  const messages = [
    { role: 'system' as const, content: sysPrompt },
    { role: 'user' as const, content: userPrompt },
  ];

  const raw = await chat(messages, {
    temperature: 0.4,
    maxTokens: 4000,
    // ⚠ 出站通道: documented —— 案情描述已在本地 scrubFreeText 脱敏
    channel: 'legal-case-analysis',
  });

  // 解析 JSON
  const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '');
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch (e) {
    // 容错: 尝试从文本中找 JSON 块
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        parsed = JSON.parse(match[0]);
      } catch (e2) {
        throw new Error('AI 返回的 JSON 解析失败: ' + cleaned.substring(0, 200));
      }
    } else {
      throw new Error('AI 返回的内容不含 JSON: ' + raw.substring(0, 200));
    }
  }

  // 兜底默认值
  const legalBasis: LegalBasis[] = Array.isArray(parsed.legalBasis) ? parsed.legalBasis : [];
  const result: CaseAnalysisResult = {
    overview: parsed.overview || '',
    disputeType: parsed.disputeType || caseType || '未识别',
    similarCases: (Array.isArray(parsed.similarCases) ? parsed.similarCases : []).map((c: any) => ({
      ...c,
      name: String(c?.name ?? ''),
      // 服务端脱敏兜底: 不能只靠提示词 (2026-11-13)
      court: sanitizeCourt(c?.court),
      year: String(c?.year ?? ''),
      docNumber: sanitizeDocNumber(c?.docNumber),
      summary: String(c?.summary ?? ''),
      reasoning: String(c?.reasoning ?? ''),
    })),
    legalBasis,
    strategy: {
      winningChance: ['high', 'medium', 'low', 'uncertain'].includes(parsed.strategy?.winningChance)
        ? parsed.strategy.winningChance
        : 'uncertain',
      winningChanceText: parsed.strategy?.winningChanceText || '待评估',
      keyEvidence: Array.isArray(parsed.strategy?.keyEvidence) ? parsed.strategy.keyEvidence : [],
      warnings: Array.isArray(parsed.strategy?.warnings) ? parsed.strategy.warnings : [],
      suggestions: Array.isArray(parsed.strategy?.suggestions) ? parsed.strategy.suggestions : [],
    },
    // 法条引用校验 (2026-11-08): 实测出现过条号与内容差一位的错误, 这里逐条核对
    citationChecks: checkCitations(
      legalBasis.map((b) => ({ name: b?.name, article: b?.article, content: b?.content })),
    ),
  };

  // 还原被脱敏掉的个人身份信息(只在本地下游做)
  return restoreMaskedValuesDeep(result, scrubbed.entries);
}
