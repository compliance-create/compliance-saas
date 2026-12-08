// =====================================================
// 账号标识 · 单一事实源 (2026-12-08 · 第三十六版)
// =====================================================
// 为什么有这个文件:
//   第三十六版把注册改成「手机号 / 居民身份证号 / 统一社会信用代码 + 密码」,
//   登录改成「任一标识都能登」。于是同一套判定规则**至少出现在三个地方**:
//     · 注册页(前端提示)
//     · 注册接口(服务端硬闸门)
//     · 登录接口(按标识查库)
//   三处各写一份 → 迟早对不上(前端放行、后端拒, 用户两头挨骂)。
//   所以规则集中在这里, 三处都 import 同一份。
//
// ⚠ 本文件是**纯函数**: 不依赖数据库、不依赖 prisma、不依赖 node API。
//   注册页是客户端组件, 要 import 它 —— 一旦这里 import 了 prisma, 客户端包会炸。
//
// 校验算法(标准出处):
//   · 居民身份证号 —— GB 11643-1999, ISO 7064:1983 MOD 11-2
//     权重 [7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2], 校验码表 ['1','0','X','9','8','7','6','5','4','3','2']
//   · 统一社会信用代码 —— GB 32100-2015, 31 进制加权和
//     字符集 '0123456789ABCDEFGHJKLMNPQRTUWXY'(去掉易混的 I O S V Z)
//     权重 [1,3,9,27,19,26,16,17,20,29,25,13,8,24,10,30,28]
//
// ⚠ 等价实现(本文件采用)与"算校验码再比对"完全等价, 但更短、更不容易写错:
//   · 身份证: 18 位**全部**参与加权(第 18 位权重 1, X 记作 10), sum % 11 === 1
//   · 信用代码: 18 位**全部**参与加权(第 18 位权重 1), sum % 31 === 0
//   已用标准示例逐个验算过(见 tests/unit/account-identifier.test.cjs):
//     11010519491231002X ✓ / 440524188001010014 ✓ / 91350100M000100Y43 ✓ / 92330783MA29QJ0F5X ✓
// =====================================================

/** 账号档位 */
export type AccountType = 'personal' | 'lawyer' | 'corporate';

/** 全部档位(注册页 Tab 顺序 = 这个顺序) */
export const ACCOUNT_TYPES: readonly AccountType[] = ['personal', 'lawyer', 'corporate'] as const;

/** 档位 → 界面标签 */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  personal: '个人用户',
  lawyer: '律师用户',
  corporate: '法人用户',
};

/** 档位 → 该档用哪种标识做登录账号 */
export const ACCOUNT_TYPE_IDENTIFIER_FIELD: Record<AccountType, 'phoneOrIdCard' | 'unifiedCreditCode'> =
  {
    personal: 'phoneOrIdCard',
    lawyer: 'phoneOrIdCard',
    corporate: 'unifiedCreditCode',
  };

/** 该档的标识输入框 placeholder(与截图一致) */
export const ACCOUNT_TYPE_PLACEHOLDER: Record<AccountType, string> = {
  personal: '请输入手机号/居民身份证号',
  lawyer: '请输入手机号/居民身份证号',
  corporate: '请输入统一社会信用代码',
};

// ------------------------------------------------------------
// 身份证号 (GB 11643)
// ------------------------------------------------------------
/** 前 17 位加权因子 */
const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
/** 校验码表: 余数 → 校验字符 */
const ID_CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

/**
 * 归一化身份证号: 去空格、末位 x → X
 * (用户从小票/聊天记录里复制出来常带空格或小写 x)
 */
