// =====================================================
// API 错误外泄守卫 (2026-11-19, 中风险 #9)
// =====================================================
//
// 查什么:
//   1. 被测路由的**响应体**里不许出现异常对象的 message / stack / cause,
//      也不许出现 LLM 的原始输出; 唯一的例外是平台自己定义、对外语义明确的
//      LLMUnavailableError 分支(它的 message 就是对外文案)。
//   2. 每个返回 5xx 的地方都必须留 console.error —— 内部详情只进服务端日志,
//      不进浏览器, 但也不能直接丢。
//   3. lib/llm.ts 里 LLM 供应商的原始响应体不许进 Error.message, 且必须落日志。
//
// 怎么验(真跑, 不 mock 被测对象):
//   - 路由: 真读源码做结构化扫描(不是 grep 一把梭: 会先屏蔽字符串/注释,
//     再按括号配对切出 catch / try 块, 所以嵌在字符串里的 "catch" 不会误判)。
//   - lib/llm.ts: 用项目自带的 typescript 现场转译后**真的执行**一遍,
//     只替换 fetch 这一个网络边界(返回带"机密"的 500 响应体),
//     断言机密既不进 e.message, 又确实进了 console.error。
//   - 反证: 把被测文件在**临时目录**里改回旧写法, 守卫必须报错。
//     守卫恒真 = 没守卫, 所以这一段失败即算本测试失败。
//
// 用法: node tests/unit/api-error-leak.test.cjs [ROOT]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = process.argv[2] || path.resolve(__dirname, '..', '..');

let PASS = 0;
let FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d));
};
function truthy(v, label) {
  if (v) ok(label);
  else bad(label);
}
function eq(expected, actual, label) {
  if (expected === actual) ok(`${label}  ${JSON.stringify(actual)}`);
  else bad(label, `期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
}
function section(t) {
  console.log('\n=== ' + t + ' ===');
}

// =====================================================
// 被测文件(与 #9 整改范围一一对应)
// =====================================================
const ROUTES = [
  'src/app/api/ai/chat/route.ts',
  'src/app/api/ai/chat/[id]/route.ts',
  'src/app/api/ai/chat/list/route.ts',
  'src/app/api/ai/contract-review/route.ts',
  'src/app/api/ai/contract-review/export/route.ts',
  'src/app/api/ai/contract-review/file/route.ts',
  'src/app/api/ai/contract-review/list/route.ts',
  'src/app/api/ai/interpret/route.ts',
  'src/app/api/legal/case-analysis/route.ts',
  'src/app/api/legal/documents/route.ts',
  'src/app/api/legal/documents/[id]/route.ts',
  'src/app/api/legal/templates/route.ts',
  'src/app/api/legal/templates/[slug]/route.ts',
];
const LLM = 'src/lib/llm.ts';

// 响应体里出现下面这些东西 = 内部信息外泄
const LEAK_PATTERNS = [
  {
    name: '异常 message/stack/cause 直接进响应体',
    re: /(?<![\w$.])(?:e|err|error|ex|exc|exception)\s*\??\.\s*(?:message|stack|cause)\b/,
  },
  { name: '异常对象本身进响应体', re: /:\s*(?:e|err)\s*[,}]/ },
  { name: '异常被字符串化后进响应体', re: /\bString\s*\(\s*(?:e|err)\s*\)/ },
  { name: '异常被模板插值进响应体', re: /\$\{[^}]*(?<![\w$])(?:e|err)(?![\w$])[^}]*\}/ },
  { name: 'LLM 原始输出进响应体', re: /(?<![\w$])raw(?![\w$])/ },
];

// 平台自己定义、对外语义明确的错误类: 它们的 message 就是给用户看的业务文案,
// 所以允许把 message 放进响应体。逐一核对过它们的文案来源:
//   - LLMUnavailableError (src/lib/llm.ts): message 是自撰的对外文案,
//     供应商名/账号状态在 serverDetail 里, 只进日志。
//   - FileExtractError (src/lib/file-extract.ts): message 全是用户能看懂的话
//     (文件超过 5MB / 空文档 / 扫描版 PDF / 文件为空 / 不支持的解析类型),
//     code 也是机器可读的枚举。下面还有一条静态断言盯着它的文案。
const PUBLIC_ERROR_CLASSES = ['LLMUnavailableError', 'FileExtractError'];

// =====================================================
// 源码扫描器: 屏蔽字符串/注释 → 按括号配对切块
// =====================================================

// 把字符串、模板字符串、注释、正则字面量替换成等长空格, 保证下标不变,
// 这样按括号配对切块时才不会被代码里的字符串/正则带偏。
function maskSource(src) {
  const out = new Array(src.length);
  const isRegexStart = (prev) =>
    prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev);
  let prev = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const two = src.substr(i, 2);
    if (two === '//') {
      let j = src.indexOf('\n', i);
      if (j === -1) j = src.length;
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
      continue;
    }
    if (two === '/*') {
      let j = src.indexOf('*/', i + 2);
      j = j === -1 ? src.length : j + 2;
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === ch) {
          j++;
          break;
        }
        if (ch !== '`' && src[j] === '\n') break; // 没闭合就到这里
        j++;
      }
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
      continue;
    }
    if (ch === '/' && isRegexStart(prev)) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) {
          j++;
          break;
        } else if (src[j] === '\n') break;
        j++;
      }
      while (j < src.length && /[a-z]/.test(src[j])) j++; // 正则后面的 flag
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
      continue;
    }
    out[i] = ch;
    if (!/\s/.test(ch)) prev = ch;
    i++;
  }
  return out.join('');
}

