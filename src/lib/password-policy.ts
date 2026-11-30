// =====================================================
// 注册口令强度策略 (单一数据源)
// =====================================================
// 2026-11-19 · 平台能力架构与数据安全分析报告 #19
//   原状: 注册接口只要求"≥ 8 位", password123 / 12345678 / qwertyui
//         这类一猜就中的口令也能注册。
//
// 为什么自己写, 不装 zxcvbn 之类的库:
//   1. 硬约束是不引入新的 npm 依赖;
//   2. 也不能在注册时去查远程泄露口令库 —— 生产环境每次注册都出网,
//      等于把自家可用性和用户口令一起交给第三方;
//   所以用「常见弱口令表 + 易猜模式规则」自建一份。
//   规则与提示文案全部集中在本文件, 服务端强制执行, 前端要提示就 import 同一份。
//
// 三条边界 (别把这条策略做成"复杂度考试"):
//   - 不做"必须同时含大小写+数字+符号"的组合要求:
//     NIST 的口径是长度优先, 硬性组合会把 correcthorsebatterystaple
//     这种真正的好口令也毙掉, 用户只会去凑 "Abc123!@#";
//   - 只挡**确实容易被猜**的形态(常见弱口令 / 连续 / 重复 / 键盘序列 / 纯数字);
//   - 误杀要压到最低: 正常口令必须能过(见 tests/unit/password-policy.test.cjs)。
// =====================================================

/** 最短长度 (与注册页 label「密码(≥ 8 位)」一致; 要改得连前端一起改) */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * 最长字节数 (72)
 * bcrypt 只取前 72 字节, 再长也不增加强度 —— 与其悄悄截断, 不如直接拒掉。
 */
export const PASSWORD_MAX_BYTES = 72;

/**
 * 判定阈值 (集中定义, 改这里就改整套判定)
 *
 * 为什么连续序列对长密码放宽:
 *   4 位连续(abcd / 1234)在长密码里是很常见的正常片段, 一刀切会误杀;
 *   但如果口令本身就短(≤ shortMaxLength), 那 4 位连续几乎就是整个口令, 必须拒。
 *   5 位以上连续(any length)没有这个争议, 一律拒。
 */
export const PASSWORD_LIMITS = {
  /** 短口令里出现这么长的连续序列就拒 */
  seqMinRun: 4,
  /** 任何长度下都拒的连续序列长度 */
  seqRun: 5,
  /** 短口令的长度上限 (≤ 这个长度时按 seqMinRun 判) */
  shortMaxLength: 10,
  /** 连续重复字符的最短长度 */
  repeatCharRun: 4,
  /** 重复片段的最短块长 */
  repeatBlockLen: 3,
  /** 键盘序列的最短长度 */
  keyboardRun: 5,
} as const;

/**
 * 规则开关 —— 集中在一处, 关掉某条就是放宽。
 * 单测的反证就靠把它改回 false: 规则一旦被放宽, 对应的"必须拒"断言就会红。
 */
export const PASSWORD_RULE_FLAGS = {
  common: true,      // 常见弱口令表
  numericOnly: true, // 纯数字
  sequential: true,  // 连续序列 (1234 / abcd)
  repeatChar: true,  // 连续重复字符 (aaaa)
  repeatBlock: true, // 重复片段 (abcabc)
  keyboard: true,    // 键盘序列 (qwerty / asdfgh)
} as const;

export type PasswordRuleCode =
  | 'too_short'
  | 'too_long'
  | 'weak_common'
  | 'numeric_only'
  | 'sequential'
  | 'repeat_char'
  | 'repeat_block'
  | 'keyboard';

/**
 * 提示文案 (集中定义, 路由里不许再散写第二份)
 * 口径: 如实说明哪里不行, 不编造"强度评估失败"这种含糊话, 也不承诺做不到的事。
 */
