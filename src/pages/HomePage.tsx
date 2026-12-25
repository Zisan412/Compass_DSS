import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type LatestAnalyticsResponse,
  type ReorderLatestResponse,
  type ReorderRecommendationItem,
  type RiskLatestResponse,
  type StockoutRiskItem,
  getCriticalHighRisksApi,
  getLatestAnalyticsApi,
  getLatestReorderRecommendationsApi,
  getLatestRiskSummaryApi,
  getReorderSummaryApi,
  runAnalyticsApi,
  runReorderAnalysisApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { useCompass } from '../context/CompassContext';
import { formatAxisINR, formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

interface UrgentRunwayRow {
  productId: number;
  productName: string;
  currentStock: number | null;
  daysUntilStockout: number | null;
  statusLabel: string;
  statusTone: 'danger' | 'warn' | 'muted' | 'accent';
  orderQty: number | null;
  estCost: number | null;
  hasMissingRate: boolean;
}

const PRIORITY_RANK: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  INSUFFICIENT_DATA: 4,
};

function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function getStatusPresentation(
  level: string | null | undefined,
): { label: string; tone: UrgentRunwayRow['statusTone'] } {
  switch ((level || '').toUpperCase()) {
    case 'CRITICAL':
      return { label: 'Critical', tone: 'danger' };
    case 'HIGH':
      return { label: 'High', tone: 'warn' };
    case 'MEDIUM':
      return { label: 'Medium', tone: 'muted' };
    case 'LOW':
      return { label: 'Low', tone: 'accent' };
    default:
      return { label: 'Review', tone: 'muted' };
  }
}

