// scripts/gen-templates-from-sources.cjs
// 读取 yaosu-sources.json, 生成 legal-templates.ts (63 个模板)
// 每个模板用通用 formSchema + docx 文本作为 prompt 参考
const fs = require('fs');
const path = require('path');

const SOURCES = path.join(__dirname, 'yaosu-sources.json');
const OUT = path.join(__dirname, '..', 'src', 'lib', 'data', 'legal-templates.ts');

if (!fs.existsSync(SOURCES)) {
  console.error('NOT FOUND:', SOURCES, '— 先跑 extract-yaosu-sources.cjs');
  process.exit(1);
}

const sources = JSON.parse(fs.readFileSync(SOURCES, 'utf8'));
console.log('源数据:', sources.length, '个模板');

// 通用 formSchema (适用于所有要素式诉状)
const COMMON_FORM_SCHEMA = [
  // 管辖法院
  { key: 'court_name', label: '受理法院', type: 'text', required: true, placeholder: '如: 天津市XX区人民法院', group: '管辖法院' },

  // 原告
  { key: 'plaintiff_type', label: '原告类型', type: 'radio', required: true, options: [{ value: '自然人', label: '自然人' }, { value: '法人', label: '法人/非法人组织' }], group: '原告' },
  { key: 'plaintiff_name', label: '原告姓名/名称', type: 'text', required: true, group: '原告' },
  { key: 'plaintiff_gender', label: '原告性别 (自然人填)', type: 'radio', options: [{ value: '男', label: '男' }, { value: '女', label: '女' }], group: '原告' },
  { key: 'plaintiff_birth', label: '原告出生日期 (自然人填)', type: 'date', group: '原告' },
  { key: 'plaintiff_nation', label: '原告民族 (自然人填)', type: 'text', placeholder: '如: 汉族', group: '原告' },
  { key: 'plaintiff_id', label: '原告身份证号/统一社会信用代码', type: 'text', required: true, group: '原告' },
  { key: 'plaintiff_legal_rep', label: '原告法定代表人 (法人填)', type: 'text', group: '原告' },
  { key: 'plaintiff_occupation', label: '原告工作单位/职务 (自然人填)', type: 'text', group: '原告' },
  { key: 'plaintiff_phone', label: '原告联系电话', type: 'text', group: '原告' },
  { key: 'plaintiff_address', label: '原告住所地/经常居住地/经营场所', type: 'textarea', required: true, group: '原告' },

  // 被告
  { key: 'defendant_type', label: '被告类型', type: 'radio', required: true, options: [{ value: '自然人', label: '自然人' }, { value: '法人', label: '法人/非法人组织' }], group: '被告' },
  { key: 'defendant_name', label: '被告姓名/名称', type: 'text', required: true, group: '被告' },
  { key: 'defendant_gender', label: '被告性别 (自然人填)', type: 'radio', options: [{ value: '男', label: '男' }, { value: '女', label: '女' }], group: '被告' },
  { key: 'defendant_birth', label: '被告出生日期 (自然人填)', type: 'date', group: '被告' },
  { key: 'defendant_nation', label: '被告民族 (自然人填)', type: 'text', group: '被告' },
  { key: 'defendant_id', label: '被告身份证号/统一社会信用代码', type: 'text', required: true, group: '被告' },
  { key: 'defendant_legal_rep', label: '被告法定代表人 (法人填)', type: 'text', group: '被告' },
  { key: 'defendant_occupation', label: '被告工作单位/职务 (自然人填)', type: 'text', group: '被告' },
  { key: 'defendant_address', label: '被告住所地/经营场所', type: 'textarea', required: true, group: '被告' },

  // 第三人 (选填)
  { key: 'has_third_party', label: '是否有第三人', type: 'radio', required: false, options: [{ value: '有', label: '有' }, { value: '无', label: '无' }], group: '第三人' },
  { key: 'third_party_info', label: '第三人信息', type: 'textarea', group: '第三人' },

  // 诉讼请求
  { key: 'claim_summary', label: '诉讼请求 (要点)', type: 'textarea', required: true, placeholder: '如: 1. 判令被告支付货款 100 万元及逾期利息; 2. 本案诉讼费由被告承担', group: '诉讼请求' },
  { key: 'claim_amount', label: '请求金额合计 (元, 选填)', type: 'money', group: '诉讼请求' },

  // 事实与理由
  { key: 'facts_reasons', label: '事实与理由', type: 'textarea', required: true, placeholder: '详细描述纠纷经过, 含时间/地点/人物/金额/违约情况', group: '事实与理由' },

  // 证据
  { key: 'evidence_list', label: '证据清单', type: 'textarea', required: true, placeholder: '如: 1. 合同原件 2. 银行转账记录 3. 微信聊天记录', group: '证据' },

  // 落款
  { key: 'sign_date', label: '起诉日期', type: 'date', required: true, group: '落款' },
  { key: 'is_third_party_lawsuit', label: '是否公益诉讼 / 第三人起诉', type: 'radio', options: [{ value: '是', label: '是' }, { value: '否', label: '否' }], group: '其他' },
];

