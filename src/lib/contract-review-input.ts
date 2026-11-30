// =====================================================
// 用户填写信息 vs 合同原文 的交叉校验
// =====================================================
// 背景: 「对方当事人」「合同金额」是人工输入, 经常与合同原文不符,
// 直接拿去当事实会导致审核结论跑偏。
// 这里做的是不依赖 AI 的硬校验 —— 直接拿填的值去原文里找。
// =====================================================

export interface InputCheck {
  /** 用户填写的对方当事人 */
  inputCounterparty: string | null;
  /** 该名称是否在合同原文中出现 */
  counterpartyFound: boolean | null;
  /** 从原文中匹配到的当事人名称(取合同中出现的最接近片段) */
  matchedCounterparty: string | null;

  /** 用户填写的金额(元) */
  inputAmountYuan: number | null;
  /** 该金额是否在合同原文中出现 */
  amountFound: boolean | null;
  /** 原文中匹配到的金额表述 */
  matchedAmount: string | null;

  /** 汇总提示, 一致时为 null */
  warning: string | null;
}

/** 从合同原文中截取疑似当事人名称 */
function guessParties(contractText: string): string | null {
  const patterns = [
    /甲方\s*[:：]\s*([^\n，,。;；)）]{2,40})/,
    /乙方\s*[:：]\s*([^\n，,。;；)）]{2,40})/,
    /(?:出卖人|卖方|供方)\s*[:：]?\s*([^\n，,。;；)）]{2,40})/,
    /(?:买受人|买方|需方)\s*[:：]?\s*([^\n，,。;；)）]{2,40})/,
  ];
  for (const re of patterns) {
    const m = contractText.match(re);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

/** 从合同原文中截取疑似金额表述 */
function guessAmount(contractText: string): string | null {
  const patterns = [
    /(?:合同)?(?:总)?价款?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*([\d,，.]+\s*(?:元|万元|万))/,
    /(?:货款|款项?)(?:总额|总价)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*([\d,，.]+\s*(?:元|万元|万))/,
    /(?:人民币)?\s*([\d,，.]+)\s*(?:元整|大写)/,
    /[¥￥]\s*([\d,，.]+)/,
  ];
  for (const re of patterns) {
    const m = contractText.match(re);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

/** 归一化: 去空格、全角转半角、去掉公司后缀差异(有限公司/有限责任公司) */
function normalizeName(s: string): string {
  return s
    .replace(/[\s　]/g, '')
    .replace(/[（）()]/g, '')
    .replace(/有限责任公司|有限公司|股份公司/g, '公司')
    .toLowerCase();
}

// =====================================================
// 自动提取 (2026-10-16)
// =====================================================
// 用户反馈: 「上传合同后应当由系统自动读取当事人名称及合同金额,
//   而不是给出识别后的结果是否一致」。
// 也就是说, 不要「让人填 → 再校验」, 而是「系统读完 → 直接回填」。
//
// 这里刻意**不调用 AI**: 当事人名称和金额是字面事实, 用正则就能确定性地抽出来,
// 交给 LLM 反而会引入幻觉(把「甲乙双方」当成公司名之类)。
// 抽不准时宁可返回 null 让用户手填, 也不能填错 —— 填错会直接带偏审核结论。
// =====================================================

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };

/**
 * 解析中文大写金额, 如「肆万捌仟元整」→ 48000
 * 只处理合同金额常见范围(到亿位), 不做通用大数转换
 */
export function parseChineseAmount(s: string): number | null {
  const body = s.replace(/[人民币￥¥\s]/g, '');
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;

  for (const ch of body) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch];
      seen = true;
    } else if (ch in CN_UNITS) {
      section += (num === 0 ? 1 : num) * CN_UNITS[ch];
      num = 0;
      seen = true;
    } else if (ch === '万' || ch === '萬') {
      section += num;
      total += (section || 1) * 10000;
      section = 0;
      num = 0;
      seen = true;
    } else if (ch === '亿' || ch === '億') {
      section += num;
      total = (total + section) * 100000000;
      section = 0;
      num = 0;
      seen = true;
    } else if (ch === '元' || ch === '圆' || ch === '整' || ch === '正') {
      break;
    }
  }
  if (!seen) return null;
  const value = total + section + num;
  return value > 0 ? value : null;
}

