'use client';

import { useState } from 'react';
import { calcVatExemption, calcSmallMicroTax, calcStampDuty } from '@/lib/tax-engine';

type Tab = 'vat' | 'cit' | 'stamp';

export function TaxCalculator() {
  const [tab, setTab] = useState<Tab>('vat');

  return (
    <div className="card p-6">
      <div className="flex items-center gap-2 border-b border-slate-200 mb-5">
        <TabButton active={tab === 'vat'} onClick={() => setTab('vat')}>
          增值税免征判定
        </TabButton>
        <TabButton active={tab === 'cit'} onClick={() => setTab('cit')}>
          小型微利企业税率
        </TabButton>
        <TabButton active={tab === 'stamp'} onClick={() => setTab('stamp')}>
          印花税计算
        </TabButton>
      </div>

      {tab === 'vat' && <VatCalc />}
      {tab === 'cit' && <CitCalc />}
      {tab === 'stamp' && <StampCalc />}

      <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
        <strong>政策依据:</strong>
        <ul className="mt-1 list-disc pl-5 space-y-0.5">
          {/* ⚠ 2026-12-02: 条号体例统一为阿拉伯(与 legalBasis 一致)。
              原来这里写的是「第二十三条 / 第二十八条 / 第四条」—— 和旁边的
              legalBasis(第23条 / 第28条 / 第4条) 分叉两套体例, 客户一眼就能看出不一致。 */}
          <li>增值税: 《增值税法》第23条 + 财政部 税务总局公告2026年第10号 (起征点月 10 万/季 30 万; 3% 征收率减按 1%, 政策期 2026-01-01 至 2027-12-31)</li>
          <li>企业所得税: 《企业所得税法》第28条 + 财政部 税务总局公告2023年第12号 (小微利减按 25% 计所得、按 20% 税率缴, 实际税负统一 5%, 延续至 2027-12-31)</li>
          <li>印花税: 《印花税法》第4条及所附税目税率表 (2022-07-01 施行; 运输合同万分之三; 据实计税, 无"不足 1 角免征")</li>
        </ul>
        <p className="mt-2 italic">本计算结果仅供参考, 不构成税务师/律师的正式意见, 实际申报以税务机关认定为准。</p>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? 'px-4 py-2 text-sm font-semibold text-brand-700 border-b-2 border-brand-700 -mb-px'
          : 'px-4 py-2 text-sm text-slate-600 hover:text-slate-900'
      }
    >
      {children}
    </button>
  );
}

