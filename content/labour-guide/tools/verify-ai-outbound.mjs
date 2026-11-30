#!/usr/bin/env node
/**
 * =====================================================
 * AI 出口守卫 —— 证明"发给模型的内容里没有书内原文"
 * =====================================================
 *
 * ⚠⚠⚠ 这条守卫守的是**出站**方向, 与其它守卫守的"入站"方向相反:
 *   入站: 展示层数据集本身有没有被污染      -> verify-site-safe.mjs
 *   出站: **即将发给第三方模型服务商的提示词**里有没有出版物原文
 *          -> 本文件 + ai/outbound-guard.ts 的 assertPromptIsSiteSafe()
 *
 * 为什么出站这道闸必需:
 *   提示词会**原样**发到第三方 LLM API。把出版物原文发出去 = 复制受保护作品,
 *   与"页面公开可见且无授权"的版权口径直接冲突。而且这条路径**测不到**:
 *   上游守卫保护的是数据集, 从数据集到"发出去那一刻"之间还隔着装配代码。
 *   将来有人改端口让它读内部素材层, 上游守卫照样绿, 但原文已经出境了。
 *
 * ⚠ 必须有**反证**: 只测正例的话, 一个恒绿的断言也能通过。
 *   本文件含 10 条反证:
 *     ① 端口源码里塞进内部层调用    -> 静态检测必须报出
 *     ② 审计者试图写 ctx            -> 静态检测必须报出
 *     ③ 把守门钩子挪到调模型之后    -> 顺序检测必须报红
 *     ④ 路由改成事后才断言          -> 路由检测必须报红
 *     ⑤ 书内答疑原文塞进 prompt     -> 出口断言必须抛错
 *     ⑥ 书内解决方案正文塞进去     -> 必须抛错
 *     ⑦ 换标点的原文               -> 必须仍抛错
 *     ⑧ 展示层自己的文字           -> 必须**不被**误伤(负对照)
 *   外加两条运行时反证:
 *     ⑨ 守门钩子抛错时, 假模型必须**一次都没被调用**
 *     ⑩ 不挂守门钩子时, 假模型**会被调用**(对照组, 证明 ⑨ 不是恒绿)
 *   2026-11-28 新增(三条修复各自的反证):
 *     ⑪ 参数校验挪到扣配额之后      -> 必须报红
 *     ⑫ 守卫里去掉 throw(fail closed 退化成放行) -> 必须报红
 *     ⑬ 路由不调 assertOutboundGate -> 必须报红
 *     ⑭ 前端组件打错地址/页面不渲染 -> 必须报红(防"假上线")
 *     ⑮ 守卫放行时假模型**会被调用**(对照组, 证明 fail closed 那条不是恒绿)
 *     ⑯ 去掉失效标记后条号回到有效组 -> 证明失效排除**由标记驱动**, 不是写死的
 *   2026-11-29 新增(措辞一致性软检查):
 *     ⑰ 措辞问题**不判红** -> 只触发一次自修复重试, 重试后仍有问题也照常返回答案
 *     ⑱ 硬问题**仍然**判红 -> 证明软通道没把硬通道一起放行
 *     ⑲ 软检查被换成恒空桩 / 丢掉 softIssues 参数 / 改从 action 抽禁止性结论 -> 必须报红
 *   2026-11-30 新增(自修复重试的可观测性):
 *     ⑳ repaired 只在**真重试时**出现 -> 不是恒有字段(否则又是一个恒绿的字段)
 *     ㉑ 埋点/日志/响应体任一处被删 -> 必须报红(不然埋点消失没人知道)
 *     ㉒ 配额在路由里出现第二次扣减 / 适配层里出现配额扣减 -> 必须报红
 *
 * ⚠ 为什么自己编译 TS:
 *   本机 tsx 的 esbuild 二进制平台不匹配, 跑不起来。
 *   走的是"tsc 单独编译 + 裸 node 跑"这条路(同 run-ai-guard.mjs)。
 *
 * 跑法: node content/labour-guide/tools/verify-ai-outbound.mjs
 *       (cwd 任意 —— 脚本自己会 chdir 到仓库根)
 *
 * 退出码: 0 = 全过; 1 = 有失败项; 2 = 部分未检查(内部素材层不在本机)
 * =====================================================
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let pass = 0;
const fails = [];
let skipped = false;

function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function skip(name, why) {
  skipped = true;
  console.log(`  ○ ${name} —— 已跳过: ${why}`);
}

// ---------- 定位仓库根 ----------
// ⚠ 不用"从脚本位置往上数三级": 脚本被复制到别处时会指向错误目录。
function resolveRoot() {
  const env = process.env.LABOUR_GUIDE_ROOT;
  if (env && fs.existsSync(env)) return env;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'content', 'labour-guide', 'datasets', '5-site-safe.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

const ROOT = resolveRoot();
const LG = path.join(ROOT, 'content', 'labour-guide');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// ⚠ datasets.ts / book-corpus 都按 cwd 找数据集 -> 切到仓库根再跑。
process.chdir(ROOT);

// =====================================================
// 静态检测用的纯函数(必须可被反证调用)
// =====================================================

/** 去掉块注释与行注释 —— 否则注释里提到函数名会被误判成"调用了" */
function stripComments(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

/** 内部素材层的读取入口 —— 展示层端口一个都不许碰 */
const INTERNAL_APIS = ['loadDatasets', 'getIndex', 'searchQa', 'searchTools', 'getChapterContext'];

/**
 * 找出源码里对内部层读取入口的调用。
 * @returns {string[]} 命中的函数名
 */
function findInternalApiCalls(src) {
  const s = stripComments(src);
  const hits = [];
  for (const fn of INTERNAL_APIS) {
    const re = new RegExp(`\\b${fn}\\s*\\(`, 'g');
    if (re.test(s)) hits.push(fn);
  }
  return hits;
}

/** 审计者只许**读** ctx, 不许写 —— 写了就可能把语料塞进提示词 */
const CTX_FIELDS = 'user|system|sources|sourceTexts|allowedSourceIds|legalBasisPool|chapterIds';

/**
 * 找出对 ctx 的写入。
 * @returns {string[]} 命中的字段名
 */
function findContextMutations(src) {
  const s = stripComments(src);
  const re = new RegExp(`\\bctx\\s*\\.\\s*(${CTX_FIELDS})\\s*(?:=|\\+=|-=|\\+\\+|--)`, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(s)) !== null) hits.push(m[1]);
  return hits;
}

/**
 * 守门钩子是否跑在调模型**之前**。
 * @returns {{ok: boolean, why?: string}}
 */
function checkGuardOrder(src) {
  const s = stripComments(src);
  const guardAt = s.indexOf('opts.beforeSend');
  const modelAt = s.indexOf('await chatFn(');
  if (guardAt < 0) return { ok: false, why: 'runPort 里找不到 beforeSend 守门钩子的调用点' };
  if (modelAt < 0) return { ok: false, why: 'runPort 里找不到调模型的调用点' };
  if (guardAt > modelAt) return { ok: false, why: '守门钩子在调模型之后 —— 提示词已经发出去了, 断言形同虚设' };
  return { ok: true };
}

/**
 * 路由的出口断言是否挂在"调模型之前"。
 * @returns {string[]} 问题清单
 */