/** 解析阿拉伯数字金额, 支持 48,000.00 / 48000 / 4.8万 三种写法 */
function parseArabicAmount(raw: string): number | null {
  // 先去掉分隔符与结尾的「元/整」, 再判万/亿后缀 ——
  // 顺序反了的话「12.5 万元」会变成「12.5万元」而匹配不上 ^([\d.]+)万$, 结果退化成 12.5(实测踩过)
  let t = raw.replace(/[,，\s]/g, '').replace(/(?:元整|元|整)$/, '');
  const wan = t.match(/^([\d.]+)万$/);
  if (wan) {
    const n = Number(wan[1]);
    return Number.isFinite(n) && n > 0 ? n * 10000 : null;
  }
  const yi = t.match(/^([\d.]+)亿$/);
  if (yi) {
    const n = Number(yi[1]);
    return Number.isFinite(n) && n > 0 ? n * 100000000 : null;
  }
  const n = Number(t.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export interface ContractFacts {
  /** 甲方(通常是我方 / 委托方) */
  partyA: string | null;
  /** 乙方(通常是对方) */
  partyB: string | null;
  /** 默认填进「对方当事人」输入框的值: 乙方优先, 取不到退回甲方 */
  counterparty: string | null;
  /** 合同金额(元); 抽不到为 null, 由用户手填 */
  amountYuan: number | null;
  /** 原文中金额的原始表述, 供界面展示 */
  amountRaw: string | null;
}

const PARTY_RES: Array<[RegExp, 'A' | 'B']> = [
  // 两个坑(实测踩出来的):
  //  1. 括号里常带角色说明: 「甲方(卖方): XXX」。不把这个括号组跳过去,
  //     抽出来的当事人会是「卖方」这种角色词。
  //  2. 捕获字符集要**同时排除左右括号**。「乙方(买方): 张某某(自然人, 身份证…」,
  //     如果只排右括号, 会抽出「张某某(自然人」这种半截。
  //     代价是「XX(北京)有限公司」会被截成「XX」—— 宁可截短也不要把角色词
  //     当成公司名, 而且界面上标了「识别有误可直接修改」。
  [/甲方\s*(?:[（(]\s*[^)）]{0,12}\s*[)）])?\s*[:：]\s*([^\n，,。;；()（）]{2,40})/, 'A'],
  [/乙方\s*(?:[（(]\s*[^)）]{0,12}\s*[)）])?\s*[:：]\s*([^\n，,。;；()（）]{2,40})/, 'B'],
  [/(?:出卖人|卖方|供方|委托人)\s*[:：]\s*([^\n，,。;；()（）]{2,40})/, 'A'],
  [/(?:买受人|买方|需方|受托人)\s*[:：]\s*([^\n，,。;；()（）]{2,40})/, 'B'],
];

/** 抽当事人名称 */
export function extractParties(contractText: string): { partyA: string | null; partyB: string | null } {
  let partyA: string | null = null;
  let partyB: string | null = null;
  for (const [re, side] of PARTY_RES) {
    const m = contractText.match(re);
    const val = m?.[1]?.trim();
    if (!val) continue;
    if (side === 'A' && !partyA) partyA = val;
    if (side === 'B' && !partyB) partyB = val;
  }
  return { partyA, partyB };
}

/**
 * 抽合同金额
 *
 * 两个坑(都是实测踩出来的):
 *  1. 「单价人民币 9,800 元」和「总计 490,000 元」同时存在时, 必须优先抓**总额**。
 *     所以按语义优先级排列: 总价款 → 总计/总额 → 货款 → 金额 → 裸「人民币」→ ¥。
 *  2. 「12.5 万元」里的「万」是单位不是大写数字, 不能拿去走 parseChineseAmount,
 *     否则会解析成 1 万(实测踩过)。所以阿拉伯数字和大写数字用**各自独立**的正则,
 *     不靠「字符串里有没有中文字符」来猜。
 */