// ===================== 增值税 =====================
function VatCalc() {
  const [taxpayer, setTaxpayer] = useState<'small_scale' | 'general'>('small_scale');
  const [period, setPeriod] = useState<'month' | 'quarter'>('month');
  const [monthlyYuan, setMonthlyYuan] = useState('');
  const [quarterlyYuan, setQuarterlyYuan] = useState('');

  const monthlyCents = monthlyYuan ? Math.round(parseFloat(monthlyYuan) * 100) : undefined;
  const quarterlyCents = quarterlyYuan ? Math.round(parseFloat(quarterlyYuan) * 100) : undefined;

  const result = (monthlyCents || quarterlyCents)
    ? calcVatExemption({
        monthly_sales_cents: period === 'month' ? monthlyCents : undefined,
        quarterly_sales_cents: period === 'quarter' ? quarterlyCents : undefined,
        taxpayer_type: taxpayer,
      })
    : null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div>
        <h3 className="text-base font-semibold text-slate-900">输入信息</h3>
        <div className="mt-4 space-y-3">
          <Field label="纳税人类型">
            <select
              className="select"
              value={taxpayer}
              onChange={(e) => setTaxpayer(e.target.value as 'small_scale' | 'general')}
            >
              <option value="small_scale">小规模纳税人 (可享月销 10 万免征)</option>
              <option value="general">一般纳税人 (按 13%/9%/6% 征税)</option>
            </select>
          </Field>
          {taxpayer === 'small_scale' && (
            <>
              <Field label="申报周期">
                <select
                  className="select"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as 'month' | 'quarter')}
                >
                  <option value="month">按月申报</option>
                  <option value="quarter">按季申报</option>
                </select>
              </Field>
              {period === 'month' ? (
                <Field label="月销售额 (元)">
                  <input
                    type="number"
                    className="input"
                    placeholder="如 85000"
                    value={monthlyYuan}
                    onChange={(e) => setMonthlyYuan(e.target.value)}
                  />
                </Field>
              ) : (
                <Field label="季度销售额 (元)">
                  <input
                    type="number"
                    className="input"
                    placeholder="如 250000"
                    value={quarterlyYuan}
                    onChange={(e) => setQuarterlyYuan(e.target.value)}
                  />
                </Field>
              )}
            </>
          )}
        </div>
      </div>

      <div>
        <h3 className="text-base font-semibold text-slate-900">判定结果</h3>
        {result ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <Row k="纳税人类型" v={result.taxpayer_type} />
            {result.period && <Row k="申报周期" v={result.period} />}
            {result.monthly_sales_cents !== undefined && (
              <Row k="月销售额" v={`¥${(result.monthly_sales_cents / 100).toLocaleString()}`} />
            )}
            {result.quarterly_sales_cents !== undefined && (
              <Row k="季度销售额" v={`¥${(result.quarterly_sales_cents / 100).toLocaleString()}`} />
            )}
            {result.threshold_cents !== undefined && (
              <Row k="免征门槛" v={`¥${(result.threshold_cents / 100).toLocaleString()}`} />
            )}
            <div className="pt-2 border-t border-slate-200">
              <Row k="是否免征" v={result.exempt ? '✅ 免征' : '❌ 应征'} />
              <div className="text-sm text-slate-700 mt-1">{result.reason}</div>
              {result.payable_cents !== undefined && result.payable_cents > 0 && (
                <div className="mt-2 text-lg font-bold text-amber-700">
                  应缴增值税: ¥{(result.payable_cents / 100).toLocaleString()}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 text-sm text-slate-500">填写销售额后查看判定结果</div>
        )}
      </div>
    </div>
  );
}

// ===================== 小微利 =====================
function CitCalc() {
  const [taxableIncomeYuan, setTaxableIncomeYuan] = useState('');
  const [headcount, setHeadcount] = useState('');
  const [totalAssetsYuan, setTotalAssetsYuan] = useState('');

  const incomeCents = taxableIncomeYuan ? Math.round(parseFloat(taxableIncomeYuan) * 100) : undefined;
  const assetsCents = totalAssetsYuan ? Math.round(parseFloat(totalAssetsYuan) * 100) : undefined;
  const hc = headcount ? parseInt(headcount, 10) : undefined;

  const result =
    incomeCents !== undefined && hc !== undefined && assetsCents !== undefined
      ? calcSmallMicroTax({
          annual_taxable_income_cents: incomeCents,
          headcount: hc,
          total_assets_cents: assetsCents,
        })
      : null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div>
        <h3 className="text-base font-semibold text-slate-900">企业信息</h3>
        <div className="mt-4 space-y-3">
          <Field label="年应纳税所得额 (元)">
            <input
              type="number"
              className="input"
              placeholder="如 1800000"
              value={taxableIncomeYuan}
              onChange={(e) => setTaxableIncomeYuan(e.target.value)}
            />
          </Field>
          <Field label="从业人数">
            <input
              type="number"
              className="input"
              placeholder="如 50"
              value={headcount}
              onChange={(e) => setHeadcount(e.target.value)}
            />
          </Field>
          <Field label="资产总额 (元)">
            <input
              type="number"
              className="input"
              placeholder="如 20000000"
              value={totalAssetsYuan}
              onChange={(e) => setTotalAssetsYuan(e.target.value)}
            />
          </Field>
          {/* ⚠ 2026-12-02: 原来这里是一个「行业」输入框, 标签写着
              「含『金融/房地产/建筑/娱乐』则不享优惠」——
              **那份清单是平台自己编的**: 优惠公告只写「从事国家非限制和禁止行业」,
              并未列举任何行业。而房地产企业只要满足三条件**是可以**享受优惠的,
              平台一句话可能让客户多缴税。
              现在平台不判定行业, 如实写明「需自行核对目录」。 */}
          <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
            ⚠ 行业限制: 优惠公告<strong>未列举具体行业</strong>, 平台不代为判定 ——
            请自行核对国家限制和禁止行业目录。若企业属于限制或禁止行业, 不享受本优惠。
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-base font-semibold text-slate-900">判定结果</h3>
        {result ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <Row k="是否小微利" v={result.eligible ? '✅ 符合' : '❌ 不符合'} />
            <div className="text-sm text-slate-700">{result.reason}</div>
            {result.formula && <Row k="计算公式" v={result.formula} />}
            {result.incomeYuan !== undefined && (
              <Row k="年应税所得" v={`¥${result.incomeYuan.toLocaleString()}`} />
            )}
            {result.taxYuan !== undefined && (
              <Row k="应纳所得税" v={`¥${result.taxYuan.toLocaleString()}`} />
            )}
            {result.effective_rate !== undefined && (
              <Row k="实际税率" v={`${(result.effective_rate * 100).toFixed(2)}%`} />
            )}
            {result.saved_yuan !== undefined && result.saved_yuan > 0 && (
              <div className="pt-2 border-t border-slate-200">
                <Row k="常规 25% 应纳" v={`¥${((result.normal_tax_cents ?? 0) / 100).toLocaleString()}`} />
                <div className="mt-2 text-lg font-bold text-emerald-700">
                  💰 优惠节税: ¥{result.saved_yuan.toLocaleString()}
                </div>
              </div>
            )}
            {result.total_tax_cents !== undefined && !result.eligible && (
              <div className="mt-2 text-lg font-bold text-amber-700">
                应纳所得税: ¥{(result.total_tax_cents / 100).toLocaleString()}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 text-sm text-slate-500">填完所有字段查看判定结果</div>
        )}
      </div>
    </div>
  );
}

