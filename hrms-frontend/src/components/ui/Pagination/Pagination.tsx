import React, { useMemo } from 'react';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';

export interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  className?: string;
  itemLabel?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [6, 12, 24, 48],
  className,
  itemLabel = 'kết quả'
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  // Đảm bảo giá trị pageSize hiện tại luôn nằm trong danh sách chọn
  const effectivePageSizeOptions = useMemo(() => {
    const set = new Set([...pageSizeOptions, pageSize]);
    return Array.from(set).sort((a, b) => a - b);
  }, [pageSizeOptions, pageSize]);

  if (totalItems <= 0) return null;

  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(safePage * pageSize, totalItems);

  // Generate page numbers to display
  const getPageNumbers = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      if (safePage <= 4) {
        pages.push(1, 2, 3, 4, 5, '...', totalPages);
      } else if (safePage >= totalPages - 3) {
        pages.push(1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
      } else {
        pages.push(1, '...', safePage - 1, safePage, safePage + 1, '...', totalPages);
      }
    }
    return pages;
  };

  return (
    <div className={clsx(
      "flex flex-col sm:flex-row items-center justify-between px-4 py-3 border-t border-border bg-surface-alt/30 gap-3 rounded-b-lg",
      className
    )}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text-sec">
        <span className="whitespace-nowrap">
          Hiển thị <span className="font-semibold text-text-primary">{startItem}</span> -{' '}
          <span className="font-semibold text-text-primary">{endItem}</span> trong số{' '}
          <span className="font-semibold text-text-primary">{totalItems}</span> {itemLabel}
        </span>
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-text-muted whitespace-nowrap">Mỗi trang:</span>
            <div className="relative inline-flex items-center">
              <select
                value={pageSize}
                onChange={(e) => {
                  onPageSizeChange(Number(e.target.value));
                  onPageChange(1);
                }}
                className="appearance-none bg-none h-8 min-w-[64px] pl-2.5 pr-7 py-0 text-xs font-medium leading-none rounded-md border border-border bg-surface text-text-primary cursor-pointer hover:border-brand-500/50 focus:outline-none focus:ring-1 focus:ring-brand-500 focus:border-brand-500 transition-colors"
              >
                {effectivePageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-text-muted pointer-events-none absolute right-2" />
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          disabled={safePage === 1}
          className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed border border-transparent hover:border-border transition-colors text-text-sec focus:outline-none"
          title="Trang trước"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1">
          {getPageNumbers().map((p, idx) => {
            if (p === '...') {
              return (
                <span key={`dots-${idx}`} className="px-2 text-xs text-text-muted select-none">
                  ...
                </span>
              );
            }
            const pageNum = Number(p);
            const isActive = safePage === pageNum;
            return (
              <button
                key={pageNum}
                onClick={() => onPageChange(pageNum)}
                className={clsx(
                  "min-w-[32px] h-8 px-2.5 text-xs font-medium rounded-md transition-colors flex items-center justify-center border focus:outline-none",
                  isActive
                    ? "bg-brand-500 text-white border-brand-500 shadow-sm"
                    : "bg-surface hover:bg-surface-alt text-text-primary border-border"
                )}
              >
                {pageNum}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          disabled={safePage === totalPages}
          className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed border border-transparent hover:border-border transition-colors text-text-sec focus:outline-none"
          title="Trang sau"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
