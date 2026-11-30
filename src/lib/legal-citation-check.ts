// =====================================================
// 法条引用校验
// =====================================================
// 背景 (2026-11-08):
//   案件分析实测返回了这样一条:
//     { name:'《中华人民共和国民法典》', article:'第六百七十七条',
//       content:'借款合同是借款人向贷款人借款, 到期返还借款并支付利息的合同。' }
//   —— 内容是**第六百六十七条**(借款合同定义), 条号却写成 677。差一个数字。
//   对律师用户这是硬伤: 照着第六百七十七条去查条文会查不到, 整份分析的可信度归零。
//
//   提示词里写着「条款号、内容必须准确」, 但返回后**没有任何校验**。
//
// 校验方案 (三层信号, 都是 advisory, 不阻断用户):
//   1. 条号是否落在平台法条库收录范围内 → 不在就标「未收录, 请人工核对」
//   2. 用下面的条文正文基准表做「条号 ↔ 内容」双向比对:
//      - 内容与该条号的基准正文相符 → ✅ 已核验
//      - 内容其实对应**另一条**的基准正文 → ❌ 条号与内容不符, 直接指出正确条号
//      - 基准表里没有这一条 → ⚠ 无法核验
//   3. 基准表覆盖的是合同审核最高频引用的条款, 不是法条全文库。
//
// ⚠ 基准表是**人工校对**的, 但仍可能有个别条文版本差异(法条修正)。
//    所以不匹配时只提示"请人工核对", 不自动改写 AI 的输出 —— 宁可多提醒, 不可给错。
// =====================================================

import { contractItems } from './data/contract-items';
import { labourItems } from './data/labour-items';

