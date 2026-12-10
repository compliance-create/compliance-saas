#!/usr/bin/env node
// =====================================================
// 出站个人信息守卫 + 凭据明文守卫 (2026-12-09 · 第三十九版)
// =====================================================
// 守什么:
//   第三十八版之前, 所有 AI 链路都走 src/lib/llm.ts 直连智谱, **没有任何出站检查**。
//   客户数据一旦发出去就收不回来 —— 这是整个平台最不可逆的边界, 却一直没有守卫。
//   唯一存在的「出口守卫」(content/labour-guide/ai/outbound-guard.ts) 守的是**版权**,
//   跟个人信息无关, 而且只挂在 labour-guide 一条链路上。
//
//   这个守卫守四件事:
//     ① 出站分级真的生效: strict 链路的请求体里**不许**再出现形态级个人信息
//        (判据落在**真正发给第三方的 body** 上, 用假 fetch 抓包, 不是 grep 源码);
//     ② documented 链路**确实**按业务必需发原文(分级不能把业务打死);
//     ③ 未登记的出站通道 fail-closed(不许在无策略状态下出境);
//     ④ 凭据明文: demo 口令不许出现在 public 仓库的文档/环境变量模板里,
//        且部署脚本必须在 seed 之后 unset(否则会进 PM2 dump, 权限 644)。
//
// ⚠ 反证纪律:
//   · 每条判据都配一条「改坏 → 必须报红」的反证
//   · 反证必须**编译后真跑**: 编译失败**不算**反证成立(那只证明变异把代码改坏了)
//   · 变异必须**真的生效**(改前改后字符串相同 → 直接判反证无效)
//   · 恒绿的守卫等于没有守卫; 恒红的判据等于没有判据
//
// 用法: node tests/unit/outbound-pii-guard.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return path.resolve(c);
  }
  return path.resolve(__dirname, '..', '..');
})();
// ⚠ 编译产物必须放在**仓库里**(node_modules/.cache/…), 不能放系统临时目录 ——
//   临时目录没有 node_modules, require 会 MODULE_NOT_FOUND。
const WORK = path.join(ROOT, 'node_modules', '.cache', 'zq-outbound-guard-' + process.pid);

