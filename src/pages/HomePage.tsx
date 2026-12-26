import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type LatestAnalyticsResponse,
  type ReorderLatestResponse,
  type ReorderRecommendationItem,
  type RiskLatestResponse,
  type StockoutRiskItem,
  getLatestAnalyticsApi,
  getLatestReorderRecommendationsApi,
  getLatestRiskSummaryApi,
  getMovementProductsApi,
  getReorderSummaryApi,
  getStockoutRisksApi,
  runAnalyticsApi,
  runReorderAnalysisApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartProductsModal } from '../components/ChartProductsModal';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { useCompass } from '../context/CompassContext';
import { formatAxisINR, formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

interface UrgentRunwayRow {
  productId: number;
  productName: string;
  currentStock: number;
  daysUntilStockout: number | null;
  statusLabel: string;
  statusTone: 'danger' | 'warn' | 'muted' | 'accent';
  orderQty: number;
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

type RevealMode = 'waiting' | 'animating' | 'done';

const HOME_CHART_SEEN_KEY = 'compass_home_chart_seen_v1';
const seenChartsFallback = new Set<string>();

function hasChartPlayedThisSession(key: string): boolean {
  if (seenChartsFallback.has(key)) return true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(HOME_CHART_SEEN_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(key);
  } catch {
    return false;
  }
}

function markChartPlayedThisSession(key: string): void {
  seenChartsFallback.add(key);
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(HOME_CHART_SEEN_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(list) ? list : [];
    if (!next.includes(key)) {
      next.push(key);
      window.sessionStorage.setItem(HOME_CHART_SEEN_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage write errors
  }
}

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function useChartReveal(key: string, isReady: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  const doneTimerRef = useRef<number | null>(null);
  const [mode, setMode] = useState<RevealMode>(() => {
    if (prefersReducedMotionNow() || hasChartPlayedThisSession(key)) return 'done';
    return 'waiting';
  });

  useEffect(() => {
    return () => {
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isReady || mode !== 'waiting') return;
    if (prefersReducedMotionNow() || hasChartPlayedThisSession(key)) {
      setMode('done');
      return;
    }
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      markChartPlayedThisSession(key);
      setMode('animating');
      doneTimerRef.current = window.setTimeout(() => setMode('done'), 1800);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.3);
        if (!hit) return;
        observer.disconnect();
        markChartPlayedThisSession(key);
        setMode('animating');
        if (doneTimerRef.current !== null) {
          window.clearTimeout(doneTimerRef.current);
        }
        doneTimerRef.current = window.setTimeout(() => {
          setMode('done');
          doneTimerRef.current = null;
        }, 1800);
      },
      { threshold: 0.3 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [key, isReady, mode]);

  return { ref, mode };
}

export const HomePage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    navigate,
    consumePendingScrollY,
    showToast,
  } = useCompass();

  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [reorderSummary, setReorderSummary] = useState<ReorderLatestResponse | null>(null);
  const [reorderItems, setReorderItems] = useState<ReorderRecommendationItem[]>([]);
  const [stockoutRows, setStockoutRows] = useState<StockoutRiskItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [isRunningRisk, setIsRunningRisk] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);
  const [hoveredMovementKey, setHoveredMovementKey] = useState<string | null>(null);
  const [chartTooltip, setChartTooltip] = useState<ChartTooltipData | null>(null);
  const [movementPopup, setMovementPopup] = useState<{
    movementKey: 'FAST_MOVING' | 'MEDIUM_MOVING' | 'SLOW_MOVING' | 'NON_MOVING';
    label: string;
    count: number;
    stockValue: number | null;
  } | null>(null);
  const [chartPeriod, setChartPeriod] = useState<'6m' | '12m' | 'all'>('6m');
  const [lineDrawNonce, setLineDrawNonce] = useState(0);

  const chartsReady = Boolean(analytics?.has_analysis && !loading);
  const salesReveal = useChartReveal('home-sales-chart', chartsReady);
  const topProductsReveal = useChartReveal('home-top-products', chartsReady);
  const runwayReveal = useChartReveal('home-runway-bars', chartsReady);
  const donutReveal = useChartReveal('home-movement-donut', chartsReady);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const allTrends = useMemo(() => analytics?.monthly_trends || [], [analytics]);
  const periodOptions = useMemo<{ value: '6m' | '12m' | 'all'; label: string }[]>(() => {
    const total = allTrends.length;
    const opts: { value: '6m' | '12m' | 'all'; label: string }[] = [];
    if (total > 6) opts.push({ value: '6m', label: '6M' });
    if (total > 12) opts.push({ value: '12m', label: '12M' });
    opts.push({
      value: 'all',
      label: total === 6 ? '6M' : total === 12 ? '12M' : 'All',
    });
    return opts;
  }, [allTrends.length]);

  useEffect(() => {
    if (allTrends.length > 0 && !periodOptions.some((o) => o.value === chartPeriod)) {
      setChartPeriod('all');
    }
  }, [allTrends.length, chartPeriod, periodOptions]);

  const loadHomeData = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setRiskSummary(null);
      setReorderSummary(null);
      setReorderItems([]);
      setStockoutRows([]);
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
        setStockoutRows([]);
        return;
      }

      const [riskSettled, reorderSumSettled, reorderItemsSettled, stockoutSettled] =
        await Promise.allSettled([
          getLatestRiskSummaryApi(latest.analysis_id),
          getReorderSummaryApi(latest.analysis_id),
          getLatestReorderRecommendationsApi({
            analysis_id: latest.analysis_id,
            needs_reorder: true,
            limit: 1000,
          }),
          getStockoutRisksApi({
            analysis_id: latest.analysis_id,
            limit: 1000,
          }),
        ]);

      setRiskSummary(riskSettled.status === 'fulfilled' ? riskSettled.value : null);
      setReorderSummary(reorderSumSettled.status === 'fulfilled' ? reorderSumSettled.value : null);
      setReorderItems(reorderItemsSettled.status === 'fulfilled' ? reorderItemsSettled.value.results || [] : []);
      setStockoutRows(stockoutSettled.status === 'fulfilled' ? stockoutSettled.value.results || [] : []);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load overview data.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadHomeData();
  }, [loadHomeData, uploadBatches]);

  useEffect(() => {
    if (loading || !analytics?.has_analysis) return;
    const savedY = consumePendingScrollY('home');
    if (savedY === null) return;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, analytics?.has_analysis, consumePendingScrollY]);

  const openProductDrawerLink = useCallback(
    (product: { productId: number; productName: string; unit?: string | null }, tabQuery?: string) => {
      try {
        window.sessionStorage.setItem(
          'compass_rec_drawer_hint',
          JSON.stringify({
            productId: product.productId,
            productName: product.productName,
            unit: product.unit ?? null,
          }),
        );
      } catch {
        // Ignore storage errors
      }
      const query = tabQuery
        ? `tab=${tabQuery}&product=${product.productId}`
        : `product=${product.productId}`;
      navigate('recommendations', query);
    },
    [navigate],
  );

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

  // Map backend days_until_stockout by product_id across all evaluated products
  const stockoutByProductId = useMemo(() => {
    const map = new Map<number, StockoutRiskItem>();
    stockoutRows.forEach((row) => map.set(row.product_id, row));
    return map;
  }, [stockoutRows]);

  // Urgent Top 5: strictly reorder items with current_stock >= 0, sorted by days of cover ascending
  const urgentData = useMemo(() => {
    const hasReorder = Boolean(reorderSummary?.has_reorder_analysis);
    if (!hasReorder) {
      return { hasReorder: false, rows: [] as UrgentRunwayRow[], totalEligible: 0 };
    }

    const eligible = reorderItems.filter(
      (item): item is ReorderRecommendationItem & { current_stock: number } =>
        item.needs_reorder && item.current_stock !== null && item.current_stock >= 0,
    );

    const sorted = [...eligible].sort((a, b) => {
      const aRisk = stockoutByProductId.get(a.product_id);
      const bRisk = stockoutByProductId.get(b.product_id);

      const pa = PRIORITY_RANK[(a.priority || aRisk?.risk_level || '').toUpperCase()] ?? 9;
      const pb = PRIORITY_RANK[(b.priority || bRisk?.risk_level || '').toUpperCase()] ?? 9;
      if (pa !== pb) return pa - pb;

      const daRaw = aRisk?.days_until_stockout;
      const dbRaw = bRisk?.days_until_stockout;
      const da =
        daRaw !== null && daRaw !== undefined && Number.isFinite(daRaw)
          ? daRaw
          : a.current_stock === 0
            ? 0
            : Number.POSITIVE_INFINITY;
      const db =
        dbRaw !== null && dbRaw !== undefined && Number.isFinite(dbRaw)
          ? dbRaw
          : b.current_stock === 0
            ? 0
            : Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;

      const qa = Number.isFinite(a.suggested_quantity) ? a.suggested_quantity : 0;
      const qb = Number.isFinite(b.suggested_quantity) ? b.suggested_quantity : 0;
      if (qb !== qa) return qb - qa;

      const aNoRate = a.estimated_cost === null;
      const bNoRate = b.estimated_cost === null;
      if (aNoRate !== bNoRate) return aNoRate ? 1 : -1;

      return a.product_name.localeCompare(b.product_name);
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
      hasReorder: true,
      rows,
      totalEligible: eligible.length,
    };
  }, [reorderItems, reorderSummary, stockoutByProductId]);

  // Top 5 selling products by sales value from existing analytics highlights
  const topSellingProducts = useMemo(() => {
    const raw = analytics?.highlights?.top_selling_by_value || [];
    return raw.filter((p) => p.sales_value > 0).slice(0, 5);
  }, [analytics]);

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
          <div className="lg:col-span-8 h-72 rounded-lg border border-line bg-surface-muted animate-pulse" />
          <div className="lg:col-span-4 h-72 rounded-lg border border-line bg-surface-muted animate-pulse" />
        </div>
        <div className="h-64 rounded-lg border border-line bg-surface-muted animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-44 rounded-lg border border-line bg-surface-muted animate-pulse" />
          <div className="h-44 rounded-lg border border-line bg-surface-muted animate-pulse" />
        </div>
      </section>
    );
  }

  // --- Empty state when no analysis exists ---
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

  const negativeStockCount = risk?.negative_stock_products ?? summary.negative_stock_count;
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

  // Product Movement donut breakdown from existing analytics summary
  const mov = summary.movement_breakdown;
  const movVals = summary.movement_values;
  const movementSegments: Array<{
    key: string;
    movementKey: 'FAST_MOVING' | 'MEDIUM_MOVING' | 'SLOW_MOVING' | 'NON_MOVING';
    label: string;
    count: number;
    stockValue: number | null;
    color: string;
  }> = [
    { key: 'fast', movementKey: 'FAST_MOVING', label: 'Fast', count: mov.FAST_MOVING, stockValue: movVals?.FAST_MOVING ?? null, color: '#0F766E' },
    { key: 'medium', movementKey: 'MEDIUM_MOVING', label: 'Medium', count: mov.MEDIUM_MOVING, stockValue: movVals?.MEDIUM_MOVING ?? null, color: '#2DD4BF' },
    { key: 'slow', movementKey: 'SLOW_MOVING', label: 'Low sales', count: mov.SLOW_MOVING, stockValue: movVals?.SLOW_MOVING ?? null, color: '#B45309' },
    { key: 'none', movementKey: 'NON_MOVING', label: 'No sales', count: mov.NON_MOVING, stockValue: movVals?.NON_MOVING ?? null, color: '#9CA3AF' },
  ];
  const movementTotal = movementSegments.reduce((sum, seg) => sum + seg.count, 0);
  const donutRadius = 86;
  const donutCircumference = 2 * Math.PI * donutRadius;
  let donutRunningOffset = 0;
  const movementArcs = movementSegments.map((seg) => {
    const sharePct = movementTotal > 0 ? (seg.count / movementTotal) * 100 : 0;
    const len = movementTotal > 0 ? (seg.count / movementTotal) * donutCircumference : 0;
    const arc = {
      ...seg,
      sharePct,
      len,
      offset: donutRunningOffset,
    };
    donutRunningOffset -= len;
    return arc;
  });

  const totalReorderCount = reorder?.products_requiring_reorder ?? urgentData.totalEligible;

  // Monthly Sales vs Purchases (bars for 6M; line chart for 12M and All)
  const trends =
    chartPeriod === '6m'
      ? allTrends.slice(-6)
      : chartPeriod === '12m'
        ? allTrends.slice(-12)
        : allTrends;
  const isLineMode = trends.length > 6;
  const selectedMonths = trends.length;
  const isFullHistory = selectedMonths > 0 && selectedMonths === allTrends.length;
  const periodShortLabel =
    selectedMonths > 0
      ? `${selectedMonths}M`
      : summary.sales_months_covered > 0
        ? `${summary.sales_months_covered}M`
        : null;
  const periodText =
    selectedMonths === 0
      ? null
      : isFullHistory && selectedMonths > 12
        ? `All ${selectedMonths} months`
        : selectedMonths === 1
          ? 'Last month'
          : `Last ${selectedMonths} months`;
  const periodSalesValue =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.sales_value || 0), 0)
      : summary.total_sales_value;
  const periodSalesQty =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.sales_quantity || 0), 0)
      : summary.total_sales_quantity;
  const periodPurchaseValue =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.purchase_value || 0), 0)
      : summary.total_purchase_value;
  const periodPurchaseQty =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.purchase_quantity || 0), 0)
      : summary.total_purchase_quantity;
  const showFullPeriodGrowth =
    isFullHistory &&
    selectedMonths === summary.sales_months_covered &&
    summary.sales_growth_pct !== null;

  const svgW = 720;
  const svgH = 248;
  const padLeft = 68;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 198;
  const plotW = svgW - padLeft - padRight;
  const plotH = padBottom - padTop;

  const maxTrendVal = Math.max(
    1,
    ...trends.map((m) => Math.max(m.sales_value || 0, m.purchase_value || 0)),
  );
  const trendScaleMax = maxTrendVal * 1.15;
  const groupSlotW = trends.length > 0 ? plotW / trends.length : plotW;
  const barW = Math.max(6, Math.min(26, Math.floor((groupSlotW - 14) / 2)));
  const barGap = 4;

  const barGroups = trends.map((m, i) => {
    const centerX = isLineMode
      ? trends.length === 1
        ? padLeft + plotW / 2
        : padLeft + (plotW / (trends.length - 1)) * i
      : padLeft + groupSlotW * i + groupSlotW / 2;
    const salesH = Math.max(0, Math.round(((m.sales_value || 0) / trendScaleMax) * plotH));
    const purchH = Math.max(0, Math.round(((m.purchase_value || 0) / trendScaleMax) * plotH));
    const salesX = Math.round(centerX - barGap / 2 - barW);
    const purchX = Math.round(centerX + barGap / 2);
    return {
      ...m,
      centerX,
      salesX,
      salesY: padBottom - salesH,
      salesH,
      purchX,
      purchY: padBottom - purchH,
      purchH,
    };
  });

  const salesLinePath = barGroups
    .map((g, i) => `${i === 0 ? 'M' : 'L'} ${g.centerX.toFixed(1)} ${g.salesY.toFixed(1)}`)
    .join(' ');
  const purchLinePath = barGroups
    .map((g, i) => `${i === 0 ? 'M' : 'L'} ${g.centerX.toFixed(1)} ${g.purchY.toFixed(1)}`)
    .join(' ');
  const maxLineLabels = 6;
  const lineLabelStep =
    barGroups.length > 1
      ? Math.max(2, Math.floor((barGroups.length - 1) / (maxLineLabels - 1)))
      : 1;
  const shouldShowXLabel = (idx: number): boolean => {
    if (!isLineMode) return true;
    const lastIdx = barGroups.length - 1;
    if (lastIdx <= 0) return true;
    if (idx === 0 || idx === lastIdx) return true;
    if (barGroups.length <= maxLineLabels) return true;
    return idx % lineLabelStep === 0 && lastIdx - idx >= Math.max(2, Math.ceil(lineLabelStep * 0.75));
  };

  const peakMonth =
    trends.length > 0
      ? trends.reduce((best, m) => (m.sales_value > best.sales_value ? m : best), trends[0])
      : null;

  const avgMonthlySales =
    trends.length > 0
      ? trends.reduce((acc, m) => acc + (m.sales_value || 0), 0) / trends.length
      : null;

  // Top 5 selling horizontal bars max value
  const maxTopSellingVal = Math.max(1, ...topSellingProducts.map((p) => p.sales_value));

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Header */}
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

      {/* 2. 4 KPI Cards */}
      <section
        aria-label="Key business metrics"
        className="animate-stagger-1 bg-surface border border-line rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line overflow-hidden"
      >
        <div
          role="link"
          tabIndex={0}
          onClick={() => navigate('insights', 'section=sales-vs-purchases')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('insights', 'section=sales-vs-purchases');
            }
          }}
          className="px-5 py-4 flex flex-col gap-1 cursor-pointer hover:bg-surface-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink/25"
          title={formatExactINR(periodSalesValue, '—')}
        >
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {periodShortLabel ? `Total Sales (${periodShortLabel})` : 'Total Sales'}
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <AnimatedNumber
              value={periodSalesValue}
              format={(n) => formatCompactINR(n, '—')}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
            {showFullPeriodGrowth && summary.sales_growth_pct !== null && (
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
            {formatQuantity(periodSalesQty, 'units')} sold
          </span>
        </div>

        <div
          role="link"
          tabIndex={0}
          onClick={() => navigate('insights', 'section=sales-vs-purchases')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('insights', 'section=sales-vs-purchases');
            }
          }}
          className="px-5 py-4 flex flex-col gap-1 cursor-pointer hover:bg-surface-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink/25"
          title={formatExactINR(periodPurchaseValue, '—')}
        >
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {periodShortLabel ? `Total Purchases (${periodShortLabel})` : 'Total Purchases'}
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <AnimatedNumber
              value={periodPurchaseValue}
              format={(n) => formatCompactINR(n, '—')}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(periodPurchaseQty, 'units')} received
          </span>
        </div>

        <div
          role="link"
          tabIndex={0}
          onClick={() => navigate('insights', 'section=stuck-stock')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('insights', 'section=stuck-stock');
            }
          }}
          className="px-5 py-4 flex flex-col gap-1 cursor-pointer hover:bg-surface-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink/25"
          title={formatExactINR(summary.total_stock_value, '—')}
        >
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

        <div
          role="link"
          tabIndex={0}
          onClick={() => navigate('recommendations', 'tab=to_order')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('recommendations', 'tab=to_order');
            }
          }}
          className="px-5 py-4 flex flex-col gap-1 cursor-pointer hover:bg-surface-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink/25"
        >
          <span className="font-label text-label-sm text-ink-muted leading-snug">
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
              <span className="animate-critical-pulse font-label text-label-sm text-danger tabular-nums whitespace-nowrap">
                {criticalCount.toLocaleString('en-IN')} critical
              </span>
            )}
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">{attentionSubline}</span>
        </div>
      </section>

      {/* 3. Two Charts Side by Side: Grouped Bars (wider) + Top 5 Selling Horizontal Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Wider Left Chart: Monthly Sales vs Purchases Grouped Bars */}
        <section
          ref={salesReveal.ref}
          role="link"
          tabIndex={0}
          onClick={() => navigate('insights', 'section=sales-vs-purchases')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate('insights', 'section=sales-vs-purchases');
            }
          }}
          className="animate-stagger-2 lg:col-span-8 bg-surface border border-line rounded-lg p-5 flex flex-col justify-between gap-4 min-w-0 cursor-pointer hover:border-line-strong transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/20"
        >
          <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <h2 className="font-display text-section-title text-ink truncate">
                  Monthly Sales vs Purchases{periodShortLabel ? ` (${periodShortLabel})` : ''}
                </h2>
                {showFullPeriodGrowth && summary.sales_growth_pct !== null && (
                  <span
                    className={`font-label text-label-sm tabular-nums whitespace-nowrap shrink-0 ${
                      summary.sales_growth_pct >= 0 ? 'text-ok' : 'text-danger'
                    }`}
                  >
                    {summary.sales_growth_pct >= 0 ? '+' : ''}
                    {summary.sales_growth_pct.toFixed(1)}%
                  </span>
                )}
              </div>
              <p
                className="font-body text-body-sm text-ink-muted truncate"
                title={
                  avgMonthlySales !== null && peakMonth
                    ? `${periodText ? `${periodText} · ` : ''}Avg ${formatExactINR(avgMonthlySales, '—')}/mo · Peak ${peakMonth.label} (${formatExactINR(peakMonth.sales_value, '—')})`
                    : undefined
                }
              >
                {avgMonthlySales !== null && peakMonth
                  ? `${periodText ? `${periodText} · ` : ''}Avg ${formatCompactINR(avgMonthlySales, '—')}/mo · Peak ${peakMonth.label} (${formatCompactINR(peakMonth.sales_value, '—')}).`
                  : 'Monthly sales and purchase totals from processed uploads.'}
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0 sm:pt-0.5">
              {periodOptions.length > 1 && (
                <div
                  role="group"
                  aria-label="Chart time period"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="inline-flex items-center rounded-md border border-line bg-surface-muted p-0.5 cursor-default shrink-0"
                >
                  {periodOptions.map((opt) => {
                    const active = chartPeriod === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={(e) => {
                          e.stopPropagation();
                          setHoveredTrendIdx(null);
                          setChartTooltip(null);
                          setChartPeriod(opt.value);
                          if (opt.value !== '6m' && opt.value !== chartPeriod && !prefersReducedMotionNow()) {
                            setLineDrawNonce((n) => n + 1);
                          }
                        }}
                        className={`w-9 py-0.5 rounded-[4px] font-label font-medium text-[12px] text-center transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-surface text-ink border border-line'
                            : 'text-ink-muted hover:text-ink border border-transparent'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <span className="hidden sm:inline-flex items-center gap-1.5 font-label text-label-sm text-ink whitespace-nowrap">
                <span className="w-3 inline-flex items-center justify-center shrink-0">
                  <span
                    className={
                      isLineMode
                        ? 'w-3 h-[2.5px] rounded-full bg-[#0F766E] inline-block'
                        : 'w-2.5 h-2.5 rounded-[2px] bg-[#0F766E] inline-block'
                    }
                  />
                </span>
                <span>Sales</span>
              </span>
              <span className="hidden sm:inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                <span className="w-3 inline-flex items-center justify-center shrink-0">
                  <span
                    className={
                      isLineMode
                        ? 'w-3 h-[2.5px] rounded-full bg-[#71717A] inline-block'
                        : 'w-2.5 h-2.5 rounded-[2px] bg-[#71717A] inline-block'
                    }
                  />
                </span>
                <span>Purchases</span>
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate('insights', 'section=sales-vs-purchases');
                }}
                className="font-label text-label-sm text-accent hover:underline inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Insights</span>
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  arrow_forward
                </span>
              </button>
            </div>
          </header>

          {barGroups.length === 0 ? (
            <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
              <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                bar_chart
              </span>
              <div className="font-label text-label-md text-ink">No monthly trend data yet</div>
              <p className="font-body text-body-sm text-ink-muted max-w-sm">
                Upload sales and purchase history to display monthly sales and purchase trends.
              </p>
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <svg
                key={`${chartPeriod}-${isLineMode ? `line-${lineDrawNonce}` : 'bar'}`}
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full min-w-[320px] sm:min-w-[420px] h-[248px] overflow-visible"
                role="img"
                aria-label={
                  isLineMode
                    ? 'Monthly sales versus purchases line chart'
                    : 'Monthly sales versus purchases grouped bar chart'
                }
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
                        x={padLeft - 8}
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

                {isLineMode && (
                  <>
                    <path
                      d={purchLinePath}
                      fill="none"
                      stroke="#71717A"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pathLength={1}
                      className={
                        salesReveal.mode === 'animating' || (salesReveal.mode === 'done' && lineDrawNonce > 0 && !prefersReducedMotionNow())
                          ? 'animate-draw-line-1200'
                          : ''
                      }
                      style={
                        salesReveal.mode === 'waiting'
                          ? { strokeDasharray: 1, strokeDashoffset: 1 }
                          : salesReveal.mode === 'animating' || (salesReveal.mode === 'done' && lineDrawNonce > 0 && !prefersReducedMotionNow())
                            ? { animationDelay: '90ms' }
                            : undefined
                      }
                    />
                    <path
                      d={salesLinePath}
                      fill="none"
                      stroke="#0F766E"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pathLength={1}
                      className={
                        salesReveal.mode === 'animating' || (salesReveal.mode === 'done' && lineDrawNonce > 0 && !prefersReducedMotionNow())
                          ? 'animate-draw-line-1200'
                          : ''
                      }
                      style={
                        salesReveal.mode === 'waiting'
                          ? { strokeDasharray: 1, strokeDashoffset: 1 }
                          : undefined
                      }
                    />
                  </>
                )}

                {barGroups.map((g, idx) => {
                  const isHovered = hoveredTrendIdx === idx;
                  const isPeak = peakMonth && g.month === peakMonth.month;
                  const showLabel = shouldShowXLabel(idx);
                  const barStaggerMs =
                    barGroups.length > 1
                      ? Math.min(36, Math.floor(190 / (barGroups.length - 1)))
                      : 0;
                  const hitX = isLineMode
                    ? idx === 0
                      ? padLeft
                      : (barGroups[idx - 1].centerX + g.centerX) / 2
                    : padLeft + groupSlotW * idx;
                  const hitEndX = isLineMode
                    ? idx === barGroups.length - 1
                      ? svgW - padRight
                      : (g.centerX + barGroups[idx + 1].centerX) / 2
                    : padLeft + groupSlotW * (idx + 1);
                  const hitW = Math.max(8, hitEndX - hitX);

                  return (
                    <g key={g.month}>
                      {!isLineMode && isHovered && (
                        <rect
                          x={padLeft + groupSlotW * idx + 2}
                          y={padTop - 4}
                          width={Math.max(10, groupSlotW - 4)}
                          height={plotH + 4}
                          rx="4"
                          fill="#F2F0EC"
                          fillOpacity="0.85"
                        />
                      )}
                      {isLineMode && isHovered && (
                        <line
                          x1={g.centerX}
                          y1={padTop}
                          x2={g.centerX}
                          y2={padBottom}
                          stroke="#CFCBC3"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                      )}
                      {!isLineMode && g.salesH > 0 && (
                        <rect
                          x={g.salesX}
                          y={g.salesY}
                          width={barW}
                          height={g.salesH}
                          rx="2"
                          fill="#0F766E"
                          className={`${
                            salesReveal.mode === 'animating' ? 'animate-bar-y-slow ' : ''
                          }transition-opacity duration-150`}
                          style={{
                            ...(salesReveal.mode === 'waiting'
                              ? {
                                  transform: 'scaleY(0)',
                                  transformOrigin: 'center bottom',
                                  transformBox: 'fill-box' as const,
                                }
                              : salesReveal.mode === 'animating'
                                ? { animationDelay: `${idx * barStaggerMs}ms` }
                                : {}),
                            opacity: hoveredTrendIdx === null || isHovered ? 1 : 0.72,
                          }}
                        />
                      )}
                      {!isLineMode && g.purchH > 0 && (
                        <rect
                          x={g.purchX}
                          y={g.purchY}
                          width={barW}
                          height={g.purchH}
                          rx="2"
                          fill="#71717A"
                          className={`${
                            salesReveal.mode === 'animating' ? 'animate-bar-y-slow ' : ''
                          }transition-opacity duration-150`}
                          style={{
                            ...(salesReveal.mode === 'waiting'
                              ? {
                                  transform: 'scaleY(0)',
                                  transformOrigin: 'center bottom',
                                  transformBox: 'fill-box' as const,
                                }
                              : salesReveal.mode === 'animating'
                                ? { animationDelay: `${idx * barStaggerMs + 35}ms` }
                                : {}),
                            opacity: hoveredTrendIdx === null || isHovered ? 1 : 0.72,
                          }}
                        />
                      )}
                      {isLineMode && isHovered && (
                        <>
                          <circle
                            cx={g.centerX}
                            cy={g.purchY}
                            r="4"
                            fill="#71717A"
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                          <circle
                            cx={g.centerX}
                            cy={g.salesY}
                            r="4.5"
                            fill="#0F766E"
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                        </>
                      )}
                      {showLabel && (
                        <text
                          x={g.centerX}
                          y={padBottom + 20}
                          textAnchor={
                            isLineMode && idx === 0
                              ? 'start'
                              : isLineMode && idx === barGroups.length - 1
                                ? 'end'
                                : 'middle'
                          }
                          fill={isPeak || isHovered ? '#141417' : '#71717A'}
                          fontSize="11.5"
                          fontWeight={isPeak || isHovered ? '600' : '400'}
                          fontFamily="Public Sans, sans-serif"
                        >
                          {g.label}
                        </text>
                      )}
                      <rect
                        x={hitX}
                        y={padTop - 4}
                        width={hitW}
                        height={padBottom - padTop + 28}
                        fill="transparent"
                        className="cursor-pointer"
                        onMouseEnter={(e) => {
                          setHoveredTrendIdx(idx);
                          setChartTooltip({
                            title: g.label,
                            subtitle: isPeak ? 'Peak sales month' : undefined,
                            x: e.clientX,
                            y: e.clientY,
                            rows: [
                              {
                                label: 'Sales',
                                value: formatExactINR(g.sales_value, '—'),
                                dotColor: '#0F766E',
                                highlight: true,
                              },
                              {
                                label: 'Purchases',
                                value: formatExactINR(g.purchase_value, '—'),
                                dotColor: '#71717A',
                              },
                              {
                                label: 'Units sold',
                                value: g.sales_quantity.toLocaleString('en-IN'),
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

        {/* Right Chart: Top 5 Selling Products (Horizontal Bars) */}
        <section
          ref={topProductsReveal.ref}
          className="animate-stagger-2 lg:col-span-4 bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0"
        >
          <header className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5 min-w-0">
              <h2 className="font-display text-section-title text-ink whitespace-nowrap">
                Top 5 Selling Products
              </h2>
              <p className="font-body text-body-sm text-ink-muted">Ranked by historical sales value</p>
            </div>
          </header>

          {topSellingProducts.length === 0 ? (
            <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
              <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
                leaderboard
              </span>
              <div className="font-label text-label-md text-ink">No product sales yet</div>
              <p className="font-body text-body-sm text-ink-muted">
                Top sellers appear once sales records are analyzed.
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-center gap-3.5">
              {topSellingProducts.map((product, index) => {
                const widthPct = Math.max(4, Math.round((product.sales_value / maxTopSellingVal) * 100));
                return (
                  <div
                    key={product.product_id}
                    role="link"
                    tabIndex={0}
                    onClick={() =>
                      openProductDrawerLink({
                        productId: product.product_id,
                        productName: product.product_name,
                        unit: product.unit ?? null,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProductDrawerLink({
                          productId: product.product_id,
                          productName: product.product_name,
                          unit: product.unit ?? null,
                        });
                      }
                    }}
                    className="flex flex-col gap-1.5 group cursor-pointer rounded-md px-1.5 -mx-1.5 py-1 -my-1 hover:bg-surface-muted/80 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/20"
                    onMouseEnter={(e) =>
                      setChartTooltip({
                        title: product.product_name,
                        subtitle: `#${index + 1} by sales value`,
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: 'Sales value',
                            value: formatExactINR(product.sales_value, '—'),
                            dotColor: '#0F766E',
                            highlight: true,
                          },
                          {
                            label: 'Qty sold',
                            value: formatQuantity(product.sales_quantity, product.unit || 'units'),
                          },
                        ],
                      })
                    }
                    onMouseMove={(e) => {
                      setChartTooltip((prev) =>
                        prev ? { ...prev, x: e.clientX, y: e.clientY } : null,
                      );
                    }}
                    onMouseLeave={() => setChartTooltip(null)}
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <span
                        className="font-label text-label-sm text-ink line-clamp-2 leading-snug break-words min-w-0"
                        title={product.product_name}
                      >
                        {product.product_name}
                      </span>
                      <span
                        className="font-mono text-[12px] text-ink tabular-nums whitespace-nowrap shrink-0"
                        title={formatExactINR(product.sales_value, '—')}
                      >
                        {formatCompactINR(product.sales_value, '—')}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-[2px] bg-rail overflow-hidden">
                      <div
                        className={`${
                          topProductsReveal.mode === 'animating' ? 'animate-bar-x-slow ' : ''
                        }h-full rounded-[2px] bg-[#0F766E]`}
                        style={{
                          width: `${widthPct}%`,
                          ...(topProductsReveal.mode === 'waiting'
                            ? { transform: 'scaleX(0)', transformOrigin: 'left center' }
                            : topProductsReveal.mode === 'animating'
                              ? { animationDelay: `${index * 60}ms` }
                              : {}),
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 4. Urgent Top 5 — Stock Runway Table (Full Width, current_stock >= 0 only, sorted by days of cover) */}
      <section
        ref={runwayReveal.ref}
        className="animate-stagger-3 w-full bg-surface border border-line rounded-lg overflow-hidden flex flex-col"
      >
        <header className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-line">
          <div className="flex flex-col gap-0.5 min-w-0">
            <h2 className="font-display text-section-title text-ink whitespace-nowrap">
              Urgent Top 5 — Stock Runway
            </h2>
            <p className="font-body text-body-sm text-ink-muted">
              Reorder items with non-negative stock, sorted by priority, days left, then order qty
              {leadTimeDays ? ` vs. ${leadTimeDays}-day supplier lead time marker (vertical line).` : '.'}
            </p>
          </div>
          {totalReorderCount > 0 && (
            <button
              type="button"
              onClick={() => navigate('recommendations', 'tab=to_order')}
              className="font-label text-label-md text-ink hover:text-accent hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>View all {totalReorderCount.toLocaleString('en-IN')}</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>
          )}
        </header>

        {urgentData.rows.length === 0 ? (
          <div className="px-5 py-10 flex flex-col items-center text-center gap-2.5">
            <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
              {urgentData.hasReorder ? 'check_circle' : 'assessment'}
            </span>
            <div className="font-label text-label-md text-ink">
              {urgentData.hasReorder
                ? 'No non-negative stock items currently require reorder'
                : 'Reorder analysis has not been run yet'}
            </div>
            <p className="font-body text-body-sm text-ink-muted max-w-md">
              {urgentData.hasReorder
                ? 'Products with negative stock are excluded here and can be reviewed on Recommendations.'
                : 'Run risk and reorder analysis to populate Stock Runway priorities.'}
            </p>
            {!urgentData.hasReorder && (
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
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-muted">
                  <th scope="col" className="px-5 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                    Product
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                  >
                    On Hand
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                    {leadTimeDays ? `Runway (${leadTimeDays}d lead)` : 'Runway'}
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                    Status
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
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
                {urgentData.rows.map((row, idx) => {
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
                    <tr
                      key={row.productId}
                      role="link"
                      tabIndex={0}
                      onClick={() =>
                        openProductDrawerLink(
                          {
                            productId: row.productId,
                            productName: row.productName,
                          },
                          'to_order',
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openProductDrawerLink(
                            {
                              productId: row.productId,
                              productName: row.productName,
                            },
                            'to_order',
                          );
                        }
                      }}
                      className="hover:bg-surface-muted transition-colors cursor-pointer focus:outline-none focus-visible:bg-surface-muted"
                    >
                      <td className="px-5 py-3">
                        <div className="font-label text-label-md text-ink" title={row.productName}>
                          {row.productName}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-mono-sm text-ink tabular-nums whitespace-nowrap">
                        {row.currentStock.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.currentStock === 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm border border-danger/20 bg-danger-soft text-danger font-label text-[11.5px] font-medium whitespace-nowrap">
                            Out of stock
                          </span>
                        ) : (
                          <div className="flex items-center gap-2.5">
                            <div
                              className="w-28 h-2 bg-rail rounded-[2px] relative shrink-0"
                              title={
                                days !== null
                                  ? `${days.toFixed(1).replace(/\.0$/, '')} days cover${leadTimeDays ? ` vs ${leadTimeDays}-day lead time` : ''}`
                                  : 'Days of cover unavailable'
                              }
                            >
                              {days !== null && barPct > 0 && (
                                <div
                                  className={`${
                                    runwayReveal.mode === 'animating' ? 'animate-bar-x-slow ' : ''
                                  }h-full rounded-[2px] ${barColor}`}
                                  style={{
                                    width: `${barPct}%`,
                                    ...(runwayReveal.mode === 'waiting'
                                      ? { transform: 'scaleX(0)', transformOrigin: 'left center' }
                                      : runwayReveal.mode === 'animating'
                                        ? { animationDelay: `${idx * 60}ms` }
                                        : {}),
                                  }}
                                />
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
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`font-label text-label-sm ${textColor} ${
                            row.statusLabel === 'Critical' ? 'animate-critical-pulse' : ''
                          }`}
                        >
                          {row.statusLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-mono-sm text-ink font-medium tabular-nums whitespace-nowrap">
                        {row.orderQty.toLocaleString('en-IN')}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-mono-sm tabular-nums whitespace-nowrap">
                        {row.estCost !== null ? (
                          <span className="text-ink" title={formatExactINR(row.estCost, '—')}>
                            {formatExactINR(row.estCost, '—')}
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

      {/* 5. Compact Next Recommended Action Strip & Full-Width Product Movement Below */}
      <div className="flex flex-col gap-6">
        {/* Next Recommended Action (compact full-width strip) */}
        <section className="animate-stagger-4 bg-surface border border-line rounded-lg px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0 flex-1 flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-label text-label-sm text-ink-muted">Next Recommended Action</span>
              {negativeStockCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigate('recommendations', 'tab=check_stock')}
                  className="font-body text-[12px] text-ink-muted hover:text-ink hover:underline transition-colors cursor-pointer"
                >
                  · {negativeStockCount.toLocaleString('en-IN')} stock entries need checking
                </button>
              )}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-x-3 gap-y-0.5 min-w-0">
              <h2 className="font-display text-section-title text-ink whitespace-nowrap shrink-0">
                {reorder
                  ? reorder.products_requiring_reorder > 0
                    ? 'Review Draft Reorder Plan'
                    : 'Stock Levels Covered'
                  : 'Generate Reorder Plan'}
              </h2>
              <p className="font-body text-body-sm text-ink-muted truncate">
                {reorder ? (
                  reorder.products_requiring_reorder > 0 ? (
                    <>
                      {reorder.products_requiring_reorder.toLocaleString('en-IN')} products to order ·{' '}
                      {reorder.total_recommended_quantity.toLocaleString('en-IN')} units (est.{' '}
                      <span title={formatExactINR(reorder.estimated_total_purchase_cost, 'Unavailable')}>
                        {formatCompactINR(reorder.estimated_total_purchase_cost, 'Unavailable')}
                      </span>
                      ) — drafts only.
                    </>
                  ) : (
                    'No products currently fall below their calculated reorder point.'
                  )
                ) : (
                  'Run the risk and reorder engine to compute safety stock and draft order quantities.'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
            {reorder ? (
              <button
                type="button"
                onClick={() => navigate('recommendations', 'tab=to_order')}
                className="btn-tactile inline-flex items-center justify-center px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
              >
                <span
                  title={
                    reorder.products_requiring_reorder > 0
                      ? formatExactINR(reorder.estimated_total_purchase_cost, '—')
                      : undefined
                  }
                >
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
                className="btn-tactile inline-flex items-center justify-center px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {isRunningRisk ? 'Calculating…' : 'Run Risk & Reorder Analysis'}
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('advisor')}
              className="btn-tactile inline-flex items-center justify-center px-4 py-2 rounded-md bg-surface text-ink border border-line hover:bg-surface-muted font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
            >
              Ask Stock Advisor
            </button>
          </div>
        </section>

        {/* Product Movement Donut (full width, balanced) */}
        <section
          ref={donutReveal.ref}
          className="animate-stagger-4 bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-3">
              <h2 className="font-display text-section-title text-ink whitespace-nowrap">Product Movement</h2>
              <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">
                Sales velocity across catalog
              </span>
            </div>
            {movementTotal > 0 && (
              <span className="font-label text-label-sm text-ink-subtle whitespace-nowrap">
                Click any slice or category to inspect products
              </span>
            )}
          </div>

          {movementTotal === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
              <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
                donut_large
              </span>
              <div className="font-label text-label-md text-ink">No movement data yet</div>
              <p className="font-body text-body-sm text-ink-muted">
                Movement classification appears once products are analyzed.
              </p>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row items-center gap-8 min-w-0">
              <div className="relative w-[200px] h-[200px] shrink-0 md:ml-2">
                <svg
                  viewBox="0 0 220 220"
                  className="w-full h-full -rotate-90"
                  role="img"
                  aria-label="Product movement breakdown donut chart"
                >
                  <defs>
                    <mask id="home-donut-draw-mask">
                      <circle
                        cx="110"
                        cy="110"
                        r={donutRadius}
                        fill="none"
                        stroke="#FFFFFF"
                        strokeWidth="40"
                        pathLength={1}
                        className={donutReveal.mode === 'animating' ? 'animate-draw-line-slow' : ''}
                        style={
                          donutReveal.mode === 'waiting'
                            ? { strokeDasharray: 1, strokeDashoffset: 1 }
                            : undefined
                        }
                      />
                    </mask>
                  </defs>
                  <circle cx="110" cy="110" r={donutRadius} fill="none" stroke="#F2F0EC" strokeWidth="34" />
                  <g mask="url(#home-donut-draw-mask)">
                    {movementArcs.map((arc) =>
                      arc.len > 0 ? (
                        <circle
                          key={arc.key}
                          cx="110"
                          cy="110"
                          r={donutRadius}
                          fill="none"
                          stroke={arc.color}
                          strokeWidth={hoveredMovementKey === arc.key ? 38 : 34}
                          strokeDasharray={`${arc.len} ${donutCircumference}`}
                          strokeDashoffset={arc.offset}
                          opacity={hoveredMovementKey === null || hoveredMovementKey === arc.key ? 1 : 0.45}
                          className="transition-all duration-150 cursor-pointer outline-none"
                          role="button"
                          tabIndex={0}
                          aria-label={`${arc.label}: ${arc.count.toLocaleString('en-IN')} products (${arc.sharePct.toFixed(1)}%). Click to view list.`}
                          onClick={() => {
                            setChartTooltip(null);
                            setMovementPopup({
                              movementKey: arc.movementKey,
                              label: arc.label,
                              count: arc.count,
                              stockValue: arc.stockValue,
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setChartTooltip(null);
                              setMovementPopup({
                                movementKey: arc.movementKey,
                                label: arc.label,
                                count: arc.count,
                                stockValue: arc.stockValue,
                              });
                            }
                          }}
                          onMouseEnter={(e) => {
                            setHoveredMovementKey(arc.key);
                            setChartTooltip({
                              title: arc.label,
                              subtitle: `${arc.sharePct.toFixed(1)}% of products · Click to view`,
                              x: e.clientX,
                              y: e.clientY,
                              rows: [
                                {
                                  label: 'Products',
                                  value: arc.count.toLocaleString('en-IN'),
                                  dotColor: arc.color,
                                  highlight: true,
                                },
                                ...(arc.stockValue !== null
                                  ? [
                                      {
                                        label: 'Stock value',
                                        value: formatCompactINR(arc.stockValue),
                                      },
                                    ]
                                  : []),
                              ],
                            });
                          }}
                          onMouseMove={(e) => {
                            setChartTooltip((prev) =>
                              prev ? { ...prev, x: e.clientX, y: e.clientY } : null,
                            );
                          }}
                          onMouseLeave={() => {
                            setHoveredMovementKey(null);
                            setChartTooltip(null);
                          }}
                        />
                      ) : null,
                    )}
                  </g>
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="font-mono text-[22px] font-semibold text-ink tabular-nums leading-tight">
                    {movementTotal.toLocaleString('en-IN')}
                  </span>
                  <span className="font-body text-[12.5px] text-ink-muted leading-tight">Total</span>
                </div>
              </div>

              <ul className="w-full flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {movementArcs.map((seg) => (
                  <li key={seg.key}>
                    <button
                      type="button"
                      disabled={seg.count === 0}
                      onClick={() => {
                        setChartTooltip(null);
                        setMovementPopup({
                          movementKey: seg.movementKey,
                          label: seg.label,
                          count: seg.count,
                          stockValue: seg.stockValue,
                        });
                      }}
                      onMouseEnter={(e) => {
                        setHoveredMovementKey(seg.key);
                        setChartTooltip({
                          title: seg.label,
                          subtitle: `${seg.sharePct.toFixed(1)}% of products · Click to view`,
                          x: e.clientX,
                          y: e.clientY,
                          rows: [
                            {
                              label: 'Products',
                              value: seg.count.toLocaleString('en-IN'),
                              dotColor: seg.color,
                              highlight: true,
                            },
                            ...(seg.stockValue !== null
                              ? [
                                  {
                                    label: 'Stock value',
                                    value: formatCompactINR(seg.stockValue),
                                  },
                                ]
                              : []),
                          ],
                        });
                      }}
                      onMouseMove={(e) => {
                        setChartTooltip((prev) =>
                          prev ? { ...prev, x: e.clientX, y: e.clientY } : null,
                        );
                      }}
                      onMouseLeave={() => {
                        setHoveredMovementKey(null);
                        setChartTooltip(null);
                      }}
                      className={`w-full text-left flex items-center justify-between gap-3 rounded-lg border px-4 py-3 transition-colors ${
                        seg.count === 0
                          ? 'opacity-50 cursor-not-allowed border-line bg-surface'
                          : hoveredMovementKey === seg.key
                            ? 'border-ink/25 bg-surface-muted cursor-pointer'
                            : 'border-line bg-surface hover:bg-surface-muted/60 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <div className="min-w-0">
                          <div className="font-label text-label-md text-ink truncate">{seg.label}</div>
                          <div className="font-body text-[12px] text-ink-muted tabular-nums">
                            {seg.sharePct.toFixed(1)}% of catalog
                            {seg.stockValue !== null ? ` · ${formatCompactINR(seg.stockValue)}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[15px] font-semibold text-ink tabular-nums">
                          {seg.count.toLocaleString('en-IN')}
                        </span>
                        <span className="material-symbols-outlined text-[16px] text-ink-subtle" aria-hidden="true">
                          chevron_right
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      <ChartProductsModal
        open={movementPopup !== null}
        title={movementPopup ? `Product Movement — ${movementPopup.label}` : ''}
        subtitle={
          summary.sales_start_date && summary.sales_end_date
            ? `Sales velocity across ${summary.sales_start_date} – ${summary.sales_end_date}`
            : undefined
        }
        expectedCount={movementPopup?.count}
        expectedValue={movementPopup?.stockValue ?? null}
        onClose={() => setMovementPopup(null)}
        fetchPage={({ search, page, pageSize }) =>
          getMovementProductsApi({
            movement: movementPopup!.movementKey,
            search,
            page,
            page_size: pageSize,
            analysis_id: analytics?.analysis_id ?? undefined,
          })
        }
      />

      <ChartTooltip data={chartTooltip} />
    </div>
  );
};