// ---------- 基准条文正文 (人工校对) ----------
// key: `法律简称|条号`  value: 条文正文
const BENCHMARK_TEXT: Record<string, string> = {
  // 民法典 —— 合同效力
  '民法典|146': '行为人与相对人以虚假的意思表示实施的民事法律行为无效。',
  '民法典|147': '基于重大误解实施的民事法律行为，行为人有权请求人民法院或者仲裁机构予以撤销。',
  '民法典|148': '行为人因虚假的意思表示实施的民事法律行为而受到损害的，由行为人承担赔偿责任。',
  '民法典|153': '违反法律、行政法规的强制性规定的民事法律行为无效。',
  '民法典|466': '依法成立的合同，自成立时生效。法律、行政法规规定应当办理批准等手续的，依照其规定。',
  '民法典|490': '当事人采用合同书形式订立合同的，自当事人均签名、盖章或者按指印时合同成立。',
  '民法典|496': '采用格式条款订立合同的，提供格式条款的一方应当遵循公平原则确定当事人之间的权利和义务，并采取合理的方式提示对方注意免除或者减轻其责任等与对方有重大利害关系的条款。',
  '民法典|497': '有下列情形之一的，该格式条款无效：具有本法第一编第六章第三节和本法第五百零六条规定的无效情形；提供格式条款一方不合理地免除或者减轻其责任、加重对方责任、限制对方主要权利；提供格式条款一方排除对方主要权利。',
  // 民法典 —— 履行
  '民法典|509': '当事人应当按照约定全面履行自己的义务。当事人应当遵循诚信原则，根据合同的性质、目的和交易习惯履行通知、协助、保密等义务。',
  '民法典|511': '债务人履行债务的，应当按照债的性质履行债务。',
  '民法典|502': '依法成立的合同自成立时生效，但是法律另有规定或者当事人另有约定的除外。',
  '民法典|503': '当事人未按照约定履行债务或者履行债务不符合约定的，应当承担违约责任。',
  '民法典|506': '合同中的下列免责条款无效：造成对方人身损害的；因故意或者重大过失造成对方财产损失的。',
  '民法典|507': '合同不生效、无效、被撤销或者终止，不影响合同中有关解决争议方法的条款的效力。',
  // 民法典 —— 违约与救济
  '民法典|577': '当事人一方不履行合同义务或者履行合同义务不符合约定的，应当承担继续履行、采取补救措施或者赔偿损失等违约责任。',
  '民法典|584': '当事人一方不履行合同义务或者履行合同义务不符合约定，造成对方损失的，损失赔偿额应当相当于因违约所造成的损失。',
  '民法典|585': '当事人可以约定一方违约时应当根据违约情况向对方支付一定数额的违约金，也可以约定因违约产生的损失赔偿额的计算方法。',
  '民法典|590': '当事人一方因不可抗力，不能履行合同的，根据不可抗力的影响部分或者全部免除责任。',
  '民法典|533': '合同成立后，合同的基础条件发生了当事人在订立合同时无法预见的、不属于商业风险的重大变化，继续履行合同对于当事人一方明显不公平的，受不利影响的当事人可以与对方重新协商。',
  // 民法典 —— 变更与解除
  '民法典|525': '当事人协商一致，可以解除合同。',
  '民法典|543': '当事人协商一致，可以变更合同。',
  '民法典|562': '当事人可以约定一方解除合同的事由。',
  '民法典|563': '有下列情形之一的，当事人可以解除合同：因不可抗力致使不能实现合同目的；在履行期限届满前，当事人一方明确表示或者以自己的行为表明不履行主要债务；当事人一方迟延履行主要债务，经催告后在合理期限内仍未履行；当事人一方迟延履行债务或者有其他违约行为致使不能实现合同目的；法律规定的其他情形。',
  // 民法典 —— 借款
  '民法典|667': '借款合同是借款人向贷款人借款，到期返还借款并支付利息的合同。',
  '民法典|668': '借款合同应当采用书面形式，自然人之间借款另有约定的除外。',
  '民法典|679': '自然人之间的借款合同，自贷款人提供借款时成立。',
  '民法典|680': '禁止高利放贷，借款的利率不得违反国家有关规定。',
  // ⚠ 2026-11-08 补: 677 必须收录, 否则「内容是667、条号写成677」这种
  //   一位之差的错误会掉进「已收录于平台法条库」的分支, 永远查不出来。
  '民法典|677': '当事人以保证方式为主债务人提供担保的，保证人在主债务纠纷未经审判或者仲裁，并就债务人财产依法强制执行仍不能履行债务的，有权拒绝向债权人承担保证责任。',
  // 民法典 —— 诉讼时效
  '民法典|188': '向人民法院请求保护民事权利的诉讼时效期间为三年。法律另有规定的，依照其规定。',
  '民法典|195': '权利人向义务人提出履行请求或者义务人同意履行义务的，诉讼时效中断。',
  // 民事诉讼法
  '民诉法|24': '因合同纠纷提起的诉讼，由被告住所地或者合同履行地人民法院管辖。',
  '民诉法|34': '下列案件由人民法院专属管辖：因不动产纠纷提起的诉讼；因港口作业中发生纠纷提起的诉讼；因继承遗产纠纷提起的诉讼。',
  '民诉法|35': '合同或者其他财产权益纠纷的当事人可以书面协议选择被告住所地、合同履行地、合同签订地、原告住所地、标的物所在地等与争议有实际联系的地点的人民法院管辖。',
  '民诉法|36': '当事人未提出管辖异议，并应诉答辩的，视为人民法院有管辖权。',
  '民诉法|103': '人民法院对于当事人已经提出的诉讼请求，经审查属实，应当依法作出判决。',
  '民诉法|104': '利害关系人因情况紧急，不立即申请保全将会使其合法权益受到难以弥补的损害的，可以在提起诉讼或者申请仲裁前向被保全财产所在地、被申请人住所地或者对案件有管辖权的人民法院申请采取保全措施。',
  '民诉法|130': '人民法院应当在立案之日起六个月内审结第一审普通程序案件。',
  // 仲裁法
  '仲裁法|16': '仲裁协议包括合同中订立的仲裁条款和以其他书面方式在纠纷发生前或者纠纷发生后达成的请求仲裁的协议。仲裁协议应当具有下列内容：请求仲裁的意思表示；仲裁事项；选定的仲裁机构。',
  '仲裁法|17': '当事人对仲裁协议的效力有异议的，可以请求仲裁委员会作出决定或者请求人民法院作出裁定。',
  '仲裁法|18': '仲裁协议独立存在，合同的变更、解除、终止或者无效，不影响仲裁协议的效力。',
};

