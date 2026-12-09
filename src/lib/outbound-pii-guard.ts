// =====================================================
// 出站个人信息守卫 (2026-12-09 · 第三十九版)
// =====================================================
// 守什么:
//   客户数据一旦**发出去**就收不回来 —— 这是整个平台最不可逆的一个边界。
//   现状(第 38 版之前): 所有 AI 链路都走 src/lib/llm.ts 直连智谱,
//   **没有任何出站检查**: AI 问答 / 审核解读 / 报告建议 / 法条检索 / 劳动实务库
//   都把用户原文原样发出去; 唯一存在的「出口守卫」(content/labour-guide/ai/outbound-guard.ts)
//   守的是**版权**(书内原文), 跟个人信息没关系, 而且只挂在 labour-guide 一条链路上。
//
//   本文件把「出站」这件事变成**分级 + 可判定**的:
//     · strict     —— 该链路**不该**出现个人信息(AI 问答 / 审核解读 / 报告建议 /
//                     法条检索 / 劳动实务库)。发现形态级个人信息 → **先脱敏再发**;
//                     脱敏后仍残留 → 抛错阻断, 宁可不出答案也不外发。
//     · documented —— 该链路的**业务必需**就是原文(合同审阅 / 合同 OCR /
//                     文书起草 / 案件分析 / 诉状导入)。不脱敏、不阻断,
//                     但**每次都留审计痕迹**(只记通道与命中类别, 不记内容)。
//
// ⚠ 为什么 strict 不是「一律阻断」:
//   用户在 AI 问答里随口写了自己的手机号, 是**极常见**的正常用法。
//   直接拦掉 = 用户什么也拿不到, 那是拿可用性换隐私, 且属于「恒红判据」——
//   判据一旦只会拦不会放, 就会被绕过(或者被人加个开关关掉)。
//   正确做法: **脱敏 → 重发**。第三方拿到的仍是原文以外的东西,
//   用户拿到的答案里那串号码变成【手机号1】(明确标注, 不是悄悄改错)。
//
// ⚠ 为什么分级必须写死在代码里, 不能靠调用方自觉:
//   「合同审阅要发原文」「AI 问答不该发原文」是**业务事实**, 不是口味。
//   所以它做成一张**显式的表**(OUTBOUND_RULES), 每条都必须写 basis(依据),
//   守卫会核对这张表 —— 有人把 strict 改成 documented 来"消掉告警"会立刻报红。
//
// ⚠ 已知局限(必须如实说明, 不能吹):
//   ① 这是**形态级**检测(号码长得像不像), 不是语义级(它是不是真号码)。
//      分段书写("110101 19900101 1234")、港澳证件号、带分隔符的账号 **扫不出来**。
//   ② 只覆盖**文本**。图片件(合同扫描件/手写件 OCR)无法脱敏 —— 那两条链路
//      因此只能是 documented, 靠「业务必需 + 隐私政策披露」兜底。
//   ③ 本守卫管的是「发出去的内容」, 管不了第三方平台**收到之后怎么存**
//      —— 那取决于智谱账号侧的「数据内容不留存」开通状态, 见 LLM_DATA_RETENTION_MODE。
// =====================================================

import { detectPII, scrubFreeText, type PIIKind } from './pii-mask';

// ------------------------------------------------------------
// 通道定义
// ------------------------------------------------------------

/** 出站通道 —— 每个「往第三方发内容的入口」一个 */
export type OutboundChannel =
  // strict: 业务上不需要个人信息
  | 'ai-chat' // AI 自由问答(问题原文 + 公司名/员工数/营收)
  | 'ai-interpret' // 审核点解读(带用户审核答案原文)
  | 'ai-report-summary' // 报告增强建议(风险项 + 量化金额)
  | 'ai-labour-guide' // 劳动实务库问答
  | 'ai-embeddings' // 法条语义检索(把用户问题送 embedding 接口)
  // documented: 业务必需原文
  | 'ai-contract-review' // 合同审阅(合同全文)
  | 'ai-contract-review-file' // 合同扫描件 OCR(整张图片 base64)
  | 'legal-generate' // 要素式诉状/文书起草(表单, 已在 pii-mask 脱敏)
  | 'legal-case-analysis' // 案件分析(案情, 已在 pii-mask 脱敏)
  | 'legal-yaosu-import'; // 诉状导入(OCR + 字段抽取, 已脱敏)