function checkRouteGuard(src) {
  const s = stripComments(src);
  const problems = [];
  // ⚠ 路由应该调 `assertOutboundGate`(fail closed); 老的 `assertPromptIsSiteSafe`
  //   是底层实现, 只放行不阻断 —— 两个都认, 但必须真的调到了其中一个。
  if (!/assertOutboundGate\s*\(/.test(s) && !/assertPromptIsSiteSafe\s*\(/.test(s)) {
    problems.push('路由没有调用出口断言');
  }
  if (!/beforeSend\s*:/.test(s)) problems.push('路由没有挂 beforeSend 守门钩子');
  if (/assertPromptIsSiteSafe\s*\(\s*result\s*[.)]/.test(s)) {
    problems.push('路由在 runPort 返回之后才断言 —— 提示词已经发给模型服务商了');
  }
  return problems;
}

/** 配额是否在调模型之前扣 */
function checkQuotaOrder(src) {
  const s = stripComments(src);
  const quotaAt = s.search(/\bconsumeAiQuota\s*\(/);
  const modelAt = s.search(/\brunPort\s*\(/);
  if (quotaAt < 0) return { ok: false, why: '路由里找不到配额扣减调用' };
  if (modelAt < 0) return { ok: false, why: '路由里找不到 runPort 调用' };
  if (quotaAt > modelAt) return { ok: false, why: '配额在调模型之后才扣 —— 超配额也会白白调一次模型' };
  return { ok: true };
}

/**
 * 参数校验(zod)必须排在扣配额**之前**。
 *
 * ⚠ 排在后面 = 请求体写错也把用户的日配额扣掉, 而这种请求**一次模型都不会调** ——
 *   属于纯白扣。实测踩过: body 为 null 时返回 400, 但配额已经被扣掉一次。
 */
function checkValidationBeforeQuota(src) {
  const s = stripComments(src);
  const validateAt = s.search(/safeParse\s*\(/);
  const quotaAt = s.search(/\bconsumeAiQuota\s*\(/);
  if (validateAt < 0) return { ok: false, why: '路由里找不到参数校验调用' };
  if (quotaAt < 0) return { ok: false, why: '路由里找不到配额扣减调用' };
  if (validateAt > quotaAt) {
    return { ok: false, why: '参数校验排在扣配额之后 —— 参数不合法的请求也会扣配额' };
  }
  return { ok: true };
}

/**
 * 出口断言必须 **fail closed**: 比不了(checked:false)就阻断, 不许放行。
 *
 * ⚠ "查不了就放行"是假守门 —— 出口断言会在基准语料缺失时静默失效,
 *   而这恰恰是版权口径最不能接受、且平时完全看不出来的那种失效。
 *
 * @param {string} routeSrc 路由源码
 * @param {string} guardSrc 守卫源码
 * @returns {string[]} 问题清单
 */
function checkFailClosed(routeSrc, guardSrc) {
  const problems = [];
  const gs = stripComments(guardSrc);
  const rs = stripComments(routeSrc);

  if (!/export function assertOutboundGate/.test(gs)) {
    problems.push('守卫里没有 assertOutboundGate(fail closed 入口)');
  } else {
    const i = gs.indexOf('export function assertOutboundGate');
    const body = gs.slice(i, i + 900);
    if (!/throw\s/.test(body)) {
      problems.push('assertOutboundGate 里没有 throw —— 比不了却放行了');
    }
    if (!/checked/.test(body)) {
      problems.push('assertOutboundGate 没有区分"没检查"(checked:false)与"检查通过"');
    }
  }
  if (!/assertOutboundGate\s*\(/.test(rs)) {
    problems.push('路由没有调用 assertOutboundGate(只调了会放行的 assertPromptIsSiteSafe)');
  }
  return problems;
}

/**
 * 前端「问一句」入口是否真的接上了问答 API。
 *
 * ⚠ "纯逻辑 ≠ 有人调用": 组件写好了但没挂到页面上 = 功能等于没上线。
 *   这条检查专门防"组件还在、页面没接"这种**假上线**。
 *
 * @param {string|null} compSrc 组件源码(null = 文件不存在)
 * @param {Array<{name:string,src:string|null}>} pageSrcs 页面源码
 * @returns {string[]} 问题清单
 */
function checkFrontendWiring(compSrc, pageSrcs) {
  const problems = [];
  if (!compSrc) return ['前端组件 AskLabourGuide.tsx 不存在'];
  const cs = stripComments(compSrc);
  if (!/\/api\/labour-guide\/answer/.test(cs)) {
    problems.push('组件没有调用 /api/labour-guide/answer');
  }
  if (!/JSON\.stringify\s*\(/.test(cs)) {
    problems.push('组件没有用 JSON.stringify 构造请求体(容易退化成 form 编码)');
  }
  for (const p of pageSrcs) {
    if (!p.src) {
      problems.push(`页面不存在: ${p.name}`);
      continue;
    }
    if (!/<AskLabourGuide\b/.test(p.src)) {
      problems.push(`页面没有渲染 <AskLabourGuide />: ${p.name}`);
    }
  }
  return problems;
}

/**
 * 端口的**软检查**必须真的接上, 而且不能是恒空桩。
 *
 * ⚠⚠ 为什么单独查:
 *   「规则写在提示词里 = 建议, 只有写进检查的才是机械保障」。
 *   上一轮实测: 提示词里明明白白写着「第一句必须是『取决于<条件>』」,
 *   validate 的 10 条检查却**一条都没管** —— 模型没照做时守卫照样全绿。
 *   所以"挂了 softIssues 但函数体是 `return []`"和"没挂"必须同样报红。
 *
 * @param {string} portSrc 端口源码
 * @returns {string[]} 问题清单
 */
function checkSoftIssuesWiring(portSrc) {
  const problems = [];
  const s = stripComments(portSrc);
  const m = s.match(/\n\s*softIssues\s*\([\s\S]*?\)\s*:\s*string\[\]\s*\{([\s\S]*?)\n\s*\},/);
  if (!m) {
    problems.push('端口没有挂 softIssues(措辞软检查)');
    return problems;
  }
  if (!/detectToneIssues\s*\(/.test(m[1])) {
    problems.push('softIssues 没有调用 detectToneIssues —— 挂了但没干活(恒空桩)');
  }
  return problems;
}

/**
 * 适配层的 repair 回调必须**同时**接收硬问题与软问题。
 * @param {string} llmSrc 适配层源码
 * @returns {string[]} 问题清单
 */
function checkRepairSignature(llmSrc) {
  const s = stripComments(llmSrc);
  const m = s.match(/repair\?\s*:\s*\(([^)]*)\)\s*=>/);
  if (!m) return ['适配层里找不到 repair 回调的签名'];
  const problems = [];
  if (!/problems/.test(m[1])) problems.push('repair 回调没有接收 problems(硬问题)');
  if (!/softIssues/.test(m[1])) problems.push('repair 回调没有接收 softIssues(软问题)');
  return problems;
}

/**
 * 路由的 repair 回调必须把硬/软问题**分开提示**。
 *
 * ⚠ 为什么: 对软问题说"未通过内容校验"会让模型以为内容错了,
 *   可能反而把正确的结论改错 —— 那比不改更糟。
 *
 * @param {string} routeSrc 路由源码
 * @returns {string[]} 问题清单
 */
function checkRepairSoftHandling(routeSrc) {
  const problems = [];
  const s = stripComments(routeSrc);
  const i = s.indexOf('repair:');
  if (i < 0) {
    problems.push('路由没有 repair 回调');
    return problems;
  }
  const seg = s.slice(i, i + 1500);
  const pm = seg.match(/repair\s*:\s*\(([^)]*)\)/);
  if (!pm) {
    problems.push('repair 回调的签名解析不出来');
    return problems;
  }
  if (!/problems/.test(pm[1])) problems.push('repair 回调没有接收 problems(硬问题)');
  if (!/softIssues/.test(pm[1])) {
    problems.push('repair 回调没有接收 softIssues —— 措辞问题会被当成"未通过校验"来提示');
  }
  const body = seg.slice(pm.index + pm[0].length);
  // ⚠ 提示语必须走 `buildRepairHint()`(纯函数, 守卫与真模型回归共用同一份) ——
  //   路由里自己抄一份的话, 抄漏了守卫照样全绿。
  if (!/buildRepairHint\s*\(/.test(body)) {
    problems.push('repair 回调没有用 buildRepairHint() 生成提示语(自己抄一份 = 抄漏了没人知道)');
  }
  return problems;
}

/**
 * 禁止性结论只能从**表现(issue)**里抽, 不能从**建议动作(action)**里抽。
 *
 * ⚠ 为什么: action 里是"把禁止约定试用期的几种情形写进合同审核要点"这种
 *   **元叙述** —— 它提到"禁止", 但它不是一条法律结论。
 *   实测(2026-11-29 全量扫描 37 条风险): issue 抽出的 21 条全是法律结论,
 *   action 抽出的 9 条全是程序描述。
 *
 * @param {string} portSrc 端口源码
 * @returns {string[]} 问题清单
 */
function checkProhibitionSource(portSrc) {
  const problems = [];
  const s = stripComments(portSrc);
  if (/prohibitionTexts\.push\([^)]*\.action/.test(s)) {
    problems.push('禁止性结论从 action 里抽了 —— action 是元叙述, 会误报');
  }
  if (!/prohibitionTexts\.push\([^)]*\.issue/.test(s)) {
    problems.push('禁止性结论没有从 issue 里抽');
  }
  return problems;
}

/**
 * 自修复重试的**可观测性**必须接上, 而且必须是**结构性**的。
 *
 * ⚠⚠ 为什么这是硬要求:
 *   "重试成功"和"根本没重试"在返回值上**长得一模一样** —— 都是 ok=true + 有答案。
 *   所以"软检查在生产上到底触发过没有"没有埋点就只能靠猜。
 *   而一旦有人把埋点删了, 守卫还是全绿 —— 那就回到了"看着在守, 其实没守"。
 *
 * @param {string} routeSrc 路由源码
 * @param {string} llmSrc 适配层源码
 * @returns {string[]} 问题清单
 */
function checkRepairObservability(routeSrc, llmSrc) {
  const problems = [];
  const rs = stripComments(routeSrc);
  const ls = stripComments(llmSrc);

  // ① 适配层必须把"第一次为什么重试"写进 repaired
  if (!/repaired:\s*\{\s*problems,\s*softIssues\s*\}/.test(ls)) {
    problems.push('适配层没有把"第一次为什么重试"写进 result.repaired —— 外面无从判断重试是否发生');
  }
  // ② 路由必须读 result.repaired 并留痕
  if (!/result\.repaired/.test(rs)) {
    problems.push('路由没有读 result.repaired —— 重试痕迹在接口层就丢了');
  }
  // ③ 必须有埋点(进库) + 日志(PM2) 至少各一处
  if (!/labour_guide_answer_repaired/.test(rs)) {
    problems.push('路由没有打 labour_guide_answer_repaired 埋点 —— 生产上查不到重试次数');
  }
  if (!/trackEvent\s*\(/.test(rs)) {
    problems.push('路由没有调用 trackEvent');
  }
  if (!/console\.log\s*\(/.test(rs)) {
    problems.push('路由没有把重试写进服务端日志 —— 排查时看不到');
  }
  // ④ 响应体要带上痕迹(给验收脚本读), 否则站外无法验证
  if (!/repaired:\s*result\.repaired/.test(rs)) {
    problems.push('响应体没有带 repaired 字段 —— 验收脚本无法在站外确认重试发生过');
  }
  return problems;
}

/**
 * 「重试不额外扣配额」必须由**结构**保证, 不是靠运气。
 *
 * ⚠ 判据: 配额只在路由里扣一次, 而重试发生在适配层内部 ——
 *   适配层**根本不该**知道配额这回事。
 *   → 适配层里出现 consumeAiQuota = 有人在里面偷偷又扣了一次。
 *
 * @param {string} routeSrc 路由源码
 * @param {string} llmSrc 适配层源码
 * @returns {string[]} 问题清单
 */
function checkQuotaDeductedOnce(routeSrc, llmSrc) {
  const problems = [];
  const rs = stripComments(routeSrc);
  const ls = stripComments(llmSrc);
  const rsCalls = (rs.match(/\bconsumeAiQuota\s*\(/g) || []).length;
  if (rsCalls !== 1) {
    problems.push(`路由里 consumeAiQuota 出现了 ${rsCalls} 次(应为 1 次) —— 重试可能会多扣配额`);
  }
  if (/\bconsumeAiQuota\b/.test(ls)) {
    problems.push('适配层里出现了 consumeAiQuota —— 重试路径自己扣配额 = 每次重试多扣一次');
  }
  return problems;
}

// =====================================================
// 1. 静态断言
// =====================================================
console.log('=== 1. 静态断言(源码级) ===');

const portSrc = fs.readFileSync(path.join(LG, 'ai', 'ports-site-answer.ts'), 'utf8');
const guardSrc = fs.readFileSync(path.join(LG, 'ai', 'outbound-guard.ts'), 'utf8');
const llmSrc = fs.readFileSync(path.join(LG, 'ai', 'adapters', 'llm.ts'), 'utf8');
const routeSrc = fs.readFileSync(path.join(ROOT, 'src', 'app', 'api', 'labour-guide', 'answer', 'route.ts'), 'utf8');

const leaked = findInternalApiCalls(portSrc);
check('展示层端口不调用任何内部层读取入口', leaked.length === 0, leaked.join(', '));

const mutations = findContextMutations(guardSrc);
check('出口审计者只读 ctx, 不写入', mutations.length === 0, mutations.join(', '));

const order = checkGuardOrder(llmSrc);
check('守门钩子跑在调模型之前', order.ok, order.why || '');

const routeProblems = checkRouteGuard(routeSrc);
check('路由把出口断言挂在调模型之前', routeProblems.length === 0, routeProblems.join('; '));

const quotaOrder = checkQuotaOrder(routeSrc);
check('配额在调模型之前扣', quotaOrder.ok, quotaOrder.why || '');

// ---------- 2026-11-28 新增: 三条修复各自的静态断言 ----------
const validOrder = checkValidationBeforeQuota(routeSrc);
check('参数校验在扣配额之前(参数不合法不扣配额)', validOrder.ok, validOrder.why || '');

const failClosedProblems = checkFailClosed(routeSrc, guardSrc);
check('出口断言 fail closed(比不了就阻断, 不放行)', failClosedProblems.length === 0, failClosedProblems.join('; '));

const COMP_FILE = path.join(ROOT, 'src', 'components', 'marketing', 'AskLabourGuide.tsx');
const compSrc = fs.existsSync(COMP_FILE) ? fs.readFileSync(COMP_FILE, 'utf8') : null;
const frontendPages = [
  {
    name: 'src/app/(marketing)/labour-guide/page.tsx',
    src: (() => {
      const f = path.join(ROOT, 'src', 'app', '(marketing)', 'labour-guide', 'page.tsx');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    })(),
  },
  {
    name: 'src/app/(marketing)/labour-guide/[chapterId]/page.tsx',
    src: (() => {
      const f = path.join(ROOT, 'src', 'app', '(marketing)', 'labour-guide', '[chapterId]', 'page.tsx');
      return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    })(),
  },
];
const fwProblems = checkFrontendWiring(compSrc, frontendPages);
check('前端「问一句」入口真的接上了问答 API', fwProblems.length === 0, fwProblems.join('; '));

// ---------- 反证 ①~④ ----------
console.log('\n--- 反证: 静态检测必须能报红 ---');

check(
  '反证① 通过: 端口里塞进内部层调用会被检出',
  findInternalApiCalls('import { loadDatasets } from "./datasets";\nconst x = loadDatasets();').includes('loadDatasets'),
);
check(
  '反证① 通过: 带命名空间的调用也会被检出',
  findInternalApiCalls('const x = ds.loadDatasets();').includes('loadDatasets'),
);
check(
  '反证② 通过: 审计者试图写 ctx 会被检出',
  findContextMutations('function f(ctx){ ctx.user = corpus.join("\\n"); }').includes('user'),
);
check(
  '反证③ 通过: 守门钩子挪到调模型之后会被检出',
  checkGuardOrder('const raw = await chatFn(messages); if (opts.beforeSend) await opts.beforeSend(context);').ok === false,
);
check(
  '反证④ 通过: 路由改成事后才断言会被检出',
  checkRouteGuard('const r = await runPort(P);\nassertPromptIsSiteSafe(r.context);').length > 0,
);
check(
  '反证④ 通过: 配额挪到调模型之后会被检出',
  checkQuotaOrder('const r = await runPort(P);\nawait consumeAiQuota(id, 1);').ok === false,
);
check(
  '反证⑪ 通过: 参数校验挪到扣配额之后会被检出',
  checkValidationBeforeQuota('await consumeAiQuota(id, 1);\nconst p = schema.safeParse(body);').ok === false,
);
check(
  '反证⑫ 通过: 守卫里把 throw 去掉(fail closed 退化成放行)会被检出',
  checkFailClosed(
    'const r = assertOutboundGate(ctx);',
    'export function assertOutboundGate(ctx){ const r = assertPromptIsSiteSafe(ctx); if (!r.checked) { console.warn("x"); } return r; }',
  ).length > 0,
);
check(
  '反证⑬ 通过: 路由不调 assertOutboundGate 会被检出',
  checkFailClosed('const r = assertPromptIsSiteSafe(ctx);', 'export function assertOutboundGate(ctx){ throw new Error("x"); }').length > 0,
);
check(
  '反证⑭ 通过: 组件打错接口地址会被检出',
  // ⚠ 替换必须**全局**换掉整段路径: 只换第一处的话, 注释里那处被换掉了、
  //   代码里那处还在 -> 检不出来, 反证就成了恒绿的假反证。
  checkFrontendWiring(
    (compSrc || '').replace(/\/api\/labour-guide\/answer/g, '/api/wrong-endpoint'),
    frontendPages,
  ).length > 0,
);
check(
  '反证⑭ 通过: 页面不渲染组件会被检出',
  checkFrontendWiring(
    compSrc,
    frontendPages.map((p) => ({ ...p, src: p.src ? p.src.replace(/<AskLabourGuide\b/g, '<AskLabourGuideXX') : null })),
  ).length > 0,
);
check(
  '反证⑭ 通过: 组件文件不存在会被检出',
  checkFrontendWiring(null, frontendPages).length > 0,
);

// =====================================================
// 2. 编译 TS 端口
// =====================================================
console.log('\n=== 2. 编译 TS 模块 ===');

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-outbound-'));
const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const TS_FILES = [
  'content/labour-guide/ai/ports-site-answer.ts',
  'content/labour-guide/ai/outbound-guard.ts',
  'content/labour-guide/ai/adapters/llm.ts',
];

let compiled = false;
try {
  execFileSync(
    process.execPath,
    [
      tsc,
      '--outDir', OUT,
      '--rootDir', ROOT,
      '--module', 'commonjs',
      '--moduleResolution', 'node',
      '--target', 'ES2022',
      '--lib', 'ES2022,DOM',
      '--esModuleInterop',
      '--skipLibCheck',
      '--strict',
      '--noEmit', 'false',
      '--declaration', 'false',
      '--incremental', 'false',
      ...TS_FILES.map((f) => path.join(ROOT, f)),
    ],
    { cwd: ROOT, stdio: 'pipe', encoding: 'utf8' },
  );
  compiled = true;
  console.log('  ✓ 编译通过');
} catch (e) {
  console.log('  ✗ 编译失败:');
  console.log(String(e.stdout || e.stderr || e).slice(0, 2000));
}

if (!compiled) {
  fs.rmSync(OUT, { recursive: true, force: true });
  console.log('\n❌ 无法编译, 运行时断言全部未执行');
  process.exit(1);
}

const requireCjs = createRequire(path.join(OUT, 'noop.js'));
const { PORT_SITE_ANSWER, splitArticlesByValidity, splitLegalBasis, buildRepairHint } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'ports-site-answer.js'));
const { assertPromptIsSiteSafe, assertOutboundGate, outboundCorpusStats, outboundCorpusTexts } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'outbound-guard.js'));
const { normalizeCn } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'ports.js'));
const { runPort } = requireCjs(path.join(OUT, 'content', 'labour-guide', 'ai', 'adapters', 'llm.js'));

// =====================================================
// 3. 运行时断言
// =====================================================
console.log('\n=== 3. 运行时断言(出口断言的行为) ===');

const siteSafe = readJson(path.join(LG, 'datasets', '5-site-safe.json'));
const siteIds = new Set([
  ...siteSafe.chapters.map((c) => c.chapterId),
  ...siteSafe.risks.map((r) => r.id),
  ...siteSafe.laws.map((l) => l.id),
  ...siteSafe.tools.map((t) => t.id),
  ...siteSafe.charts.map((c) => c.id),
]);

const stats = outboundCorpusStats();
const corpusAvailable = stats.available && stats.segments > 0;
console.log(
  `  · 语料: ${corpusAvailable ? `可用, ${stats.segments} 段 / ${stats.windows} 个窗口` : '不可用(内部素材层不在本机)'}`,
);

// ---------- 两套基准的一致性核对 ----------
// ⚠ 静态守卫(tools/lib/book-corpus.mjs)与运行时守卫(ai/outbound-guard.ts)
//   必须覆盖同一批书内文本, 否则会出现"静态过了但运行时漏判"。
if (corpusAvailable) {
  const { loadBookCorpus } = await import(
    new URL(`file:///${path.join(LG, 'tools', 'lib', 'book-corpus.mjs').replace(/\\/g, '/')}`).href
  );
  const book = loadBookCorpus();
  const runtimeSet = new Set(outboundCorpusTexts().map(normalizeCn));
  // ⚠ 骨架层(data/chart-skeletons.json)是抽取层, 不进交付包, 生产服务器上没有
  //   -> 运行时语料不收它, 这里也要排除, 否则会误报。
  const missing = book.prose.filter(
    (t, i) =>
      !String(book.proseLabels[i] || '').startsWith('skeleton') &&
      normalizeCn(t).length >= 30 &&
      !runtimeSet.has(normalizeCn(t)),
  );
  check(
    `运行时语料覆盖了静态基准的全部长文本(共 ${runtimeSet.size} 段)`,
    missing.length === 0,
    missing.length ? `漏 ${missing.length} 条, 例: ${String(missing[0]).slice(0, 40)}` : '',
  );
} else {
  skip('运行时语料与静态基准的一致性核对', '没有书内原文可比');
}

// ---------- 正例: 正常问题的 prompt 必须通过 ----------
const QUESTIONS = ['招聘广告能不能写年龄限制', '试用期最长多久', '加班费怎么算', '社保基数怎么报'];
let okAll = true;
for (const q of QUESTIONS) {
  const ctx = PORT_SITE_ANSWER.buildContext({ question: q });
  try {
    assertPromptIsSiteSafe(ctx);
  } catch (e) {
    okAll = false;
    console.log(`    ✗ 正常问题被误拦: ${q} — ${String(e.message).slice(0, 120)}`);
  }
}
check('正常问题的 prompt 通过出口断言', okAll);

const ctx0 = PORT_SITE_ANSWER.buildContext({ question: QUESTIONS[0] });
check('prompt 含【依据材料】', ctx0.user.includes('【依据材料】'));
check('prompt 含【依据法条】', ctx0.user.includes('【依据法条】'));
check(
  'prompt 带出了法条引用(至少一个典型问题)',
  QUESTIONS.some((q) => (PORT_SITE_ANSWER.buildContext({ question: q }).legalBasisPool || []).length > 0),
);
check('prompt 带出了可回查的来源 id', (ctx0.allowedSourceIds || []).length > 0);

const offLayer = (ctx0.allowedSourceIds || []).filter((id) => !siteIds.has(id));
check('prompt 里的来源 id 全部来自展示层', offLayer.length === 0, offLayer.join(', '));

// ---------- 全量扫描: 每条展示层风险都生成一次 prompt ----------
if (corpusAvailable) {
  let sweepFails = 0;
  for (const r of siteSafe.risks) {
    const ctx = PORT_SITE_ANSWER.buildContext({ question: r.topic });
    try {
      assertPromptIsSiteSafe(ctx);
    } catch (e) {
      sweepFails++;
      if (sweepFails <= 3) console.log(`    ✗ ${r.id}: ${String(e.message).slice(0, 140)}`);
    }
  }
  check(
    `全量扫描 ${siteSafe.risks.length} 条展示层风险, 没有任何一条触发出口断言`,
    sweepFails === 0,
    `触发 ${sweepFails} 条`,
  );
} else {
  skip('全量扫描展示层风险', '没有书内原文语料可比对');
}

// ---------- 反证 ⑤~⑧ ----------
if (corpusAvailable) {
  const qa = readJson(path.join(LG, 'datasets', '3-qa.json'));
  const sol = readJson(path.join(LG, 'datasets', '4-solutions.json'));

  // 反证⑤: 书内答疑原文 -> 必须抛错
  const verbatim = qa.qa[0].answer.slice(0, 140);
  let threw5 = false;
  try {
    assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + verbatim });
  } catch {
    threw5 = true;
  }
  check('反证⑤ 通过: 书内答疑原文被出口断言拦下', threw5);

  // 反证⑥: 书内解决方案正文 -> 必须抛错
  const body = (sol.solutions[0] || {}).body || '';
  let threw6 = false;
  if (body) {
    try {
      assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + body.slice(0, 200) });
    } catch {
      threw6 = true;
    }
  }
  check('反证⑥ 通过: 书内解决方案正文被出口断言拦下', threw6, body ? '' : '内部层解决方案没有 body 字段');

  // 反证⑦: 换标点的原文 -> 必须仍抛错
  let threw7 = false;
  try {
    assertPromptIsSiteSafe({
      ...ctx0,
      user: ctx0.user + '\n' + qa.qa[1].answer.replace(/,/g, '，').slice(0, 140),
    });
  } catch {
    threw7 = true;
  }
  check('反证⑦ 通过: 换标点的原文仍被拦下', threw7);

  // 反证⑧(负对照): 展示层自己的文字 -> 必须不被误伤
  const ownText = siteSafe.risks
    .slice(0, 20)
    .map((r) => `${r.topic} ${r.issue} ${r.action}`)
    .join('\n');
  let threw8 = false;
  try {
    assertPromptIsSiteSafe({ ...ctx0, user: ctx0.user + '\n' + ownText });
  } catch {
    threw8 = true;
  }
  check('反证⑧ 通过: 展示层自有文字未被误伤', !threw8);
} else {
  skip('反证⑤ 书内答疑原文', '没有书内原文可比');
  skip('反证⑥ 书内解决方案正文', '没有书内原文可比');
  skip('反证⑦ 换标点的原文', '没有书内原文可比');
  skip('反证⑧ 展示层自有文字(负对照)', '没有书内原文可比');
}

// ---------- 反证 ⑨⑩: 守门钩子真的在调模型之前 ----------
console.log('\n--- 反证: 守门钩子必须真的拦住模型调用 ---');

let chatCalls = 0;
const fakeChat = async () => {
  chatCalls++;
  return JSON.stringify({
    answer: '测试答案',
    sourceIds: [],
    legalBasis: [],
    chapterIds: [],
    relatedToolIds: [],
    relatedChartIds: [],
    disclaimer: 'd',
  });
};

chatCalls = 0;
let guardThrew = false;
try {
  await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
    chat: fakeChat,
    beforeSend: () => {
      throw new Error('[labour-guide] 出口断言失败: 测试用');
    },
  });
} catch {
  guardThrew = true;
}
check('反证⑨ 通过: 守门钩子抛错时守门生效', guardThrew);
check('反证⑨ 通过: 守门钩子抛错时模型一次都没被调用', chatCalls === 0, `实际调用 ${chatCalls} 次`);