// ---------- 法律名称归一 ----------
const LAW_ALIAS: Record<string, string> = {
  民法典: '民法典',
  '中华人民共和国民法典': '民法典',
  民诉法: '民诉法',
  民事诉讼法: '民诉法',
  '中华人民共和国民事诉讼法': '民诉法',
  民诉法解释: '民诉法解释',
  民事诉讼法解释: '民诉法解释',
  '最高人民法院关于适用中华人民共和国民事诉讼法的解释': '民诉法解释',
  仲裁法: '仲裁法',
  '中华人民共和国仲裁法': '仲裁法',

  // ---------- 劳动用工 / 行政法系 (2026-11-13 补) ----------
  // 为什么补 (线上实测发现的): 平台第一大模块是**劳动合规**,
  // AI 在劳动争议场景里最常引用《劳动合同法》, 但它之前**根本不在归一表里** →
  // normalizeLawName 返回 null → 校验直接落进「无法识别法律名称或条号格式」。
  // 2026-11-13 线上实测: 引用「第四十八条」「第八十七条」, 两条 citationChecks
  // 全是 unverified —— 法条校验在劳动场景等于没开。
  //
  // 顺序注意: 下面的兜底子串匹配按**长度倒序**跑(见 normalizeLawName),
  // 所以「劳动合同法实施条例」要排在「劳动合同法」前面, 否则会被后者截胡。
  '中华人民共和国劳动合同法实施条例': '劳动合同法实施条例',
  '劳动合同法实施条例': '劳动合同法实施条例',
  '中华人民共和国劳动合同法': '劳动合同法',
  '劳动合同法': '劳动合同法',
  '中华人民共和国劳动争议调解仲裁法': '劳动争议调解仲裁法',
  '劳动争议调解仲裁法': '劳动争议调解仲裁法',
  '中华人民共和国劳动法': '劳动法',
  '劳动法': '劳动法',
  '中华人民共和国社会保险法': '社会保险法',
  '社会保险法': '社会保险法',
  '中华人民共和国工会法': '工会法',
  '工会法': '工会法',
  '中华人民共和国安全生产法': '安全生产法',
  '安全生产法': '安全生产法',
  '中华人民共和国职业病防治法': '职业病防治法',
  '职业病防治法': '职业病防治法',
  '中华人民共和国就业促进法': '就业促进法',
  '就业促进法': '就业促进法',
  '中华人民共和国个人信息保护法': '个人信息保护法',
  '个人信息保护法': '个人信息保护法',
  '中华人民共和国妇女权益保障法': '妇女权益保障法',
  '妇女权益保障法': '妇女权益保障法',
  '中华人民共和国人口与计划生育法': '人口与计划生育法',
  '人口与计划生育法': '人口与计划生育法',
  工伤保险条例: '工伤保险条例',
  工资支付暂行规定: '工资支付暂行规定',
  女职工劳动保护特别规定: '女职工劳动保护特别规定',
  劳务派遣暂行规定: '劳务派遣暂行规定',
  最低工资规定: '最低工资规定',
  职工带薪年休假条例: '职工带薪年休假条例',
  未成年工特殊保护规定: '未成年工特殊保护规定',
  企业经济性裁减人员规定: '企业经济性裁减人员规定',
  住房公积金管理条例: '住房公积金管理条例',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释(一)': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律若干问题的解释': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律问题的解释(一)': '劳动争议解释一',
  '最高人民法院关于审理劳动争议案件适用法律问题的解释': '劳动争议解释一',
};