export const PASSWORD_RULE_MESSAGES: Record<PasswordRuleCode, string> = {
  too_short: `密码至少 ${PASSWORD_MIN_LENGTH} 位`,
  too_long: `密码过长, 最多 ${PASSWORD_MAX_BYTES} 字节`,
  weak_common: '密码过于常见, 请换一个更独特的密码',
  numeric_only: '密码不能只有数字, 请混合使用字母和数字',
  sequential: '密码包含连续序列(如 1234 / abcd), 请把顺序打乱',
  repeat_char: '密码包含连续重复字符(如 aaaa), 请更换',
  repeat_block: '密码包含重复片段(如 abcabc), 请更换',
  keyboard: '密码包含键盘序列(如 qwerty), 请更换',
};

export type PasswordCheckResult =
  | { ok: true }
  | { ok: false; code: PasswordRuleCode; message: string };

// ------------------------------------------------------------
// 常见弱口令表
// ------------------------------------------------------------
// 只收"真会被撞库/猜中"的词, 不收普通英文单词 ——
// 词表越泛, 误杀正常口令的概率越高。
// 追加数字的变体(password1 / admin2026)由"去尾数字"规则统一兜住, 不必逐个列。
const COMMON_PASSWORD_WORDS = [
  // 键盘 / 序列类
  // ⚠ 纯键盘行与纯连号(qwertyui / 1qaz2wsx / 987654321 / abcd1234)不在这里列 ——
  //   它们由下面的键盘序列规则、连续序列规则统一兜, 词表只留"词",
  //   免得同一个弱口令被两条规则重复登记(提示会不准)。
  'qwerty', 'asdfgh', 'zxcvbn', 'zxcvbnm',
  'qazwsx', 'zaq12wsx', 'qazxsw', '1q2w3e', 'q1w2e3r4',
  'qweasd', 'qweasdzxc', 'qwe123', 'qwe123456', 'zxc123', 'asd123', 'asd123456',
  'asdf1234', 'zxcv1234', 'qwer1234', '1234qwer',
  // 词类 (泄露库里最高频的一批)
  'password', 'passwd', 'pass', 'pwd', 'admin', 'administrator', 'root', 'toor',
  'superadmin', 'sysadmin', 'user', 'guest', 'test', 'testing', 'demo', 'changeme',
  'letmein', 'welcome', 'iloveyou', 'iloveu', 'loveyou', 'trustno1', 'whatever',
  'hello', 'secret', 'master', 'shadow', 'sunshine', 'princess', 'superman',
  'batman', 'dragon', 'monkey', 'football', 'baseball', 'soccer', 'hockey',
  'killer', 'access', 'pepper', 'charlie', 'daniel', 'andrew', 'jessica',
  'michael', 'jennifer', 'jordan', 'harley', 'ranger', 'buster', 'thomas',
  'robert', 'george', 'abc', 'abc123', 'abcdef', 'a123456', 'aa123456',
  // 数字类
  '123456', '1234567', '12345678', '123456789', '1234567890', '123123',
  '111111', '000000', '666666', '888888', '11111111', '00000000', '66666666',
  '88888888', '12341234', '159753', '147258369',
  // 中文用户常见写法
  '520520', '5201314', '1314520', 'woaini', 'woaini520', 'aini', 'nihao',
  'mima', 'zhongguo',
  // 带常见变体的整串
  'password1', 'password123', 'password1234', 'admin123', 'admin1234',
  'admin12345', 'root123', 'test123', 'test1234', 'guest123', 'demo123',
  'user123', 'qwerty123', 'secret123', 'hello123', 'letmein123', 'welcome1',
  'abc123456', '1q2w3e4r5t', 'p@ssw0rd', 'p@ssword', 'passw0rd', 'p455w0rd',
  'adm1n', '@dmin',
];

const COMMON_PASSWORD_SET = new Set(COMMON_PASSWORD_WORDS);

/** 「结尾是常见词」只查 ≥5 位的词: 更短的词(如 test)会误杀 contest 这类正常口令 */
const COMMON_TAIL_WORDS = COMMON_PASSWORD_WORDS.filter((w) => w.length >= 5);

// ------------------------------------------------------------
// 归一化: 把大小写、符号、数字替换带来的变体收敛到同一个形态
// ------------------------------------------------------------
const SYMBOL_TO_LETTER: Record<string, string> = {
  '@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '*': 'x', '#': 'h',
  '(': 'c', ')': 'c',
};
const DIGIT_TO_LETTER: Record<string, string> = {
  '0': 'o', '1': 'i', '2': 'z', '3': 'e', '4': 'a',
  '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g',
};

