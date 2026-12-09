import Link from 'next/link';
import { Scale, ArrowLeft } from 'lucide-react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import {
  getBeian,
  getContactAddress,
  getContactEmail,
  getContactPerson,
  getLlmRetentionText,
  getPhone,
  getWechat,
} from '@/lib/site-config';

export const metadata = { title: '隐私政策 · 众泉咨询法商宝典' };

export default function PrivacyPage() {
  const beian = getBeian();
  const contactPerson = getContactPerson();
  const contactEmail = getContactEmail();
  const contactAddress = getContactAddress();
  const wechat = getWechat();
  const phone = getPhone();
  const retention = getLlmRetentionText();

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
        <div className="text-sm tracking-widest text-accent-700">PRIVACY POLICY</div>
        <h1 className="mt-2 font-serif text-4xl font-bold tracking-tight text-brand-900">隐私政策</h1>
        <div className="divider-accent" />
        <p className="mt-4 text-sm text-brand-600">最后更新: 2026 年 12 月 9 日</p>

        <Section title="一、我们是谁">
          <p>
            本平台由「众泉咨询服务(天津)有限公司」(以下简称"我们")运营,
            服务地址为 https://zqzxfsbd.cn{beian ? `,ICP 备案号 ${beian}` : ',ICP 备案正在办理中'}。
            我们的联系方式: 客服微信 {wechat}、联系电话 {phone}
            {contactEmail ? `、邮箱 ${contactEmail}` : ''}。
          </p>
        </Section>

        <Section title="二、我们收集什么信息">
          <p>为提供合规审核与文件生成服务,我们会收集以下信息:</p>
          <ul>
            <li>
              <strong>账户信息:</strong> 登录账号标识(手机号、居民身份证号或统一社会信用代码,
              三者任选其一, 作为您的登录账号并用于账号唯一性校验)、密码(bcrypt 加密存储)、
              姓名、公司/店铺名称、行业代码、账号类型(个人用户/律师用户/法人用户)。
            </li>
            <li>
              <strong>业务信息:</strong> 您填写的员工数、营收、毛利率、行业等基础信息, 以及审核过程中勾选的回答、上传的合同文件(docx/pdf)。
            </li>
            <li>
              <strong>支付信息:</strong> 微信支付订单号、交易号。<strong>我们不存储您的银行卡号、支付密码等支付凭证信息</strong>,
              这些由微信支付处理。您的居民身份证号仅作为登录账号标识存储, 不用于任何支付环节。
            </li>
            <li><strong>日志信息:</strong> IP 地址、访问时间、浏览器 UA, 用于安全审计和故障排查(保留 90 天)。</li>
            <li><strong>Cookie:</strong> 用于登录态保持和访问统计(见下方 Cookie 政策)。</li>
          </ul>
        </Section>

        <Section title="三、我们如何使用这些信息">
          <p>仅在以下范围内使用:</p>
          <ul>
            <li>提供核心服务: 审核清单、量化报告、合同批注、文档下载。</li>
            <li>
              AI 环节: 使用 AI 解答、审核点解读、报告建议、文书起草、合同审阅等功能时,
              相关内容会发送给 AI 服务商(智谱 GLM, 境内服务)。具体范围为:
              <ul className="mt-1 ml-4 list-disc">
                <li>会发送: 您输入的问题与案情描述、您填写的公司名称/行业/员工规模/年营收区间;</li>
                <li>合同审阅会发送您上传的合同原文(含合同双方名称与条款内容);</li>
                <li>文书起草与案件分析会发送当事人姓名 —— 姓名是法律文书与案情分析的必需要素;</li>
                <li>
                  <strong>审核点解读</strong>会发送您在该审核点上的作答内容;
                </li>
                <li>
                  <strong>合同扫描件/图片件识别</strong>会发送整张图片(用于文字识别);
                </li>
                <li>
                  <strong>法条语义检索</strong>会把您的问题文本发送至检索接口(用于匹配相关法条);
                </li>
                <li>
                  <strong>报告增强建议</strong>会发送报告中的风险项标题与量化金额区间;
                </li>
                <li>
                  不会发送给 AI 服务商: 您的登录账号标识(手机号、居民身份证号、统一社会信用代码)、
                  住址等身份标识信息
                  (文书与案件环节会先做掩码处理, 第三方模型看不到真实号码),
                  以及您的账号密码与支付凭证。
                </li>
              </ul>
            </li>
            <li>账户安全: 登录失败频率限制(同一 IP 15 分钟内最多失败 10 次)、订阅状态与到期时间展示。</li>
            <li>法律法规要求: 配合监管部门的合法查询请求。</li>
          </ul>
          <p>
            我们<strong>不会</strong>用于: 营销推送、用户画像出售给第三方、广告精准投放。
          </p>
          <p>
            <strong>出境前的自动处理:</strong> 凡是<strong>业务上不需要</strong>身份标识的 AI 功能
            (问答、审核点解读、报告建议、法条检索、劳动实务库问答),
            我们在发送给 AI 服务商<strong>之前</strong>会先做一次自动脱敏 ——
            内容中出现的居民身份证号、手机号、电子邮箱、银行账号等, 会被替换成
            <code>【证件号1】</code> 这类占位符后再发出; 第三方模型拿到的是占位符, 不是真实号码。
            合同审阅与图片识别属于业务必需原文外发, 不做此替换, 其范围已在上一条列明。
          </p>
        </Section>

        <Section title="四、信息存储与跨境">
          <p>
            所有数据存储在腾讯云北京机房(中国大陆境内), 不涉及跨境传输。
            网站全程 HTTPS 加密访问; 数据库部署在服务器本机, 应用通过本机回环地址(localhost)连接,
            数据不经公网传输。
            数据库备份保留 30 天, 过期自动清理。
            账号数据在您注销时即时从数据库与文件存储中删除; 备份中的副本随备份轮转在 30 天内一并清除,
            法律法规要求继续保留的记录除外。
          </p>
          <p>
            <strong>AI 服务商的留存边界:</strong> 我们使用的 AI 服务商为境内服务商,
            其平台提供「数据内容不留存」能力(需在其控制台提交申请, 以平台确认结果为准)。
            <strong>当前状态: {retention.status}。</strong>
            {retention.detail}
          </p>
        </Section>

        <Section title="五、第三方共享">
          <p>仅在以下情况下共享您的信息:</p>
          <ul>
            <li><strong>AI 服务:</strong> 智谱 GLM-4 (北京智谱 AI, 境内服务) 用于生成 AI 解答。</li>
            <li><strong>支付:</strong> 微信支付用于处理订阅付款。</li>
            <li><strong>云服务:</strong> 腾讯云提供服务器、数据库、CDN 加速。</li>
            <li><strong>监管:</strong> 配合公安机关、市场监管等部门合法查询。</li>
          </ul>
          <p>
            上述第三方按各自的服务协议承担数据处理责任。我们不会将您的信息用于本政策之外的目的,
            也不会出售给第三方。
          </p>
        </Section>

        <Section title="六、您的权利">
          <p>依据《个人信息保护法》, 您享有:</p>
          <ul>
            <li><strong>查阅权:</strong> 在「设置」页面点击「导出我的全部数据(JSON)」可下载您的全部数据。</li>
            <li><strong>更正权:</strong> 在「设置」页面可修改您的姓名、公司/店铺名称、行业与经营假设等信息。</li>
            <li>
              <strong>删除权:</strong> 在「设置」页面的「注销账号」区域可删除账户,
              账号数据在注销时即时删除(备份中的副本在 30 天内随备份轮转清除)。
            </li>
            <li><strong>撤回授权:</strong> 注销账号即视为撤回所有授权。</li>
            <li>
              <strong>投诉举报:</strong> 如认为我们违规, 可向网信办 12377 投诉,
              也可联系客服微信 {wechat} 或致电 {phone}
              {contactEmail ? `、发邮件至 ${contactEmail}` : ''}。
            </li>
          </ul>
        </Section>

        <Section title="七、Cookie 政策">
          <p>我们使用:</p>
          <ul>
            <li><strong>必要 Cookie:</strong> 登录态(session token), 关闭后无法使用核心功能, <strong>无法关闭</strong>。</li>
            <li>
              <strong>分析 Cookie:</strong> 用于访问统计与渠道归因(自建, 不使用第三方), 与登录态相互独立。
              埋点数据<strong>不记录您的 IP 地址</strong> —— IP 只用于计算请求限流配额, 用完即弃;
              未登录时以浏览器随机标识(zq_vid)记录, 登录后的事件才会关联到您的账号。
            </li>
            <li>
              <strong>如何停止统计:</strong> 您可随时在浏览器设置中清除本站 Cookie(zq_vid、zq_src)。
              清除后平台不再通过 Cookie 识别该浏览器, 不影响核心功能使用。
            </li>
          </ul>
        </Section>

        <Section title="八、未成年人保护">
          <p>
            本平台面向个人用户、律师用户, 以及企业用户(法人/员工), 不面向未成年人。
            使用居民身份证号注册时, 平台会校验该身份证号对应的出生日期, 未满 18 周岁的注册请求会被拒绝;
            使用手机号注册时, 平台无法据此核验年龄 —— 如您未满 18 周岁, 请勿注册, 并请联系我们删除账号。
            如发现误收集, 请联系我们立即删除。
          </p>
        </Section>

        <Section title="九、政策修订">
          <p>
            本政策可能随业务或法规变化修订, 重大变更会提前在本页面公示, 并同步更新页面顶部的「最后更新」日期。
            不同意变更的, 可在变更生效前注销账户。
          </p>
        </Section>

        <Section title="十、联系我们">
          <p>
            隐私事务联系人: {contactPerson || '众泉咨询法商宝典运营团队'}
            <br />
            {contactEmail && (
              <>
                邮箱: {contactEmail}
                <br />
              </>
            )}
            客服微信: {wechat}
            <br />
            联系电话: {phone}
            {contactAddress && (
              <>
                <br />
                地址: {contactAddress}
              </>
            )}
          </p>
        </Section>
      </article>

      <SiteFooter />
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