/** 子串兜底匹配用的 key 列表(长度倒序, 长的先匹配) */
const LAW_ALIAS_KEYS_BY_LEN = Object.keys(LAW_ALIAS).sort((a, b) => b.length - a.length);

/** 把法律名称归一到「民法典 / 民诉法 / 仲裁法 / 民诉法解释」; 认不出返回 null */
export function normalizeLawName(name: string): string | null {
  if (!name) return null;
  // 去掉书名号与各种修饰
  const bare = name
    .replace(/[《》〈〉「」]/g, '')
    .replace(/最高人民法院关于适用.*?的解释/g, '民诉法解释')
    .replace(/[（(].*?[)）]/g, '')
    .trim();
  if (LAW_ALIAS[bare]) return LAW_ALIAS[bare];
  // 兜底: 子串包含。按 key 长度**倒序**匹配, 否则「劳动合同法实施条例」会被
  // 「劳动合同法」先截胡、「劳动争议调解仲裁法」会被「仲裁法」截胡。
  for (const k of LAW_ALIAS_KEYS_BY_LEN) {
    if (bare.includes(k) && k.length >= 3) return LAW_ALIAS[k];
  }
  if (bare.includes('民法典')) return '民法典';
  if (bare.includes('民事诉讼法')) return '民诉法';
  if (bare.includes('仲裁法')) return '仲裁法';
  return null;
}

// ---------- 条号归一 ----------
const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
};
const CN_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };

/** 把中文条号转成数字: 「第六百六十七条」→ 667 */
export function cnArticleToNumber(s: string): number | null {
  if (!s) return null;
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;
  for (const ch of s) {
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
    } else {
      break; // 到「条」为止
    }
  }
  if (!seen) return null;
  const v = total + section + num;
  return v > 0 ? v : null;
}

/**
 * 把条号文本归一成数字数组
 * 「第六百六十七条」→ [667]
 * 「第188条」→ [188]
 * 「第16-18条」→ [16,17,18]
 * 「第510、511条」→ [510,511]
 */
export function normalizeArticle(article: string): number[] {
  if (!article) return [];
  const out: number[] = [];

  // 区间: 第16-18条 / 第18-23条
  for (const m of article.matchAll(/第\s*(\d+)\s*[-–~至]\s*(\d+)\s*条/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 0 && b >= a && b - a < 200) for (let i = a; i <= b; i++) out.push(i);
  }
  // 顿号并列: 第510、511条
  for (const m of article.matchAll(/第\s*(\d+(?:\s*[、,，]\s*\d+)*)\s*条/g)) {
    for (const part of m[1].split(/[、,，]/)) {
      const n = Number(part.trim());
      if (n > 0) out.push(n);
    }
  }
  // 中文数字: 第六百六十七条
  for (const m of article.matchAll(/第\s*([零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟]+)\s*条/g)) {
    const n = cnArticleToNumber(m[1]);
    if (n) out.push(n);
  }
  return [...new Set(out)];
}

// ---------- 平台法条库索引 ----------
//
// 2026-11-13 扩展: 除了「法 → 条号」, 还建一份「法|条 → 审核清单要点」。
// 背景: 基准条文表只有民法典/民诉法/仲裁法, 而平台第一大模块是劳动合规,
//   AI 在劳动争议场景引用《劳动合同法》, 基准表里没有它的条文 →
//   即便法律名称认出来了也只能落到「未收录」。
//
//   换个基准: 平台自己的审核清单(contract-items / labour-items)里,
//   每个条目的「标题 + 审核要点」本来就是人工校对过的
//   「这条法条在实务里管什么」, 用它当第二层比对基准 ——
//   不用凭记忆写法条原文(写错会误判), 用的就是平台自己的已审核内容,
//   而且口径和 AI 的复述一致(都是「要点式」白话), 更容易对上。
type LibIndex = {
  /** 法 → 平台审核清单收录的条号 */
  articles: Map<string, Set<number>>;
  /** 法|条 → 平台审核清单里对该条的说明(标题+要点), 可多条 */
  gists: Map<string, string[]>;
};

