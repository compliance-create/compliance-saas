'use client';

// =====================================================
// 财务模型 · Excel 导入面板
// =====================================================
// 流程: 选文件 → POST /api/finance/import(只识别, 不落库)
//       → 预览(可改归属科目 / 勾选 / 换工作表 / 选单位)
//       → 「应用到当前模型」把勾选的数据合成 values 交给工作台
// 换工作表会带着同一个文件重新 POST 一次(带 sheetName 字段)。
//
// ⚠ 这个组件**不带弹窗外壳**: 它既可以被 FinanceImportDialog 包成弹窗,
//   也可以直接嵌在工作台的「Excel 导入」工作区里 ——
//   财务模型是独立模块, 导入和手动录入是并列的两种数据来源,
//   不该只能从弹窗里进。
// =====================================================

import { useRef, useState, type ChangeEvent } from 'react';
import { FileSpreadsheet, Upload, X } from 'lucide-react';
import { FINANCE_GROUP_META, FINANCE_ACCOUNTS } from '@/lib/finance/accounts';
import { ApiFailure, apiRequest, errorMessage } from './finance-api';
import { formatNumber } from './finance-format';
import type { ImportResponse } from './finance-types';

const UNIT_OPTIONS = ['元', '万元', '亿元'] as const;

export interface ImportPayload {
  values: Record<string, Record<string, number>>;
  years: string[];
  unit: string;
}