// 抓出所有 `关键字 {` 开头的块(catch / try), 返回 { start, end, body }
function extractBlocks(src, masked, keyword) {
  const blocks = [];
  const re = new RegExp('\\b' + keyword + '\\s*(?:\\([^)]*\\))?\\s*\\{', 'g');
  let m;
  while ((m = re.exec(masked)) !== null) {
    const open = masked.indexOf('{', m.index);
    let depth = 0;
    let i = open;
    for (; i < masked.length; i++) {
      if (masked[i] === '{') depth++;
      else if (masked[i] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    blocks.push({
      header: m[0],
      start: open,
      end: i,
      body: src.slice(open + 1, i),
      maskedBody: masked.slice(open + 1, i),
    });
    re.lastIndex = i;
  }
  return blocks;
}

// 抓出所有 NextResponse.json(...) 调用: 完整调用文本 + 第一个参数(响应体)
function extractJsonCalls(src, masked) {
  const calls = [];
  const re = /NextResponse\.json\s*\(/g;
  let m;
  while ((m = re.exec(masked)) !== null) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let i = open;
    for (; i < masked.length; i++) {
      if (masked[i] === '(') depth++;
      else if (masked[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const callText = src.slice(open, i + 1);
    // 第一个参数: 括号配对到第一个顶层逗号
    const inner = src.slice(open + 1, i);
    const innerMasked = masked.slice(open + 1, i);
    let d = 0;
    let cut = innerMasked.length;
    for (let k = 0; k < innerMasked.length; k++) {
      const c = innerMasked[k];
      if (c === '(' || c === '[' || c === '{') d++;
      else if (c === ')' || c === ']' || c === '}') d--;
      else if (c === ',' && d === 0) {
        cut = k;
        break;
      }
    }
    calls.push({
      start: open,
      end: i,
      callText,
      payload: inner.slice(0, cut),
      status5xx: /status:\s*5\d\d/.test(callText),
    });
    re.lastIndex = i;
  }
  return calls;
}

// 这段响应体是不是「平台自己定义、对外语义明确」的错误类分支?
// 判据: 响应体所在的最内层 { } 块的表头里写着 instanceof <公开错误类>。
function isBlessed(header) {
  return PUBLIC_ERROR_CLASSES.some((cls) => new RegExp('instanceof\\s+' + cls + '\\b').test(header));
}

// 括号配对表: openIndex -> closeIndex
function buildBraceMap(masked) {
  const stack = [];
  const closeOf = new Map();
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === '{') stack.push(i);
    else if (masked[i] === '}') {
      const o = stack.pop();
      if (o !== undefined) closeOf.set(o, i);
    }
  }
  return closeOf;
}

// 位置 pos 落在哪个最内层 { } 块里(没有则 -1)
function innermostBlock(closeOf, pos) {
  let best = -1;
  for (const [o, c] of closeOf) {
    if (o < pos && c > pos && o > best) best = o;
  }
  return best;
}

// 块头: 从上一个语句结束符(; { })到本块的 '{' 之间
function blockHeader(masked, open) {
  let s = open - 1;
  while (s >= 0 && !/[;{}]/.test(masked[s])) s--;
  return masked.slice(s + 1, open);
}

// 从块起点到 pos 之间的文本, 但**抹掉中途已经闭合的嵌套块**
// (那些属于别的分支, 不能拿来给本分支的 console.error 记账)
function branchText(src, closeOf, blockOpen, pos) {
  const nested = [...closeOf.entries()]
    .filter(([o, c]) => o > blockOpen && o < pos && c < pos)
    .sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = blockOpen;
  for (const [o, c] of nested) {
    if (o < cursor) continue;
    out += src.slice(cursor, o);
    cursor = c + 1;
  }
  out += src.slice(cursor, pos);
  return out;
}

// 扫描一个根目录下的被测文件, 返回违规清单
function scanRoutes(root, rels) {
  const violations = [];
  const stats = { files: 0, catches: 0, calls: 0, serverCatch: 0 };
  for (const rel of rels) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      violations.push({ file: rel, kind: 'missing', detail: '文件不存在' });
      continue;
    }
    const src = fs.readFileSync(abs, 'utf8');
    const masked = maskSource(src);
    const closeOf = buildBraceMap(masked);
    const catchBlocks = extractBlocks(src, masked, 'catch');
    const calls = extractJsonCalls(src, masked);
    stats.files++;
    stats.catches += catchBlocks.length;
    stats.calls += calls.length;

    for (const call of calls) {
      const blockOpen = innermostBlock(closeOf, call.start);
      const header = blockOpen >= 0 ? blockHeader(masked, blockOpen) : '';

      // 断言 1: 响应体里不许出现内部信息
      for (const p of LEAK_PATTERNS) {
        if (!p.re.test(call.payload)) continue;
        if (isBlessed(header)) continue; // 公开错误类分支: message 本就是对外文案
        violations.push({
          file: rel,
          kind: 'leak',
          detail: `${p.name} → ${call.payload.replace(/\s+/g, ' ').trim().slice(0, 120)}`,
        });
      }

      // 断言 2: 5xx 响应必须在自己的分支里留 console.error(内部详情只进服务端日志)
      if (!call.status5xx) continue;
      if (blockOpen < 0) {
        violations.push({
          file: rel,
          kind: 'no-log',
          detail: '5xx 响应不在任何块里, 无法保证错误落日志',
        });
        continue;
      }
      const branch = branchText(src, closeOf, blockOpen, call.start);
      if (!/console\.error\s*\(/.test(branch)) {
        violations.push({
          file: rel,
          kind: 'no-log',
          detail: `5xx 响应对应的分支里没有 console.error (表头: ${header.trim() || '无'})`,
        });
      }
      const inCatch = catchBlocks.find((b) => call.start > b.start && call.start < b.end);
      if (inCatch) stats.serverCatch++;
    }
  }
  return { violations, stats };
}

// =====================================================
// 1. 扫描真实源码
// =====================================================
(async () => {
  section('路由源码扫描: 响应体不许带内部异常信息');
  const scan = scanRoutes(ROOT, ROUTES);
  eq(0, scan.violations.length, `扫描 ${scan.stats.files} 个路由 / ${scan.stats.catches} 个 catch 块, 0 条违规`);
  for (const v of scan.violations) {
    bad(`${v.file} [${v.kind}] ${v.detail}`);
  }
  truthy(scan.stats.files === ROUTES.length, `被测文件全部读到 (${scan.stats.files}/${ROUTES.length})`);
  truthy(scan.stats.catches > 0, `扫到 ${scan.stats.catches} 个 catch 块(扫描器不是空跑)`);
  truthy(scan.stats.serverCatch > 0, `其中 ${scan.stats.serverCatch} 处是服务端异常分支`);

  section('每个被测路由都有服务端异常兜底 + console.error');
  for (const rel of ROUTES) {
    const one = scanRoutes(ROOT, [rel]);
    const leaks = one.violations.filter((v) => v.kind === 'leak');
    const noLog = one.violations.filter((v) => v.kind === 'no-log');
    truthy(
      leaks.length === 0 && noLog.length === 0,
      `${rel}: ${one.stats.serverCatch} 处服务端异常分支, 响应体无内部信息且都有 console.error`,
    );
  }

  section('lib/llm.ts: 供应商原始响应体不进 Error.message, 但必须落日志');
  const llmSrc = fs.readFileSync(path.join(ROOT, LLM), 'utf8');
  const llmMasked = maskSource(llmSrc);
  // 找所有 throw new Error(...) / throw new LLMUnavailableError(...) 的实参
  const throwRe = /throw\s+new\s+(?:Error|LLMUnavailableError)\s*\(/g;
  let tm;
  let rawInThrow = 0;
  while ((tm = throwRe.exec(llmMasked)) !== null) {
    const open = llmMasked.indexOf('(', tm.index);
    let depth = 0;
    let i = open;
    for (; i < llmMasked.length; i++) {
      if (llmMasked[i] === '(') depth++;
      else if (llmMasked[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const args = llmSrc.slice(open + 1, i);
    if (/errText|errBody|res\.text\(\)/.test(args)) {
      rawInThrow++;
      bad(`${LLM}: 供应商原始响应体被塞进了 throw 的实参`, args.replace(/\s+/g, ' ').slice(0, 120));
    }
  }
  eq(0, rawInThrow, '没有任何 throw 把供应商原始响应体写进异常参数');
  truthy(
    /console\.error\([^)]*errText/.test(llmSrc),
    '供应商原始响应体有 console.error 落日志(详情不丢)',
  );
  truthy(
    /class\s+LLMUnavailableError[\s\S]*serverDetail/.test(llmSrc),
    'LLMUnavailableError 把「对外文案」与「服务端详情」分成两个字段',
  );

  // FileExtractError 的 message 会被 /api/ai/contract-review/file 直接回给浏览器,
  // 所以它的文案必须真的是给用户看的话(不是异常原文)。
  section('FileExtractError 的文案确实是给用户看的');
  const fePath = path.join(ROOT, 'src/lib/file-extract.ts');
  const feSrc = fs.readFileSync(fePath, 'utf8');
  const feMasked = maskSource(feSrc);
  const feRe = /new\s+FileExtractError\s*\(/g;
  let fm;
  let feCount = 0;
  let feBad = 0;
  while ((fm = feRe.exec(feMasked)) !== null) {
    const open = feMasked.indexOf('(', fm.index);
    let depth = 0;
    let i = open;
    for (; i < feMasked.length; i++) {
      if (feMasked[i] === '(') depth++;
      else if (feMasked[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const args = feSrc.slice(open + 1, i);
    const argsMasked = feMasked.slice(open + 1, i);
    feCount++;
    // 实参必须全是字面量(遮罩后只剩引号/逗号/空格; 模板里的插值也被遮掉了)
    if (!/^[\s'",]*$/.test(argsMasked)) {
      feBad++;
      bad('src/lib/file-extract.ts: FileExtractError 的实参不是纯文案字面量', args.replace(/\s+/g, ' ').slice(0, 100));
      continue;
    }
    // 文案本身不能混进路径/异常原文这类内部信息
    if (/[A-Za-z]:\\|\/usr\/|\/home\/|\/tmp\/|stack|\bError\b|undefined|NaN/.test(args)) {
      feBad++;
      bad('src/lib/file-extract.ts: FileExtractError 的文案里混进了内部信息', args.replace(/\s+/g, ' ').slice(0, 100));
    }
    // 模板插值里也不许塞异常信息
    for (const m of args.matchAll(/\$\{([^}]*)\}/g)) {
      if (/message|stack|cause|\berr\b|\be\b|path|dir/i.test(m[1])) {
        feBad++;
        bad('src/lib/file-extract.ts: FileExtractError 的插值里混进了内部信息', m[1].trim().slice(0, 80));
      }
    }
  }
  truthy(feCount >= 5, `file-extract.ts 里找到 ${feCount} 处 FileExtractError 抛点`);
  eq(0, feBad, 'FileExtractError 的文案没有路径/异常原文等内部信息');

  // =====================================================
  // 2. 真跑 lib/llm.ts: 机密既不进 message, 又确实进了日志
  // =====================================================
  section('lib/llm.ts 真跑: 原始响应体不进异常 message');
  const ts = require(path.join(ROOT, 'node_modules', 'typescript'));
  /**
   * ⚠⚠ 2026-12-09 第三十九版: llm.ts 现在 import 了 './outbound-pii-guard',
   *   而 outbound-pii-guard 又 import 了 './pii-mask' ——
   *   只转译 llm.ts 一个文件的话, 运行时 require 会 MODULE_NOT_FOUND。
   *   所以这里把**三个文件都转译**, 并用一个假 require 把相对路径解析到它们。
   */
  const transpile = (rel) => {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: rel,
    }).outputText;
  };
  const compiled = transpile('src/lib/llm.ts');
  const compiledGuard = transpile('src/lib/outbound-pii-guard.ts');
  const compiledMask = transpile('src/lib/pii-mask.ts');

  const SECRET =
    'DATABASE_URL=postgres://sa:secretpwd@10.0.0.9:5432/compliance prompt: 身份证110101199003078888';
  const savedEnv = {
    LLM_PROVIDER: process.env.LLM_PROVIDER,
    GLM_API_KEY: process.env.GLM_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  };
  function loadLlm(fetchImpl, logSink) {
    const mod = { exports: {} };
    const fakeConsole = {
      error: (...args) => logSink.push(args),
      warn: (...args) => logSink.push(args),
      log: (...args) => logSink.push(args),
    };
    // 假 require: 把 llm.ts 的相对依赖解析到同一次转译出来的模块上
    const evalModule = (code) => {
      const m = { exports: {} };
      // eslint-disable-next-line no-new-func
      const fn = new Function('exports', 'require', 'module', 'process', 'fetch', 'console', code);
      fn(m.exports, fakeRequire, m, process, fetchImpl, fakeConsole);
      return m.exports;
    };
    const fakeRequire = (id) => {
      if (id === './outbound-pii-guard') return evalModule(compiledGuard);
      if (id === './pii-mask') return evalModule(compiledMask);
      return require(id);
    };
    // eslint-disable-next-line no-new-func
    const fn = new Function('exports', 'require', 'module', 'process', 'fetch', 'console', compiled);
    fn(mod.exports, fakeRequire, mod, process, fetchImpl, fakeConsole);
    return mod.exports;
  }
  const resp = (status) => ({
    ok: false,
    status,
    text: async () => SECRET,
    json: async () => ({}),
  });

  try {
    // (a) 供应商 500: 原始响应体里带着连接串和 prompt
    process.env.LLM_PROVIDER = 'glm';
    process.env.GLM_API_KEY = 'unit-test-key-not-real';
    let logs = [];
    const llm = loadLlm(async () => resp(500), logs);
    let err = null;
    try {
      await llm.chat([{ role: 'user', content: '测试' }], { channel: 'ai-chat' });
    } catch (e) {
      err = e;
    }
    truthy(!!err, '供应商 500 时 chat() 抛错');
    truthy(!!err && !err.message.includes(SECRET), '错误 message 里没有供应商原始响应体');
    truthy(
      !!err && !err.message.includes('secretpwd') && !err.message.includes('110101199003078888'),
      '错误 message 里没有连接串口令与 prompt 里的身份证号',
    );
    truthy(
      logs.some((l) => l.map(String).join(' ').includes('secretpwd')),
      '供应商原始响应体确实进了 console.error(详情没丢)',
    );

    // (b) 供应商 401: 对外文案不能带账号状态与供应商名
    logs = [];
    const llm2 = loadLlm(async () => resp(401), logs);
    err = null;
    try {
      await llm2.chat([{ role: 'user', content: '测试' }], { channel: 'ai-chat' });
    } catch (e) {
      err = e;
    }
    truthy(!!err && err instanceof llm2.LLMUnavailableError, '401 抛的是 LLMUnavailableError');
    truthy(!!err && !err.message.includes(SECRET), '401 的对外文案里没有原始响应体');
    truthy(
      !!err && !/api\s*key|余额/i.test(err.message),
      '401 的对外文案里没有「key 无效/余额不足」这类账号状态',
    );
    truthy(
      !!err && !/glm|deepseek/i.test(err.message),
      '401 的对外文案里没有供应商名',
    );
    truthy(
      !!err && /401/.test(err.serverDetail || ''),
      '账号状态留在 serverDetail 里(只进日志)',
    );

    // (c) 供应商 429
    logs = [];
    const llm3 = loadLlm(async () => resp(429), logs);
    err = null;
    try {
      await llm3.chat([{ role: 'user', content: '测试' }], { channel: 'ai-chat' });
    } catch (e) {
      err = e;
    }
    truthy(!!err && err instanceof llm3.LLMUnavailableError, '429 抛的是 LLMUnavailableError');
    truthy(
      !!err && !/api\s*key|余额|glm|deepseek/i.test(err.message),
      '429 的对外文案里没有账号状态与供应商名',
    );

    // (d) 不支持图像: 对外要说「不支持图片」, 不能说「切换到 GLM」
    process.env.LLM_PROVIDER = 'deepseek';
    process.env.DEEPSEEK_API_KEY = 'unit-test-key-not-real';
    logs = [];
    const llm4 = loadLlm(async () => resp(200), logs);
    err = null;
    try {
      await llm4.chatWithImage('识别这张图', 'BASE64', 'image/png', { channel: 'ai-contract-review-file' });
    } catch (e) {
      err = e;
    }
    truthy(!!err && err instanceof llm4.LLMUnavailableError, '无视觉模型时抛 LLMUnavailableError');
    truthy(!!err && !/deepseek|glm/i.test(err.message), '「不支持图片」的对外文案里没有供应商名');
    truthy(
      !!err && /图片/.test(err.message),
      '「不支持图片」的对外文案说的是用户能听懂的事',
    );
  } finally {
    for (const k of Object.keys(savedEnv)) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }

  // =====================================================
  // 3. 反证: 把文件改回旧写法, 守卫必须报错(在临时目录里改, 不碰仓库)
  // =====================================================
  section('反证: 把文件改回旧写法, 守卫必须报错');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zq-errleak-'));
  try {
    for (const rel of ROUTES) {
      const dst = path.join(tmpRoot, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), dst);
    }

    const target = 'src/app/api/ai/chat/route.ts';
    const cur = fs.readFileSync(path.join(tmpRoot, target), 'utf8');

    // (a) 拿一段"旧写法".fixture 过一遍 —— 守卫必须报错(与当前源码形状无关)
    const legacy = [
      "// 旧写法(反证用): 这段代码还在, 守卫就必须报错",
      "import { NextResponse } from 'next/server';",
      "export async function POST() {",
      "  try {",
      "    return NextResponse.json({ ok: true });",
      "  } catch (e) {",
      "    console.error('legacy error', e);",
      "    return NextResponse.json(",
      "      { error: e instanceof Error ? e.message : 'AI 调用失败' },",
      "      { status: 500 },",
      "    );",
      "  }",
      "}",
      "",
    ].join('\n');
    fs.mkdirSync(path.join(tmpRoot, 'src/app/api/ai/legacy-fixture'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'src/app/api/ai/legacy-fixture/route.ts'), legacy, 'utf8');
    const legacyScan = scanRoutes(tmpRoot, ['src/app/api/ai/legacy-fixture/route.ts']);
    const legacyLeaks = legacyScan.violations.filter((v) => v.kind === 'leak');
    truthy(legacyLeaks.length > 0, `旧写法 fixture 被守卫抓到 (${legacyLeaks.length} 条 leak 违规)`);

    // (b) 把真实文件里的响应体改回旧写法(e.message 回吐) —— 守卫必须报错
    const curMasked = maskSource(cur);
    const curCalls = extractJsonCalls(cur, curMasked).filter(
      (c) => /^\{\s*error:\s*'[^']*'\s*\}$/.test(c.payload),
    );
    const pick = curCalls.find((c) => c.status5xx) || curCalls[0];
    truthy(!!pick, '反证变异生效: 在真实文件里找到了可改写的响应体');
    if (pick) {
      const payloadStart = pick.start + 1;
      const leakAgain =
        cur.slice(0, payloadStart) +
        "{ error: e instanceof Error ? e.message : 'AI 调用失败' }" +
        cur.slice(payloadStart + pick.payload.length);
      truthy(leakAgain !== cur, '反证变异生效: 旧写法(e.message 回吐)已写进临时副本');
      fs.writeFileSync(path.join(tmpRoot, target), leakAgain, 'utf8');
      const mutated = scanRoutes(tmpRoot, ROUTES);
      const hits = mutated.violations.filter((v) => v.file === target && v.kind === 'leak');
      truthy(hits.length > 0, `改回旧写法后守卫报错 (${hits.length} 条 leak 违规)`);
      if (hits.length > 0) {
        console.log('        ' + hits[0].detail);
      }
    }

    // (c) 把 console.error 删掉 —— 断言 2 也必须会响
    fs.writeFileSync(path.join(tmpRoot, target), cur, 'utf8');
    const noLog = cur.replace(/console\.error\('ai chat error', e\);/, '');
    truthy(noLog !== cur, '反证变异生效: console.error 已从临时副本删掉');
    if (noLog !== cur) {
      fs.writeFileSync(path.join(tmpRoot, target), noLog, 'utf8');
      const mutated = scanRoutes(tmpRoot, ROUTES);
      const hits = mutated.violations.filter((v) => v.file === target && v.kind === 'no-log');
      truthy(hits.length > 0, `删掉 console.error 后守卫报错 (${hits.length} 条 no-log 违规)`);
    }

    // (d) 旧版 LLM 原始输出回吐(502 那条)也必须被抓到
    fs.writeFileSync(path.join(tmpRoot, target), cur, 'utf8');
    const crPath = 'src/app/api/ai/contract-review/route.ts';
    const cr = fs.readFileSync(path.join(tmpRoot, crPath), 'utf8');
    const rawAgain = cr.replace(
      /\{\s*error:\s*'AI 输出无法解析, 请稍后重试'\s*\}/,
      "{ error: 'AI 输出无法解析为 JSON', raw }",
    );
    truthy(rawAgain !== cr, '反证变异生效: LLM 原始输出(raw)已写回临时副本');
    if (rawAgain !== cr) {
      fs.writeFileSync(path.join(tmpRoot, crPath), rawAgain, 'utf8');
      const mutated = scanRoutes(tmpRoot, ROUTES);
      const hits = mutated.violations.filter((v) => v.file === crPath && v.kind === 'leak');
      truthy(hits.length > 0, `LLM 原始输出回吐时守卫报错 (${hits.length} 条 leak 违规)`);
    }

    // (e) 守卫本身不能恒真: 拿一份完全合规的源码过一遍, 必须 0 违规
    for (const rel of ROUTES) {
      fs.copyFileSync(path.join(ROOT, rel), path.join(tmpRoot, rel));
    }
    fs.rmSync(path.join(tmpRoot, 'src/app/api/ai/legacy-fixture'), { recursive: true, force: true });
    const cleanScan = scanRoutes(tmpRoot, ROUTES);
    eq(
      0,
      cleanScan.violations.length,
      `守卫对合规源码不误报 (${cleanScan.stats.files} 个文件 / ${cleanScan.stats.calls} 个响应体)`,
    );
    truthy(cleanScan.stats.calls > 0, '合规源码里确实扫到了响应体(不是空文件凑数)');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