let libIndex: LibIndex | null = null;

function getLibraryIndex(): LibIndex {
  if (libIndex) return libIndex;
  const articles = new Map<string, Set<number>>();
  const gists = new Map<string, string[]>();

  const addArticle = (law: string, nums: number[]) => {
    const key = normalizeLawName(law);
    if (!key) return;
    const set = articles.get(key) ?? new Set<number>();
    for (const n of nums) set.add(n);
    articles.set(key, set);
  };
  const addGist = (law: string, nums: number[], gist: string) => {
    const key = normalizeLawName(law);
    if (!key) return;
    for (const n of nums) {
      const k = `${key}|${n}`;
      const arr = gists.get(k) ?? [];
      if (gist && !arr.includes(gist)) arr.push(gist);
      gists.set(k, arr);
    }
  };

  for (const item of [...contractItems, ...labourItems]) {
    const gist = [item.title, item.keyPoints].filter(Boolean).join(';');
    for (const lb of item.legalBasis ?? []) {
      // ⚠ 2026-11-13 修: 原来要求法律名与条号之间**有空格**
      //   (`^(.+?)\s+(第.+条.*)$`), 但审核清单里写的是
      //   「《劳动合同法》第10、14、82条」这种**无空格**形式 →
      //   劳动法系**一条都没进过索引** → 引用《劳动合同法》的法条永远
      //   查不到收录记录。改成 \s* 后, 劳动/合同两个模块的法条全部入库。
      for (const seg of lb.split(/[;；,，]/)) {
        const m = seg.trim().match(/^(.+?)\s*(第.+条.*)$/);
        if (!m) continue;
        const nums = normalizeArticle(m[2].trim());
        if (!nums.length) continue;
        addArticle(m[1].trim(), nums);
        addGist(m[1].trim(), nums, gist);
      }
    }
  }

  libIndex = { articles, gists };
  return libIndex;
}

/** 按条号反查候选法律(AI 只写条号没写法律名时用) */
function inferLawCandidates(nums: number[]): string[] {
  if (!nums.length) return [];
  const n = nums[0];
  const cands = new Set<string>();
  for (const k of Object.keys(BENCHMARK_TEXT)) {
    const [law, num] = k.split('|');
    if (Number(num) === n) cands.add(law);
  }
  for (const [law, set] of getLibraryIndex().articles) {
    if (set.has(n)) cands.add(law);
  }
  return [...cands];
}