export function extractAmount(contractText: string): { amountYuan: number | null; amountRaw: string | null } {
  // 阿拉伯数字金额(允许 4.8万 / 1.2亿 写法)
  const AR = '([\\d,，.]+\\s*(?:万|亿)?\\s*元(?:\\s*整)?)';
  // 中文大写金额
  const CN = '([零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万萬亿億]+\\s*元(?:\\s*整)?)';

  const patterns: Array<[RegExp, 'cn' | 'ar']> = [
    // ⚠ 用「价[款金]」而不是「价款?」: 否则「**单价**人民币 9,800 元」里的「价」会被
    // 当成价款, 在「总计 490,000 元」之前就先命中单价(实测踩过)。
    [new RegExp(String.raw`(?:合同)?(?:总)?价[款金]\s*(?:总额)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${AR}`), 'ar'],
    [new RegExp(String.raw`(?:合同)?(?:总)?价[款金]\s*(?:总额)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${CN}`), 'cn'],
    [new RegExp(String.raw`(?:总)?(?:计|额|共)(?:金额)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${AR}`), 'ar'],
    [new RegExp(String.raw`(?:总)?(?:计|额|共)(?:金额)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${CN}`), 'cn'],
    [new RegExp(String.raw`(?:货款|款项?)(?:总额|总价)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${AR}`), 'ar'],
    [new RegExp(String.raw`(?:货款|款项?)(?:总额|总价)?\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${CN}`), 'cn'],
    [new RegExp(String.raw`(?:合同)?金额\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${AR}`), 'ar'],
    [new RegExp(String.raw`(?:合同)?金额\s*[:：]?\s*(?:为)?\s*(?:人民币)?\s*${CN}`), 'cn'],
    [new RegExp(String.raw`(?:人民币)\s*${AR}`), 'ar'],
    [new RegExp(String.raw`(?:人民币)\s*${CN}`), 'cn'],
    [/[¥￥]\s*([\d,，.]+)/, 'ar'],
  ];

  for (const [re, kind] of patterns) {
    const m = contractText.match(re);
    const raw = m?.[1]?.trim();
    if (!raw) continue;
    const n = kind === 'cn' ? parseChineseAmount(raw) : parseArabicAmount(raw);
    if (n !== null) return { amountYuan: n, amountRaw: raw };
  }
  return { amountYuan: null, amountRaw: null };
}

/** 一次抽出上传后要回填的字段 */
export function extractContractFacts(contractText: string): ContractFacts {
  const { partyA, partyB } = extractParties(contractText);
  const { amountYuan, amountRaw } = extractAmount(contractText);
  return {
    partyA,
    partyB,
    counterparty: partyB || partyA,
    amountYuan,
    amountRaw,
  };
}

/**
 * 校验用户填写的对方当事人和金额是否与合同原文一致
 */
export function checkInputAgainstContract(
  contractText: string,
  inputCounterparty?: string,
  inputAmountCents?: number,
): InputCheck {
  const text = contractText || '';

  // ---- 对方当事人 ----
  let counterpartyFound: boolean | null = null;
  let matchedCounterparty: string | null = null;
  if (inputCounterparty && inputCounterparty.trim()) {
    const norm = normalizeName(inputCounterparty);
    counterpartyFound = normalizeName(text).includes(norm);
    if (!counterpartyFound) matchedCounterparty = guessParties(text);
  }

  // ---- 合同金额 ----
  let amountFound: boolean | null = null;
  let matchedAmount: string | null = null;
  const yuan = inputAmountCents && inputAmountCents > 0 ? inputAmountCents / 100 : null;
  if (yuan !== null) {
    // 允许 ¥48,000 / 48000 / 4.8万 三种写法
    const variants = [
      String(yuan),
      yuan.toLocaleString('zh-CN'),
      String(yuan).replace(/\B(?=(\d{3})+(?!\d))/g, ','),
      `${yuan}万`,
      `${yuan / 10000}万`,
    ];
    amountFound = variants.some((v) => text.includes(v));
    if (!amountFound) matchedAmount = guessAmount(text);
  }

  // ---- 汇总提示 ----
  const warns: string[] = [];  if (counterpartyFound === false) {
    warns.push(
      matchedCounterparty
        ? `您填写的对方当事人「${inputCounterparty}」未在合同原文中找到, 原文出现的是「${matchedCounterparty}」, 本次审核以合同原文为准`
        : `您填写的对方当事人「${inputCounterparty}」未在合同原文中找到, 本次审核以合同原文为准`,
    );
  }
  if (amountFound === false && yuan !== null) {
    warns.push(
      matchedAmount
        ? `您填写的合同金额 ${yuan} 元未在合同原文中找到, 原文出现的是「${matchedAmount}」, 本次审核以合同原文为准`
        : `您填写的合同金额 ${yuan} 元未在合同原文中找到, 本次审核以合同原文为准`,
    );
  }

  return {
    inputCounterparty: inputCounterparty?.trim() || null,
    counterpartyFound,
    matchedCounterparty,
    inputAmountYuan: yuan,
    amountFound,
    matchedAmount,
    warning: warns.length > 0 ? warns.join(';') : null,
  };
}