chatCalls = 0;
await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, { chat: fakeChat });
check('反证⑩ 通过(对照组): 不挂守门钩子时模型确实会被调用', chatCalls === 1, `实际调用 ${chatCalls} 次`);

// =====================================================
// 4. 端口 validate 契约
// =====================================================
console.log('\n=== 4. 端口 validate 契约 ===');

const ctxV = PORT_SITE_ANSWER.buildContext({ question: QUESTIONS[0] });
const base = {
  answer: '招聘广告不得设置年龄等歧视性条件，应写明工作内容、地点与报酬口径。',
  sourceIds: [],
  legalBasis: [],
  chapterIds: [],
  relatedToolIds: [],
  relatedChartIds: [],
  disclaimer: '以上内容依据现行劳动法律法规整理, 不构成个案法律意见。',
};

check('正例不判红', PORT_SITE_ANSWER.validate(base, ctxV).length === 0, PORT_SITE_ANSWER.validate(base, ctxV).join('; '));
// ⚠ 越界法条引用**不判红**(2026-11-28 改): 模型常引"真实存在但不在本次材料里"的法条
//   (问加班费引《劳动法》), 原来一律判红 -> 整条回答 422 -> 正常问题直接不可用。
check(
  '越界法条引用不判红(只标记, 不阻断)',
  PORT_SITE_ANSWER.validate({ ...base, legalBasis: ['【劳动法-第999条】'] }, ctxV).length === 0,
  PORT_SITE_ANSWER.validate({ ...base, legalBasis: ['【劳动法-第999条】'] }, ctxV).join('; '),
);
const splitLb = splitLegalBasis(['【劳动法-第999条】'], ctxV);
check('越界法条被标记为未验证', splitLb.unverified.includes('【劳动法-第999条】') && splitLb.verified.length === 0);
const splitLbOk = splitLegalBasis((ctxV.legalBasisPool || []).slice(0, 1), ctxV);
check('有依据的法条不算未验证', splitLbOk.unverified.length === 0 && splitLbOk.verified.length === 1);
check('越界 sourceId 判红', PORT_SITE_ANSWER.validate({ ...base, sourceIds: ['qa-not-exist-99'] }, ctxV).length > 0);
check('输出含书名判红', PORT_SITE_ANSWER.validate({ ...base, answer: '依据《AAA企业劳动用工风险管理实操指南》第12页，……' }, ctxV).length > 0);
check('输出含"本书"判红', PORT_SITE_ANSWER.validate({ ...base, answer: '本书提示，用人单位应当遵守相关规定。' }, ctxV).length > 0);
check('编造金额判红', PORT_SITE_ANSWER.validate({ ...base, answer: '违规的将被处以10万元罚款。' }, ctxV).length > 0);
check('空答案判红', PORT_SITE_ANSWER.validate({ ...base, answer: '' }, ctxV).length > 0);