let passed = 0;
let failed = 0;
const failures = [];
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  failures.push(name);
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function assert(cond, name, detail) {
  if (cond) ok(name);
  else bad(name, detail);
  return cond;
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
function readSrc(rel, base) {
  const p = path.join(base || ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf8');
}

// 历史明文口令字面量 —— 仓库里一律不许再出现
// ⚠ 只写口令、不写邮箱也算泄露(只写「口令」那一半), 所以按**口令本身**判,
//   不用「邮箱 / 口令」整体匹配 —— 那会漏掉只写一半的情况。
//
// ⚠⚠ 这些字面量用 base64 存放、运行时解码, **不是**为了藏拙, 是因为:
//   本仓库是 **public** 的 —— 直接写明文, 等于把这些口令「曾经是真实凭据」
//   这件事连同它们本身一起公开, 而每个新包的检查还在等这个列表。
//   守卫真正需要的是「能匹配出这些串」, 不需要人眼看得懂。
//   ⚠ 别把它们「顺手」改回明文: 改回来就会被推送前检查判红(本文件在白名单里,
//     但白名单是给「弱口令黑名单」用的, 不是给真凭据用的)。
const FORBIDDEN_LITERALS_B64 = [
  'd3VLQEFUbnNha01Z', // 历史 demo 口令的一段
  'RGVtb1Bhc3MyMDI2', // 历史种子弱口令
  'ZGV2LW9ubHktc2VjcmV0LWRvLW5vdC11c2UtaW4tcHJvZHVjdGlvbg==', // dev 占位 secret
  'ZGVtbzEyMzQ=', // 历史弱口令示例(demo)
  'YWRtaW4xMjM0', // 历史弱口令示例(admin)
];
const FORBIDDEN_LITERALS = FORBIDDEN_LITERALS_B64.map((s) =>
  Buffer.from(s, 'base64').toString('utf8'),
);
/** 按名字取一个字面量(测试夹具里要注入真实字符串时用) */
function lit(i) {
  return FORBIDDEN_LITERALS[i];
}

// 扫描范围: **仓库里所有会随交付包出去的文本文件**。
// ⚠ 为什么不止扫 docs/: 交付包(make-zip)只排除了 tests/、_work/、node_modules 等,
//   **根目录的 AGENTS.md 也在包里**(它只是不进 git)。第一版只扫 docs/ + README.md,
//   结果 AGENTS.md 里的历史 demo 口令原样跟着每一个 zip 上传到服务器 ——
//   「git 里没有」不等于「包里没有」。扫描范围必须对齐**交付包**。
const SCAN_EXT = /\.(md|html|txt|sh|cjs|js|json|yml|yaml|env|example)$/i;
const SCAN_SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.cache', 'coverage', 'storage']);
// 白名单: 这些文件里出现弱口令是**故意的**, 不是泄露
const SCAN_ALLOW = [
  // 弱口令黑名单本身(src/lib/password-policy.ts 就是用来拒绝这些口令的)
  'src/lib/password-policy.ts',
  // ⚠ 本守卫自己**刻意不在白名单里**: 它曾经是, 于是「把明文写回守卫文件」
  //   这件事被白名单遮住了 → 白名单成了藏污纳垢的地方。
  //   现在守卫的字面量用 base64 存放, 文件里根本没有明文 → 不需要白名单,
  //   而且这样一来「谁往守卫里塞真口令」会被自己判红。
];
// 打包端(make-zip)已经排除的文件 —— 它们**不进交付包**, 不算泄露面。
// ⚠ .env 是本地开发用的 dev 占位配置(含 dev secret 占位符), 且 gitignore + 打包排除。
const SCAN_SKIP_FILES = new Set(['.env', 'wechat-seed.env']);

/**
 * 扫描某个目录下的文本文件, 返回命中的明文凭据列表。
 * 抽成函数是为了让反证能对「改坏的副本」再跑一遍 —— 否则判据⑤ 没法被反证。
 */
function scanForbiddenDocs(rootDir) {
  const docFiles = [];
  const allow = new Set(SCAN_ALLOW);
  const collectDocs = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SCAN_SKIP_DIRS.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        collectDocs(p);
        continue;
      }
      if (!SCAN_EXT.test(e.name)) continue;
      if (SCAN_SKIP_FILES.has(e.name)) continue;
      const rel = path.relative(rootDir, p).split(path.sep).join('/');
      if (allow.has(rel)) continue;
      docFiles.push(p);
    }
  };
  collectDocs(rootDir);

  const leaked = [];
  for (const f of docFiles) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const lit of FORBIDDEN_LITERALS) {
      if (txt.includes(lit)) leaked.push(path.basename(f) + ' :: ' + lit);
    }
  }
  return leaked;
}

