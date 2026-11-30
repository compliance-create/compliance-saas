// scripts/rewrite-terms.cjs
// 重写 src/app/marketing/terms/page.tsx (Node 默认 UTF-8, 不会破坏中文)
const fs = require('fs');
const path = require('path');

const target = path.join(__dirname, '..', 'src', 'app', 'marketing', 'terms', 'page.tsx');

const content = `import Link from 'next/link';
import { Scale, ArrowLeft } from 'lucide-react';

export const metadata = { title: '用户协议 · 众泉咨询法商宝典' };

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-paper-50">
      <header className="border-b border-brand-800 bg-brand-950 text-paper-50">
        <div className="container-narrow flex items-center justify-between py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />
            <span className="font-serif text-xl font-semibold tracking-wide">众泉咨询法商宝典</span>
          </Link>
          <Link href="/" className="flex items-center gap-1 text-sm text-paper-200 hover:text-accent-200">
            <ArrowLeft className="h-4 w-4" /> 返回
          </Link>
        </div>
      </header>

      <article className="container-narrow py-16 max-w-3xl">
        <div className="text-sm tracking-widest text-accent-700">TERMS OF SERVICE</div>
        <h1 className="mt-2 font-serif text-4xl font-bold tracking-tight text-brand-900">用户协议</h1>
        <div className="divider-accent" />
        <p className="mt-4 text-sm text-brand-600">最后更新: 2026 年 8 月 29 日</p>

        <div className="quote-legal mt-8">
          本协议是您与「众泉咨询服务(天津)有限公司」之间就使用「众泉咨询法商宝典」平台服务所订立的具有法律约束力的协议。
          请仔细阅读, 注册即视为同意全部条款。
        </div>

        <Section title="一、服务内容">
          <p>本平台为小微企业及个体工商户提供:</p>
          <ul>
            <li>劳动用工合规审核(含 AI 解答、量化分析、报告下载)</li>
            <li>合同合规审核(含风险标注、修改建议、批注版下载)</li>
            <li>税务合规审核(风险识别与量化)</li>
            <li>案例查询(链接至官方裁判文书网/执行信息公开网)</li>
            <li>行业方法论量化(基于《高危商业策察》框架)</li>
          </ul>
        </Section>

        <Section title="二、账户使用">
          <ul>
            <li>您应使用真实有效的企业/个人信息注册。冒用他人身份注册的, 我们有权立即关闭账户。</li>
            <li>账户和密码仅限您本人使用, 不得转让、出借、出卖。</li>
            <li>如发现账户被盗用, 请立即联系客服冻结。我们不承担因密码泄露造成的损失。</li>
            <li>每个企业主体仅可注册一个试用账户。</li>
          </ul>
        </Section>

        <Section title="三、订阅与付费">
          <ul>
            <li>小微企业版: ¥5,000 / 年(标准订阅, 含全部模块)。</li>
            <li>个体工商户轻量版: ¥498 / 年(基础劳动合规 + 合同模板)。</li>
            <li>7 天免费试用期内可随时取消, 不收取任何费用。</li>
            <li>订阅期满前 7 天会以邮件/站内信提醒续费, 未续费则在到期日 24:00 停止服务。</li>
            <li>已支付的费用非法定情形(如服务根本未提供)外, 不予退款。</li>
            <li>价格调整会提前 30 天在站内公告, 已订阅用户按原价格续费。</li>
          </ul>
        </Section>

        <Section title="四、知识产权">
          <ul>
            <li>本平台所有内容(报告模板、行业方法论、UI 设计、商标)归众泉咨询所有, 受《著作权法》《商标法》保护。</li>
            <li>您上传的合同、员工信息等业务数据, 所有权归您本人, 我们仅在为您提供服务范围内使用。</li>
            <li>AI 生成内容的著作权归属按《生成式人工智能服务管理暂行办法》执行, 您可在内部使用、不可转售。</li>
            <li>未经书面许可, 不得对本平台进行反向工程、抓取、镜像。</li>
          </ul>
        </Section>

        <Section title="五、用户行为规范">
          <p>您承诺不利用本平台从事:</p>
          <ul>
            <li>上传虚假信息、伪造合同、虚假员工花名册</li>
            <li>利用 AI 解答从事非法劳动用工(如虚假裁员、逃薪)</li>
            <li>转售、转让本平台服务给第三方</li>
            <li>恶意攻击、爬取、干扰平台正常运行</li>
            <li>违反中国法律法规的其他行为</li>
          </ul>
          <p>违反上述规范, 我们有权立即终止服务, 必要时向监管部门报告。</p>
        </Section>

        <Section title="六、AI 服务声明">
          <ul>
            <li>本平台集成智谱 GLM-4 等大模型, AI 解答仅供参考, **不构成正式法律意见**。</li>
            <li>重大事项(诉讼、仲裁、重大合规决策)请咨询持证律师。</li>
            <li>我们对 AI 解答的准确性、时效性不作绝对保证, 但会持续优化模型与提示词。</li>
            <li>如发现 AI 解答有误, 您可点击"反馈"按钮帮助我们改进。</li>
          </ul>
        </Section>

        <Section title="七、免责声明">
          <p>在法律允许范围内, 我们对以下情况不承担责任:</p>
          <ul>
            <li>因不可抗力(地震、战争、政策变化、网络中断)导致服务中断。</li>
            <li>因您自身原因(密码泄露、操作失误)造成的数据丢失或泄露。</li>
            <li>第三方链接的内容、安全性、准确性。</li>
            <li>您依据 AI 解答做出的决策产生的法律后果。</li>
          </ul>
        </Section>

        <Section title="八、责任限制">
          <p>
            在任何情况下, 我们对您承担的全部责任不超过您最近 12 个月内支付的服务费用。
            我们不对间接损失、利润损失、商誉损失、数据丢失承担赔偿责任。
          </p>
        </Section>

        <Section title="九、协议终止">
          <ul>
            <li><strong>您主动终止:</strong> 在「个人中心 - 注销账号」可随时终止, 已支付费用按本协议第三条处理。</li>
            <li><strong>我们终止:</strong> 如您严重违反本协议, 我们可立即终止服务且不予退款。</li>
            <li><strong>数据处理:</strong> 终止后 30 天内删除您的账户数据, 法律法规要求保留的除外。</li>
          </ul>
        </Section>

        <Section title="十、争议解决">
          <ul>
            <li>本协议适用中华人民共和国法律。</li>
            <li>因本协议产生的争议, 双方应友好协商; 协商不成的, 提交天津市有管辖权的人民法院诉讼解决。</li>
            <li>消费者(个体工商户)如与平台发生争议, 也可通过天津市消费者协会调解。</li>
          </ul>
        </Section>

        <Section title="十一、协议变更">
          <p>
            我们可能根据法规变化或业务调整修订本协议, 重大变更会通过站内信、邮件提前 7 天通知。
            不同意变更可在通知期内注销账户, 继续使用即视为接受变更。
          </p>
        </Section>

        <Section title="十二、联系我们">
          <p>
            法务事务联系人: 张三<br />
            邮箱: legal@compliance-saas.cn<br />
            电话: 022-XXXX-XXXX<br />
            地址: 天津市 XX 区 XX 路 XX 号 XX 室
          </p>
        </Section>
      </article>

      <footer className="border-t border-brand-200 bg-white py-8 text-center text-xs text-brand-500">
        © {new Date().getFullYear()} 众泉咨询法商宝典 · <Link href="/privacy" className="hover:text-accent-700">隐私政策</Link> · <Link href="/" className="hover:text-accent-700">返回首页</Link>
      </footer>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-serif text-xl font-semibold text-brand-900 heading-underline">{title}</h2>
      <div className="mt-4 space-y-3 text-sm leading-relaxed text-brand-800 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5 [&_strong]:text-brand-900 [&_strong]:font-semibold">
        {children}
      </div>
    </section>
  );
}
`;

fs.writeFileSync(target, content, 'utf8');
console.log('WROTE:', target, 'bytes:', Buffer.byteLength(content, 'utf8'));
