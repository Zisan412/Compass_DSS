import React, { useMemo, useState } from 'react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { CATEGORY_BREAKDOWNS, MONTHLY_METRICS, TOP_PRODUCTS, formatINR } from '../data/compassDemoData';

type InsightTab = 'all' | 'sales' | 'purchase' | 'stock';

export const InsightsPage: React.FC = () => {
  const { skus, isDemoCleared, setImportModalOpen, restoreDemoData, navigate } = useCompass();
  const [timeRange, setTimeRange] = useState<'6m' | '3m' | '12m'>('6m');
  const [categoryFilter, setCategoryFilter] = useState<string>('All Categories');
  const [activeTab, setActiveTab] = useState<InsightTab>('all');
  const [salesTrendPeriod, setSalesTrendPeriod] = useState<'6m' | '3m'>('6m');
  const [categoryMetric, setCategoryMetric] = useState<'Sales' | 'Units'>('Sales');
  const [stockMovementPeriod, setStockMovementPeriod] = useState<'6m' | '3m'>('6m');
  const [topProductsMetric, setTopProductsMetric] = useState<'Sales' | 'Units'>('Sales');
  const [hoveredSalesMonth, setHoveredSalesMonth] = useState<string | null>(null);
  const [hoveredCategoryName, setHoveredCategoryName] = useState<string | null>(null);
  const [hoveredStockMonth, setHoveredStockMonth] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<ChartTooltipData | null>(null);

  const rangeScale = timeRange === '3m' ? 0.54 : timeRange === '12m' ? 1.88 : 1;

  const filteredCategories = useMemo(() => {
    if (categoryFilter === 'All Categories') return CATEGORY_BREAKDOWNS;
    return CATEGORY_BREAKDOWNS.filter((c) => c.name === categoryFilter);
  }, [categoryFilter]);

  const categoryShareScale = useMemo(() => {
    if (categoryFilter === 'All Categories') return 1;
    const match = CATEGORY_BREAKDOWNS.find((c) => c.name === categoryFilter);
    return match ? match.sharePct / 100 : 1;
  }, [categoryFilter]);

  const kpis = useMemo(() => {
    const baseSales = 842000 * rangeScale * categoryShareScale;
    const basePurchases = 527000 * rangeScale * categoryShareScale;
    const relevantSkus =
      categoryFilter === 'All Categories' ? skus : skus.filter((s) => s.category === categoryFilter);
    const stockValue = relevantSkus.reduce((acc, s) => acc + s.stockValue, 0);
    const totalUnits = relevantSkus.reduce((acc, s) => acc + s.currentStock, 0);
    const outOfStock = relevantSkus.filter((s) => s.status === 'out_of_stock').length;
    const atRisk = relevantSkus.filter(
      (s) => s.status === 'out_of_stock' || s.status === 'low_stock' || s.status === 'cost_hike',
    ).length;

    return {
      totalSales: baseSales,
      totalPurchases: basePurchases,
      stockValue,
      skuCount: relevantSkus.length,
      totalUnits,
      atRisk,
      outOfStock,
      lowOrHike: Math.max(atRisk - outOfStock, 0),
    };
  }, [skus, rangeScale, categoryShareScale, categoryFilter]);

  const visibleSalesMonths = useMemo(() => {
    const slice = salesTrendPeriod === '3m' ? MONTHLY_METRICS.slice(3) : MONTHLY_METRICS;
    return slice.map((m) => ({
      ...m,
      salesVal: Math.round(m.sales * categoryShareScale),
      purchaseVal: Math.round(m.purchase * categoryShareScale),
    }));
  }, [salesTrendPeriod, categoryShareScale]);

  const visibleStockMonths = useMemo(() => {
    return stockMovementPeriod === '3m' ? MONTHLY_METRICS.slice(3) : MONTHLY_METRICS;
  }, [stockMovementPeriod]);

  const donutData = useMemo(() => {
    const totalVal = filteredCategories.reduce(
      (acc, c) => acc + (categoryMetric === 'Sales' ? c.salesValue : c.unitsSold),
      0,
    );
    const circumference = 377; // 2 * pi * 60
    let offset = 0;
    const segments = filteredCategories.map((c) => {
      const val = categoryMetric === 'Sales' ? c.salesValue : c.unitsSold;
      const pct = totalVal > 0 ? val / totalVal : 0;
      const dash = pct * circumference;
      const seg = { ...c, val, pct: Math.round(pct * 100), dash, offset };
      offset -= dash;
      return seg;
    });
    return { totalVal, segments };
  }, [filteredCategories, categoryMetric]);

  const sortedTopProducts = useMemo(() => {
    const list =
      categoryFilter === 'All Categories'
        ? [...TOP_PRODUCTS]
        : TOP_PRODUCTS.filter((p) => p.category === categoryFilter);
    return list.sort((a, b) =>
      topProductsMetric === 'Units' ? b.unitsSold - a.unitsSold : b.revenue - a.revenue,
    );
  }, [categoryFilter, topProductsMetric]);

  const isVisible = (cats: InsightTab[]) => activeTab === 'all' || cats.includes(activeTab);

  const periodLabel = timeRange === '3m' ? 'previous 3 months' : timeRange === '12m' ? 'previous year' : 'previous 6 months';

  if (isDemoCleared || skus.length === 0) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Insights</h1>
            <p className="font-body text-body-md text-ink-muted">
              Understand sales performance, category share, and stock movement.
            </p>
          </div>
        </header>

        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-ink">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              bar_chart
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">No analytics data yet</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Import your sales, purchase, or inventory files—or load demo data—to view sales trends, category shares, and top products.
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
      {/* Calm Editorial Header + Filter Controls */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Insights</h1>
          <p className="font-body text-body-md text-ink-muted">
            Understand sales performance, category share, and stock movement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <EditorialSelect
            ariaLabel="Time range"
            icon="calendar_today"
            value={timeRange}
            onChange={(v) => setTimeRange(v as '6m' | '3m' | '12m')}
            options={[
              { value: '6m', label: 'Last 6 months' },
              { value: '3m', label: 'Last 3 months' },
              { value: '12m', label: 'Last 12 months' },
            ]}
            className="min-w-[152px]"
          />

          <EditorialSelect
            ariaLabel="Category filter"
            icon="category"
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={[
              { value: 'All Categories', label: 'All Categories' },
              { value: 'Power & Backup', label: 'Power & Backup' },
              { value: 'Home Appliances', label: 'Home Appliances' },
              { value: 'Smart Devices', label: 'Smart Devices' },
              { value: 'Lighting & Electrical', label: 'Lighting & Electrical' },
              { value: 'Accessories', label: 'Accessories' },
            ]}
            className="min-w-[172px]"
          />

          <div
            className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line"
            role="tablist"
            aria-label="Insights view"
          >
            {(
              [
                { id: 'all', label: 'All Overview' },
                { id: 'sales', label: 'Sales' },
                { id: 'purchase', label: 'Purchase' },
                { id: 'stock', label: 'Stock' },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1.5 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                    selected
                      ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                      : 'text-ink-muted hover:text-ink border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Clean 4-Metric Strip */}
      <section
        aria-label="Performance summary"
        className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <div className="py-5 sm:pr-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Total Sales</span>
          <AnimatedNumber value={kpis.totalSales} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ok">↑ 18% vs {periodLabel}</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Total Purchases</span>
          <AnimatedNumber value={kpis.totalPurchases} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-accent">↑ 12% vs {periodLabel}</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Current Stock Value</span>
          <AnimatedNumber value={kpis.stockValue} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ink-muted">
            {kpis.skuCount} SKUs · {kpis.totalUnits} units
          </span>
        </div>
        <div className="py-5 sm:pl-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Products at Risk</span>
          <AnimatedNumber value={kpis.atRisk} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-danger">
            {kpis.outOfStock} out of stock · {kpis.lowOrHike} low
          </span>
        </div>
      </section>

      {/* 3-Column Editorial Intelligence Callouts */}
      <section aria-label="Key takeaways" className="animate-stagger-2 grid grid-cols-1 md:grid-cols-3 gap-4">
        {isVisible(['sales']) && (
          <div className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-sm text-accent">Sales Intelligence</span>
                <span className="font-mono text-mono-sm text-ink-muted">{timeRange.toUpperCase()}</span>
              </div>
              <div className="font-display text-section-title text-ink">+18% Growth ({timeRange.toUpperCase()})</div>
              <p className="font-body text-body-sm text-ink-muted text-balance">
                Top: Power &amp; Backup (32%) · #1 LED Bulb 9W
              </p>
            </div>
            <button
              type="button"
              onClick={() => document.getElementById('top-products')?.scrollIntoView({ behavior: 'smooth' })}
              className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left"
            >
              View top SKUs →
            </button>
          </div>
        )}

        {isVisible(['purchase']) && (
          <div className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-sm text-warn">Purchase Intelligence</span>
                <span className="font-mono text-mono-sm text-ink-muted">COST</span>
              </div>
              <div className="font-display text-section-title text-ink">3 Price Hike SKUs (+9% avg)</div>
              <p className="font-body text-body-sm text-ink-muted">Highest hike: Desktop UPS 600VA (+11.5%)</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('recommendations')}
              className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left"
            >
              Review 3 price hikes →
            </button>
          </div>
        )}

        {isVisible(['stock']) && (
          <div className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-sm text-ink-muted">Stock Intelligence</span>
                <span className="font-mono text-mono-sm text-ink-muted">TURN</span>
              </div>
              <div className="font-display text-section-title text-ink">4.2x Inventory Turnover</div>
              <p className="font-body text-body-sm text-ink-muted">₹ 4,625 in 60+ Day Dead Stock · 8 At Risk</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('recommendations')}
              className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left"
            >
              See 8 at-risk items →
            </button>
          </div>
        )}
      </section>

      {/* Charts Row 1: Sales Trend + Sales by Category */}
      {(isVisible(['sales', 'purchase']) || isVisible(['sales'])) && (
        <section aria-label="Sales analytics" className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-2 gap-6">
          {isVisible(['sales', 'purchase']) && (
            <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-section-title text-ink">Sales Trend</h2>
                  <p className="font-body text-body-sm text-ink-muted">
                    Sales increased 18% (₹ 7,12,000 → ₹ 8,42,000) with peak growth in May–June
                  </p>
                </div>
                <EditorialSelect
                  ariaLabel="Sales trend period"
                  size="sm"
                  variant="muted"
                  align="right"
                  value={salesTrendPeriod}
                  onChange={(v) => setSalesTrendPeriod(v as '6m' | '3m')}
                  options={[
                    { value: '6m', label: 'Last 6 months' },
                    { value: '3m', label: 'Last 3 months' },
                  ]}
                  className="shrink-0 min-w-[126px]"
                  menuMinWidth={142}
                />
              </div>

              <div className="flex items-center gap-5">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-accent shrink-0" />
                  <span className="font-label text-label-sm text-ink-muted">Sales</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-ink shrink-0" />
                  <span className="font-label text-label-sm text-ink-muted">Purchase</span>
                </div>
              </div>

              <div className="w-full">
                <svg
                  viewBox="0 0 468 216"
                  className="w-full h-auto overflow-visible"
                  role="img"
                  aria-label="Monthly sales and purchase trend"
                >
                  <g fontFamily="JetBrains Mono, monospace" fontSize="10.5" fill="#52525B" textAnchor="end">
                    <line x1="48" y1="24" x2="454" y2="24" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="40" y="28">₹2.0L</text>
                    <line x1="48" y1="74" x2="454" y2="74" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="40" y="78">₹1.3L</text>
                    <line x1="48" y1="124" x2="454" y2="124" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="40" y="128">₹0.7L</text>
                    <line x1="48" y1="174" x2="454" y2="174" stroke="#CFCBC3" />
                    <text x="40" y="178">₹0</text>
                  </g>

                  {visibleSalesMonths.map((m, idx) => {
                    const step = visibleSalesMonths.length === 3 ? 120 : 66;
                    const startX = visibleSalesMonths.length === 3 ? 92 : 66;
                    const x = startX + idx * step;
                    const maxAxis = 200000 * categoryShareScale;
                    const salesH = Math.max(8, Math.round((m.salesVal / maxAxis) * 150));
                    const purchH = Math.max(8, Math.round((m.purchaseVal / maxAxis) * 150));
                    const isHovered = hoveredSalesMonth === m.month;
                    const shortSales =
                      m.salesVal >= 100000
                        ? `₹${(m.salesVal / 100000).toFixed(2).replace(/0$/, '')}L`
                        : `₹${Math.round(m.salesVal / 1000)}k`;

                    return (
                      <g
                        key={m.month}
                        className="cursor-pointer"
                        onMouseEnter={(e) => {
                          setHoveredSalesMonth(m.month);
                          const net = m.salesVal - m.purchaseVal;
                          const marginPct = m.salesVal > 0 ? Math.round((net / m.salesVal) * 100) : 0;
                          setTooltip({
                            title: `${m.month} 2026`,
                            subtitle: `${marginPct}% margin`,
                            rows: [
                              { label: 'Sales', value: formatINR(m.salesVal), dotColor: '#2DD4BF', highlight: true },
                              { label: 'Purchase', value: formatINR(m.purchaseVal), dotColor: '#FFFFFF' },
                              { label: 'Net Spread', value: formatINR(net) },
                            ],
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        onMouseMove={(e) =>
                          setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                        }
                        onMouseLeave={() => {
                          setHoveredSalesMonth(null);
                          setTooltip(null);
                        }}
                      >
                        {isHovered && (
                          <rect x={x - 8} y="16" width="55" height="158" rx="6" fill="#F2F0EC" opacity="0.75" />
                        )}
                        <text
                          x={x + 9}
                          y={168 - salesH}
                          textAnchor="middle"
                          fontFamily="JetBrains Mono, monospace"
                          fontSize="9.5"
                          fontWeight="600"
                          fill={isHovered ? '#0F766E' : '#52525B'}
                        >
                          {shortSales}
                        </text>
                        <rect
                          x={x}
                          y={174 - salesH}
                          width="18"
                          height={salesH}
                          rx="3"
                          fill="#0F766E"
                          opacity={hoveredSalesMonth && !isHovered ? 0.5 : 1}
                          style={{ animationDelay: `${60 + idx * 55}ms` }}
                          className="animate-bar-y transition-opacity duration-150"
                        />
                        <rect
                          x={x + 21}
                          y={174 - purchH}
                          width="18"
                          height={purchH}
                          rx="3"
                          fill="#141417"
                          opacity={hoveredSalesMonth && !isHovered ? 0.45 : 1}
                          style={{ animationDelay: `${110 + idx * 55}ms` }}
                          className="animate-bar-y transition-opacity duration-150"
                        />
                        <text
                          x={x + 19}
                          y="196"
                          textAnchor="middle"
                          fontFamily="Public Sans, sans-serif"
                          fontSize="11.5"
                          fontWeight={isHovered ? '600' : '500'}
                          fill={isHovered ? '#141417' : '#52525B'}
                        >
                          {m.month}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          )}

          {isVisible(['sales']) && (
            <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-section-title text-ink">Sales by Category</h2>
                  <p className="font-body text-body-sm text-ink-muted">
                    {filteredCategories[0]?.name || 'Power & Backup'} leads at{' '}
                    {categoryMetric === 'Sales' ? '32% of total sales' : '2,140 units sold (Lighting)'}
                  </p>
                </div>
                <EditorialSelect
                  ariaLabel="Category metric"
                  size="sm"
                  variant="muted"
                  align="right"
                  value={categoryMetric}
                  onChange={(v) => setCategoryMetric(v as 'Sales' | 'Units')}
                  options={[
                    { value: 'Sales', label: 'Sales' },
                    { value: 'Units', label: 'Units' },
                  ]}
                  className="shrink-0 min-w-[88px]"
                  menuMinWidth={112}
                />
              </div>

              {(() => {
                const activeSeg = donutData.segments.find((s) => s.name === hoveredCategoryName) || null;
                return (
                  <div className="flex flex-col sm:flex-row items-center gap-5 my-auto">
                    <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                      <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" role="img" aria-label="Sales share by category">
                        <circle cx="80" cy="80" r="60" fill="none" stroke="#F2F0EC" strokeWidth="20" />
                        {donutData.segments.map((seg) => {
                          const isHovered = hoveredCategoryName === seg.name;
                          const dimmed = hoveredCategoryName !== null && !isHovered;
                          return (
                            <circle
                              key={seg.name}
                              cx="80"
                              cy="80"
                              r="60"
                              fill="none"
                              stroke={seg.colorHex}
                              strokeWidth={isHovered ? 23 : 20}
                              strokeDasharray={`${Math.max(seg.dash - 2.5, 0).toFixed(2)} 377`}
                              strokeDashoffset={seg.offset.toFixed(2)}
                              className={`cursor-pointer transition-all duration-150 ${dimmed ? 'opacity-30' : 'opacity-100'}`}
                              onMouseEnter={(e) => {
                                setHoveredCategoryName(seg.name);
                                setTooltip({
                                  title: seg.name,
                                  subtitle: `${seg.pct}% share`,
                                  rows: [
                                    { label: 'Sales Value', value: formatINR(seg.salesValue), dotColor: seg.colorHex, highlight: categoryMetric === 'Sales' },
                                    { label: 'Units Sold', value: `${seg.unitsSold.toLocaleString('en-IN')} units`, highlight: categoryMetric === 'Units' },
                                    { label: 'Stock Value', value: formatINR(seg.stockValue) },
                                  ],
                                  x: e.clientX,
                                  y: e.clientY,
                                });
                              }}
                              onMouseMove={(e) =>
                                setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                              }
                              onMouseLeave={() => {
                                setHoveredCategoryName(null);
                                setTooltip(null);
                              }}
                            />
                          );
                        })}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                        <span className="font-mono text-label-md text-ink font-semibold tabular-nums">
                          {activeSeg
                            ? categoryMetric === 'Sales'
                              ? formatINR(activeSeg.salesValue)
                              : activeSeg.unitsSold.toLocaleString('en-IN')
                            : categoryMetric === 'Sales'
                              ? formatINR(donutData.totalVal)
                              : donutData.totalVal.toLocaleString('en-IN')}
                        </span>
                        <span className="font-body text-[11px] font-medium text-ink-muted leading-tight mt-0.5">
                          {activeSeg ? `${activeSeg.pct}% Share` : categoryMetric === 'Sales' ? 'Total Sales' : 'Total Units'}
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0 w-full flex flex-col divide-y divide-line">
                      {donutData.segments.map((seg) => {
                        const highlighted = hoveredCategoryName === seg.name;
                        return (
                          <div
                            key={seg.name}
                            onMouseEnter={(e) => {
                              setHoveredCategoryName(seg.name);
                              setTooltip({
                                title: seg.name,
                                subtitle: `${seg.pct}% share`,
                                rows: [
                                  { label: 'Sales Value', value: formatINR(seg.salesValue), dotColor: seg.colorHex, highlight: categoryMetric === 'Sales' },
                                  { label: 'Units Sold', value: `${seg.unitsSold.toLocaleString('en-IN')} units`, highlight: categoryMetric === 'Units' },
                                  { label: 'Stock Value', value: formatINR(seg.stockValue) },
                                ],
                                x: e.clientX,
                                y: e.clientY,
                              });
                            }}
                            onMouseMove={(e) =>
                              setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                            }
                            onMouseLeave={() => {
                              setHoveredCategoryName(null);
                              setTooltip(null);
                            }}
                            className={`py-2 px-2 rounded-sm flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              highlighted ? 'bg-surface-muted' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: seg.colorHex }}
                              />
                              <span className="font-body text-body-sm text-ink font-medium whitespace-nowrap truncate">
                                {seg.name}
                              </span>
                            </div>
                            <div className="font-mono text-mono-sm text-ink tabular-nums shrink-0">
                              <span className="text-ink-muted">{seg.pct}%</span> ·{' '}
                              <span className="font-semibold">
                                {categoryMetric === 'Sales'
                                  ? formatINR(seg.salesValue)
                                  : `${seg.unitsSold.toLocaleString('en-IN')} u`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      )}

      {/* Charts Row 2: Monthly Stock Movement + Top 5 Products by Sales */}
      {(isVisible(['stock']) || isVisible(['sales'])) && (
        <section aria-label="Stock movement and top products" className="animate-stagger-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          {isVisible(['stock']) && (
            <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-section-title text-ink">Monthly Stock Movement</h2>
                  <p className="font-body text-body-sm text-ink-muted text-balance">
                    Stock received rose 22% (1,020 units peak in June)
                  </p>
                </div>
                <EditorialSelect
                  ariaLabel="Stock movement period"
                  size="sm"
                  variant="muted"
                  align="right"
                  value={stockMovementPeriod}
                  onChange={(v) => setStockMovementPeriod(v as '6m' | '3m')}
                  options={[
                    { value: '6m', label: 'Last 6 months' },
                    { value: '3m', label: 'Last 3 months' },
                  ]}
                  className="shrink-0 min-w-[126px]"
                  menuMinWidth={142}
                />
              </div>

              <div className="flex flex-wrap items-center gap-5">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-line-strong shrink-0" />
                  <span className="font-label text-label-sm text-ink-muted">Opening Stock</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-accent shrink-0" />
                  <span className="font-label text-label-sm text-ink-muted">Received</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-ink shrink-0" />
                  <span className="font-label text-label-sm text-ink-muted">Issued</span>
                </div>
              </div>

              <div className="w-full">
                <svg
                  viewBox="0 0 468 216"
                  className="w-full h-auto overflow-visible"
                  role="img"
                  aria-label="Monthly stock movement showing opening stock, received, and issued units"
                >
                  <g fontFamily="JetBrains Mono, monospace" fontSize="10.5" fill="#52525B" textAnchor="end">
                    <line x1="44" y1="24" x2="454" y2="24" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="36" y="28">1,500</text>
                    <line x1="44" y1="74" x2="454" y2="74" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="36" y="78">1,000</text>
                    <line x1="44" y1="124" x2="454" y2="124" stroke="#E6E4DF" strokeDasharray="3 3" />
                    <text x="36" y="128">500</text>
                    <line x1="44" y1="174" x2="454" y2="174" stroke="#CFCBC3" />
                    <text x="36" y="178">0</text>
                  </g>

                  {visibleStockMonths.map((m, idx) => {
                    const step = visibleStockMonths.length === 3 ? 120 : 66;
                    const startX = visibleStockMonths.length === 3 ? 86 : 58;
                    const x = startX + idx * step;
                    const openH = Math.round(m.openingStock / 10);
                    const recH = Math.round(m.receivedUnits / 10);
                    const issH = Math.round(m.issuedUnits / 10);
                    const isHovered = hoveredStockMonth === m.month;
                    return (
                      <g
                        key={m.month}
                        className="cursor-pointer"
                        onMouseEnter={(e) => {
                          setHoveredStockMonth(m.month);
                          const netFlow = m.receivedUnits - m.issuedUnits;
                          setTooltip({
                            title: `${m.month} 2026 Stock Flow`,
                            subtitle: `${netFlow >= 0 ? '+' : ''}${netFlow} net`,
                            rows: [
                              { label: 'Opening Stock', value: `${m.openingStock.toLocaleString('en-IN')} units`, dotColor: '#CFCBC3' },
                              { label: 'Received', value: `${m.receivedUnits.toLocaleString('en-IN')} units`, dotColor: '#2DD4BF', highlight: true },
                              { label: 'Issued', value: `${m.issuedUnits.toLocaleString('en-IN')} units`, dotColor: '#FFFFFF' },
                            ],
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        onMouseMove={(e) =>
                          setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                        }
                        onMouseLeave={() => {
                          setHoveredStockMonth(null);
                          setTooltip(null);
                        }}
                      >
                        {isHovered && (
                          <rect x={x - 6} y="16" width="55" height="158" rx="6" fill="#F2F0EC" opacity="0.75" />
                        )}
                        <text
                          x={x + 21}
                          y={168 - recH}
                          textAnchor="middle"
                          fontFamily="JetBrains Mono, monospace"
                          fontSize="9.5"
                          fontWeight="600"
                          fill={isHovered ? '#0F766E' : '#52525B'}
                        >
                          {m.receivedUnits.toLocaleString('en-IN')}
                        </text>
                        <rect
                          x={x}
                          y={174 - openH}
                          width="13"
                          height={openH}
                          rx="2.5"
                          fill="#CFCBC3"
                          opacity={hoveredStockMonth && !isHovered ? 0.45 : 1}
                          style={{ animationDelay: `${60 + idx * 50}ms` }}
                          className="animate-bar-y transition-opacity duration-150"
                        />
                        <rect
                          x={x + 15}
                          y={174 - recH}
                          width="13"
                          height={recH}
                          rx="2.5"
                          fill="#0F766E"
                          opacity={hoveredStockMonth && !isHovered ? 0.45 : 1}
                          style={{ animationDelay: `${100 + idx * 50}ms` }}
                          className="animate-bar-y transition-opacity duration-150"
                        />
                        <rect
                          x={x + 30}
                          y={174 - issH}
                          width="13"
                          height={issH}
                          rx="2.5"
                          fill="#141417"
                          opacity={hoveredStockMonth && !isHovered ? 0.45 : 1}
                          style={{ animationDelay: `${140 + idx * 50}ms` }}
                          className="animate-bar-y transition-opacity duration-150"
                        />
                        <text
                          x={x + 21}
                          y="196"
                          textAnchor="middle"
                          fontFamily="Public Sans, sans-serif"
                          fontSize="11.5"
                          fontWeight={isHovered ? '600' : '500'}
                          fill={isHovered ? '#141417' : '#52525B'}
                        >
                          {m.month}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          )}

          {isVisible(['sales']) && (
            <div id="top-products" className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-section-title text-ink">Top 5 Products by Sales</h2>
                  <p className="font-body text-body-sm text-ink-muted">
                    LED Bulb 9W is the #1 SKU at 16.9% of total sales
                  </p>
                </div>
                <EditorialSelect
                  ariaLabel="Top products metric"
                  size="sm"
                  variant="muted"
                  align="right"
                  value={topProductsMetric}
                  onChange={(v) => setTopProductsMetric(v as 'Sales' | 'Units')}
                  options={[
                    { value: 'Sales', label: 'Sales' },
                    { value: 'Units', label: 'Units' },
                  ]}
                  className="shrink-0 min-w-[88px]"
                  menuMinWidth={112}
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="border-b border-line">
                    <tr>
                      <th scope="col" className="py-2.5 pr-3 font-label text-label-sm text-ink-muted w-8">
                        #
                      </th>
                      <th scope="col" className="py-2.5 pr-3 font-label text-label-sm text-ink-muted">
                        Product
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right">
                        Units Sold
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right">
                        Revenue
                      </th>
                      <th scope="col" className="py-2.5 pl-3 font-label text-label-sm text-ink-muted text-right w-20">
                        Trend
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {sortedTopProducts.map((p, i) => {
                      const pts = p.sparkPoints.trim().split(' ');
                      const lastPair = pts[pts.length - 1]?.split(',') || ['62', '5'];
                      const avgPrice = Math.round(p.revenue / Math.max(p.unitsSold, 1));
                      return (
                        <tr
                          key={p.name}
                          onMouseEnter={(e) =>
                            setTooltip({
                              title: `#${i + 1} ${p.name}`,
                              subtitle: p.category,
                              rows: [
                                { label: 'Revenue', value: formatINR(p.revenue), dotColor: p.strokeHex === '#0F766E' ? '#2DD4BF' : '#FFFFFF', highlight: true },
                                { label: 'Units Sold', value: `${p.unitsSold.toLocaleString('en-IN')} units` },
                                { label: 'Avg. Unit Price', value: formatINR(avgPrice) },
                              ],
                              x: e.clientX,
                              y: e.clientY,
                            })
                          }
                          onMouseMove={(e) =>
                            setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                          }
                          onMouseLeave={() => setTooltip(null)}
                          className="hover:bg-surface-muted transition-colors cursor-pointer"
                        >
                          <td className="py-3 pr-3 font-mono text-mono-sm text-ink-muted tabular-nums">{i + 1}</td>
                          <td className="py-3 pr-3">
                            <div className="font-label text-label-md text-ink">{p.name}</div>
                            <div className="font-body text-[11.5px] text-ink-muted">{p.category}</div>
                          </td>
                          <td className="py-3 px-3 font-mono text-mono-sm text-ink text-right tabular-nums whitespace-nowrap">
                            {p.unitsSold.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 font-mono text-mono-sm text-ink font-semibold text-right tabular-nums whitespace-nowrap">
                            {formatINR(p.revenue)}
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <svg viewBox="0 0 68 22" className="w-16 h-5 inline-block overflow-visible" aria-hidden="true">
                              <polyline
                                fill="none"
                                stroke={p.strokeHex}
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pathLength={1}
                                points={p.sparkPoints}
                                style={{ animationDelay: `${120 + i * 90}ms` }}
                                className="animate-draw-line-fast"
                              />
                              <circle cx={lastPair[0]} cy={lastPair[1]} r="2.5" fill={p.strokeHex} />
                            </svg>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      <ChartTooltip data={tooltip} />
    </>
  );
};