export function FinanceImportPanel({
  defaultUnit,
  applying,
  onApply,
  onNeedsUpgrade,
  onCancel,
}: {
  defaultUnit: string;
  applying: boolean;
  onApply: (payload: ImportPayload) => void;
  onNeedsUpgrade?: () => void;
  /** 传了就显示「取消 / X」; 不传就是内嵌工作区, 取消按钮不出现 */
  onCancel?: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<ImportResponse | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  /** 每一行是否导入(下标与 result.accounts 对齐) */
  const [selected, setSelected] = useState<boolean[]>([]);
  /** 每一行改成的科目 key */
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [unit, setUnit] = useState<string>(defaultUnit);

  // 默认单位在打开瞬间取一次, 避免父组件改单位时把已选单位冲掉
  const defaultUnitRef = useRef(defaultUnit);
  defaultUnitRef.current = defaultUnit;

  async function doImport(f: File, sheetName?: string) {
    setImporting(true);
    setImportError(null);
    try {
      const fd = new FormData();
      fd.append('file', f);
      if (sheetName) fd.append('sheetName', sheetName);
      const res = await apiRequest<ImportResponse>('/api/finance/import', {
        method: 'POST',
        body: fd,
      });
      setData(res);
      setFile(f);
      setSelected(res.result.accounts.map(() => true));
      setOverrides({});
      const hint = res.result.unitHint;
      setUnit(
        hint === '元' || hint === '万元' || hint === '亿元'
          ? hint
          : defaultUnitRef.current,
      );
    } catch (e) {
      setImportError(errorMessage(e));
      if (e instanceof ApiFailure && e.needsUpgrade) onNeedsUpgrade?.();
    } finally {
      setImporting(false);
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    await doImport(f);
  }

  async function handleSheetChange(sheetName: string) {
    if (!file) return;
    await doImport(file, sheetName);
  }

  function handleApply() {
    if (!data) return;
    const sheet = data.result;
    const values: Record<string, Record<string, number>> = {};
    sheet.accounts.forEach((acc, idx) => {
      if (!selected[idx]) return;
      const key = overrides[idx] ?? acc.key;
      const cells: Record<string, number> = {};
      for (const y of sheet.years) {
        const v = acc.values[y];
        if (typeof v === 'number' && Number.isFinite(v)) cells[y] = v;
      }
      if (Object.keys(cells).length) {
        values[key] = { ...(values[key] ?? {}), ...cells };
      }
    });
    onApply({ values, years: sheet.years, unit });
  }

  const sheet = data?.result ?? null;
  const dictGroups = groupByGroup(data?.accountDict ?? []);

  return (
    <div className="space-y-4">
      {/* 头部 */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-serif text-lg font-semibold text-ink-700">
            导入 Excel 经营数据
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            支持 .xlsx(8MB 以内)。表格需形如「科目名称 | 2022 | 2023」,
            年份写在同一行; 识别结果可以逐行调整归属后再导入。
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="btn-ghost shrink-0 px-2 py-1"
            title="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* 文件选择 */}
      <div className="flex flex-wrap items-center gap-3">
        <label className="btn-secondary cursor-pointer">
          <Upload className="h-4 w-4" />
          {importing ? '解析中…' : data ? '换一个文件' : '选择 .xlsx 文件'}
          <input
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={handleFileChange}
            disabled={importing}
          />
        </label>
        {data && (
          <span className="flex items-center gap-1 text-xs text-slate-500">
            <FileSpreadsheet className="h-4 w-4" />
            {data.fileName}
          </span>
        )}
        {!data && (
          <span className="text-xs text-slate-400">
            还没有选择文件 —— 先把报表传上来, 系统只做识别, 确认后才写入模型。
          </span>
        )}
      </div>

      {importError && (
        <div className="rounded-md border border-risk-high bg-red-50 px-3 py-2 text-xs text-red-700">
          {importError}
        </div>
      )}

      {/* 预览 */}
      {sheet && (
        <div className="space-y-3">
          {/* 基本信息 */}
          <div className="flex flex-wrap items-center gap-4 rounded-md bg-paper-100 px-4 py-3 text-xs text-slate-600">
            <span>
              工作表: <strong className="text-ink-700">{sheet.sheetName}</strong>
            </span>
            <span>
              识别年度: <strong className="text-ink-700">{sheet.years.join('、') || '—'}</strong>
            </span>
            <span>
              识别科目: <strong className="text-ink-700">{sheet.accounts.length} 行</strong>
            </span>
            <span>
              未识别: <strong className="text-ink-700">{sheet.unmatchedTotal} 行</strong>
            </span>
            {sheet.unitHint && (
              <span>
                检测到单位:{' '}
                <strong className="text-ink-700">{sheet.unitHint}</strong>
              </span>
            )}
          </div>

          {/* 工作表切换 */}
          {data && data.sheets.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">切换工作表</span>
              <select
                className="select w-56"
                value={sheet.sheetName}
                onChange={(e) => void handleSheetChange(e.target.value)}
                disabled={importing}
              >
                {data.sheets.map((s) => (
                  <option key={s.sheetName} value={s.sheetName}>
                    {s.sheetName}（{s.accounts.length} 个科目）
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* 单位 */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">模型金额单位</span>
            <select
              className="select w-32"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            >
              {UNIT_OPTIONS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            {sheet.unitHint && sheet.unitHint !== unit && (
              <span className="text-xs text-amber-600">
                文件里标的是「{sheet.unitHint}」, 与所选单位不一致, 导入后请核对金额量级。
              </span>
            )}
            {sheet.unitHint === '千元' && (
              <span className="text-xs text-amber-600">
                模型单位不支持「千元」, 原始数值保持不变, 请自行核对量级。
              </span>
            )}
          </div>

          {/* 提示 */}
          {sheet.notes.length > 0 && (
            <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              {sheet.notes.map((n, i) => (
                <li key={i}>· {n}</li>
              ))}
            </ul>
          )}

          {/* 科目预览表 */}
          {sheet.accounts.length === 0 ? (
            <div className="rounded-md border border-risk-high bg-red-50 px-4 py-3 text-xs text-red-700">
              一个科目都没识别出来。请确认: 第一行是年份表头(2022 / 2023 …),
              行首是中文科目名, 且文件是 .xlsx 格式。
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-ink-200">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-ink-200 bg-paper-100 text-xs text-slate-500">
                    <th className="w-12 px-3 py-2 text-center font-medium">导入</th>
                    <th className="w-52 px-3 py-2 text-left font-medium">归属科目</th>
                    <th className="w-48 px-3 py-2 text-left font-medium">原表标签</th>
                    {sheet.years.map((y) => (
                      <th key={y} className="px-3 py-2 text-right font-medium">
                        {y}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.accounts.map((acc, idx) => (
                    <tr key={`${acc.header}-${idx}`} className="border-b border-ink-100 last:border-0">
                      <td className="px-3 py-1.5 text-center">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-brand-500"
                          checked={selected[idx] ?? false}
                          onChange={(e) => {
                            const next = [...selected];
                            next[idx] = e.target.checked;
                            setSelected(next);
                          }}
                        />
                      </td>
                      <td className="px-3 py-1.5">
                        <select
                          className="select py-1 text-xs"
                          value={overrides[idx] ?? acc.key}
                          onChange={(e) =>
                            setOverrides((prev) => ({ ...prev, [idx]: e.target.value }))
                          }
                        >
                          {dictGroups.map((g) => (
                            <optgroup key={g.group} label={g.label}>
                              {g.items.map((it) => (
                                <option key={it.key} value={it.key}>
                                  {it.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-1.5 text-xs text-slate-500">{acc.header}</td>
                      {sheet.years.map((y) => (
                        <td key={y} className="px-3 py-1.5 text-right text-xs text-ink-700">
                          {formatNumber(acc.values[y])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 未识别行 */}
          {sheet.unmatched.length > 0 && (
            <div className="rounded-md bg-paper-100 px-4 py-3 text-xs text-slate-600">
              <div className="font-medium text-ink-700">
                没能识别的行({sheet.unmatchedTotal} 行, 最多列前 40 行)
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {sheet.unmatched.map((u, i) => (
                  <span
                    key={`${u}-${i}`}
                    className="rounded-full border border-ink-200 bg-white px-2 py-0.5"
                  >
                    {u}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-slate-500">
                这些行没有匹配到科目字典, 不会导入。可以把关键科目改成上面下拉里的
                「其他资产/负债/权益(汇总)」再导入, 让资产负债表能对上。
              </p>
            </div>
          )}
        </div>
      )}

      {/* 底部操作 */}
      <div className="flex items-center justify-between gap-3 border-t border-ink-100 pt-4">
        <p className="text-xs text-slate-400">
          {sheet
            ? `将导入 ${selected.filter(Boolean).length} 个科目 · ${sheet.years.length} 个年度`
            : '尚未选择文件'}
        </p>
        <div className="flex gap-2">
          {onCancel && (
            <button type="button" onClick={onCancel} className="btn-secondary">
              取消
            </button>
          )}
          <button
            type="button"
            onClick={handleApply}
            disabled={!sheet || sheet.accounts.length === 0 || applying}
            className="btn-primary"
          >
            {applying ? '应用中…' : '应用到当前模型'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 把科目字典按分组整理, 供「改归属」下拉分组展示 */
function groupByGroup(
  dict: Array<{ key: string; label: string; group: string }>,
): Array<{ group: string; label: string; items: Array<{ key: string; label: string }> }> {
  const groups = new Map<string, Array<{ key: string; label: string }>>();
  for (const d of dict.length ? dict : FINANCE_ACCOUNTS.map((a) => ({ key: a.key, label: a.label, group: a.group }))) {
    const g = groups.get(d.group) ?? [];
    g.push({ key: d.key, label: d.label });
    groups.set(d.group, g);
  }
  return [...groups.entries()].map(([group, items]) => ({
    group,
    label: FINANCE_GROUP_META[group as keyof typeof FINANCE_GROUP_META]?.label ?? group,
    items,
  }));
}