// =====================================================
// 5. fail closed: 比不了就阻断
// =====================================================
console.log('\n=== 5. fail closed(查不了就拦) ===');

let gateThrew = false;
let gateMsg = '';
try {
  assertOutboundGate(undefined);
} catch (e) {
  gateThrew = true;
  gateMsg = String(e.message);
}
check('没有基准可比时出口守卫抛错(fail closed)', gateThrew);
check(
  'fail closed 的错误标记与"命中原文"区分开(可分别归类)',
  gateMsg.includes('[labour-guide-unverified]') && !gateMsg.includes('[labour-guide] '),
  gateMsg.slice(0, 80),
);

let gatePass = false;
try {
  assertOutboundGate(ctx0);
  gatePass = true;
} catch {
  gatePass = false;
}
check('有基准可比时出口守卫放行(不误伤正常请求)', gatePass);

// ⚠ 关键反证: fail closed 抛错时, 模型必须**一次都没被调用**
chatCalls = 0;
let gateBlocked = false;
try {
  await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
    chat: fakeChat,
    // 模拟"基准语料不可用"(checked:false)
    beforeSend: () => {
      assertOutboundGate(undefined);
    },
  });
} catch {
  gateBlocked = true;
}
check('fail closed 触发时请求失败', gateBlocked);
check('fail closed 触发时模型一次都没被调用', chatCalls === 0, `实际调用 ${chatCalls} 次`);

// 对照组: 守卫放行时模型**确实**会被调用(证明上一条不是恒绿)
chatCalls = 0;
await runPort(PORT_SITE_ANSWER, { question: QUESTIONS[1] }, {
  chat: fakeChat,
  beforeSend: (ctx) => {
    assertOutboundGate(ctx);
  },
});
check('反证⑮ 通过(对照组): 守卫放行时模型确实会被调用', chatCalls === 1, `实际调用 ${chatCalls} 次`);

// =====================================================
// 6. 失效法条: 不得作为依据引用
// =====================================================
console.log('\n=== 6. 失效法条(不得作为依据引用) ===');

const lawInvalid = siteSafe.laws.find((l) => Array.isArray(l.invalidArticles) && l.invalidArticles.length);
check('展示层里存在被标注失效的条文', !!lawInvalid);

