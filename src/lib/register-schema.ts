// =====================================================
// 注册参数校验 schema (2026-12-08 · 第三十六版)
// =====================================================
// 为什么单独抽一个文件:
//   1. **可测**: schema 里有"空串等于没填"这种规则, 只写在路由里的话,
//      守卫只能靠正则去猜 —— 而正则猜不出 zod 的实际行为。
//      抽出来之后, 守卫可以**真的 require 它、真的喂数据进去**。
//      (踩过的坑: 原来 `name: z.string().min(1).optional()` ——
//       注册页把姓名收进「补充信息(选填)」折叠区, 不填的人前端发的是空串,
//       zod 的 optional 只放过 undefined, 空串照样判失败 → 不填就 400。
//       语义上"没填"就是没填, 不能用 min(1) 把它变成"填错了"。)
//   2. **单一事实源**: 注册路由只做"校验 → 落库", 具体规则不写在路由里。
//
// ⚠ 口令强度规则**不在这里另写一份** —— 仍然只有 src/lib/password-policy.ts 一处。
//   守卫会真跑两边的判定并逐个样本比对, 不一致就报红。
//
// ⚠ 本文件只依赖 zod 与两个纯模块, 不依赖数据库/服务端 API —— 可以被单测直接载入。
// =====================================================
import { z } from 'zod';
import { checkPasswordStrength } from './password-policy';
import {
  ACCOUNT_TYPES,
  isIdCardAdult,
  isValidAccountType,
  validateIdentifierForAccountType,
  type AccountType,
} from './account-identifier';

/** 账号类型枚举(与 ACCOUNT_TYPES 单一数据源一致) */
const accountTypeSchema = z.enum(ACCOUNT_TYPES as unknown as [AccountType, ...AccountType[]], {
  required_error: '请选择账号类型',
  invalid_type_error: '账号类型不合法',
});

/**
 * 选填的短文本字段:
 *   - 允许空串(前端空输入框发过来的是 '')
 *   - 空串 → undefined(语义: 没填, 不是"填错了")
 *   - 超长 → 报错(防超长文本进库)
 */
const optionalText = (max: number, label: string) =>
  z
    .string({ invalid_type_error: `${label}不合法` })
    .trim()
    .max(max, `${label}太长`)
    .optional()
    .transform((v) => (v ? v : undefined));

/** 注册请求体 schema */
export const registerSchema = z
  .object({
    // 账号档位: personal | lawyer | corporate —— 决定"这一档收哪种标识"
    accountType: accountTypeSchema,
    // 登录标识: 手机号 / 居民身份证号 / 统一社会信用代码
    // ⚠ 格式校验在 superRefine 里按**档位**做(见 account-identifier.ts),
    //   这里只保证"是个字符串", 具体规则由单一事实源统一判定。
    identifier: z.string({ required_error: '请输入账号标识', invalid_type_error: '请输入账号标识' }),
    // 口令强度规则集中在 src/lib/password-policy.ts (单一数据源)。
    password: z.string({ required_error: '请输入密码', invalid_type_error: '请输入密码' }),
    name: optionalText(60, '姓名'),
    companyName: optionalText(120, '公司/店铺名称'),
    industryCode: z.string().default('general'),
    // 图形验证码 (2026-11-08, 问题 #5): 注册必须有真人验证
    // ⚠ 2026-11-13 修: 只写 .min(1, '请输入验证码') 不够 ——
    //   字段**缺失**(undefined)时 zod 报的是 required_error, 用的是默认英文
    //   "Required"(2026-11-13 线上实测: 响应体里是 {"captchaId":["Required"]})。
    //   中文站点出现英文报错, 必须把 required/invalid_type 也覆盖掉。
    captchaId: z
      .string({ required_error: '请输入验证码', invalid_type_error: '请输入验证码' })
      .min(1, '请输入验证码'),
    captchaAnswer: z
      .string({ required_error: '请输入验证码', invalid_type_error: '请输入验证码' })
      .min(1, '请输入验证码'),
  })
  .superRefine((val, ctx) => {
    // 服务端强制校验 (2026-11-19, 报告 #19): 前端可以只做提示, 这里必须有。
    // 放在标识查重**之前**: 口令相关的结论不能依赖"账号存不存在",
    // 否则就成了另一个枚举口子。
    const r = checkPasswordStrength(val.password);
    if (!r.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: r.message,
      });
    }
    // 标识格式也必须在服务端硬校验(前端只是提示)。
    // ⚠ 按**档位**校验, 不靠"猜输入是哪一类":
    //   全数字 18 位串约 0.3% 同时能通过身份证与信用代码两个校验位,
    //   靠猜会把这号归错档 → 存错字段, 之后登不回来。
    const accType = val.accountType as AccountType;
    if (!isValidAccountType(accType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['accountType'],
        message: '账号类型不合法',
      });
      return;
    }
    const idv = validateIdentifierForAccountType(accType, val.identifier);
    if (!idv.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['identifier'],
        message: idv.message,
      });
      return;
    }
    // ⚠ 2026-12-08 · 第三十六版: 个人/律师档用身份证号注册时, 必须是**成年人**。
    //   平台开始真的收集居民身份证号, 而未成年人个人信息属于敏感个人信息,
    //   需单独同意 —— 平台不面向未成年人, 那就必须在**服务端拦住**,
    //   不能只在隐私政策里写一句「不面向未成年人」(写了但没拦 = 空承诺)。
    if (idv.kind === 'idCard' && !isIdCardAdult(idv.value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['identifier'],
        message: '该身份证号对应的用户未满 18 周岁, 本平台不面向未成年人, 请勿注册。',
      });
    }
  });