export type OutboundPolicy = 'strict' | 'documented';

export type OutboundRule = {
  policy: OutboundPolicy;
  /** 为什么是这个策略 —— 说不清依据的条目不许进表(与保留期策略表同一条纪律) */
  basis: string;
  /** documented 通道必须说明: 业务上为什么允许原文出境 */
  note?: string;
};

export const OUTBOUND_RULES: Record<OutboundChannel, OutboundRule> = {
  'ai-chat': {
    policy: 'strict',
    basis:
      'AI 问答的业务目标是解释规则与给建议, 不需要用户的证件号/手机号/银行账号。' +
      '这些字段进去对回答质量毫无帮助, 纯属白送。',
  },
  'ai-interpret': {
    policy: 'strict',
    basis:
      '审核点解读只需要「用户勾了什么 + 备注」, 不需要身份标识。' +
      '审核答案里偶尔夹带身份证号(比如描述某员工身份), 属于用户顺手输入, 不该出境。',
  },
  'ai-report-summary': {
    policy: 'strict',
    basis:
      '报告建议只吃「风险项标题 + 量化金额 + 占比」。金额是经营数据不是个人信息, ' +
      '这里不拦金额, 只拦身份标识形态。',
  },
  'ai-labour-guide': {
    policy: 'strict',
    basis:
      '劳动实务库问答的输入是「问题 + 企业信息(公司名/员工数/营收区间)」。' +
      '企业信息不是个人信息; 用户在问题里写下的身份标识才需要拦。',
  },
  'ai-embeddings': {
    policy: 'strict',
    basis:
      '法条检索的 query 只有问题本身。脱敏后检索命中率的损失可以忽略,' +
      '但少一次身份标识出境是净收益。',
  },
  'ai-contract-review': {
    policy: 'documented',
    basis: '合同审阅的对象**就是**合同原文 —— 脱敏等于审不了。',
    note:
      '合同原文(含双方名称、证件号、金额、条款)会完整发送给 AI 服务商, ' +
      '已在隐私政策「三、我们如何使用这些信息」中披露。',
  },
  'ai-contract-review-file': {
    policy: 'documented',
    basis: '扫描件/手写件的 OCR 必须看原图 —— 图片无法脱敏, 且这正是合同审阅的主场景。',
    note: '整张图片以 base64 发送给 AI 服务商, 已在隐私政策中披露。',
  },
  'legal-generate': {
    policy: 'documented',
    basis:
      '文书起草本来就以**当事人姓名**为要素, 且表单字段已由 pii-mask 做占位符脱敏' +
      '(证件号/手机/住址/账号 → 【原告证件号】这类占位符), 第三方看不到真实号码。',
    note: '姓名会出境(法律文书必需), 其余身份标识已在本地脱敏。',
  },
  'legal-case-analysis': {
    policy: 'documented',
    basis: '案情描述是自由文本, 已由 scrubFreeText 做形态级脱敏后再发送。',
    note: '案情原文(脱敏后)发送给 AI 服务商, 已在隐私政策中披露。',
  },
  'legal-yaosu-import': {
    policy: 'documented',
    basis: '诉状导入先把全文脱敏再送模型做字段抽取, 抽取结果在本地还原。',
    note: '脱敏后的诉状文本发送给 AI 服务商。',
  },
};

/** strict 通道清单(派生, 不允许手写第二份 —— 两份必然漂移) */
export const STRICT_CHANNELS: OutboundChannel[] = (Object.keys(OUTBOUND_RULES) as OutboundChannel[]).filter(
  (c) => OUTBOUND_RULES[c].policy === 'strict',
);

/** documented 通道清单 */
export const DOCUMENTED_CHANNELS: OutboundChannel[] = (
  Object.keys(OUTBOUND_RULES) as OutboundChannel[]
).filter((c) => OUTBOUND_RULES[c].policy === 'documented');

// ------------------------------------------------------------
// 第三方留存模式(高危 #3)
// ------------------------------------------------------------

export type LlmRetentionMode = 'no-retention' | 'platform-default';