/** 剥注释后再判定(否则注释里的示例会误判成「真在用」) */
function stripComments(src) {
  return String(src ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

// ============================================================
// 0. 规格常量(拍板表 —— 单一事实源在本文件, 不在业务代码里)
// ============================================================

/** 必须走 strict 的通道: 业务上不需要个人信息, 守卫应当先脱敏再发 */
const EXPECTED_STRICT = [
  'ai-chat',
  'ai-interpret',
  'ai-report-summary',
  'ai-labour-guide',
  'ai-embeddings',
];

/** 必须走 documented 的通道: 业务必需原文(脱敏等于做不了这功能) */
const EXPECTED_DOCUMENTED = [
  'ai-contract-review',
  'ai-contract-review-file',
  'legal-generate',
  'legal-case-analysis',
  'legal-yaosu-import',
];

/** 参与静态扫描的源文件(出站相关) */
const STAGED_FILES = [
  'src/lib/pii-mask.ts',
  'src/lib/outbound-pii-guard.ts',
  'src/lib/llm.ts',
  'src/lib/embeddings.ts',
  'src/lib/legal-engine.ts',
  'src/lib/legal-corpus.ts',
  'src/app/api/ai/chat/route.ts',
  'src/app/api/ai/interpret/route.ts',
  'src/app/api/ai/report-summary/route.ts',
  'src/app/api/ai/contract-review/route.ts',
  'src/app/api/ai/contract-review/file/route.ts',
  'src/app/api/legal/yaosu/import/route.ts',
  'src/app/api/labour-guide/answer/route.ts',
  'content/labour-guide/ai/adapters/llm.ts',
];

/** 需要编译的三个文件(llm.ts 是唯一的 HTTP 出站点) */
const COMPILE_FILES = ['src/lib/pii-mask.ts', 'src/lib/outbound-pii-guard.ts', 'src/lib/llm.ts'];

/** 测试用的形态级个人信息(纯编造, 与任何真实号码无关) */
const FAKE_ID = '11010519491231002X';
const FAKE_PHONE = '13900001234';

// ============================================================
// 1. 编译工具
// ============================================================
console.log('▶ 1 编译: 编译真实的 TS 以便真跑');

const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/**
 * 把源文件复制到 stage 目录(可变异), 再编译。
 * @returns { dir, outDir, libDir }
 */
function stageAndCompile(tag, mutate) {
  const stageDir = path.join(WORK, tag, 'stage');
  const outDir = path.join(WORK, tag, 'out');
  rmrf(path.join(WORK, tag));
  for (const f of STAGED_FILES) {
    const src = path.join(ROOT, f);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(stageDir, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  if (mutate) mutate(stageDir);

  const cfgPath = path.join(WORK, tag, 'tsconfig.json');
  const sl = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        compilerOptions: {
          outDir,
          rootDir: stageDir,
          module: 'commonjs',
          target: 'es2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          esModuleInterop: true,
          skipLibCheck: true,
          strict: false,
          noEmitOnError: false,
          types: ['node'],
        },
        include: COMPILE_FILES.map((f) => sl(path.join(stageDir, f))),
      },
      null,
      2,
    ),
    'utf8',
  );
  try {
    execFileSync(process.execPath, [TSC, '-p', cfgPath], { cwd: ROOT, stdio: 'pipe' });
  } catch (e) {
    const libDir = path.join(outDir, 'src', 'lib');
    if (!fs.existsSync(path.join(libDir, 'llm.js'))) {
      throw new Error(
        '编译没产出 llm.js: ' +
          (e && e.stdout ? e.stdout.toString().slice(0, 400) : String(e)),
      );
    }
  }
  const libDir = path.join(outDir, 'src', 'lib');
  if (!fs.existsSync(path.join(libDir, 'llm.js'))) {
    throw new Error('编译产物里没有 llm.js —— 判据无法真跑');
  }
  return { dir: stageDir, outDir, libDir };
}

/** 加载编译后的 llm(必须在设置好 env 之后) */
function loadLlm(libDir) {
  for (const k of ['llm.js', 'outbound-pii-guard.js', 'pii-mask.js']) {
    const p = path.join(libDir, k);
    if (fs.existsSync(p)) delete require.cache[require.resolve(p)];
  }
  return require(path.join(libDir, 'llm.js'));
}

/** 假 fetch: 抓下真正发出去的 body */
function withCapture(fn) {
  const captured = [];
  const orig = global.fetch;
  global.fetch = async (url, init) => {
    captured.push({ url: String(url), body: String((init && init.body) || '') });
    return {
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({ choices: [{ message: { content: 'ok' } }] }),
    };
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      global.fetch = orig;
    })
    .then((v) => ({ v, captured }));
}

const ENV_KEYS = ['GLM_API_KEY', 'LLM_PROVIDER', 'LLM_DATA_RETENTION_MODE', 'LLM_TIMEOUT_MS'];
const SAVED_ENV = {};
for (const k of ENV_KEYS) SAVED_ENV[k] = process.env[k];
process.env.GLM_API_KEY = 'test-key-abcdefghijklmnopqrstuvwxyz-0123456789';
process.env.LLM_PROVIDER = 'glm';
function restoreEnv() {
  for (const k of ENV_KEYS) {
    if (SAVED_ENV[k] === undefined) delete process.env[k];
    else process.env[k] = SAVED_ENV[k];
  }
}

// ============================================================
// 2. 判据 ① ② ③ —— 真跑, 判据落在真正发出的 body 上
// ============================================================
console.log('▶ 2 出站分级: 真跑一次, 抓真正发出去的 body');

const base = stageAndCompile('base');
const llm = loadLlm(base.libDir);

