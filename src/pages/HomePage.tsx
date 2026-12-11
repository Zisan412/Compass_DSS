import React, { useMemo, useState } from 'react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { useCompass } from '../context/CompassContext';
import { formatINR } from '../data/compassDemoData';

type UrgentTab = 'all' | 'stockout' | 'cost_hike';

export const HomePage: React.FC = () => {
  const {
    skus,
    activities,
    isDemoCleared,
    clearDemoData,
    restoreDemoData,
    setImportModalOpen,
    openSkuDrawer,
    navigate,
  } = useCompass();

  const [urgentTab, setUrgentTab] = useState<UrgentTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllActivities, setShowAllActivities] = useState(false);
  const [hoveredOutlookIdx, setHoveredOutlookIdx] = useState<number | null>(null);
  const [hoveredHealthLabel, setHoveredHealthLabel] = useState<string | null>(null);
  const [hoveredCategoryName, setHoveredCategoryName] = useState<string | null>(null);
  const [chartTooltip, setChartTooltip] = useState<ChartTooltipData | null>(null);

  const metrics = useMemo(() => {
    const totalSkus = skus.length;
    const totalUnits = skus.reduce((sum, s) => sum + s.currentStock, 0);
    const categories = new Set(skus.map((s) => s.category));
    const totalStockValue = skus.reduce((sum, s) => sum + s.stockValue, 0);
    const outOfStockCount = skus.filter((s) => s.status === 'out_of_stock').length;
    const lowOrHikeCount = skus.filter((s) => s.status === 'low_stock' || s.status === 'cost_hike').length;
    const atRiskSkus = skus.filter(
      (s) => s.status === 'out_of_stock' || s.status === 'low_stock' || s.status === 'cost_hike',
    );
    const reorderSkus = skus.filter((s) => s.recommendedQty > 0);
    const reorderTotal = reorderSkus.reduce((sum, s) => sum + s.estOrderValue, 0);
    const deadStockValue = skus
      .filter((s) => s.status === 'dead_stock')
      .reduce((sum, s) => sum + s.excessValue, 0);

    return {
      totalSkus,
      totalUnits,
      categoryCount: categories.size,
      totalStockValue,
      outOfStockCount,
      lowCount: Math.max(lowOrHikeCount, 0),
      atRiskCount: atRiskSkus.length,
      reorderOrderCount: reorderSkus.length,
      reorderTotal,
      deadStockValue,
    };
  }, [skus]);

  const urgentRows = useMemo(() => {
    const allUrgent = skus.filter(
      (s) => s.status === 'out_of_stock' || s.status === 'low_stock' || s.status === 'cost_hike',
    );
    const stockouts = allUrgent.filter((s) => s.urgentType === 'stockout');
    const hikes = allUrgent.filter((s) => s.urgentType === 'cost_hike');

    let pool = allUrgent;
    if (urgentTab === 'stockout') pool = stockouts;
    if (urgentTab === 'cost_hike') pool = hikes;

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      pool = pool.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.skuCode.toLowerCase().includes(q) ||
          s.supplier.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q),
      );
    } else if (urgentTab === 'all') {
      // Preserve the crisp 3-row above-the-fold priority ledger from the editorial design
      pool = pool.slice(0, 3);
    }

    return {
      rows: pool,
      allCount: allUrgent.length,
      stockoutCount: stockouts.length,
      hikeCount: hikes.length,
    };
  }, [skus, urgentTab, searchQuery]);

  const stockHealth = useMemo(() => {
    const total = skus.length || 1;
    const statsOf = (st: string) => {
      const matched = skus.filter((s) => s.status === st);
      return {
        count: matched.length,
        stockValue: matched.reduce((sum, s) => sum + s.stockValue, 0),
        units: matched.reduce((sum, s) => sum + s.currentStock, 0),
      };
    };
    const items = [
      { label: 'In Stock', ...statsOf('in_stock'), colorHex: '#0F766E', dotClass: 'bg-accent' },
      { label: 'Low Stock', ...statsOf('low_stock'), colorHex: '#B45309', dotClass: 'bg-warn' },
      { label: 'Out of Stock', ...statsOf('out_of_stock'), colorHex: '#B91C1C', dotClass: 'bg-danger' },
      { label: 'Overstock', ...statsOf('overstock'), colorHex: '#18181B', dotClass: 'bg-ink' },
      { label: 'Dead Stock', ...statsOf('dead_stock'), colorHex: '#8A8A91', dotClass: 'bg-ink-subtle' },
    ];
    // Donut order matches Stitch design: Low Stock, Out of Stock, Overstock, Dead Stock, In Stock
    const ringOrder = [items[1], items[2], items[3], items[4], items[0]];
    const circumference = 2 * Math.PI * 46; // ~289
    let offset = 0;
    const arcs = ringOrder.map((seg) => {
      const len = (seg.count / total) * circumference;
      const arc = { ...seg, len, offset };
      offset -= len;
      return arc;
    });
    return { items, arcs, total: skus.length };
  }, [skus]);

  const topCategories = useMemo(() => {
    const map = new Map<string, { value: number; skuCount: number; units: number }>();
    skus.forEach((s) => {
      const cur = map.get(s.category) || { value: 0, skuCount: 0, units: 0 };
      map.set(s.category, {
        value: cur.value + s.stockValue,
        skuCount: cur.skuCount + 1,
        units: cur.units + s.currentStock,
      });
    });
    const list = Array.from(map.entries())
      .map(([name, info]) => ({ name, ...info }))
      .sort((a, b) => b.value - a.value);
    const totalVal = list.reduce((sum, c) => sum + c.value, 0) || 1;
    const maxVal = list[0]?.value || 1;
    return list.map((c) => ({
      ...c,
      sharePct: Math.round((c.value / totalVal) * 100),
      widthPct: Math.max(12, Math.round((c.value / maxVal) * 100)),
    }));
  }, [skus]);

  if (isDemoCleared || skus.length === 0) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Today&apos;s Priorities</h1>
            <p className="font-body text-body-md text-ink-muted">
              No inventory dataset loaded. Import your Tally / CSV file or restore sample data to begin.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => restoreDemoData()}
              className="btn-tactile inline-flex items-center justify-center px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-canvas font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
            >
              Load Demo Data
            </button>
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                upload_file
              </span>
              <span>Import Data</span>
            </button>
          </div>
        </header>

        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-ink">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              inventory_2
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Your workspace is ready for your stock ledger</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Upload your sales, purchase, or inventory CSV/Excel export to generate stockout alerts, supplier cost comparisons, and 2-month demand outlooks.
            </p>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 cursor-pointer"
            >
              Import Data
            </button>
            <button
              type="button"
              onClick={() => restoreDemoData()}
              className="btn-tactile px-4 py-2 rounded-md border border-line bg-surface text-ink font-label text-label-md hover:bg-canvas cursor-pointer"
            >
              Load Demo Data
            </button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {/* Calm Editorial Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Today&apos;s Priorities</h1>
          <p className="font-body text-body-md text-ink-muted">
            {metrics.outOfStockCount} fast-moving items are out of stock and{' '}
            {skus.filter((s) => s.status === 'cost_hike').length > 0 ? '1 supplier raised prices' : 'stock is synced'}{' '}
            since your Oct 2026 upload.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={clearDemoData}
            className="inline-flex items-center justify-center px-3 py-2 rounded-md text-ink-muted hover:text-ink hover:bg-canvas font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Clear Demo</span>
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 shrink-0 whitespace-nowrap cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
              upload_file
            </span>
            <span>Import Data</span>
          </button>
        </div>
      </header>

      {/* Clean 4-Metric Strip */}
      <section
        aria-label="Inventory summary"
        className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <div className="py-5 sm:pr-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Active Products</span>
          <AnimatedNumber value={metrics.totalSkus} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ink-muted">
            {metrics.totalUnits} units · {metrics.categoryCount} categories
          </span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Total Stock Value</span>
          <AnimatedNumber
            value={metrics.totalStockValue}
            format={formatINR}
            className="font-mono text-kpi text-ink tabular-nums"
          />
          <span className="font-body text-label-sm text-accent">+18% sales · Excl. GST</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">At-Risk SKUs</span>
          <AnimatedNumber value={metrics.atRiskCount} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-danger">
            {metrics.outOfStockCount} out of stock · {Math.max(metrics.atRiskCount - metrics.outOfStockCount, 0)} low
          </span>
        </div>
        <div className="py-5 sm:pl-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Suggested Reorders</span>
          <AnimatedNumber
            value={metrics.reorderTotal}
            format={formatINR}
            className="font-mono text-kpi text-ink tabular-nums"
          />
          <span className="font-body text-label-sm text-ink-muted">{metrics.reorderOrderCount} orders · Excl. GST</span>
        </div>
      </section>

      {/* Urgent Actions Ledger */}
      <section aria-label="Urgent Actions Today" className="animate-stagger-2 flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-section-title text-ink">Urgent Actions Today</h2>
            <div className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line">
              <button
                type="button"
                onClick={() => setUrgentTab('all')}
                className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                  urgentTab === 'all'
                    ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                    : 'text-ink-muted hover:text-ink border-transparent'
                }`}
              >
                All ({urgentRows.allCount})
              </button>
              <button
                type="button"
                onClick={() => setUrgentTab('stockout')}
                className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                  urgentTab === 'stockout'
                    ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                    : 'text-ink-muted hover:text-ink border-transparent'
                }`}
              >
                Stockouts ({urgentRows.stockoutCount})
              </button>
              <button
                type="button"
                onClick={() => setUrgentTab('cost_hike')}
                className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                  urgentTab === 'cost_hike'
                    ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                    : 'text-ink-muted hover:text-ink border-transparent'
                }`}
              >
                Cost Hikes ({urgentRows.hikeCount})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <span
                className="material-symbols-outlined text-[16px] text-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SKU or supplier..."
                aria-label="Search SKU or supplier"
                className="w-52 pl-8 pr-7 py-1.5 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle shadow-[0_1px_2px_rgba(20,20,23,0.03)] focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-subtle hover:text-ink transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    close
                  </span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => navigate('recommendations')}
              className="font-label text-label-md text-ink hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
            >
              All actions →
            </button>
          </div>
        </div>

        <div className="border border-line rounded-lg overflow-x-auto bg-surface">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-muted border-b border-line">
              <tr>
                <th scope="col" className="px-4 py-3 font-label text-label-sm text-ink-muted">
                  Product
                </th>
                <th scope="col" className="px-4 py-3 font-label text-label-sm text-ink-muted">
                  Supplier
                </th>
                <th scope="col" className="px-4 py-3 font-label text-label-sm text-ink-muted min-w-[120px]">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 font-label text-label-sm text-ink-muted">
                  Suggested Order
                </th>
                <th scope="col" className="px-4 py-3 font-label text-label-sm text-ink-muted text-right min-w-[136px]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {urgentRows.rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center font-body text-body-sm text-ink-muted">
                    No matching urgent actions found for &ldquo;{searchQuery}&rdquo;.
                  </td>
                </tr>
              ) : (
                urgentRows.rows.map((row) => {
                  const isCostHike = row.status === 'cost_hike';
                  const isOutOfStock = row.status === 'out_of_stock';

                  return (
                    <tr key={row.id} className="hover:bg-surface-muted transition-colors">
                      <td className="px-4 py-4">
                        <div className="font-label text-label-md text-ink">{row.name}</div>
                        <div className="font-mono text-mono-sm text-ink-muted mt-0.5">
                          {row.skuCode} · {row.category}
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="font-body text-body-sm text-ink">{row.supplier}</div>
                        <div className="font-mono text-mono-sm text-ink-muted mt-0.5">{row.leadTimeDays}d lead time</div>
                      </td>
                      <td className="px-4 py-4 min-w-[120px]">
                        {isOutOfStock ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-danger-soft text-danger font-label text-label-sm whitespace-nowrap">
                            Out of stock
                          </span>
                        ) : isCostHike ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-label text-label-sm whitespace-nowrap">
                            +{row.costChangePct ?? 11.5}% Cost
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-label text-label-sm whitespace-nowrap">
                            {row.daysLeftLabel} left
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {isCostHike ? (
                          <>
                            <div className="font-mono text-mono-sm text-ink tabular-nums">
                              {formatINR(row.previousCost ?? 1300)} → {formatINR(row.unitCost)} · {row.currentStock} left
                            </div>
                            <div className="font-body text-label-sm text-ink-muted mt-0.5">
                              Margin: {row.marginBeforePct ?? 18}% → {row.marginAfterPct ?? 11}%
                            </div>
                          </>
                        ) : (
                          <span className="font-mono text-mono-sm text-ink tabular-nums">
                            {row.currentStock} left · {row.recommendedQty} units ({formatINR(row.estOrderValue)})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-right min-w-[136px]">
                        {isCostHike ? (
                          <button
                            type="button"
                            onClick={() => openSkuDrawer(row.id, row.recommendedQty)}
                            className={`inline-flex items-center justify-center min-w-[112px] px-3.5 py-1.5 rounded-md font-label text-label-md transition-colors shrink-0 whitespace-nowrap cursor-pointer ${
                              row.costReviewed
                                ? 'bg-accent text-surface border border-accent'
                                : 'bg-surface text-ink border border-line-strong hover:bg-canvas'
                            }`}
                          >
                            {row.costReviewed ? 'Reviewed ✓' : 'Review Cost'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openSkuDrawer(row.id, row.recommendedQty)}
                            className={`inline-flex items-center justify-center min-w-[112px] px-3.5 py-1.5 rounded-md font-label text-label-md transition-all shrink-0 whitespace-nowrap cursor-pointer ${
                              row.queuedPo ? 'bg-accent text-surface' : 'bg-ink text-surface hover:opacity-90'
                            }`}
                          >
                            {row.queuedPo ? 'PO Queued ✓' : 'Create PO'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Analytics Split: Demand Outlook (7 cols) & Stock Health (5 cols) */}
      <div className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 2-Month Demand Outlook */}
        <article className="editorial-card lg:col-span-7 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-5 h-full">
          <header className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-section-title text-ink">Sales, Purchase &amp; 2-Month Outlook</h2>
              <p className="font-body text-body-sm text-ink-muted mt-0.5">LED Bulb 9W &amp; fans driving +18% growth</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('insights')}
              className="font-label text-label-sm text-ink-muted hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
            >
              Explore why →
            </button>
          </header>

          <div className="flex items-center justify-between gap-3 text-label-sm font-label text-ink-muted">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="w-2 h-2 rounded-full bg-ink shrink-0" />
                <span>Sales</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
                <span>Purchase</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="w-3.5 border-t-2 border-dashed border-ink shrink-0" />
                <span>Outlook</span>
              </span>
            </div>
            <span className="font-mono text-mono-sm text-ink-muted shrink-0">Jun: 1,780 · Aug* Est: 1,960</span>
          </div>

          <div className="w-full">
            {(() => {
              const outlookPoints = [
                { month: 'Jan', cx: 56, salesY: 124, purchY: 102, salesUnits: '580', purchUnits: '860', forecast: false },
                { month: 'Feb', cx: 144, salesY: 104, purchY: 122, salesUnits: '840', purchUnits: '610', forecast: false },
                { month: 'Mar', cx: 232, salesY: 78, purchY: 108, salesUnits: '1,180', purchUnits: '790', forecast: false },
                { month: 'Apr', cx: 318, salesY: 112, purchY: 134, salesUnits: '740', purchUnits: '450', forecast: false },
                { month: 'Jun', cx: 400, salesY: 34, purchY: 76, salesUnits: '1,780', purchUnits: '1,210', forecast: false },
                { month: 'Jul*', cx: 484, salesY: 26, purchY: null, salesUnits: '1,880', purchUnits: null, forecast: true },
                { month: 'Aug*', cx: 556, salesY: 20, purchY: null, salesUnits: '1,960', purchUnits: null, forecast: true },
              ];
              return (
                <svg
                  viewBox="0 0 584 204"
                  className="w-full h-auto overflow-visible"
                  role="img"
                  aria-label="Sales, Purchase and 2-Month Demand Outlook chart"
                >
                  <defs>
                    <linearGradient id="editorialFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#141417" stopOpacity="0.09" />
                      <stop offset="100%" stopColor="#141417" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="forecastBand" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0F766E" stopOpacity="0.07" />
                      <stop offset="100%" stopColor="#0F766E" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>

                  {/* Forecast Zone Shading */}
                  <rect x="400" y="16" width="168" height="156" rx="4" fill="url(#forecastBand)" />
                  <text
                    x="484"
                    y="10"
                    textAnchor="middle"
                    className="font-mono text-[10px]"
                    fill="#0F766E"
                    fontWeight="600"
                  >
                    2-Month Forecast
                  </text>

                  {/* Y-axis Gridlines & Crisp Labels */}
                  <g className="font-mono text-[11px]" fill="#52525B">
                    <line x1="46" y1="20" x2="568" y2="20" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="24" textAnchor="end">
                      2,000
                    </text>
                    <line x1="46" y1="58" x2="568" y2="58" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="62" textAnchor="end">
                      1,500
                    </text>
                    <line x1="46" y1="96" x2="568" y2="96" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="100" textAnchor="end">
                      1,000
                    </text>
                    <line x1="46" y1="134" x2="568" y2="134" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="138" textAnchor="end">
                      500
                    </text>
                    <line x1="46" y1="172" x2="568" y2="172" stroke="#D5D2CB" strokeWidth="1" />
                    <text x="38" y="176" textAnchor="end">
                      0
                    </text>
                  </g>

                  {/* Forecast Divider */}
                  <line x1="400" y1="16" x2="400" y2="172" stroke="#0F766E" strokeOpacity="0.45" strokeWidth="1.25" strokeDasharray="4 4" />

                  {/* Area + Curves */}
                  <path
                    d="M 56 128 C 100 114, 118 108, 144 108 C 176 108, 198 82, 232 82 C 266 82, 286 116, 318 116 C 350 116, 372 64, 400 38 L 400 172 L 56 172 Z"
                    fill="url(#editorialFill)"
                    className="animate-area-fade"
                  />
                  <path
                    d="M 56 106 C 100 114, 118 126, 144 126 C 176 126, 198 112, 232 112 C 266 112, 286 138, 318 138 C 350 138, 372 92, 400 80"
                    fill="none"
                    stroke="#0F766E"
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    pathLength={1}
                    className="animate-draw-line"
                  />
                  <path
                    d="M 56 128 C 100 114, 118 108, 144 108 C 176 108, 198 82, 232 82 C 266 82, 286 116, 318 116 C 350 116, 372 64, 400 38"
                    fill="none"
                    stroke="#141417"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    pathLength={1}
                    className="animate-draw-line"
                  />
                  <path
                    d="M 400 38 C 440 34, 460 32, 484 30 C 512 28, 534 26, 556 24"
                    fill="none"
                    stroke="#141417"
                    strokeWidth="2.5"
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />

                  {/* Direct Value Labels on Key Inflections */}
                  <g className="font-mono text-[10.5px]" fontWeight="600" textAnchor="middle">
                    <text x="232" y="71" fill="#52525B">
                      1,180
                    </text>
                    <text x="400" y="27" fill="#141417">
                      1,780
                    </text>
                    <text x="556" y="15" fill="#0F766E">
                      1,960*
                    </text>
                  </g>

                  {/* Interactive Hover Columns, Crosshair & Data Nodes */}
                  {outlookPoints.map((pt, idx) => {
                    const isHovered = hoveredOutlookIdx === idx;
                    const sy = pt.salesY + 4;
                    const py = pt.purchY !== null ? pt.purchY + 4 : null;
                    return (
                      <g key={pt.month}>
                        {isHovered && (
                          <line
                            x1={pt.cx}
                            y1="16"
                            x2={pt.cx}
                            y2="172"
                            stroke="#141417"
                            strokeOpacity="0.25"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                        )}
                        {py !== null && (
                          <circle
                            cx={pt.cx}
                            cy={py}
                            r={isHovered ? 4.5 : 2.75}
                            fill="#FFFFFF"
                            stroke="#0F766E"
                            strokeWidth={isHovered ? 2.25 : 1.75}
                          />
                        )}
                        <circle
                          cx={pt.cx}
                          cy={sy}
                          r={isHovered ? 5 : pt.cx === 400 ? 3.75 : 3.25}
                          fill={isHovered ? '#141417' : '#FFFFFF'}
                          stroke="#141417"
                          strokeWidth="2"
                        />
                        <rect
                          x={pt.cx - 34}
                          y="14"
                          width="68"
                          height="162"
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={(e) => {
                            setHoveredOutlookIdx(idx);
                            setChartTooltip({
                              title: `${pt.month.replace('*', '')} 2026`,
                              subtitle: pt.forecast ? 'ML Forecast' : 'Actuals',
                              rows: pt.purchUnits
                                ? [
                                    { label: 'Sales', value: `${pt.salesUnits} units`, dotColor: '#FFFFFF', highlight: true },
                                    { label: 'Purchase', value: `${pt.purchUnits} units`, dotColor: '#2DD4BF' },
                                  ]
                                : [
                                    { label: 'Projected Sales', value: `${pt.salesUnits} units`, dotColor: '#2DD4BF', highlight: true },
                                    { label: 'Confidence', value: '91% · Seasonal', dotColor: '#A1A1AA' },
                                  ],
                              x: e.clientX,
                              y: e.clientY,
                            });
                          }}
                          onMouseMove={(e) =>
                            setChartTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                          }
                          onMouseLeave={() => {
                            setHoveredOutlookIdx(null);
                            setChartTooltip(null);
                          }}
                        />
                      </g>
                    );
                  })}

                  <g className="font-mono text-[11px]" fill="#52525B" textAnchor="middle">
                    {outlookPoints.map((pt, idx) => (
                      <text
                        key={pt.month}
                        x={pt.cx}
                        y="192"
                        fill={hoveredOutlookIdx === idx || pt.forecast ? '#141417' : '#52525B'}
                        fontWeight={hoveredOutlookIdx === idx || pt.forecast ? '600' : '500'}
                      >
                        {pt.month}
                      </text>
                    ))}
                  </g>
                </svg>
              );
            })()}
          </div>
        </article>

        {/* Stock Health */}
        <article className="editorial-card lg:col-span-5 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-5 h-full">
          <header className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-section-title text-ink">Stock Health</h2>
              <p className="font-body text-body-sm text-ink-muted mt-0.5">
                {formatINR(metrics.deadStockValue)} locked in dead stock
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('recommendations')}
              className="font-label text-label-sm text-ink-muted hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
            >
              View SKUs →
            </button>
          </header>

          {(() => {
            const activeHealth = stockHealth.items.find((i) => i.label === hoveredHealthLabel) || null;
            const activePct =
              activeHealth && stockHealth.total > 0 ? Math.round((activeHealth.count / stockHealth.total) * 100) : null;
            return (
              <div className="flex flex-col sm:flex-row items-center gap-5 py-1">
                <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                  <svg
                    viewBox="0 0 120 120"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label={`Stock health across ${stockHealth.total} SKUs`}
                  >
                    <circle cx="60" cy="60" r="46" fill="none" stroke="#F2F0EC" strokeWidth="14" />
                    {stockHealth.arcs.map((arc) => {
                      const dimmed = hoveredHealthLabel !== null && hoveredHealthLabel !== arc.label;
                      const pct = stockHealth.total > 0 ? Math.round((arc.count / stockHealth.total) * 100) : 0;
                      const openHealthTip = (e: React.MouseEvent) => {
                        setHoveredHealthLabel(arc.label);
                        setChartTooltip({
                          title: arc.label,
                          subtitle: `${pct}% of SKUs`,
                          rows: [
                            { label: 'Products', value: `${arc.count} SKUs`, dotColor: arc.colorHex, highlight: true },
                            { label: 'On-hand Units', value: `${arc.units.toLocaleString('en-IN')} units` },
                            { label: 'Stock Value', value: formatINR(arc.stockValue) },
                          ],
                          x: e.clientX,
                          y: e.clientY,
                        });
                      };
                      return (
                        <circle
                          key={arc.label}
                          cx="60"
                          cy="60"
                          r="46"
                          fill="none"
                          stroke={arc.colorHex}
                          strokeWidth={hoveredHealthLabel === arc.label ? 16 : 14}
                          strokeDasharray={`${Math.max(arc.len - 2, 0).toFixed(1)} 289`}
                          strokeDashoffset={arc.offset.toFixed(1)}
                          className={`cursor-pointer transition-all duration-150 ${dimmed ? 'opacity-30' : 'opacity-100'}`}
                          onMouseEnter={openHealthTip}
                          onMouseMove={(e) =>
                            setChartTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                          }
                          onMouseLeave={() => {
                            setHoveredHealthLabel(null);
                            setChartTooltip(null);
                          }}
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                    <span className="font-mono text-section-title text-ink font-semibold tabular-nums">
                      {activeHealth ? activeHealth.count : stockHealth.total}
                    </span>
                    <span className="font-body text-[11px] font-medium text-ink-muted leading-tight">
                      {activeHealth ? `${activeHealth.label} (${activePct}%)` : 'Total SKUs'}
                    </span>
                  </div>
                </div>

                <ul className="flex-1 w-full flex flex-col gap-1.5">
                  {stockHealth.items.map((item) => {
                    const pct = stockHealth.total > 0 ? Math.round((item.count / stockHealth.total) * 100) : 0;
                    const highlighted = hoveredHealthLabel === item.label;
                    return (
                      <li
                        key={item.label}
                        onMouseEnter={(e) => {
                          setHoveredHealthLabel(item.label);
                          setChartTooltip({
                            title: item.label,
                            subtitle: `${pct}% of SKUs`,
                            rows: [
                              { label: 'Products', value: `${item.count} SKUs`, dotColor: item.colorHex, highlight: true },
                              { label: 'On-hand Units', value: `${item.units.toLocaleString('en-IN')} units` },
                              { label: 'Stock Value', value: formatINR(item.stockValue) },
                            ],
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        onMouseMove={(e) =>
                          setChartTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                        }
                        onMouseLeave={() => {
                          setHoveredHealthLabel(null);
                          setChartTooltip(null);
                        }}
                        className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md text-body-sm cursor-pointer transition-colors ${
                          highlighted ? 'bg-surface-muted' : ''
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 text-ink font-medium shrink-0">
                          <span className={`w-2.5 h-2.5 rounded-sm ${item.dotClass} shrink-0`} />
                          <span>{item.label}</span>
                        </span>
                        <span className="font-mono text-mono-sm text-ink tabular-nums shrink-0">
                          <span className="text-ink-muted">{pct}%</span> · <span className="font-semibold">{item.count}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })()}
        </article>
      </div>

      {/* Bottom Split: Top Categories & Recent Activity */}
      <div className="animate-stagger-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Top Categories */}
        <article className="editorial-card lg:col-span-6 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-4 h-full">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Top Categories by Stock Value</h2>
            <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums shrink-0">
              {formatINR(metrics.totalStockValue)}
            </span>
          </header>

          <div className="flex flex-col gap-2.5 py-1">
            {topCategories.map((cat, idx) => {
              const highlighted = hoveredCategoryName === cat.name;
              const barColorHex = idx === 0 ? '#141417' : idx === 1 ? '#0F766E' : '#52525B';
              return (
                <div
                  key={cat.name}
                  onMouseEnter={(e) => {
                    setHoveredCategoryName(cat.name);
                    setChartTooltip({
                      title: cat.name,
                      subtitle: `${cat.sharePct}% share`,
                      rows: [
                        { label: 'Stock Value', value: formatINR(cat.value), dotColor: barColorHex, highlight: true },
                        { label: 'Tracked SKUs', value: `${cat.skuCount} SKUs` },
                        { label: 'Units On Hand', value: `${cat.units.toLocaleString('en-IN')} units` },
                      ],
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  onMouseMove={(e) =>
                    setChartTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                  }
                  onMouseLeave={() => {
                    setHoveredCategoryName(null);
                    setChartTooltip(null);
                  }}
                  className={`flex flex-col gap-1.5 px-2 py-1.5 -mx-2 rounded-md cursor-pointer transition-colors ${
                    highlighted ? 'bg-surface-muted' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-body-sm text-ink font-medium truncate">{cat.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">{cat.sharePct}%</span>
                      <span className="font-mono text-mono-sm text-ink font-semibold text-right tabular-nums min-w-[74px]">
                        {formatINR(cat.value)}
                      </span>
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-rail overflow-hidden">
                    <div
                      className={`animate-bar-x h-full rounded-full ${idx === 0 ? 'bg-ink' : idx === 1 ? 'bg-accent' : 'bg-ink/75'}`}
                      style={{ width: `${cat.widthPct}%`, animationDelay: `${120 + idx * 70}ms` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </article>

        {/* Recent Activity */}
        <article className="editorial-card lg:col-span-6 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-4 h-full">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Recent Activity</h2>
            <button
              type="button"
              onClick={() => setShowAllActivities((prev) => !prev)}
              className="font-label text-label-sm text-ink-muted hover:text-ink shrink-0 cursor-pointer"
            >
              {showAllActivities ? 'Show less' : 'View all →'}
            </button>
          </header>

          <ul className="divide-y divide-line flex-1 flex flex-col justify-center">
            {(showAllActivities ? activities : activities.slice(0, 4)).map((act) => (
              <li key={act.id} className="py-2.5 flex items-center justify-between gap-3">
                <span className="font-body text-body-sm text-ink">{act.description}</span>
                <span className="font-mono text-mono-sm text-ink-muted shrink-0">{act.timestamp}</span>
              </li>
            ))}
          </ul>
        </article>
      </div>

      <ChartTooltip data={chartTooltip} />
    </>
  );
};