/**
 * 读取第三方 AI 服务的「数据内容不留存」状态。
 *
 * ⚠ 为什么这里只能读一个 env, 而不能发请求参数:
 *   智谱的「数据内容不留存」**不是 API 参数** —— 它是 MaaS 控制台里
 *   **提交申请、平台审核后按账号生效**的能力(官方公告口径:
 *   「任何用户均可通过 MaaS 控制台提交开通申请, 具体生效时间及适用范围以平台确认结果为准」)。
 *   也就是说: **代码里没有任何参数能让它生效**, 账号侧不开就是不开。
 *   硬塞一个不存在的参数只会得到 400, 而且是"以为自己开了"的假安全感。
 *
 *   所以正确做法是三件事:
 *     ① 代码把当前状态读出来、并在日志/页面上**如实暴露**(不藏着)
 *     ② 状态不对时, 对**含个人信息的外发**给出告警(运维看得见)
 *     ③ 隐私政策按真实边界写, 不承诺做不到的"绝对不留存"
 */
export function llmRetentionMode(): LlmRetentionMode {
  const v = String(process.env.LLM_DATA_RETENTION_MODE ?? '').trim().toLowerCase();
  return v === 'no-retention' ? 'no-retention' : 'platform-default';
}

/** 平台默认留存模式下, 含个人信息的外发应当提示运维的话术 */
export function retentionWarning(channel: string, kinds: PIIKind[]): string {
  return (
    `[outbound] 第三方留存告警: 通道 ${channel} 外发了含个人信息的内容` +
    `(${kinds.join('/')}), 但 LLM_DATA_RETENTION_MODE=${llmRetentionMode()}。` +
    `当前账号**未确认开通**智谱「数据内容不留存」, ` +
    `依据平台规则, 合规核查与风控场景下第三方可能留存相关数据 30 天以上。` +
    `请到智谱 MaaS 控制台申请开通, 确认生效后把该变量改成 no-retention。`
  );
}

// ------------------------------------------------------------
// 消息形状(结构化, 不依赖 llm.ts —— 避免循环引用)
// ------------------------------------------------------------

export type GuardContentPart = {
  type: string;
  text?: string;
  image_url?: { url: string };
};

export type GuardMsg = {
  role: string;
  content: string | GuardContentPart[];
};

/** 一条消息里可被扫描的文本片段 */
function textParts(msg: GuardMsg): string[] {
  if (typeof msg.content === 'string') return [msg.content];
  if (!Array.isArray(msg.content)) return [];
  const out: string[] = [];
  for (const part of msg.content) {
    if (part && part.type === 'text' && typeof part.text === 'string') out.push(part.text);
  }
  return out;
}

/** 消息里是否带了图片(base64)—— 图片无法脱敏, 只用于审计提示 */
function hasImage(msg: GuardMsg): boolean {
  return (
    Array.isArray(msg.content) &&
    msg.content.some((p) => p && p.type === 'image_url' && typeof p.image_url?.url === 'string')
  );
}

// ------------------------------------------------------------
// 核心: 出站前处理
// ------------------------------------------------------------

export type OutboundFindings = { kind: PIIKind; count: number }[];

export type PrepareResult<T> = {
  /** 实际要发出去的消息(脱敏后) */
  messages: T[];
  /** 命中的个人信息类别与数量(**只记类别, 不记内容**) */
  findings: OutboundFindings;
  /** 脱敏替换掉了几处 */
  masked: number;
  policy: OutboundPolicy;
  /** 是否带了图片(无法脱敏) */
  hasImage: boolean;
};

/** 未知通道 = 不可知 = 不许发(fail-closed) */
export class UnknownOutboundChannelError extends Error {
  constructor(channel: string) {
    super(
      `未登记的出站通道: ${channel}。` +
        `新增加发送内容的入口时, 必须先在 OUTBOUND_RULES 里登记它的策略与依据 —— ` +
        `未登记的通道一律不许发(宁可失败也不能在无策略状态下出境)。`,
    );
    this.name = 'UnknownOutboundChannelError';
  }
}

/** 取通道策略; 未登记 → 抛错(fail-closed) */
export function outboundRuleOf(channel: string): OutboundRule {
  const r = (OUTBOUND_RULES as Record<string, OutboundRule | undefined>)[channel];
  if (!r) throw new UnknownOutboundChannelError(channel);
  return r;
}