(async () => {
  // ---- ① strict 链路: 请求体里不许再有形态级个人信息 ----
  {
    const { captured } = await withCapture(() =>
      llm.chat(
        [
          { role: 'system', content: '你是合规助手' },
          { role: 'user', content: `我老板的身份证号是 ${FAKE_ID}, 这种情况合法吗?` },
        ],
        { channel: 'ai-chat', maxTokens: 64 },
      ),
    );
    const body = captured[0] ? captured[0].body : '';
    assert(captured.length === 1, '① strict 链路确实发出了请求', `发出 ${captured.length} 次`);
    assert(
      !body.includes(FAKE_ID),
      '① strict 链路(strict/ai-chat)的请求体里没有身份证号',
      '请求体里仍然带着明文身份证号 —— 个人信息出境了',
    );
    assert(
      !body.includes(FAKE_PHONE),
      '① strict 链路(strict/ai-chat)的请求体里没有手机号',
    );
    assert(
      body.includes('证件号'),
      '① strict 链路把个人信息换成了占位符(而不是悄悄删掉)',
      '占位符没出现 —— 用户可能看到「信息缺失」',
    );
  }

  // ---- ② documented 链路: 业务必需原文, 必须照发(分级不能把业务打死) ----
  {
    const { captured } = await withCapture(() =>
      llm.chat(
        [{ role: 'user', content: `合同条款: 乙方身份证号 ${FAKE_ID}, 合同金额 100 万元。` }],
        { channel: 'ai-contract-review', maxTokens: 64 },
      ),
    );
    const body = captured[0] ? captured[0].body : '';
    assert(
      body.includes(FAKE_ID),
      '② documented 链路(ai-contract-review)按业务必需照发原文',
      '原文被脱敏了 —— 合同审阅就做不了',
    );
  }

  // ---- ③ 未登记的通道: fail-closed ----
  {
    let threw = null;
    try {
      await withCapture(() =>
        llm.chat([{ role: 'user', content: 'x' }], { channel: 'not-registered-channel' }),
      );
    } catch (e) {
      threw = e;
    }
    assert(
      !!threw && /未登记的出站通道/.test(String(threw.message)),
      '③ 未登记的出站通道被拒绝(fail-closed)',
      threw ? '抛出的错不是通道未登记: ' + threw.message : '居然放行了',
    );
  }

  // ---- ③b 第三方留存模式: platform-default 时必须告警 ----
  {
    const origWarn = console.warn;
    const logs = [];
    console.warn = (...a) => logs.push(a.join(' '));
    process.env.LLM_DATA_RETENTION_MODE = 'platform-default';
    await withCapture(() =>
      llm.chat([{ role: 'user', content: `我的手机号 ${FAKE_PHONE}` }], {
        channel: 'ai-chat',
        maxTokens: 64,
      }),
    );
    console.warn = origWarn;
    assert(
      logs.some((l) => l.includes('留存')),
      '③b 留存模式=platform-default 且外发含个人信息时有告警',
      '没有告警 —— 运维看不到「第三方可能留存」这件事',
    );

    const logs2 = [];
    console.warn = (...a) => logs2.push(a.join(' '));
    process.env.LLM_DATA_RETENTION_MODE = 'no-retention';
    await withCapture(() =>
      llm.chat([{ role: 'user', content: `我的手机号 ${FAKE_PHONE}` }], {
        channel: 'ai-chat',
        maxTokens: 64,
      }),
    );
    console.warn = origWarn;
    assert(
      !logs2.some((l) => l.includes('留存')),
      '③b 留存模式=no-retention 时不再重复告警',
      '仍然在告警 —— 说明状态没被读进去',
    );
  }

  // ---- ③c documented 链路也要告警(它才是真的把身份标识发出去的那一批) ----
  {
    const origWarn = console.warn;
    const logs = [];
    console.warn = (...a) => logs.push(a.join(' '));
    process.env.LLM_DATA_RETENTION_MODE = 'platform-default';
    await withCapture(() =>
      llm.chat([{ role: 'user', content: `合同乙方身份证号 ${FAKE_ID}` }], {
        channel: 'ai-contract-review',
        maxTokens: 64,
      }),
    );
    console.warn = origWarn;
    assert(
      logs.some((l) => l.includes('留存')),
      '③c documented 链路外发含个人信息时同样有留存告警',
      'documented 链路把身份标识原样发出去, 风险比 strict 更高, 却没告警',
    );

    const logs2 = [];
    console.warn = (...a) => logs2.push(a.join(' '));
    process.env.LLM_DATA_RETENTION_MODE = 'no-retention';
    await withCapture(() =>
      llm.chat([{ role: 'user', content: `合同乙方身份证号 ${FAKE_ID}` }], {
        channel: 'ai-contract-review',
        maxTokens: 64,
      }),
    );
    console.warn = origWarn;
    assert(
      !logs2.some((l) => l.includes('留存')),
      '③c documented 链路在 no-retention 下不告警',
    );
  }

  // ============================================================
  // 3. 判据 ④ —— 通道登记表与调用点接线(静态)
  // ============================================================
  console.log('▶ 3 通道登记表与调用点接线');

  const guard = require(path.join(base.libDir, 'outbound-pii-guard.js'));
  const strictList = guard.STRICT_CHANNELS.slice().sort();
  const docList = guard.DOCUMENTED_CHANNELS.slice().sort();
  assert(
    JSON.stringify(strictList) === JSON.stringify(EXPECTED_STRICT.slice().sort()),
    '④ strict 通道清单 == 拍板表',
    `实际: ${JSON.stringify(strictList)}`,
  );
  assert(
    JSON.stringify(docList) === JSON.stringify(EXPECTED_DOCUMENTED.slice().sort()),
    '④ documented 通道清单 == 拍板表',
    `实际: ${JSON.stringify(docList)}`,
  );

  // 每条规则都必须写依据; documented 必须说明为什么允许原文出境
  let missingBasis = [];
  let missingNote = [];
  for (const [ch, rule] of Object.entries(guard.OUTBOUND_RULES)) {
    if (!rule || !rule.basis || rule.basis.length < 8) missingBasis.push(ch);
    if (rule && rule.policy === 'documented' && (!rule.note || rule.note.length < 4)) {
      missingNote.push(ch);
    }
  }
  assert(missingBasis.length === 0, '④ 每个通道都写了依据(basis)', missingBasis.join(','));
  assert(
    missingNote.length === 0,
    '④ 每个 documented 通道都说明了为何允许原文出境(note)',
    missingNote.join(','),
  );

  // 每个登记的通道都必须**真的有调用点**(死配置会给人虚假的安全感)
  const callSites = collectCallSites(base.dir);
  const usedChannels = new Set(callSites.map((c) => c.channel).filter(Boolean));
  const deadChannels = Object.keys(guard.OUTBOUND_RULES).filter((c) => !usedChannels.has(c));
  assert(
    deadChannels.length === 0,
    '④ 每个登记的通道都有真实调用点(没有死配置)',
    deadChannels.join(','),
  );

  // labour-guide 的通道是**透传**到出站点的(runPort → adapter → siteChat),
  // 所以 adapter 必须把 channel 原样传下去, 否则上面那条「有调用点」是假的。
  const adapter = stripComments(readSrc('content/labour-guide/ai/adapters/llm.ts', base.dir));
  assert(
    /channel:\s*opts\.channel/.test(adapter),
    '④ labour-guide 适配层把 channel 透传到了出站点',
    'adapter 里没有 `channel: opts.channel` —— 通道到不了守卫, 等于没接线',
  );

  // 每个调用点都必须带 channel —— 否则编译器会报错, 这里再兜一层静态检查
  const missingChannel = callSites.filter((c) => !c.channel);
  assert(
    missingChannel.length === 0,
    '④ 所有出站调用点都标注了 channel',
    missingChannel.map((c) => c.file).join(','),
  );
  const unknownChannel = callSites.filter(
    (c) => c.channel && c.channel !== 'inherited' && !guard.OUTBOUND_RULES[c.channel],
  );
  assert(
    unknownChannel.length === 0,
    '④ 所有调用点标的 channel 都在登记表里',
    unknownChannel.map((c) => c.file + ':' + c.channel).join(','),
  );

  // ============================================================
  // 4. 判据 ⑤ —— 凭据明文(public 仓库)
  // ============================================================
  console.log('▶ 4 凭据明文: public 仓库里不许留明文口令');

  const leaked = scanForbiddenDocs(ROOT);
  assert(leaked.length === 0, '⑤ 文档里没有历史明文口令', leaked.join(' | '));

  // 扫描范围必须对齐**交付包**: 根目录文件(AGENTS.md 不进 git 但进包)与
  // deploy/ 下的脚本都要在扫描范围内 —— 只扫 docs/ 会漏掉这两类。
  {
    const probe = path.join(WORK, 'mut-m5-docs');
    const seen = new Set();
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SCAN_SKIP_DIRS.has(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (SCAN_EXT.test(e.name) && !SCAN_SKIP_FILES.has(e.name)) {
          seen.add(path.relative(ROOT, p).split(path.sep).join('/'));
        }
      }
    };
    walk(ROOT);
    const needRoot = seen.has('AGENTS.md');
    const needScript = seen.has('deploy/deploy.sh');
    assert(
      needRoot && needScript,
      '⑤ 扫描范围覆盖根目录文件与 deploy 脚本(对齐交付包, 不只扫 docs/)',
      '当前覆盖: ' + (needRoot ? 'AGENTS.md✓' : 'AGENTS.md✗') + ' ' + (needScript ? 'deploy/deploy.sh✓' : 'deploy/deploy.sh✗'),
    );
  }

  // .env.example 不得出现 SEED_DEMO_PASSWORD 的**赋值行**(注释里说明是可以的)
  const envExample = readSrc('.env.example');
  assert(
    !/^SEED_DEMO_PASSWORD=/m.test(envExample),
    '⑤ .env.example 里没有 SEED_DEMO_PASSWORD 赋值行',
    '有 —— deploy.sh 会把它同步回 .env, 于是又回到 PM2 dump / 部署备份的老路',
  );
  assert(
    /LLM_DATA_RETENTION_MODE/.test(envExample),
    '⑤ .env.example 里有 LLM_DATA_RETENTION_MODE(第三方留存状态是必填口径)',
  );

  // deploy.sh: seed 之后必须 unset; 且不得再把口令写进 .env
  const deploySh = readSrc('deploy/deploy.sh');
  assert(
    /unset\s+SEED_DEMO_PASSWORD/.test(deploySh),
    '⑤ deploy.sh 在 seed 之后 unset SEED_DEMO_PASSWORD',
    '没有 unset —— 明文口令会随 pm2 start 被继承进 dump.pm2(644)',
  );
  assert(
    /SEED_DEMO_PASSWORD=\$\{/.test(deploySh) === false,
    '⑤ deploy.sh 不再把口令写进 .env',
  );
  assert(
    /sed -i '\/\^SEED_DEMO_PASSWORD=\/d'/.test(deploySh),
    '⑤ deploy.sh 会清掉 .env 里残留的明文口令',
  );

  const setDemo = readSrc('deploy/set-demo-password.sh');
  assert(
    /unset\s+SEED_DEMO_PASSWORD/.test(setDemo),
    '⑤ set-demo-password.sh 在 seed 之后 unset',
  );
  assert(
    /sed -i '\/\^SEED_DEMO_PASSWORD=\/d'/.test(setDemo),
    '⑤ set-demo-password.sh 会清掉 .env / secrets 里残留的明文口令',
  );

  // ============================================================
  // 5. 反证 —— 每条判据都要有「改坏 → 必须报红」
  // ============================================================
  console.log('▶ 5 反证: 改坏后必须报红(编译后真跑)');

  // 反证 M1: strict 链路不脱敏 → 判据 ① 必须察觉
  //   两种结局都算「察觉」: ① 请求体里出现了身份证(判据①会报红);
  //   ② 守卫直接抛错拦住了(说明脱敏失败后还有一道 fail-closed 兜底)。
  //   只有「既没拦、body 里又有身份证」才算漏过 —— 那才是真正的守卫失效。
  {
    let verdict = null;
    try {
      const mut = stageAndCompile('mut-m1', (dir) => {
        const p = path.join(dir, 'src/lib/outbound-pii-guard.ts');
        const before = fs.readFileSync(p, 'utf8');
        const after = before.replace(
          'const { messages: maskedMessages, masked } = maskMessages(messages);',
          'const { messages: maskedMessages, masked } = { messages, masked: 0 };',
        );
        if (after === before) throw new Error('变异没生效: 锚点没找到');
        fs.writeFileSync(p, after, 'utf8');
      });
      const mutLlm = loadLlm(mut.libDir);
      const { captured } = await withCapture(() =>
        mutLlm.chat([{ role: 'user', content: `身份证 ${FAKE_ID}` }], {
          channel: 'ai-chat',
          maxTokens: 64,
        }),
      );
      const body = captured[0] ? captured[0].body : '';
      verdict = body.includes(FAKE_ID) ? 'caught' : 'missed';
    } catch (e) {
      // 抛错 = 被拦住了 = 察觉到了
      verdict = /出站守卫拦截/.test(String(e.message)) ? 'caught' : 'error:' + e.message.slice(0, 120);
    }
    assert(
      verdict === 'caught',
      '反证 M1: 把 strict 的脱敏关掉 → 判据 ① 必须察觉(拦下或报红)',
      verdict,
    );
  }

  // 反证 M2: 把 ai-chat 从 strict 降级成 documented → 判据 ④ 报红
  {
    let verdict = null;
    try {
      const mut = stageAndCompile('mut-m2', (dir) => {
        const p = path.join(dir, 'src/lib/outbound-pii-guard.ts');
        const before = fs.readFileSync(p, 'utf8');
        const after = before.replace("'ai-chat': {\n    policy: 'strict',", "'ai-chat': {\n    policy: 'documented',");
        if (after === before) throw new Error('变异没生效: 锚点没找到');
        fs.writeFileSync(p, after, 'utf8');
      });
      const g = require(path.join(mut.libDir, 'outbound-pii-guard.js'));
      const strictList2 = g.STRICT_CHANNELS.slice().sort();
      verdict =
        JSON.stringify(strictList2) === JSON.stringify(EXPECTED_STRICT.slice().sort())
          ? 'missed'
          : 'caught';
    } catch (e) {
      verdict = 'error:' + e.message.slice(0, 120);
    }
    assert(
      verdict === 'caught',
      '反证 M2: 把 ai-chat 降级成 documented → 判据 ④ 报红',
      verdict,
    );
  }

  // 反证 M3: 删掉某个调用点的 channel → 判据 ④ 报红
  {
    let verdict = null;
    try {
      const mut = stageAndCompile('mut-m3', (dir) => {
        const p = path.join(dir, 'src/app/api/ai/chat/route.ts');
        const before = fs.readFileSync(p, 'utf8');
        const after = before.replace(/\s*channel: 'ai-chat',/g, '');
        if (after === before) throw new Error('变异没生效: 锚点没找到');
        fs.writeFileSync(p, after, 'utf8');
      });
      const sites = collectCallSites(mut.dir);
      const missing = sites.filter((c) => !c.channel);
      verdict = missing.length > 0 ? 'caught' : 'missed';
    } catch (e) {
      verdict = 'error:' + e.message.slice(0, 120);
    }
    assert(
      verdict === 'caught',
      '反证 M3: 删掉调用点的 channel → 判据 ④ 报红',
      verdict,
    );
  }

  // 反证 M4: 去掉 fail-closed → 判据 ③ 报红
  {
    let verdict = null;
    try {
      const mut = stageAndCompile('mut-m4', (dir) => {
        const p = path.join(dir, 'src/lib/outbound-pii-guard.ts');
        const before = fs.readFileSync(p, 'utf8');
        const after = before.replace(
          'if (!r) throw new UnknownOutboundChannelError(channel);',
          "if (!r) return { policy: 'strict', basis: 'fallback' };",
        );
        if (after === before) throw new Error('变异没生效: 锚点没找到');
        fs.writeFileSync(p, after, 'utf8');
      });
      const mutLlm = loadLlm(mut.libDir);
      let threw = null;
      try {
        await withCapture(() =>
          mutLlm.chat([{ role: 'user', content: 'x' }], { channel: 'not-registered-channel' }),
        );
      } catch (e) {
        threw = e;
      }
      verdict = threw ? 'missed' : 'caught';
    } catch (e) {
      verdict = 'error:' + e.message.slice(0, 120);
    }
    assert(
      verdict === 'caught',
      '反证 M4: 去掉未知通道的 fail-closed → 判据 ③ 报红',
      verdict,
    );
  }

  // 反证 M5: 把明文口令写回文件 → 判据 ⑤ 报红
  //   在副本目录里做(绝不动真实仓库文件), 且要验两件事:
  //   ① 「只写口令、不写邮箱」也能被抓到 —— 上一版用「邮箱 / 口令」整体匹配, 漏掉了那一半;
  //   ② 扫描范围覆盖到**非 docs/ 的文件**(根目录文件、deploy/ 下的脚本) ——
  //      交付包里的文件不止文档, 只扫 docs/ 会漏掉 AGENTS.md 这种「不进 git 但进包」的文件。
  {
    let verdict = null;
    try {
      const tmp = path.join(WORK, 'mut-m5-docs');
      fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'deploy'), { recursive: true });
      fs.cpSync(path.join(ROOT, 'docs'), path.join(tmp, 'docs'), { recursive: true });
      const readme = path.join(ROOT, 'README.md');
      if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(tmp, 'README.md'));
      // 根目录文件(模拟 AGENTS.md: 不进 git, 但**进交付包**)
      fs.writeFileSync(
        path.join(tmp, 'AGENTS.md'),
        '# 注入\n\n历史口令: ' + lit(1) + '\n',
        'utf8',
      );
      // 非文档的脚本文件
      fs.writeFileSync(
        path.join(tmp, 'deploy', 'x.sh'),
        '#!/bin/bash\necho ' + lit(3) + '\n',
        'utf8',
      );
      // 文档目录里的文件
      fs.writeFileSync(
        path.join(tmp, 'docs', '__mut_m5__.md'),
        '# 注入\n\n口令: ' + lit(4) + '\n',
        'utf8',
      );
      const leakedMut = scanForbiddenDocs(tmp);
      const hasDoc = leakedMut.some((x) => x.includes('__mut_m5__.md'));
      const hasRoot = leakedMut.some((x) => x.includes('AGENTS.md'));
      const hasScript = leakedMut.some((x) => x.includes('x.sh'));
      if (leakedMut.length > 0 && hasDoc && hasRoot && hasScript) verdict = 'caught';
      else verdict = 'missed(' + leakedMut.join(' | ') + ')';
    } catch (e) {
      verdict = 'error:' + e.message.slice(0, 120);
    }
    assert(
      verdict === 'caught',
      '反证 M5: 把明文口令写回文件 → 判据 ⑤ 报红(文档/根目录文件/脚本都要抓到)',
      verdict,
    );
  }

  // 反证 M6: 去掉 documented 链路的留存告警 → 判据 ③c 报红
  //   documented 链路才是真的把身份标识原样发出去的那一批, 只在 strict 告警
  //   等于把风险最高的链路漏在告警之外 —— 必须证明这条告警真的在守。
  {
    let verdict = null;
    try {
      const mut = stageAndCompile('mut-m6', (dir) => {
        const p = path.join(dir, 'src/lib/outbound-pii-guard.ts');
        const before = fs.readFileSync(p, 'utf8');
        // ⚠ 锚点必须**唯一**: strict 分支里也有同样的 console.warn,
        //   所以锚点要带上 documented 分支特有的 return 行。
        const anchor =
          "        console.warn(retentionWarning(channel, findings.map((f) => f.kind)));\n" +
          "      }\n" +
          "    }\n" +
          "    return { messages, findings, masked: 0, policy: rule.policy, hasImage: img };";
        if (!before.includes(anchor)) throw new Error('变异没生效: 锚点没找到(或不唯一)');
        const after = before.replace(
          anchor,
          "    }\n    return { messages, findings, masked: 0, policy: rule.policy, hasImage: img };",
        );
        if (after === before) throw new Error('变异没生效: 替换后内容相同');
        fs.writeFileSync(p, after, 'utf8');
      });
      const mutLlm = loadLlm(mut.libDir);
      const origWarn = console.warn;
      const logs = [];
      console.warn = (...a) => logs.push(a.join(' '));
      process.env.LLM_DATA_RETENTION_MODE = 'platform-default';
      try {
        await withCapture(() =>
          mutLlm.chat([{ role: 'user', content: `合同乙方身份证号 ${FAKE_ID}` }], {
            channel: 'ai-contract-review',
            maxTokens: 64,
          }),
        );
      } finally {
        console.warn = origWarn;
      }
      verdict = logs.some((l) => l.includes('留存')) ? 'missed' : 'caught';
    } catch (e) {
      verdict = 'error:' + e.message.slice(0, 160);
    }
    assert(
      verdict === 'caught',
      '反证 M6: 去掉 documented 链路的留存告警 → 判据 ③c 报红',
      verdict,
    );
  }

  // ============================================================
  console.log('');
  console.log('  通过 ' + passed + ' / 失败 ' + failed);
  if (failed > 0) {
    console.log('  失败项:');
    for (const f of failures) console.log('    - ' + f);
  }
  console.log('');
  restoreEnv();
  rmrf(WORK);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error('  ✗ 守卫自身抛错: ' + (e && e.stack ? e.stack : String(e)));
  restoreEnv();
  rmrf(WORK);
  process.exit(1);
});