if (lawInvalid) {
  // ⚠ 锁定它所在的那一章, 保证它一定进得了上下文
  const ctxInv = PORT_SITE_ANSWER.buildContext({
    question: '试用期最长多久',
    chapterId: lawInvalid.chapterId,
  });
  const invChips = ctxInv.invalidLegalBasis || [];
  const pool = ctxInv.legalBasisPool || [];

  check('失效条文被单独列进 invalidLegalBasis', invChips.length > 0, `实际 ${invChips.length} 条`);
  check(
    '失效条文不在 legalBasis 池里',
    !invChips.some((c) => pool.includes(c)),
    invChips.filter((c) => pool.includes(c)).join(', '),
  );
  check('有效条文仍然留在 legalBasis 池里', pool.length > 0);
  check('prompt 里明确标出了失效条文', ctxInv.user.includes('已标注失效'));

  // 拆分纯函数的正例
  const split = splitArticlesByValidity(lawInvalid);
  check('拆分纯函数把失效条号分到 invalid 组', split.invalid.length === lawInvalid.invalidArticles.length);
  check(
    '拆分纯函数把有效条号留在 valid 组',
    split.valid.every((a) => !lawInvalid.invalidArticles.includes(a)),
  );

  // ⚠ 反证: 去掉标记 -> 必须回到"有效"组(证明排除确实由标记驱动, 不是写死的)
  const splitNoMark = splitArticlesByValidity({ ...lawInvalid, invalidArticles: [] });
  check(
    '反证⑯ 通过: 去掉失效标记后条号回到有效组(排除由标记驱动)',
    splitNoMark.invalid.length === 0 && splitNoMark.valid.length === lawInvalid.articles.length,
    `invalid=${splitNoMark.invalid.length} valid=${splitNoMark.valid.length}`,
  );

  const baseInv = { ...base, answer: '建议核对现行有效条文后处理。' };

  // validate: 引用失效条文必须判红
  const invalidChip = invChips[0];
  const probsInvalid = PORT_SITE_ANSWER.validate({ ...baseInv, legalBasis: [invalidChip] }, ctxInv);
  check('引用失效条文判红', probsInvalid.some((p) => /已标注失效/.test(p)), probsInvalid.join('; '));

  // 负对照: 引用有效条文不判红
  const validChip = pool[0];
  const probsValid = PORT_SITE_ANSWER.validate({ ...baseInv, legalBasis: [validChip] }, ctxInv);
  check('引用有效条文不判红(负对照)', probsValid.length === 0, probsValid.join('; '));

  // 正文级检查: 把失效条文当依据引用要判红
  const proseBad = `根据《${lawInvalid.name}》${lawInvalid.invalidArticles[0]}，工作年限合并计算。`;
  const proseProbs = PORT_SITE_ANSWER.validate({ ...baseInv, answer: proseBad, legalBasis: [] }, ctxInv);
  check('正文里把失效条文当依据判红', proseProbs.some((p) => /已标注失效/.test(p)), proseProbs.join('; '));

  // 正文级检查的负对照: 说明"已失效"是正确用法, 不能判红
  const proseOk = `《${lawInvalid.name}》${lawInvalid.invalidArticles[0]}已标注失效，援引前应核对现行有效条文。`;
  const proseOkProbs = PORT_SITE_ANSWER.validate({ ...baseInv, answer: proseOk, legalBasis: [] }, ctxInv);
  check(
    '正文里说明"已失效"不判红(负对照)',
    !proseOkProbs.some((p) => /已标注失效/.test(p)),
    proseOkProbs.join('; '),
  );
}

// =====================================================
// 7. 期限/比例类数字: 必须来自依据材料
// =====================================================
console.log('\n=== 7. 期限/比例类数字(不许从先验知识里补) ===');

const ctxNum = PORT_SITE_ANSWER.buildContext({ question: '试用期最长多久', chapterId: 'p1c5' });
const allowedNums = new Set(ctxNum.allowedNumbers || []);
check('依据材料给出了数字白名单', allowedNums.size > 0, `实际 ${allowedNums.size} 个`);

const mustHave = ['1月', '2月', '6月'];
const missingNums = mustHave.filter((n) => !allowedNums.has(n));
check('试用期分档数字都在白名单里(1个月/2个月/6个月)', missingNums.length === 0, `缺: ${missingNums.join(', ')}`);

// 正例: 答案里的数字都在材料里 -> 不判红
const answerFromMaterial = '按合同期限分档, 三个月以上不满一年的最多一个月, 一年以上不满三年的最多两个月, 三年以上的最多六个月, 且试用期不超过合同期限的三分之一。';
const probsNumOk = PORT_SITE_ANSWER.validate({ ...base, answer: answerFromMaterial, legalBasis: [] }, ctxNum);
check('答案里的数字都在材料里 -> 不判红', probsNumOk.length === 0, probsNumOk.join('; '));

// 反证: 材料里没有的期限数字 -> 必须判红
const answerFakeNum = '试用期最长不得超过12个月。';
const probsNumFake = PORT_SITE_ANSWER.validate({ ...base, answer: answerFakeNum, legalBasis: [] }, ctxNum);
check(
  '反证⑰ 通过: 材料里没有的期限数字被判红',
  probsNumFake.some((p) => /依据材料里没有的期限/.test(p)),
  probsNumFake.join('; '),
);

// 反证: 阿拉伯数字与中文数字必须认成同一个数(否则会误判"引用材料里的同一个数字")
const answerArabic = '三年以上固定期限的劳动合同, 试用期最长6个月。';
const probsArabic = PORT_SITE_ANSWER.validate({ ...base, answer: answerArabic, legalBasis: [] }, ctxNum);
check(
  '反证⑱ 通过: 材料的"六个月"与答案的"6个月"认成同一个数',
  !probsArabic.some((p) => /依据材料里没有的期限/.test(p)),
  probsArabic.join('; '),
);

// 反证: **用户问句里的数字不能进白名单** —— 否则用户问"最长6个月吗", 模型答"6个月"就放行了
const ctxUserNum = PORT_SITE_ANSWER.buildContext({ question: '试用期最长12个月吗', chapterId: 'p1c5' });
check(
  '反证⑲ 通过: 用户问句里的数字不进白名单',
  !(ctxUserNum.allowedNumbers || []).includes('12月'),
  `白名单: ${(ctxUserNum.allowedNumbers || []).join(', ')}`,
);

// ⚠ 展示层端口**刻意不做**"照抄材料"阻断 —— 防它被加回来。
//   背景: 2026-11-28 实测, 模型把分档逐条列全(答案完全正确), 却因为逐字复述
//   **我们自己的**展示层文字被判成 422 —— 用户什么也拿不到。
//   版权风险由数据层(verify-site-safe)与出站层(outbound-guard)保证, 不靠这条。
const quoted = ctxNum.sourceTexts?.['qa-p1c5-01'] ?? '';
if (quoted) {
  const probsQuote = PORT_SITE_ANSWER.validate({ ...base, answer: quoted, legalBasis: [] }, ctxNum);
  check(
    '逐字复述展示层材料不判红(自有表述, 不是书内原文)',
    probsQuote.length === 0,
    probsQuote.join('; '),
  );
} else {
  skip('逐字复述展示层材料的判定', '上下文里没有 qa-p1c5-01 的文本');
}

// 端口规则里的"取决于+逐档"硬要求不能被删
check(
  '端口规则里有"取决于…逐档列出"的硬要求',
  /第一句必须是"取决于/.test(portSrc),
  '规则被删了 —— 模型会只回一个最大值',
);

// =====================================================
// 8. 档位区间(示例必须来自材料 / 不许简写 / 材料保住三档)
// =====================================================
console.log('\n=== 8. 档位区间(不许简写 / 示例必须来自材料) ===');

/**
 * 归一化: 只去掉空白。
 * ⚠ 刻意**不删**标点 —— 删了 '-' 之类的会把 "2026-11" 也当成区间。
 */
function normalizeRangeText(text) {
  return String(text ?? '').replace(/\s+/g, '');
}

/**
 * 抽出一段文本里的"期限区间说法"。
 * 形如: 三个月以上 / 不满一年 / 一年以上 / 不满三年 / 三年以上 / 一至三年。
 *
 * ⚠ 只认三种形状, 免得把"第xx条""最长为X""[qa-p1c1-01]"误当成区间:
 *   ① 数词+单位+边界词(三个月以上)
 *   ② 边界词+数词+单位(不满一年)
 *   ③ 数词(+单位)+至/到+数词(+单位)  —— 两侧**至少一侧带单位**
 */
function extractRangePhrases(text) {
  const s = normalizeRangeText(text);
  const out = new Set();
  const push = (p) => {
    if (p && /[零一二两三四五六七八九十百\d]/.test(p)) out.add(p);
  };
  for (const m of s.matchAll(/([零一二两三四五六七八九十百\d]+)(?:个?月|年)(?:及以上|以上|以下|以内|不满|超过|少于|不足)/g)) {
    push(m[0]);
  }
  for (const m of s.matchAll(/(?:及以上|以上|以下|以内|不满|超过|少于|不足)([零一二两三四五六七八九十百\d]+)(?:个?月|年)/g)) {
    push(m[0]);
  }
  // ③ 闭区间写法("一至三年") —— 前带单位 / 后带单位两种
  for (const m of s.matchAll(/([零一二两三四五六七八九十百\d]+)(?:个?月|年)(?:至|到|~|～|—|–|-)([零一二两三四五六七八九十百\d]+)(?:个?月|年)?/g)) {
    push(m[0]);
  }
  for (const m of s.matchAll(/([零一二两三四五六七八九十百\d]+)(?:至|到|~|～|—|–|-)([零一二两三四五六七八九十百\d]+)(?:个?月|年)/g)) {
    push(m[0]);
  }
  return [...out];
}

/**
 * 端口规则里的每一个"期限区间说法"都必须能在展示层材料里找到出处。
 *
 * ⚠ 为什么必须查(2026-11-28 生产实测踩到):
 *   我在规则里写的示例**本身就是压缩版**「不满一年最多一个月; 一至三年最多两个月」,
 *   模型忠实照抄了示例, 于是把3年合同(法定上限6个月)答成了2个月档。
 *   → 示例错了, 模型当然学错。规则里的区间说法必须有材料出处。
 */
function checkRuleRangesFromMaterial(rules, materialText) {
  const norm = normalizeRangeText(materialText);
  return extractRangePhrases(rules.join('\n')).filter((p) => !norm.includes(p));
}

/** 规则里必须有"不许简写区间"的硬要求 */
function checkNoRangeCompressionRule(rules) {
  const text = rules.join('\n');
  return /不许简写|不得简写|不许简化|不得简化/.test(text) && /区间/.test(text);
}

