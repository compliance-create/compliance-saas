'use client';

// =====================================================
// 财务模型 · 工作台(客户端)
// =====================================================
// 这里是唯一的「状态中枢」:
//   - 左侧模型清单(新建 / 删除 / 切换)
//   - 中间录入区(本地草稿 → 保存 PATCH → 自动跑一次引擎)
//   - 右侧经营看板(引擎结果)
//   - Excel 导入(预览 → 合并进模型 → 自动跑一次引擎)
// 所有 /api/finance/* 调用都在这个文件里, 子组件只管画。
// =====================================================

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Plus,
  Sparkles,
  Table,
  X,
} from 'lucide-react';
import { FinanceModelList } from './FinanceModelList';
import { FinanceEntryTable } from './FinanceEntryTable';
import { FinanceDashboard } from './FinanceDashboard';
import { FinanceImportPanel, type ImportPayload } from './FinanceImportPanel';
import { draftValues } from '@/lib/finance/view';
import { ApiFailure, apiRequest, errorMessage } from './finance-api';
import type {
  ComplianceSource,
  Diagnostic,
  Draft,
  FinanceAssumptions,
  FinanceModelDetailResponse,
  FinanceModelRecord,
  FinanceModelSummary,
  FinanceResult,
  FinanceRunResponse,
} from './finance-types';

/**
 * 工作区的三种形态。
 * 前两个是**数据来源**(财务模型只有这两种取数方式), 第三个是算完的结果。
 */
export type FinanceTab = 'import' | 'entry' | 'dashboard';

/** 数值草稿 → 引擎要的值(文本转数字, 空串丢弃)
 *
 * ⚠ 口径只有一份: 走共享取数层 src/lib/finance/view.ts 的 draftValues,
 *   「行业适配」面板判断「科目录了没」用的也是它 ——
 *   两边各写一份的话, 会出现「面板说已录、保存时算成没录」。
 */
const valuesFromDraft = draftValues;

/** 引擎的值 → 数值草稿(存文本, 避免受控 number 输入抖动) */
function draftFromValues(
  values: Record<string, Record<string, number>>,
): Draft {
  const out: Draft = {};
  for (const [key, row] of Object.entries(values ?? {})) {
    const cells: Record<string, string> = {};
    for (const [year, v] of Object.entries(row ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) cells[year] = String(v);
    }
    out[key] = cells;
  }
  return out;
}

function toSummary(m: FinanceModelRecord): FinanceModelSummary {
  return {
    id: m.id,
    name: m.name,
    unit: m.unit,
    years: m.years,
    updatedAt: m.updatedAt,
  };
}

/** 追加的下一个年度(2024 → 2025) */
function nextYearOf(years: string[]): string {
  const last = years.length ? years[years.length - 1] : '';
  const m = /^(\d{4})/.exec(last);
  if (!m) return String(new Date().getFullYear());
  return String(Number(m[1]) + 1);
}

