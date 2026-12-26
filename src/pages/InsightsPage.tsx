import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  type LatestAnalyticsResponse,
  type ProductAnalyticsItem,
  type ReorderLatestResponse,
  type RiskLatestResponse,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getProductPerformanceApi,
  getReorderSummaryApi,
  runAnalyticsApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect, type EditorialSelectOption } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatAxisINR, formatCompactINR, formatQuantity } from '../utils/formatters';

type PeriodKey = '6m' | '12m' | 'all';

// Consistent palette matching HomePage
const SALES_TEAL = '#0F766E';
const SALES_TEAL_SOFT = '#CCFBF1';
const PURCHASE_GREY = '#9CA3AF';
const EXCESS_AMBER = '#D97706';
const DEAD_RED = '#B91C1C';
const GRID_LINE = '#E6E4DF';
const AXIS_INK = '#71717A';
const LABEL_INK = '#141417';

const TEAL_DOT = { r: 3, fill: '#FFFFFF', stroke: SALES_TEAL, strokeWidth: 1.5 };
const TEAL_ACTIVE_DOT = { r: 4.5, fill: SALES_TEAL, stroke: '#FFFFFF', strokeWidth: 1.5 };
const GREY_DOT = { r: 3, fill: '#FFFFFF', stroke: PURCHASE_GREY, strokeWidth: 1.5 };
const GREY_ACTIVE_DOT = { r: 4.5, fill: PURCHASE_GREY, stroke: '#FFFFFF', strokeWidth: 1.5 };
const DEMAND_TOOLTIP_CURSOR = { stroke: '#CFCBC3', strokeDasharray: '3 3', strokeWidth: 1 };
const BAR_TOOLTIP_CURSOR = { fill: '#F2F0EC', opacity: 0.55 };

interface PointLabelProps {
  x?: string | number;
  y?: string | number;
  value?: string | number | boolean | null;
  index?: number;
}

function formatWholeINR(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

function parseIsoUtcMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Date.UTC(y, m - 1, d);
}

function diffUtcDays(laterIso: string, earlierIso: string): number | null {
  const laterMs = parseIsoUtcMs(laterIso);
  const earlierMs = parseIsoUtcMs(earlierIso);
  if (laterMs === null || earlierMs === null) return null;
  return Math.floor((laterMs - earlierMs) / 86_400_000);
}

const MOVEMENT_CLASSES = ['FAST_MOVING', 'MEDIUM_MOVING', 'SLOW_MOVING', 'NON_MOVING'] as const;

interface StockAgingBucket {
  key: 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus';
  label: string;
  value: number;
  count: number;
  missingValueCount: number;
  neverSoldCount: number;
  color: string;
}

function niceRoundStep(span: number): number {
  if (span <= 0) return 10_000;
  const raw = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  if (norm <= 1) return mag;
  if (norm <= 2) return 2 * mag;
  if (norm <= 5) return 5 * mag;
  return 10 * mag;
}

function computeNearMinDomain(values: number[]): {
  domain: [number, number | 'auto'];
  startsAt: number | null;
} {
  const positives = values.filter((v) => Number.isFinite(v) && v > 0);
  if (positives.length === 0) {
    return { domain: [0, 'auto'], startsAt: null };
  }
  const minVal = Math.min(...positives);
  const maxVal = Math.max(...positives);
  const hasZero = values.some((v) => v === 0);
  if (hasZero || maxVal <= minVal) {
    return { domain: [0, 'auto'], startsAt: null };
  }
  const span = maxVal - minVal;
  // Only zoom the axis if the lowest value is meaningfully above zero
  if (minVal < maxVal * 0.25) {
    return { domain: [0, 'auto'], startsAt: null };
  }
  const step = niceRoundStep(Math.max(span, maxVal * 0.15));
  const rawMin = minVal - Math.max(span * 0.3, step * 0.5);
  const floorMin = Math.max(0, Math.floor(rawMin / step) * step);
  const ceilMax = Math.ceil((maxVal + Math.max(span * 0.2, step * 0.35)) / step) * step;
  return {
    domain: [floorMin, ceilMax],
    startsAt: floorMin > 0 ? floorMin : null,
  };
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
}

const DemandTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as
    | {
        fullLabel?: string;
        actualQty?: number | null;
        activeProducts?: number;
      }
    | undefined;
  if (!row) return null;

  return (
    <div className="bg-surface border border-line rounded-md px-3 py-2 shadow-sm max-w-[260px]">
      <div className="font-label text-[12px] font-semibold text-ink mb-1">{row.fullLabel || ''}</div>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-4 font-mono text-[12px] text-ink tabular-nums">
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
        {(row.activeProducts ?? 0) > 0 && (
          <div className="font-body text-[11px] text-ink-subtle pt-0.5">
            {(row.activeProducts ?? 0).toLocaleString('en-IN')} products with sales
          </div>
        )}
      </div>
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
    <div className="bg-surface border border-line rounded-md px-3 py-2 shadow-sm min-w-[200px]">
      <div className="font-label text-[12px] font-semibold text-ink mb-1">{row.fullLabel || ''}</div>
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

const StuckStockTooltip: React.FC<MinimalTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as Partial<StockAgingBucket> | undefined;
  if (!row) return null;

  const missingVal = row.missingValueCount ?? 0;
  const neverSold = row.neverSoldCount ?? 0;

  return (
    <div className="bg-surface border border-line rounded-md px-3 py-2 shadow-sm min-w-[215px]">
      <div className="flex items-center gap-2 font-label text-[12px] font-semibold text-ink mb-1">
        <span
          className="w-2.5 h-2.5 rounded-[2px] inline-block shrink-0"
          style={{ backgroundColor: row.color || PURCHASE_GREY }}
        />
        <span>{row.label || ''} since last sale</span>
      </div>
      <div className="flex flex-col gap-1 font-mono text-[12px] tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Stock value</span>
          <span className="text-ink font-semibold">
            {missingVal > 0 && missingVal === (row.count ?? 0) ? '—' : formatWholeINR(row.value)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-body text-ink-muted">Products</span>
          <span className="text-ink">{(row.count ?? 0).toLocaleString('en-IN')}</span>
        </div>
      </div>
      {(missingVal > 0 || neverSold > 0) && (
        <div className="font-body text-[11px] text-ink-subtle pt-1 mt-1 border-t border-line flex flex-col gap-0.5">
          {neverSold > 0 && (
            <span>{neverSold.toLocaleString('en-IN')} with zero sales across full history</span>
          )}
          {missingVal > 0 && (
            <span>{missingVal.toLocaleString('en-IN')} missing stock valuation</span>
          )}
        </div>
      )}
    </div>
  );
};

const CardEmptyState: React.FC<{
  icon: string;
  title: string;
  body: string;
  heightClass?: string;
  action?: React.ReactNode;
}> = ({ icon, title, body, heightClass = 'h-[240px]', action }) => (
  <div
    className={`w-full ${heightClass} flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6`}
  >
    <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
      {icon}
    </span>
    <div className="font-label text-label-md text-ink">{title}</div>
    <p className="font-body text-body-sm text-ink-muted max-w-sm">{body}</p>
    {action}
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
  const [productsTruncated, setProductsTruncated] = useState(false);
  const [productsLoadFailed, setProductsLoadFailed] = useState(false);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [reorderSummary, setReorderSummary] = useState<ReorderLatestResponse | null>(null);

  const [loading, setLoading] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [runningRisk, setRunningRisk] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodKey>('6m');
  const [showAllTop, setShowAllTop] = useState(false);
  const [chartTooltip, setChartTooltip] = useState<ChartTooltipData | null>(null);
  const [allowLoadAnimation, setAllowLoadAnimation] = useState(() => !prefersReducedMotion);
  const hasLockedAnimationRef = useRef(false);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadAnalytics = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setProductsFallback([]);
      setProductsTruncated(false);
      setProductsLoadFailed(false);
      setRiskSummary(null);
      setReorderSummary(null);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);
      if (!latest.has_analysis || !latest.analysis_id) {
        setProductsFallback([]);
        setProductsTruncated(false);
        setProductsLoadFailed(false);
        setRiskSummary(null);
        setReorderSummary(null);
        return;
      }

      const analysisId = latest.analysis_id;
      const [riskSettled, reorderSettled, ...movementSettled] = await Promise.allSettled([
        getLatestRiskSummaryApi(analysisId),
        getReorderSummaryApi(analysisId),
        ...MOVEMENT_CLASSES.map((movement) =>
          getProductPerformanceApi({ movement, limit: 1000, analysis_id: analysisId }),
        ),
      ]);

      setRiskSummary(riskSettled.status === 'fulfilled' ? riskSettled.value : null);
      setReorderSummary(reorderSettled.status === 'fulfilled' ? reorderSettled.value : null);

      const byId = new Map<number, ProductAnalyticsItem>();
      let anyTruncated = false;
      let anyFailed = false;
      for (const settled of movementSettled) {
        if (settled.status !== 'fulfilled') {
          anyFailed = true;
          continue;
        }
        const payload = settled.value;
        const rows = payload.products || [];
        if (typeof payload.total === 'number' && payload.total > rows.length) {
          anyTruncated = true;
        }
        for (const item of rows) {
          if (!byId.has(item.product_id)) {
            byId.set(item.product_id, item);
          }
        }
      }
      setProductsFallback(Array.from(byId.values()));
      setProductsTruncated(anyTruncated);
      setProductsLoadFailed(anyFailed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load insights.');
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
          // Risk analysis can still be triggered from the Stuck stock card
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
    if (total > 6) opts.push({ value: '6m', label: 'Last 6 months' });
    if (total > 12) opts.push({ value: '12m', label: 'Last 12 months' });
    opts.push({
      value: 'all',
      label:
        total === 6
          ? 'Last 6 months'
          : total === 12
            ? 'Last 12 months'
            : total > 0
              ? `All ${total} months`
              : 'All months',
    });
    return opts;
  }, [allTrends.length]);

  useEffect(() => {
    if (allTrends.length > 0 && !periodOptions.some((o) => o.value === period)) {
      setPeriod('all');
    }
  }, [allTrends.length, period, periodOptions]);

  const periodTrends = useMemo(() => {
    if (period === '6m') return allTrends.slice(-6);
    if (period === '12m') return allTrends.slice(-12);
    return allTrends;
  }, [allTrends, period]);

  const summary = analytics?.summary ?? null;
  const fcOverview = analytics?.forecasting_overview ?? null;
  const risk = riskSummary?.has_risk_analysis ? riskSummary.summary ?? null : null;
  const reorder = reorderSummary?.has_reorder_analysis ? reorderSummary.summary ?? null : null;
  const reorderCount = reorder?.products_requiring_reorder ?? null;

  // --- Summary strip metrics (matched to selected chart period) ---
  const periodMonths = periodTrends.length;
  const isFullPeriod = periodMonths > 0 && periodMonths === allTrends.length;
  const periodLabelText =
    periodMonths === 0
      ? null
      : isFullPeriod && periodMonths > 12
        ? `all ${periodMonths} months`
        : periodMonths === 1
          ? 'last month'
          : `last ${periodMonths} months`;
  const xAxisTickInterval: number | 'preserveEnd' =
    periodMonths > 12 ? Math.max(1, Math.ceil(periodMonths / 8) - 1) : 'preserveEnd';

  const periodSalesUnits = useMemo(
    () => periodTrends.reduce((s, m) => s + (m.sales_quantity || 0), 0),
    [periodTrends],
  );
  const periodPurchaseUnits = useMemo(
    () => periodTrends.reduce((s, m) => s + (m.purchase_quantity || 0), 0),
    [periodTrends],
  );

  // --- 1. Demand forecast (actuals cover ALL products; forecast covers only forecasted SKUs, so kept separate) ---
  const forecastQtyRaw = fcOverview?.total_predicted_next_period_quantity;
  const hasForecast =
    typeof forecastQtyRaw === 'number' &&
    Number.isFinite(forecastQtyRaw) &&
    Boolean(fcOverview?.forecast_date);
  const forecastLabel = formatMonthLabel(fcOverview?.forecast_date);
  const forecastedProductCount = fcOverview?.products_forecasted ?? 0;

  const demandChartData = useMemo(() => {
    const useShort = periodTrends.length > 8;
    return periodTrends.map((m) => ({
      axisLabel: useShort ? m.short_label : m.label,
      fullLabel: m.label,
      actualQty: Math.round(m.sales_quantity || 0),
      activeProducts: m.active_products ?? 0,
    }));
  }, [periodTrends]);

  const lastDemandIdx = demandChartData.length - 1;
  const renderDemandEndLabel = useCallback(
    (props: PointLabelProps) => {
      const { x, y, value, index } = props;
      if (
        value === null ||
        value === undefined ||
        typeof value === 'boolean' ||
        value === '' ||
        typeof index !== 'number'
      ) {
        return <g />;
      }
      if (index < lastDemandIdx - 1) {
        return <g />;
      }
      const numX = Number(x);
      const numY = Number(y);
      const numVal = Number(value);
      if (!Number.isFinite(numX) || !Number.isFinite(numY) || !Number.isFinite(numVal)) {
        return <g />;
      }
      const isLast = index === lastDemandIdx;
      return (
        <text
          x={numX}
          y={numY - 10}
          textAnchor={isLast ? 'end' : 'middle'}
          dx={isLast ? 8 : 0}
          fill={LABEL_INK}
          fontSize={11}
          fontWeight={600}
          fontFamily="JetBrains Mono, monospace"
        >
          {Math.round(numVal).toLocaleString('en-IN')}
        </text>
      );
    },
    [lastDemandIdx],
  );

  const demandFinding = useMemo(() => {
    if (periodTrends.length > 0) {
      const totalUnits = periodTrends.reduce((s, m) => s + (m.sales_quantity || 0), 0);
      const avgUnits = Math.round(totalUnits / periodTrends.length);
      const windowTag = periodLabelText ? ` (${periodLabelText})` : '';
      if (periodTrends.length === allTrends.length) {
        const sellingCount = summary?.active_products ?? 0;
        return `Actual sales averaged ${avgUnits.toLocaleString('en-IN')} units/mo across ${sellingCount.toLocaleString('en-IN')} products${windowTag}`;
      }
      if (periodTrends.length === 1) {
        const sellingCount = periodTrends[0].active_products ?? 0;
        return `Actual sales totaled ${avgUnits.toLocaleString('en-IN')} units across ${sellingCount.toLocaleString('en-IN')} products${windowTag}`;
      }
      const avgSelling = Math.round(
        periodTrends.reduce((s, m) => s + (m.active_products || 0), 0) / periodTrends.length,
      );
      return `Actual sales averaged ${avgUnits.toLocaleString('en-IN')} units/mo (avg ${avgSelling.toLocaleString('en-IN')} selling products/mo)${windowTag}`;
    }
    if (hasForecast && typeof forecastQtyRaw === 'number') {
      return `Forecast: ${Math.round(forecastQtyRaw).toLocaleString('en-IN')} units for ${forecastLabel}`;
    }
    return 'No demand data available yet';
  }, [periodTrends, allTrends.length, periodLabelText, summary?.active_products, hasForecast, forecastQtyRaw, forecastLabel]);

  // --- 2. Sales vs Purchases ---
  const salesPurchaseData = useMemo(() => {
    const useShort = periodTrends.length > 8;
    return periodTrends.map((m) => ({
      axisLabel: useShort ? m.short_label : m.label,
      fullLabel: m.label,
      salesValue: m.sales_value || 0,
      purchaseValue: m.purchase_value || 0,
    }));
  }, [periodTrends]);

  const salesPurchScale = useMemo(
    () =>
      computeNearMinDomain(
        salesPurchaseData.flatMap((d) => [d.salesValue, d.purchaseValue]),
      ),
    [salesPurchaseData],
  );

  const salesPurchaseFinding = useMemo(() => {
    if (periodTrends.length === 0) {
      return 'No monthly sales or purchase data yet';
    }
    const salesTotal = periodTrends.reduce((s, m) => s + (m.sales_value || 0), 0);
    const purchTotal = periodTrends.reduce((s, m) => s + (m.purchase_value || 0), 0);
    const maxTotal = Math.max(salesTotal, purchTotal);
    const monthsText =
      periodLabelText ?? `${periodTrends.length} month${periodTrends.length === 1 ? '' : 's'}`;
    if (maxTotal <= 0) {
      return `No sales or purchase value recorded (${monthsText})`;
    }
    const diff = salesTotal - purchTotal;
    const pctDiff = Math.abs(diff) / maxTotal;
    if (pctDiff <= 0.02) {
      return `Sales and purchases were about equal (${monthsText})`;
    }
    if (diff > 0) {
      return `Sales exceeded purchases by ${formatWholeINR(diff)} (${monthsText})`;
    }
    return `Purchases exceeded sales by ${formatWholeINR(Math.abs(diff))} (${monthsText})`;
  }, [periodTrends, periodLabelText]);

  // --- 3. Top 10 products ---
  const top10Products = useMemo(() => {
    const source =
      analytics?.highlights?.top_selling_by_value && analytics.highlights.top_selling_by_value.length > 0
        ? analytics.highlights.top_selling_by_value
        : productsFallback;
    return [...source]
      .filter((p) => (p.sales_value || 0) > 0)
      .sort((a, b) => (b.sales_value || 0) - (a.sales_value || 0))
      .slice(0, 10);
  }, [analytics?.highlights?.top_selling_by_value, productsFallback]);

  const visibleTopProducts = useMemo(
    () => (showAllTop ? top10Products : top10Products.slice(0, 5)),
    [showAllTop, top10Products],
  );
  const maxTopSellingVal = useMemo(
    () => Math.max(1, ...top10Products.map((p) => p.sales_value || 0)),
    [top10Products],
  );

  const top10Finding = useMemo(() => {
    if (top10Products.length === 0) {
      return 'No product sales recorded yet';
    }
    const topSum = top10Products.reduce((s, p) => s + (p.sales_value || 0), 0);
    const totalSales = summary?.total_sales_value ?? 0;
    const label = top10Products.length === 10 ? 'Top 10 products' : `Top ${top10Products.length} products`;
    if (totalSales > 0) {
      const pct = ((topSum / totalSales) * 100).toFixed(1);
      return `${label} drove ${pct}% of sales (${formatWholeINR(topSum)})`;
    }
    return `${label} generated ${formatWholeINR(topSum)}`;
  }, [top10Products, summary?.total_sales_value]);

  // --- 4. Stuck stock: positive stock value by days since last sale (mutually exclusive buckets) ---
  const stockAsOfDate =
    riskSummary?.as_of_date || summary?.stock_snapshot_date || summary?.sales_end_date || null;

  const stockAging = useMemo(() => {
    const buckets: StockAgingBucket[] = [
      {
        key: 'd0_30',
        label: '0-30 days',
        value: 0,
        count: 0,
        missingValueCount: 0,
        neverSoldCount: 0,
        color: PURCHASE_GREY,
      },
      {
        key: 'd31_60',
        label: '31-60 days',
        value: 0,
        count: 0,
        missingValueCount: 0,
        neverSoldCount: 0,
        color: PURCHASE_GREY,
      },
      {
        key: 'd61_90',
        label: '61-90 days',
        value: 0,
        count: 0,
        missingValueCount: 0,
        neverSoldCount: 0,
        color: EXCESS_AMBER,
      },
      {
        key: 'd90_plus',
        label: '90+ days',
        value: 0,
        count: 0,
        missingValueCount: 0,
        neverSoldCount: 0,
        color: DEAD_RED,
      },
    ];

    if (!stockAsOfDate || productsFallback.length === 0 || productsTruncated || productsLoadFailed) {
      return {
        buckets,
        totalProducts: 0,
        totalMissingValue: 0,
        unknownAgeCount: 0,
        hasAnyValue: false,
      };
    }

    const historyDays = summary?.sales_start_date
      ? diffUtcDays(stockAsOfDate, summary.sales_start_date)
      : null;
    let totalProducts = 0;
    let totalMissingValue = 0;
    let unknownAgeCount = 0;

    for (const p of productsFallback) {
      // Ignore zero, negative, or missing stock
      if (typeof p.current_stock !== 'number' || !Number.isFinite(p.current_stock) || p.current_stock <= 0) {
        continue;
      }

      let bucketIdx: number | null = null;
      let isNeverSold = false;
      if (p.last_sale_date) {
        const rawDays = diffUtcDays(stockAsOfDate, p.last_sale_date);
        if (rawDays !== null) {
          const days = Math.max(0, rawDays);
          if (days <= 30) bucketIdx = 0;
          else if (days <= 60) bucketIdx = 1;
          else if (days <= 90) bucketIdx = 2;
          else bucketIdx = 3;
        }
      } else if (historyDays !== null && historyDays > 90) {
        bucketIdx = 3;
        isNeverSold = true;
      }

      if (bucketIdx === null) {
        unknownAgeCount += 1;
        continue;
      }

      const bucket = buckets[bucketIdx];
      bucket.count += 1;
      totalProducts += 1;
      if (isNeverSold) {
        bucket.neverSoldCount += 1;
      }

      if (typeof p.stock_value === 'number' && Number.isFinite(p.stock_value)) {
        bucket.value += Math.max(0, p.stock_value);
      } else {
        bucket.missingValueCount += 1;
        totalMissingValue += 1;
      }
    }

    return {
      buckets,
      totalProducts,
      totalMissingValue,
      unknownAgeCount,
      hasAnyValue: buckets.some((b) => b.value > 0),
    };
  }, [stockAsOfDate, productsFallback, productsTruncated, productsLoadFailed, summary?.sales_start_date]);

  const stuckStockData = stockAging.buckets;
  const hasAnyStuckStock = stockAging.totalProducts > 0;
  const hasStuckValue = stockAging.hasAnyValue;
  const bucket90Plus = stuckStockData[3];

  const stuckStockFinding = useMemo(() => {
    if (!stockAsOfDate || productsFallback.length === 0) {
      return 'No stock aging data available yet';
    }
    if (productsTruncated || productsLoadFailed) {
      return 'Unable to load all products for stock aging';
    }
    if (!hasAnyStuckStock) {
      return 'No positive stock with sale-date history found';
    }
    if (bucket90Plus.value > 0) {
      return `${formatWholeINR(bucket90Plus.value)} has not sold for 90+ days`;
    }
    if (bucket90Plus.count > 0 && bucket90Plus.missingValueCount === bucket90Plus.count) {
      return `${bucket90Plus.count.toLocaleString('en-IN')} products haven't sold for 90+ days (value missing)`;
    }
    return 'No stock older than 90 days without a sale';
  }, [
    stockAsOfDate,
    productsFallback.length,
    productsTruncated,
    productsLoadFailed,
    hasAnyStuckStock,
    bucket90Plus,
  ]);

  const renderStuckColumnLabel = useCallback(
    (props: PointLabelProps & { width?: string | number }) => {
      const { x, y, width, index } = props;
      if (typeof index !== 'number') return <g />;
      const row = stuckStockData[index];
      if (!row) return <g />;
      const numX = Number(x);
      const numY = Number(y);
      const numW = Number(width);
      if (!Number.isFinite(numX) || !Number.isFinite(numY) || !Number.isFinite(numW)) {
        return <g />;
      }
      const cx = numX + numW / 2;
      const valueText =
        row.count > 0 && row.missingValueCount === row.count
          ? '—'
          : hasStuckValue
            ? formatCompactINR(row.value, '₹0')
            : '₹0';
      const countText = `${row.count.toLocaleString('en-IN')} ${row.count === 1 ? 'product' : 'products'}`;
      return (
        <g>
          <text
            x={cx}
            y={numY - 20}
            textAnchor="middle"
            fill={LABEL_INK}
            fontSize={11.5}
            fontWeight={600}
            fontFamily="JetBrains Mono, monospace"
          >
            {valueText}
          </text>
          <text
            x={cx}
            y={numY - 6}
            textAnchor="middle"
            fill={AXIS_INK}
            fontSize={11}
            fontFamily="Public Sans, sans-serif"
          >
            {countText}
          </text>
        </g>
      );
    },
    [stuckStockData, hasStuckValue],
  );

  // Action line data helpers
  const periodSalesTotal = useMemo(
    () => periodTrends.reduce((s, m) => s + (m.sales_value || 0), 0),
    [periodTrends],
  );
  const periodPurchTotal = useMemo(
    () => periodTrends.reduce((s, m) => s + (m.purchase_value || 0), 0),
    [periodTrends],
  );
  const excessCount = risk?.overlapping_diagnostics.excess_stock_products ?? 0;
  const slowCount = risk?.overlapping_diagnostics.slow_moving_products ?? 0;

  useEffect(() => {
    if (prefersReducedMotion) {
      setAllowLoadAnimation(false);
      hasLockedAnimationRef.current = true;
      return;
    }
    if (!analytics?.has_analysis || hasLockedAnimationRef.current) return;
    const timer = window.setTimeout(() => {
      setAllowLoadAnimation(false);
      hasLockedAnimationRef.current = true;
    }, 850);
    return () => window.clearTimeout(timer);
  }, [analytics?.has_analysis, prefersReducedMotion]);

  const chartAnimActive = allowLoadAnimation && !prefersReducedMotion;
  const updatedLabel = formatShortDate(analytics?.completed_at || analytics?.created_at);
  const dateRangeLabel =
    summary?.sales_start_date && summary?.sales_end_date
      ? `${summary.sales_start_date} – ${summary.sales_end_date}`
      : null;

  // --- Signed-out state ---
  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <section className="flex flex-col gap-4">
        <header className="flex items-center justify-between border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
        </header>
        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[32px] text-ink-subtle" aria-hidden="true">
            lock
          </span>
          <h2 className="font-display text-section-title text-ink">Sign in to view insights</h2>
          <p className="font-body text-body-md text-ink-muted max-w-md">
            Connect to your account to explore demand forecasts, sales vs purchases, top products, and stuck stock from your uploaded data.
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
      <section aria-busy="true" aria-label="Loading insights" className="flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-baseline gap-3">
            <div className="h-7 w-32 rounded bg-rail animate-pulse" />
            <div className="h-4 w-44 rounded bg-rail/80 animate-pulse hidden sm:block" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
          </div>
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`bg-surface border border-line rounded-lg p-5 animate-pulse ${
              i === 3 ? 'h-56' : 'h-72'
            }`}
          />
        ))}
      </section>
    );
  }

  // --- Empty state when no analysis exists ---
  if (!analytics?.has_analysis || !summary) {
    return (
      <section className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex flex-wrap items-baseline gap-3 min-w-0">
            <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
            <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">No analysis run yet</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasProcessedBatches && (
              <button
                type="button"
                disabled={runningAnalysis}
                onClick={() => void handleRunAnalytics()}
                className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  play_arrow
                </span>
                <span>{runningAnalysis ? 'Running…' : 'Run Analysis'}</span>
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

        {errorMsg && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center justify-between gap-3 font-body text-body-sm text-danger">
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

        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[36px] text-ink-subtle" aria-hidden="true">
            insights
          </span>
          <h2 className="font-display text-section-title text-ink">
            {hasProcessedBatches ? 'Your uploaded data is ready to analyze' : 'Import inventory data to unlock insights'}
          </h2>
          <p className="font-body text-body-md text-ink-muted max-w-lg">
            {hasProcessedBatches
              ? 'Run analytics to generate demand forecasts, sales vs purchases, top products, and stuck stock charts.'
              : 'Upload your sales, purchase, and stock snapshot files to see real findings from your processed data.'}
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className={`flex flex-col gap-4 min-w-0 ${prefersReducedMotion ? '' : 'animate-page-enter'}`}>
      {/* Header matching HomePage exactly */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Insights</h1>
          <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">
            {[dateRangeLabel, `${summary.active_products.toLocaleString('en-IN')} active SKUs`]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {updatedLabel && (
            <span className="font-body text-body-sm text-ink-subtle hidden md:inline whitespace-nowrap">
              Updated {updatedLabel}
            </span>
          )}
          {periodOptions.length > 1 && (
            <EditorialSelect
              ariaLabel="Time period"
              icon="calendar_today"
              size="sm"
              value={period}
              onChange={(v) => setPeriod(v as PeriodKey)}
              options={periodOptions}
              className="min-w-[140px]"
            />
          )}
          <button
            type="button"
            disabled={runningAnalysis}
            onClick={() => void handleRunAnalytics()}
            className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            <span>{runningAnalysis ? 'Recalculating…' : 'Recalculate'}</span>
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
      {errorMsg && (
        <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center justify-between gap-3 font-body text-body-sm text-danger">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[17px] shrink-0" aria-hidden="true">
              error
            </span>
            <span className="truncate">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="font-label text-label-sm underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Summary strip below header (matching Home KPI strip style exactly) */}
      <section
        aria-label="Insights summary metrics"
        className="bg-surface border border-line rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <div className="px-5 py-4 flex flex-col gap-1" title={formatWholeINR(periodSalesTotal)}>
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {periodMonths > 0
              ? isFullPeriod && periodMonths > 12
                ? `All ${periodMonths}M Sales`
                : `${periodMonths}-month Sales`
              : 'Sales'}
          </span>
          <AnimatedNumber
            value={periodSalesTotal}
            format={(n) => formatCompactINR(n, '—')}
            className="font-mono text-kpi text-ink tabular-nums tracking-tight"
          />
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(periodSalesUnits, 'units')} sold
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1" title={formatWholeINR(periodPurchTotal)}>
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {periodMonths > 0
              ? isFullPeriod && periodMonths > 12
                ? `All ${periodMonths}M Purchases`
                : `${periodMonths}-month Purchases`
              : 'Purchases'}
          </span>
          <AnimatedNumber
            value={periodPurchTotal}
            format={(n) => formatCompactINR(n, '—')}
            className="font-mono text-kpi text-ink tabular-nums tracking-tight"
          />
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {formatQuantity(periodPurchaseUnits, 'units')} received
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1">
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
            {hasForecast ? `${forecastLabel} forecast (units)` : 'Next forecast (units)'}
          </span>
          {hasForecast && typeof forecastQtyRaw === 'number' ? (
            <AnimatedNumber
              value={Math.round(forecastQtyRaw)}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
          ) : (
            <span className="font-mono text-kpi text-ink-subtle tabular-nums">—</span>
          )}
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {hasForecast
              ? `${forecastedProductCount.toLocaleString('en-IN')} products · Based on past sales`
              : 'Based on past sales'}
          </span>
        </div>

        <div className="px-5 py-4 flex flex-col gap-1">
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Products to reorder</span>
          {reorderCount !== null ? (
            <AnimatedNumber
              value={reorderCount}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
          ) : (
            <span className="font-mono text-kpi text-ink-subtle tabular-nums">—</span>
          )}
          <button
            type="button"
            onClick={() => navigate('recommendations')}
            className="text-left font-body text-body-sm text-accent hover:underline whitespace-nowrap w-fit cursor-pointer"
          >
            {reorderCount !== null ? 'Review reorder list' : 'Open Recommendations'}
          </button>
        </div>
      </section>

      {/* 1. Demand forecast */}
      <section className="bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0">
        <header className="flex flex-wrap items-start justify-between gap-4 min-w-0">
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Demand forecast</span>
            <h2
              className="font-display text-[18px] leading-[24px] tracking-[-0.015em] font-semibold text-ink truncate"
              title={demandFinding}
            >
              {demandFinding}
            </h2>
            <p className="font-body text-body-sm text-ink-muted">
              Based on past sales
              {reorderCount !== null && reorderCount > 0 ? (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => navigate('recommendations')}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    Review reorder list ({reorderCount.toLocaleString('en-IN')})
                  </button>
                </>
              ) : (
                ' · Separate SKU scope prevents joining forecast to all-product history.'
              )}
            </p>
          </div>
          {hasForecast && typeof forecastQtyRaw === 'number' && (
            <div className="flex flex-col items-end shrink-0">
              <span className="font-label text-[11.5px] text-ink-muted whitespace-nowrap">
                {forecastLabel} forecast (separate)
              </span>
              <span className="font-mono text-[20px] leading-[24px] font-semibold text-ink tabular-nums whitespace-nowrap">
                {Math.round(forecastQtyRaw).toLocaleString('en-IN')} units
              </span>
              <span className="font-body text-[11.5px] text-ink-subtle tabular-nums whitespace-nowrap">
                {forecastedProductCount.toLocaleString('en-IN')} products covered
              </span>
            </div>
          )}
        </header>

        {demandChartData.length === 0 ? (
          <CardEmptyState
            icon="show_chart"
            title="No demand history yet"
            body="Upload sales records and run analysis to see monthly units sold."
            heightClass="h-[200px]"
          />
        ) : (
          <div className="w-full h-[200px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart
                data={demandChartData}
                margin={{ top: 24, right: 24, left: 0, bottom: 4 }}
              >
                <defs>
                  <linearGradient id="demandTealFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SALES_TEAL} stopOpacity={0.18} />
                    <stop offset="100%" stopColor={SALES_TEAL} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  dataKey="axisLabel"
                  interval={xAxisTickInterval}
                  minTickGap={20}
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'Public Sans, sans-serif' }}
                  dy={6}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatCompactUnits(v)}
                  tick={{ fill: AXIS_INK, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                  width={50}
                />
                <Tooltip
                  cursor={DEMAND_TOOLTIP_CURSOR}
                  content={<DemandTooltip />}
                />
                <Area
                  type="monotone"
                  dataKey="actualQty"
                  name="Actual sold"
                  stroke={SALES_TEAL}
                  strokeWidth={2}
                  fill="url(#demandTealFill)"
                  dot={TEAL_DOT}
                  activeDot={TEAL_ACTIVE_DOT}
                  label={renderDemandEndLabel}
                  isAnimationActive={chartAnimActive}
                  animationDuration={600}
                  animationEasing="ease-out"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 2. Sales vs Purchases */}
      <section className="bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0">
        <header className="flex flex-col gap-0.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Sales vs Purchases</span>
            {salesPurchaseData.length > 0 && (
              <div className="flex flex-wrap items-center gap-3.5 shrink-0">
                {salesPurchScale.startsAt !== null && (
                  <span className="font-body text-[11.5px] text-ink-subtle tabular-nums whitespace-nowrap">
                    Y-axis starts at {formatCompactINR(salesPurchScale.startsAt)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink whitespace-nowrap">
                  <span className="w-3 h-0.5 rounded-full bg-accent inline-block" />
                  <span>Sales</span>
                </span>
                <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
                  <span className="w-3 h-0.5 rounded-full bg-[#9CA3AF] inline-block" />
                  <span>Purchases</span>
                </span>
              </div>
            )}
          </div>
          <h2
            className="font-display text-[18px] leading-[24px] tracking-[-0.015em] font-semibold text-ink truncate"
            title={salesPurchaseFinding}
          >
            {salesPurchaseFinding}
          </h2>
          <p className="font-body text-body-sm text-ink-muted">
            {periodTrends.length === 0
              ? 'Upload sales and purchase history to track cash balance.'
              : periodPurchTotal > periodSalesTotal
                ? 'Purchases exceeded sales in this window · '
                : 'Track monthly balance against restock spend · '}
            {periodTrends.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('recommendations')}
                className="text-accent hover:underline cursor-pointer"
              >
                {periodPurchTotal > periodSalesTotal ? 'Review reorder list' : 'Check stock runway & reorders'}
              </button>
            )}
          </p>
        </header>

        {salesPurchaseData.length === 0 ? (
          <CardEmptyState
            icon="show_chart"
            title="No monthly trend data yet"
            body="Upload sales and purchase history to display monthly trends."
            heightClass="h-[200px]"
          />
        ) : (
          <div className="w-full h-[200px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart
                data={salesPurchaseData}
                margin={{ top: 12, right: 20, left: 4, bottom: 4 }}
              >
                <CartesianGrid vertical={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  dataKey="axisLabel"
                  interval={xAxisTickInterval}
                  minTickGap={20}
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tick={{ fill: AXIS_INK, fontSize: 11.5, fontFamily: 'Public Sans, sans-serif' }}
                  dy={6}
                />
                <YAxis
                  domain={salesPurchScale.domain}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatAxisINR(v)}
                  tick={{ fill: AXIS_INK, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                  width={62}
                />
                <Tooltip
                  cursor={DEMAND_TOOLTIP_CURSOR}
                  content={<SalesPurchaseTooltip />}
                />
                <Line
                  type="monotone"
                  dataKey="salesValue"
                  name="Sales"
                  stroke={SALES_TEAL}
                  strokeWidth={2}
                  dot={TEAL_DOT}
                  activeDot={TEAL_ACTIVE_DOT}
                  isAnimationActive={chartAnimActive}
                  animationDuration={600}
                  animationEasing="ease-out"
                />
                <Line
                  type="monotone"
                  dataKey="purchaseValue"
                  name="Purchases"
                  stroke={PURCHASE_GREY}
                  strokeWidth={2}
                  dot={GREY_DOT}
                  activeDot={GREY_ACTIVE_DOT}
                  isAnimationActive={chartAnimActive}
                  animationDuration={600}
                  animationEasing="ease-out"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* 3. Top 10 products (matching Home horizontal bar style, full names on one line, show 5 with "Show all 10") */}
      <section className="bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0">
        <header className="flex flex-col gap-0.5 min-w-0">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Top 10 products</span>
            {top10Products.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllTop((prev) => !prev)}
                className="font-label text-label-sm text-accent hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showAllTop ? 'Show top 5' : `Show all ${top10Products.length}`}
              </button>
            )}
          </div>
          <h2
            className="font-display text-[18px] leading-[24px] tracking-[-0.015em] font-semibold text-ink truncate"
            title={top10Finding}
          >
            {top10Finding}
          </h2>
          {top10Products.length > 0 && (
            <p className="font-body text-body-sm text-ink-muted">
              Keep top sellers stocked ·{' '}
              <button
                type="button"
                onClick={() => navigate('recommendations')}
                className="text-accent hover:underline cursor-pointer"
              >
                Review reorder list
              </button>
            </p>
          )}
        </header>

        {top10Products.length === 0 ? (
          <CardEmptyState
            icon="leaderboard"
            title="No product sales yet"
            body="Top selling products appear once sales records are analyzed."
            heightClass="h-[240px]"
          />
        ) : (
          <div className="w-full overflow-x-auto">
            <div className="min-h-[240px] flex flex-col justify-center gap-3.5">
              {visibleTopProducts.map((product, index) => {
                const widthPct = Math.max(3, Math.round((product.sales_value / maxTopSellingVal) * 100));
                return (
                  <div
                    key={product.product_id}
                    className="flex flex-col gap-1.5 group cursor-default"
                    onMouseEnter={(e) =>
                      setChartTooltip({
                        title: product.product_name,
                        subtitle: `#${index + 1} by sales value`,
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: 'Sales value',
                            value: formatWholeINR(product.sales_value, '—'),
                            dotColor: SALES_TEAL,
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
                      setChartTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
                    }}
                    onMouseLeave={() => setChartTooltip(null)}
                  >
                    <div className="flex items-baseline justify-between gap-4 whitespace-nowrap">
                      <span className="font-label text-label-sm text-ink whitespace-nowrap">
                        {product.product_name}
                      </span>
                      <span className="font-mono text-[12px] text-ink tabular-nums whitespace-nowrap shrink-0">
                        {formatCompactINR(product.sales_value, '—')}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-[2px] bg-rail overflow-hidden">
                      <div
                        className={`h-full rounded-[2px] ${
                          index === 0 ? 'bg-accent' : 'bg-accent/75 group-hover:bg-accent'
                        } ${chartAnimActive ? 'animate-bar-x transition-opacity' : 'transition-opacity'}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 4. Stuck stock (220px column chart: positive stock value by days since last sale) */}
      <section className="bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0">
        <header className="flex flex-col gap-0.5 min-w-0">
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Stuck stock</span>
          <h2
            className="font-display text-[18px] leading-[24px] tracking-[-0.015em] font-semibold text-ink truncate"
            title={stuckStockFinding}
          >
            {stuckStockFinding}
          </h2>
          {hasAnyStuckStock && (
            <p className="font-body text-body-sm text-ink-muted tabular-nums">
              {stockAging.totalProducts.toLocaleString('en-IN')} products with positive stock
              {stockAsOfDate ? ` as of ${formatShortDate(stockAsOfDate) ?? stockAsOfDate}` : ''}
              {stockAging.totalMissingValue > 0
                ? ` · ${stockAging.totalMissingValue.toLocaleString('en-IN')} missing value`
                : ''}
              {stockAging.unknownAgeCount > 0
                ? ` · ${stockAging.unknownAgeCount.toLocaleString('en-IN')} unaged (short history)`
                : ''}
              {' · '}
              <button
                type="button"
                onClick={() => {
                  const targetTab = excessCount > 0 ? 'excess' : slowCount > 0 ? 'slow' : 'dead';
                  try {
                    window.sessionStorage.setItem('compass_rec_initial_tab', targetTab);
                  } catch {
                    // Ignore storage access errors
                  }
                  navigate('recommendations');
                }}
                className="text-accent hover:underline cursor-pointer"
              >
                Review excess &amp; slow stock
              </button>
            </p>
          )}
        </header>

        {!stockAsOfDate || productsFallback.length === 0 ? (
          <CardEmptyState
            icon="inventory_2"
            title={risk ? 'No stock snapshot data available' : 'Stock analysis not run yet'}
            body="Upload a stock snapshot and sales history to group positive stock by days since last sale."
            heightClass="h-[220px]"
            action={
              !risk ? (
                <button
                  type="button"
                  disabled={runningRisk}
                  onClick={() => void handleRunRiskAnalysis()}
                  className="btn-tactile mt-1 px-3.5 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {runningRisk ? 'Calculating…' : 'Run Stock Analysis'}
                </button>
              ) : undefined
            }
          />
        ) : productsTruncated || productsLoadFailed ? (
          <CardEmptyState
            icon="warning"
            title="Incomplete product data for stock aging"
            body="The products API returned a capped or partial response (1,000 limit per movement class with no offset pagination), so aging totals are hidden instead of estimated."
            heightClass="h-[220px]"
          />
        ) : !hasAnyStuckStock ? (
          <CardEmptyState
            icon="check_circle"
            title="No positive stock to age"
            body="Products with zero or negative stock are excluded. No positive-stock products have enough sale-date history yet."
            heightClass="h-[220px]"
          />
        ) : (
          <div className="w-full h-[220px] min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={stuckStockData}
                margin={{ top: 44, right: 16, left: 4, bottom: 4 }}
                barCategoryGap="28%"
              >
                <CartesianGrid vertical={false} stroke={GRID_LINE} strokeDasharray="3 3" />
                <XAxis
                  dataKey="label"
                  axisLine={{ stroke: '#CFCBC3' }}
                  tickLine={false}
                  tick={{ fill: LABEL_INK, fontSize: 12, fontFamily: 'Public Sans, sans-serif' }}
                  dy={6}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (hasStuckValue ? formatAxisINR(v) : `${Math.round(v)}`)}
                  tick={{ fill: AXIS_INK, fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                  width={62}
                />
                <Tooltip
                  cursor={BAR_TOOLTIP_CURSOR}
                  content={<StuckStockTooltip />}
                />
                <Bar
                  dataKey={hasStuckValue ? 'value' : 'count'}
                  name={hasStuckValue ? 'Stock value' : 'Products'}
                  radius={[3, 3, 0, 0]}
                  maxBarSize={76}
                  label={renderStuckColumnLabel}
                  isAnimationActive={chartAnimActive}
                  animationDuration={600}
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

      <ChartTooltip data={chartTooltip} />
    </div>
  );
};