/**
 * 展示层材料必须保住试用期的三档限定语。
 * ⚠ 这是**已实测踩过的回归点**: 限定语一旦在改稿时丢掉, 模型就会退回"只给一个最大值"。
 */
const TIER_PHRASES_P1C5 = ['三个月以上', '不满一年', '一年以上', '不满三年', '三年以上'];
function checkMaterialTierPhrases(materialText, need = TIER_PHRASES_P1C5) {
  const norm = normalizeRangeText(materialText);
  return need.filter((p) => !norm.includes(p));
}

const materialText = [
  ...siteSafe.risks.map((r) => `${r.topic} ${r.issue} ${r.action}`),
  ...siteSafe.laws.map((l) => `${l.name} ${l.point}`),
].join('\n');

const badRulePhrases = checkRuleRangesFromMaterial(PORT_SITE_ANSWER.rules, materialText);
check(
  '端口规则里的期限区间说法都能在展示层材料里找到出处',
  badRulePhrases.length === 0,
  `材料里没有的区间说法: ${badRulePhrases.join(', ')} —— 示例在教模型说错话`,
);

check(
  '端口规则里有"不许简写区间"的硬要求',
  checkNoRangeCompressionRule(PORT_SITE_ANSWER.rules),
  '这条要求被删了 —— 模型会自己压缩区间',
);

const missingTierPhrases = checkMaterialTierPhrases(materialText);
check(
  '展示层材料保住了试用期的三档限定语',
  missingTierPhrases.length === 0,
  `材料里缺: ${missingTierPhrases.join(', ')} —— 模型会退回"只给一个最大值"`,
);

// 反证⑳: 把规则里的示例换成压缩写法 -> 必须报出"材料里没有的区间说法"
const rulesWithBadExample = [...PORT_SITE_ANSWER.rules];
rulesWithBadExample.push('⚠ 示例: 取决于合同期限: 不满一年最多一个月; 一至三年最多两个月; 三年以上最多六个月。');
const badHit = checkRuleRangesFromMaterial(rulesWithBadExample, materialText);
check(
  '反证⑳ 通过: 规则示例用了材料里没有的区间说法会被检出',
  badHit.length > 0,
  `检出: ${badHit.join(', ')}`,
);

// 反证㉑: 删掉"不许简写区间"那条规则 -> 必须报红
const rulesWithoutCompression = PORT_SITE_ANSWER.rules.filter((r) => !/不许简写|不得简写/.test(r));
check(
  '反证㉑ 通过: 删掉"不许简写区间"的规则会被检出',
  rulesWithoutCompression.length !== PORT_SITE_ANSWER.rules.length &&
    !checkNoRangeCompressionRule(rulesWithoutCompression),
  '删掉之后仍被判绿 —— 检测是恒真的',
);

// 反证㉒: 材料里删掉一个限定语 -> 必须报红
const materialMissingOne = materialText.replace('不满三年', '三年以内');
const missHit = checkMaterialTierPhrases(materialMissingOne);
check(
  '反证㉒ 通过: 材料丢掉一个限定语会被检出',
  missHit.length > 0,
  `检出缺失: ${missHit.join(', ')}`,
);

// =====================================================
// 9. 档位区间校验(矛盾判红 / 回显与正确表述不判红)
// =====================================================
console.log('\n=== 9. 档位区间校验(区间矛盾 / 档位错配) ===');

// ⚠ 这批语料来自 **2026-11-28 生产实测**的真实模型输出 ——
//   正例是"模型答对了"的形态, 反例是"模型答错了"的形态。
//   正例必须**一条都不判红**: 判红 = 整条回答 422 = 用户拿不到答案。
const TIER_GOOD = [
  {
    label: '完整三档',
    q: '试用期最长多久',
    a: '试用期最长取决于合同期限：三个月以上、不满一年的最长一个月；一年以上、不满三年的最长两个月；三年以上或无固定期限的最长六个月；且不超过合同期限三分之一。',
  },
  {
    label: '旧写法(无顿号)',
    q: '试用期最长多久',
    a: '试用期最长取决于合同期限: 三个月以上不满一年最多一个月, 一年以上不满三年最多两个月, 三年以上最多六个月, 且试用期不超过合同期限的三分之一。',
  },
  {
    label: '问3年合同(回显五年类期限)',
    q: '三年合同试用期能约定几个月',
    a: '三年合同试用期能约定最长六个月，但不得超过合同期限三分之一。',
  },
  {
    label: '问5年合同',
    q: '五年合同试用期最长多久',
    a: '五年合同试用期最长六个月，且不超过合同期限三分之一。',
  },
  {
    label: '问2年合同',
    q: '签两年合同试用期最长多久',
    a: '签两年合同试用期最长为两个月。',
  },
  {
    label: '问半年合同',
    q: '半年合同试用期最长多久',
    a: '半年合同试用期最长一个月。',
  },
  {
    label: '不足三个月的合同',
    q: '两个月的合同可以约试用期吗',
    a: '两个月合同不得约定试用期。',
  },
  {
    label: '问1年合同并说明落在哪一档',
    q: '一年期合同试用期最长多久',
    a: '一年期合同属于一年以上不满三年这一档，试用期最长两个月，且不超过合同期限三分之一。',
  },
  {
    label: '纠正用户前提',
    q: '试用期最长12个月吗',
    a: '不是。试用期最长取决于合同期限：三个月以上、不满一年的最长一个月；一年以上、不满三年的最长两个月；三年以上或无固定期限的最长六个月。',
  },
  {
    label: '非档位问题',
    q: '加班费怎么算',
    a: '加班费的计算方法取决于适用的工时制度。标准工时制按加班时间的一定比例计算；不定时工作制和综合计算工时工作制需依据具体批复和岗位性质确定。',
  },
];

const TIER_BAD = [
  {
    label: '只回一个最大值',
    q: '试用期最长多久',
    a: '试用期最长为劳动合同期限，但不得超过6个月。',
  },
  {
    label: '区间被压缩(一至三年)',
    q: '试用期最长多久',
    a: '试用期最长取决于合同期限：不满一年最多一个月；一至三年最多两个月；三年以上或无固定期限最多六个月；且不超过合同期限三分之一。',
  },
  {
    label: '1年合同错答成一个月',
    q: '一年期合同试用期最长多久',
    a: '一年期合同试用期最长一个月。',
  },
  {
    label: '3年合同错答成两个月',
    q: '三年合同试用期能约定几个月',
    a: '三年合同试用期能约定两个月。',
  },
  {
    label: '凭空的上限12个月',
    q: '试用期最长多久',
    a: '试用期最长12个月。',
  },
  {
    label: '半年合同错答成六个月',
    q: '半年合同试用期最长多久',
    a: '半年合同试用期最长六个月。',
  },
];

const tierValidate = (q, a) => {
  const ctx = PORT_SITE_ANSWER.buildContext({ question: q, chapterId: 'p1c5' });
  return PORT_SITE_ANSWER.validate(
    { answer: a, sourceIds: [], legalBasis: [], chapterIds: [], relatedToolIds: [], relatedChartIds: [] },
    ctx,
  );
};

let tierFalsePos = 0;
for (const c of TIER_GOOD) {
  const probs = tierValidate(c.q, c.a);
  if (probs.length) tierFalsePos++;
  check(`正例不判红: ${c.label}`, probs.length === 0, probs.join(' | '));
}
check('档位校验零误伤(正例全部放行)', tierFalsePos === 0, `${tierFalsePos} 条正例被误判`);

for (const c of TIER_BAD) {
  const probs = tierValidate(c.q, c.a);
  check(`反证㉓ 通过: ${c.label} 会被判红`, probs.length > 0, '应该判红却放行了');
}

// 反证㉔: 把档位表去掉 -> 相关判红必须消失(证明判红确实由档位表驱动)
const ctxNoTier = PORT_SITE_ANSWER.buildContext({ question: '一年期合同试用期最长多久', chapterId: 'p1c5' });
const ctxNoTierCopy = { ...ctxNoTier, tierTable: [] };
const probsNoTier = PORT_SITE_ANSWER.validate(
  { answer: '一年期合同试用期最长一个月。', sourceIds: [], legalBasis: [], chapterIds: [], relatedToolIds: [], relatedChartIds: [] },
  ctxNoTierCopy,
);
check(
  '反证㉔ 通过: 去掉档位表后档位判红消失(证明由档位表驱动)',
  !probsNoTier.some((p) => /档位|那一档/.test(p)),
  probsNoTier.join(' | '),
);

// 反证㉕: 回显用户问句里的期限**不该**判红(否则用户问"五年合同"就 422)
const probsEcho = tierValidate('五年合同试用期最长多久', '五年合同试用期最长六个月，且不超过合同期限三分之一。');
check(
  '反证㉕ 通过: 回显用户问句里的期限不判红',
  !probsEcho.some((p) => /依据材料里没有的期限/.test(p)),
  probsEcho.join(' | '),
);

// ---------- 档位提示: 端口替模型把"问题里的期限"解析成对应档位 ----------
// ⚠ 背景(2026-11-28 实测): 问"一年期合同试用期最长多久", 模型答"最长一个月"
//   —— 它把"一年"当成"不满一年"(正确是"一年以上"那一档, 两个月), 重试也说服不了。
//   → 端口用**材料自己的档位表**确定性地解析出该落在哪一档, 写进提示词。
const ctxHint = PORT_SITE_ANSWER.buildContext({ question: '一年期合同试用期最长多久', chapterId: 'p1c5' });
check(
  '档位提示: 问题里的合同期限被解析成对应档位并写进提示词',
  /【档位提示】/.test(ctxHint.user) && /一年以上/.test(ctxHint.user) && /2月/.test(ctxHint.user),
  ctxHint.user.slice(0, 260),
);

const ctxNoDur = PORT_SITE_ANSWER.buildContext({ question: '试用期最长多久', chapterId: 'p1c5' });
check(
  '档位提示: 没有具体期限的问题不给档位提示',
  !/【档位提示】/.test(ctxNoDur.user),
  '不该给提示, 否则反而误导模型',
);

// 反证㉖: 不落在任何档里的期限 -> 不给提示(证明提示确实由档位表驱动, 不是写死的)
const ctxNoTierMatch = PORT_SITE_ANSWER.buildContext({ question: '一个月的合同试用期多久', chapterId: 'p1c5' });
check(
  '反证㉖ 通过: 不落在任何档里的期限不会得到档位提示',
  !/【档位提示】/.test(ctxNoTierMatch.user),
  '提示不是由档位表驱动的',
);

