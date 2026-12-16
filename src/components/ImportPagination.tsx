import React from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';

interface ImportPaginationProps {
  /** 現在のページ番号（1始まり） */
  currentPage: number;
  /** 総ページ数 */
  totalPages: number;
  /** 表示中の開始件数（1始まり） */
  startItem: number;
  /** 表示中の終了件数 */
  endItem: number;
  /** 件数の単位（「行」または「曲」） */
  unitLabel: '行' | '曲';
  /** 配色のトーン */
  tone?: 'amber' | 'slate';
  /** ページ変更コールバック */
  onPageChange: (nextPage: number) => void;
}

/**
 * 取り込みプレビュー・未一致一覧・スキップ一覧で共通利用するページネーションバー
 * - 「前へ / 次へ」に加えて、プルダウンから任意のページ番号へ直接ジャンプ可能
 */
export const ImportPagination: React.FC<ImportPaginationProps> = ({
  currentPage,
  totalPages,
  startItem,
  endItem,
  unitLabel,
  tone = 'slate',
  onPageChange,
}) => {
  if (totalPages <= 1) return null;

  const isAmber = tone === 'amber';
  const btnClass = isAmber
    ? 'bg-white hover:bg-amber-100/70 border-amber-200 text-amber-800'
    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700';
  const selectClass = isAmber
    ? 'bg-white border-amber-200 text-amber-900 focus:ring-amber-400/40'
    : 'bg-white border-slate-200 text-slate-800 focus:ring-[#33ccbb]/40';
  const rangeTextClass = isAmber ? 'text-amber-700' : 'text-slate-500';

  return (
    <div className="pt-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
          className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed border text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${btnClass}`}
        >
          <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
          <span>前へ</span>
        </button>

        <div className="flex items-center justify-center gap-1.5 min-w-0">
          <select
            aria-label="表示するページ番号を選択"
            value={currentPage}
            onChange={(e) => onPageChange(Number(e.target.value))}
            className={`min-h-[36px] px-2 sm:px-2.5 py-1 rounded-lg border text-xs font-bold tabular-nums focus:outline-none focus:ring-2 cursor-pointer ${selectClass}`}
          >
            {Array.from({ length: totalPages }, (_, idx) => {
              const pageNum = idx + 1;
              return (
                <option key={pageNum} value={pageNum}>
                  {pageNum} / {totalPages}
                </option>
              );
            })}
          </select>
          <span
            className={`hidden sm:inline text-[11px] font-medium tabular-nums whitespace-nowrap ${rangeTextClass}`}
          >
            ({startItem}〜{endItem}
            {unitLabel}目)
          </span>
        </div>

        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed border text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${btnClass}`}
        >
          <span>次へ</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>
      <div
        className={`sm:hidden text-center text-[11px] font-medium tabular-nums ${rangeTextClass}`}
      >
        {startItem}〜{endItem}
        {unitLabel}目を表示中
      </div>
    </div>
  );
};