/** 去符号 + 转小写 (保留字母/数字/汉字) */
function stripNonAlnum(password: string): string {
  return password.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

/** 形近替换: p@ssw0rd → password */
function canonicalize(password: string): string {
  return password
    .toLowerCase()
    .replace(/[@$!|+*#()]/g, (c) => SYMBOL_TO_LETTER[c] ?? '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')
    .replace(/[0-9]/g, (d) => DIGIT_TO_LETTER[d] ?? d);
}

/** 是否命中常见弱口令(含大小写/符号/追加数字等常见变体) */
export function isCommonPassword(password: string): boolean {
  const stripped = stripNonAlnum(password);
  if (!stripped) return false;
  // 末尾追加的数字是泄露库里最常见的加料方式, 去掉再比一次
  const noTail = stripped.replace(/\d+$/, '');
  const canonical = canonicalize(password);
  const canonicalNoTail = canonicalize(noTail);

  if (COMMON_PASSWORD_SET.has(stripped)) return true;
  if (COMMON_PASSWORD_SET.has(canonical)) return true;
  if (noTail.length > 0 && COMMON_PASSWORD_SET.has(noTail)) return true;
  if (noTail.length > 0 && COMMON_PASSWORD_SET.has(canonicalNoTail)) return true;
  // 结尾就是常见词 (mypassword / myadmin)
  for (const w of COMMON_TAIL_WORDS) {
    if (noTail.length >= w.length && noTail.endsWith(w)) return true;
  }
  return false;
}

// ------------------------------------------------------------
// 易猜模式
// ------------------------------------------------------------
const DIGITS = '0123456789';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** 最长的升序/降序连续片段长度 (数字或字母各算一次) */
function longestSequentialRun(password: string, seq: string): number {
  const s = password.toLowerCase();
  let best = 1;
  let up = 1;
  let down = 1;
  for (let i = 1; i < s.length; i++) {
    const prev = seq.indexOf(s[i - 1]);
    const cur = seq.indexOf(s[i]);
    if (prev < 0 || cur < 0) {
      up = 1;
      down = 1;
      continue;
    }
    up = cur === prev + 1 ? up + 1 : 1;
    down = cur === prev - 1 ? down + 1 : 1;
    if (up > best) best = up;
    if (down > best) best = down;
  }
  return best;
}

/** 连续序列 (1234 / 4321 / abcd) */
export function hasSequentialPattern(password: string): boolean {
  const run = Math.max(
    longestSequentialRun(password, DIGITS),
    longestSequentialRun(password, LETTERS),
  );
  if (run >= PASSWORD_LIMITS.seqRun) return true;
  if (run >= PASSWORD_LIMITS.seqMinRun) {
    // 口令本身就短时, 4 位连续几乎就是整个口令 → 拒;
    // 口令长时 "abcd"/"1234" 只是常见片段, 拒了就是误杀。
    return stripNonAlnum(password).length <= PASSWORD_LIMITS.shortMaxLength;
  }
  return false;
}

/** 连续重复字符 (aaaa / 1111) */
export function hasRepeatedChars(password: string): boolean {
  const s = password.toLowerCase();
  let run = 1;
  for (let i = 1; i < s.length; i++) {
    run = s[i] === s[i - 1] ? run + 1 : 1;
    if (run >= PASSWORD_LIMITS.repeatCharRun) return true;
  }
  return false;
}

/**
 * 重复片段 (abcabc / 121212)
 * 2 位片段要重复 3 次才拒 —— 只重复 2 次(如 abab)误杀面太大。
 */
export function hasRepeatedBlock(password: string): boolean {
  const s = password.toLowerCase();
  for (let len = 2; len * 2 <= s.length; len++) {
    for (let i = 0; i + len * 2 <= s.length; i++) {
      const block = s.slice(i, i + len);
      let reps = 1;
      let j = i + len;
      while (j + len <= s.length && s.slice(j, j + len) === block) {
        reps++;
        j += len;
      }
      if (len >= PASSWORD_LIMITS.repeatBlockLen && reps >= 2) return true;
      if (len === 2 && reps >= 3) return true;
    }
  }
  return false;
}

/** 键盘行与常见斜向序列 */
const KEYBOARD_ROWS = [
  'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890',
  '1qaz2wsx3edc', '1q2w3e4r5t', 'qazwsxedc', 'zaq12wsx',
  'poiuytrewq', 'lkjhgfdsa', 'mnbvcxz',
];

/** 键盘序列 (qwerty / asdfgh / zxcvbn / 1qaz2wsx) */
export function hasKeyboardSequence(password: string): boolean {
  const s = password.toLowerCase();
  for (const row of KEYBOARD_ROWS) {
    for (const r of [row, [...row].reverse().join('')]) {
      for (let i = 0; i + PASSWORD_LIMITS.keyboardRun <= r.length; i++) {
        if (s.includes(r.slice(i, i + PASSWORD_LIMITS.keyboardRun))) return true;
      }
    }
  }
  return false;
}

/** 纯数字 (手机号 / 生日 / 连号都是同一个坑) */
export function isNumericOnly(password: string): boolean {
  const stripped = stripNonAlnum(password);
  return stripped.length > 0 && /^[0-9]+$/.test(stripped);
}

// ------------------------------------------------------------
// 对外入口
// ------------------------------------------------------------
/**
 * 口令强度校验 (服务端必须调用)
 *
 * 返回第一条不满足的规则 + 如实的中文提示; 全部通过则返回 { ok: true }。
 * 规则判定顺序 = 提示的优先级: 先说最"要命"的那条(太短 / 常见 / 纯数字)。
 */
export function checkPasswordStrength(password: string): PasswordCheckResult {
  const fail = (code: PasswordRuleCode): PasswordCheckResult => ({
    ok: false,
    code,
    message: PASSWORD_RULE_MESSAGES[code],
  });

  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return fail('too_short');
  }
  // 按字节算: bcrypt 的上限是 72 字节, 中文一个字就是 3 字节
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return fail('too_long');
  }
  if (PASSWORD_RULE_FLAGS.common && isCommonPassword(password)) {
    return fail('weak_common');
  }
  if (PASSWORD_RULE_FLAGS.numericOnly && isNumericOnly(password)) {
    return fail('numeric_only');
  }
  if (PASSWORD_RULE_FLAGS.sequential && hasSequentialPattern(password)) {
    return fail('sequential');
  }
  if (PASSWORD_RULE_FLAGS.repeatChar && hasRepeatedChars(password)) {
    return fail('repeat_char');
  }
  if (PASSWORD_RULE_FLAGS.repeatBlock && hasRepeatedBlock(password)) {
    return fail('repeat_block');
  }
  if (PASSWORD_RULE_FLAGS.keyboard && hasKeyboardSequence(password)) {
    return fail('keyboard');
  }
  return { ok: true };
}

/**
 * 规则说明 (给前端提示 / 文档用)
 * 单一数据源: 前端要显示"密码要求"时读这里, 不要另抄一份。
 */
export function describePasswordPolicy(): {
  minLength: number;
  maxBytes: number;
  rules: string[];
} {
  const rules: string[] = [`长度 ${PASSWORD_MIN_LENGTH}~${PASSWORD_MAX_BYTES} 字节`];
  if (PASSWORD_RULE_FLAGS.common) rules.push('不能用常见弱口令');
  if (PASSWORD_RULE_FLAGS.numericOnly) rules.push('不能只有数字');
  if (PASSWORD_RULE_FLAGS.sequential) rules.push('不能是连续序列');
  if (PASSWORD_RULE_FLAGS.repeatChar) rules.push('不能有连续重复字符');
  if (PASSWORD_RULE_FLAGS.repeatBlock) rules.push('不能有重复片段');
  if (PASSWORD_RULE_FLAGS.keyboard) rules.push('不能用键盘序列');
  return { minLength: PASSWORD_MIN_LENGTH, maxBytes: PASSWORD_MAX_BYTES, rules };
}
