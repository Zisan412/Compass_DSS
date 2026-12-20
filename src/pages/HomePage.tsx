import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type DemandForecastItem,
  type LatestAnalyticsResponse,
  type ProductAnalyticsItem,
  type ReorderLatestResponse,
  type RiskLatestResponse,
  type StockoutRiskItem,
  getCriticalHighRisksApi,
  getDemandForecastsApi,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getProductPerformanceApi,
  getReorderSummaryApi,
  runAnalyticsApi,
  runReorderAnalysisApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { useCompass } from '../context/CompassContext';
import { formatINR } from '../data/compassDemoData';
import { formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

type UrgentTab = 'all' | 'stockout' | 'cost_hike';
type RealWatchTab = 'top_forecast' | 'anomalies' | 'zero_sales';

function formatCompactAxisValue(val: number): string {
  if (val >= 10000000) return `${(val / 10000000).toFixed(1)}Cr`;
  if (val >= 100000) return `${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(Math.round(val));
}

export const HomePage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    skus,
    activities,
    isDemoCleared,
    clearDemoData,
    restoreDemoData,
    setImportModalOpen,
    openSkuDrawer,
    navigate,
    showToast,
  } = useCompass();

  // Real backend Phase 5 & Phase 6 state
  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [topForecasts, setTopForecasts] = useState<DemandForecastItem[]>([]);
  const [watchProducts, setWatchProducts] = useState<ProductAnalyticsItem[]>([]);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [reorderSummary, setReorderSummary] = useState<ReorderLatestResponse | null>(null);
  const [criticalHighRows, setCriticalHighRows] = useState<StockoutRiskItem[]>([]);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [isRunningAnalytics, setIsRunningAnalytics] = useState(false);
  const [isRunningRisk, setIsRunningRisk] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [realWatchTab, setRealWatchTab] = useState<RealWatchTab>('top_forecast');

  // Demo & shared UI state
  const [urgentTab, setUrgentTab] = useState<UrgentTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllActivities, setShowAllActivities] = useState(false);
  const [hoveredOutlookIdx, setHoveredOutlookIdx] = useState<number | null>(null);
  const [hoveredHealthLabel, setHoveredHealthLabel] = useState<string | null>(null);
  const [hoveredCategoryName, setHoveredCategoryName] = useState<string | null>(null);
  const [chartTooltip, setChartTooltip] = useState<ChartTooltipData | null>(null);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadBackendAnalytics = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      return;
    }
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);
      if (latest.has_analysis && latest.analysis_id) {
        const [fcRes, prodRes, riskRes, reoRes] = await Promise.all([
          getDemandForecastsApi({ limit: 25, analysis_id: latest.analysis_id }),
          getProductPerformanceApi({ limit: 100, analysis_id: latest.analysis_id }),
          getLatestRiskSummaryApi(latest.analysis_id),
          getReorderSummaryApi(latest.analysis_id),
        ]);
        setTopForecasts(fcRes.forecasts || []);
        setWatchProducts(prodRes.products || []);
        setRiskSummary(riskRes);
        setReorderSummary(reoRes);
        if (riskRes.has_risk_analysis) {
          const critRes = await getCriticalHighRisksApi({ analysis_id: riskRes.analysis_id, limit: 10 });
          setCriticalHighRows(critRes.results || []);
        } else {
          setCriticalHighRows([]);
        }
      } else {
        setTopForecasts([]);
        setWatchProducts([]);
        setRiskSummary(null);
        setReorderSummary(null);
        setCriticalHighRows([]);
      }
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : 'Unable to load backend analytics.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadBackendAnalytics();
  }, [loadBackendAnalytics, uploadBatches]);

  const handleRunAnalytics = async () => {
    setIsRunningAnalytics(true);
    setAnalyticsError(null);
    try {
      const res = await runAnalyticsApi();
      if (res.analysis_id) {
        try {
          await runRiskAnalysisApi({ analysis_id: res.analysis_id });
          await runReorderAnalysisApi({ analysis_id: res.analysis_id });
        } catch {
          // Risk/reorder analysis error is surfaced cleanly if triggered directly
        }
      }
      await refreshUploadBatches();
      await loadBackendAnalytics();
      showToast('Analytics, demand forecasting, risk analysis, and reorder recommendations completed.');
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : 'Failed to execute analytics & forecasting.');
    } finally {
      setIsRunningAnalytics(false);
    }
  };

  const handleRunRiskOnly = async () => {
    if (!analytics?.analysis_id) return;
    setIsRunningRisk(true);
    setAnalyticsError(null);
    try {
      await runRiskAnalysisApi({ analysis_id: analytics.analysis_id });
      await loadBackendAnalytics();
      showToast('Phase 6 Inventory Risk Analysis completed and saved to PostgreSQL.');
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : 'Failed to run inventory risk analysis.');
    } finally {
      setIsRunningRisk(false);
    }
  };

  // --- Legacy demo metrics (used ONLY when user has no real backend data & uses explicit demo mode) ---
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
    const ringOrder = [items[1], items[2], items[3], items[4], items[0]];
    const circumference = 2 * Math.PI * 46;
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

  // --- Mode A: Real PostgreSQL Analytics & Forecasts Dashboard ---
  if (analytics?.has_analysis && analytics.summary) {
    const summary = analytics.summary;
    const fcOverview = analytics.forecasting_overview;
    const trends = (analytics.monthly_trends || []).slice(-12);
    const categories = analytics.categories || [];
    const totalNextQty = fcOverview?.total_predicted_next_period_quantity || 0;
    const forecastLabel = fcOverview?.forecast_date ? `${fcOverview.forecast_date.slice(2, 7)}*` : 'Next*';

    const chartPoints = [
      ...trends.map((m) => ({
        month: trends.length > 8 ? m.month.slice(2) : m.short_label,
        fullLabel: m.label,
        salesQty: m.sales_quantity,
        purchQty: m.purchase_quantity,
        salesVal: m.sales_value,
        purchVal: m.purchase_value,
        forecast: false,
      })),
      ...(fcOverview?.forecast_date
        ? [
            {
              month: forecastLabel,
              fullLabel: `${fcOverview.forecast_date} (Forecast)`,
              salesQty: totalNextQty,
              purchQty: null as number | null,
              salesVal: 0,
              purchVal: 0,
              forecast: true,
            },
          ]
        : []),
    ];
    const maxChartUnits = Math.max(
      1,
      ...chartPoints.map((pt) => Math.max(pt.salesQty || 0, pt.purchQty || 0)),
    );
    const chartScaleMax = Math.ceil(maxChartUnits * 1.15);
    const plotCount = Math.max(chartPoints.length - 1, 1);
    const plotCoords = chartPoints.map((pt, idx) => {
      const cx = Math.round(54 + (idx / plotCount) * 562);
      const salesY = Math.round(224 - (pt.salesQty / chartScaleMax) * 194);
      const purchY = pt.purchQty !== null ? Math.round(224 - (pt.purchQty / chartScaleMax) * 194) : null;
      return { ...pt, cx, salesY, purchY };
    });
    const actualCoords = plotCoords.filter((p) => !p.forecast);
    const forecastCoords = plotCoords.filter((p) => p.forecast);
    const salesPath = actualCoords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx} ${p.salesY}`).join(' ');
    const purchPath = actualCoords
      .filter((p) => p.purchY !== null)
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx} ${p.purchY}`)
      .join(' ');
    const forecastStart = actualCoords[actualCoords.length - 1];
    const forecastPath =
      forecastStart && forecastCoords.length > 0
        ? `M ${forecastStart.cx} ${forecastStart.salesY} ` +
          forecastCoords.map((p) => `L ${p.cx} ${p.salesY}`).join(' ')
        : '';

    const mov = summary.movement_breakdown;
    const totalMov = Math.max(
      mov.FAST_MOVING + mov.MEDIUM_MOVING + mov.SLOW_MOVING + mov.NON_MOVING,
      1,
    );
    const movItems = [
      { label: 'Fast Moving', count: mov.FAST_MOVING, colorHex: '#0F766E', dotClass: 'bg-accent' },
      { label: 'Medium Moving', count: mov.MEDIUM_MOVING, colorHex: '#18181B', dotClass: 'bg-ink' },
      { label: 'Slow Moving', count: mov.SLOW_MOVING, colorHex: '#B45309', dotClass: 'bg-warn' },
      { label: 'Zero Sales', count: mov.NON_MOVING, colorHex: '#8A8A91', dotClass: 'bg-ink-subtle' },
    ];
    const circ = 2 * Math.PI * 46;
    let movOffset = 0;
    const movArcs = movItems.map((seg) => {
      const len = (seg.count / totalMov) * circ;
      const arc = { ...seg, len, offset: movOffset };
      movOffset -= len;
      return arc;
    });

    const anomalyRows = watchProducts.filter(
      (p) => p.stock_flags.includes('NEGATIVE_STOCK') || p.stock_flags.includes('ZERO_STOCK'),
    );
    const zeroSaleRows = watchProducts.filter((p) => p.sales_quantity === 0);
    const q = searchQuery.trim().toLowerCase();

    const filteredForecastRows = topForecasts
      .filter((f) => !q || f.product_name.toLowerCase().includes(q) || (f.category || '').toLowerCase().includes(q))
      .slice(0, q ? 12 : 5);
    const filteredProductWatchRows = (realWatchTab === 'anomalies' ? anomalyRows : zeroSaleRows)
      .filter((p) => !q || p.product_name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
      .slice(0, q ? 12 : 5);

    const maxCatSalesVal = Math.max(1, ...categories.map((c) => Math.max(c.sales_value, c.stock_value)));

    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-page-title text-ink">Analytics &amp; Demand Overview</h1>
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
              Analysis #{analytics.analysis_id} · Sales{' '}
              {summary.sales_start_date ? `${summary.sales_start_date} to ${summary.sales_end_date}` : 'N/A'} · Stock
              snapshot {summary.stock_snapshot_date || 'Not loaded'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isRunningAnalytics}
              onClick={() => void handleRunAnalytics()}
              className="btn-tactile inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-canvas font-label text-label-md transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                refresh
              </span>
              <span>{isRunningAnalytics ? 'Running Models…' : 'Re-run Forecast'}</span>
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

        {analyticsError && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center gap-2 font-body text-body-sm text-danger">
            <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
              error
            </span>
            <span>{analyticsError}</span>
          </div>
        )}

        {analytics.warnings && analytics.warnings.length > 0 && (
          <div className="border border-warn/30 rounded-lg bg-warn-soft px-4 py-3 flex flex-col gap-1 font-body text-body-sm text-warn">
            {analytics.warnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[17px] shrink-0 mt-0.5" aria-hidden="true">
                  warning
                </span>
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Real 4-Metric Strip */}
        <section
          aria-label="Business summary"
          className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
        >
          <div className="py-5 sm:pr-6 flex flex-col gap-1" title={formatExactINR(summary.total_sales_value)}>
            <span className="font-body text-body-sm text-ink-muted">Total Sales</span>
            <AnimatedNumber
              value={summary.total_sales_value}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-ok">
              {formatQuantity(summary.total_sales_quantity, 'units')} · {summary.sales_months_covered} months
            </span>
          </div>
          <div className="py-5 sm:px-6 flex flex-col gap-1" title={formatExactINR(summary.total_purchase_value)}>
            <span className="font-body text-body-sm text-ink-muted">Total Purchases</span>
            <AnimatedNumber
              value={summary.total_purchase_value}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-ink-muted">
              {formatQuantity(summary.total_purchase_quantity, 'units')} · {summary.unique_products} products
            </span>
          </div>
          <div className="py-5 sm:px-6 flex flex-col gap-1" title={formatExactINR(summary.total_stock_value)}>
            <span className="font-body text-body-sm text-ink-muted">Current Stock Value</span>
            <AnimatedNumber
              value={summary.total_stock_value}
              format={formatCompactINR}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className={`font-body text-label-sm ${summary.negative_stock_count > 0 ? 'text-danger' : 'text-ink-muted'}`}>
              {formatQuantity(summary.total_stock_units, 'units')} · {summary.negative_stock_count} negative stock
            </span>
          </div>
          <div className="py-5 sm:pl-6 flex flex-col gap-1">
            <span className="font-body text-body-sm text-ink-muted">Next-Month Demand</span>
            <AnimatedNumber
              value={totalNextQty}
              className="font-mono text-kpi text-ink tabular-nums"
            />
            <span className="font-body text-label-sm text-accent">
              {fcOverview?.products_forecasted || 0} SKUs forecasted · {summary.active_products} active
            </span>
          </div>
        </section>

        {/* Phase 6 Inventory Risk Overview Strip */}
        {riskSummary?.has_risk_analysis && riskSummary.summary ? (
          <section aria-label="Inventory Risk Overview" className="border border-line rounded-lg bg-surface p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-section-title text-ink">Inventory Risk Overview</h2>
                <p className="font-body text-body-sm text-ink-muted">
                  Stock snapshot {riskSummary.summary.snapshot_date || 'N/A'} ·{' '}
                  {riskSummary.summary.total_products_analysed} products evaluated
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('recommendations')}
                className="font-label text-label-sm text-accent hover:underline cursor-pointer"
              >
                {reorderSummary?.has_reorder_analysis && reorderSummary.summary
                  ? `Open Reorder Plan (${reorderSummary.summary.products_requiring_reorder} to order · ${formatCompactINR(reorderSummary.summary.estimated_total_purchase_cost)}) →`
                  : `Open Full Risk Analysis (${criticalHighRows.length} urgent) →`}
              </button>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">Critical Stockout</div>
                <div className="font-mono text-section-title text-danger font-semibold tabular-nums mt-0.5">
                  {riskSummary.summary.critical_stockout_products}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {riskSummary.summary.negative_stock_products} negative · {riskSummary.summary.critical_cover_or_zero_products} ≤7d/zero
                </div>
              </div>
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">High Stockout Risk</div>
                <div className="font-mono text-section-title text-warn font-semibold tabular-nums mt-0.5">
                  {riskSummary.summary.high_risk_products}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  7–14 days cover · {riskSummary.summary.medium_risk_products} medium risk
                </div>
              </div>
              <div
                className="border border-line rounded-md bg-surface-muted p-3.5"
                title={formatExactINR(riskSummary.summary.overlapping_diagnostics.total_excess_value)}
              >
                <div className="font-body text-label-sm text-ink-muted">Excess Stock</div>
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums mt-0.5">
                  {riskSummary.summary.excess_stock_products}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {formatCompactINR(riskSummary.summary.overlapping_diagnostics.total_excess_value)} tied-up capital
                </div>
              </div>
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">Slow &amp; Dead Stock</div>
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums mt-0.5">
                  {riskSummary.summary.slow_moving_products + riskSummary.summary.dead_stock_products}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {riskSummary.summary.slow_moving_products} slow · {riskSummary.summary.dead_stock_products} dead stock
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="border border-line rounded-lg bg-surface-muted p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-label text-label-md text-ink">Inventory Risk Analysis Ready</div>
              <p className="font-body text-body-sm text-ink-muted">
                Run Phase 6 Stockout, Excess Stock, and Slow/Dead Stock analysis using Analysis #{analytics.analysis_id}.
              </p>
            </div>
            <button
              type="button"
              disabled={isRunningRisk}
              onClick={() => void handleRunRiskOnly()}
              className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 cursor-pointer"
            >
              {isRunningRisk ? 'Analyzing Risks…' : 'Run Risk Analysis'}
            </button>
          </section>
        )}

        {/* Phase 7 Reorder & Purchase Overview Strip */}
        {reorderSummary?.has_reorder_analysis && reorderSummary.summary && (
          <section aria-label="Reorder Overview" className="border border-line rounded-lg bg-surface p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-section-title text-ink">Reorder &amp; Purchase Overview</h2>
                  <span className="px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-mono text-[10px]">
                    DRAFT ONLY
                  </span>
                </div>
                <p className="font-body text-body-sm text-ink-muted">
                  {reorderSummary.config?.lead_time_days ?? 7}d lead time ·{' '}
                  {reorderSummary.config?.service_level ?? 95}% service target
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate('advisor')}
                  className="font-label text-label-sm text-ink hover:text-accent cursor-pointer"
                >
                  Ask Qwen Advisor →
                </button>
                <button
                  type="button"
                  onClick={() => navigate('recommendations')}
                  className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                >
                  Open Draft POs &amp; Reorders →
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">Products Requiring Reorder</div>
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums mt-0.5">
                  {reorderSummary.summary.products_requiring_reorder}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  of {reorderSummary.summary.total_products_evaluated} evaluated ({reorderSummary.summary.sufficient_stock_products} sufficient)
                </div>
              </div>
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">Critical Reorders</div>
                <div className="font-mono text-section-title text-danger font-semibold tabular-nums mt-0.5">
                  {reorderSummary.summary.critical_reorder_products}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {reorderSummary.summary.high_priority_reorder_products} high · {reorderSummary.summary.medium_priority_reorder_products} medium priority
                </div>
              </div>
              <div className="border border-line rounded-md bg-surface-muted p-3.5">
                <div className="font-body text-label-sm text-ink-muted">Recommended Order Qty</div>
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums mt-0.5">
                  {reorderSummary.summary.total_recommended_quantity.toLocaleString('en-IN')}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {reorderSummary.summary.items_with_supplier_count} matched supplier · {reorderSummary.summary.items_without_supplier_count} unassigned
                </div>
              </div>
              <div
                className="border border-line rounded-md bg-surface-muted p-3.5"
                title={formatExactINR(reorderSummary.summary.estimated_total_purchase_cost)}
              >
                <div className="font-body text-label-sm text-ink-muted">Estimated Purchase Cost</div>
                <div className="font-mono text-section-title text-ink font-semibold tabular-nums mt-0.5">
                  {formatCompactINR(reorderSummary.summary.estimated_total_purchase_cost)}
                </div>
                <div className="font-body text-[11.5px] text-ink-muted">
                  {reorderSummary.summary.priced_reorder_items_count} priced SKUs · {reorderSummary.summary.unpriced_reorder_items_count} missing rate
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Product Forecasts & Inventory Watchlist */}
        <section aria-label="Forecast and Inventory Watchlist" className="animate-stagger-2 flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-section-title text-ink">Demand Forecasts &amp; Inventory Signals</h2>
              <div className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line">
                <button
                  type="button"
                  onClick={() => setRealWatchTab('top_forecast')}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                    realWatchTab === 'top_forecast'
                      ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                      : 'text-ink-muted hover:text-ink border-transparent'
                  }`}
                >
                  Top Forecasts ({fcOverview?.products_forecasted || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setRealWatchTab('anomalies')}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                    realWatchTab === 'anomalies'
                      ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                      : 'text-ink-muted hover:text-ink border-transparent'
                  }`}
                >
                  Negative / Zero Stock ({summary.negative_stock_count + summary.zero_stock_count})
                </button>
                <button
                  type="button"
                  onClick={() => setRealWatchTab('zero_sales')}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                    realWatchTab === 'zero_sales'
                      ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                      : 'text-ink-muted hover:text-ink border-transparent'
                  }`}
                >
                  Zero Sales ({summary.inactive_products})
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
                  placeholder="Search product..."
                  aria-label="Search product"
                  className="w-52 pl-8 pr-7 py-1.5 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle shadow-[0_1px_2px_rgba(20,20,23,0.03)] focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
              </div>
              <button
                type="button"
                onClick={() => navigate('insights')}
                className="font-label text-label-md text-ink hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
              >
                All forecasts →
              </button>
            </div>
          </div>

          <div className="border border-line rounded-lg overflow-x-auto bg-surface">
            {realWatchTab === 'top_forecast' ? (
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-muted border-b border-line">
                  <tr>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted">Product</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Current Stock</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Avg Monthly</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">
                      Forecast ({fcOverview?.forecast_date || 'Next'})
                    </th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted">Selected Model</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Val MAE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredForecastRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center font-body text-body-sm text-ink-muted">
                        No matching forecast rows found.
                      </td>
                    </tr>
                  ) : (
                    filteredForecastRows.map((row) => (
                      <tr key={row.product_id} className="hover:bg-surface-muted transition-colors">
                        <td className="px-4 py-3.5">
                          <div className="font-label text-label-md text-ink">{row.product_name}</div>
                          <div className="font-mono text-mono-sm text-ink-muted">
                            {row.category} · {row.active_months} active mo
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-right tabular-nums">
                          {row.current_stock === null || row.current_stock === undefined ? (
                            <span className="text-ink-muted">Missing</span>
                          ) : row.current_stock < 0 ? (
                            <span className="px-2 py-0.5 rounded-sm bg-danger-soft text-danger font-semibold">
                              {row.current_stock} (Neg)
                            </span>
                          ) : (
                            <span className="text-ink">{row.current_stock.toLocaleString('en-IN')}</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-ink text-right tabular-nums">
                          {row.avg_monthly_demand.toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-accent font-semibold text-right tabular-nums">
                          {row.status === 'FORECASTED' ? row.predicted_quantity.toLocaleString('en-IN') : '—'}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-sm font-label text-label-sm ${
                              row.status === 'INSUFFICIENT_DATA'
                                ? 'bg-rail text-ink-muted'
                                : 'bg-accent-soft text-accent'
                            }`}
                          >
                            {row.model_name}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-ink text-right tabular-nums">
                          {row.validation_mae !== null && row.validation_mae !== undefined
                            ? row.validation_mae.toFixed(2)
                            : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead className="bg-surface-muted border-b border-line">
                  <tr>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted">Product</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Snapshot Stock</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Stock Value</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted text-right">Hist. Sales Qty</th>
                    <th className="px-4 py-3 font-label text-label-sm text-ink-muted">Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredProductWatchRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center font-body text-body-sm text-ink-muted">
                        No products in this view.
                      </td>
                    </tr>
                  ) : (
                    filteredProductWatchRows.map((p) => (
                      <tr key={p.product_id} className="hover:bg-surface-muted transition-colors">
                        <td className="px-4 py-3.5">
                          <div className="font-label text-label-md text-ink">{p.product_name}</div>
                          <div className="font-mono text-mono-sm text-ink-muted">{p.category}</div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-right tabular-nums">
                          {p.current_stock === null ? (
                            <span className="text-ink-muted">Missing</span>
                          ) : (
                            <span className={p.current_stock < 0 ? 'text-danger font-semibold' : 'text-ink'}>
                              {p.current_stock.toLocaleString('en-IN')}
                            </span>
                          )}
                        </td>
                        <td
                          className="px-4 py-3.5 font-mono text-mono-sm text-ink text-right tabular-nums"
                          title={formatExactINR(p.stock_value)}
                        >
                          {p.stock_value === null ? '—' : formatCompactINR(p.stock_value)}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-ink text-right tabular-nums">
                          {p.sales_quantity.toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-mono text-[11px]">
                            {p.stock_flags.join(', ') || p.movement_class}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Analytics Split: Monthly Sales/Purchase & Forecast Outlook + Movement Breakdown */}
        <div className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <article className="editorial-card lg:col-span-8 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-5 h-full">
            <header className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-section-title text-ink">Sales, Purchase &amp; Next-Period Outlook</h2>
                <p className="font-body text-body-sm text-ink-muted mt-0.5">
                  Recent {trends.length} months actual units vs next-period forecast ({forecastLabel})
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('insights')}
                className="font-label text-label-sm text-ink-muted hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
              >
                Explore insights →
              </button>
            </header>

            <div className="flex items-center justify-between gap-3 text-label-sm font-label text-ink-muted">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-ink shrink-0" />
                  <span>Sales Units</span>
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
                  <span>Purchase Units</span>
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <span className="w-3.5 border-t-2 border-dashed border-ink shrink-0" />
                  <span>Forecast Units</span>
                </span>
              </div>
              <span className="font-mono text-mono-sm text-ink-muted shrink-0">
                Est: {formatQuantity(totalNextQty, 'units')}
              </span>
            </div>

            <div className="w-full min-h-[260px] flex items-center">
              <svg
                viewBox="0 0 640 256"
                className="w-full h-[260px] sm:h-[296px] overflow-visible"
                role="img"
                aria-label="Monthly sales purchase and forecast unit outlook"
              >
                {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                  const yPos = Math.round(224 - ratio * 194);
                  const valLabel = formatCompactAxisValue(chartScaleMax * ratio);
                  return (
                    <g key={ratio} className="font-mono text-[11px]" fill="#52525B">
                      <line
                        x1="46"
                        y1={yPos}
                        x2="624"
                        y2={yPos}
                        stroke={ratio === 0 ? '#D5D2CB' : '#ECEAE4'}
                        strokeWidth="1"
                      />
                      <text x="38" y={yPos + 4} textAnchor="end">
                        {valLabel}
                      </text>
                    </g>
                  );
                })}

                {purchPath && (
                  <path d={purchPath} fill="none" stroke="#0F766E" strokeWidth="2.25" strokeLinecap="round" />
                )}
                {salesPath && (
                  <path d={salesPath} fill="none" stroke="#141417" strokeWidth="2.5" strokeLinecap="round" />
                )}
                {forecastPath && (
                  <path
                    d={forecastPath}
                    fill="none"
                    stroke="#141417"
                    strokeWidth="2.5"
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />
                )}

                {plotCoords.map((pt, idx) => {
                  const isHovered = hoveredOutlookIdx === idx;
                  return (
                    <g key={pt.month + idx}>
                      {isHovered && (
                        <line
                          x1={pt.cx}
                          y1="20"
                          x2={pt.cx}
                          y2="224"
                          stroke="#141417"
                          strokeOpacity="0.25"
                          strokeDasharray="3 3"
                        />
                      )}
                      {pt.purchY !== null && (
                        <circle
                          cx={pt.cx}
                          cy={pt.purchY}
                          r={isHovered ? 4.5 : 2.75}
                          fill="#FFFFFF"
                          stroke="#0F766E"
                          strokeWidth="1.75"
                        />
                      )}
                      <circle
                        cx={pt.cx}
                        cy={pt.salesY}
                        r={isHovered ? 5 : 3.25}
                        fill={pt.forecast ? '#0F766E' : '#FFFFFF'}
                        stroke="#141417"
                        strokeWidth="2"
                      />
                      <text
                        x={pt.cx}
                        y="244"
                        textAnchor="middle"
                        className="font-mono text-[10px]"
                        fill={pt.forecast || isHovered ? '#141417' : '#52525B'}
                        fontWeight={pt.forecast || isHovered ? '600' : '500'}
                      >
                        {pt.month}
                      </text>
                      <rect
                        x={pt.cx - 22}
                        y="18"
                        width="44"
                        height="210"
                        fill="transparent"
                        className="cursor-pointer"
                        onMouseEnter={(e) => {
                          setHoveredOutlookIdx(idx);
                          setChartTooltip({
                            title: pt.fullLabel,
                            subtitle: pt.forecast ? 'Selected-Model Forecast' : 'Historical Actuals',
                            rows: pt.forecast
                              ? [
                                  {
                                    label: 'Forecasted Units',
                                    value: formatQuantity(pt.salesQty, 'units'),
                                    dotColor: '#2DD4BF',
                                    highlight: true,
                                  },
                                ]
                              : [
                                  {
                                    label: 'Sales Units',
                                    value: `${formatQuantity(pt.salesQty)} (${formatExactINR(pt.salesVal)})`,
                                    dotColor: '#FFFFFF',
                                    highlight: true,
                                  },
                                  {
                                    label: 'Purchase Units',
                                    value: `${formatQuantity(pt.purchQty || 0)} (${formatExactINR(pt.purchVal)})`,
                                    dotColor: '#2DD4BF',
                                  },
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
              </svg>
            </div>
          </article>

          {/* Product Movement Donut */}
          <article className="editorial-card lg:col-span-4 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-5 h-full">
            <header className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-section-title text-ink">Product Movement Profile</h2>
                <p className="font-body text-body-sm text-ink-muted mt-0.5">
                  {summary.active_products} active · {summary.inactive_products} zero-sale products
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('insights')}
                className="font-label text-label-sm text-ink-muted hover:text-accent transition-colors shrink-0 whitespace-nowrap cursor-pointer"
              >
                Details →
              </button>
            </header>

            <div className="flex flex-col sm:flex-row items-center gap-5 py-1">
              <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" role="img" aria-label="Movement breakdown">
                  <circle cx="60" cy="60" r="46" fill="none" stroke="#F2F0EC" strokeWidth="14" />
                  {movArcs.map((arc) => (
                    <circle
                      key={arc.label}
                      cx="60"
                      cy="60"
                      r="46"
                      fill="none"
                      stroke={arc.colorHex}
                      strokeWidth="14"
                      strokeDasharray={`${Math.max(arc.len - 2, 0).toFixed(1)} 289`}
                      strokeDashoffset={arc.offset.toFixed(1)}
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                  <span className="font-mono text-section-title text-ink font-semibold tabular-nums">
                    {summary.unique_products}
                  </span>
                  <span className="font-body text-[11px] font-medium text-ink-muted leading-tight">Products</span>
                </div>
              </div>

              <ul className="flex-1 w-full flex flex-col gap-1.5">
                {movItems.map((item) => {
                  const pct = Math.round((item.count / totalMov) * 100);
                  return (
                    <li key={item.label} className="flex items-center justify-between gap-2 px-2 py-1 rounded-md text-body-sm">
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
          </article>
        </div>

        {/* Bottom Split: Categories & Model Selection Distribution */}
        <div className="animate-stagger-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <article className="editorial-card lg:col-span-6 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-4 h-full">
            <header className="flex items-center justify-between gap-2">
              <h2 className="font-display text-section-title text-ink">Category Sales &amp; Stock Value</h2>
              <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums shrink-0" title={formatExactINR(summary.total_sales_value)}>
                {formatCompactINR(summary.total_sales_value)}
              </span>
            </header>
            <div className="flex flex-col gap-2.5 py-1">
              {categories.slice(0, 6).map((cat, idx) => {
                const wPct = Math.max(8, Math.round((Math.max(cat.sales_value, cat.stock_value) / maxCatSalesVal) * 100));
                return (
                  <div key={cat.category} className="flex flex-col gap-1" title={formatExactINR(cat.sales_value)}>
                    <div className="flex items-center justify-between gap-2 text-body-sm">
                      <span className="font-body text-ink font-medium truncate">
                        {cat.category} ({cat.product_count})
                      </span>
                      <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums">
                        {formatCompactINR(cat.sales_value)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-rail overflow-hidden">
                      <div
                        className={`h-full rounded-full ${idx === 0 ? 'bg-ink' : idx === 1 ? 'bg-accent' : 'bg-ink/75'}`}
                        style={{ width: `${wPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </article>

          <article className="editorial-card lg:col-span-6 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-4 h-full">
            <header className="flex items-center justify-between gap-2">
              <h2 className="font-display text-section-title text-ink">Forecasting Model Selection Summary</h2>
              <button
                type="button"
                onClick={() => navigate('insights')}
                className="font-label text-label-sm text-accent hover:underline shrink-0 cursor-pointer"
              >
                Compare all 5 models →
              </button>
            </header>

            <ul className="divide-y divide-line flex-1 flex flex-col justify-center">
              {(fcOverview?.model_summary || []).map((m) => (
                <li key={m.model_name} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-label text-label-md text-ink">{m.model_name}</span>
                  </div>
                  <div className="font-mono text-mono-sm text-ink tabular-nums shrink-0">
                    <span className="text-accent font-semibold">{m.selected_products} SKUs</span>
                    {m.avg_mae !== null && <span className="text-ink-muted"> · MAE {m.avg_mae.toFixed(2)}</span>}
                  </div>
                </li>
              ))}
            </ul>
          </article>
        </div>

        <ChartTooltip data={chartTooltip} />
      </>
    );
  }

  // --- Mode B: Processed Backend Data Exists, No Analytics Run Yet ---
  if (isAuthenticated && hasProcessedBatches && !analyticsLoading && !analytics?.has_analysis) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Analytics &amp; Demand Overview</h1>
            <p className="font-body text-body-md text-ink-muted">
              Processed datasets are saved in PostgreSQL. Run analytics &amp; forecasting to compute insights and product predictions.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-line bg-surface text-ink font-label text-label-md hover:bg-canvas cursor-pointer"
            >
              <span>Upload More Data</span>
            </button>
          </div>
        </header>

        {analyticsError && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {analyticsError}
          </div>
        )}

        <section className="animate-stagger-1 border border-line rounded-lg p-10 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-accent">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              insights
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Ready to run Phase 5 Analytics &amp; Forecasting</h2>
            <p className="font-body text-body-sm text-ink-muted">
              COMPASS will analyze your processed sales, purchase, and stock snapshot records and evaluate Naive, Moving Average, Holt-Winters, XGBoost, and Croston/SBA per product.
            </p>
          </div>
          <button
            type="button"
            disabled={isRunningAnalytics}
            onClick={() => void handleRunAnalytics()}
            className="btn-tactile px-5 py-2.5 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {isRunningAnalytics ? 'Running Analytics & Forecasting…' : 'Run Analytics & Demand Forecasting'}
          </button>
        </section>
      </>
    );
  }

  // --- Mode C: Existing Empty / Explicit Demo Workspace (preserved identically) ---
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
              Upload your sales, purchase, or inventory CSV/Excel export to generate stockout alerts, supplier cost comparisons, and demand outlooks.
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
      {analyticsLoading && (
        <div className="border border-line rounded-md bg-surface-muted px-4 py-2.5 font-body text-body-sm text-ink-muted">
          Checking backend analytics…
        </div>
      )}
      {analyticsError && (
        <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
          {analyticsError}
        </div>
      )}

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

      {/* Demo Analytics Split (unchanged) */}
      <div className="animate-stagger-3 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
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
                <svg viewBox="0 0 584 204" className="w-full h-auto overflow-visible" role="img" aria-label="Sales, Purchase and 2-Month Demand Outlook chart">
                  <rect x="400" y="16" width="168" height="156" rx="4" fill="#0F766E" fillOpacity="0.06" />
                  <g className="font-mono text-[11px]" fill="#52525B">
                    <line x1="46" y1="20" x2="568" y2="20" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="24" textAnchor="end">2,000</text>
                    <line x1="46" y1="96" x2="568" y2="96" stroke="#ECEAE4" strokeWidth="1" />
                    <text x="38" y="100" textAnchor="end">1,000</text>
                    <line x1="46" y1="172" x2="568" y2="172" stroke="#D5D2CB" strokeWidth="1" />
                    <text x="38" y="176" textAnchor="end">0</text>
                  </g>
                  <path d="M 56 106 C 100 114, 118 126, 144 126 C 176 126, 198 112, 232 112 C 266 112, 286 138, 318 138 C 350 138, 372 92, 400 80" fill="none" stroke="#0F766E" strokeWidth="2.25" />
                  <path d="M 56 128 C 100 114, 118 108, 144 108 C 176 108, 198 82, 232 82 C 266 82, 286 116, 318 116 C 350 116, 372 64, 400 38" fill="none" stroke="#141417" strokeWidth="2.5" />
                  <path d="M 400 38 C 440 34, 460 32, 484 30 C 512 28, 534 26, 556 24" fill="none" stroke="#141417" strokeWidth="2.5" strokeDasharray="6 4" />
                  {outlookPoints.map((pt, idx) => (
                    <g key={pt.month}>
                      <text x={pt.cx} y="192" textAnchor="middle" className="font-mono text-[11px]" fill={hoveredOutlookIdx === idx || pt.forecast ? '#141417' : '#52525B'}>
                        {pt.month}
                      </text>
                    </g>
                  ))}
                </svg>
              );
            })()}
          </div>
        </article>

        <article className="editorial-card lg:col-span-5 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-5 h-full">
          <header className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-section-title text-ink">Stock Health</h2>
              <p className="font-body text-body-sm text-ink-muted mt-0.5">{formatINR(metrics.deadStockValue)} locked in dead stock</p>
            </div>
            <button type="button" onClick={() => navigate('recommendations')} className="font-label text-label-sm text-ink-muted hover:text-accent cursor-pointer">
              View SKUs →
            </button>
          </header>
          <div className="flex flex-col sm:flex-row items-center gap-5 py-1">
            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" role="img" aria-label={`Stock health across ${stockHealth.total} SKUs`}>
                <circle cx="60" cy="60" r="46" fill="none" stroke="#F2F0EC" strokeWidth="14" />
                {stockHealth.arcs.map((arc) => (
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
                    onMouseEnter={() => setHoveredHealthLabel(arc.label)}
                    onMouseLeave={() => setHoveredHealthLabel(null)}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                <span className="font-mono text-section-title text-ink font-semibold tabular-nums">{stockHealth.total}</span>
                <span className="font-body text-[11px] font-medium text-ink-muted leading-tight">Total SKUs</span>
              </div>
            </div>
            <ul className="flex-1 w-full flex flex-col gap-1.5">
              {stockHealth.items.map((item) => {
                const pct = stockHealth.total > 0 ? Math.round((item.count / stockHealth.total) * 100) : 0;
                return (
                  <li key={item.label} className="flex items-center justify-between gap-2 px-2 py-1 rounded-md text-body-sm">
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
        </article>
      </div>

      {/* Bottom Split */}
      <div className="animate-stagger-4 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <article className="editorial-card lg:col-span-6 border border-line rounded-lg p-6 bg-surface flex flex-col justify-between gap-4 h-full">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Top Categories by Stock Value</h2>
            <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums shrink-0">
              {formatINR(metrics.totalStockValue)}
            </span>
          </header>
          <div className="flex flex-col gap-2.5 py-1">
            {topCategories.map((cat, idx) => (
              <div
                key={cat.name}
                onMouseEnter={() => setHoveredCategoryName(cat.name)}
                onMouseLeave={() => setHoveredCategoryName(null)}
                className={`flex flex-col gap-1.5 px-2 py-1.5 -mx-2 rounded-md ${hoveredCategoryName === cat.name ? 'bg-surface-muted' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-body-sm text-ink font-medium truncate">{cat.name}</span>
                  <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums">{formatINR(cat.value)}</span>
                </div>
                <div className="h-2 rounded-full bg-rail overflow-hidden">
                  <div className={`h-full rounded-full ${idx === 0 ? 'bg-ink' : idx === 1 ? 'bg-accent' : 'bg-ink/75'}`} style={{ width: `${cat.widthPct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </article>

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
