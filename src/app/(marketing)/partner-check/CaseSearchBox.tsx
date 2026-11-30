'use client';
import {
  AlertCircle,
  Building2,
  ExternalLink,
  Gavel,
  Scale,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';

type Source = {
  name: string;
  desc: string;
  url: (q: string) => string;
  icon: React.ReactNode;
  category: '诉讼' | '执行' | '资质' | '信用';
  note?: string;
};

const CASE_SOURCES: Source[] = [
  {
    name: '中国裁判文书网',
    desc: '全国法院公开的判决书/裁定书, 涉诉记录第一手来源',
    url: (q) => `https://wenshu.court.gov.cn/website/wenshu/181010CARHS5BS3C/index.html?keyword=${encodeURIComponent(q)}`,
    icon: <Gavel className="h-5 w-5" />,
    category: '诉讼',
    note: '官方, 不可爬取',
  },
  {
    name: '中国执行信息公开网',
    desc: '失信被执行人、限制高消费、终本案件等执行记录',
    url: (q) => `http://zxgk.court.gov.cn/zhzxgk/index.html?keyword=${encodeURIComponent(q)}`,
    icon: <Scale className="h-5 w-5" />,
    category: '执行',
    note: '官方, 含企业 + 自然人',
  },
  {
    name: '国家企业信用信息公示系统',
    desc: '营业执照、行政处罚、经营异常、严重违法、股权结构',
    url: (q) => `https://www.gsxt.gov.cn/corp-query-entprise-info-xxgg-1000000000.html?keyword=${encodeURIComponent(q)}`,
    icon: <Building2 className="h-5 w-5" />,
    category: '资质',
    note: '官方, 工商总局',
  },
  {
    name: '信用中国',
    desc: '行政处罚、税收违法、统计失信、海关失信等',
    url: (q) => `https://www.creditchina.gov.cn/xinyongxinxiang/index.html?keyword=${encodeURIComponent(q)}`,
    icon: <ShieldCheck className="h-5 w-5" />,
    category: '信用',
    note: '官方, 跨部门联合',
  },
  {
    name: '中国法院网失信曝光台',
    desc: '失信被执行人典型案例',
    url: (q) => `https://zxgk.court.gov.cn/shixin/index.html?keyword=${encodeURIComponent(q)}`,
    icon: <AlertCircle className="h-5 w-5" />,
    category: '执行',
  },
  {
    name: '企查查 (第三方)',
    desc: '聚合工商/诉讼/专利/招聘等 200+ 数据源 (收费, 更全)',
    url: (q) => `https://www.qcc.com/web_search/${encodeURIComponent(q)}`,
    icon: <Search className="h-5 w-5" />,
    category: '资质',
    note: '第三方, 部分免费',
  },
];

function SearchBox() {
  return (
    <form
      className="rounded-sm border-2 border-brand-300 bg-white p-4 shadow-sm"
      // ⚠ 不要写 action="javascript:void(0)": React 未来的版本会直接拦掉
      //   javascript: 协议(现在只是告警)。onSubmit 已经 preventDefault,
      //   去掉 action 提交行为不变(回车也不会跳走)。
      onSubmit={(e) => e.preventDefault()}
    >
      <div className="mb-2 text-xs font-medium tracking-widest text-accent-700">
        STEP 1 · 输入查询对象
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <label className="mb-1 flex items-center gap-1 text-xs text-brand-700">
            <Building2 className="h-3 w-3" /> 企业名称
          </label>
          <input
            type="text"
            id="company-input"
            placeholder="例: 深圳市某科技有限公司"
            className="input"
          />
        </div>
        <div className="flex-1">
          <label className="mb-1 flex items-center gap-1 text-xs text-brand-700">
            <User className="h-3 w-3" /> 或法人姓名 (选填)
          </label>
          <input
            type="text"
            id="person-input"
            placeholder="例: 张某某"
            className="input"
          />
        </div>
      </div>
      <div className="mt-3 text-xs text-brand-500">
        输入后, 点击下方任一数据源卡片, 系统会自动用您填的关键词跳转
      </div>
    </form>
  );
}

function SourceCard({ source }: { source: Source }) {
  return (
    <a
      href="#"
      onClick={(e) => {
        e.preventDefault();
        const company = (document.getElementById('company-input') as HTMLInputElement)?.value?.trim();
        const person = (document.getElementById('person-input') as HTMLInputElement)?.value?.trim();
        const q = company || person;
        if (!q) {
          alert('请先在搜索框输入企业名或法人姓名');
          return;
        }
        const url = source.url(q);
        window.open(url, '_blank', 'noopener');
      }}
      className="card group flex cursor-pointer items-start gap-3 p-4 transition hover:border-accent-500 hover:shadow-md"
    >
      <div className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center bg-brand-100 text-brand-700 group-hover:bg-accent-700 group-hover:text-white transition">
        {source.icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-serif text-base font-semibold text-brand-900">{source.name}</span>
          <span className="badge-mid">{source.category}</span>
        </div>
        <p className="mt-1 text-sm text-brand-700">{source.desc}</p>
        {source.note && <p className="mt-1 text-xs text-brand-500">注: {source.note}</p>}
      </div>
      <ExternalLink className="h-4 w-4 flex-shrink-0 text-brand-400 group-hover:text-accent-700 transition" />
    </a>
  );
}

export function CasesClient() {
  return (
    <>
      <SearchBox />
      <div className="mt-10">
        <h2 className="mb-4 font-serif text-xl font-semibold text-brand-900 heading-underline">
          6 个数据源, 一键跳转
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {CASE_SOURCES.map((s) => (
            <SourceCard key={s.name} source={s} />
          ))}
        </div>
      </div>
    </>
  );
}
