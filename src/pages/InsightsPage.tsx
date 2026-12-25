import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  type LatestAnalyticsResponse,
  type ProductAnalyticsItem,
  type RiskLatestResponse,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getProductPerformanceApi,
  runAnalyticsApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { EditorialSelect, type EditorialSelectOption } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatAxisINR, formatQuantity } from '../utils/formatters';

type PeriodKey = '3m' | '6m' | '12m' | '24m' | 'all';

// Consistent palette from the existing repo
const SALES_TEAL = '#0F766E';
const SALES_TEAL_SOFT = '#CCFBF1';
const PURCHASE_GREY = '#9CA3AF';
const EXCESS_AMBER = '#D97706';
const SLOW_AMBER = '#B45309';
const DEAD_RED = '#B91C1C';
const GRID_LINE = '#E6E4DF';
const AXIS_INK = '#71717A';
const LABEL_INK = '#141417';

function formatWholeINR(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

function formatCompactUnits(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatMonthLabel(iso: string | null | undefined): string {
  if (!iso) return 'Next period';
  const match = /^(\d{4})-(\d{2})/.exec(iso.trim());
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, 1);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    }
  }
  const parsed = new Date(iso);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }
  return iso;
}

function truncateAxisLabel(value: string, maxLen = 26): string {
  const clean = (value || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  return reduced;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  dataKey?: string;
  color?: string;
  payload?: Record<string, unknown>;
}

interface MinimalTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
}

const DemandTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as
    | {
        fullLabel?: string;
        actualQty?: number | null;
        forecastQty?: number | null;
        isForecast?: boolean;
        totalProducts?: number;
        forecastProducts?: number;
      }
    | undefined;
  if (!row) return null;

  return (
    <div className="bg-surface border border-line rounded-md px-3.5 py-2.5 shadow-sm max-w-[260px]">
      <div className="font-label text-[12.5px] font-semibold text-ink mb-1">
        {row.fullLabel || ''}
      </div>
      {row.isForecast ? (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-4 font-mono text-[12.5px] text-ink tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-body text-ink-muted">
              <span
                className="w-2.5 h-2.5 rounded-[2px] border border-dashed inline-block shrink-0"
                style={{ backgroundColor: SALES_TEAL_SOFT, borderColor: SALES_TEAL }}
              />
              Forecast
            </span>
            <span className="font-semibold">
              {formatQuantity(Math.round(row.forecastQty ?? 0), 'units')}
            </span>
          </div>
          <div className="font-body text-[11.5px] text-ink-subtle pt-0.5">
            Based on past sales · {(row.forecastProducts ?? 0).toLocaleString('en-IN')} products
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-4 font-mono text-[12.5px] text-ink tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-body text-ink-muted">
              <span
                className="w-2.5 h-2.5 rounded-[2px] inline-block shrink-0"
                style={{ backgroundColor: SALES_TEAL }}
              />
              Actual sold
            </span>
            <span className="font-semibold">
              {formatQuantity(Math.round(row.actualQty ?? 0), 'units')}
            </span>
          </div>
          {(row.totalProducts ?? 0) > 0 && (
            <div className="font-body text-[11.5px] text-ink-subtle pt-0.5">
              All {(row.totalProducts ?? 0).toLocaleString('en-IN')} products
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const SalesPurchaseTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as
    | { fullLabel?: string; salesValue?: number; purchaseValue?: number }
    | undefined;
  if (!row) return null;
  const sales = row.salesValue ?? 0;
  const purchases = row.purchaseValue ?? 0;
  const diff = sales - purchases;

  return (
    <div className="bg-surface border border-line rounded-md px-3.5 py-2.5 shadow-sm min-w-[205px]">
      <div className="font-label text-[12.5px] font-semibold text-ink mb-1.5">
        {row.fullLabel || ''}
      </div>
      <div className="flex flex-col gap-1 font-mono text-[12px] tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 font-body text-ink-muted">
            <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: SALES_TEAL }} />
            Sales
          </span>
          <span className="text-ink font-semibold">{formatWholeINR(sales)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 font-body text-ink-muted">
            <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: PURCHASE_GREY }} />
            Purchases
          </span>
          <span className="text-ink">{formatWholeINR(purchases)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line pt-1 mt-0.5 text-ink-muted">
          <span className="font-body">Difference</span>
          <span className="text-ink">
            {diff >= 0 ? '+' : ''}
            {formatWholeINR(diff)}
          </span>
        </div>
      </div>
    </div>
  );
};

const TopProductsTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as
    | { name?: string; salesValue?: number; unitsSold?: number; unit?: string | null; sharePct?: number }
    | undefined;
  if (!row) return null;

  return (
    <div className="bg-surface border border-line rounded-md px-3.5 py-2.5 shadow-sm max-w-[280px]">
      <div className="font-label text-[12.5px] font-semibold text-ink mb-1.5 leading-snug">
        {row.name || ''}
      </div>
      <div className="flex flex-col gap-1 font-mono text-[12px] tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Sales</span>
          <span className="text-ink font-semibold">{formatWholeINR(row.salesValue)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Units sold</span>
          <span className="text-ink">{formatQuantity(row.unitsSold, row.unit || 'units')}</span>
        </div>
        {typeof row.sharePct === 'number' && Number.isFinite(row.sharePct) && row.sharePct > 0 && (
          <div className="flex items-center justify-between gap-4 text-ink-muted">
            <span className="font-body">Share of sales</span>
            <span>{row.sharePct.toFixed(1)}%</span>
          </div>
        )}
      </div>
    </div>
  );
};

const StuckStockTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as
    | { label?: string; value?: number; count?: number; color?: string }
    | undefined;
  if (!row) return null;

  return (
    <div className="bg-surface border border-line rounded-md px-3.5 py-2.5 shadow-sm min-w-[210px]">
      <div className="flex items-center gap-2 font-label text-[12.5px] font-semibold text-ink mb-1.5">
        <span
          className="w-2.5 h-2.5 rounded-[2px] inline-block shrink-0"
          style={{ backgroundColor: row.color || SLOW_AMBER }}
        />
        <span>{row.label || ''}</span>
      </div>
      <div className="flex flex-col gap-1 font-mono text-[12px] tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Stock value</span>
          <span className="text-ink font-semibold">{formatWholeINR(row.value)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Products</span>
          <span className="text-ink">{(row.count ?? 0).toLocaleString('en-IN')}</span>
        </div>
      </div>
      <div className="font-body text-[11px] text-ink-subtle pt-1.5 mt-1 border-t border-line">
        A product can appear in more than one group.
      </div>
    </div>
  );
};

const FlatEmptyChart: React.FC<{
  title: string;
  body: string;
  action?: React.ReactNode;
}> = ({ title, body, action }) => (
  <div className="w-full h-[260px] flex flex-col items-center justify-center text-center gap-2 bg-surface-muted border border-dashed border-line rounded-md px-6">
    <div className="font-label text-label-md text-ink">{title}</div>
    <p className="font-body text-body-sm text-ink-muted max-w-md">{body}</p>
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export const InsightsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    showToast,
    navigate,
  } = useCompass();

  const prefersReducedMotion = usePrefersReducedMotion();

  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [productsFallback, setProductsFallback] = useState<ProductAnalyticsItem[]>([]);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);

  const [loading, setLoading] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [runningRisk, setRunningRisk] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodKey>('all');

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadAnalytics = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setProductsFallback([]);
      setRiskSummary(null);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);
      if (!latest.has_analysis || !latest.analysis_id) {
        setProductsFallback([]);
        setRiskSummary(null);
        return;
      }

      const needsProductFallback =
        !latest.highlights?.top_selling_by_value || latest.highlights.top_selling_by_value.length === 0;

      const [riskSettled, prodSettled] = await Promise.allSettled([
        getLatestRiskSummaryApi(latest.analysis_id),
        needsProductFallback
          ? getProductPerformanceApi({ limit: 1000, analysis_id: latest.analysis_id })
          : Promise.resolve(null),
      ]);

      setRiskSummary(riskSettled.status === 'fulfilled' ? riskSettled.value : null);
      if (prodSettled.status === 'fulfilled' && prodSettled.value) {
        setProductsFallback(prodSettled.value.products || []);
      } else {
        setProductsFallback([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load insights right now.');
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
      const res = await runAnalyticsApi();
      if (res.analysis_id) {
        try {
          await runRiskAnalysisApi({ analysis_id: res.analysis_id });
        } catch {
          // Risk analysis can still be triggered from the Stuck stock section
        }
      }
      await refreshUploadBatches();
      await loadAnalytics();
      showToast('Insights updated from your latest data.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to recalculate analytics.');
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
      showToast('Stuck stock analysis updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run stock analysis.');
    } finally {
      setRunningRisk(false);
    }
  };

  const allTrends = useMemo(() => analytics?.monthly_trends || [], [analytics]);

  const periodOptions = useMemo<EditorialSelectOption[]>(() => {
    const total = allTrends.length;
    const opts: EditorialSelectOption[] = [];
    if (total > 3) opts.push({ value: '3m', label: 'Last 3 months' });
    if (total > 6) opts.push({ value: '6m', label: 'Last 6 months' });
    if (total > 12) opts.push({ value: '12m', label: 'Last 12 months' });
    if (total > 24) opts.push({ value: '24m', label: 'Last 24 months' });
    opts.push({ value: 'all', label: total > 0 ? `All ${total} months` : 'All months' });
    return opts;
  }, [allTrends.length]);

  useEffect(() => {
    if (!periodOptions.some((o) => o.value === period)) {
      setPeriod('all');
    }
  }, [period, periodOptions]);

  const periodTrends = useMemo(() => {
    if (period === '3m') return allTrends.slice(-3);
    if (period === '6m') return allTrends.slice(-6);
    if (period === '12m') return allTrends.slice(-12);
    if (period === '24m') return allTrends.slice(-24);
    return allTrends;
  }, [allTrends, period]);

  const summary = analytics?.summary ?? null;
  const fcOverview = analytics?.forecasting_overview ?? null;
  const risk = riskSummary?.has_risk_analysis ? riskSummary.summary ?? null : null;

  // --- Section 1: Demand forecast (separate forecast bar, never joined to all-product actuals) ---
  const forecastQtyRaw = fcOverview?.total_predicted_next_period_quantity;
  const hasForecast =
    typeof forecastQtyRaw === 'number' &&
    Number.isFinite(forecastQtyRaw) &&
    Boolean(fcOverview?.forecast_date);
  const forecastLabel = formatMonthLabel(fcOverview?.forecast_date);
  const forecastedProductCount = fcOverview?.products_forecasted ?? 0;

  const demandChartData = useMemo(() => {
    const useShort = periodTrends.length > 8;
    const rows: Array<{
      axisLabel: string;
      fullLabel: string;
      displayQty: number;
      actualQty: number | null;
      forecastQty: number | null;
      isForecast: boolean;
      totalProducts: number;
      forecastProducts: number;
    }> = periodTrends.map((m) => {
      const qty = m.sales_quantity || 0;
      return {
        axisLabel: useShort ? m.short_label : m.label,
        fullLabel: m.label,
        displayQty: qty,
        actualQty: qty,
        forecastQty: null,
        isForecast: false,
        totalProducts: summary?.unique_products ?? 0,
        forecastProducts: 0,
      };
    });

    if (hasForecast && typeof forecastQtyRaw === 'number') {
      const qty = Math.max(0, Math.round(forecastQtyRaw));
      rows.push({
        axisLabel: `${forecastLabel} (est.)`,
        fullLabel: `Forecast · ${forecastLabel}`,
        displayQty: qty,
        actualQty: null,
        forecastQty: qty,
        isForecast: true,
        totalProducts: summary?.unique_products ?? 0,
        forecastProducts: forecastedProductCount,
      });
    }
    return rows;
  }, [periodTrends, hasForecast, forecastQtyRaw, forecastLabel, forecastedProductCount, summary?.unique_products]);

  const demandHeadline = useMemo(() => {
    if (hasForecast && typeof forecastQtyRaw === 'number') {
      const qtyText = Math.round(forecastQtyRaw).toLocaleString('en-IN');
      const countText = forecastedProductCount.toLocaleString('en-IN');
      return `Forecast demand for ${forecastLabel} is ${qtyText} units across ${countText} products.`;
    }
    if (periodTrends.length > 0) {
      const totalUnits = periodTrends.reduce((s, m) => s + (m.sales_quantity || 0), 0);
      const avgUnits = Math.round(totalUnits / periodTrends.length);
      return `Monthly demand averaged ${avgUnits.toLocaleString('en-IN')} units over the last ${periodTrends.length} month${periodTrends.length === 1 ? '' : 's'}.`;
    }
    return 'No demand data available yet.';
  }, [hasForecast, forecastQtyRaw, forecastLabel, forecastedProductCount, periodTrends]);

  // --- Section 2: Sales vs Purchases ---
  const salesPurchaseData = useMemo(() => {
    const useShort = periodTrends.length > 8;
    return periodTrends.map((m) => ({
      axisLabel: useShort ? m.short_label : m.label,
      fullLabel: m.label,
      salesValue: m.sales_value || 0,
      purchaseValue: m.purchase_value || 0,
    }));
  }, [periodTrends]);

  const salesPurchaseHeadline = useMemo(() => {
    if (periodTrends.length === 0) {
      return 'No monthly sales or purchase history available yet.';
    }
    const salesTotal = periodTrends.reduce((s, m) => s + (m.sales_value || 0), 0);
    const purchTotal = periodTrends.reduce((s, m) => s + (m.purchase_value || 0), 0);
    const diff = salesTotal - purchTotal;
    const monthsText = `${periodTrends.length} month${periodTrends.length === 1 ? '' : 's'}`;
    if (Math.round(diff) === 0) {
      return `Sales matched purchases at ${formatWholeINR(salesTotal)} across ${monthsText}.`;
    }
    if (diff > 0) {
      return `Sales exceeded purchases by ${formatWholeINR(diff)} across ${monthsText}.`;
    }
    return `Purchases exceeded sales by ${formatWholeINR(Math.abs(diff))} across ${monthsText}.`;
  }, [periodTrends]);

  // --- Section 3: Top 10 products ---
  const top10ChartData = useMemo(() => {
    const source =
      analytics?.highlights?.top_selling_by_value && analytics.highlights.top_selling_by_value.length > 0
        ? analytics.highlights.top_selling_by_value
        : productsFallback;
    const totalSales = summary?.total_sales_value ?? 0;

    return [...source]
      .filter((p) => (p.sales_value || 0) > 0)
      .sort((a, b) => (b.sales_value || 0) - (a.sales_value || 0))
      .slice(0, 10)
      .map((p) => ({
        name: p.product_name,
        axisName: truncateAxisLabel(p.product_name, 26),
        salesValue: p.sales_value || 0,
        unitsSold: p.sales_quantity || 0,
        unit: p.unit,
        sharePct: totalSales > 0 ? ((p.sales_value || 0) / totalSales) * 100 : 0,
      }));
  }, [analytics?.highlights?.top_selling_by_value, productsFallback, summary?.total_sales_value]);

  const top10Headline = useMemo(() => {
    if (top10ChartData.length === 0) {
      return 'No product sales recorded yet.';
    }
    const topSum = top10ChartData.reduce((s, p) => s + p.salesValue, 0);
    const totalSales = summary?.total_sales_value ?? 0;
    const label = top10ChartData.length === 10 ? 'The top 10 products' : `The top ${top10ChartData.length} products`;
    if (totalSales > 0) {
      const pct = ((topSum / totalSales) * 100).toFixed(1);
      return `${label} brought in ${formatWholeINR(topSum)}, or ${pct}% of total sales.`;
    }
    return `${label} brought in ${formatWholeINR(topSum)} in sales.`;
  }, [top10ChartData, summary?.total_sales_value]);

  // --- Section 4: Stuck stock (overlapping buckets displayed separately, never summed together) ---
  const stuckStockData = useMemo(() => {
    if (!risk) return [];
    const diag = risk.overlapping_diagnostics;
    return [
      {
        key: 'excess',
        label: 'Excess stock',
        value: Math.max(0, diag.total_excess_value ?? 0),
        count: diag.excess_stock_products ?? 0,
        color: EXCESS_AMBER,
      },
      {
        key: 'slow',
        label: 'Slow-moving',
        value: Math.max(0, diag.slow_moving_stock_value ?? 0),
        count: diag.slow_moving_products ?? 0,
        color: SLOW_AMBER,
      },
      {
        key: 'dead',
        label: 'Dead stock',
        value: Math.max(0, diag.dead_stock_value ?? 0),
        count: diag.dead_stock_products ?? 0,
        color: DEAD_RED,
      },
    ];
  }, [risk]);

  const hasAnyStuckStock = stuckStockData.some((d) => d.value > 0 || d.count > 0);
  const hasStuckValue = stuckStockData.some((d) => d.value > 0);

  const stuckStockHeadline = useMemo(() => {
    if (!risk) {
      return 'Run stock analysis to measure excess, slow-moving, and dead stock.';
    }
    if (!hasAnyStuckStock) {
      return 'No excess, slow-moving, or dead stock was found.';
    }
    if (!hasStuckValue) {
      const largestByCount = [...stuckStockData].sort((a, b) => b.count - a.count)[0];
      return `${largestByCount.label} affects the most items (${largestByCount.count.toLocaleString('en-IN')} products); stock values are unavailable.`;
    }
    const largest = [...stuckStockData].sort((a, b) => b.value - a.value)[0];
    return `${largest.label} ties up the most capital at ${formatWholeINR(largest.value)} across ${largest.count.toLocaleString('en-IN')} products.`;
  }, [risk, hasAnyStuckStock, hasStuckValue, stuckStockData]);

  const chartAnimActive = !prefersReducedMotion;
  const updatedLabel = formatShortDate(analytics?.completed_at || analytics?.created_at);

  // --- Signed-out state ---
  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <div className="flex flex-col gap-10">
        <header className="flex items-center justify-between border-b border-line pb-5">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
        </header>
        <div className="py-16 flex flex-col items-center text-center gap-3">
          <h2 className="font-display text-section-title text-ink">Sign in to view insights</h2>
          <p className="font-body text-body-md text-ink-muted max-w-md">
            Sign in to explore demand forecasts, sales vs purchases, top products, and stuck stock from your uploaded files.
          </p>
          <button
            type="button"
            onClick={() => navigate('login')}
            className="btn-tactile mt-2 px-5 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  // --- Initial loading skeleton ---
  if (loading && !analytics) {
    return (
      <div aria-busy="true" aria-label="Loading insights" className="flex flex-col gap-14">
        <div className="flex items-center justify-between border-b border-line pb-5">
          <div className="h-7 w-36 rounded bg-rail animate-pulse" />
          <div className="flex gap-2.5">
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
          </div>
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-5 pt-2">
            <div className="h-7 w-3/4 max-w-xl rounded bg-rail animate-pulse" />
            <div className="h-[340px] w-full rounded bg-surface-muted border border-line animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  // --- Empty state when no analysis exists ---
  if (!analytics?.has_analysis || !summary) {
    return (
      <div className="flex flex-col gap-10">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
          <div className="flex items-center gap-2.5 shrink-0">
            {hasProcessedBatches && (
              <button
                type="button"
                disabled={runningAnalysis}
                onClick={() => void handleRunAnalytics()}
                className="btn-tactile px-4 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {runningAnalysis ? 'Running…' : 'Run Analysis'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 whitespace-nowrap cursor-pointer"
            >
              Import Data
            </button>
          </div>
        </header>

        {errorMsg && (
          <div className="border-b border-danger/30 bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {errorMsg}
          </div>
        )}

        <div className="py-16 flex flex-col items-center text-center gap-3">
          <h2 className="font-display text-section-title text-ink">
            {hasProcessedBatches ? 'Your uploaded files are ready to analyze' : 'Import data to unlock insights'}
          </h2>
          <p className="font-body text-body-md text-ink-muted max-w-lg">
            {hasProcessedBatches
              ? 'Run analysis to generate demand forecasts, sales vs purchases, top products, and stuck stock insights.'
              : 'Upload your sales, purchase, and stock files to see real findings from your inventory data.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col min-w-0 ${prefersReducedMotion ? '' : 'animate-page-enter'}`}>
      {/* Top Page Header (single-line title + working controls, zero tabs) */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
        <div className="flex items-baseline gap-3 min-w-0">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
          {updatedLabel && (
            <span className="font-body text-body-sm text-ink-subtle whitespace-nowrap hidden sm:inline">
              Updated {updatedLabel}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {periodOptions.length > 1 && (
            <EditorialSelect
              ariaLabel="Time period"
              icon="calendar_today"
              size="sm"
              value={period}
              onChange={(v) => setPeriod(v as PeriodKey)}
              options={periodOptions}
              className="min-w-[144px]"
            />
          )}
          <button
            type="button"
            disabled={runningAnalysis}
            onClick={() => void handleRunAnalytics()}
            className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            <span>{runningAnalysis ? 'Recalculating…' : 'Recalculate'}</span>
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              upload_file
            </span>
            <span>Import Data</span>
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="mt-6 flex items-center justify-between gap-3 bg-danger-soft border border-danger/20 rounded-md px-4 py-3 font-body text-body-sm text-danger">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="font-label text-label-sm underline whitespace-nowrap cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* 1. Demand forecast */}
      <section className="py-12 flex flex-col gap-7 min-w-0">
        <div className="flex flex-col gap-1.5 max-w-3xl">
          <span className="font-label text-label-sm text-ink-subtle">Demand forecast</span>
          <h2 className="font-display text-[22px] leading-[29px] tracking-[-0.02em] font-semibold text-ink [text-wrap:balance]">
            {demandHeadline}
          </h2>
          <p className="font-body text-body-sm text-ink-muted">Based on past sales</p>
        </div>

        {demandChartData.length === 0 ? (
          <FlatEmptyChart
            title="No demand history yet"
            body="Upload sales records and run analysis to see monthly units sold and upcoming demand."
          />
        ) : (
          <div className="w-full h-[360px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={demandChartData}
                margin={{ top: 12, right: 20, left: 4, bottom: 8 }}
                barCategoryGap="24%"
              >
                <CartesianGrid vertical={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  dataKey="axisLabel"
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tick={{ fill: AXIS_INK, fontSize: 12, fontFamily: 'Public Sans, sans-serif' }}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatCompactUnits(v)}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' }}
                  width={54}
                />
                <Tooltip
                  cursor={{ fill: '#F2F0EC', opacity: 0.55 }}
                  content={<DemandTooltip />}
                />
                <Bar
                  dataKey="displayQty"
                  name="Units"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={48}
                  isAnimationActive={chartAnimActive}
                  animationDuration={650}
                  animationEasing="ease-out"
                >
                  {demandChartData.map((entry, idx) => (
                    <Cell
                      key={`${entry.axisLabel}-${idx}`}
                      fill={entry.isForecast ? SALES_TEAL_SOFT : SALES_TEAL}
                      stroke={entry.isForecast ? SALES_TEAL : undefined}
                      strokeWidth={entry.isForecast ? 1.5 : 0}
                      strokeDasharray={entry.isForecast ? '4 3' : undefined}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 2. Sales vs Purchases */}
      <section className="py-12 border-t border-line flex flex-col gap-7 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5 max-w-3xl">
            <span className="font-label text-label-sm text-ink-subtle">Sales vs Purchases</span>
            <h2 className="font-display text-[22px] leading-[29px] tracking-[-0.02em] font-semibold text-ink [text-wrap:balance]">
              {salesPurchaseHeadline}
            </h2>
          </div>
          {salesPurchaseData.length > 0 && (
            <div className="flex items-center gap-5 shrink-0 pb-0.5">
              <span className="inline-flex items-center gap-2 font-label text-label-sm text-ink whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: SALES_TEAL }} />
                Sales
              </span>
              <span className="inline-flex items-center gap-2 font-label text-label-sm text-ink-muted whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: PURCHASE_GREY }} />
                Purchases
              </span>
            </div>
          )}
        </div>

        {salesPurchaseData.length === 0 ? (
          <FlatEmptyChart
            title="No monthly sales or purchases yet"
            body="Upload sales and purchase history to compare monthly revenue against spending."
          />
        ) : (
          <div className="w-full h-[360px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={salesPurchaseData}
                margin={{ top: 12, right: 20, left: 8, bottom: 8 }}
                barGap={4}
                barCategoryGap="24%"
              >
                <CartesianGrid vertical={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  dataKey="axisLabel"
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tick={{ fill: AXIS_INK, fontSize: 12, fontFamily: 'Public Sans, sans-serif' }}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatAxisINR(v)}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' }}
                  width={68}
                />
                <Tooltip
                  cursor={{ fill: '#F2F0EC', opacity: 0.55 }}
                  content={<SalesPurchaseTooltip />}
                />
                <Bar
                  dataKey="salesValue"
                  name="Sales"
                  fill={SALES_TEAL}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={32}
                  isAnimationActive={chartAnimActive}
                  animationDuration={650}
                  animationEasing="ease-out"
                />
                <Bar
                  dataKey="purchaseValue"
                  name="Purchases"
                  fill={PURCHASE_GREY}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={32}
                  isAnimationActive={chartAnimActive}
                  animationDuration={650}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 3. Top 10 products */}
      <section className="py-12 border-t border-line flex flex-col gap-7 min-w-0">
        <div className="flex flex-col gap-1.5 max-w-3xl">
          <span className="font-label text-label-sm text-ink-subtle">Top 10 products</span>
          <h2 className="font-display text-[22px] leading-[29px] tracking-[-0.02em] font-semibold text-ink [text-wrap:balance]">
            {top10Headline}
          </h2>
        </div>

        {top10ChartData.length === 0 ? (
          <FlatEmptyChart
            title="No top products yet"
            body="Upload sales transactions and run analysis to rank your highest-selling products."
          />
        ) : (
          <div className="w-full min-w-0">
            <ResponsiveContainer
              width="100%"
              height={Math.max(280, top10ChartData.length * 44 + 40)}
              minWidth={0}
            >
              <BarChart
                data={top10ChartData}
                layout="vertical"
                margin={{ top: 4, right: 28, left: 8, bottom: 8 }}
                barCategoryGap="24%"
              >
                <CartesianGrid horizontal={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tickFormatter={(v: number) => formatAxisINR(v)}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  type="category"
                  dataKey="axisName"
                  axisLine={false}
                  tickLine={false}
                  width={200}
                  tick={{ fill: LABEL_INK, fontSize: 12.5, fontFamily: 'Public Sans, sans-serif' }}
                />
                <Tooltip
                  cursor={{ fill: '#F2F0EC', opacity: 0.55 }}
                  content={<TopProductsTooltip />}
                />
                <Bar
                  dataKey="salesValue"
                  name="Sales"
                  fill={SALES_TEAL}
                  radius={[0, 3, 3, 0]}
                  barSize={24}
                  isAnimationActive={chartAnimActive}
                  animationDuration={650}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 4. Stuck stock */}
      <section className="py-12 pb-16 border-t border-line flex flex-col gap-7 min-w-0">
        <div className="flex flex-col gap-1.5 max-w-3xl">
          <span className="font-label text-label-sm text-ink-subtle">Stuck stock</span>
          <h2 className="font-display text-[22px] leading-[29px] tracking-[-0.02em] font-semibold text-ink [text-wrap:balance]">
            {stuckStockHeadline}
          </h2>
        </div>

        {!risk ? (
          <FlatEmptyChart
            title="Stock analysis has not been run yet"
            body="Run stock analysis to see how much capital sits in excess, slow-moving, and dead stock."
            action={
              <button
                type="button"
                disabled={runningRisk}
                onClick={() => void handleRunRiskAnalysis()}
                className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {runningRisk ? 'Running…' : 'Run Stock Analysis'}
              </button>
            }
          />
        ) : !hasAnyStuckStock ? (
          <FlatEmptyChart
            title="No stuck stock flagged"
            body="None of your evaluated products are currently marked as excess, slow-moving, or dead stock."
          />
        ) : (
          <div className="w-full h-[320px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={stuckStockData}
                layout="vertical"
                margin={{ top: 8, right: 32, left: 8, bottom: 8 }}
                barCategoryGap="30%"
              >
                <CartesianGrid horizontal={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tickFormatter={(v: number) => (hasStuckValue ? formatAxisINR(v) : `${Math.round(v)}`)}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  width={130}
                  tick={{ fill: LABEL_INK, fontSize: 13, fontFamily: 'Public Sans, sans-serif' }}
                />
                <Tooltip
                  cursor={{ fill: '#F2F0EC', opacity: 0.55 }}
                  content={<StuckStockTooltip />}
                />
                <Bar
                  dataKey={hasStuckValue ? 'value' : 'count'}
                  name={hasStuckValue ? 'Stock value' : 'Products'}
                  radius={[0, 3, 3, 0]}
                  barSize={40}
                  isAnimationActive={chartAnimActive}
                  animationDuration={650}
                  animationEasing="ease-out"
                >
                  {stuckStockData.map((entry) => (
                    <Cell key={entry.key} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
  );
};