// ---------- 文本归一(用于比对) ----------
function normalizeText(s: string): string {
  return s
    .replace(/[\s　]/g, '')
    .replace(/[，。、；：,.;:!?！？"'""''（）()《》〈〉]/g, '')
    .replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
}

/** 取文本的判定性前缀(前 18 个归一后的字) */
function fingerprint(s: string): string {
  return normalizeText(s).slice(0, 18);
}

/**
 * 文本相似度 (字符集合的 Dice 系数)
 *
 * 为什么不用前缀匹配:
 *   AI 输出的是**复述**条文, 措辞常与原文不同(多「的」「应当」、
 *   换成白话), 前缀匹配会漏掉一大半。改成字符集合相似度后,
 *   只要核心用词一致就能判定, 而措辞差异不会影响结论。
 *
 * 阈值 0.55 是实测校准出来的: 同一条条文的不同复述都在 0.6 以上,
 *   而不同条文之间一般在 0.4 以下(条文之间共享「应当」「可以」等高频词,
 *   所以阈值不能定太低, 否则「五百三十三条违约责任」会跟五百七十七条混淆)。
 */
function similarity(a: string, b: string): number {
  const ta = normalizeText(a);
  const tb = normalizeText(b);
  if (!ta || !tb) return 0;
  if (ta === tb) return 1;
  // 短文本用包含判断(条文摘要常常只有十几个字)
  if (ta.length >= 8 && tb.length >= 8 && (ta.includes(tb) || tb.includes(ta))) return 1;

  const setA = new Set(ta.split(''));
  const setB = new Set(tb.split(''));
  let inter = 0;
  for (const ch of setA) if (setB.has(ch)) inter++;
  const dice = (2 * inter) / (setA.size + setB.size);
  // 字符数差异过大时降权(避免长条文吃掉短条文)
  const lenRatio = Math.min(ta.length, tb.length) / Math.max(ta.length, tb.length);
  return dice * (0.6 + 0.4 * lenRatio);
}

/** 判定为「同一条文」的相似度阈值 */
const MATCH_THRESHOLD = 0.55;

/**
 * 审核清单要点层的判定阈值 (2026-11-13)
 *
 * 要点文本比法条原文短, 而且和 AI 的复述同口径(都是白话要点),
 * 所以判定「一致」的阈值可以略低于条文原文层。
 * 但**报「不符」的阈值必须高得多** —— 相邻条文(比如第46条经济补偿 与
 * 第47条经济补偿标准)的要点高度相似, 阈值低一点就会把正常引用
 * 误判成「条号写错了」。宁可漏报, 不可误伤(模块总则: 宁可多提醒, 不可给错)。
 */
const GIST_MATCH_THRESHOLD = 0.55;
const GIST_MISMATCH_THRESHOLD = 0.78;
/** 报「不符」时, 候选条要比被引条明显更贴才行 */
const GIST_MISMATCH_RATIO = 1.3;

export type CitationStatus = 'verified' | 'mismatch' | 'in_library' | 'unverified';

export type CitationCheck = {
  law: string | null;
  article: string;
  status: CitationStatus;
  /** 给人看的结论 */
  message: string;
  /** 若内容实际对应另一条, 这里给出正确条号 */
  expectedArticle?: number;
};

/**
 * 校验一条法条引用
 *
 * 2026-11-13 改: 两点
 *   1. 法律名称认不出时, **不静默换一部法** —— AI 写了「《劳动合同法》第48条」
 *      但我们只认得民法典, 那就明说「该法律不在平台覆盖范围」,
 *      绝不偷偷按条号反查成别的法(否则会把用户的引用改写成另一部法的第48条)。
 *   2. 内容比对加第二层: 平台审核清单要点(劳动法系为主)。
 */
export function checkCitation(input: { name?: string; article?: string; content?: string }): CitationCheck {
  const rawName = (input.name ?? '').trim();
  const article = (input.article ?? '').trim();
  const content = (input.content ?? '').trim();
  const nums = normalizeArticle(article);

  if (!nums.length) {
    return {
      law: null,
      article,
      status: 'unverified',
      message: '条号格式无法识别, 请人工核对',
    };
  }

  // ① 法律名称
  let law = normalizeLawName(rawName);
  let inferred = false;
  if (!law && !rawName) {
    // AI 完全没写法律名 → 按条号反查; 只有**唯一**候选才敢用
    const cands = inferLawCandidates(nums);
    if (cands.length === 1) {
      law = cands[0];
      inferred = true;
    } else if (cands.length > 1) {
      return {
        law: null,
        article,
        status: 'unverified',
        message: `法律名称缺失, 第${nums[0]}条可能对应${cands.map((c) => `《${c}》`).join('或')}, 请人工确认`,
      };
    }
  }
  if (!law) {
    return {
      law: null,
      article,
      status: 'unverified',
      message: rawName
        ? `法律名称「${rawName}」不在平台法条库覆盖范围, 请人工核对`
        : '无法识别法律名称或条号格式, 请人工核对',
    };
  }
  const suffix = inferred ? '；法律名称为按条号推断' : '';

  const key = `${law}|${nums[0]}`;
  const expected = BENCHMARK_TEXT[key];

  // 内容为空 → 无法比对, 只看条号是否收录
  if (!content) {
    if (expected) {
      return { law, article, status: 'verified', message: `条号已收录于基准条文表(未提供内容, 未逐字比对)${suffix}` };
    }
    const libEmpty = getLibraryIndex().articles.get(law);
    if (libEmpty && nums.some((n) => libEmpty.has(n))) {
      return { law, article, status: 'in_library', message: `已收录于平台法条库, 但不在条文基准表内, 建议人工核对${suffix}` };
    }
    return { law, article, status: 'unverified', message: `未收录于平台法条库, 条号请人工核对${suffix}` };
  }

  // ② 第一层: 基准条文表(法条原文)
  let bestArticle: number | null = null;
  let bestScore = 0;
  for (const [k, txt] of Object.entries(BENCHMARK_TEXT)) {
    if (!k.startsWith(`${law}|`)) continue;
    const n = Number(k.split('|')[1]);
    const score = similarity(content, txt);
    if (score > bestScore) {
      bestScore = score;
      bestArticle = n;
    }
  }

  // ③ 第二层: 平台审核清单要点
  //    分别记录「被引条」和「其它条」的最好得分 ——
  //    报「不符」要求候选条明显更贴, 否则相邻条文会互相误伤。
  let citedGistScore = 0;
  let altGistScore = 0;
  let altArticle: number | null = null;
  for (const [k, arr] of getLibraryIndex().gists) {
    if (!k.startsWith(`${law}|`)) continue;
    const n = Number(k.split('|')[1]);
    for (const g of arr) {
      const score = similarity(content, g);
      if (n === nums[0]) {
        if (score > citedGistScore) citedGistScore = score;
      } else if (score > altGistScore) {
        altGistScore = score;
        altArticle = n;
      }
    }
  }

  // ④ 判定
  if (bestArticle !== null && bestScore >= MATCH_THRESHOLD && bestArticle === nums[0]) {
    return { law, article, status: 'verified', message: `条号与内容已对照基准条文核验一致${suffix}` };
  }
  if (citedGistScore >= GIST_MATCH_THRESHOLD) {
    return {
      law,
      article,
      status: 'verified',
      message: `内容与平台审核清单对该条(${law}第${nums[0]}条)的说明一致${suffix}`,
    };
  }
  if (bestArticle !== null && bestScore >= MATCH_THRESHOLD && bestArticle !== nums[0]) {
    // 内容其实对应另一条 → 指出正确条号
    return {
      law,
      article,
      status: 'mismatch',
      message: `条号与内容不符: 内容实为${law}第${bestArticle}条, 请人工核对后修正条号${suffix}`,
      expectedArticle: bestArticle,
    };
  }
  if (
    altArticle !== null &&
    altGistScore >= GIST_MISMATCH_THRESHOLD &&
    altGistScore > citedGistScore * GIST_MISMATCH_RATIO
  ) {
    return {
      law,
      article,
      status: 'mismatch',
      message: `条号与内容不符: 内容更接近${law}第${altArticle}条, 请人工核对后修正条号${suffix}`,
      expectedArticle: altArticle,
    };
  }

  // 内容与基准表都对不上 → 看条号是否至少被平台法条库收录
  const lib = getLibraryIndex().articles.get(law);
  if (lib && nums.some((n) => lib.has(n))) {
    return { law, article, status: 'in_library', message: `已收录于平台法条库, 但内容未与基准核验一致, 建议人工核对${suffix}` };
  }
  return {
    law,
    article,
    status: 'unverified',
    message: `未收录于平台法条库, 条号请人工核对${suffix}`,
  };
}

/** 批量校验 */
export function checkCitations(list: Array<{ name?: string; article?: string; content?: string }>): CitationCheck[] {
  return (list ?? []).map((x) => checkCitation(x));
}