export const HomePage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    navigate,
    showToast,
  } = useCompass();

  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [reorderSummary, setReorderSummary] = useState<ReorderLatestResponse | null>(null);
  const [reorderItems, setReorderItems] = useState<ReorderRecommendationItem[]>([]);
  const [criticalHighRows, setCriticalHighRows] = useState<StockoutRiskItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [isRunningRisk, setIsRunningRisk] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);
  const [chartTooltip, setChartTooltip] = useState<ChartTooltipData | null>(null);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadHomeData = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setRiskSummary(null);
      setReorderSummary(null);
      setReorderItems([]);
      setCriticalHighRows([]);
      setErrorMessage(null);
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);

      if (!latest.has_analysis || !latest.analysis_id) {
        setRiskSummary(null);
        setReorderSummary(null);
        setReorderItems([]);
        setCriticalHighRows([]);
        return;
      }

      const [riskSettled, reorderSumSettled, reorderItemsSettled, critSettled] =
        await Promise.allSettled([
          getLatestRiskSummaryApi(latest.analysis_id),
          getReorderSummaryApi(latest.analysis_id),
          getLatestReorderRecommendationsApi({
            analysis_id: latest.analysis_id,
            needs_reorder: true,
            limit: 40,
          }),
          getCriticalHighRisksApi({
            analysis_id: latest.analysis_id,
            limit: 100,
          }),
        ]);

      if (riskSettled.status === 'fulfilled') {
        setRiskSummary(riskSettled.value);
      } else {
        setRiskSummary(null);
      }

      if (reorderSumSettled.status === 'fulfilled') {
        setReorderSummary(reorderSumSettled.value);
      } else {
        setReorderSummary(null);
      }

      if (reorderItemsSettled.status === 'fulfilled') {
        setReorderItems(reorderItemsSettled.value.results || []);
      } else {
        setReorderItems([]);
      }

      if (critSettled.status === 'fulfilled') {
        setCriticalHighRows(critSettled.value.results || []);
      } else {
        setCriticalHighRows([]);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load overview data.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadHomeData();
  }, [loadHomeData, uploadBatches]);

  const handleRecalculate = async () => {
    setIsRecalculating(true);
    setErrorMessage(null);
    try {
      const res = await runAnalyticsApi();
      if (res.analysis_id) {
        const riskRun = await runRiskAnalysisApi({ analysis_id: res.analysis_id });
        if (riskRun.has_risk_analysis) {
          await runReorderAnalysisApi({ analysis_id: res.analysis_id });
        }
      }
      await refreshUploadBatches();
      await loadHomeData();
      showToast('Analytics, risk analysis, and reorder recommendations updated.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to recalculate analytics.');
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleRunRiskAndReorder = async () => {
    if (!analytics?.analysis_id) return;
    setIsRunningRisk(true);
    setErrorMessage(null);
    try {
      await runRiskAnalysisApi({ analysis_id: analytics.analysis_id });
      await runReorderAnalysisApi({ analysis_id: analytics.analysis_id });
      await loadHomeData();
      showToast('Risk analysis and draft reorder plan calculated.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to run risk and reorder analysis.');
    } finally {
      setIsRunningRisk(false);
    }
  };

  // Join backend days_until_stockout by product_id onto reorder rows
  const stockoutByProductId = useMemo(() => {
    const map = new Map<number, StockoutRiskItem>();
    criticalHighRows.forEach((row) => map.set(row.product_id, row));
    return map;
  }, [criticalHighRows]);

  const urgentData = useMemo(() => {
    const hasReorder = Boolean(reorderSummary?.has_reorder_analysis && reorderItems.length > 0);
    const hasRisk = Boolean(riskSummary?.has_risk_analysis && criticalHighRows.length > 0);

    if (hasReorder) {
      const sorted = [...reorderItems].sort((a, b) => {
        const pa = PRIORITY_RANK[a.priority] ?? 9;
        const pb = PRIORITY_RANK[b.priority] ?? 9;
        if (pa !== pb) return pa - pb;
        const da = stockoutByProductId.get(a.product_id)?.days_until_stockout ?? Number.POSITIVE_INFINITY;
        const db = stockoutByProductId.get(b.product_id)?.days_until_stockout ?? Number.POSITIVE_INFINITY;
        if (da !== db) return da - db;
        return (a.current_stock ?? Number.POSITIVE_INFINITY) - (b.current_stock ?? Number.POSITIVE_INFINITY);
      });

      const rows: UrgentRunwayRow[] = sorted.slice(0, 5).map((item) => {
        const matchedRisk = stockoutByProductId.get(item.product_id);
        const pres = getStatusPresentation(item.priority || matchedRisk?.risk_level);
        return {
          productId: item.product_id,
          productName: item.product_name,
          currentStock: item.current_stock,
          daysUntilStockout: matchedRisk?.days_until_stockout ?? null,
          statusLabel: pres.label,
          statusTone: pres.tone,
          orderQty: item.suggested_quantity,
          estCost: item.estimated_cost,
          hasMissingRate: item.estimated_cost === null,
        };
      });

      return {
        source: 'reorder' as const,
        rows,
        totalCount: reorderSummary?.summary?.products_requiring_reorder ?? reorderItems.length,
      };
    }

    if (hasRisk) {
      const sorted = [...criticalHighRows].sort((a, b) => {
        const pa = PRIORITY_RANK[a.risk_level] ?? 9;
        const pb = PRIORITY_RANK[b.risk_level] ?? 9;
        if (pa !== pb) return pa - pb;
        const da = a.days_until_stockout ?? Number.POSITIVE_INFINITY;
        const db = b.days_until_stockout ?? Number.POSITIVE_INFINITY;
        return da - db;
      });

      const rows: UrgentRunwayRow[] = sorted.slice(0, 5).map((item) => {
        const pres = getStatusPresentation(item.risk_level);
        return {
          productId: item.product_id,
          productName: item.product_name,
          currentStock: item.current_stock,
          daysUntilStockout: item.days_until_stockout,
          statusLabel: pres.label,
          statusTone: pres.tone,
          orderQty: null,
          estCost: null,
          hasMissingRate: false,
        };
      });

      const totalCount =
        (riskSummary?.summary?.critical_stockout_products ?? 0) +
        (riskSummary?.summary?.high_risk_products ?? 0);

      return {
        source: 'risk' as const,
        rows,
        totalCount: totalCount || criticalHighRows.length,
      };
    }

    return { source: 'none' as const, rows: [] as UrgentRunwayRow[], totalCount: 0 };
  }, [criticalHighRows, reorderItems, reorderSummary, riskSummary, stockoutByProductId]);

  // --- Signed-out state ---
  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <section className="flex flex-col gap-6">
        <header className="flex items-center justify-between border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Business Overview</h1>
        </header>
        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[32px] text-ink-subtle" aria-hidden="true">
            lock
          </span>
          <h2 className="font-display text-section-title text-ink">Sign in to view your inventory overview</h2>
          <p className="font-body text-body-md text-ink-muted max-w-md">
            Connect to your account to inspect sales trends, stock runway, and reorder recommendations from your uploaded data.
          </p>
          <button
            type="button"
            onClick={() => navigate('login')}
            className="btn-tactile mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </section>
    );
  }

  // --- Initial loading skeleton ---
  if (loading && !analytics) {
    return (
      <section aria-busy="true" aria-label="Loading business overview" className="flex flex-col gap-6">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-baseline gap-3">
            <div className="h-7 w-52 rounded bg-rail animate-pulse" />
            <div className="h-4 w-44 rounded bg-rail/80 animate-pulse hidden sm:block" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
          </div>
        </div>
        <div className="border border-line rounded-lg bg-surface grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="p-5 flex flex-col gap-2">
              <div className="h-3.5 w-28 rounded bg-rail animate-pulse" />
              <div className="h-8 w-32 rounded bg-rail animate-pulse" />
              <div className="h-3.5 w-24 rounded bg-rail/80 animate-pulse" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 rounded-lg border border-line bg-surface-muted animate-pulse" />
          <div className="lg:col-span-4 flex flex-col gap-6">
            <div className="h-44 rounded-lg border border-line bg-surface-muted animate-pulse" />
            <div className="h-44 rounded-lg border border-line bg-surface-muted animate-pulse" />
          </div>
        </div>
        <div className="h-72 rounded-lg border border-line bg-surface-muted animate-pulse" />
      </section>
    );
  }

  // --- Empty state when no analysis has been executed yet ---
  if (!analytics?.has_analysis || !analytics.summary) {
    return (
      <section className="flex flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex flex-wrap items-baseline gap-3 min-w-0">
            <h1 className="font-display text-page-title text-ink whitespace-nowrap">Business Overview</h1>
            <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">No analysis run yet</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasProcessedBatches && (
              <button
                type="button"
                disabled={isRecalculating}
                onClick={() => void handleRecalculate()}
                className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  play_arrow
                </span>
                <span>{isRecalculating ? 'Running…' : 'Run Analysis'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                upload_file
              </span>
              <span>Import Data</span>
            </button>
          </div>
        </header>

        {errorMessage && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center justify-between gap-3 font-body text-body-sm text-danger">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
                error
              </span>
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadHomeData()}
              className="font-label text-label-sm underline whitespace-nowrap cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[36px] text-ink-subtle" aria-hidden="true">
            inventory_2
          </span>
          <h2 className="font-display text-section-title text-ink">
            {hasProcessedBatches ? 'Your uploaded data is ready to analyze' : 'Import inventory data to get started'}
          </h2>
          <p className="font-body text-body-md text-ink-muted max-w-lg">
            {hasProcessedBatches
              ? 'Run analytics to populate sales and purchase totals, stock runway risks, and draft reorder recommendations.'
              : 'Upload your sales, purchase, and stock snapshot files. All metrics and charts on Home are computed strictly from your processed files.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-2">
            {hasProcessedBatches ? (
              <button
                type="button"
                disabled={isRecalculating}
                onClick={() => void handleRecalculate()}
                className="btn-tactile inline-flex items-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  analytics
                </span>
                <span>{isRecalculating ? 'Calculating…' : 'Run Analysis & Forecasts'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="btn-tactile inline-flex items-center gap-2 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  upload_file
                </span>
                <span>Import Data</span>
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  // --- Populated Home View ---
  const summary = analytics.summary;
  const risk = riskSummary?.has_risk_analysis ? riskSummary.summary ?? null : null;
  const reorder = reorderSummary?.has_reorder_analysis ? reorderSummary.summary ?? null : null;
  const leadTimeDays = reorderSummary?.config?.lead_time_days ?? null;

  const negativeStockCount = summary.negative_stock_count;
  const updatedLabel = formatShortDate(analytics.completed_at || analytics.created_at);
  const dateRangeLabel =
    summary.sales_start_date && summary.sales_end_date
      ? `${summary.sales_start_date} – ${summary.sales_end_date}`
      : null;

  const attentionCount = reorder
    ? reorder.products_requiring_reorder
    : risk
      ? risk.critical_stockout_products + risk.high_risk_products
      : null;
  const criticalCount = reorder
    ? reorder.critical_reorder_products
    : risk
      ? risk.critical_stockout_products
      : null;
  const attentionSubline = reorder
    ? `${reorder.sufficient_stock_products.toLocaleString('en-IN')} sufficient of ${reorder.total_products_evaluated.toLocaleString('en-IN')}`
    : risk
      ? 'Critical & high stockout risk'
      : 'Run risk & reorder analysis';

  // Stock Runway bar scaling relative to backend lead time (when available)
  const runwayWindowDays = leadTimeDays && leadTimeDays > 0 ? Math.max(21, leadTimeDays * 3) : 21;
  const leadMarkerPct =
    leadTimeDays && leadTimeDays > 0 ? Math.min(95, (leadTimeDays / runwayWindowDays) * 100) : null;

  // Inventory capital breakdown bar (uses non-overlapping excess value vs remaining stock value only when risk run exists)
  const excessValue = risk?.overlapping_diagnostics.total_excess_value ?? null;
  const totalStockValue = summary.total_stock_value;
  const hasCapitalBar =
    risk !== null && excessValue !== null && totalStockValue > 0 && excessValue >= 0;
  const excessBarPct = hasCapitalBar
    ? Math.min(100, Math.round((Math.min(excessValue, totalStockValue) / totalStockValue) * 1000) / 10)
    : 0;
  const remainingStockValue = hasCapitalBar ? Math.max(0, totalStockValue - Math.min(excessValue, totalStockValue)) : 0;
  const remainingBarPct = hasCapitalBar ? Math.max(0, Math.round((100 - excessBarPct) * 10) / 10) : 0;

  // Monthly Sales Revenue & Purchase Value Trend chart
  const trends = (analytics.monthly_trends || []).slice(-12);
  const svgW = 1080;
  const svgH = 230;
  const padLeft = 64;
  const padRight = 32;
  const padTop = 26;
  const padBottom = 176;
  const plotW = svgW - padLeft - padRight;
  const plotH = padBottom - padTop;

  const maxTrendVal = Math.max(
    1,
    ...trends.map((m) => Math.max(m.sales_value || 0, m.purchase_value || 0)),
  );
  const trendScaleMax = maxTrendVal * 1.15;

  const trendPoints = trends.map((m, i) => {
    const x =
      trends.length === 1
        ? padLeft + plotW / 2
        : Math.round(padLeft + 36 + (i / (trends.length - 1)) * (plotW - 72));
    const salesY = Math.round(padBottom - ((m.sales_value || 0) / trendScaleMax) * plotH);
    const purchY = Math.round(padBottom - ((m.purchase_value || 0) / trendScaleMax) * plotH);
    return {
      ...m,
      x,
      salesY,
      purchY,
    };
  });

  const salesPolyline = trendPoints.map((p) => `${p.x},${p.salesY}`).join(' ');
  const purchPolyline = trendPoints.map((p) => `${p.x},${p.purchY}`).join(' ');
  const salesAreaPolygon =
    trendPoints.length >= 2
      ? `${salesPolyline} ${trendPoints[trendPoints.length - 1].x},${padBottom} ${trendPoints[0].x},${padBottom}`
      : '';

  const peakPoint =
    trendPoints.length > 0
      ? trendPoints.reduce((best, p) => (p.sales_value > best.sales_value ? p : best), trendPoints[0])
      : null;

  const avgMonthlySales =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.sales_value || 0), 0) / trends.length
      : null;

  const hitWidth = trendPoints.length > 1 ? Math.max(48, Math.floor((plotW - 40) / trendPoints.length)) : 120;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Business Overview</h1>
          <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">
            {[dateRangeLabel, `${summary.active_products.toLocaleString('en-IN')} active SKUs`]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {updatedLabel && (
            <span className="font-body text-body-sm text-ink-subtle hidden md:inline whitespace-nowrap">
              Updated {updatedLabel}
            </span>
          )}
          <button
            type="button"
            disabled={isRecalculating}
            onClick={() => void handleRecalculate()}
            className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            <span>{isRecalculating ? 'Recalculating…' : 'Recalculate'}</span>
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-md transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              upload_file
            </span>
            <span>Import Data</span>
          </button>
        </div>
      </header>

      {/* API Error Banner */}
      {errorMessage && (
        <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center justify-between gap-3 font-body text-body-sm text-danger">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
              error
            </span>
            <span className="truncate">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadHomeData()}
            className="font-label text-label-sm underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Single Negative Stock Alert */}
      {negativeStockCount > 0 && (
        <div
          role="alert"
          className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-danger font-body text-body-sm min-w-0">
            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
              warning
            </span>
            <span>
              <strong className="font-semibold tabular-nums">
                {negativeStockCount.toLocaleString('en-IN')}{' '}
                {negativeStockCount === 1 ? 'product has' : 'products have'} negative stock
              </strong>{' '}
              in the latest snapshot. Verify physical counts before confirming orders.
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('recommendations')}
            className="font-label text-label-sm text-danger hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Review items →
          </button>
        </div>
      )}

      {/* 4-Column Compact KPI Summary Strip */}
      <section
        aria-label="Key business metrics"
        className="bg-surface border border-line rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <div className="px-5 py-4 flex flex-col gap-1" title={formatExactINR(summary.total_sales_value)}>
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {summary.sales_months_covered > 0
              ? `Total Sales (${summary.sales_months_covered}M)`
              : 'Total Sales'}
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <AnimatedNumber
              value={summary.total_sales_value}
              format={(n) => formatCompactINR(n, '—')}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
            {summary.sales_growth_pct !== null && (
              <span
                className={`font-label text-label-sm tabular-nums whitespace-nowrap ${
                  summary.sales_growth_pct >= 0 ? 'text-ok' : 'text-danger'
                }`}
              >
                {summary.sales_growth_pct >= 0 ? '+' : ''}
                {summary.sales_growth_pct.toFixed(1)}%
              </span>
            )}
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(summary.total_sales_quantity, 'units')} sold
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1" title={formatExactINR(summary.total_purchase_value)}>
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {summary.sales_months_covered > 0
              ? `Total Purchases (${summary.sales_months_covered}M)`
              : 'Total Purchases'}
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <AnimatedNumber
              value={summary.total_purchase_value}
              format={(n) => formatCompactINR(n, '—')}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(summary.total_purchase_quantity, 'units')} received
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1" title={formatExactINR(summary.total_stock_value)}>
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Current Stock Value</span>
          <div className="flex items-baseline justify-between gap-2">
            <AnimatedNumber
              value={summary.total_stock_value}
              format={(n) => formatCompactINR(n, '—')}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(summary.total_stock_units, 'units')} on hand
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1">
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            Products Requiring Attention
          </span>
          <div className="flex items-baseline justify-between gap-2">
            {attentionCount !== null ? (
              <AnimatedNumber
                value={attentionCount}
                className="font-mono text-kpi text-ink tabular-nums tracking-tight"
              />
            ) : (
              <span className="font-mono text-kpi text-ink-subtle tabular-nums">—</span>
            )}
            {criticalCount !== null && criticalCount > 0 && (
              <span className="font-label text-label-sm text-danger tabular-nums whitespace-nowrap">
                {criticalCount.toLocaleString('en-IN')} critical
              </span>
            )}
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">{attentionSubline}</span>
        </div>
      </section>

      {/* Main Asymmetric Focal Grid: Urgent Top 5 Stock Runway (8 cols) + Next Action & Risk (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 Cols: Urgent Top 5 — Stock Runway */}
        <section className="lg:col-span-8 bg-surface border border-line rounded-lg overflow-hidden flex flex-col min-w-0">
          <header className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-line">
            <div className="flex flex-col gap-0.5 min-w-0">
              <h2 className="font-display text-section-title text-ink whitespace-nowrap">
                Urgent Top 5 — Stock Runway
              </h2>
              <p className="font-body text-body-sm text-ink-muted">
                {leadTimeDays
                  ? `Days of cover remaining vs. ${leadTimeDays}-day supplier lead time marker (vertical line).`
                  : 'Days of cover remaining based on the latest risk and forecast run.'}
              </p>
            </div>
            {urgentData.totalCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('recommendations')}
                className="font-label text-label-md text-ink hover:text-accent hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>View all {urgentData.totalCount.toLocaleString('en-IN')}</span>
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  arrow_forward
                </span>
              </button>
            )}
          </header>

          {urgentData.rows.length === 0 ? (
            <div className="px-5 py-10 flex flex-col items-center text-center gap-2.5">
              <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                {risk || reorder ? 'check_circle' : 'assessment'}
              </span>
              <div className="font-label text-label-md text-ink">
                {risk || reorder
                  ? 'No urgent stockout or reorder items found'
                  : 'Risk and reorder analysis has not been run yet'}
              </div>
              <p className="font-body text-body-sm text-ink-muted max-w-md">
                {risk || reorder
                  ? 'All evaluated products are within safe cover levels in the latest run.'
                  : 'Run inventory risk and reorder analysis to populate Stock Runway priorities.'}
              </p>
              {!risk && !reorder && (
                <button
                  type="button"
                  disabled={isRunningRisk}
                  onClick={() => void handleRunRiskAndReorder()}
                  className="btn-tactile mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {isRunningRisk ? 'Calculating…' : 'Run Risk & Reorder Analysis'}
                </button>
              )}
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[600px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-muted">
                    <th scope="col" className="px-5 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                      Product
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                    >
                      On Hand
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                      {leadTimeDays ? `Runway (${leadTimeDays}d lead)` : 'Runway'}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                      Status
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                    >
                      Order Qty
                    </th>
                    <th
                      scope="col"
                      className="px-5 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                    >
                      Est. Cost
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {urgentData.rows.map((row) => {
                    const days = row.daysUntilStockout;
                    const barPct =
                      days !== null ? Math.max(0, Math.min(100, (days / runwayWindowDays) * 100)) : 0;
                    const isBelowLead =
                      days !== null && leadTimeDays !== null && days <= leadTimeDays;
                    const barColor =
                      row.statusTone === 'danger' || isBelowLead
                        ? 'bg-danger'
                        : row.statusTone === 'warn'
                          ? 'bg-warn'
                          : 'bg-accent';
                    const textColor =
                      row.statusTone === 'danger'
                        ? 'text-danger'
                        : row.statusTone === 'warn'
                          ? 'text-warn'
                          : row.statusTone === 'accent'
                            ? 'text-accent'
                            : 'text-ink-muted';

                    return (
                      <tr key={row.productId} className="hover:bg-surface-muted transition-colors">
                        <td className="px-5 py-3 max-w-[240px]">
                          <div className="font-label text-label-md text-ink truncate" title={row.productName}>
                            {row.productName}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-mono-sm tabular-nums whitespace-nowrap">
                          {row.currentStock === null ? (
                            <span className="text-ink-subtle">—</span>
                          ) : (
                            <span className={row.currentStock < 0 ? 'text-danger font-semibold' : 'text-ink'}>
                              {row.currentStock.toLocaleString('en-IN')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div
                              className="w-24 h-2 bg-rail rounded-[2px] relative shrink-0"
                              title={
                                days !== null
                                  ? `${days.toFixed(1).replace(/\.0$/, '')} days cover${leadTimeDays ? ` vs ${leadTimeDays}-day lead time` : ''}`
                                  : 'Days of cover unavailable'
                              }
                            >
                              {days !== null && barPct > 0 && (
                                <div className={`h-full rounded-[2px] ${barColor}`} style={{ width: `${barPct}%` }} />
                              )}
                              {leadMarkerPct !== null && (
                                <div
                                  className="absolute -top-0.5 -bottom-0.5 w-[1.5px] bg-ink"
                                  style={{ left: `${leadMarkerPct}%` }}
                                />
                              )}
                            </div>
                            <span className={`font-mono text-[12px] tabular-nums ${days !== null ? textColor : 'text-ink-subtle'}`}>
                              {days !== null ? `${Math.round(days)}d` : '—'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className={`font-label text-label-sm ${textColor}`}>{row.statusLabel}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-mono-sm text-ink font-medium tabular-nums whitespace-nowrap">
                          {row.orderQty !== null ? row.orderQty.toLocaleString('en-IN') : '—'}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-mono-sm tabular-nums whitespace-nowrap">
                          {row.estCost !== null ? (
                            <span className="text-ink" title={formatExactINR(row.estCost)}>
                              {formatExactINR(row.estCost)}
                            </span>
                          ) : row.hasMissingRate ? (
                            <span className="text-ink-subtle font-body text-[12px]">No rate</span>
                          ) : (
                            <span className="text-ink-subtle">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right 4 Cols: Next Recommended Action & Inventory Capital & Risk */}
        <div className="lg:col-span-4 flex flex-col gap-6 min-w-0">
          {/* Next Recommended Action */}
          <section className="bg-surface border border-line rounded-lg p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-ink-muted">Next Recommended Action</span>
              <h2 className="font-display text-section-title text-ink whitespace-nowrap">
                {reorder
                  ? reorder.products_requiring_reorder > 0
                    ? 'Review Draft Reorder Plan'
                    : 'Stock Levels Covered'
                  : 'Generate Reorder Plan'}
              </h2>
              <p className="font-body text-body-sm text-ink-muted">
                {reorder ? (
                  reorder.products_requiring_reorder > 0 ? (
                    <>
                      {reorder.products_requiring_reorder.toLocaleString('en-IN')} products need replenishment totaling{' '}
                      {reorder.total_recommended_quantity.toLocaleString('en-IN')} units (est.{' '}
                      {formatCompactINR(reorder.estimated_total_purchase_cost, 'Unavailable')}). Reviewing drafts does
                      not place supplier orders.
                    </>
                  ) : (
                    'No products currently fall below their calculated reorder point in this analysis run.'
                  )
                ) : (
                  'Run the risk and reorder engine to compute safety stock, reorder points, and draft order quantities.'
                )}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              {reorder ? (
                <button
                  type="button"
                  onClick={() => navigate('recommendations')}
                  className="btn-tactile w-full inline-flex items-center justify-center px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
                >
                  <span className="truncate">
                    {reorder.products_requiring_reorder > 0
                      ? `Open Recommendations (${formatCompactINR(reorder.estimated_total_purchase_cost, '—')})`
                      : 'Open Recommendations'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isRunningRisk}
                  onClick={() => void handleRunRiskAndReorder()}
                  className="btn-tactile w-full inline-flex items-center justify-center px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {isRunningRisk ? 'Calculating…' : 'Run Risk & Reorder Analysis'}
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('advisor')}
                className="btn-tactile w-full inline-flex items-center justify-center px-4 py-2 rounded-md bg-surface text-ink border border-line hover:bg-surface-muted font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Ask Stock Advisor
              </button>
            </div>
          </section>

          {/* Inventory Capital & Risk */}
          <section className="bg-surface border border-line rounded-lg divide-y divide-line">
            <header className="px-5 py-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-section-title text-ink whitespace-nowrap truncate">
                  Inventory Capital &amp; Risk
                </h2>
                <span
                  className="font-mono text-label-sm text-ink-muted tabular-nums shrink-0"
                  title={formatExactINR(summary.total_stock_value)}
                >
                  {formatCompactINR(summary.total_stock_value, '—')}
                </span>
              </div>

              {hasCapitalBar ? (
                <div className="flex flex-col gap-1.5">
                  <div className="w-full h-2 rounded-[2px] overflow-hidden flex bg-rail">
                    <div
                      className="h-full bg-warn"
                      style={{ width: `${excessBarPct}%` }}
                      title={`Excess stock value: ${formatExactINR(excessValue)} (${excessBarPct}%)`}
                    />
                    <div
                      className="h-full bg-accent"
                      style={{ width: `${remainingBarPct}%` }}
                      title={`Remaining stock value: ${formatExactINR(remainingStockValue)} (${remainingBarPct}%)`}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 font-body text-[12px] text-ink-muted tabular-nums">
                    <span>Excess: {formatCompactINR(excessValue, '—')}</span>
                    <span>Other stock: {formatCompactINR(remainingStockValue, '—')}</span>
                  </div>
                </div>
              ) : (
                <p className="font-body text-body-sm text-ink-muted">
                  Run risk analysis to view excess stock capital and risk counts.
                </p>
              )}
            </header>

            <div className="px-5 py-3.5 flex flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-label text-label-md text-ink">Critical stockout risk</span>
                <span className={`font-mono text-label-sm tabular-nums shrink-0 ${risk && risk.critical_stockout_products > 0 ? 'text-danger' : 'text-ink-subtle'}`}>
                  {risk ? `${risk.critical_stockout_products.toLocaleString('en-IN')} SKUs` : '—'}
                </span>
              </div>
              <p className="font-body text-body-sm text-ink-muted">
                {risk
                  ? `${risk.critical_cover_or_zero_products.toLocaleString('en-IN')} at zero or low cover · ${risk.high_risk_products.toLocaleString('en-IN')} high risk.`
                  : 'Available after risk analysis.'}
              </p>
            </div>

            <div className="px-5 py-3.5 flex flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-label text-label-md text-ink">Missing purchase rates</span>
                <span className="font-mono text-label-sm text-ink-muted tabular-nums shrink-0">
                  {reorder ? `${reorder.unpriced_reorder_items_count.toLocaleString('en-IN')} SKUs` : '—'}
                </span>
              </div>
              <p className="font-body text-body-sm text-ink-muted">
                {reorder
                  ? 'Items in the reorder queue without a recent supplier rate.'
                  : 'Available after reorder analysis.'}
              </p>
            </div>
          </section>
        </div>
      </div>

      {/* Supporting Chart: Sales Revenue & Purchase Value Trend */}
      <section className="bg-surface border border-line rounded-lg p-5 sm:p-6 flex flex-col gap-4 relative">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="font-display text-section-title text-ink whitespace-nowrap">
                Sales Revenue &amp; Purchase Value Trend
              </h2>
              {summary.sales_growth_pct !== null && (
                <span
                  className={`font-label text-label-sm tabular-nums whitespace-nowrap ${
                    summary.sales_growth_pct >= 0 ? 'text-ok' : 'text-danger'
                  }`}
                >
                  {summary.sales_growth_pct >= 0 ? '+' : ''}
                  {summary.sales_growth_pct.toFixed(1)}% vs prior period
                </span>
              )}
            </div>
            <p className="font-body text-body-sm text-ink-muted">
              {avgMonthlySales !== null && peakPoint
                ? `Sales averaged ${formatCompactINR(avgMonthlySales, '—')}/month, peaking in ${peakPoint.label} at ${formatCompactINR(peakPoint.sales_value, '—')}.`
                : 'Monthly sales and purchase totals from your processed uploads.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink whitespace-nowrap">
              <span className="w-3 h-0.5 bg-accent inline-block" />
              <span>Sales (₹)</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-ink-subtle inline-block" />
              <span>Purchases (₹)</span>
            </span>
            <button
              type="button"
              onClick={() => navigate('insights')}
              className="font-label text-label-md text-accent hover:underline inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <span>Full insights</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>
          </div>
        </header>

        {trendPoints.length === 0 ? (
          <div className="py-12 flex flex-col items-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted">
            <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
              show_chart
            </span>
            <div className="font-label text-label-md text-ink">No monthly trend data yet</div>
            <p className="font-body text-body-sm text-ink-muted max-w-sm">
              Upload sales and purchase history to display monthly revenue and procurement trends.
            </p>
          </div>
        ) : (
          <div className="w-full pt-1 overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full min-w-[560px] h-56 overflow-visible"
              role="img"
              aria-label="Monthly sales revenue and purchase value trend"
            >
              {[1, 0.66, 0.33, 0].map((ratio) => {
                const y = Math.round(padBottom - ratio * plotH);
                const labelVal = formatAxisINR(trendScaleMax * ratio);
                return (
                  <g key={ratio}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={svgW - padRight}
                      y2={y}
                      stroke={ratio === 0 ? '#CFCBC3' : '#E6E4DF'}
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      strokeWidth="1"
                    />
                    <text
                      x={padLeft - 10}
                      y={y + 4}
                      textAnchor="end"
                      fill="#71717A"
                      fontSize="11"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {labelVal}
                    </text>
                  </g>
                );
              })}

              {salesAreaPolygon && (
                <polygon points={salesAreaPolygon} fill="#F0FDFA" fillOpacity="0.9" />
              )}

              {trendPoints.length >= 2 && (
                <>
                  <polyline
                    points={purchPolyline}
                    fill="none"
                    stroke="#71717A"
                    strokeWidth="1.75"
                    strokeDasharray="5 4"
                    strokeLinejoin="round"
                  />
                  <polyline
                    points={salesPolyline}
                    fill="none"
                    stroke="#0F766E"
                    strokeWidth="2.25"
                    strokeLinejoin="round"
                  />
                </>
              )}

              {trendPoints.map((pt, idx) => {
                const isPeak = peakPoint && pt.month === peakPoint.month;
                const isHovered = hoveredTrendIdx === idx;
                return (
                  <g key={pt.month}>
                    {isHovered && (
                      <line
                        x1={pt.x}
                        y1={padTop}
                        x2={pt.x}
                        y2={padBottom}
                        stroke="#CFCBC3"
                        strokeDasharray="3 3"
                        strokeWidth="1"
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.salesY}
                      r={isPeak || isHovered ? 4.5 : 3.5}
                      fill={isPeak ? '#0F766E' : '#FFFFFF'}
                      stroke="#0F766E"
                      strokeWidth="2"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.purchY}
                      r={isHovered ? 3.5 : 2.5}
                      fill={isHovered ? '#71717A' : '#FFFFFF'}
                      stroke="#71717A"
                      strokeWidth="1.5"
                    />
                    {(isPeak || trendPoints.length <= 8) && (
                      <text
                        x={pt.x}
                        y={Math.max(14, pt.salesY - 12)}
                        textAnchor="middle"
                        fill={isPeak ? '#0F766E' : '#52525B'}
                        fontSize={isPeak ? '11.5' : '10.5'}
                        fontWeight={isPeak ? '600' : '400'}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {isPeak ? `Peak ${formatCompactINR(pt.sales_value, '')}` : formatCompactINR(pt.sales_value, '')}
                      </text>
                    )}
                    <text
                      x={pt.x}
                      y={204}
                      textAnchor="middle"
                      fill={isPeak || isHovered ? '#141417' : '#71717A'}
                      fontSize="11.5"
                      fontWeight={isPeak || isHovered ? '600' : '400'}
                      fontFamily="Public Sans, sans-serif"
                    >
                      {trendPoints.length > 8 ? pt.short_label : pt.label}
                    </text>
                    <rect
                      x={pt.x - hitWidth / 2}
                      y={padTop - 8}
                      width={hitWidth}
                      height={padBottom - padTop + 16}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={(e) => {
                        setHoveredTrendIdx(idx);
                        setChartTooltip({
                          title: pt.label,
                          subtitle: isPeak ? 'Peak month' : undefined,
                          x: e.clientX,
                          y: e.clientY,
                          rows: [
                            {
                              label: 'Sales',
                              value: formatExactINR(pt.sales_value, '—'),
                              dotColor: '#0F766E',
                              highlight: true,
                            },
                            {
                              label: 'Purchases',
                              value: formatExactINR(pt.purchase_value, '—'),
                              dotColor: '#71717A',
                            },
                            {
                              label: 'Units sold',
                              value: pt.sales_quantity.toLocaleString('en-IN'),
                            },
                          ],
                        });
                      }}
                      onMouseMove={(e) => {
                        setChartTooltip((prev) =>
                          prev ? { ...prev, x: e.clientX, y: e.clientY } : null,
                        );
                      }}
                      onMouseLeave={() => {
                        setHoveredTrendIdx(null);
                        setChartTooltip(null);
                      }}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      <ChartTooltip data={chartTooltip} />
    </div>
  );
};
