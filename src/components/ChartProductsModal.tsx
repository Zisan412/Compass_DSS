import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChartProductDrilldownItem, ChartProductDrilldownResponse } from '../api/analytics';
import { formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

interface ChartProductsModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  expectedCount?: number;
  expectedValue?: number | null;
  onClose: () => void;
  fetchPage: (params: {
    search: string;
    page: number;
    pageSize: number;
  }) => Promise<ChartProductDrilldownResponse>;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Never sold';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

const PAGE_SIZE = 20;

const ChartProductsModalInner: React.FC<Omit<ChartProductsModalProps, 'open'>> = ({
  title,
  subtitle,
  expectedCount,
  expectedValue,
  onClose,
  fetchPage,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ChartProductDrilldownResponse | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const fetchPageRef = useRef(fetchPage);
  fetchPageRef.current = fetchPage;

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Lock background scroll & focus close button without scrolling viewport
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  // Load current page from server
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchPageRef
      .current({ search: debouncedSearch, page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (bodyRef.current) {
          bodyRef.current.scrollTop = 0;
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to load product breakdown.';
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [title, debouncedSearch, page]);

  const displayCount = data ? data.group_total_count : expectedCount ?? 0;
  const displayValue =
    data !== null
      ? data.group_total_value
      : expectedValue !== undefined && expectedValue !== null
        ? expectedValue
        : null;
  const products: ChartProductDrilldownItem[] = data?.products ?? [];
  const totalPages = data?.total_pages ?? 1;
  const safePage = data?.page ?? page;
  const filteredCount = data?.total ?? 0;
  const startIdx = filteredCount === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(safePage * PAGE_SIZE, filteredCount);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chart-products-modal-title"
    >
      <div
        className="fixed inset-0 bg-ink/30 backdrop-blur-[2px] animate-backdrop-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-[640px] max-h-[85vh] bg-surface border border-line rounded-xl shadow-drawer flex flex-col overflow-hidden animate-dialog-in">
        {/* Header */}
        <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3 shrink-0 bg-surface">
          <div className="min-w-0 flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="chart-products-modal-title"
                className="font-display text-section-title text-ink truncate"
              >
                {title}
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded bg-surface-muted border border-line font-label text-label-sm text-ink tabular-nums">
                {displayCount.toLocaleString('en-IN')} products
              </span>
              {displayValue !== null && (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded bg-accent-soft text-accent font-label text-label-sm tabular-nums"
                  title={formatExactINR(displayValue)}
                >
                  {formatCompactINR(displayValue)} stock value
                </span>
              )}
            </div>
            {subtitle && (
              <p className="font-body text-body-sm text-ink-muted">{subtitle}</p>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close popup"
            className="btn-tactile w-8 h-8 rounded-md border border-line bg-surface hover:bg-surface-muted flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Search strip */}
        <div className="px-5 py-3 border-b border-line bg-surface-muted/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <span
              className="material-symbols-outlined text-[16px] text-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search product name or code..."
              aria-label="Search products in this group"
              className="w-full pl-8 pr-3 py-1.5 rounded-md border border-line bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
            />
          </div>
          {debouncedSearch && data && (
            <span className="font-label text-label-sm text-ink-muted tabular-nums">
              {filteredCount.toLocaleString('en-IN')} match{filteredCount === 1 ? '' : 'es'}
            </span>
          )}
        </div>

        {/* Scrollable table body */}
        <div ref={bodyRef} className="flex-1 min-h-0 overflow-y-auto">
          {error ? (
            <div className="p-6 text-center">
              <p className="font-body text-body-sm text-danger">{error}</p>
            </div>
          ) : loading && products.length === 0 ? (
            <div className="p-5 flex flex-col gap-2.5" aria-busy="true">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-9 rounded bg-rail/70 animate-pulse" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="p-8 text-center">
              <p className="font-body text-body-md text-ink-muted">
                {debouncedSearch
                  ? `No products matching "${debouncedSearch}".`
                  : 'No products in this group.'}
              </p>
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line">
                <tr>
                  <th className="py-2.5 px-4 font-label text-label-sm text-ink-muted">Product</th>
                  <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">
                    Stock
                  </th>
                  <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">
                    Value
                  </th>
                  <th className="py-2.5 px-4 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">
                    Last sale
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {products.map((item) => {
                  const isNeg = item.current_stock !== null && item.current_stock < 0;
                  return (
                    <tr key={item.product_id} className="hover:bg-surface-muted/50 transition-colors">
                      <td className="py-2.5 px-4 min-w-0">
                        <div className="font-body text-body-sm font-medium text-ink truncate max-w-[260px]" title={item.product_name}>
                          {item.product_name}
                        </div>
                        {(item.product_code || item.category) && (
                          <div className="font-label text-label-sm text-ink-subtle truncate max-w-[260px]">
                            {[item.product_code, item.category].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-body text-body-sm tabular-nums whitespace-nowrap ${
                          isNeg ? 'text-danger font-medium' : 'text-ink'
                        }`}
                      >
                        {item.current_stock !== null
                          ? formatQuantity(item.current_stock, item.unit)
                          : '—'}
                      </td>
                      <td
                        className="py-2.5 px-3 text-right font-body text-body-sm text-ink tabular-nums whitespace-nowrap"
                        title={item.stock_value !== null ? formatExactINR(item.stock_value) : undefined}
                      >
                        {item.stock_value !== null ? formatCompactINR(item.stock_value) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-body text-body-sm text-ink-muted whitespace-nowrap">
                        {formatShortDate(item.last_sale_date)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer pagination */}
        <footer className="px-5 py-3 border-t border-line bg-surface flex items-center justify-between gap-3 shrink-0">
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {filteredCount === 0
              ? '0 results'
              : `Showing ${startIdx.toLocaleString('en-IN')}–${endIdx.toLocaleString('en-IN')} of ${filteredCount.toLocaleString('en-IN')}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface font-label text-label-sm text-ink hover:bg-surface-muted disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              Prev
            </button>
            <span className="font-label text-label-sm text-ink-muted tabular-nums px-1">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={loading || safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface font-label text-label-sm text-ink hover:bg-surface-muted disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
};

export const ChartProductsModal: React.FC<ChartProductsModalProps> = ({ open, ...props }) => {
  if (!open) return null;
  return <ChartProductsModalInner key={props.title} {...props} />;
};