export function FinanceWorkbench({
  initialModels,
  initialTab,
  complianceSources = [],
}: {
  initialModels: FinanceModelSummary[];
  /** 初始工作区 —— 从合规模块页的「两种方式」入口带过来 (?mode=import / ?mode=entry) */
  initialTab?: FinanceTab;
  /** 已完成的审核报告 —— 可以一键把年化损失带进财务模型 */
  complianceSources?: ComplianceSource[];
}) {
  const [models, setModels] = useState<FinanceModelSummary[]>(initialModels);
  const [activeId, setActiveId] = useState<string | null>(
    initialModels.length ? initialModels[0].id : null,
  );

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [creating, setCreating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const [tab, setTab] = useState<FinanceTab>(initialTab ?? 'entry');

  // 当前模型的可编辑副本
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('万元');
  const [years, setYears] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>({});
  const [assumptions, setAssumptions] = useState<FinanceAssumptions>({});
  const [result, setResult] = useState<FinanceResult | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);

  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('万元');

  function handleError(e: unknown) {
    if (e instanceof ApiFailure && e.needsUpgrade) {
      setUpgrade(true);
      setError(e.message);
      return;
    }
    setError(errorMessage(e));
  }

  // ---------------- 载入 ----------------
  async function loadModel(id: string) {
    setLoading(true);
    try {
      const res = await apiRequest<FinanceModelDetailResponse>(
        `/api/finance/models/${id}`,
      );
      setActiveId(id);
      setName(res.model.name);
      setUnit(res.model.unit);
      setYears(res.model.years);
      setDraft(draftFromValues(res.model.values));
      // 假设原样带回, 保存时不要把模型上已有的假设冲掉
      setAssumptions(res.model.assumptions ?? {});
      setResult(res.lastRun?.result ?? null);
      setDiagnostics(res.lastRun?.diagnostics ?? []);
      setDirty(false);
      setError(null);
    } catch (e) {
      handleError(e);
    } finally {
      setLoading(false);
    }
  }

  // 首次进入: 自动打开最近更新的那个模型
  useEffect(() => {
    if (initialModels.length) void loadModel(initialModels[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------- 保存 / 计算 ----------------
  async function saveModel(): Promise<boolean> {
    if (!activeId) return false;
    setSaving(true);
    try {
      const res = await apiRequest<{ model: FinanceModelRecord }>(
        `/api/finance/models/${activeId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim() || '我的财务模型',
            unit,
            years,
            values: valuesFromDraft(draft),
            assumptions,
          }),
        },
      );
      setDirty(false);
      setModels((prev) =>
        prev.map((m) => (m.id === res.model.id ? toSummary(res.model) : m)),
      );
      setError(null);
      return true;
    } catch (e) {
      handleError(e);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function runById(id: string) {
    setRunning(true);
    try {
      const res = await apiRequest<FinanceRunResponse>(
        `/api/finance/models/${id}/run`,
        { method: 'POST' },
      );
      setResult(res.result);
      setDiagnostics(res.diagnostics ?? []);
      setError(null);
    } catch (e) {
      handleError(e);
    } finally {
      setRunning(false);
    }
  }

  /** 计算: 有未保存改动就先存再跑(引擎跑的是库里那份数据) */
  async function runModel() {
    if (!activeId) return;
    if (dirty) {
      const ok = await saveModel();
      if (!ok) return;
    }
    await runById(activeId);
  }

  /** 保存: PATCH 之后自动跑一次引擎, 让录入区底部的缺科目/平衡提示跟上 */
  async function saveAndRun() {
    if (!activeId) return;
    const ok = await saveModel();
    if (!ok) return;
    await runById(activeId);
  }

  /**
   * 导出 Excel: 拿到引擎算完的结果, 生成一份能直接交付给客户的 xlsx。
   *
   * 为什么用 fetch + blob 而不是 <a href>:
   *   - 要能显示「导出中…」和失败提示(门禁 403 要引导去升级)
   *   - 要按服务端给的文件名落盘(中文名)
   *
   * ⚠ 导出的内容是服务端「最后一次计算的结果」, 与屏幕上的看板一致。
   *   有未保存改动时先存一次 —— 免得文件里是旧数据、屏幕上是新数据。
   */
  async function handleExport() {
    if (!activeId) return;
    setExporting(true);
    try {
      if (dirty) {
        const ok = await saveModel();
        if (!ok) return;
      }

      const res = await fetch(`/api/finance/models/${activeId}/export`, {
        method: 'GET',
        credentials: 'same-origin',
      });

      if (!res.ok) {
        let code = 'export_failed';
        let message = `导出失败(${res.status})`;
        try {
          const body = await res.json();
          if (body && typeof body.error === 'string') code = body.error;
          if (body && typeof body.message === 'string' && body.message) {
            message = body.message;
          }
        } catch {
          /* 不是 JSON 就用默认文案 */
        }
        throw new ApiFailure(res.status, code, message);
      }

      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') ?? '';
      const m = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      const fileName = m ? decodeURIComponent(m[1]) : '财务模型导出.xlsx';

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // 立刻 revoke 会让部分浏览器下载中断, 延后释放
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      handleError(e);
    } finally {
      setExporting(false);
    }
  }

  // ---------------- 新建 / 删除 ----------------
  async function createModel(modelName: string, modelUnit: string) {
    setCreating(true);
    try {
      const thisYear = new Date().getFullYear();
      const startYears = [String(thisYear - 1), String(thisYear)];
      // 建空模型: 不塞「营业收入=0」这种占位值 —— 那会变成脏数据,
      // 还可能让用户误以为真实数字是 0。后端允许空模型, 空模型跑引擎会提示「还没录入数据」。
      const res = await apiRequest<{ model: FinanceModelRecord }>(
        '/api/finance/models',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: modelName.trim() || '我的财务模型',
            unit: modelUnit,
            years: startYears,
            values: {},
            assumptions: {},
          }),
        },
      );
      setModels((prev) => [toSummary(res.model), ...prev]);
      setNewOpen(false);
      setNewName('');
      await loadModel(res.model.id);
      // 手动录入是「方式二」, 建完模型直接落到录入页, 不用再点一次
      setTab('entry');
    } catch (e) {
      handleError(e);
    } finally {
      setCreating(false);
    }
  }

  async function deleteModel(id: string) {
    setDeletingId(id);
    try {
      await apiRequest<{ ok: boolean }>(`/api/finance/models/${id}`, {
        method: 'DELETE',
      });
      const rest = models.filter((m) => m.id !== id);
      setModels(rest);
      if (activeId === id) {
        setActiveId(null);
        setResult(null);
        setDiagnostics([]);
        setDirty(false);
        if (rest.length) await loadModel(rest[0].id);
      }
    } catch (e) {
      handleError(e);
    } finally {
      setDeletingId(null);
    }
  }

  // ---------------- 导入 ----------------
  async function applyImport(payload: ImportPayload) {
    setApplying(true);
    try {
      let targetId = activeId;
      if (!targetId) {
        // 没有模型: 先自动建一个, 再把导入数据写进去
        const created = await apiRequest<{ model: FinanceModelRecord }>(
          '/api/finance/models',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: '导入的财务数据',
              unit: payload.unit,
              years: payload.years,
              values: payload.values,
              assumptions: {},
            }),
          },
        );
        targetId = created.model.id;
        setModels((prev) => [toSummary(created.model), ...prev]);
      } else {
        // 合并进当前模型: 同科目按年份覆盖, 文件里没有的科目保留手工录入
        const merged: Record<string, Record<string, number>> = {
          ...valuesFromDraft(draft),
        };
        for (const [key, row] of Object.entries(payload.values)) {
          merged[key] = { ...(merged[key] ?? {}), ...row };
        }
        const mergedYears = [...new Set([...years, ...payload.years])].sort();
        const res = await apiRequest<{ model: FinanceModelRecord }>(
          `/api/finance/models/${targetId}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              unit: payload.unit,
              years: mergedYears,
              values: merged,
              assumptions,
            }),
          },
        );
        setModels((prev) =>
          prev.map((m) => (m.id === res.model.id ? toSummary(res.model) : m)),
        );
      }
      await loadModel(targetId);
      await runById(targetId);
      // 导入完落到「手动录入数字」页: 让用户看到已经填进去的数据, 缺什么再补
      setTab('entry');
    } catch (e) {
      handleError(e);
    } finally {
      setApplying(false);
    }
  }

  // ---------------- 录入区交互 ----------------
  function handleChangeCell(accountKey: string, year: string, text: string) {
    setDraft((prev) => ({
      ...prev,
      [accountKey]: { ...(prev[accountKey] ?? {}), [year]: text },
    }));
    setDirty(true);
  }

  function handleAddYear() {
    const next = nextYearOf(years);
    if (years.includes(next)) return;
    setYears((prev) => [...prev, next]);
    setDirty(true);
  }

  function handleRemoveYear(target: string) {
    setYears((prev) => prev.filter((y) => y !== target));
    setDraft((prev) => {
      const next: Draft = {};
      for (const [key, cells] of Object.entries(prev)) {
        const { [target]: _drop, ...rest } = cells;
        next[key] = rest;
      }
      return next;
    });
    setDirty(true);
  }

  // ---------------- 渲染 ----------------
  return (
    <>
      {/* 页面头部右侧的操作按钮(标题在服务端页面里) */}
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={!activeId || exporting}
          className="btn-secondary"
          title={
            activeId
              ? '把经营看板、利润表、资产负债表等导出为 Excel'
              : '先有一个模型才能导出'
          }
        >
          <Download className="h-4 w-4" />
          {exporting ? '导出中…' : '导出 Excel'}
        </button>
        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          新建模型
        </button>
      </div>

      <div className="w-full space-y-4">
        {/* 订阅门禁引导 */}
        {upgrade && (
          <div className="card border-brand-300 bg-brand-50 p-4">
            <div className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
              <div>
                <div className="text-sm font-semibold text-brand-800">
                  该功能需要有效订阅
                </div>
                <div className="mt-1 text-xs leading-relaxed text-brand-700">
                  {error ?? '试用已到期或尚未开通, 升级后即可使用财务模型。'}
                </div>
                <Link href="/dashboard/billing" className="btn-primary mt-3">
                  前往订阅管理升级
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* 普通错误提示 */}
        {error && !upgrade && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 text-amber-500 hover:text-amber-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-col gap-4 lg:flex-row">
          {/* 左栏: 模型清单 */}
          <FinanceModelList
            models={models}
            activeId={activeId}
            loading={loading}
            deletingId={deletingId}
            onSelect={(id) => void loadModel(id)}
            onDelete={(id) => void deleteModel(id)}
            onImport={() => setTab('import')}
            onCreate={() => setNewOpen(true)}
          />

          {/* 右栏: 主区 */}
          <main className="min-w-0 flex-1">
            {/* ⚠ 没有模型时也能进「Excel 导入」工作区 —— 导入不需要先建模型,
                applyImport 会自动建一个; 另外两个工作区必须有模型才能渲染。 */}
            {activeId || tab === 'import' ? (
              <>
                {/* 工作区切换: 前两个是**两种数据来源**, 第三个是算出来的结果。
                    sticky 是因为录入表和导入预览都很长, 切换时要能一直看得到这三个入口。 */}
                <div className="sticky top-0 z-10 mb-4 flex flex-wrap items-center gap-1 border-b border-ink-200 bg-white/95 backdrop-blur">
                  <button
                    type="button"
                    onClick={() => setTab('import')}
                    className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm transition ${
                      tab === 'import'
                        ? 'border-brand-500 font-semibold text-brand-700'
                        : 'border-transparent text-slate-500 hover:text-ink-700'
                    }`}
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    Excel 导入
                    <span className="rounded bg-paper-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500">
                      方式一
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('entry')}
                    className={`-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm transition ${
                      tab === 'entry'
                        ? 'border-brand-500 font-semibold text-brand-700'
                        : 'border-transparent text-slate-500 hover:text-ink-700'
                    }`}
                  >
                    <Table className="h-4 w-4" />
                    手动录入数字
                    <span className="rounded bg-paper-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500">
                      方式二
                    </span>
                  </button>
                  <span className="mx-1 h-4 w-px bg-ink-200" />
                  <button
                    type="button"
                    onClick={() => setTab('dashboard')}
                    className={`-mb-px flex items-center gap-1 border-b-2 px-4 py-2 text-sm transition ${
                      tab === 'dashboard'
                        ? 'border-brand-500 font-semibold text-brand-700'
                        : 'border-transparent text-slate-500 hover:text-ink-700'
                    }`}
                  >
                    经营看板
                    {diagnostics.length > 0 && (
                      <span className="badge badge-mid">{diagnostics.length}</span>
                    )}
                  </button>
                </div>

                {tab === 'import' ? (
                  <div className="card p-5">
                    <FinanceImportPanel
                      defaultUnit={unit}
                      applying={applying}
                      onApply={(payload) => void applyImport(payload)}
                      onNeedsUpgrade={() => setUpgrade(true)}
                    />
                  </div>
                ) : tab === 'entry' && activeId ? (
                  <FinanceEntryTable
                    modelId={activeId}
                    name={name}
                    unit={unit}
                    years={years}
                    draft={draft}
                    assumptions={assumptions}
                    complianceSources={complianceSources}
                    dirty={dirty}
                    saving={saving}
                    running={running}
                    result={result}
                    onRename={(v) => {
                      setName(v);
                      setDirty(true);
                    }}
                    onUnitChange={(v) => {
                      setUnit(v);
                      setDirty(true);
                    }}
                    onAssumptionsChange={(next) => {
                      setAssumptions(next);
                      setDirty(true);
                    }}
                    onChangeCell={handleChangeCell}
                    onAddYear={handleAddYear}
                    onRemoveYear={handleRemoveYear}
                    onSave={() => void saveAndRun()}
                    onRun={() => void runModel()}
                  />
                ) : tab === 'dashboard' && activeId ? (
                  <FinanceDashboard
                    result={result}
                    unit={unit}
                    loading={running}
                  />
                ) : null}
              </>
            ) : (
              /* ---------------- 还没有模型: 先选一种数据来源 ---------------- */
              <div className="card p-6 md:p-8">
                <div className="text-center">
                  <h3 className="font-serif text-base font-semibold text-ink-700">
                    先选一种方式, 把经营数据放进来
                  </h3>
                  <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-slate-600">
                    财务模型的数据来源只有两种: 从 Excel 报表导入, 或者自己逐项填数字。
                    两种方式进的是同一个模型, 随时可以来回切。
                  </p>
                </div>

                <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* 方式一: Excel 导入 */}
                  <button
                    type="button"
                    onClick={() => setTab('import')}
                    className="group flex items-start gap-4 rounded-lg border border-ink-200 p-5 text-left transition hover:border-brand-300 hover:bg-brand-50/40"
                  >
                    <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
                      <FileSpreadsheet className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-semibold text-ink-700">Excel 导入</h4>
                        <span className="rounded bg-paper-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                          方式一
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        把现有的报表(.xlsx)传上来, 自动认出科目与年份, 逐行确认后入模型。
                        宽表格式即可, 不需要整理。
                      </p>
                      <div className="mt-3 text-xs font-medium text-brand-700">
                        上传报表 →
                      </div>
                    </div>
                  </button>

                  {/* 方式二: 手动录入数字 */}
                  <button
                    type="button"
                    onClick={() => setNewOpen(true)}
                    className="group flex items-start gap-4 rounded-lg border border-ink-200 p-5 text-left transition hover:border-brand-300 hover:bg-brand-50/40"
                  >
                    <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                      <Table className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-semibold text-ink-700">手动录入数字</h4>
                        <span className="rounded bg-paper-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                          方式二
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        按利润表 / 营运资金 / 长期资产 / 资本债务 / 现金流五张表逐项填,
                        行列都是科目和年度, 填完点「计算」直接出结果。
                      </p>
                      <div className="mt-3 text-xs font-medium text-brand-700">
                        新建模型并开始填写 →
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* ---------------- 新建模型弹窗 ---------------- */}
      {newOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <div className="card w-full max-w-md p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-serif text-lg font-semibold text-ink-700">
                  新建财务模型
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  会自动创建最近两个年度的空白模型, 录完数据点「计算」即可出看板。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="btn-ghost px-2 py-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <label className="label" htmlFor="new-model-name">
                模型名称
              </label>
              <input
                id="new-model-name"
                className="input"
                value={newName}
                maxLength={60}
                placeholder="例如: 2024 年度经营模型"
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>

            <div className="mt-4">
              <label className="label" htmlFor="new-model-unit">
                金额单位
              </label>
              <select
                id="new-model-unit"
                className="select"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
              >
                <option value="元">元</option>
                <option value="万元">万元</option>
                <option value="亿元">亿元</option>
              </select>
              <p className="mt-1 text-xs text-slate-400">
                录入与展示都按这个单位走, 之后可以在录入页改。
              </p>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="btn-secondary"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void createModel(newName, newUnit)}
                disabled={creating}
                className="btn-primary"
              >
                {creating ? '创建中…' : '创建'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel 导入不再用弹窗 —— 它是工作台里的「方式一」工作区, 见上方 tab */}
    </>
  );
}
