'use client';

// =====================================================
// 财务模型 · 左侧模型清单
// =====================================================
// 只负责展示与派发意图, 不直接调接口 —— 数据与副作用都在 FinanceWorkbench 里,
// 这样「列表」和「工作台」的状态只有一份。
// =====================================================

import { useState } from 'react';
import { FileSpreadsheet, Plus, Trash2 } from 'lucide-react';
import { formatDateTime } from './finance-format';
import type { FinanceModelSummary } from './finance-types';

export function FinanceModelList({
  models,
  activeId,
  loading,
  deletingId,
  onSelect,
  onDelete,
  onImport,
  onCreate,
}: {
  models: FinanceModelSummary[];
  activeId: string | null;
  loading: boolean;
  deletingId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onImport: () => void;
  onCreate: () => void;
}) {
  // 二次确认: 点删除后按钮变成「确认删除」
  const [confirmId, setConfirmId] = useState<string | null>(null);

  return (
    <aside className="w-full shrink-0 lg:w-60">
      <div className="card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-sm font-semibold text-ink-700">
            我的模型
            <span className="ml-1 text-xs font-normal text-slate-400">
              {models.length}
            </span>
          </h2>
        </div>

        {/* 顶部操作 */}
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onImport}
            className="btn-secondary flex-1 px-2 text-xs"
            title="从 Excel 导入经营数据"
          >
            <FileSpreadsheet className="h-4 w-4" />
            导入 Excel
          </button>
          <button
            type="button"
            onClick={onCreate}
            className="btn-primary flex-1 px-2 text-xs"
          >
            <Plus className="h-4 w-4" />
            新建模型
          </button>
        </div>

        {/* 模型列表 */}
        <div className="mt-3 space-y-1">
          {models.length === 0 && (
            <p className="rounded-md bg-paper-100 px-3 py-4 text-center text-xs leading-relaxed text-slate-500">
              还没有模型。
              <br />
              点「新建模型」手动录入, 或用「导入 Excel」直接吃现成的报表。
            </p>
          )}

          {models.map((m) => {
            const active = m.id === activeId;
            const confirming = confirmId === m.id;
            const deleting = deletingId === m.id;
            return (
              <div
                key={m.id}
                className={`group rounded-md border px-3 py-2 transition ${
                  active
                    ? 'border-brand-300 bg-brand-50/60'
                    : 'border-transparent hover:bg-paper-100'
                }`}
              >
                <div className="flex items-start justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => onSelect(m.id)}
                    className="min-w-0 flex-1 text-left"
                    disabled={loading}
                  >
                    <div
                      className={`truncate text-sm ${
                        active
                          ? 'font-semibold text-brand-700'
                          : 'text-ink-700'
                      }`}
                    >
                      {m.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {m.years.length} 个年度 · {m.unit}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      {formatDateTime(m.updatedAt)}
                    </div>
                  </button>

                  {/* 删除: 二次确认 */}
                  {confirming ? (
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmId(null);
                          onDelete(m.id);
                        }}
                        className="btn-danger px-2 py-1 text-xs"
                        disabled={deleting}
                      >
                        {deleting ? '删除中' : '确认删除'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        className="px-1 text-xs text-slate-400 hover:text-slate-600"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(m.id)}
                      className="shrink-0 rounded p-1 text-slate-300 opacity-0 transition hover:bg-white hover:text-risk-high focus:opacity-100 group-hover:opacity-100"
                      title="删除模型"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