// =====================================================
// 10. 自修复重试(校验不通过 -> 回喂重答一次)
// =====================================================
console.log('\n=== 10. 自修复重试 ===');

check(
  '路由接了自修复重试(repair 回调)',
  /\brepair:\s*\(/.test(routeSrc),
  '路由没传 repair —— 校验判红就是 422, 用户拿不到答案',
);

const rpBadAnswer = JSON.stringify({
  answer: '试用期最长12个月。',
  sourceIds: ['qa-p1c5-01'],
  legalBasis: [],
  relatedToolIds: [],
  relatedChartIds: [],
});
const rpGoodAnswer = JSON.stringify({
  answer:
    '试用期最长取决于合同期限：三个月以上、不满一年的最长一个月；一年以上、不满三年的最长两个月；' +
    '三年以上或无固定期限的最长六个月；且不超过合同期限三分之一。',
  sourceIds: ['qa-p1c5-01'],
  legalBasis: [],
  relatedToolIds: [],
  relatedChartIds: [],
});

// 假模型: 先回坏答案, 再回好答案
const rpCalls = [];
const rpFakeChat = async (messages) => {
  rpCalls.push(messages);
  return rpCalls.length === 1 ? rpBadAnswer : rpGoodAnswer;
};
let rpGuardCalls = 0;
const rpRepairInput = { question: '试用期最长多久', chapterId: 'p1c5' };
const rpResRepair = await runPort(PORT_SITE_ANSWER, rpRepairInput, {
  chat: rpFakeChat,
  beforeSend: () => {
    rpGuardCalls++;
  },
  repair: (problems) => ({ ...rpRepairInput, repairHint: `上一条未通过校验: ${problems.join('; ')}` }),
});

check('自修复重试: 坏答案后重答成功', rpResRepair.ok === true, `problems: ${rpResRepair.problems.join(' | ')}`);
check('自修复重试: 模型被调了两次', rpCalls.length === 2, `实际 ${rpCalls.length} 次`);
check(
  '自修复重试: 第二次请求带上了上一条的问题',
  String(rpCalls[1]?.[1]?.content ?? '').includes('上一条未通过校验'),
  '重试没有把问题回喂给模型',
);
check(
  '自修复重试: 出口守门钩子每次都跑(修复不绕过守门)',
  rpGuardCalls === 2,
  `守门钩子只跑了 ${rpGuardCalls} 次`,
);

// 反证⑯: 一直给坏答案 -> 最多重试一次, 不能无限循环
let rpCalls2 = 0;
const rpResAlwaysBad = await runPort(PORT_SITE_ANSWER, rpRepairInput, {
  chat: async () => {
    rpCalls2++;
    return rpBadAnswer;
  },
  repair: (problems) => ({ ...rpRepairInput, repairHint: problems.join('; ') }),
});
check('反证⑯ 通过: 一直不合格时最多重试一次(不无限循环)', rpCalls2 === 2 && !rpResAlwaysBad.ok, `调用 ${rpCalls2} 次, ok=${rpResAlwaysBad.ok}`);

// 反证⑰: 不给 repair 回调时, 判红就是判红(不会偷偷重试)
let rpCalls3 = 0;
const rpResNoRepair = await runPort(PORT_SITE_ANSWER, rpRepairInput, {
  chat: async () => {
    rpCalls3++;
    return rpBadAnswer;
  },
});
check(
  '反证⑰ 通过: 没有 repair 回调时不会重试(只调一次)',
  rpCalls3 === 1 && !rpResNoRepair.ok,
  `调用 ${rpCalls3} 次`,
);

// =====================================================
// 11. 措辞一致性软检查(2026-11-29)
// =====================================================
//
// ⚠⚠ 这一节守的是**上一轮发现的缺口**:
//   提示词里写着「第一句必须是『取决于<条件>』」「材料里的禁止性结论也要一并写」,
//   但 validate 的 10 条检查**一条都没管** —— 模型没照做时守卫照样全绿。
//
// ⚠⚠ 本节的**核心纪律**: 措辞问题**不判红**。
//   判红 = 整条回答 422 = 用户什么也拿不到。
//   措辞不到位是"可修复"的问题 -> 只触发**一次**自修复重试,
//   重试后仍有问题也**照常返回答案**。
//
// ⚠⚠ 纪律本身也要被守: 下面的反证证明
//   ① 软问题确实不进 problems(不会变成 422);
//   ② 硬问题**仍然**判红(软通道没有把硬通道一起放行);
//   ③ 软检查被换成恒空桩时静态检测必须报红。
// =====================================================
console.log('\n=== 11. 措辞一致性(软问题不判红, 只触发一次自修复重试) ===');

// ---------- 静态 ----------
const softWiring = checkSoftIssuesWiring(portSrc);
check('端口挂上了措辞软检查并真的调用 detectToneIssues', softWiring.length === 0, softWiring.join('; '));

const repairSig = checkRepairSignature(llmSrc);
check('适配层的 repair 回调同时接收 problems 与 softIssues', repairSig.length === 0, repairSig.join('; '));

const routeSoft = checkRepairSoftHandling(routeSrc);
check('路由的 repair 回调把硬问题与软问题分开提示', routeSoft.length === 0, routeSoft.join('; '));

// ⚠ 提示语本身: 软问题**不许**被说成"未通过内容校验"
//   (模型会以为内容错了, 可能反而把正确结论改错 —— 那比不改更糟)
const hintHard = buildRepairHint(['answer: 出现依据材料里没有的数字「12月」'], []);
check(
  '提示语: 硬问题被明确说成"未通过内容校验"',
  /未通过内容校验/.test(hintHard),
  hintHard.slice(0, 80),
);
const hintSoft = buildRepairHint([], ['第一句先给了上限, 再说「取决于什么」']);
check(
  '提示语: 软问题**不**被说成"未通过内容校验"',
  !/未通过内容校验/.test(hintSoft),
  hintSoft.slice(0, 80),
);
check(
  '提示语: 软问题被说成"内容本身没有被判为错误"',
  /没有被判为错误/.test(hintSoft),
  hintSoft.slice(0, 120),
);
check(
  '提示语: 软问题的具体内容被回喂给了模型',
  hintSoft.includes('第一句先给了上限'),
  hintSoft.slice(0, 120),
);
check(
  '提示语: 硬软同时存在时两类都说到',
  /未通过内容校验/.test(buildRepairHint(['硬问题'], ['软问题'])) &&
    /没有被判为错误/.test(buildRepairHint(['硬问题'], ['软问题'])),
);
// ⚠ JSON 坏掉是**格式问题**: 只说"未通过内容校验"等于没告诉模型改什么,
//   实测(2026-11-29 真模型回归): 重试时模型会原样重复同样的坏格式, 白烧一次调用。
const hintJson = buildRepairHint(['模型输出不是合法 JSON: Unexpected token'], []);
check(
  '提示语: JSON 格式坏掉时给出可执行的格式要求',
  /只输出一个 JSON 对象/.test(hintJson) && /不要用 ``` 代码块/.test(hintJson),
  hintJson.slice(-160),
);
check(
  '提示语: 非 JSON 失败时不加格式要求(不制造噪声)',
  !/只输出一个 JSON 对象/.test(buildRepairHint(['answer: 出现编造数字'], [])),
);

const prohibitionSrc = checkProhibitionSource(portSrc);
check('禁止性结论只从表现(issue)里抽, 不从建议动作(action)里抽', prohibitionSrc.length === 0, prohibitionSrc.join('; '));

// ---------- 反证: 静态检测必须能报红 ----------
check(
  '反证㉗ 通过: 软检查被换成恒空桩会被检出',
  checkSoftIssuesWiring(portSrc.replace(/return\s+detectToneIssues\([^)]*\);/, 'return [];')).length > 0,
);
check(
  '反证㉘ 通过: repair 回调丢掉 softIssues 参数会被检出',
  checkRepairSignature(
    llmSrc.replace(/repair\?\s*:\s*\(problems:\s*string\[\],\s*softIssues:\s*string\[\]\)/, 'repair?: (problems: string[])'),
  ).length > 0,
);
check(
  '反证㉙ 通过: 路由忽略 softIssues 会被检出',
  checkRepairSoftHandling(routeSrc.replace(/softIssues/g, 'ignoredSoftIssues')).length > 0,
);
check(
  '反证㉚ 通过: 禁止性结论改从 action 里抽会被检出',
  checkProhibitionSource(portSrc.replace(/prohibitionTexts\.push\(r\.issue\)/, 'prohibitionTexts.push(r.action)')).length > 0,
);

// ---------- 运行时 ----------
const TIER_Q = '试用期最长多久';
const ctxTone = PORT_SITE_ANSWER.buildContext({ question: TIER_Q, chapterId: 'p1c5' });

/** 生产实测(2026-11-29)的真实答案形态: 内容全对, 只是把上限放在了最前面 */
const REAL_ANSWER =
  '试用期最长为六个月，取决于合同期限：三个月以上、不满一年的最长一个月；' +
  '一年以上、不满三年的最长两个月；三年以上或无固定期限的最长六个月；且不超过合同期限三分之一。';
/** 措辞合规 + 带上了禁止性结论 */
const TONE_GOOD_ANSWER =
  '取决于合同期限：三个月以上、不满一年的最长一个月；一年以上、不满三年的最长两个月；' +
  '三年以上或无固定期限的最长六个月；且不超过合同期限三分之一。' +
  '另外，不满三个月的合同不得约定试用期。';

const toneOut = (answer) => ({
  answer,
  sourceIds: [],
  legalBasis: [],
  chapterIds: [],
  relatedToolIds: [],
  relatedChartIds: [],
  disclaimer: '以上内容依据现行劳动法律法规整理, 不构成个案法律意见。',
});

// ---------- 正例 1: 措辞合规 -> 不该触发重试 ----------
let toneCalls = 0;
const resToneGood = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async () => {
    toneCalls++;
    return JSON.stringify(toneOut(TONE_GOOD_ANSWER));
  },
});
check('正例: 措辞合规的答案不触发重试(模型只被调一次)', toneCalls === 1, `实际 ${toneCalls} 次`);
check('正例: 措辞合规时软问题为空', (resToneGood.softIssues || []).length === 0, JSON.stringify(resToneGood.softIssues || []));
check('正例: 措辞合规时 ok=true', resToneGood.ok === true);

// ---------- 正例 2: 措辞不端 -> 触发一次重试, 重答后合规 ----------
let toneCalls2 = 0;
let toneGuard = 0;
const toneMsgs = [];
const resToneRetry = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async (messages) => {
    toneCalls2++;
    toneMsgs.push(messages);
    return JSON.stringify(toneOut(toneCalls2 === 1 ? REAL_ANSWER : TONE_GOOD_ANSWER));
  },
  beforeSend: () => {
    toneGuard++;
  },
  repair: (problems, softIssues) => ({
    question: TIER_Q,
    chapterId: 'p1c5',
    repairHint: `上一条有问题: ${[...(problems || []), ...(softIssues || [])].join('; ')}`,
  }),
});
check('措辞不端会触发一次自修复重试', toneCalls2 === 2, `实际 ${toneCalls2} 次`);
check('重试后软问题清空', (resToneRetry.softIssues || []).length === 0, JSON.stringify(resToneRetry.softIssues || []));
check('重试后 ok=true(不 422)', resToneRetry.ok === true);
check('重试仍走守门钩子(修复不绕过守门)', toneGuard === 2, `守门钩子只跑了 ${toneGuard} 次`);
check(
  '重试时把软问题回喂给了模型',
  String(toneMsgs[1]?.[1]?.content ?? '').includes('上一条有问题'),
  '重试没有把软问题回喂给模型',
);

// ---------- 正例 3: 重试后仍不端 -> 仍返回答案(不 422), 且只重试一次 ----------
let toneCalls3 = 0;
const resStillBad = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async () => {
    toneCalls3++;
    return JSON.stringify(toneOut(REAL_ANSWER));
  },
  repair: (problems, softIssues) => ({ question: TIER_Q, chapterId: 'p1c5', repairHint: '重答' }),
});
check('重试后仍有软问题时 ok 仍为 true(不判红)', resStillBad.ok === true, `problems: ${resStillBad.problems.join(' | ')}`);
check('重试后仍有软问题时答案照常返回', resStillBad.output?.answer === REAL_ANSWER);
check('重试后仍有软问题时只重试一次', toneCalls3 === 2, `实际 ${toneCalls3} 次`);
check(
  '软问题不进 problems(不会变成 422)',
  resStillBad.problems.length === 0,
  resStillBad.problems.join(' | '),
);

// ---------- ⚠ 核心纪律: 措辞问题不判红 ----------
const toneHard = PORT_SITE_ANSWER.validate(toneOut(REAL_ANSWER), ctxTone);
check('⚠ 措辞问题不判红(validate 对它没有硬问题)', toneHard.length === 0, toneHard.join('; '));

// 反证㉕: 硬问题**仍然**判红 —— 证明软通道没有把硬通道一起放行
const toneHardReal = PORT_SITE_ANSWER.validate(toneOut('试用期最长12个月。'), ctxTone);
check('反证㉛ 通过: 硬问题仍然判红(软通道没把硬通道也放行)', toneHardReal.length > 0, toneHardReal.join('; '));

// ---------- 检出能力: 漏写禁止性结论 / 上限在前 ----------
const missingProhibition = TONE_GOOD_ANSWER.replace(/另外，不满三个月的合同不得约定试用期。/, '');
const issuesMissingPro = PORT_SITE_ANSWER.softIssues(toneOut(missingProhibition), ctxTone);
check(
  '漏写禁止性结论会被检出',
  issuesMissingPro.length > 0 && issuesMissingPro.some((x) => /禁止性结论/.test(x)),
  issuesMissingPro.join('; '),
);
const issuesOrder = PORT_SITE_ANSWER.softIssues(toneOut(REAL_ANSWER), ctxTone);
check(
  '上限式导语会被检出',
  issuesOrder.length > 0 && issuesOrder.some((x) => /上限/.test(x)),
  issuesOrder.join('; '),
);

// ---------- 误报面: 别的维度 / 具体档位, 都不该产生软问题 ----------
for (const [q, ans] of [
  ['工资多久发一次', '工资应当以货币形式按月支付给劳动者本人，每月至少发放一次。'],
  ['产假最长多少天', '产假天数按当地规定执行，具体天数需查询当地政策。'],
  ['年休假最长多少天', '年休假天数按工龄分段核算。'],
]) {
  const c = PORT_SITE_ANSWER.buildContext({ question: q });
  const issues = PORT_SITE_ANSWER.softIssues(toneOut(ans), c);
  check(`误报面: 「${q}」不产生软问题`, issues.length === 0, issues.join('; '));
}
const ctxSpecific = PORT_SITE_ANSWER.buildContext({ question: '一年期合同试用期最长多久', chapterId: 'p1c5' });
check(
  '误报面: 具体档位问题不产生软问题(答案只需给那一档)',
  PORT_SITE_ANSWER.softIssues(toneOut('一年期合同试用期最长2个月。'), ctxSpecific).length === 0,
  PORT_SITE_ANSWER.softIssues(toneOut('一年期合同试用期最长2个月。'), ctxSpecific).join('; '),
);

// =====================================================
// 12. 自修复重试的可观测性(2026-11-30)
// =====================================================
//
// ⚠⚠ 这一节守的是"能不能看出重试发生过":
//   "重试成功"和"根本没重试"在返回值上长得一模一样 —— 都是 ok=true + 有答案。
//   没有 repaired 痕迹, "软检查在生产上到底触发过没有"就只能靠猜。
//
// ⚠ 本节同时钉死两条:
//   ① repaired 必须**只在真重试时**出现(不是恒有, 否则又是一个恒绿的字段);
//   ② 硬/软问题必须分别记清楚(不然看不出是"内容错了重答"还是"措辞不到位重答")。
// =====================================================
console.log('\n=== 12. 自修复重试的可观测性 ===');

const obsProblems = checkRepairObservability(routeSrc, llmSrc);
check('重试痕迹在适配层/路由/埋点/日志/响应体都接上了', obsProblems.length === 0, obsProblems.join('; '));

const quotaOnce = checkQuotaDeductedOnce(routeSrc, llmSrc);
check('配额只在路由里扣一次(重试不额外扣)', quotaOnce.length === 0, quotaOnce.join('; '));

// ---------- 运行时: 软问题触发重试 ----------
let obsCalls = 0;
const resObsSoft = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async () => {
    obsCalls++;
    return JSON.stringify(toneOut(obsCalls === 1 ? REAL_ANSWER : TONE_GOOD_ANSWER));
  },
  repair: (problems, softIssues) => ({ question: TIER_Q, chapterId: 'p1c5', repairHint: '重答' }),
});
check('软问题触发重试时模型被调了两次', obsCalls === 2, `实际 ${obsCalls} 次`);
check('软问题触发重试时 repaired 存在', !!resObsSoft.repaired, JSON.stringify(resObsSoft.repaired));
check(
  'repaired 记的是**软问题**(措辞类, 不是硬问题)',
  resObsSoft.repaired && resObsSoft.repaired.softIssues.length > 0 && resObsSoft.repaired.problems.length === 0,
  JSON.stringify(resObsSoft.repaired),
);
check('重试后 ok 仍为 true(不判红)', resObsSoft.ok === true);

// ---------- 运行时: 硬问题触发重试 ----------
let obsCallsHard = 0;
const resObsHard = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async () => {
    obsCallsHard++;
    // 硬问题: 12 个月不在材料白名单里
    return JSON.stringify(toneOut('试用期最长12个月。'));
  },
  repair: (problems, softIssues) => ({ question: TIER_Q, chapterId: 'p1c5', repairHint: '重答' }),
});
check('硬问题触发重试时 repaired 记的是硬问题', resObsHard.repaired && resObsHard.repaired.problems.length > 0, JSON.stringify(resObsHard.repaired));
check('硬问题触发重试后仍判红(ok=false)', resObsHard.ok === false);

// ---------- 反证: 没重试时 repaired **不许**存在 ----------
const resObsNone = await runPort(PORT_SITE_ANSWER, { question: TIER_Q, chapterId: 'p1c5' }, {
  chat: async () => JSON.stringify(toneOut(TONE_GOOD_ANSWER)),
});
check(
  '反证㉜ 通过: 没有重试时 repaired 不存在(不是恒有字段)',
  resObsNone.repaired === undefined,
  JSON.stringify(resObsNone.repaired),
);

// ---------- 反证: 静态检测必须能报红 ----------
check(
  '反证㉝ 通过: 路由删掉埋点会被检出',
  checkRepairObservability(routeSrc.replace(/labour_guide_answer_repaired/g, 'some_other_event'), llmSrc).length > 0,
);
check(
  '反证㉞ 通过: 适配层不写 repaired 会被检出',
  checkRepairObservability(routeSrc, llmSrc.replace(/repaired:\s*\{\s*problems,\s*softIssues\s*\}/g, 'repaired: undefined')).length > 0,
);
check(
  '反证㉟ 通过: 路由里配额扣两次会被检出',
  // ⚠ 必须**真的多出一处调用**, 不能做等价替换(那是恒等的 no-op, 检不出任何东西)
  checkQuotaDeductedOnce(`${routeSrc}\nawait consumeAiQuota(user.id, 1);\n`, llmSrc).length > 0,
);
check(
  '反证㊀ 通过: 适配层里出现配额扣减会被检出',
  checkQuotaDeductedOnce(routeSrc, `const consumeAiQuota = 1;\n${llmSrc}`).length > 0,
);

// =====================================================
// 汇总
// =====================================================
fs.rmSync(OUT, { recursive: true, force: true });

console.log('\n════════ 汇总 ════════');
console.log(`  通过 ${pass} / 失败 ${fails.length}`);
if (fails.length) {
  console.log('\n❌ 失败项:');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
if (skipped) {
  console.log('\n⚠ 有断言未执行(缺书内原文语料) —— 这不算通过。');
  console.log('  在有内部素材层的机器上重跑本守卫才能得到完整结论。');
  process.exit(2);
}
console.log('  ✅ AI 出口边界完好');
