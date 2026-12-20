import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type DemandForecastItem,
  type ExcessStockItem,
  type LatestAnalyticsResponse,
  type ModelComparisonResponse,
  type ProductAnalyticsItem,
  type RiskLatestResponse,
  type SlowDeadStockItem,
  type StockoutRiskItem,
  getDeadStockApi,
  getDemandForecastsApi,
  getExcessStockApi,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getProductModelComparisonApi,
  getProductPerformanceApi,
  getSlowMovingApi,
  getStockoutRisksApi,
  runAnalyticsApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { CATEGORY_BREAKDOWNS, MONTHLY_METRICS, TOP_PRODUCTS, formatINR } from '../data/compassDemoData';
import { formatAxisINR, formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

type InsightTab = 'all' | 'sales' | 'purchase' | 'stock' | 'forecasts' | 'risks';
type ProductViewFilter = 'top' | 'low' | 'zero_sales' | 'negative_stock' | 'missing_stock';
type RiskInsightSubTab = 'stockouts' | 'excess' | 'slow' | 'dead';

const PALETTE_COLORS = ['#141417', '#0F766E', '#52525B', '#B45309', '#8A8A91', '#0D9488'];

function buildSparklinePoints(series: number[]): string {
  const vals = series.length > 0 ? series : [0, 0, 0, 0, 0, 0];
  const maxVal = Math.max(...vals, 1);
  const stepX = vals.length > 1 ? 60 / (vals.length - 1) : 60;
  return vals
    .map((v, i) => {
      const x = Math.round(4 + i * stepX);
      const y = Math.round(18 - (v / maxVal) * 14);
      return `${x},${y}`;
    })
    .join(' ');
}

export const InsightsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    skus,
    isDemoCleared,
    setImportModalOpen,
    restoreDemoData,
    navigate,
    showToast,
  } = useCompass();

  // Real backend analytics & risk state
  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [productsList, setProductsList] = useState<ProductAnalyticsItem[]>([]);
  const [forecastsList, setForecastsList] = useState<DemandForecastItem[]>([]);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [stockoutRiskItems, setStockoutRiskItems] = useState<StockoutRiskItem[]>([]);
  const [excessRiskItems, setExcessRiskItems] = useState<ExcessStockItem[]>([]);
  const [slowRiskItems, setSlowRiskItems] = useState<SlowDeadStockItem[]>([]);
  const [deadRiskItems, setDeadRiskItems] = useState<SlowDeadStockItem[]>([]);
  const [riskSubTab, setRiskSubTab] = useState<RiskInsightSubTab>('stockouts');
  const [riskLevelFilter, setRiskLevelFilter] = useState<string>('ALL');
  const [runningRisk, setRunningRisk] = useState(false);
  const [loading, setLoading] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters & interactive controls
  const [timeRange, setTimeRange] = useState<'6m' | '12m' | '24m' | 'all'>('24m');
  const [categoryFilter, setCategoryFilter] = useState<string>('All Categories');
  const [activeTab, setActiveTab] = useState<InsightTab>('all');
  const [salesTrendPeriod, setSalesTrendPeriod] = useState<'6m' | '12m' | '24m' | 'all'>('24m');
  const [categoryMetric, setCategoryMetric] = useState<'Sales' | 'Units'>('Sales');
  const [stockMovementPeriod, setStockMovementPeriod] = useState<'6m' | '12m' | '24m' | 'all'>('24m');
  const [topProductsMetric, setTopProductsMetric] = useState<'Sales' | 'Units'>('Sales');
  const [productFilter, setProductFilter] = useState<ProductViewFilter>('top');
  const [showProductLedger, setShowProductLedger] = useState(false);

  // Forecast filters & comparison modal
  const [forecastSearch, setForecastSearch] = useState('');
  const [forecastModelFilter, setForecastModelFilter] = useState<string>('All');
  const [forecastStatusFilter, setForecastStatusFilter] = useState<string>('ALL');
  const [comparisonData, setComparisonData] = useState<ModelComparisonResponse | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);

  // Hover & tooltip state
  const [hoveredSalesMonth, setHoveredSalesMonth] = useState<string | null>(null);
  const [hoveredCategoryName, setHoveredCategoryName] = useState<string | null>(null);
  const [hoveredStockMonth, setHoveredStockMonth] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<ChartTooltipData | null>(null);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadAnalytics = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);
      if (latest.has_analysis && latest.analysis_id) {
        const [prodRes, fcRes, riskLatest] = await Promise.all([
          getProductPerformanceApi({ limit: 1000, analysis_id: latest.analysis_id }),
          getDemandForecastsApi({ limit: 1000, analysis_id: latest.analysis_id }),
          getLatestRiskSummaryApi(latest.analysis_id),
        ]);
        setProductsList(prodRes.products || []);
        setForecastsList(fcRes.forecasts || []);
        setRiskSummary(riskLatest);
        if (riskLatest.has_risk_analysis) {
          const [soRes, exRes, slRes, deRes] = await Promise.all([
            getStockoutRisksApi({ analysis_id: riskLatest.analysis_id, limit: 250 }),
            getExcessStockApi({ analysis_id: riskLatest.analysis_id, limit: 250 }),
            getSlowMovingApi({ analysis_id: riskLatest.analysis_id, limit: 250 }),
            getDeadStockApi({ analysis_id: riskLatest.analysis_id, limit: 250 }),
          ]);
          setStockoutRiskItems(soRes.results || []);
          setExcessRiskItems(exRes.results || []);
          setSlowRiskItems(slRes.results || []);
          setDeadRiskItems(deRes.results || []);
        } else {
          setStockoutRiskItems([]);
          setExcessRiskItems([]);
          setSlowRiskItems([]);
          setDeadRiskItems([]);
        }
      } else {
        setProductsList([]);
        setForecastsList([]);
        setRiskSummary(null);
        setStockoutRiskItems([]);
        setExcessRiskItems([]);
        setSlowRiskItems([]);
        setDeadRiskItems([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load analytics and forecasts.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, uploadBatches]);

  const handleRunAnalytics = async () => {
    setRunningAnalysis(true);
    setErrorMsg(null);
    try {
      await runAnalyticsApi();
      await refreshUploadBatches();
      await loadAnalytics();
      showToast('Analytics and 5-model demand forecasting updated from PostgreSQL.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run analytics.');
    } finally {
      setRunningAnalysis(false);
    }
  };

  const handleRunRiskAnalysis = async () => {
    setRunningRisk(true);
    setErrorMsg(null);
    try {
      await runRiskAnalysisApi(analytics?.analysis_id ? { analysis_id: analytics.analysis_id } : {});
      await loadAnalytics();
      showToast('Phase 6 Inventory Risk Analysis completed and persisted to PostgreSQL.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run inventory risk analysis.');
    } finally {
      setRunningRisk(false);
    }
  };

  const handleOpenComparison = async (productId: number) => {
    setComparisonLoading(true);
    try {
      const res = await getProductModelComparisonApi(productId, analytics?.analysis_id);
      setComparisonData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load model comparison.');
    } finally {
      setComparisonLoading(false);
    }
  };

  // --- Demo fallback calculations (ONLY when no backend analytics or processed batches) ---
  const rangeScale = timeRange === '24m' ? 3.2 : timeRange === '12m' ? 1.88 : timeRange === 'all' ? 3.5 : 1;
  const filteredDemoCategories = useMemo(() => {
    if (categoryFilter === 'All Categories') return CATEGORY_BREAKDOWNS;
    return CATEGORY_BREAKDOWNS.filter((c) => c.name === categoryFilter);
  }, [categoryFilter]);

  const categoryShareScale = useMemo(() => {
    if (categoryFilter === 'All Categories') return 1;
    const match = CATEGORY_BREAKDOWNS.find((c) => c.name === categoryFilter);
    return match ? match.sharePct / 100 : 1;
  }, [categoryFilter]);

  const demoKpis = useMemo(() => {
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

  const visibleDemoSalesMonths = useMemo(() => {
    const slice = salesTrendPeriod === '6m' ? MONTHLY_METRICS : MONTHLY_METRICS;
    return slice.map((m) => ({
      ...m,
      salesVal: Math.round(m.sales * categoryShareScale),
      purchaseVal: Math.round(m.purchase * categoryShareScale),
    }));
  }, [salesTrendPeriod, categoryShareScale]);

  const visibleDemoStockMonths = useMemo(() => MONTHLY_METRICS, []);

  const demoDonutData = useMemo(() => {
    const totalVal = filteredDemoCategories.reduce(
      (acc, c) => acc + (categoryMetric === 'Sales' ? c.salesValue : c.unitsSold),
      0,
    );
    const circumference = 377;
    let offset = 0;
    const segments = filteredDemoCategories.map((c) => {
      const val = categoryMetric === 'Sales' ? c.salesValue : c.unitsSold;
      const pct = totalVal > 0 ? val / totalVal : 0;
      const dash = pct * circumference;
      const seg = { ...c, val, pct: Math.round(pct * 100), dash, offset };
      offset -= dash;
      return seg;
    });
    return { totalVal, segments };
  }, [filteredDemoCategories, categoryMetric]);

  const sortedDemoTopProducts = useMemo(() => {
    const list =
      categoryFilter === 'All Categories'
        ? [...TOP_PRODUCTS]
        : TOP_PRODUCTS.filter((p) => p.category === categoryFilter);
    return list.sort((a, b) =>
      topProductsMetric === 'Units' ? b.unitsSold - a.unitsSold : b.revenue - a.revenue,
    );
  }, [categoryFilter, topProductsMetric]);

  const isVisible = (cats: InsightTab[]) => activeTab === 'all' || cats.includes(activeTab);

  // =========================================================================
  // REAL BACKEND ANALYTICS & 5-MODEL FORECASTING VIEW
  // =========================================================================
  if (analytics?.has_analysis && analytics.summary) {
    const summary = analytics.summary;
    const fcOverview = analytics.forecasting_overview;
    const allTrends = analytics.monthly_trends || [];
    const realCategories = analytics.categories || [];

    const sliceByPeriod = (list: typeof allTrends, p: '6m' | '12m' | '24m' | 'all') => {
      if (p === '6m') return list.slice(-6);
      if (p === '12m') return list.slice(-12);
      if (p === '24m') return list.slice(-24);
      return list;
    };

    const periodTrends = sliceByPeriod(allTrends, timeRange);
    const salesChartTrends = sliceByPeriod(allTrends, salesTrendPeriod);
    const volumeChartTrends = sliceByPeriod(allTrends, stockMovementPeriod);

    const periodSalesTotal = periodTrends.reduce((acc, m) => acc + m.sales_value, 0);
    const periodSalesUnits = periodTrends.reduce((acc, m) => acc + m.sales_quantity, 0);
    const periodPurchaseTotal = periodTrends.reduce((acc, m) => acc + m.purchase_value, 0);
    const periodPurchaseUnits = periodTrends.reduce((acc, m) => acc + m.purchase_quantity, 0);

    const filteredRealCategories =
      categoryFilter === 'All Categories'
        ? realCategories
        : realCategories.filter((c) => c.category === categoryFilter);

    const realCatTotal = filteredRealCategories.reduce(
      (acc, c) => acc + (categoryMetric === 'Sales' ? c.sales_value : c.units_sold),
      0,
    );
    const catCircumference = 377;
    let catOffset = 0;
    const realCatSegments = filteredRealCategories.map((c, idx) => {
      const val = categoryMetric === 'Sales' ? c.sales_value : c.units_sold;
      const pct = realCatTotal > 0 ? val / realCatTotal : 0;
      const dash = pct * catCircumference;
      const seg = {
        ...c,
        val,
        pct: Math.round(pct * 100),
        dash,
        offset: catOffset,
        colorHex: PALETTE_COLORS[idx % PALETTE_COLORS.length],
      };
      catOffset -= dash;
      return seg;
    });

    const filteredProdBase = productsList.filter(
      (p) => categoryFilter === 'All Categories' || p.category === categoryFilter,
    );
    let displayProducts = filteredProdBase;
    if (productFilter === 'top') {
      displayProducts = [...filteredProdBase]
        .filter((p) => p.sales_quantity > 0)
        .sort((a, b) => (topProductsMetric === 'Units' ? b.sales_quantity - a.sales_quantity : b.sales_value - a.sales_value));
    } else if (productFilter === 'low') {
      displayProducts = [...filteredProdBase]
        .filter((p) => p.sales_quantity > 0)
        .sort((a, b) => (topProductsMetric === 'Units' ? a.sales_quantity - b.sales_quantity : a.sales_value - b.sales_value));
    } else if (productFilter === 'zero_sales') {
      displayProducts = filteredProdBase.filter((p) => p.sales_quantity === 0);
    } else if (productFilter === 'negative_stock') {
      displayProducts = filteredProdBase.filter((p) => p.stock_flags.includes('NEGATIVE_STOCK'));
    } else if (productFilter === 'missing_stock') {
      displayProducts = filteredProdBase.filter(
        (p) => p.stock_flags.includes('MISSING_STOCK_INFO') || p.stock_flags.includes('MISSING_STOCK_VALUE'),
      );
    }

    const qFc = forecastSearch.trim().toLowerCase();
    const filteredForecasts = forecastsList.filter((f) => {
      if (categoryFilter !== 'All Categories' && f.category !== categoryFilter) return false;
      if (forecastModelFilter !== 'All' && f.model_name !== forecastModelFilter) return false;
      if (forecastStatusFilter !== 'ALL' && f.status !== forecastStatusFilter) return false;
      if (qFc && !f.product_name.toLowerCase().includes(qFc) && !(f.product_code || '').toLowerCase().includes(qFc)) {
        return false;
      }
      return true;
    });

    const maxTrendMoney = Math.max(
      1,
      ...salesChartTrends.map((m) => Math.max(m.sales_value, m.purchase_value)),
    );
    const maxTrendUnits = Math.max(
      1,
      ...volumeChartTrends.map((m) => Math.max(m.sales_quantity, m.purchase_quantity)),
    );
    const topProductItem = analytics.highlights?.top_selling_by_value?.[0];

    return (
      <>
        <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-page-title text-ink">Insights &amp; Demand Forecasting</h1>
              <span className="px-2 py-0.5 rounded-sm bg-surface-muted border border-line font-mono text-[11px] text-ink-muted">
                {[analytics.batches?.sales_file_name, analytics.batches?.purchase_file_name, analytics.batches?.stock_file_name]
                  .join(' ')
                  .toLowerCase()
                  .includes('synthetic')
                  ? 'Synthetic Test Dataset'
                  : 'Uploaded Business Ledger'}
              </span>
            </div>
            <p className="font-body text-body-md text-ink-muted">
              {summary.unique_products} products · {fcOverview?.products_forecasted || 0} forecasted
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <EditorialSelect
              ariaLabel="Time range"
              icon="calendar_today"
              value={timeRange}
              onChange={(v) => {
                const next = v as '6m' | '12m' | '24m' | 'all';
                setTimeRange(next);
                setSalesTrendPeriod(next);
                setStockMovementPeriod(next);
              }}
              options={[
                { value: '24m', label: allTrends.length >= 24 ? '24 Months' : `24m (${allTrends.length}m avail.)` },
                { value: '12m', label: '12 Months' },
                { value: '6m', label: '6 Months' },
                { value: 'all', label: `All (${allTrends.length}m)` },
              ]}
              className="min-w-[156px]"
            />

            <EditorialSelect
              ariaLabel="Category filter"
              icon="category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'All Categories', label: 'All Categories' },
                ...realCategories.map((c) => ({ value: c.category, label: c.category })),
              ]}
              className="min-w-[164px]"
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
                  { id: 'forecasts', label: 'Forecasts' },
                  { id: 'risks', label: 'Risks' },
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

        {errorMsg && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {errorMsg}
          </div>
        )}

        {analytics.warnings && analytics.warnings.length > 0 && (
          <div className="border border-warn/30 rounded-lg bg-warn-soft px-4 py-3 flex flex-col gap-1 font-body text-body-sm text-warn">
            {analytics.warnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5" aria-hidden="true">
                  warning
                </span>
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* 4-Metric KPI Strip */}
        <section
          aria-label="Performance summary"
          className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
        >
          <div className="py-5 sm:pr-6 flex flex-col gap-1" title={formatExactINR(periodSalesTotal)}>
            <span className="font-body text-body-sm text-ink-muted">Sales ({periodTrends.length}M)</span>
            <AnimatedNumber
              value={periodSalesTotal}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-ok">
              {formatQuantity(periodSalesUnits, 'units')} sold
              {summary.sales_growth_pct !== null ? ` · ${summary.sales_growth_pct > 0 ? '+' : ''}${summary.sales_growth_pct}% trend` : ''}
            </span>
          </div>
          <div className="py-5 sm:px-6 flex flex-col gap-1" title={formatExactINR(periodPurchaseTotal)}>
            <span className="font-body text-body-sm text-ink-muted">Purchases ({periodTrends.length}M)</span>
            <AnimatedNumber
              value={periodPurchaseTotal}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-accent">
              {formatQuantity(periodPurchaseUnits, 'units')} purchased
            </span>
          </div>
          <div className="py-5 sm:px-6 flex flex-col gap-1" title={formatExactINR(summary.total_stock_value)}>
            <span className="font-body text-body-sm text-ink-muted">Current Stock Value</span>
            <AnimatedNumber
              value={summary.total_stock_value}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-ink-muted">
              {summary.stock_products_count} tracked SKUs · {formatQuantity(summary.total_stock_units, 'units')}
            </span>
          </div>
          <div className="py-5 sm:pl-6 flex flex-col gap-1">
            <span className="font-body text-body-sm text-ink-muted">Stock Attention</span>
            <AnimatedNumber
              value={summary.negative_stock_count + summary.zero_stock_count}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-danger">
              {summary.negative_stock_count} negative · {summary.zero_stock_count} zero · {summary.missing_stock_info_count} missing
            </span>
          </div>
        </section>

        {/* 3-Column Intelligence Callouts */}
        <section aria-label="Key takeaways" className="animate-stagger-2 grid grid-cols-1 md:grid-cols-3 gap-4">
          {isVisible(['sales']) && (
            <div className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-accent">Product Activity</span>
                  <span className="font-mono text-mono-sm text-ink-muted">{summary.sales_months_covered}M</span>
                </div>
                <div className="font-display text-section-title text-ink">
                  {summary.active_products} / {summary.unique_products} Active SKUs
                </div>
                <p className="font-body text-body-sm text-ink-muted text-balance">
                  Top SKU: {topProductItem ? `${topProductItem.product_name} (${formatCompactINR(topProductItem.sales_value)})` : 'N/A'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => document.getElementById('top-products')?.scrollIntoView({ behavior: 'smooth' })}
                className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left cursor-pointer"
              >
                View product performance →
              </button>
            </div>
          )}

          {isVisible(['purchase']) && (
            <div
              className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2"
              title={formatExactINR(summary.total_purchase_value)}
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-warn">Purchase Volume</span>
                  <span className="font-mono text-mono-sm text-ink-muted">INBOUND</span>
                </div>
                <div className="font-display text-section-title text-ink">
                  {formatCompactINR(summary.total_purchase_value)}
                </div>
                <p className="font-body text-body-sm text-ink-muted">
                  {summary.purchase_start_date || 'N/A'} to {summary.purchase_end_date || 'N/A'} ·{' '}
                  {formatQuantity(summary.total_purchase_quantity, 'units')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRunAnalytics()}
                disabled={runningAnalysis}
                className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left cursor-pointer"
              >
                {runningAnalysis ? 'Refreshing…' : 'Refresh analytics →'}
              </button>
            </div>
          )}

          {isVisible(['stock', 'forecasts']) && (
            <div className="editorial-card bg-surface-muted border border-line rounded-lg p-4 flex flex-col justify-between gap-2">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-ink-muted">Demand Forecast</span>
                  <span className="font-mono text-mono-sm text-ink-muted">{fcOverview?.forecast_date || 'Next'}</span>
                </div>
                <div className="font-display text-section-title text-ink">
                  {formatQuantity(fcOverview?.total_predicted_next_period_quantity || 0, 'units')}
                </div>
                <p className="font-body text-body-sm text-ink-muted">
                  {fcOverview?.products_forecasted || 0} SKUs forecasted · {fcOverview?.insufficient_data_count || 0} insufficient data
                </p>
              </div>
              <button
                type="button"
                onClick={() => document.getElementById('demand-forecasts')?.scrollIntoView({ behavior: 'smooth' })}
                className="font-label text-label-sm text-ink hover:text-accent transition-colors inline-flex items-center gap-1 pt-1 text-left cursor-pointer"
              >
                View forecast chart &amp; SKUs →
              </button>
            </div>
          )}
        </section>

        {/* Primary Full-Width Chart: Monthly Sales & Purchase Trend (320-380px desktop height) */}
        {isVisible(['sales', 'purchase']) && (
          <section aria-label="Sales and purchase trend" className="animate-stagger-3">
            <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-section-title text-ink">Monthly Sales &amp; Purchase Trend</h2>
                  <p className="font-body text-body-sm text-ink-muted">
                    {salesChartTrends.length} monthly points ·{' '}
                    {(() => {
                      const peak = [...salesChartTrends].sort((a, b) => b.sales_value - a.sales_value)[0];
                      return peak
                        ? `Peak sales in ${peak.label} (${formatCompactINR(peak.sales_value)})`
                        : 'No monthly trend recorded';
                    })()}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-4">
                    <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted">
                      <span className="w-2.5 h-2.5 rounded-sm bg-accent shrink-0" />
                      Sales Value
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted">
                      <span className="w-2.5 h-2.5 rounded-sm bg-ink shrink-0" />
                      Purchase Value
                    </span>
                  </div>
                  <EditorialSelect
                    ariaLabel="Sales trend period"
                    size="sm"
                    variant="muted"
                    align="right"
                    value={salesTrendPeriod}
                    onChange={(v) => setSalesTrendPeriod(v as '6m' | '12m' | '24m' | 'all')}
                    options={[
                      { value: '6m', label: '6 Months' },
                      { value: '12m', label: '12 Months' },
                      { value: '24m', label: '24 Months' },
                      { value: 'all', label: `All (${allTrends.length}m)` },
                    ]}
                    className="shrink-0 min-w-[132px]"
                    menuMinWidth={146}
                  />
                </div>
              </div>

              <div className="w-full overflow-x-auto">
                {salesChartTrends.length === 0 ? (
                  <div className="border border-dashed border-line rounded-md p-10 text-center font-body text-body-sm text-ink-muted">
                    No monthly sales or purchase trend data recorded in this analysis run.
                  </div>
                ) : (() => {
                  const count = Math.max(salesChartTrends.length, 1);
                  const slotW = count > 18 ? 44 : count > 12 ? 52 : count > 6 ? 70 : 110;
                  const viewW = Math.max(820, 76 + count * slotW + 24);
                  return (
                    <svg
                      viewBox={`0 0 ${viewW} 310`}
                      className="w-full h-[290px] sm:h-[340px] lg:h-[360px] overflow-visible min-w-[640px]"
                      role="img"
                      aria-label="Monthly sales and purchase trend"
                    >
                      {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                        const y = Math.round(262 - ratio * 232);
                        return (
                          <g key={ratio} fontFamily="JetBrains Mono, monospace" fontSize="11" fill="#52525B" textAnchor="end">
                            <line
                              x1="64"
                              y1={y}
                              x2={viewW - 14}
                              y2={y}
                              stroke={ratio === 0 ? '#CFCBC3' : '#E6E4DF'}
                              strokeDasharray={ratio === 0 ? undefined : '3 3'}
                            />
                            <text x="56" y={y + 4}>{formatAxisINR(maxTrendMoney * ratio)}</text>
                          </g>
                        );
                      })}
                      {salesChartTrends.map((m, idx) => {
                        const x = 76 + idx * slotW;
                        const barW = count > 18 ? 14 : count > 12 ? 17 : 22;
                        const sH = Math.max(2, Math.round((m.sales_value / maxTrendMoney) * 232));
                        const pH = Math.max(2, Math.round((m.purchase_value / maxTrendMoney) * 232));
                        const isHovered = hoveredSalesMonth === m.month;
                        return (
                          <g
                            key={m.month}
                            className="cursor-pointer"
                            onMouseEnter={(e) => {
                              setHoveredSalesMonth(m.month);
                              setTooltip({
                                title: m.label,
                                subtitle: `${formatQuantity(m.sales_quantity)} sold · ${formatQuantity(m.purchase_quantity)} purchased`,
                                rows: [
                                  { label: 'Sales', value: formatExactINR(m.sales_value), dotColor: '#2DD4BF', highlight: true },
                                  { label: 'Purchase', value: formatExactINR(m.purchase_value), dotColor: '#FFFFFF' },
                                  { label: 'Net Spread', value: formatExactINR(m.net_spread) },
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
                            <rect
                              x={x}
                              y={262 - sH}
                              width={barW}
                              height={sH}
                              rx="2.5"
                              fill="#0F766E"
                              opacity={hoveredSalesMonth && !isHovered ? 0.45 : 1}
                            />
                            <rect
                              x={x + barW + 3}
                              y={262 - pH}
                              width={barW}
                              height={pH}
                              rx="2.5"
                              fill="#141417"
                              opacity={hoveredSalesMonth && !isHovered ? 0.45 : 1}
                            />
                            <text
                              x={x + barW + 1}
                              y="286"
                              textAnchor="middle"
                              fontFamily="JetBrains Mono, monospace"
                              fontSize={count > 12 ? '10' : '11'}
                              fill={isHovered ? '#141417' : '#52525B'}
                              fontWeight={isHovered ? '600' : '400'}
                            >
                              {count > 10 ? m.month.slice(2) : m.short_label}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            </div>
          </section>
        )}

        {/* Secondary Charts Row (2-col on desktop, stacked on mobile): Monthly Units Sold vs Purchased + Category Share */}
        {(isVisible(['stock', 'purchase']) || isVisible(['sales'])) && (
          <section aria-label="Unit flow and category share" className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {isVisible(['stock', 'purchase']) && (
              <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <h2 className="font-display text-section-title text-ink">Monthly Units Sold vs Purchased</h2>
                    <p className="font-body text-body-sm text-ink-muted">
                      Physical unit movement across {volumeChartTrends.length} months
                    </p>
                  </div>
                  <EditorialSelect
                    ariaLabel="Volume movement period"
                    size="sm"
                    variant="muted"
                    align="right"
                    value={stockMovementPeriod}
                    onChange={(v) => setStockMovementPeriod(v as '6m' | '12m' | '24m' | 'all')}
                    options={[
                      { value: '6m', label: '6 Months' },
                      { value: '12m', label: '12 Months' },
                      { value: '24m', label: '24 Months' },
                      { value: 'all', label: `All (${allTrends.length}m)` },
                    ]}
                    className="shrink-0 min-w-[126px]"
                    menuMinWidth={142}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-sm bg-accent shrink-0" />
                    <span className="font-label text-label-sm text-ink-muted">Purchased Units</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-sm bg-ink shrink-0" />
                    <span className="font-label text-label-sm text-ink-muted">Sold Units</span>
                  </div>
                </div>

                <div className="w-full overflow-x-auto">
                  {volumeChartTrends.length === 0 ? (
                    <div className="border border-dashed border-line rounded-md p-8 text-center font-body text-body-sm text-ink-muted">
                      No monthly unit flow recorded in this analysis run.
                    </div>
                  ) : (() => {
                    const count = Math.max(volumeChartTrends.length, 1);
                    const slotW = count > 18 ? 30 : count > 12 ? 34 : count > 6 ? 44 : 66;
                    const viewW = Math.max(480, 62 + count * slotW + 18);
                    return (
                      <svg
                        viewBox={`0 0 ${viewW} 256`}
                        className="w-full h-[250px] sm:h-[280px] overflow-visible min-w-[440px]"
                        role="img"
                        aria-label="Monthly purchased vs sold unit flow"
                      >
                        {[1, 0.66, 0.33, 0].map((ratio) => {
                          const y = Math.round(212 - ratio * 184);
                          return (
                            <g key={ratio} fontFamily="JetBrains Mono, monospace" fontSize="10" fill="#52525B" textAnchor="end">
                              <line x1="48" y1={y} x2={viewW - 12} y2={y} stroke={ratio === 0 ? '#CFCBC3' : '#E6E4DF'} strokeDasharray={ratio === 0 ? undefined : '3 3'} />
                              <text x="42" y={y + 4}>{Math.round(maxTrendUnits * ratio).toLocaleString('en-IN')}</text>
                            </g>
                          );
                        })}
                        {volumeChartTrends.map((m, idx) => {
                          const x = 58 + idx * slotW;
                          const barW = count > 18 ? 10 : count > 12 ? 12 : 16;
                          const pH = Math.max(2, Math.round((m.purchase_quantity / maxTrendUnits) * 184));
                          const sH = Math.max(2, Math.round((m.sales_quantity / maxTrendUnits) * 184));
                          const isHovered = hoveredStockMonth === m.month;
                          return (
                            <g
                              key={m.month}
                              className="cursor-pointer"
                              onMouseEnter={(e) => {
                                setHoveredStockMonth(m.month);
                                setTooltip({
                                  title: `${m.label} Unit Flow`,
                                  subtitle: `${(m.purchase_quantity - m.sales_quantity).toLocaleString('en-IN')} net units`,
                                  rows: [
                                    { label: 'Purchased', value: formatQuantity(m.purchase_quantity, 'units'), dotColor: '#2DD4BF', highlight: true },
                                    { label: 'Sold', value: formatQuantity(m.sales_quantity, 'units'), dotColor: '#FFFFFF' },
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
                              <rect x={x} y={212 - pH} width={barW} height={pH} rx="2" fill="#0F766E" opacity={hoveredStockMonth && !isHovered ? 0.45 : 1} />
                              <rect x={x + barW + 2} y={212 - sH} width={barW} height={sH} rx="2" fill="#141417" opacity={hoveredStockMonth && !isHovered ? 0.45 : 1} />
                              <text
                                x={x + barW}
                                y="236"
                                textAnchor="middle"
                                fontFamily="JetBrains Mono, monospace"
                                fontSize={count > 12 ? '8.5' : '10'}
                                fill="#52525B"
                              >
                                {count > 10 ? m.month.slice(2) : m.short_label}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    );
                  })()}
                </div>
              </div>
            )}

            {isVisible(['sales']) && (
              <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <h2 className="font-display text-section-title text-ink">Category Share</h2>
                    <p className="font-body text-body-sm text-ink-muted">
                      {realCatSegments[0]?.category || 'Uncategorized'} leads ({realCatSegments[0]?.pct || 0}% share)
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
                  const activeSeg = realCatSegments.find((s) => s.category === hoveredCategoryName) || null;
                  return (
                    <div className="flex flex-col sm:flex-row items-center gap-5 my-auto">
                      <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                        <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" role="img" aria-label="Sales share by category">
                          <circle cx="80" cy="80" r="60" fill="none" stroke="#F2F0EC" strokeWidth="20" />
                          {realCatSegments.map((seg) => (
                            <circle
                              key={seg.category}
                              cx="80"
                              cy="80"
                              r="60"
                              fill="none"
                              stroke={seg.colorHex}
                              strokeWidth={hoveredCategoryName === seg.category ? 23 : 20}
                              strokeDasharray={`${Math.max(seg.dash - 2.5, 0).toFixed(2)} 377`}
                              strokeDashoffset={seg.offset.toFixed(2)}
                              className="cursor-pointer transition-all duration-150"
                              onMouseEnter={() => setHoveredCategoryName(seg.category)}
                              onMouseLeave={() => setHoveredCategoryName(null)}
                            />
                          ))}
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                          <span className="font-mono text-label-md text-ink font-semibold tabular-nums">
                            {activeSeg
                              ? categoryMetric === 'Sales'
                                ? formatCompactINR(activeSeg.sales_value)
                                : activeSeg.units_sold.toLocaleString('en-IN')
                              : categoryMetric === 'Sales'
                                ? formatCompactINR(realCatTotal)
                                : realCatTotal.toLocaleString('en-IN')}
                          </span>
                          <span className="font-body text-[11px] font-medium text-ink-muted leading-tight mt-0.5">
                            {activeSeg ? `${activeSeg.pct}% Share` : categoryMetric === 'Sales' ? 'Total Sales' : 'Total Units'}
                          </span>
                        </div>
                      </div>

                      <div className="flex-1 min-w-0 w-full flex flex-col divide-y divide-line max-h-56 overflow-y-auto">
                        {realCatSegments.map((seg) => (
                          <div
                            key={seg.category}
                            onMouseEnter={() => setHoveredCategoryName(seg.category)}
                            onMouseLeave={() => setHoveredCategoryName(null)}
                            className="py-2 px-2 rounded-sm flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: seg.colorHex }} />
                              <span className="font-body text-body-sm text-ink font-medium whitespace-nowrap truncate">
                                {seg.category} ({seg.product_count})
                              </span>
                            </div>
                            <div className="font-mono text-mono-sm text-ink tabular-nums shrink-0">
                              <span className="text-ink-muted">{seg.pct}%</span> ·{' '}
                              <span className="font-semibold" title={categoryMetric === 'Sales' ? formatExactINR(seg.sales_value) : undefined}>
                                {categoryMetric === 'Sales'
                                  ? formatCompactINR(seg.sales_value)
                                  : `${seg.units_sold.toLocaleString('en-IN')} u`}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </section>
        )}

        {/* Product Performance Visual Bars (Top-Selling & Low-Selling) + Collapsible Detailed Table */}
        {isVisible(['sales', 'stock']) && (() => {
          const topBarItems = [...filteredProdBase]
            .filter((p) => p.sales_quantity > 0)
            .sort((a, b) => (topProductsMetric === 'Units' ? b.sales_quantity - a.sales_quantity : b.sales_value - a.sales_value))
            .slice(0, 7);
          const lowBarItems = [...filteredProdBase]
            .filter((p) => p.sales_quantity > 0)
            .sort((a, b) => (topProductsMetric === 'Units' ? a.sales_quantity - b.sales_quantity : a.sales_value - b.sales_value))
            .slice(0, 7);
          const maxTopVal = Math.max(
            1,
            ...topBarItems.map((p) => (topProductsMetric === 'Units' ? p.sales_quantity : p.sales_value)),
          );
          const maxLowVal = Math.max(
            1,
            ...lowBarItems.map((p) => (topProductsMetric === 'Units' ? p.sales_quantity : p.sales_value)),
          );
          return (
            <section id="top-products" aria-label="Product performance" className="animate-stagger-4 flex flex-col gap-5">
              <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-section-title text-ink">Product Performance</h2>
                    <p className="font-body text-body-sm text-ink-muted">
                      Highest and lowest moving active products ranked by {topProductsMetric === 'Units' ? 'units sold' : 'sales value'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <EditorialSelect
                      ariaLabel="Metric sort"
                      size="sm"
                      variant="muted"
                      value={topProductsMetric}
                      onChange={(v) => setTopProductsMetric(v as 'Sales' | 'Units')}
                      options={[
                        { value: 'Sales', label: 'Rank by Sales ₹' },
                        { value: 'Units', label: 'Rank by Units' },
                      ]}
                      className="min-w-[138px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowProductLedger((prev) => !prev)}
                      className="px-3 py-1.5 rounded-md border border-line bg-surface-muted hover:bg-canvas font-label text-label-sm text-ink cursor-pointer"
                    >
                      {showProductLedger ? 'Hide Detailed Table' : `View Detailed Table (${displayProducts.length})`}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Top-Selling Horizontal Bar Chart */}
                  <div className="border border-line rounded-lg bg-surface-muted/40 p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-label text-label-md text-ink">Top-Selling Products</h3>
                      <span className="font-mono text-[11px] text-accent">TOP {topBarItems.length}</span>
                    </div>
                    {topBarItems.length === 0 ? (
                      <div className="py-6 text-center font-body text-body-sm text-ink-muted">No product sales found.</div>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        {topBarItems.map((p) => {
                          const rawVal = topProductsMetric === 'Units' ? p.sales_quantity : p.sales_value;
                          const pct = Math.max(8, Math.round((rawVal / maxTopVal) * 100));
                          return (
                            <div key={p.product_id} className="grid grid-cols-12 items-center gap-2.5" title={`${p.product_name} — ${formatExactINR(p.sales_value)} (${formatQuantity(p.sales_quantity, 'units')})`}>
                              <span className="col-span-5 font-body text-[12.5px] text-ink truncate">
                                {p.product_name}
                              </span>
                              <div className="col-span-4 h-3 rounded-full bg-rail overflow-hidden">
                                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="col-span-3 font-mono text-[12px] text-ink font-semibold text-right tabular-nums whitespace-nowrap">
                                {topProductsMetric === 'Units'
                                  ? formatQuantity(p.sales_quantity)
                                  : formatCompactINR(p.sales_value)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Low-Selling Horizontal Bar Chart */}
                  <div className="border border-line rounded-lg bg-surface-muted/40 p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-label text-label-md text-ink">Low-Selling Products</h3>
                      <span className="font-mono text-[11px] text-warn">LOWEST {lowBarItems.length}</span>
                    </div>
                    {lowBarItems.length === 0 ? (
                      <div className="py-6 text-center font-body text-body-sm text-ink-muted">No low-selling active SKUs found.</div>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        {lowBarItems.map((p) => {
                          const rawVal = topProductsMetric === 'Units' ? p.sales_quantity : p.sales_value;
                          const pct = Math.max(8, Math.round((rawVal / maxLowVal) * 100));
                          return (
                            <div key={p.product_id} className="grid grid-cols-12 items-center gap-2.5" title={`${p.product_name} — ${formatExactINR(p.sales_value)} (${formatQuantity(p.sales_quantity, 'units')})`}>
                              <span className="col-span-5 font-body text-[12.5px] text-ink truncate">
                                {p.product_name}
                              </span>
                              <div className="col-span-4 h-3 rounded-full bg-rail overflow-hidden">
                                <div className="h-full rounded-full bg-warn transition-all" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="col-span-3 font-mono text-[12px] text-ink font-semibold text-right tabular-nums whitespace-nowrap">
                                {topProductsMetric === 'Units'
                                  ? formatQuantity(p.sales_quantity)
                                  : formatCompactINR(p.sales_value)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Collapsible Product Ledger Table */}
                {showProductLedger && (
                  <div className="flex flex-col gap-3 pt-2 border-t border-line">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-body text-body-sm text-ink-muted">
                        Showing {Math.min(displayProducts.length, 25)} of {displayProducts.length} matching products
                      </span>
                      <EditorialSelect
                        ariaLabel="Product view filter"
                        size="sm"
                        variant="muted"
                        value={productFilter}
                        onChange={(v) => setProductFilter(v as ProductViewFilter)}
                        options={[
                          { value: 'top', label: 'Top Selling' },
                          { value: 'low', label: 'Low Selling' },
                          { value: 'zero_sales', label: 'Zero Sales' },
                          { value: 'negative_stock', label: 'Negative Stock' },
                          { value: 'missing_stock', label: 'Missing Stock' },
                        ]}
                        className="min-w-[144px]"
                      />
                    </div>
                    <div className="overflow-auto max-h-[340px] border border-line rounded-lg">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 z-10 border-b border-line bg-surface-muted">
                          <tr>
                            <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted w-8">#</th>
                            <th className="py-2.5 pr-3 font-label text-label-sm text-ink-muted">Product</th>
                            <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right">Sold</th>
                            <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right">Revenue</th>
                            <th className="py-2.5 px-3 font-label text-label-sm text-ink-muted text-right">Stock</th>
                            <th className="py-2.5 pl-3 pr-3 font-label text-label-sm text-ink-muted text-right w-20">6M Trend</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {displayProducts.slice(0, 25).map((p, i) => (
                            <tr key={p.product_id} className="hover:bg-surface-muted transition-colors">
                              <td className="py-3 px-3 font-mono text-mono-sm text-ink-muted tabular-nums">{i + 1}</td>
                              <td className="py-3 pr-3">
                                <div className="font-label text-label-md text-ink">{p.product_name}</div>
                                <div className="font-body text-[11.5px] text-ink-muted">
                                  {p.category} · {p.movement_class}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono text-mono-sm text-ink text-right tabular-nums whitespace-nowrap">
                                {formatQuantity(p.sales_quantity)}
                              </td>
                              <td className="py-3 px-3 font-mono text-mono-sm text-ink font-semibold text-right tabular-nums whitespace-nowrap">
                                {formatExactINR(p.sales_value)}
                              </td>
                              <td className="py-3 px-3 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                                {p.current_stock === null ? (
                                  <span className="text-ink-muted">Missing</span>
                                ) : p.current_stock < 0 ? (
                                  <span className="text-danger font-semibold">{p.current_stock}</span>
                                ) : (
                                  <span className="text-ink">{formatQuantity(p.current_stock)}</span>
                                )}
                              </td>
                              <td className="py-3 pl-3 pr-3 text-right">
                                <svg viewBox="0 0 68 22" className="w-16 h-5 inline-block overflow-visible" aria-hidden="true">
                                  <polyline
                                    fill="none"
                                    stroke={i === 0 ? '#0F766E' : '#141417'}
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    points={buildSparklinePoints(p.recent_6m_series)}
                                  />
                                </svg>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </section>
          );
        })()}

        {/* Phase 5 Demand Forecasts & Actual-vs-Predicted Line Chart */}
        {isVisible(['forecasts']) && (
          <section id="demand-forecasts" aria-label="Demand forecasts and model selection" className="border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-section-title text-ink">Demand Forecast Outlook</h2>
                <p className="font-body text-body-sm text-ink-muted">
                  Historical monthly demand vs next-period forecast ({fcOverview?.forecast_date || 'Next'}) using each SKU&apos;s best selected model
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <input
                  type="text"
                  value={forecastSearch}
                  onChange={(e) => setForecastSearch(e.target.value)}
                  placeholder="Filter product..."
                  aria-label="Filter forecast product"
                  className="w-44 px-3 py-1.5 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:outline-none"
                />
                <EditorialSelect
                  ariaLabel="Filter by model"
                  size="sm"
                  variant="muted"
                  value={forecastModelFilter}
                  onChange={setForecastModelFilter}
                  options={[
                    { value: 'All', label: 'All Models' },
                    { value: 'Naive', label: 'Naive' },
                    { value: 'Moving Average', label: 'Moving Average' },
                    { value: 'Holt-Winters', label: 'Holt-Winters' },
                    { value: 'XGBoost', label: 'XGBoost' },
                    { value: 'Croston/SBA', label: 'Croston/SBA' },
                    { value: 'Insufficient Data', label: 'Insufficient Data' },
                  ]}
                  className="min-w-[144px]"
                />
                <EditorialSelect
                  ariaLabel="Filter by forecast status"
                  size="sm"
                  variant="muted"
                  value={forecastStatusFilter}
                  onChange={setForecastStatusFilter}
                  options={[
                    { value: 'ALL', label: 'All Status' },
                    { value: 'FORECASTED', label: 'Forecasted Only' },
                    { value: 'INSUFFICIENT_DATA', label: 'Insufficient Data' },
                  ]}
                  className="min-w-[144px]"
                />
              </div>
            </div>

            {/* Actual vs Forecasted Demand Line Chart */}
            {allTrends.length > 0 && (() => {
              const fcHist = allTrends.slice(-24);
              const totalNextForecast = fcOverview?.total_predicted_next_period_quantity || 0;
              const fcDateLabel = fcOverview?.forecast_date ? `${fcOverview.forecast_date.slice(2, 7)}*` : 'Next*';
              const points = [
                ...fcHist.map((m) => ({
                  label: fcHist.length > 10 ? m.month.slice(2) : m.short_label,
                  fullLabel: m.label,
                  qty: m.sales_quantity,
                  isForecast: false,
                })),
                ...(fcOverview?.forecast_date
                  ? [{ label: fcDateLabel, fullLabel: `${fcOverview.forecast_date} (Forecast)`, qty: totalNextForecast, isForecast: true }]
                  : []),
              ];
              const maxFcQty = Math.ceil(Math.max(1, ...points.map((p) => p.qty)) * 1.15);
              const pLen = Math.max(points.length - 1, 1);
              const viewW = Math.max(820, points.length * 38 + 90);
              const coords = points.map((p, i) => ({
                ...p,
                x: Math.round(58 + (i / pLen) * (viewW - 90)),
                y: Math.round(218 - (p.qty / maxFcQty) * 188),
              }));
              const actualOnly = coords.filter((c) => !c.isForecast);
              const forecastPt = coords.find((c) => c.isForecast);
              const actualD = actualOnly.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
              const fcD =
                actualOnly.length > 0 && forecastPt
                  ? `M ${actualOnly[actualOnly.length - 1].x} ${actualOnly[actualOnly.length - 1].y} L ${forecastPt.x} ${forecastPt.y}`
                  : '';
              return (
                <div className="border border-line rounded-lg bg-surface-muted/30 p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-label-sm font-label text-ink-muted">
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-4 border-t-2 border-ink" /> Historical Actual Demand (Units)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-accent">
                        <span className="w-4 border-t-2 border-dashed border-accent" /> Forecasted Demand ({fcOverview?.forecast_date || 'Next'})
                      </span>
                    </div>
                    <span className="font-mono text-ink font-semibold">
                      Next Period: {formatQuantity(totalNextForecast, 'units')}
                    </span>
                  </div>
                  <div className="w-full overflow-x-auto">
                    <svg viewBox={`0 0 ${viewW} 254`} className="w-full h-[240px] sm:h-[270px] overflow-visible min-w-[600px]" role="img" aria-label="Historical vs forecasted demand">
                      {[1, 0.66, 0.33, 0].map((ratio) => {
                        const y = Math.round(218 - ratio * 188);
                        return (
                          <g key={ratio} fontFamily="JetBrains Mono, monospace" fontSize="10.5" fill="#52525B" textAnchor="end">
                            <line x1="50" y1={y} x2={viewW - 18} y2={y} stroke={ratio === 0 ? '#CFCBC3' : '#E6E4DF'} strokeDasharray={ratio === 0 ? undefined : '3 3'} />
                            <text x="44" y={y + 4}>{Math.round(maxFcQty * ratio).toLocaleString('en-IN')}</text>
                          </g>
                        );
                      })}
                      {actualD && <path d={actualD} fill="none" stroke="#141417" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
                      {fcD && <path d={fcD} fill="none" stroke="#0F766E" strokeWidth="2.75" strokeDasharray="6 4" strokeLinecap="round" />}
                      {coords.map((pt, i) => (
                        <g
                          key={pt.label + i}
                          className="cursor-pointer"
                          onMouseEnter={(e) =>
                            setTooltip({
                              title: pt.fullLabel,
                              subtitle: pt.isForecast ? 'Future Forecast (Best Selected Model per SKU)' : 'Historical Actual Units Sold',
                              rows: [{ label: pt.isForecast ? 'Predicted Demand' : 'Actual Demand', value: formatQuantity(pt.qty, 'units'), dotColor: pt.isForecast ? '#2DD4BF' : '#FFFFFF', highlight: true }],
                              x: e.clientX,
                              y: e.clientY,
                            })
                          }
                          onMouseMove={(e) => setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))}
                          onMouseLeave={() => setTooltip(null)}
                        >
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={pt.isForecast ? 5.5 : 3.25}
                            fill={pt.isForecast ? '#0F766E' : '#FFFFFF'}
                            stroke={pt.isForecast ? '#0F766E' : '#141417'}
                            strokeWidth="2"
                          />
                          {(coords.length <= 14 || i % 2 === 0 || pt.isForecast) && (
                            <text
                              x={pt.x}
                              y="240"
                              textAnchor="middle"
                              fontFamily="JetBrains Mono, monospace"
                              fontSize="10"
                              fill={pt.isForecast ? '#0F766E' : '#52525B'}
                              fontWeight={pt.isForecast ? '700' : '400'}
                            >
                              {pt.label}
                            </text>
                          )}
                        </g>
                      ))}
                    </svg>
                  </div>
                </div>
              );
            })()}

            {/* Compact Model Selection Strip (selected counts + average validation MAE only) */}
            <div className="flex flex-wrap items-center gap-2.5">
              {(fcOverview?.model_summary || []).map((m) => (
                <div key={m.model_name} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-line bg-surface-muted text-[12px]">
                  <span className="font-label text-ink font-medium">{m.model_name}</span>
                  <span className="font-mono text-accent font-semibold">{m.selected_products} SKUs</span>
                  {m.avg_mae !== null && (
                    <span className="font-mono text-ink-muted">· MAE {m.avg_mae.toFixed(1)}</span>
                  )}
                </div>
              ))}
            </div>

            <div className="overflow-auto max-h-[480px] border border-line rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line">
                  <tr className="font-label text-label-sm text-ink-muted">
                    <th className="px-4 py-3 whitespace-nowrap">Product</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Current Stock</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">Forecasted Demand</th>
                    <th className="px-4 py-3 whitespace-nowrap">Forecast Period</th>
                    <th className="px-4 py-3 whitespace-nowrap">Selected Model</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">MAE</th>
                    <th className="px-4 py-3 whitespace-nowrap text-right">All 5 Models</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-body text-body-sm">
                  {filteredForecasts.slice(0, 100).map((f) => (
                    <tr key={f.product_id} className="hover:bg-surface-muted/50">
                      <td className="px-4 py-3">
                        <div className="font-label text-label-md text-ink">{f.product_name}</div>
                        <div className="font-mono text-[11px] text-ink-muted">{f.category}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                        {f.current_stock === null || f.current_stock === undefined ? (
                          <span className="text-ink-muted">Missing</span>
                        ) : f.current_stock < 0 ? (
                          <span className="text-danger font-semibold">{f.current_stock} (Neg)</span>
                        ) : (
                          <span>{formatQuantity(f.current_stock)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-mono-sm text-accent font-semibold text-right tabular-nums whitespace-nowrap">
                        {f.status === 'FORECASTED' ? formatQuantity(f.predicted_quantity, 'u') : '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-mono-sm text-ink-muted whitespace-nowrap">
                        {f.forecast_date}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-sm font-label text-label-sm ${
                            f.status === 'INSUFFICIENT_DATA'
                              ? 'bg-rail text-ink-muted'
                              : 'bg-accent-soft text-accent'
                          }`}
                        >
                          {f.model_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                        {f.validation_mae !== null ? f.validation_mae.toFixed(2) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleOpenComparison(f.product_id)}
                          disabled={f.status === 'INSUFFICIENT_DATA'}
                          className="px-2.5 py-1 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-label-sm text-ink disabled:opacity-40 cursor-pointer"
                        >
                          Compare
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="font-mono text-[11px] text-ink-muted flex items-center justify-between">
              <span>Showing {Math.min(filteredForecasts.length, 100)} of {filteredForecasts.length} matching products</span>
              <span>Click Compare on any SKU to view Naive, Moving Average, Holt-Winters, XGBoost &amp; Croston/SBA metrics</span>
            </div>
          </section>
        )}

        {/* Phase 6 Inventory Risk Distribution & Breakdown */}
        {isVisible(['risks']) && (
          <section id="inventory-risks" aria-label="Inventory risk distribution" className="border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-section-title text-ink">Inventory Risk Distribution</h2>
                <p className="font-body text-body-sm text-ink-muted">
                  Stockout cover, excess inventory, slow-moving, and dead stock across {riskSummary?.summary?.total_products_analysed || 0} products
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={runningRisk}
                  onClick={() => void handleRunRiskAnalysis()}
                  className="btn-tactile px-3.5 py-1.5 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-sm text-ink disabled:opacity-60 cursor-pointer"
                >
                  {runningRisk ? 'Analyzing Risks…' : riskSummary?.has_risk_analysis ? 'Re-run Risk Analysis' : 'Run Risk Analysis'}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('recommendations')}
                  className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                >
                  Full Risk Workspace →
                </button>
              </div>
            </div>

            {riskSummary?.has_risk_analysis && riskSummary.summary ? (
              <>
                {/* Visual Distribution Bar for Critical / High / Medium / Low Stockout Risk */}
                {(() => {
                  const rs = riskSummary.summary!;
                  const riskTotal = Math.max(
                    1,
                    rs.critical_stockout_products + rs.high_risk_products + rs.medium_risk_products + rs.low_risk_products,
                  );
                  const segs = [
                    { label: 'Critical', count: rs.critical_stockout_products, barClass: 'bg-danger', dotClass: 'bg-danger' },
                    { label: 'High (7–14d)', count: rs.high_risk_products, barClass: 'bg-warn', dotClass: 'bg-warn' },
                    { label: 'Medium (14–30d)', count: rs.medium_risk_products, barClass: 'bg-ink/70', dotClass: 'bg-ink/70' },
                    { label: 'Low (>30d)', count: rs.low_risk_products, barClass: 'bg-accent', dotClass: 'bg-accent' },
                  ];
                  return (
                    <div className="border border-line rounded-lg bg-surface-muted/40 p-4 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-label text-label-sm text-ink">Stockout Risk Profile</span>
                        <span className="font-mono text-[11px] text-ink-muted">
                          Excess: {rs.excess_stock_products} · Slow: {rs.slow_moving_products} · Dead: {rs.dead_stock_products}
                        </span>
                      </div>
                      <div className="h-4 w-full rounded-full overflow-hidden flex bg-rail">
                        {segs.map((s) =>
                          s.count > 0 ? (
                            <div
                              key={s.label}
                              className={`${s.barClass} h-full`}
                              style={{ width: `${Math.max(3, (s.count / riskTotal) * 100)}%` }}
                              title={`${s.label}: ${s.count} products`}
                            />
                          ) : null,
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-[12px]">
                        {segs.map((s) => (
                          <span key={s.label} className="inline-flex items-center gap-1.5 font-body text-ink">
                            <span className={`w-2.5 h-2.5 rounded-sm ${s.dotClass}`} />
                            <span>{s.label}:</span>
                            <strong className="font-mono">{s.count}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
                  {[
                    { label: 'Critical Cover', val: riskSummary.summary.critical_cover_or_zero_products, tone: 'text-danger' },
                    { label: 'Negative Stock', val: riskSummary.summary.negative_stock_products, tone: 'text-danger' },
                    { label: 'High (7–14d)', val: riskSummary.summary.high_risk_products, tone: 'text-warn' },
                    { label: 'Medium (14–30d)', val: riskSummary.summary.medium_risk_products, tone: 'text-ink' },
                    { label: 'Low (>30d)', val: riskSummary.summary.low_risk_products, tone: 'text-accent' },
                    { label: 'Excess Stock', val: riskSummary.summary.excess_stock_products, tone: 'text-ink' },
                    { label: 'Slow / Dead', val: riskSummary.summary.slow_moving_products + riskSummary.summary.dead_stock_products, tone: 'text-warn' },
                  ].map((b) => (
                    <div key={b.label} className="border border-line rounded-md bg-surface-muted p-3">
                      <div className={`font-mono text-section-title font-semibold tabular-nums ${b.tone}`}>{b.val}</div>
                      <div className="font-body text-[11.5px] text-ink-muted">{b.label}</div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center rounded-md bg-rail/80 p-0.5 border border-line">
                    {(
                      [
                        { id: 'stockouts', label: `Stockout Risks (${stockoutRiskItems.length})` },
                        { id: 'excess', label: `Excess Stock (${excessRiskItems.length})` },
                        { id: 'slow', label: `Slow-Moving (${slowRiskItems.length})` },
                        { id: 'dead', label: `Dead Stock (${deadRiskItems.length})` },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setRiskSubTab(st.id)}
                        className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap cursor-pointer ${
                          riskSubTab === st.id
                            ? 'bg-surface text-ink border-line font-semibold'
                            : 'text-ink-muted hover:text-ink border-transparent'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {riskSubTab === 'stockouts' && (
                    <EditorialSelect
                      ariaLabel="Filter stockout risk level"
                      size="sm"
                      variant="muted"
                      value={riskLevelFilter}
                      onChange={setRiskLevelFilter}
                      options={[
                        { value: 'ALL', label: 'All Risk Levels' },
                        { value: 'CRITICAL', label: 'CRITICAL' },
                        { value: 'HIGH', label: 'HIGH' },
                        { value: 'MEDIUM', label: 'MEDIUM' },
                        { value: 'LOW', label: 'LOW' },
                        { value: 'INSUFFICIENT_DATA', label: 'INSUFFICIENT_DATA' },
                        { value: 'MISSING_STOCK', label: 'MISSING_STOCK' },
                      ]}
                      className="min-w-[164px]"
                    />
                  )}
                </div>

                <div className="overflow-auto max-h-[380px] border border-line rounded-lg">
                  {riskSubTab === 'stockouts' ? (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                        <tr>
                          <th className="px-4 py-2.5">Product</th>
                          <th className="px-4 py-2.5 text-right">Stock</th>
                          <th className="px-4 py-2.5 text-right">Forecast/Mo</th>
                          <th className="px-4 py-2.5 text-right">Cover (Days)</th>
                          <th className="px-4 py-2.5">Level</th>
                          <th className="px-4 py-2.5">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-body text-body-sm">
                        {stockoutRiskItems
                          .filter((x) => categoryFilter === 'All Categories' || x.category === categoryFilter)
                          .filter((x) => riskLevelFilter === 'ALL' || x.risk_level === riskLevelFilter)
                          .slice(0, 60)
                          .map((r) => (
                            <tr key={r.product_id} className="hover:bg-surface-muted/40">
                              <td className="px-4 py-2.5">
                                <div className="font-label text-ink">{r.product_name}</div>
                                <div className="font-mono text-[11px] text-ink-muted">{r.category}</div>
                              </td>
                              <td className="px-4 py-2.5 font-mono text-right tabular-nums">
                                {r.current_stock === null ? 'Missing' : r.current_stock.toLocaleString('en-IN')}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-right tabular-nums">{r.predicted_demand}</td>
                              <td className="px-4 py-2.5 font-mono text-right tabular-nums">
                                {r.days_until_stockout !== null ? `${r.days_until_stockout}d` : '—'}
                              </td>
                              <td className="px-4 py-2.5">
                                <span
                                  className={`px-2 py-0.5 rounded-sm font-mono text-[11px] ${
                                    r.risk_level === 'CRITICAL'
                                      ? 'bg-danger-soft text-danger'
                                      : r.risk_level === 'HIGH'
                                        ? 'bg-warn-soft text-warn'
                                        : r.risk_level === 'LOW'
                                          ? 'bg-accent-soft text-accent'
                                          : 'bg-rail text-ink-muted'
                                  }`}
                                >
                                  {r.risk_level}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-ink-muted max-w-[340px]">{r.reason}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  ) : riskSubTab === 'excess' ? (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                        <tr>
                          <th className="px-4 py-2.5">Product</th>
                          <th className="px-4 py-2.5 text-right">Stock</th>
                          <th className="px-4 py-2.5 text-right">90d Demand</th>
                          <th className="px-4 py-2.5 text-right">Excess Qty</th>
                          <th className="px-4 py-2.5 text-right">Excess Value</th>
                          <th className="px-4 py-2.5 text-right">Cover</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-body text-body-sm">
                        {excessRiskItems
                          .filter((x) => categoryFilter === 'All Categories' || x.category === categoryFilter)
                          .slice(0, 60)
                          .map((x) => (
                            <tr key={x.product_id}>
                              <td className="px-4 py-2.5 font-label text-ink">{x.product_name}</td>
                              <td className="px-4 py-2.5 font-mono text-right">{x.current_stock}</td>
                              <td className="px-4 py-2.5 font-mono text-right">{x.predicted_demand}</td>
                              <td className="px-4 py-2.5 font-mono text-right font-semibold">{x.excess_quantity}</td>
                              <td className="px-4 py-2.5 font-mono text-right" title={x.excess_value !== null ? formatExactINR(x.excess_value) : undefined}>
                                {x.excess_value !== null ? formatCompactINR(x.excess_value) : 'Missing'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-right">{x.stock_cover_days}d</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                        <tr>
                          <th className="px-4 py-2.5">Product</th>
                          <th className="px-4 py-2.5 text-right">Stock</th>
                          <th className="px-4 py-2.5 text-right">Stock Value</th>
                          <th className="px-4 py-2.5">Last Sale</th>
                          <th className="px-4 py-2.5 text-right">Days No Sale</th>
                          <th className="px-4 py-2.5">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-body text-body-sm">
                        {(riskSubTab === 'slow' ? slowRiskItems : deadRiskItems)
                          .filter((x) => categoryFilter === 'All Categories' || x.category === categoryFilter)
                          .slice(0, 60)
                          .map((s) => (
                            <tr key={s.product_id}>
                              <td className="px-4 py-2.5 font-label text-ink">{s.product_name}</td>
                              <td className="px-4 py-2.5 font-mono text-right">{s.current_stock}</td>
                              <td className="px-4 py-2.5 font-mono text-right" title={s.stock_value !== null ? formatExactINR(s.stock_value) : undefined}>
                                {s.stock_value !== null ? formatCompactINR(s.stock_value) : 'Missing'}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-ink-muted">{s.last_sale_date || 'Never'}</td>
                              <td className="px-4 py-2.5 font-mono text-right">
                                {s.days_without_sale !== null ? `${s.days_without_sale}d` : 'N/A'}
                              </td>
                              <td className="px-4 py-2.5 text-ink-muted max-w-[320px]">{s.reason}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            ) : (
              <div className="border border-line rounded-md bg-surface-muted p-6 text-center font-body text-body-sm text-ink-muted">
                No inventory risk results generated yet for Analysis #{analytics.analysis_id}. Click{' '}
                <strong className="text-ink">Run Risk Analysis</strong> above to evaluate Stockout, Excess Stock, Slow-Moving, and Dead Stock risks.
              </div>
            )}
          </section>
        )}

        {/* Per-Product 5-Model Comparison Drawer / Modal */}
        {(comparisonLoading || comparisonData) && (
          <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-2xl bg-surface border border-line rounded-lg shadow-xl overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-line bg-surface-muted flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-section-title text-ink">
                    {comparisonLoading ? 'Loading model comparison…' : comparisonData?.product_name}
                  </h3>
                  <p className="font-body text-body-sm text-ink-muted">
                    Chronological validation metrics across eligible forecasting approaches
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setComparisonData(null)}
                  className="w-8 h-8 rounded-md inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
                  aria-label="Close comparison"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>
              {comparisonData && (
                <div className="p-5 flex flex-col gap-4">
                  {comparisonData.selected_forecast && (
                    <div className="border border-accent/25 bg-accent-soft/50 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-body-sm">
                      <div>
                        Selected winner: <strong className="text-accent">{comparisonData.selected_forecast.model_name}</strong> ·{' '}
                        Forecast ({comparisonData.selected_forecast.forecast_date}):{' '}
                        <strong className="font-mono">{comparisonData.selected_forecast.predicted_quantity}</strong> units
                      </div>
                      <span className="font-mono text-mono-sm text-ink-muted">
                        MAE {comparisonData.selected_forecast.validation_mae?.toFixed(3)}
                      </span>
                    </div>
                  )}
                  <div className="border border-line rounded-md overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                        <tr>
                          <th className="px-3 py-2.5">Algorithm</th>
                          <th className="px-3 py-2.5 text-right">Val MAE</th>
                          <th className="px-3 py-2.5 text-right">Val RMSE</th>
                          <th className="px-3 py-2.5 text-right">Val MASE</th>
                          <th className="px-3 py-2.5 text-right">MAPE</th>
                          <th className="px-3 py-2.5 text-right">Next Pred</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-mono text-mono-sm">
                        {comparisonData.comparisons.map((c) => {
                          const isWinner = c.model_name === comparisonData.selected_forecast?.model_name;
                          return (
                            <tr key={c.model_name} className={isWinner ? 'bg-accent-soft/30 font-semibold' : ''}>
                              <td className="px-3 py-2.5 font-label text-ink">
                                {c.model_name} {isWinner ? '✓' : ''}
                                {c.note && <div className="font-body text-[11px] font-normal text-ink-muted">{c.note}</div>}
                              </td>
                              <td className="px-3 py-2.5 text-right">{c.mae !== null ? c.mae.toFixed(3) : '—'}</td>
                              <td className="px-3 py-2.5 text-right">{c.rmse !== null ? c.rmse.toFixed(3) : '—'}</td>
                              <td className="px-3 py-2.5 text-right">{c.mase !== null ? c.mase.toFixed(3) : '—'}</td>
                              <td className="px-3 py-2.5 text-right">
                                {c.mape !== null ? `${c.mape.toFixed(1)}%` : 'N/A (0s)'}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {c.predicted_quantity !== undefined ? c.predicted_quantity.toLocaleString('en-IN') : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <ChartTooltip data={tooltip} />
      </>
    );
  }

  // =========================================================================
  // REAL USER HAS PROCESSED BATCHES, NO COMPLETED ANALYSIS YET
  // =========================================================================
  if (isAuthenticated && hasProcessedBatches && !loading && !analytics?.has_analysis) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Insights &amp; Demand Forecasting</h1>
            <p className="font-body text-body-md text-ink-muted">
              Processed datasets exist in PostgreSQL. Run analytics to generate trends and 5-model demand forecasts.
            </p>
          </div>
        </header>
        {errorMsg && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {errorMsg}
          </div>
        )}
        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-accent">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              bar_chart
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Run Analytics &amp; Demand Forecasting</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Evaluate Naive, Moving Average, Holt-Winters, XGBoost, and Croston/SBA across your processed PostgreSQL batches.
            </p>
          </div>
          <button
            type="button"
            disabled={runningAnalysis}
            onClick={() => void handleRunAnalytics()}
            className="btn-tactile px-5 py-2.5 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {runningAnalysis ? 'Running Analytics & Forecasting…' : 'Run Phase 5 Analytics'}
          </button>
        </section>
      </>
    );
  }

  // =========================================================================
  // LEGACY DEMO MODE (only when user has no real processed backend batches)
  // =========================================================================
  const periodLabel = timeRange === '24m' ? 'previous 24 months' : timeRange === '12m' ? 'previous year' : 'previous 6 months';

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
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">bar_chart</span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">No analytics data yet</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Import your sales, purchase, or inventory files—or load demo data—to view sales trends, category shares, and forecasts.
            </p>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button type="button" onClick={() => setImportModalOpen(true)} className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md cursor-pointer">
              Import Data
            </button>
            <button type="button" onClick={() => restoreDemoData()} className="btn-tactile px-4 py-2 rounded-md border border-line bg-surface text-ink font-label text-label-md cursor-pointer">
              Load Demo Data
            </button>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Insights</h1>
          <p className="font-body text-body-md text-ink-muted">Understand sales performance, category share, and stock movement.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <EditorialSelect
            ariaLabel="Time range"
            icon="calendar_today"
            value={timeRange}
            onChange={(v) => setTimeRange(v as '6m' | '12m' | '24m' | 'all')}
            options={[
              { value: '6m', label: 'Last 6 months' },
              { value: '12m', label: 'Last 12 months' },
              { value: '24m', label: 'Last 24 months' },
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
        </div>
      </header>

      {errorMsg && (
        <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
          {errorMsg}
        </div>
      )}

      <section className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="py-5 sm:pr-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Total Sales</span>
          <AnimatedNumber value={demoKpis.totalSales} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ok">↑ 18% vs {periodLabel}</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Total Purchases</span>
          <AnimatedNumber value={demoKpis.totalPurchases} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-accent">↑ 12% vs {periodLabel}</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Current Stock Value</span>
          <AnimatedNumber value={demoKpis.stockValue} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ink-muted">{demoKpis.skuCount} SKUs · {demoKpis.totalUnits} units</span>
        </div>
        <div className="py-5 sm:pl-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Products at Risk</span>
          <AnimatedNumber value={demoKpis.atRisk} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-danger">{demoKpis.outOfStock} out of stock · {demoKpis.lowOrHike} low</span>
        </div>
      </section>

      <section className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
          <h2 className="font-display text-section-title text-ink">Sales Trend (Demo Preview)</h2>
          <div className="w-full">
            <svg viewBox="0 0 468 216" className="w-full h-auto overflow-visible" role="img" aria-label="Monthly sales and purchase trend">
              {visibleDemoSalesMonths.map((m, idx) => {
                const x = 66 + idx * 66;
                const salesH = Math.max(8, Math.round((m.salesVal / (200000 * categoryShareScale)) * 150));
                const purchH = Math.max(8, Math.round((m.purchaseVal / (200000 * categoryShareScale)) * 150));
                return (
                  <g key={m.month}>
                    <rect x={x} y={174 - salesH} width="18" height={salesH} rx="3" fill="#0F766E" />
                    <rect x={x + 21} y={174 - purchH} width="18" height={purchH} rx="3" fill="#141417" />
                    <text x={x + 19} y="196" textAnchor="middle" fontSize="11" fill="#52525B">{m.month}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
        <div className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-5">
          <h2 className="font-display text-section-title text-ink">Sales by Category (Demo Preview)</h2>
          <div className="flex flex-col gap-2">
            {demoDonutData.segments.map((seg) => (
              <div key={seg.name} className="flex items-center justify-between py-1.5 border-b border-line text-body-sm">
                <span className="font-medium text-ink">{seg.name}</span>
                <span className="font-mono text-ink-muted">{seg.pct}% · {formatINR(seg.salesValue)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="editorial-card border border-line rounded-lg bg-surface p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-section-title text-ink">Top Products by Sales (Demo Preview)</h2>
          <button type="button" onClick={() => navigate('upload')} className="font-label text-label-sm text-accent hover:underline cursor-pointer">
            Upload real data →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="border-b border-line font-label text-label-sm text-ink-muted">
              <tr>
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 px-3 text-right">Units Sold</th>
                <th className="py-2 px-3 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {sortedDemoTopProducts.map((p, i) => (
                <tr key={p.name}>
                  <td className="py-2.5 pr-3 font-mono text-ink-muted">{i + 1}</td>
                  <td className="py-2.5 pr-3 font-label text-ink">{p.name}</td>
                  <td className="py-2.5 px-3 font-mono text-right">{p.unitsSold}</td>
                  <td className="py-2.5 px-3 font-mono text-right font-semibold">{formatINR(p.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <ChartTooltip data={tooltip} />
    </>
  );
};