/** 扫描一批消息里的个人信息(只检测) */
export function scanMessages(messages: GuardMsg[]): OutboundFindings {
  const tally = new Map<PIIKind, number>();
  for (const m of messages) {
    for (const t of textParts(m)) {
      for (const f of detectPII(t)) tally.set(f.kind, (tally.get(f.kind) ?? 0) + f.count);
    }
  }
  return Array.from(tally.entries()).map(([kind, count]) => ({ kind, count }));
}

/** 把消息里的文本片段脱敏(占位符往返, 回来在本地还原) */
function maskMessages<T extends GuardMsg>(messages: T[]): { messages: T[]; masked: number } {
  let masked = 0;
  const out = messages.map((m) => {
    if (typeof m.content === 'string') {
      const r = scrubFreeText(m.content);
      if (r.entries.length === 0) return m;
      masked += r.entries.length;
      return { ...m, content: r.masked };
    }
    if (!Array.isArray(m.content)) return m;
    let changed = false;
    const parts = m.content.map((p) => {
      if (!p || p.type !== 'text' || typeof p.text !== 'string') return p;
      const r = scrubFreeText(p.text);
      if (r.entries.length === 0) return p;
      masked += r.entries.length;
      changed = true;
      return { ...p, text: r.masked };
    });
    return changed ? ({ ...m, content: parts } as T) : m;
  });
  return { messages: out, masked };
}

/**
 * 出站前处理: **每个**要发给第三方的请求都必须先过这里。
 *
 * - strict:     发现个人信息 → 脱敏 → 重扫; 仍有残留 → 抛错阻断(不发)
 * - documented: 不脱敏、不阻断, 但留审计痕迹
 *
 * ⚠ 审计痕迹只记「通道 / 策略 / 命中类别与数量 / 第三方留存模式」, **不记内容** ——
 *   审计日志本身也是一份留存的客户数据, 把原文写进日志等于换个地方再留一次。
 */
export function prepareOutbound<T extends GuardMsg>(
  channel: string,
  messages: T[],
): PrepareResult<T> {
  const rule = outboundRuleOf(channel);
  const findings = scanMessages(messages);
  const img = messages.some(hasImage);

  if (rule.policy === 'documented') {
    // 业务必需原文出境 → 只审计
    if (findings.length > 0) {
      console.info(
        `[outbound] 通道 ${channel}(documented) 按业务必需外发原文, ` +
          `命中个人信息类别: ${findings.map((f) => `${f.kind}×${f.count}`).join(', ')}` +
          (img ? ', 含图片(无法脱敏)' : '') +
          `; 第三方留存模式=${llmRetentionMode()}`,
      );
      // ⚠ documented 链路才是**真的**把身份标识发出去的那一批(合同全文、扫描件整图),
      //   留存风险比 strict 更高 —— 所以「状态不对」时这里同样要告警。
      //   只在 strict 告警的话, 等于把风险最高的那几条链路漏在告警之外。
      if (llmRetentionMode() !== 'no-retention') {
        console.warn(retentionWarning(channel, findings.map((f) => f.kind)));
      }
    }
    return { messages, findings, masked: 0, policy: rule.policy, hasImage: img };
  }

  // strict
  if (findings.length === 0) {
    return { messages, findings, masked: 0, policy: rule.policy, hasImage: img };
  }

  const { messages: maskedMessages, masked } = maskMessages(messages);
  const after = scanMessages(maskedMessages);
  if (after.length > 0) {
    // 脱敏没清干净 → 阻断(fail-closed)。宁可不出答案, 也不外发。
    throw new Error(
      `出站守卫拦截: 通道 ${channel} 脱敏后仍残留个人信息` +
        `(${after.map((f) => `${f.kind}×${f.count}`).join(', ')}), 已阻断本次外发。`,
    );
  }

  console.info(
    `[outbound] 通道 ${channel}(strict) 命中个人信息 ` +
      `${findings.map((f) => `${f.kind}×${f.count}`).join(', ')}, ` +
      `已脱敏 ${masked} 处后放行; 第三方留存模式=${llmRetentionMode()}`,
  );
  if (llmRetentionMode() !== 'no-retention') {
    console.warn(retentionWarning(channel, findings.map((f) => f.kind)));
  }

  return { messages: maskedMessages, findings, masked, policy: rule.policy, hasImage: img };
}