// ===================== 印花税 =====================
function StampCalc() {
  const [contractType, setContractType] = useState<
    'purchase_sale' | 'loan' | 'property_lease' | 'property_insurance' | 'cargo_transport'
  >('purchase_sale');
  const [amountYuan, setAmountYuan] = useState('');

  const amountCents = amountYuan ? Math.round(parseFloat(amountYuan) * 100) : 0;
  const result = amountCents > 0 ? calcStampDuty({ contract_type: contractType, contract_amount_cents: amountCents }) : null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div>
        <h3 className="text-base font-semibold text-slate-900">合同信息</h3>
        <div className="mt-4 space-y-3">
          <Field label="合同类型">
            <select
              className="select"
              value={contractType}
              onChange={(e) => setContractType(e.target.value as 'purchase_sale' | 'loan' | 'property_lease' | 'property_insurance' | 'cargo_transport')}
            >
              <option value="purchase_sale">购销合同 (0.03%)</option>
              <option value="loan">借款合同 (0.005%)</option>
              <option value="property_lease">财产租赁合同 (0.1%)</option>
              <option value="property_insurance">财产保险合同 (0.1%)</option>
              <option value="cargo_transport">运输合同 (0.03%)</option>
            </select>
          </Field>
          <Field label="合同金额 (元)">
            <input
              type="number"
              className="input"
              placeholder="如 1000000"
              value={amountYuan}
              onChange={(e) => setAmountYuan(e.target.value)}
            />
          </Field>
        </div>
      </div>

      <div>
        <h3 className="text-base font-semibold text-slate-900">计算结果</h3>
        {result && !('error' in result) ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <Row k="合同类型" v={result.contract_type} />
            <Row k="合同金额" v={`¥${(result.contract_amount_yuan ?? 0).toLocaleString()}`} />
            <Row k="适用税率" v={result.rate_label} />
            <Row k="应缴印花税" v={`¥${(result.payable_yuan ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`} />
            {result.exempt && <div className="text-sm text-emerald-700">✅ {result.exempt}</div>}
            {result.note && <div className="text-xs text-slate-500">{result.note}</div>}
            <div className="pt-2 border-t border-slate-200 text-xs text-slate-500">
              依据: {result.legal_basis}
            </div>
          </div>
        ) : (
          <div className="mt-4 text-sm text-slate-500">填写合同金额查看结果</div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="flex items-baseline justify-between text-sm">
      <span className="text-slate-500">{k}</span>
      <span className="font-medium text-slate-900">{v}</span>
    </div>
  );
}
