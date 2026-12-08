#!/usr/bin/env node
// =====================================================
// 账号标识守卫 (2026-12-08 · 第三十六版)
// =====================================================
// 守什么:
//   2026-12-07 用户诉求: 「注册账号过于复杂, 要求用户使用手机号、身份证、
//   统一社会信用代码, 密码即可注册」(附三张截图: 三档 Tab + 每档一个标识框)。
//
//   这一版把「登录账号」从邮箱换成了四类标识, 于是引入了三处**必须一致**的规则:
//     ① 格式校验(GB 11643 身份证校验位 / GB 32100 统一社会信用代码校验位);
//     ② 归一化(手机号去空格横线 / 身份证末位大写 / 信用代码大写 / 邮箱小写);
//     ③ 分档(注册按 Tab 决定收哪种标识, 登录四类全认)。
//   三处各写一份 → 迟早对不上(前端放行、后端拒; 注册时填的号登不进去)。
//
// ⚠⚠⚠ 这个守卫最容易被写坏的地方 —— **恒绿**:
//   「纯函数写对了」不等于「系统对了」。比如:
//     · 校验函数写对, 但注册路由压根没调用它 → 什么号都能注册;
//     · 归一化两边不一致 → 注册时填的号登不进去;
//     · 查重条件里塞了 `{ email: null }` → Prisma 那条是「IS NULL」,
//       会匹配上**所有**没有邮箱的用户(新账号全都命中) → 谁都注册不了;
//     · 登录靠「猜输入是哪一类」再查单列 → 全数字 18 位串里约 0.3% 同时
//       通过身份证与信用代码两个校验位(实测 20 万样本 588 个), 猜错就登错账号。
//   所以这里不只测纯函数, 还要**读真实接线**, 并且每条判据都配一条反证:
//   把 bug 改回去, 守卫必须报红。
//
// 组:
//   1 载入          —— 编译并载入**真实**的 src/lib/account-identifier.ts
//   2 校验向量     —— 身份证/信用代码/手机号/邮箱的标准示例与反例
//   3 分档校验     —— 注册按档位收标识(法人档拒手机号, 个人档拒信用代码)
//   4 归一一致     —— 注册端与登录端必须用同一套 normalize
//   5 脱敏与确认码 —— 页面上不出现完整标识; 注销确认码 = 主标识末 4 位
//   6 年龄闸门     —— 身份证注册必须成年(政策页写了不面向未成年人 → 代码里就得拦)
//   7 接线判据     —— 注册路由/登录查库/schema/隐私政策/埋点名单 真的接上了
//   8 反证组       —— 把 bug 改回去, 判据**必须报红**
//
// 用法: node tests/unit/account-identifier.test.cjs [项目根目录]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const ROOT = (() => {
  for (const c of [process.argv[2], path.join(__dirname, '..', '..'), process.cwd()]) {
    if (c && fs.existsSync(path.join(c, 'package.json'))) return path.resolve(c);
  }
  return path.resolve(__dirname, '..', '..');
})();
const WORK = path.join(os.tmpdir(), 'zq-account-identifier-' + process.pid);

let passed = 0;
let failed = 0;
const failureNames = [];
function ok(name, extra) {
  passed++;
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
function bad(name, detail) {
  failed++;
  failureNames.push(name);
  console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
}
function section(title) {
  console.log('');
  console.log('▶ ' + title);
}
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 剥注释 —— 否则注释里提到的函数名会被当成「真的调用了」 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function readSrc(rel) {
  return stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}
function readRaw(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * 把 TS 转译成 CJS 并真的 require 它(不 mock 被测对象)。
 * ⚠ 每次都用**不同的文件名**: require 有模块缓存, 反证组改坏源码后再载一次,
 *   若文件名不变就会拿到上一次的缓存 → 反证"全绿"(恒绿守卫 = 没有守卫)。
 */
let loadSeq = 0;
function loadTs(rel) {
  const file = path.join(ROOT, rel);
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: file,
  }).outputText;
  loadSeq += 1;
  const target = path.join(
    WORK,
    path.basename(rel).replace(/\.ts$/, '') + '-' + loadSeq + '.js',
  );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, out, 'utf8');
  return require(target);
}