// ============================================================
// 工具: 扫描所有出站调用点
// ============================================================
/**
 * 找出每个 `chat(` / `chatWithImage(` 调用, 取出参数文本与其中的 channel。
 * 用括号配对来截取参数, 不靠脆弱的单行正则。
 */
function collectCallSites(baseDir) {
  const sites = [];
  for (const rel of STAGED_FILES) {
    const p = path.join(baseDir, rel);
    if (!fs.existsSync(p)) continue;
    const src = stripComments(fs.readFileSync(p, 'utf8'));
    // 只看调用点, 不看定义与 import
    const re = /\b(chat|chatWithImage|getEmbedding|runPort)\s*\(/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const fn = m[1];
      // 跳过定义处(src/lib/llm.ts 里的 export async function chat(...)) 与 import
      const before = src.slice(Math.max(0, m.index - 40), m.index);
      if (/function\s+$/.test(before) || /import\s*$/.test(before)) continue;
      if (rel === 'src/lib/llm.ts') continue; // llm.ts 里是定义, 不是调用点
      // 括号配对截参数
      let depth = 0;
      let i = m.index + m[0].length - 1;
      let end = -1;
      for (; i < src.length; i++) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end < 0) continue;
      const args = src.slice(m.index + m[0].length, end);
      const cm = args.match(/channel:\s*'([^']+)'/);
      // `...opts` 展开 = 继承上一层的 channel(适配层的自修复重试就是这么调的)
      const inherited = /\.\.\.\s*opts\b/.test(args);
      sites.push({
        file: rel,
        fn,
        channel: cm ? cm[1] : inherited ? 'inherited' : null,
        args,
      });
    }
  }
  return sites;
}