export function normalizeIdCard(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** 身份证号格式与校验位是否合法 */
export function isValidIdCard(raw: string): boolean {
  const id = normalizeIdCard(raw);
  if (!/^\d{17}[\dX]$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * ID_WEIGHTS[i];
  // 第 18 位按权重 1 计入(X 记作 10), 整体对 11 取模必须等于 1
  sum += (id[17] === 'X' ? 10 : Number(id[17])) * 1;
  return sum % 11 === 1;
}

/** 身份证号校验码(用于生成/展示, 校验时用 isValidIdCard) */
export function idCardCheckCode(raw17: string): string | null {
  const id = normalizeIdCard(raw17).slice(0, 17);
  if (!/^\d{17}$/.test(id)) return null;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * ID_WEIGHTS[i];
  return ID_CHECK_CODES[sum % 11];
}

/**
 * 从身份证号里取出出生日期(第 7~14 位, YYYYMMDD)。
 * 非法返回 null。
 */
export function idCardBirthDate(raw: string): Date | null {
  const id = normalizeIdCard(raw);
  if (!/^\d{17}[\dX]$/.test(id)) return null;
  const y = Number(id.slice(6, 10));
  const m = Number(id.slice(10, 12));
  const d = Number(id.slice(12, 14));
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  // 反查: Date 会把 2 月 30 日滚到 3 月, 那种日期要判非法
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

/**
 * 身份证号对应的持有人是否已满 minAge 周岁。
 *
 * ⚠ 为什么注册要卡年龄:
 *   第三十六版起个人/律师档可以用居民身份证号注册 —— 于是平台**真的在收身份证号**,
 *   而未成年人个人信息属于敏感个人信息, 需要单独同意。平台不面向未成年人,
 *   那就不能只在隐私政策里写一句, 必须**在服务端真的拦住**。
 *   这是"规则写进代码"的例子: 政策页写「不面向未成年人」, 注册接口就必须拒。
 */
export function isIdCardAdult(raw: string, minAge = 18, now: Date = new Date()): boolean {
  const birth = idCardBirthDate(raw);
  if (!birth) return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age >= minAge;
}

// ------------------------------------------------------------
// 统一社会信用代码 (GB 32100)
// ------------------------------------------------------------
/** 31 个合法字符(刻意去掉 I O S V Z —— 与数字易混) */
export const USCC_CHARSET = '0123456789ABCDEFGHJKLMNPQRTUWXY';
/** 前 17 位加权因子 */
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28];

/** 归一化统一社会信用代码: 去空格、转大写 */
export function normalizeUnifiedCreditCode(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** 统一社会信用代码格式与校验位是否合法 */
export function isValidUnifiedCreditCode(raw: string): boolean {
  const code = normalizeUnifiedCreditCode(raw);
  if (code.length !== 18) return false;
  let sum = 0;
  for (let i = 0; i < 18; i++) {
    const idx = USCC_CHARSET.indexOf(code[i]);
    if (idx === -1) return false; // 含 I/O/S/V/Z 等非法字符
    const w = i < 17 ? USCC_WEIGHTS[i] : 1;
    sum += idx * w;
  }
  return sum % 31 === 0;
}

// ------------------------------------------------------------
// 手机号
// ------------------------------------------------------------
/**
 * 归一化手机号: 去空格/横线
 * (国内手机号 11 位, 1 开头, 第二位 3-9)
 */
export function normalizePhone(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/[\s-]/g, '');
}

/** 手机号是否合法(1 开头 + 第二位 3-9 + 共 11 位) */
export function isValidPhone(raw: string): boolean {
  return /^1[3-9]\d{9}$/.test(normalizePhone(raw));
}

// ------------------------------------------------------------
// 邮箱(存量账号仍然用它登录)
// ------------------------------------------------------------
/** 归一化邮箱: 去空格、转小写 */
export function normalizeEmail(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

/** 邮箱格式是否合法(只做基本形态校验, 不试图实现 RFC 5322) */
export function isValidEmail(raw: string): boolean {
  const e = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

// ------------------------------------------------------------
// 标识分类
// ------------------------------------------------------------
export type IdentifierKind = 'phone' | 'idCard' | 'unifiedCreditCode' | 'email';

/**
 * 判断一段输入属于哪类标识。
 *
 * ⚠⚠⚠ 为什么登录时**不能**靠这个函数来决定查哪个字段:
 *   全数字的 18 位串里, 约 0.3% 既能通过身份证校验、又能通过信用代码校验
 *   (实测 20 万样本里有 588 个同时通过)。靠"猜"去查库, 这种号会登错账号。
 *   → 登录的做法是: **四个字段一起查**(见 src/lib/auth.ts), 谁匹配上就是谁。
 *   → 本函数只用于「输入框提示」与「注册时按 Tab 分档校验」, 不用于查库。
 */
export function classifyIdentifier(raw: string): IdentifierKind | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (isValidPhone(s)) return 'phone';
  if (isValidIdCard(s)) return 'idCard';
  if (isValidUnifiedCreditCode(s)) return 'unifiedCreditCode';
  if (isValidEmail(s)) return 'email';
  return null;
}

/** 各类标识的显示名 */
export const IDENTIFIER_KIND_LABELS: Record<IdentifierKind, string> = {
  phone: '手机号',
  idCard: '居民身份证号',
  unifiedCreditCode: '统一社会信用代码',
  email: '邮箱',
};

/** 手机号归一化后的展示(中间四位打码) */
export function maskPhone(raw: string): string {
  const p = normalizePhone(raw);
  if (p.length !== 11) return p;
  return p.slice(0, 3) + '****' + p.slice(7);
}

/** 身份证号归一化后的展示(只留前 6 位与后 4 位) */
export function maskIdCard(raw: string): string {
  const id = normalizeIdCard(raw);
  if (id.length !== 18) return id;
  return id.slice(0, 6) + '********' + id.slice(14);
}

/** 统一社会信用代码归一化后的展示(只留前 4 位与后 4 位) */
export function maskUnifiedCreditCode(raw: string): string {
  const c = normalizeUnifiedCreditCode(raw);
  if (c.length !== 18) return c;
  return c.slice(0, 4) + '**********' + c.slice(14);
}

/** 邮箱展示(只留首字母与域名) */
export function maskEmail(raw: string): string {
  const e = normalizeEmail(raw);
  const at = e.indexOf('@');
  if (at <= 0) return e;
  return e.slice(0, 1) + '***' + e.slice(at);
}

/**
 * 任意标识的脱敏展示(登录页/设置页显示"你的登录账号"用)。
 * 脱敏是**默认**行为 —— 页面上不出现完整身份证号/手机号。
 */
export function maskIdentifier(raw: string, kind?: IdentifierKind): string {
  const k = kind ?? classifyIdentifier(raw);
  switch (k) {
    case 'phone':
      return maskPhone(raw);
    case 'idCard':
      return maskIdCard(raw);
    case 'unifiedCreditCode':
      return maskUnifiedCreditCode(raw);
    case 'email':
      return maskEmail(raw);
    default:
      return String(raw ?? '').trim();
  }
}

// ------------------------------------------------------------
// 注册档位校验
// ------------------------------------------------------------
export type IdentifierValidation =
  | { ok: true; kind: 'phone' | 'idCard'; value: string }
  | { ok: true; kind: 'unifiedCreditCode'; value: string }
  | { ok: false; message: string };

/**
 * 按注册档位校验标识输入。
 *
 * ⚠ 为什么必须按档位校验, 不能"猜":
 *   个人/律师档接受「手机号 **或** 居民身份证号」(截图里是同一个输入框),
 *   法人档只接受统一社会信用代码。
 *   同一串输入在不同档位下的合法形态不同, 所以校验必须由**档位**驱动。
 *
 * @param accountType 注册页选中的档位
 * @param raw 用户输入
 */
export function validateIdentifierForAccountType(
  accountType: AccountType,
  raw: string,
): IdentifierValidation {
  const s = String(raw ?? '').trim();
  if (!s) {
    return {
      ok: false,
      message:
        accountType === 'corporate'
          ? '请输入统一社会信用代码'
          : '请输入手机号或居民身份证号',
    };
  }

  if (accountType === 'corporate') {
    const code = normalizeUnifiedCreditCode(s);
    if (!isValidUnifiedCreditCode(code)) {
      return { ok: false, message: '统一社会信用代码不正确(18 位, 含校验位)' };
    }
    return { ok: true, kind: 'unifiedCreditCode', value: code };
  }

  // personal / lawyer: 手机号 或 身份证号
  const phone = normalizePhone(s);
  if (isValidPhone(phone)) return { ok: true, kind: 'phone', value: phone };

  const idCard = normalizeIdCard(s);
  if (isValidIdCard(idCard)) return { ok: true, kind: 'idCard', value: idCard };

  return {
    ok: false,
    message: '请输入正确的手机号或居民身份证号',
  };
}

/**
 * 校验登录用的标识(任一类型都行)。
 * 与注册不同: 登录必须**四类都认**, 所以这里逐类试, 都失败才算不合法。
 */
export function validateLoginIdentifier(raw: string): {
  ok: boolean;
  message?: string;
} {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, message: '请输入手机号 / 身份证号 / 统一社会信用代码 / 邮箱' };
  if (isValidPhone(s) || isValidIdCard(s) || isValidUnifiedCreditCode(s) || isValidEmail(s)) {
    return { ok: true };
  }
  return { ok: false, message: '请输入正确的手机号 / 身份证号 / 统一社会信用代码 / 邮箱' };
}

/** 账号档位是否合法 */
export function isValidAccountType(raw: unknown): raw is AccountType {
  return typeof raw === 'string' && (ACCOUNT_TYPES as readonly string[]).includes(raw);
}

// ------------------------------------------------------------
// 账号的主标识: 选取 / 展示 / 注销确认码
// ------------------------------------------------------------
/** 一个账号身上可能带的四类标识 */
export type AccountIdentifierFields = {
  email?: string | null;
  phone?: string | null;
  idCard?: string | null;
  unifiedCreditCode?: string | null;
};

/**
 * 选出这个账号的**主标识**(登录时用的那个)。
 *
 * ⚠ 优先级说明: 手机号 > 身份证号 > 统一社会信用代码 > 邮箱。
 *   新账号按注册档位只会带其中一个; 老账号只有邮箱。
 *   手机号排最前是因为个人/律师档里它比身份证号更常被用来登录。
 */
export function pickPrimaryIdentifier(
  fields: AccountIdentifierFields,
): { kind: IdentifierKind; value: string } | null {
  const phone = fields.phone ? normalizePhone(fields.phone) : '';
  if (phone) return { kind: 'phone', value: phone };
  const idCard = fields.idCard ? normalizeIdCard(fields.idCard) : '';
  if (idCard) return { kind: 'idCard', value: idCard };
  const uscc = fields.unifiedCreditCode ? normalizeUnifiedCreditCode(fields.unifiedCreditCode) : '';
  if (uscc) return { kind: 'unifiedCreditCode', value: uscc };
  const email = fields.email ? normalizeEmail(fields.email) : '';
  if (email) return { kind: 'email', value: email };
  return null;
}

/**
 * 账号标识的**脱敏展示**(给设置页/侧边栏/后台用)。
 * 拿不到任何标识时返回空串 —— 调用方自己决定显示什么。
 */
export function accountDisplayMask(fields: AccountIdentifierFields): string {
  const primary = pickPrimaryIdentifier(fields);
  if (!primary) return '';
  return maskIdentifier(primary.value, primary.kind);
}

/**
 * 页面上显示的**账号称呼**(欢迎语、侧边栏用户区用)。
 *
 * ⚠ 为什么不能写成 `user.name ?? user.email`:
 *   email 现在可空 —— 新账号根本没有邮箱, 那个表达式会渲染出一个空白,
 *   页面看着像"没登录"或"账号丢失"。所以兜底链是:
 *   姓名 → 脱敏后的账号标识 → 固定文案。
 */
export function accountDisplayName(
  fields: AccountIdentifierFields & { name?: string | null },
): string {
  const name = fields.name ? String(fields.name).trim() : '';
  if (name) return name;
  const mask = accountDisplayMask(fields);
  if (mask) return mask;
  return '未设置账号';
}

/**
 * 注销账号的**确认码**: 主标识的末 4 位(统一转大写)。
 *
 * ⚠ 为什么只要末 4 位, 而不是整个标识:
 *   注销接口已经 requireUser() 过了 —— **身份早就验过了**,
 *   这个确认框防的是"手滑点错", 不是"冒充"。
 *   而主标识可能是 18 位身份证号 —— 要求用户逐字敲一遍既折磨,
 *   又逼着页面把完整身份证号显示在屏幕上(那才是真的 PII 泄露)。
 *   末 4 位足够区分"手滑"与"故意", 又不必把完整标识摆到屏幕上。
 *
 * ⚠ 确认码由服务端算, 不入库、不下发原文 —— 前端只拿到这 4 位。
 */
export function accountConfirmSuffix(fields: AccountIdentifierFields): string {
  const primary = pickPrimaryIdentifier(fields);
  if (!primary) return '';
  const raw = primary.value.replace(/\s+/g, '');
  return raw.slice(-4).toUpperCase();
}