(async () => {
  rmrf(WORK);
  fs.mkdirSync(WORK, { recursive: true });

  // ============================================================
  // 1 载入
  // ============================================================
  section('1 载入: 编译真实的 account-identifier.ts 并 require');
  let A = null;
  try {
    A = loadTs('src/lib/account-identifier.ts');
    ok('编译并载入 src/lib/account-identifier.ts');
  } catch (e) {
    bad('编译/载入失败', (e && e.message ? e.message : String(e)).slice(0, 300));
  }
  if (!A) {
    console.log('\n结果: ' + passed + ' 通过, ' + failed + ' 失败');
    rmrf(WORK);
    process.exit(1);
  }

  const {
    ACCOUNT_TYPES,
    ACCOUNT_TYPE_LABELS,
    ACCOUNT_TYPE_PLACEHOLDER,
    IDENTIFIER_KIND_LABELS,
    normalizePhone,
    normalizeIdCard,
    normalizeUnifiedCreditCode,
    normalizeEmail,
    isValidPhone,
    isValidIdCard,
    isValidUnifiedCreditCode,
    isValidEmail,
    isValidAccountType,
    classifyIdentifier,
    validateIdentifierForAccountType,
    validateLoginIdentifier,
    pickPrimaryIdentifier,
    accountDisplayMask,
    accountDisplayName,
    accountConfirmSuffix,
    maskPhone,
    maskIdCard,
    maskUnifiedCreditCode,
    maskEmail,
    idCardCheckCode,
    idCardBirthDate,
    isIdCardAdult,
  } = A;

  // ============================================================
  // 2 校验向量
  // ============================================================
  section('2 校验向量: 身份证 / 统一社会信用代码 / 手机号 / 邮箱');

  // 2.1 身份证(GB 11643, ISO 7064 MOD 11-2)
  // ⚠ 样本的**校验位是算出来的**, 不是抄来的 —— 抄来的号有一半是错的,
  //   拿错样本当"标准"会让守卫把正确的实现判成红的。
  const VALID_IDS = ['11010519491231002X', '440524188001010014', '110105194912310038'];
  const INVALID_IDS = [
    '110105194912310021', // 校验位错
    '11010519491231002A', // 末位非法
    '1101051949123100', // 长度不足
    '110105194912310021X', // 长度超
  ];
  {
    const wrong = VALID_IDS.filter((id) => !isValidIdCard(id));
    if (wrong.length === 0) {
      ok('标准身份证样本全部通过校验', VALID_IDS.length + ' 个');
    } else {
      bad('标准身份证样本竟然没通过', wrong.join(' | '));
    }
    const accepted = INVALID_IDS.filter((id) => isValidIdCard(id));
    if (accepted.length === 0) {
      ok('错误身份证样本全部被拒', INVALID_IDS.length + ' 个');
    } else {
      bad('错误身份证样本竟然被放行', accepted.join(' | '));
    }
    // 末位小写 x 必须与 X 等价(用户从小票上抄来的常是小写)
    if (isValidIdCard('11010519491231002x') && normalizeIdCard('11010519491231002x') === '11010519491231002X') {
      ok('末位小写 x 归一为 X 并通过校验');
    } else {
      bad('末位小写 x 没被归一/没通过');
    }
    // 校验码反算: 改末位 → 校验位必须变
    if (idCardCheckCode('11010519491231002') === 'X') {
      ok('idCardCheckCode 反算出末位 X');
    } else {
      bad('idCardCheckCode 反算不对', String(idCardCheckCode('11010519491231002')));
    }
  }

  // 2.2 统一社会信用代码(GB 32100)
  const VALID_USCC = ['91350100M000100Y43', '92330783MA29QJ0F5X', '91120115MA0U3XY21G'];
  const INVALID_USCC = [
    '91350100M000100Y44', // 校验位错
    '91350100M000100Y4', // 长度不足
    '91350100I000100Y43', // 含被排除的字母 I
    '91350100O000100Y43', // 含被排除的字母 O
  ];
  {
    const wrong = VALID_USCC.filter((c) => !isValidUnifiedCreditCode(c));
    if (wrong.length === 0) {
      ok('标准统一社会信用代码样本全部通过校验', VALID_USCC.length + ' 个');
    } else {
      bad('标准信用代码样本竟然没通过', wrong.join(' | '));
    }
    const accepted = INVALID_USCC.filter((c) => isValidUnifiedCreditCode(c));
    if (accepted.length === 0) {
      ok('错误信用代码样本全部被拒', INVALID_USCC.length + ' 个');
    } else {
      bad('错误信用代码样本竟然被放行', accepted.join(' | '));
    }
    if (normalizeUnifiedCreditCode('91350100m000100y43') === '91350100M000100Y43') {
      ok('信用代码归一为全大写');
    } else {
      bad('信用代码归一不对');
    }
  }

  // 2.3 手机号与邮箱
  {
    if (isValidPhone('13812345678') && !isValidPhone('12812345678') && !isValidPhone('1381234567')) {
      ok('手机号校验: 11 位 1[3-9] 开头才通过');
    } else {
      bad('手机号校验不对');
    }
    if (normalizePhone('138 1234-5678') === '13812345678') {
      ok('手机号归一去掉空格与横线');
    } else {
      bad('手机号归一不对', normalizePhone('138 1234-5678'));
    }
    if (isValidEmail('a.b@example.com') && !isValidEmail('not-an-email')) {
      ok('邮箱校验: 基本形态');
    } else {
      bad('邮箱校验不对');
    }
    if (normalizeEmail('  A.B@Example.COM ') === 'a.b@example.com') {
      ok('邮箱归一为小写并去空格');
    } else {
      bad('邮箱归一不对', normalizeEmail('  A.B@Example.COM '));
    }
  }

  // ============================================================
  // 3 分档校验
  // ============================================================
  section('3 分档校验: 注册按 Tab 决定收哪种标识');
  {
    if (ACCOUNT_TYPES.length === 3 && ACCOUNT_TYPES.join(',') === 'personal,lawyer,corporate') {
      ok('三档齐全且顺序固定', ACCOUNT_TYPES.join('/'));
    } else {
      bad('档位集合不对', ACCOUNT_TYPES.join(','));
    }
    for (const t of ACCOUNT_TYPES) {
      if (ACCOUNT_TYPE_LABELS[t] && ACCOUNT_TYPE_PLACEHOLDER[t]) {
        ok('档位 ' + t + ' 有标签与输入框提示', ACCOUNT_TYPE_LABELS[t] + ' / ' + ACCOUNT_TYPE_PLACEHOLDER[t]);
      } else {
        bad('档位 ' + t + ' 缺标签或提示');
      }
    }
    // 个人/律师: 手机号 或 身份证号 都收
    const p1 = validateIdentifierForAccountType('personal', '13812345678');
    const p2 = validateIdentifierForAccountType('personal', '11010519491231002X');
    const p3 = validateIdentifierForAccountType('lawyer', '11010519491231002X');
    if (p1.ok && p1.kind === 'phone') ok('个人档接受手机号');
    else bad('个人档不接受手机号', JSON.stringify(p1));
    if (p2.ok && p2.kind === 'idCard') ok('个人档接受居民身份证号');
    else bad('个人档不接受身份证号', JSON.stringify(p2));
    if (p3.ok) ok('律师档与个人档同字段(接受身份证号)');
    else bad('律师档不接受身份证号', JSON.stringify(p3));
    // 个人档拒信用代码
    const p4 = validateIdentifierForAccountType('personal', '91350100M000100Y43');
    if (!p4.ok) ok('个人档拒绝统一社会信用代码', p4.message);
    else bad('个人档竟然接受了信用代码');
    // 法人档只收信用代码
    const c1 = validateIdentifierForAccountType('corporate', '91350100M000100Y43');
    const c2 = validateIdentifierForAccountType('corporate', '13812345678');
    const c3 = validateIdentifierForAccountType('corporate', '11010519491231002X');
    if (c1.ok && c1.kind === 'unifiedCreditCode') ok('法人档接受统一社会信用代码');
    else bad('法人档不接受信用代码', JSON.stringify(c1));
    if (!c2.ok) ok('法人档拒绝手机号', c2.message);
    else bad('法人档竟然接受了手机号');
    if (!c3.ok) ok('法人档拒绝身份证号', c3.message);
    else bad('法人档竟然接受了身份证号');
    // 空值必须给中文提示, 不能是空 message
    const e1 = validateIdentifierForAccountType('personal', '');
    if (!e1.ok && e1.message && e1.message.length > 0) ok('空标识给出中文提示', e1.message);
    else bad('空标识提示缺失');
    // 登录: 四类都认
    const l1 = validateLoginIdentifier('13812345678');
    const l2 = validateLoginIdentifier('11010519491231002X');
    const l3 = validateLoginIdentifier('91350100M000100Y43');
    const l4 = validateLoginIdentifier('demo@example.com');
    if (l1.ok && l2.ok && l3.ok && l4.ok) ok('登录四类标识全部被接受');
    else bad('登录标识校验不对');
    if (!validateLoginIdentifier('nonsense').ok) ok('登录拒绝不合法标识');
    else bad('登录竟然接受了不合法标识');
    // 账号类型合法性
    if (isValidAccountType('personal') && !isValidAccountType('root') && !isValidAccountType(null)) {
      ok('账号类型白名单判定');
    } else {
      bad('账号类型白名单判定不对');
    }
  }

  // ============================================================
  // 4 归一一致(注册端 ↔ 登录端)
  // ============================================================
  section('4 归一一致: 注册端与登录端必须用同一套 normalize');
  {
    const authSrc = readSrc('src/lib/auth.ts');
    const regSrc = readSrc('src/app/api/auth/register/route.ts');
    const missing = [];
    for (const fn of ['normalizePhone', 'normalizeIdCard', 'normalizeUnifiedCreditCode', 'normalizeEmail']) {
      if (!authSrc.includes(fn + '(')) missing.push('auth.ts 缺 ' + fn);
    }
    if (missing.length === 0) {
      ok('登录查库用四个 normalize 函数');
    } else {
      bad('登录端归一化不完整', missing.join(' | '));
    }
    // 登录必须四列一起查(不能"猜"是哪一类)
    const hasPhone = /phone:\s*normalizePhone\(/.test(authSrc);
    const hasId = /idCard:\s*normalizeIdCard\(/.test(authSrc);
    const hasUscc = /unifiedCreditCode:\s*normalizeUnifiedCreditCode\(/.test(authSrc);
    const hasEmail = /email:\s*normalizeEmail\(/.test(authSrc);
    if (hasPhone && hasId && hasUscc && hasEmail) {
      ok('登录查库四列一起 OR(手机号/身份证/信用代码/邮箱)');
    } else {
      bad('登录查库没有四列齐查', [
        hasPhone ? null : '缺 phone',
        hasId ? null : '缺 idCard',
        hasUscc ? null : '缺 unifiedCreditCode',
        hasEmail ? null : '缺 email',
      ].filter(Boolean).join(' | '));
    }
    // 注册端归一化必须走 account-identifier(单一事实源)
    if (/validateIdentifierForAccountType\(/.test(regSrc) && /from '@\/lib\/account-identifier'/.test(regSrc)) {
      ok('注册端按档校验走单一事实源');
    } else {
      bad('注册端没有走 account-identifier 的分档校验');
    }
    // ⚠ 查重条件里绝不能有 `{ email: null }` —— Prisma 那条是「IS NULL」
    const nullClause = /\{\s*email\s*:\s*null\s*\}/.test(regSrc);
    if (!nullClause) {
      ok('查重条件里没有 { email: null }(那会匹配所有无邮箱用户)');
    } else {
      bad('查重条件里出现了 { email: null } —— 会匹配上所有没有邮箱的用户');
    }
  }

  // ============================================================
  // 5 脱敏与注销确认码
  // ============================================================
  section('5 脱敏与注销确认码');
  {
    if (maskPhone('13812345678') === '138****5678') ok('手机号脱敏中间四位');
    else bad('手机号脱敏不对', maskPhone('13812345678'));
    if (maskIdCard('11010519491231002X') === '110105********002X') ok('身份证脱敏只留前 6 后 4');
    else bad('身份证脱敏不对', maskIdCard('11010519491231002X'));
    if (maskUnifiedCreditCode('91350100M000100Y43') === '9135**********0Y43') ok('信用代码脱敏只留前 4 后 4');
    else bad('信用代码脱敏不对', maskUnifiedCreditCode('91350100M000100Y43'));
    if (maskEmail('demo@example.com') === 'd***@example.com') ok('邮箱脱敏只留首字母与域名');
    else bad('邮箱脱敏不对', maskEmail('demo@example.com'));
    // 脱敏后不得残留完整标识
    const masks = [
      maskPhone('13812345678'),
      maskIdCard('11010519491231002X'),
      maskUnifiedCreditCode('91350100M000100Y43'),
    ];
    if (!masks.some((m) => /13812345678/.test(m) || /11010519491231002X/.test(m) || /91350100M000100Y43/.test(m))) {
      ok('脱敏结果里没有完整标识');
    } else {
      bad('脱敏结果里残留了完整标识');
    }
    // 主标识优先级: 手机号 > 身份证 > 信用代码 > 邮箱
    const pr = pickPrimaryIdentifier({
      phone: '13812345678',
      idCard: '11010519491231002X',
      unifiedCreditCode: '91350100M000100Y43',
      email: 'a@b.com',
    });
    if (pr && pr.kind === 'phone' && pr.value === '13812345678') ok('主标识优先级: 手机号第一');
    else bad('主标识优先级不对', JSON.stringify(pr));
    if (!pickPrimaryIdentifier({})) ok('没有任何标识时返回 null');
    else bad('空标识竟然选出了主标识');
    // 注销确认码 = 主标识末 4 位(大写)
    const suf = accountConfirmSuffix({ phone: '13812345678' });
    if (suf === '5678') ok('注销确认码 = 主标识末 4 位', suf);
    else bad('注销确认码不对', suf);
    if (accountConfirmSuffix({ unifiedCreditCode: '91350100m000100y43' }) === '0Y43') {
      ok('确认码统一大写(信用代码小写输入也认)');
    } else {
      bad('确认码大小写不对', accountConfirmSuffix({ unifiedCreditCode: '91350100m000100y43' }));
    }
    // 显示称呼: 姓名 → 脱敏标识 → 固定文案
    if (accountDisplayName({ name: '张三', phone: '13812345678' }) === '张三') ok('称呼优先用姓名');
    else bad('称呼优先级不对');
    if (accountDisplayName({ phone: '13812345678' }) === '138****5678') ok('无姓名时用脱敏标识');
    else bad('无姓名时的称呼不对', accountDisplayName({ phone: '13812345678' }));
    if (accountDisplayName({}) === '未设置账号') ok('什么都没有时有固定文案(不留空白)');
    else bad('空账号称呼不对', accountDisplayName({}));
    // 分类函数只用于提示
    if (classifyIdentifier('13812345678') === 'phone') ok('classifyIdentifier 识别手机号');
    else bad('classifyIdentifier 识别手机号失败');
    if (IDENTIFIER_KIND_LABELS.phone === '手机号') ok('标识类别有中文名');
    else bad('标识类别缺中文名');
  }

  // ============================================================
  // 6 年龄闸门
  // ============================================================
  section('6 年龄闸门: 身份证注册必须是成年人');
  {
    const bd = idCardBirthDate('11010519491231002X');
    if (bd && bd.getUTCFullYear() === 1949 && bd.getUTCMonth() === 11 && bd.getUTCDate() === 31) {
      ok('从身份证号解析出出生日期', bd.toISOString().slice(0, 10));
    } else {
      bad('出生日期解析不对', bd ? bd.toISOString() : 'null');
    }
    if (!idCardBirthDate('1101051949123100')) ok('长度不足时出生日期为 null');
    else bad('长度不足竟然解析出了日期');
    const now = new Date(Date.UTC(2026, 11, 8));
    if (isIdCardAdult('11010519491231002X', 18, now)) ok('1949 年生者为成年人');
    else bad('1949 年生者竟然被判为未成年');
    // 2009 年生者: 2026-12 时 17 岁(校验位是算出来的, 不是抄来的)
    const minor = '110105200912010025';
    if (isValidIdCard(minor) && !isIdCardAdult(minor, 18, now)) {
      ok('未成年(17 岁)被判为未成年', minor);
    } else {
      bad('未成年判定不对', 'valid=' + isValidIdCard(minor));
    }
    // 注册路由必须真的调它
    const regSrc = readSrc('src/app/api/auth/register/route.ts');
    if (/isIdCardAdult\(/.test(regSrc) || /isIdCardAdult\(/.test(readSrc('src/lib/register-schema.ts'))) {
      ok('注册校验链路上调用了年龄闸门');
    } else {
      bad('注册校验链路上没有年龄闸门(政策页说面向成年人, 代码里却没拦)');
    }
  }

  // ============================================================
  // 6b 注册参数 schema 的**行为**(真跑 zod)
  // ============================================================
  section('6b 注册参数校验行为: 真跑 zod schema');
  {
    // ⚠ 编译目录放在仓库里(node_modules/.cache): 临时目录没有 node_modules,
    //   require('zod') 会 MODULE_NOT_FOUND。
    const outDir = path.join(ROOT, 'node_modules', '.cache', 'acc-guard-' + process.pid);
    fs.mkdirSync(outDir, { recursive: true });
    const comp = (rel, name) => {
      const file = path.join(ROOT, rel);
      const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
        fileName: name + '.ts',
      }).outputText;
      const target = path.join(outDir, name + '.js');
      fs.writeFileSync(target, out, 'utf8');
      return target;
    };
    comp('src/lib/password-policy.ts', 'password-policy');
    comp('src/lib/account-identifier.ts', 'account-identifier');
    const schemaFile = comp('src/lib/register-schema.ts', 'register-schema');
    const S = require(schemaFile);

    const base = {
      accountType: 'personal',
      identifier: '13812345678',
      password: 'Abcd1234!xyz',
      captchaId: 'x',
      captchaAnswer: '1234',
    };
    const noExtra = S.registerSchema.safeParse(base);
    if (noExtra.success) ok('不填姓名/公司 → 注册参数校验通过(补充信息是选填的)');
    else bad('不填姓名/公司竟然校验失败', JSON.stringify(noExtra.error.flatten().fieldErrors));
    if (noExtra.success && noExtra.data.name === undefined) {
      ok('不填姓名时归一成 undefined(不是空串)');
    } else {
      bad('姓名归一不对');
    }
    const emptyExtra = S.registerSchema.safeParse({ ...base, name: '', companyName: '' });
    if (emptyExtra.success) ok('姓名/公司传空串 → 校验通过(空串 = 没填)');
    else bad('空串被当成"填错了"', JSON.stringify(emptyExtra.error.flatten().fieldErrors));
    if (!S.registerSchema.safeParse({ ...base, accountType: 'root' }).success) {
      ok('非法账号类型被拒');
    } else {
      bad('非法账号类型竟然通过了');
    }
    if (!S.registerSchema.safeParse({ ...base, identifier: '123' }).success) {
      ok('个人档传非法标识被拒');
    } else {
      bad('非法标识竟然通过了');
    }
    if (
      !S.registerSchema.safeParse({ ...base, accountType: 'corporate', identifier: '13812345678' })
        .success
    ) {
      ok('法人档传手机号被拒');
    } else {
      bad('法人档竟然接受了手机号');
    }
    if (
      S.registerSchema.safeParse({
        ...base,
        accountType: 'corporate',
        identifier: '91350100M000100Y43',
      }).success
    ) {
      ok('法人档传统一社会信用代码通过');
    } else {
      bad('法人档的标准信用代码竟然没通过');
    }
    if (!S.registerSchema.safeParse({ ...base, identifier: '110105200912010025' }).success) {
      ok('未成年人身份证号注册被拒(真跑 schema)');
    } else {
      bad('未成年身份证号竟然通过了 schema');
    }
    if (!S.registerSchema.safeParse({ ...base, password: '123456' }).success) {
      ok('弱口令被拒(口令策略真的接上了)');
    } else {
      bad('弱口令竟然通过了 schema');
    }
    const noCaptcha = S.registerSchema.safeParse({
      accountType: 'personal',
      identifier: '13812345678',
      password: 'Abcd1234!xyz',
    });
    if (
      !noCaptcha.success &&
      JSON.stringify(noCaptcha.error.flatten().fieldErrors).includes('请输入验证码')
    ) {
      ok('缺验证码时给的是中文提示(不是英文 "Required")');
    } else {
      bad('缺验证码的提示不对', noCaptcha.success ? '竟然通过了' : '没看到中文提示');
    }
    rmrf(outDir);
  }

  // ============================================================
  // 7 接线判据
  // ============================================================
  section('7 接线判据: schema / 注册路由 / 登录 / 隐私政策 / 埋点 真的接上了');
  {
    const schema = readRaw('prisma/schema.prisma');
    // 7.1 schema: email 可空 + 三个新字段
    if (/email\s+String\?\s+@unique/.test(schema)) ok('schema: email 可空且仍唯一');
    else bad('schema: email 不是可空唯一');
    for (const f of ['idCard', 'unifiedCreditCode', 'accountType']) {
      if (new RegExp(f + '\\s+String\\?').test(schema)) ok('schema: 新增 ' + f + ' 字段(可空)');
      else bad('schema: 缺 ' + f + ' 字段');
    }
    if (/idCard\s+String\?\s+@unique/.test(schema) && /unifiedCreditCode\s+String\?\s+@unique/.test(schema)) {
      ok('schema: 身份证/信用代码各自唯一(同一个号不能开两个号)');
    } else {
      bad('schema: 身份证/信用代码没有唯一约束');
    }

    // 7.2 注册路由: 查重不泄露 + 三分支共用一个响应常量
    const regSrc = readSrc('src/app/api/auth/register/route.ts');
    const uses = (regSrc.match(/NextResponse\.json\(REGISTER_ACCEPTED\)/g) || []).length;
    if (uses >= 2) ok('注册路由两个分支共用同一个响应常量', uses + ' 处');
    else bad('注册路由两个分支没有共用响应常量', uses + ' 处');
    if (!/status:\s*409/.test(regSrc)) ok('注册路由没有 409 这种可区分状态码');
    else bad('注册路由还有 409(可枚举账号是否存在)');
    // 注册埋点不得含标识本身
    const propsLine = regSrc.match(/props:\s*\{[^}]*\}/);
    if (propsLine && !/identifier|phone|idCard|unifiedCreditCode|email/i.test(propsLine[0])) {
      ok('注册埋点 props 不含账号标识', propsLine[0]);
    } else {
      bad('注册埋点 props 里出现了账号标识', propsLine ? propsLine[0] : '没找到 props');
    }
    // ⚠⚠⚠ 埋点维度不能被 PII 名单**静默吃掉**:
    //   键名 `accountType` 分词后是 `account_type`, 命中 PII 名单里的 `account`
    //   (那是防「银行账号」漏网的) → 整键被丢弃 → 维度在报表上凭空消失, 还没人发现。
    //   所以账号档位的埋点键名必须是 `userType`, 并且要**真跑**一遍 PII 清洗验证它活着。
    const track = loadTs('src/lib/track-format.ts');
    if (track.isPiiPropKey('accountType') === true) {
      ok('accountType 确实会被 PII 名单拦掉(所以不能用它当埋点键名)');
    } else {
      bad('accountType 不再被 PII 名单拦 —— 键名可以改回更准确的写法');
    }
    if (track.isPiiPropKey('userType') === false) {
      ok('userType 不被 PII 名单拦(埋点维度活得下来)');
    } else {
      bad('userType 也被 PII 名单拦 —— 注册埋点的档位维度会静默消失');
    }
    const cleaned = JSON.parse(track.sanitizeProps({ industry: 'general', userType: 'personal' }));
    if (cleaned.userType === 'personal' && cleaned.industry === 'general') {
      ok('注册埋点的两个维度都活过了 PII 清洗', JSON.stringify(cleaned));
    } else {
      bad('注册埋点维度被清洗掉了', JSON.stringify(cleaned));
    }

    // 7.3 登录表单字段名: identifier
    const loginForm = readSrc('src/app/(auth)/login/login-form.tsx');
    if (/identifier/.test(loginForm) && !/type="email"/.test(loginForm)) {
      ok('登录表单用 identifier 且不再是 type="email"');
    } else {
      bad('登录表单字段名/type 不对');
    }
    // 登录接口的 credentials 声明
    const authSrc = readSrc('src/lib/auth.ts');
    if (/identifier:\s*\{\s*label/.test(authSrc)) ok('credentials 声明里有 identifier 字段');
    else bad('credentials 声明里没有 identifier 字段');

    // 7.4 隐私政策: 如实说明收集了这些标识, 且不再说「不存储身份证号」
    const privacy = stripComments(readRaw('src/app/marketing/privacy/page.tsx'));
    const collect = privacy.match(/账户信息[\s\S]{0,400}?<\/li>/);
    if (collect && /居民身份证号/.test(collect[0]) && /统一社会信用代码/.test(collect[0])) {
      ok('隐私政策如实列出了新收集的标识字段');
    } else {
      bad('隐私政策没有如实列出新收集的标识字段', collect ? collect[0].slice(0, 160) : '没找到账户信息条目');
    }
    if (!/我们不存储您的银行卡、身份证号/.test(privacy)) {
      ok('隐私政策不再声称「不存储身份证号」(现在真的会存)');
    } else {
      bad('隐私政策还写着「不存储身份证号」—— 与事实冲突, 是虚假陈述');
    }
    if (/不面向未成年人|不面向 14 周岁以下未成年人/.test(privacy)) {
      ok('隐私政策仍声明不面向未成年人(与年龄闸门一致)');
    } else {
      bad('隐私政策的未成年人声明不见了');
    }
    // ⚠ 不得**超范围承诺**: 年龄只能靠身份证号核验, 手机号注册核不了。
    //   政策页若写成「所有注册都会校验年龄」, 就是一句做不到的承诺。
    if (/使用居民身份证号注册时[^。]*校验/.test(privacy)) {
      ok('隐私政策把年龄校验**限定在身份证注册**(手机号注册核不了年龄)');
    } else {
      bad('隐私政策的年龄校验口径没限定到身份证注册 —— 属超范围承诺');
    }
    if (/使用手机号注册时[^。]*无法[^。]*核验/.test(privacy)) {
      ok('隐私政策如实说明手机号注册核不了年龄');
    } else {
      bad('隐私政策没有如实说明手机号注册核不了年龄');
    }

    // 7.5 埋点 PII 名单: 信用代码要拦
    const trackSrc = readSrc('src/lib/track-format.ts');
    if (/credit_?code|uscc|unified_?social_?credit/.test(trackSrc)) {
      ok('埋点 PII 键名名单含统一社会信用代码');
    } else {
      bad('埋点 PII 键名名单没有统一社会信用代码');
    }
    if (/信用代码|社会信用/.test(trackSrc)) ok('埋点 PII 中文键名名单含「信用代码」');
    else bad('埋点 PII 中文键名名单缺「信用代码」');

    // 7.6 注销接口: 用末 4 位确认, 且不再依赖邮箱
    const delSrc = readSrc('src/app/api/users/me/delete/route.ts');
    if (/accountConfirmSuffix\(/.test(delSrc)) ok('注销接口用服务端现算的末 4 位确认码');
    else bad('注销接口没用 accountConfirmSuffix');
    if (!/user\.email\.toLowerCase\(\)/.test(delSrc)) ok('注销接口不再对可能为空的邮箱调 toLowerCase');
    else bad('注销接口仍对 user.email 调 toLowerCase(email 可空时会崩)');

    // 7.7 设置页要把四个标识字段传给组件(否则确认码取不到)
    const settingsPage = readSrc('src/app/(dashboard)/dashboard/settings/page.tsx');
    const missing = ['phone', 'idCard', 'unifiedCreditCode'].filter((f) => !settingsPage.includes(f));
    if (missing.length === 0) {
      ok('设置页把 phone/idCard/unifiedCreditCode 传给了表单');
    } else {
      bad('设置页没传全标识字段(注销确认码会取不到)', missing.join(' | '));
    }
    // 7.8 设置页的标识**必须脱敏** —— 页面上不出现完整标识
    const settingsForm = readSrc('src/components/modules/SettingsForm.tsx');
    if (/maskEmail\(/.test(settingsForm) && !/邮箱:\s*\{user\.email\}/.test(settingsForm)) {
      ok('设置页的邮箱也是脱敏显示(不摆完整邮箱)');
    } else {
      bad('设置页还在显示完整邮箱');
    }
  }

  // ============================================================
  // 8 反证组: 把 bug 改回去, 判据必须报红
  // ============================================================
  section('8 反证组: 改坏之后判据必须报红');

  /**
   * 变异 → 重跑关键判据 → 必须报错。
   * ⚠ 每条变异都必须是**唯一锚点**的替换: 命中多处会同时改坏别的东西,
   *   反证就分不清是"判据抓到了"还是"别的东西坏了"。
   */
  function mutate(rel, fn) {
    const p = path.join(ROOT, rel);
    const before = fs.readFileSync(p, 'utf8');
    const after = fn(before);
    if (after === before) throw new Error('变异没有生效: ' + rel);
    fs.writeFileSync(p, after, 'utf8');
    return { restore: () => fs.writeFileSync(p, before, 'utf8') };
  }

  /** 关键判据集合(反证共用) —— 任一报错即"抓到了" */
  function judge(rel, checks) {
    const src = rel === 'src/lib/account-identifier.ts' ? readRaw(rel) : readSrc(rel);
    return checks(src);
  }

  // 8.1 校验函数恒真(什么都通过) → 校验判据必须报红
  {
    const target = 'src/lib/account-identifier.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          /export function isValidIdCard\(raw: string\): boolean \{[\s\S]*?\n\}/,
          'export function isValidIdCard(raw: string): boolean {\n  return true;\n}',
        ),
      );
      const broken = loadTs(target);
      const accepted = ['110105194912310021', '1101051949123100'].filter((id) =>
        broken.isValidIdCard(id),
      );
      if (accepted.length > 0) {
        ok('反证1: 把身份证校验改成恒真 → 判据报红(抓到 ' + accepted.length + ' 个坏号)');
      } else {
        bad('反证1: 身份证校验改成恒真后判据仍然全绿(恒绿守卫 = 没有守卫)');
      }
    } catch (e) {
      bad('反证1: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.2 归一化两边不一致(登录端改成不归一手机号) → 归一判据必须报红
  {
    const target = 'src/lib/auth.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace('{ phone: normalizePhone(identifier) }', '{ phone: identifier.trim() }'),
      );
      const src = readSrc(target);
      const broke = !/phone:\s*normalizePhone\(/.test(src);
      if (broke) ok('反证2: 登录端去掉手机号归一化 → 判据报红');
      else bad('反证2: 判据没抓到归一化不一致');
    } catch (e) {
      bad('反证2: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.3 查重条件塞回 { email: null } → 查重判据必须报红
  {
    const target = 'src/app/api/auth/register/route.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          'const identifierClauses: Record<string, string>[] = [];',
          'const identifierClauses: Record<string, string>[] = [];\n  identifierClauses.push({ email: null } as never);',
        ),
      );
      const src = readSrc(target);
      const broke = /\{\s*email\s*:\s*null\s*\}/.test(src);
      if (broke) ok('反证3: 查重里塞回 { email: null } → 判据报红');
      else bad('反证3: 判据没抓到 { email: null }');
    } catch (e) {
      bad('反证3: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.4 登录改成"猜一类再查单列" → 四列齐查判据必须报红
  {
    const target = 'src/lib/auth.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          /\{ phone: normalizePhone\(identifier\) \},\n\s*\{ idCard: normalizeIdCard\(identifier\) \},\n\s*\{ unifiedCreditCode: normalizeUnifiedCreditCode\(identifier\) \},\n\s*\{ email: normalizeEmail\(identifier\) \},/,
          '{ phone: normalizePhone(identifier) },',
        ),
      );
      const src = readSrc(target);
      const broke =
        !/idCard:\s*normalizeIdCard\(/.test(src) || !/email:\s*normalizeEmail\(/.test(src);
      if (broke) ok('反证4: 登录改成只查一列 → 判据报红');
      else bad('反证4: 判据没抓到"猜一类只查一列"');
    } catch (e) {
      bad('反证4: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.5 隐私政策改回"不存储身份证号" → 口径判据必须报红
  {
    const target = 'src/app/marketing/privacy/page.tsx';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          '我们不存储您的银行卡号、支付密码等支付凭证信息',
          '我们不存储您的银行卡、身份证号等敏感支付信息',
        ),
      );
      const src = stripComments(readRaw(target));
      const broke = /我们不存储您的银行卡、身份证号/.test(src);
      if (broke) ok('反证5: 隐私政策改回「不存储身份证号」→ 判据报红');
      else bad('反证5: 判据没抓到与事实冲突的隐私政策表述');
    } catch (e) {
      bad('反证5: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.6 年龄闸门被摘掉 → 年龄判据必须报红
  // ⚠ 年龄闸门第三十六版起住在 src/lib/register-schema.ts(校验规则抽出去了)
  {
    const target = 'src/lib/register-schema.ts';
    let m = null;
    try {
      m = mutate(target, (s) => s.replace(/isIdCardAdult\(idv\.value\)/g, 'true'));
      const src = readSrc(target);
      const broke = !/isIdCardAdult\(/.test(src);
      if (broke) ok('反证6: 校验链路上摘掉年龄闸门 → 判据报红');
      else bad('反证6: 判据没抓到年龄闸门被摘掉');
    } catch (e) {
      bad('反证6: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.7 分档校验被绕过(法人档也收手机号) → 分档判据必须报红
  {
    const target = 'src/lib/account-identifier.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          "if (accountType === 'corporate') {",
          "if (false) {",
        ),
      );
      const broken = loadTs(target);
      const r = broken.validateIdentifierForAccountType('corporate', '13812345678');
      const broke = r.ok === true;
      if (broke) ok('反证7: 法人档改成也收手机号 → 判据报红');
      else bad('反证7: 判据没抓到分档校验被绕过');
    } catch (e) {
      bad('反证7: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // 8.8 「空串 = 没填」被改回 min(1) → schema 行为判据必须报红
  // ⚠ 这就是本轮真实踩到的坑: 姓名收进「补充信息(选填)」折叠区后,
  //   不填的人前端发的是空串, min(1) 会让不填的人直接注册失败。
  {
    const target = 'src/lib/register-schema.ts';
    let m = null;
    try {
      m = mutate(target, (s) =>
        s.replace(
          /name: optionalText\(60, '姓名'\),/,
          "name: z.string().min(1).optional(),",
        ),
      );
      const outDir = path.join(ROOT, 'node_modules', '.cache', 'acc-guard-mut-' + process.pid);
      fs.mkdirSync(outDir, { recursive: true });
      const comp = (rel, name) => {
        const out = ts.transpileModule(fs.readFileSync(path.join(ROOT, rel), 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
          fileName: name + '.ts',
        }).outputText;
        const t = path.join(outDir, name + '.js');
        fs.writeFileSync(t, out, 'utf8');
        return t;
      };
      comp('src/lib/password-policy.ts', 'password-policy');
      comp('src/lib/account-identifier.ts', 'account-identifier');
      const broken = require(comp(target, 'register-schema'));
      const r = broken.registerSchema.safeParse({
        accountType: 'personal',
        identifier: '13812345678',
        password: 'Abcd1234!xyz',
        name: '',
        companyName: '',
        captchaId: 'x',
        captchaAnswer: '1234',
      });
      rmrf(outDir);
      if (r.success === false) {
        ok('反证8: 「空串 = 没填」被改回 min(1) → 判据报红(不填姓名就注册失败)');
      } else {
        bad('反证8: 判据没抓到「空串被当成填错了」这个坑');
      }
    } catch (e) {
      bad('反证8: 变异失败', e.message);
    } finally {
      if (m) m.restore();
    }
  }

  // ============================================================
  console.log('');
  console.log('════════════════════════════════');
  console.log('  通过 ' + passed + ' / 失败 ' + failed);
  if (failed) {
    console.log('  失败项:');
    for (const f of failureNames) console.log('   - ' + f);
  }
  console.log('════════════════════════════════');
  rmrf(WORK);
  process.exit(failed ? 1 : 0);
})();