// 生成 promptTemplate: 包含 docx 文本作为参考范例 + 通用指令
function makePromptTemplate(t) {
  // 截取 docx 文本作为参考 (前 4000 字符, 保留完整结构)
  const reference = t.sourceText.substring(0, 4000);
  return `你是一位资深中国律师, 严格依据中国现行法律法规起草法律文书。

【任务】请根据以下用户填写的信息, 参考最高人民法院《要素式诉状》标准范例, 起草一份规范的「${t.name}」。

【最高人民法院要素式诉状标准范例 - ${t.name}】
${reference}
${t.sourceText.length > 4000 ? '\n...(范例后续内容省略, 严格按上述格式续写)...' : ''}

【案由分类】${t.subCategory}

【用户填写的信息】
- 受理法院: {{court_name}}
- 原告 (类型 {{plaintiff_type}}): 姓名/名称 {{plaintiff_name}}, 性别 {{plaintiff_gender}}, 出生 {{plaintiff_birth}}, 民族 {{plaintiff_nation}}, 证件号 {{plaintiff_id}}, 法定代表人 {{plaintiff_legal_rep}}, 工作单位/职务 {{plaintiff_occupation}}, 电话 {{plaintiff_phone}}, 住所地 {{plaintiff_address}}
- 被告 (类型 {{defendant_type}}): 姓名/名称 {{defendant_name}}, 性别 {{defendant_gender}}, 出生 {{defendant_birth}}, 民族 {{defendant_nation}}, 证件号 {{defendant_id}}, 法定代表人 {{defendant_legal_rep}}, 工作单位/职务 {{defendant_occupation}}, 住所地 {{defendant_address}}
- 第三人: {{has_third_party}} {{third_party_info}}
- 诉讼请求: {{claim_summary}}  金额: {{claim_amount}} 元
- 事实与理由: {{facts_reasons}}
- 证据: {{evidence_list}}
- 起诉日期: {{sign_date}}
- 是否公益诉讼/第三人起诉: {{is_third_party_lawsuit}}

【严格要求】
1. 严格按最高人民法院要素式诉状标准格式 (当事人信息 + 诉讼请求 + 事实与理由 + 证据 + 落款)
2. 案由必须为「${t.name}」, 严格用词
3. 诉讼请求必须具体明确 (判令具体内容 + 金额 + 案件受理费由被告承担)
4. 事实与理由部分按时间顺序, 包含关键事实 (时间/地点/人物/违约)
5. 证据清单要列明证据名称 + 证明目的
6. 引用相关法律条文 (民法典 / 民事诉讼法 / 该案由相关法规)
7. 末尾注明: 此致 {{court_name}} + 具状人签名 + 起诉日期
8. 输出纯文本法律文书, 不用 Markdown 不用代码块, 不用任何解释性话语
9. 如有「未填写」字段, 直接忽略该字段, 不要写入文书`;
}

// 转换 docx source text 为 JS 字符串 (转义反引号和 ${)
function escapeTemplate(str) {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$/g, '\\$');
}

// 生成 TypeScript 文件
function generate() {
  const header = `// =====================================================
// 法律文书模板种子数据
// 数据来源: 最高人民法院《要素式诉状》标准 + 用户提供的 63 个官方 docx
// 7 大类: 民商/行政/刑事附带民事/知识产权/海事/环境资源/执行
// 自动生成 by scripts/gen-templates-from-sources.cjs (请勿手改, 改源数据 + 重跑)
// =====================================================

export type TemplateField = {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'radio' | 'money';
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  group?: string;
};

export type LegalTemplateSeed = {
  category: string;
  subCategory: string;
  name: string;
  slug: string;
  description: string;
  formSchema: TemplateField[];
  promptTemplate: string;
  iconName: string;
  orderIndex: number;
};

// 通用 formSchema (适用于所有 63 个要素式诉状)
export const COMMON_FORM_SCHEMA: TemplateField[] = ${JSON.stringify(COMMON_FORM_SCHEMA, null, 2)};

export const legalTemplates: LegalTemplateSeed[] = [
`;

  const entries = sources.map((t, i) => {
    const escapedSource = escapeTemplate(t.sourceText.substring(0, 4000));
    return `  {
    category: ${JSON.stringify(t.category)},
    subCategory: ${JSON.stringify(t.subCategory)},
    name: ${JSON.stringify(t.name)},
    slug: ${JSON.stringify(t.slug)},
    description: ${JSON.stringify(t.description)},
    iconName: ${JSON.stringify(t.iconName)},
    orderIndex: t.orderIndex,
    formSchema: COMMON_FORM_SCHEMA,
    promptTemplate: makePromptTemplate({ name: ${JSON.stringify(t.name)}, subCategory: ${JSON.stringify(t.subCategory)}, sourceText: ${JSON.stringify(escapedSource)} }),
  }${i < sources.length - 1 ? ',' : ''}`;
  }).join('\n');

  // 我们改为 inline promptTemplate, 因为 makePromptTemplate 是闭包, 不需要再调用
  // 重新生成, 直接 inline
  const inlineEntries = sources.map((t, i) => {
    const prompt = makePromptTemplate(t);
    return `  {
    category: ${JSON.stringify(t.category)},
    subCategory: ${JSON.stringify(t.subCategory)},
    name: ${JSON.stringify(t.name)},
    slug: ${JSON.stringify(t.slug)},
    description: ${JSON.stringify(t.description)},
    iconName: ${JSON.stringify(t.iconName)},
    orderIndex: ${t.orderIndex},
    formSchema: COMMON_FORM_SCHEMA,
    promptTemplate: ${JSON.stringify(prompt)},
  }${i < sources.length - 1 ? ',' : ''}`;
  }).join('\n');

  const commonSchemaExport = `
// 通用 formSchema (适用于所有 63 个要素式诉状)
export const COMMON_FORM_SCHEMA: TemplateField[] = ${JSON.stringify(COMMON_FORM_SCHEMA, null, 2)};
`;

  const typesExport = `
// =====================================================
// 公共类型定义 (与 modules/base.ts 同源)
// =====================================================

export type TemplateField = {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'radio' | 'money';
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  group?: string;
};

export type LegalTemplateSeed = {
  category: string;
  subCategory: string;
  name: string;
  slug: string;
  description: string;
  formSchema: TemplateField[];
  promptTemplate: string;
  iconName: string;
  orderIndex: number;
};
`;

  const full = header + '\n' + inlineEntries + '\n];\n' + commonSchemaExport + typesExport;

  fs.writeFileSync(OUT, full, 'utf8');
  console.log('\n生成完成:', OUT);
  console.log('文件大小:', (fs.statSync(OUT).size / 1024).toFixed(1), 'KB');
}

generate();
