import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ExcessStockItem,
  type LatestAnalyticsResponse,
  type ProductAnalyticsItem,
  type ProductReorderDetailResponse,
  type ProductRiskDetailResponse,
  type ReorderLatestResponse,
  type ReorderRecommendationItem,
  type RiskLatestResponse,
  type SlowDeadStockItem,
  type StockoutRiskItem,
  getDeadStockApi,
  getExcessStockApi,
  getLatestAnalyticsApi,
  getLatestReorderRecommendationsApi,
  getLatestRiskSummaryApi,
  getProductPerformanceApi,
  getProductReorderDetailApi,
  getProductRiskDetailApi,
  getSlowMovingApi,
  getStockoutRisksApi,
  runAnalyticsApi,
  runReorderAnalysisApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

type RecWorkspaceTab = 'to_order' | 'check_stock' | 'excess_slow' | 'all';
type SortKey = 'priority' | 'value_desc' | 'qty_desc' | 'stock_asc' | 'name_asc';

const MOVEMENT_CLASSES = ['FAST_MOVING', 'MEDIUM_MOVING', 'SLOW_MOVING', 'NON_MOVING'] as const;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
const INITIAL_VISIBLE_ROWS = 200;

const PRIORITY_RANK: Record<string, number> = {
  CHECK: 0,
  CRITICAL: 1,
  HIGH: 2,
  MEDIUM: 3,
  DEAD: 4,
  EXCESS: 5,
  SLOW: 6,
  LOW: 7,
  NONE: 8,
};

interface PagedFetchResult<T> {
  items: T[];
  total: number;
  capped: boolean;
  failed: boolean;
}

async function fetchAllOffsetPages<T>(
  fetchPage: (offset: number) => Promise<{ total?: number; results?: T[] }>,
): Promise<PagedFetchResult<T>> {
  const items: T[] = [];
  let total = 0;
  let offset = 0;
  let capped = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    try {
      const res = await fetchPage(offset);
      const batch = res.results || [];
      total = typeof res.total === 'number' ? res.total : Math.max(total, items.length + batch.length);
      items.push(...batch);
      if (batch.length < PAGE_SIZE || items.length >= total) {
        break;
      }
      offset += PAGE_SIZE;
      if (page === MAX_PAGES - 1 && items.length < total) {
        capped = true;
      }
    } catch {
      return { items, total: Math.max(total, items.length), capped: false, failed: true };
    }
  }

  return { items, total, capped, failed: false };
}

interface UnifiedRow {
  productId: number;
  productCode: string | null;
  productName: string;
  /** Note: API does not expose a brand field; subtitle uses real supplier / category / code if present */
  subtitle: string | null;
  category: string;
  unit: string | null;
  currentStock: number | null;
  stockValue: number | null;
  isNegativeStock: boolean;
  needsReorder: boolean;
  isExcessOrSlow: boolean;
  excessValue: number | null;
  defaultQty: number | null;
  unitRate: number | null;
  supplier: string | null;
  priorityKey: string;
  priorityLabel: string;
  reason: string;
  reorderItem: ReorderRecommendationItem | null;
  stockoutItem: StockoutRiskItem | null;
  excessItem: ExcessStockItem | null;
  slowItem: SlowDeadStockItem | null;
  deadItem: SlowDeadStockItem | null;
  productItem: ProductAnalyticsItem | null;
}

function formatWholeINR(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function priorityPresentation(priorityKey: string): { dotClass: string; textClass: string } {
  switch (priorityKey) {
    case 'CHECK':
    case 'CRITICAL':
    case 'DEAD':
      return { dotClass: 'bg-danger', textClass: 'text-danger' };
    case 'HIGH':
    case 'EXCESS':
    case 'SLOW':
      return { dotClass: 'bg-warn', textClass: 'text-warn' };
    case 'LOW':
      return { dotClass: 'bg-accent', textClass: 'text-accent' };
    case 'MEDIUM':
      return { dotClass: 'bg-ink', textClass: 'text-ink' };
    default:
      return { dotClass: 'bg-ink-subtle', textClass: 'text-ink-muted' };
  }
}

function buildShortPlainLine(row: UnifiedRow): string {
  if (row.isNegativeStock) {
    return 'Negative stock — recount before ordering';
  }
  const days = row.stockoutItem?.days_until_stockout;
  const rop = row.reorderItem?.reorder_point;
  if (row.needsReorder) {
    if (row.currentStock === 0) {
      return rop !== null && rop !== undefined
        ? `Out of stock · reorder pt ${formatQuantity(rop, row.unit)}`
        : 'Out of stock';
    }
    if (days !== null && days !== undefined && Number.isFinite(days)) {
      const roundedDays = Math.max(0, Math.round(days));
      return rop !== null && rop !== undefined
        ? `Runs out in ${roundedDays}d · reorder pt ${formatQuantity(rop, row.unit)}`
        : `Runs out in ${roundedDays}d`;
    }
    if (rop !== null && rop !== undefined && Number.isFinite(rop)) {
      return `Below reorder point (${formatQuantity(rop, row.unit)})`;
    }
  }
  if (row.deadItem) {
    return row.deadItem.days_without_sale !== null
      ? `No sales in ${row.deadItem.days_without_sale.toLocaleString('en-IN')}d`
      : 'No sales recorded';
  }
  if (row.excessItem) {
    const cover = Number.isFinite(row.excessItem.stock_cover_days)
      ? `${Math.round(row.excessItem.stock_cover_days)}d cover · `
      : '';
    return `${cover}${formatQuantity(row.excessItem.excess_quantity, row.unit)} excess`;
  }
  if (row.slowItem) {
    return row.slowItem.days_without_sale !== null
      ? `No sale in ${row.slowItem.days_without_sale.toLocaleString('en-IN')}d`
      : 'Slow sales pace';
  }
  const firstSentence = row.reason.split(/\.\s+/)[0]?.trim() || row.reason;
  return firstSentence.length > 74 ? `${firstSentence.slice(0, 71).trimEnd()}…` : firstSentence;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function getInitialTabFromStorage(): RecWorkspaceTab {
  try {
    const saved = window.sessionStorage.getItem('compass_rec_initial_tab');
    if (saved === 'excess' || saved === 'slow' || saved === 'dead' || saved === 'excess_slow') {
      return 'excess_slow';
    }
    if (saved === 'check_stock') return 'check_stock';
    if (saved === 'all') return 'all';
  } catch {
    // Ignore storage access errors
  }
  return 'to_order';
}

export const RecommendationsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    showToast,
  } = useCompass();

  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [riskLatest, setRiskLatest] = useState<RiskLatestResponse | null>(null);
  const [reorderLatest, setReorderLatest] = useState<ReorderLatestResponse | null>(null);

  const [reorderItems, setReorderItems] = useState<ReorderRecommendationItem[]>([]);
  const [stockouts, setStockouts] = useState<StockoutRiskItem[]>([]);
  const [excessItems, setExcessItems] = useState<ExcessStockItem[]>([]);
  const [slowItems, setSlowItems] = useState<SlowDeadStockItem[]>([]);
  const [deadItems, setDeadItems] = useState<SlowDeadStockItem[]>([]);
  const [productsById, setProductsById] = useState<Map<number, ProductAnalyticsItem>>(new Map());

  const [loading, setLoading] = useState(false);
  const [runningWorkflow, setRunningWorkflow] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<RecWorkspaceTab>(getInitialTabFromStorage);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All Categories');
  const [selectedSupplierFilter, setSelectedSupplierFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>('priority');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_ROWS);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [qtyOverrides, setQtyOverrides] = useState<Record<number, number>>({});

  const [drawerProductId, setDrawerProductId] = useState<number | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerRiskDetail, setDrawerRiskDetail] = useState<ProductRiskDetailResponse | null>(null);
  const [drawerReorderDetail, setDrawerReorderDetail] = useState<ProductReorderDetailResponse | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    try {
      window.sessionStorage.removeItem('compass_rec_initial_tab');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadWorkspaceData = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setRiskLatest(null);
      setReorderLatest(null);
      setReorderItems([]);
      setStockouts([]);
      setExcessItems([]);
      setSlowItems([]);
      setDeadItems([]);
      setProductsById(new Map());
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const [latestAnalytics, latestRisk, latestReorderSummary] = await Promise.all([
        getLatestAnalyticsApi(),
        getLatestRiskSummaryApi(),
        getLatestReorderRecommendationsApi({ limit: 1 }),
      ]);

      setAnalytics(latestAnalytics);
      setRiskLatest(latestRisk);
      setReorderLatest(latestReorderSummary);

      const targetAid =
        latestReorderSummary.analysis_id || latestRisk.analysis_id || latestAnalytics.analysis_id;

      if (!targetAid) {
        setReorderItems([]);
        setStockouts([]);
        setExcessItems([]);
        setSlowItems([]);
        setDeadItems([]);
        setProductsById(new Map());
        return;
      }

      const [reorderPaged, stockoutPaged, excessPaged, slowPaged, deadPaged, movementResults] =
        await Promise.all([
          latestReorderSummary.has_reorder_analysis
            ? fetchAllOffsetPages<ReorderRecommendationItem>((offset) =>
                getLatestReorderRecommendationsApi({
                  analysis_id: targetAid,
                  limit: PAGE_SIZE,
                  offset,
                }),
              )
            : Promise.resolve<PagedFetchResult<ReorderRecommendationItem>>({
                items: [],
                total: 0,
                capped: false,
                failed: false,
              }),
          latestRisk.has_risk_analysis
            ? fetchAllOffsetPages<StockoutRiskItem>((offset) =>
                getStockoutRisksApi({ analysis_id: targetAid, limit: PAGE_SIZE, offset }),
              )
            : Promise.resolve<PagedFetchResult<StockoutRiskItem>>({
                items: [],
                total: 0,
                capped: false,
                failed: false,
              }),
          latestRisk.has_risk_analysis
            ? fetchAllOffsetPages<ExcessStockItem>((offset) =>
                getExcessStockApi({ analysis_id: targetAid, limit: PAGE_SIZE, offset }),
              )
            : Promise.resolve<PagedFetchResult<ExcessStockItem>>({
                items: [],
                total: 0,
                capped: false,
                failed: false,
              }),
          latestRisk.has_risk_analysis
            ? fetchAllOffsetPages<SlowDeadStockItem>((offset) =>
                getSlowMovingApi({ analysis_id: targetAid, limit: PAGE_SIZE, offset }),
              )
            : Promise.resolve<PagedFetchResult<SlowDeadStockItem>>({
                items: [],
                total: 0,
                capped: false,
                failed: false,
              }),
          latestRisk.has_risk_analysis
            ? fetchAllOffsetPages<SlowDeadStockItem>((offset) =>
                getDeadStockApi({ analysis_id: targetAid, limit: PAGE_SIZE, offset }),
              )
            : Promise.resolve<PagedFetchResult<SlowDeadStockItem>>({
                items: [],
                total: 0,
                capped: false,
                failed: false,
              }),
          Promise.allSettled(
            MOVEMENT_CLASSES.map((movement) =>
              getProductPerformanceApi({ movement, limit: PAGE_SIZE, analysis_id: targetAid }),
            ),
          ),
        ]);

      setReorderItems(reorderPaged.items);
      setStockouts(stockoutPaged.items);
      setExcessItems(excessPaged.items);
      setSlowItems(slowPaged.items);
      setDeadItems(deadPaged.items);

      const prodMap = new Map<number, ProductAnalyticsItem>();
      for (const settled of movementResults) {
        if (settled.status !== 'fulfilled') continue;
        const rows = settled.value.products || [];
        for (const p of rows) {
          if (!prodMap.has(p.product_id)) {
            prodMap.set(p.product_id, p);
          }
        }
      }
      setProductsById(prodMap);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load recommendations.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData, uploadBatches]);

  const handleRunFullAnalysis = async () => {
    setRunningWorkflow(true);
    setErrorMsg(null);
    try {
      const aid = analytics?.analysis_id || (await runAnalyticsApi()).analysis_id;
      if (aid) {
        await runRiskAnalysisApi({ analysis_id: aid });
        await runReorderAnalysisApi({ analysis_id: aid });
      }
      await refreshUploadBatches();
      await loadWorkspaceData();
      showToast('Recommendations updated from your latest data.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run recommendations workflow.');
    } finally {
      setRunningWorkflow(false);
    }
  };

  // Build unified product map combining reorder, risk, excess, slow, dead, and product performance APIs
  const unifiedRows = useMemo<UnifiedRow[]>(() => {
    const reorderMap = new Map<number, ReorderRecommendationItem>();
    for (const r of reorderItems) reorderMap.set(r.product_id, r);

    const stockoutMap = new Map<number, StockoutRiskItem>();
    for (const s of stockouts) stockoutMap.set(s.product_id, s);

    const excessMap = new Map<number, ExcessStockItem>();
    for (const e of excessItems) excessMap.set(e.product_id, e);

    const slowMap = new Map<number, SlowDeadStockItem>();
    for (const s of slowItems) slowMap.set(s.product_id, s);

    const deadMap = new Map<number, SlowDeadStockItem>();
    for (const d of deadItems) deadMap.set(d.product_id, d);

    const allIds = new Set<number>();
    reorderMap.forEach((_, id) => allIds.add(id));
    stockoutMap.forEach((_, id) => allIds.add(id));
    excessMap.forEach((_, id) => allIds.add(id));
    slowMap.forEach((_, id) => allIds.add(id));
    deadMap.forEach((_, id) => allIds.add(id));
    productsById.forEach((_, id) => allIds.add(id));

    const rows: UnifiedRow[] = [];

    allIds.forEach((productId) => {
      const reorderItem = reorderMap.get(productId) ?? null;
      const stockoutItem = stockoutMap.get(productId) ?? null;
      const excessItem = excessMap.get(productId) ?? null;
      const slowItem = slowMap.get(productId) ?? null;
      const deadItem = deadMap.get(productId) ?? null;
      const productItem = productsById.get(productId) ?? null;

      const productName =
        reorderItem?.product_name ||
        stockoutItem?.product_name ||
        excessItem?.product_name ||
        slowItem?.product_name ||
        deadItem?.product_name ||
        productItem?.product_name ||
        `Product #${productId}`;

      const productCode =
        reorderItem?.product_code ||
        stockoutItem?.product_code ||
        excessItem?.product_code ||
        slowItem?.product_code ||
        deadItem?.product_code ||
        productItem?.product_code ||
        null;

      const category =
        reorderItem?.category ||
        stockoutItem?.category ||
        excessItem?.category ||
        slowItem?.category ||
        deadItem?.category ||
        productItem?.category ||
        'Uncategorized';

      const currentStock =
        reorderItem?.current_stock !== undefined
          ? reorderItem.current_stock
          : stockoutItem?.current_stock !== undefined
            ? stockoutItem.current_stock
            : excessItem?.current_stock !== undefined
              ? excessItem.current_stock
              : slowItem?.current_stock !== undefined
                ? slowItem.current_stock
                : deadItem?.current_stock !== undefined
                  ? deadItem.current_stock
                  : productItem?.current_stock !== undefined
                    ? productItem.current_stock
                    : null;

      const isNegativeStock =
        (currentStock !== null && currentStock < 0) || Boolean(stockoutItem?.is_negative_stock);

      const stockValue =
        stockoutItem?.stock_value ??
        excessItem?.stock_value ??
        slowItem?.stock_value ??
        deadItem?.stock_value ??
        productItem?.stock_value ??
        null;

      const unit = reorderItem?.unit || productItem?.unit || null;
      const supplier = reorderItem?.suggested_supplier || productItem?.primary_supplier || null;
      const unitRate =
        reorderItem?.estimated_unit_rate !== undefined && reorderItem?.estimated_unit_rate !== null
          ? reorderItem.estimated_unit_rate
          : productItem?.avg_purchase_rate ?? null;

      // Real API has no brand field — show supplier, category (if not Uncategorized), or code
      const subtitleParts: string[] = [];
      if (supplier) {
        subtitleParts.push(supplier);
      } else if (category && category !== 'Uncategorized') {
        subtitleParts.push(category);
      } else if (productCode) {
        subtitleParts.push(productCode);
      }
      const subtitle = subtitleParts.length > 0 ? subtitleParts.join(' · ') : null;

      const needsReorder = Boolean(reorderItem?.needs_reorder) && !isNegativeStock;
      const isExcessOrSlow =
        Boolean(excessItem || slowItem || deadItem) && !isNegativeStock;

      let priorityKey = 'NONE';
      let priorityLabel = 'OK';
      let reason = 'Sufficient stock on hand.';
      let defaultQty: number | null = null;

      if (isNegativeStock) {
        priorityKey = 'CHECK';
        priorityLabel = 'Check stock';
        reason =
          stockoutItem?.reason ||
          reorderItem?.reason ||
          'Negative stock on hand — reconcile physical count before ordering.';
        defaultQty = null;
      } else if (needsReorder && reorderItem) {
        priorityKey = reorderItem.priority || 'MEDIUM';
        priorityLabel =
          priorityKey === 'CRITICAL'
            ? 'Critical'
            : priorityKey === 'HIGH'
              ? 'High'
              : priorityKey === 'MEDIUM'
                ? 'Medium'
                : priorityKey === 'LOW'
                  ? 'Low'
                  : 'Review';
        reason = reorderItem.reason || stockoutItem?.reason || 'Recommended for reorder.';
        defaultQty =
          reorderItem.suggested_quantity > 0 ? Math.round(reorderItem.suggested_quantity) : 0;
      } else if (deadItem) {
        priorityKey = 'DEAD';
        priorityLabel = 'Dead stock';
        reason = deadItem.reason || 'No sales recorded across the lookback period.';
        defaultQty = 0;
      } else if (excessItem) {
        priorityKey = 'EXCESS';
        priorityLabel = 'Excess';
        reason = excessItem.reason || 'Stock cover exceeds target threshold.';
        defaultQty = 0;
      } else if (slowItem) {
        priorityKey = 'SLOW';
        priorityLabel = 'Slow moving';
        reason = slowItem.reason || 'Low recent sales frequency.';
        defaultQty = 0;
      } else if (stockoutItem) {
        if (stockoutItem.risk_level === 'CRITICAL') {
          priorityKey = 'CRITICAL';
          priorityLabel = 'Critical';
        } else if (stockoutItem.risk_level === 'HIGH') {
          priorityKey = 'HIGH';
          priorityLabel = 'High';
        } else if (stockoutItem.risk_level === 'MEDIUM') {
          priorityKey = 'MEDIUM';
          priorityLabel = 'Medium';
        } else if (stockoutItem.risk_level === 'LOW') {
          priorityKey = 'LOW';
          priorityLabel = 'Low';
        } else {
          priorityKey = 'NONE';
          priorityLabel =
            stockoutItem.risk_level === 'MISSING_STOCK'
              ? 'No stock info'
              : stockoutItem.risk_level === 'ZERO_DEMAND'
                ? 'No sales'
                : 'Insufficient data';
        }
        reason = stockoutItem.reason || 'Evaluated in stockout analysis.';
        defaultQty = 0;
      } else if (reorderItem) {
        priorityKey = reorderItem.priority === 'INSUFFICIENT_DATA' ? 'NONE' : 'LOW';
        priorityLabel =
          reorderItem.priority === 'INSUFFICIENT_DATA' ? 'Insufficient data' : 'Sufficient';
        reason = reorderItem.reason || 'Sufficient stock for the review horizon.';
        defaultQty = 0;
      }

      rows.push({
        productId,
        productCode,
        productName,
        subtitle,
        category,
        unit,
        currentStock,
        stockValue,
        isNegativeStock,
        needsReorder,
        isExcessOrSlow,
        excessValue: excessItem?.excess_value ?? null,
        defaultQty,
        unitRate,
        supplier,
        priorityKey,
        priorityLabel,
        reason,
        reorderItem,
        stockoutItem,
        excessItem,
        slowItem,
        deadItem,
        productItem,
      });
    });

    return rows;
  }, [reorderItems, stockouts, excessItems, slowItems, deadItems, productsById]);

  const getEffectiveQty = useCallback(
    (row: UnifiedRow): number => {
      if (row.isNegativeStock) return 0;
      if (Object.prototype.hasOwnProperty.call(qtyOverrides, row.productId)) {
        return qtyOverrides[row.productId];
      }
      return row.defaultQty ?? 0;
    },
    [qtyOverrides],
  );

  const getRowEstValue = useCallback(
    (row: UnifiedRow): number | null => {
      if (row.isNegativeStock) return null;
      const qty = getEffectiveQty(row);
      if (qty > 0) {
        if (row.unitRate !== null && Number.isFinite(row.unitRate)) {
          return qty * row.unitRate;
        }
        if (
          row.reorderItem &&
          row.reorderItem.estimated_cost !== null &&
          qty === Math.round(row.reorderItem.suggested_quantity)
        ) {
          return row.reorderItem.estimated_cost;
        }
        return null;
      }
      if (row.isExcessOrSlow) {
        return row.excessValue ?? row.stockValue ?? null;
      }
      return null;
    },
    [getEffectiveQty],
  );

  // Partition into the 4 tabs — negative stock strictly lives ONLY in Check Stock
  const tabBuckets = useMemo(() => {
    const toOrder = unifiedRows.filter((r) => r.needsReorder && !r.isNegativeStock);
    const checkStock = unifiedRows.filter((r) => r.isNegativeStock);
    const excessSlow = unifiedRows.filter((r) => r.isExcessOrSlow && !r.isNegativeStock);
    const all = unifiedRows.filter((r) => !r.isNegativeStock);
    return { toOrder, checkStock, excessSlow, all };
  }, [unifiedRows]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of unifiedRows) {
      if (r.category && r.category !== 'Uncategorized') {
        set.add(r.category);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedRows]);

  const showCategoryFilter = categoryOptions.length > 0;

  useEffect(() => {
    if (!showCategoryFilter && categoryFilter !== 'All Categories') {
      setCategoryFilter('All Categories');
    }
  }, [showCategoryFilter, categoryFilter]);

  useEffect(() => {
    if (activeTab !== 'to_order' && selectedSupplierFilter !== null) {
      setSelectedSupplierFilter(null);
    }
  }, [activeTab, selectedSupplierFilter]);

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_ROWS);
  }, [activeTab, search, categoryFilter, selectedSupplierFilter, sortBy]);

  const supplierOrderBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; value: number; count: number; unpricedCount: number; hasSupplier: boolean }
    >();
    for (const row of tabBuckets.toOrder) {
      const hasSupplier = Boolean(row.supplier && row.supplier.trim());
      const key = hasSupplier ? row.supplier!.trim() : '__NO_SUPPLIER__';
      const label = hasSupplier ? row.supplier!.trim() : 'No supplier recorded';
      const existing = map.get(key) || {
        key,
        label,
        value: 0,
        count: 0,
        unpricedCount: 0,
        hasSupplier,
      };
      existing.count += 1;
      const val = getRowEstValue(row);
      if (val !== null && Number.isFinite(val)) {
        existing.value += val;
      } else {
        existing.unpricedCount += 1;
      }
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value;
      return b.count - a.count;
    });
  }, [tabBuckets.toOrder, getRowEstValue]);

  const maxSupplierValue = useMemo(
    () => Math.max(1, ...supplierOrderBreakdown.map((s) => s.value)),
    [supplierOrderBreakdown],
  );

  const filteredRows = useMemo(() => {
    const base =
      activeTab === 'to_order'
        ? tabBuckets.toOrder
        : activeTab === 'check_stock'
          ? tabBuckets.checkStock
          : activeTab === 'excess_slow'
            ? tabBuckets.excessSlow
            : tabBuckets.all;

    const q = search.trim().toLowerCase();
    const filtered = base.filter((row) => {
      if (activeTab === 'to_order' && selectedSupplierFilter) {
        const rowKey = row.supplier && row.supplier.trim() ? row.supplier.trim() : '__NO_SUPPLIER__';
        if (rowKey !== selectedSupplierFilter) return false;
      }
      if (categoryFilter !== 'All Categories' && row.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        (row.productCode && row.productCode.toLowerCase().includes(q)) ||
        (row.supplier && row.supplier.toLowerCase().includes(q)) ||
        row.reason.toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'value_desc') {
        return (getRowEstValue(b) ?? -1) - (getRowEstValue(a) ?? -1);
      }
      if (sortBy === 'qty_desc') {
        return getEffectiveQty(b) - getEffectiveQty(a);
      }
      if (sortBy === 'stock_asc') {
        const sa = a.currentStock ?? Number.POSITIVE_INFINITY;
        const sb = b.currentStock ?? Number.POSITIVE_INFINITY;
        return sa - sb;
      }
      if (sortBy === 'name_asc') {
        return a.productName.localeCompare(b.productName);
      }
      const pa = PRIORITY_RANK[a.priorityKey] ?? 9;
      const pb = PRIORITY_RANK[b.priorityKey] ?? 9;
      if (pa !== pb) return pa - pb;
      return (getRowEstValue(b) ?? -1) - (getRowEstValue(a) ?? -1);
    });

    return sorted;
  }, [activeTab, tabBuckets, search, categoryFilter, selectedSupplierFilter, sortBy, getRowEstValue, getEffectiveQty]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit],
  );

  // Summary strip figures (strictly computed from API data)
  const summaryStats = useMemo(() => {
    let toOrderValue = 0;
    let unpricedOrderCount = 0;
    for (const r of tabBuckets.toOrder) {
      const val = getRowEstValue(r);
      if (val !== null) {
        toOrderValue += val;
      } else {
        unpricedOrderCount += 1;
      }
    }

    const diag = riskLatest?.has_risk_analysis ? riskLatest.summary?.overlapping_diagnostics : null;
    const excessSlowStockVal = tabBuckets.excessSlow.reduce(
      (sum, r) => sum + (r.excessValue ?? r.stockValue ?? 0),
      0,
    );

    const negStockCount =
      tabBuckets.checkStock.length > 0
        ? tabBuckets.checkStock.length
        : riskLatest?.summary?.negative_stock_products ?? analytics?.summary?.negative_stock_count ?? 0;

    return {
      toOrderCount: tabBuckets.toOrder.length,
      toOrderValue,
      unpricedOrderCount,
      checkStockCount: negStockCount,
      excessSlowCount: tabBuckets.excessSlow.length,
      excessSlowValue:
        excessSlowStockVal > 0
          ? excessSlowStockVal
          : diag
            ? Math.max(diag.total_excess_value || 0, diag.slow_moving_stock_value || 0, diag.dead_stock_value || 0)
            : 0,
    };
  }, [tabBuckets, getRowEstValue, riskLatest, analytics?.summary?.negative_stock_count]);

  // Selection helpers (negative stock rows can never be selected for PO)
  const selectableFiltered = useMemo(
    () => filteredRows.filter((r) => !r.isNegativeStock),
    [filteredRows],
  );

  const allSelectableChecked =
    selectableFiltered.length > 0 && selectableFiltered.every((r) => selectedIds.has(r.productId));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelectableChecked) {
        for (const r of selectableFiltered) next.delete(r.productId);
      } else {
        for (const r of selectableFiltered) next.add(r.productId);
      }
      return next;
    });
  };

  const toggleSelectRow = (row: UnifiedRow) => {
    if (row.isNegativeStock) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(row.productId)) next.delete(row.productId);
      else next.add(row.productId);
      return next;
    });
  };

  const selectedRows = useMemo(
    () => unifiedRows.filter((r) => !r.isNegativeStock && selectedIds.has(r.productId)),
    [unifiedRows, selectedIds],
  );

  const stickyStats = useMemo(() => {
    let totalValue = 0;
    let unpricedCount = 0;
    for (const r of selectedRows) {
      const qty = getEffectiveQty(r);
      if (qty > 0 && r.unitRate !== null && Number.isFinite(r.unitRate)) {
        totalValue += qty * r.unitRate;
      } else if (qty > 0) {
        unpricedCount += 1;
      }
    }
    return { count: selectedRows.length, totalValue, unpricedCount };
  }, [selectedRows, getEffectiveQty]);

  const handleQtyChange = (productId: number, raw: string) => {
    if (raw === '') {
      setQtyOverrides((prev) => ({ ...prev, [productId]: 0 }));
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setQtyOverrides((prev) => ({ ...prev, [productId]: Math.round(parsed) }));
  };

  const handleDownloadCsv = () => {
    if (selectedRows.length === 0) {
      showToast('Select at least one product to download a PO CSV.');
      return;
    }
    const header = [
      'product_code',
      'product_name',
      'supplier',
      'category',
      'current_stock',
      'order_qty',
      'unit',
      'est_unit_rate',
      'est_total_value',
      'priority',
      'reason',
    ];
    const lines = [
      header.join(','),
      ...selectedRows.map((row) => {
        const qty = getEffectiveQty(row);
        const totalVal =
          qty > 0 && row.unitRate !== null && Number.isFinite(row.unitRate)
            ? Number((qty * row.unitRate).toFixed(2))
            : '';
        return [
          row.productCode || '',
          row.productName,
          row.supplier || '',
          row.category,
          row.currentStock ?? '',
          qty,
          row.unit || '',
          row.unitRate ?? '',
          totalVal,
          row.priorityLabel,
          row.reason,
        ]
          .map(escapeCsvCell)
          .join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const aid = reorderLatest?.analysis_id || riskLatest?.analysis_id || analytics?.analysis_id || 'latest';
    a.download = `compass_po_${aid}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Downloaded PO CSV for ${selectedRows.length} selected items.`);
  };

  const handleCopyList = async () => {
    if (selectedRows.length === 0) {
      showToast('Select at least one product to copy.');
      return;
    }
    const lines = selectedRows.map((row) => {
      const qty = getEffectiveQty(row);
      const unitPart = row.unit ? ` ${row.unit}` : '';
      const valPart =
        qty > 0 && row.unitRate !== null && Number.isFinite(row.unitRate)
          ? ` (${formatWholeINR(qty * row.unitRate)})`
          : '';
      const supplierPart = row.supplier ? ` — ${row.supplier}` : '';
      return `${row.productName}: ${qty.toLocaleString('en-IN')}${unitPart}${valPart}${supplierPart}`;
    });
    const text = [
      `COMPASS Draft Purchase List (${selectedRows.length} items)`,
      `Estimated total: ${formatWholeINR(stickyStats.totalValue)}${
        stickyStats.unpricedCount > 0 ? ` (${stickyStats.unpricedCount} unpriced)` : ''
      }`,
      '',
      ...lines,
    ].join('\n');

    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      copied = copyTextFallback(text);
    }
    if (copied) {
      showToast(`Copied ${selectedRows.length} items to clipboard.`);
    } else {
      showToast('Clipboard access blocked in this browser window.');
    }
  };

  // Drawer open & close
  const openDrawer = useCallback(
    async (row: UnifiedRow) => {
      setDrawerProductId(row.productId);
      setDrawerRiskDetail(null);
      setDrawerReorderDetail(null);
      const aid = reorderLatest?.analysis_id || riskLatest?.analysis_id || analytics?.analysis_id;
      if (!aid) return;

      setDrawerLoading(true);
      try {
        const [riskRes, reorderRes] = await Promise.allSettled([
          getProductRiskDetailApi(row.productId, aid),
          getProductReorderDetailApi(row.productId, aid),
        ]);
        setDrawerRiskDetail(riskRes.status === 'fulfilled' ? riskRes.value : null);
        setDrawerReorderDetail(reorderRes.status === 'fulfilled' ? reorderRes.value : null);
      } finally {
        setDrawerLoading(false);
      }
    },
    [reorderLatest?.analysis_id, riskLatest?.analysis_id, analytics?.analysis_id],
  );

  const closeDrawer = useCallback(() => {
    setDrawerProductId(null);
    setDrawerRiskDetail(null);
    setDrawerReorderDetail(null);
  }, []);

  useEffect(() => {
    if (drawerProductId === null) return;
    drawerCloseRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerProductId, closeDrawer]);

  const drawerRow = useMemo(
    () => (drawerProductId !== null ? unifiedRows.find((r) => r.productId === drawerProductId) ?? null : null),
    [drawerProductId, unifiedRows],
  );

  const hasAnyAnalysis = Boolean(
    analytics?.has_analysis || riskLatest?.has_risk_analysis || reorderLatest?.has_reorder_analysis,
  );
  const updatedLabel = formatShortDate(
    reorderLatest?.calculated_at || riskLatest?.detected_at || analytics?.completed_at || analytics?.created_at,
  );

  // --- Signed-out state ---
  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <section className="flex flex-col gap-6">
        <header className="flex items-center justify-between border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Recommendations</h1>
        </header>
        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[32px] text-ink-subtle" aria-hidden="true">
            lock
          </span>
          <h2 className="font-display text-section-title text-ink">Sign in to view recommendations</h2>
          <p className="font-body text-body-md text-ink-muted max-w-md">
            Connect to your account to review reorder quantities, stock discrepancies, and excess or slow-moving inventory.
          </p>
        </div>
      </section>
    );
  }

  // --- Initial loading skeleton ---
  if (loading && !hasAnyAnalysis) {
    return (
      <section aria-busy="true" aria-label="Loading recommendations" className="flex flex-col gap-6">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="h-7 w-48 rounded bg-rail animate-pulse" />
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
          </div>
        </div>
        <div className="bg-surface border border-line rounded-lg h-24 animate-pulse" />
        <div className="bg-surface border border-line rounded-lg h-96 animate-pulse" />
      </section>
    );
  }

  // --- Empty state when no analysis exists ---
  if (!hasAnyAnalysis) {
    return (
      <section className="flex flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex flex-wrap items-baseline gap-3 min-w-0">
            <h1 className="font-display text-page-title text-ink whitespace-nowrap">Recommendations</h1>
            <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">No analysis run yet</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasProcessedBatches && (
              <button
                type="button"
                disabled={runningWorkflow}
                onClick={() => void handleRunFullAnalysis()}
                className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  play_arrow
                </span>
                <span>{runningWorkflow ? 'Running…' : 'Run Analysis'}</span>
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
              onClick={() => void loadWorkspaceData()}
              className="font-label text-label-sm underline whitespace-nowrap cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[36px] text-ink-subtle" aria-hidden="true">
            fact_check
          </span>
          <h2 className="font-display text-section-title text-ink">
            {hasProcessedBatches
              ? 'Your uploaded data is ready for recommendations'
              : 'Import inventory data to generate recommendations'}
          </h2>
          <p className="font-body text-body-md text-ink-muted max-w-lg">
            {hasProcessedBatches
              ? 'Run analysis to generate reorder quantities, negative stock checks, and excess or slow-moving lists.'
              : 'Upload your sales, purchase, and stock snapshot files to build an actionable purchase list.'}
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className={`flex flex-col gap-6 min-w-0 ${stickyStats.count > 0 ? 'pb-20' : 'pb-6'}`}>
      {/* Header matching HomePage */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">Recommendations</h1>
          <span className="font-body text-body-sm text-ink-muted whitespace-nowrap">
            {unifiedRows.length.toLocaleString('en-IN')} products evaluated
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {updatedLabel && updatedLabel !== '—' && (
            <span className="font-body text-body-sm text-ink-subtle hidden md:inline whitespace-nowrap">
              Updated {updatedLabel}
            </span>
          )}
          <button
            type="button"
            disabled={runningWorkflow}
            onClick={() => void handleRunFullAnalysis()}
            className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            <span>{runningWorkflow ? 'Recalculating…' : 'Recalculate'}</span>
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

      {/* Error banner */}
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
            onClick={() => void loadWorkspaceData()}
            className="font-label text-label-sm underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Summary strip matching HomePage KPI strip */}
      <section
        aria-label="Recommendations summary"
        className="bg-surface border border-line rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <button
          type="button"
          onClick={() => setActiveTab('to_order')}
          className="px-5 py-4 flex flex-col gap-1 text-left hover:bg-surface-muted transition-colors cursor-pointer"
          title={formatExactINR(summaryStats.toOrderValue)}
        >
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">To reorder</span>
          <div className="flex items-baseline justify-between gap-3">
            <AnimatedNumber
              value={summaryStats.toOrderCount}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
            <span className="font-mono text-[15px] font-medium text-ink tabular-nums whitespace-nowrap">
              {summaryStats.toOrderValue > 0 ? formatCompactINR(summaryStats.toOrderValue, '—') : '—'}
            </span>
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {summaryStats.unpricedOrderCount > 0
              ? `${summaryStats.unpricedOrderCount.toLocaleString('en-IN')} missing purchase rate`
              : 'Estimated order value'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('check_stock')}
          className="px-5 py-4 flex flex-col gap-1 text-left hover:bg-surface-muted transition-colors cursor-pointer"
        >
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Check stock</span>
          <AnimatedNumber
            value={summaryStats.checkStockCount}
            className={`font-mono text-kpi tabular-nums tracking-tight ${
              summaryStats.checkStockCount > 0 ? 'text-danger' : 'text-ink'
            }`}
          />
          <span className="font-body text-body-sm text-ink-muted">
            Negative stock — no qty suggested
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('excess_slow')}
          className="px-5 py-4 flex flex-col gap-1 text-left hover:bg-surface-muted transition-colors cursor-pointer"
          title={summaryStats.excessSlowValue > 0 ? formatExactINR(summaryStats.excessSlowValue) : undefined}
        >
          <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">Excess and slow</span>
          <div className="flex items-baseline justify-between gap-3">
            <AnimatedNumber
              value={summaryStats.excessSlowCount}
              className="font-mono text-kpi text-ink tabular-nums tracking-tight"
            />
            {summaryStats.excessSlowValue > 0 && (
              <span className="font-mono text-[15px] font-medium text-warn tabular-nums whitespace-nowrap">
                {formatCompactINR(summaryStats.excessSlowValue, '—')}
              </span>
            )}
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums">
            {excessItems.length.toLocaleString('en-IN')} excess · {slowItems.length.toLocaleString('en-IN')} slow ·{' '}
            {deadItems.length.toLocaleString('en-IN')} dead
          </span>
        </button>
      </section>

      {/* Shared tabs + toolbar strip */}
      <section className="bg-surface border border-line rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-md bg-rail/80 p-0.5 border border-line" role="tablist">
          {(
            [
              { id: 'to_order' as const, label: 'To Order', count: tabBuckets.toOrder.length },
              { id: 'check_stock' as const, label: 'Check Stock', count: tabBuckets.checkStock.length },
              { id: 'excess_slow' as const, label: 'Excess & Slow', count: tabBuckets.excessSlow.length },
              { id: 'all' as const, label: 'All', count: tabBuckets.all.length },
            ] as const
          ).map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-sm transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 border ${
                  isSelected
                    ? 'bg-surface text-ink border-line font-semibold'
                    : 'text-ink-muted hover:text-ink border-transparent'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11.5px] tabular-nums ${
                    tab.id === 'check_stock' && tab.count > 0 && !isSelected
                      ? 'text-danger'
                      : isSelected
                        ? 'text-ink-muted'
                        : 'text-ink-subtle'
                  }`}
                >
                  {tab.count.toLocaleString('en-IN')}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="relative">
            <span
              className="material-symbols-outlined text-[16px] text-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products…"
              aria-label="Search products"
              className="pl-8 pr-3 py-1.5 w-[200px] sm:w-[220px] rounded-md border border-line bg-surface text-ink placeholder:text-ink-subtle font-body text-body-sm focus:outline-none focus:border-ink/40"
            />
          </div>

          {showCategoryFilter && (
            <EditorialSelect
              ariaLabel="Category filter"
              size="sm"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'All Categories', label: 'All Categories' },
                ...categoryOptions.map((c) => ({ value: c, label: c })),
              ]}
              className="min-w-[140px]"
            />
          )}

          <EditorialSelect
            ariaLabel="Sort recommendations"
            size="sm"
            value={sortBy}
            onChange={(v) => setSortBy(v as SortKey)}
            options={[
              { value: 'priority', label: 'Sort: Priority' },
              { value: 'value_desc', label: 'Sort: Est. value' },
              { value: 'qty_desc', label: 'Sort: Qty' },
              { value: 'stock_asc', label: 'Sort: Lowest stock' },
              { value: 'name_asc', label: 'Sort: Name' },
            ]}
            className="min-w-[148px]"
          />
        </div>
      </section>

      {/* To Order tab: 70% table / 30% supplier panel (stacked on small screens). Other tabs: full width */}
      <div
        className={
          activeTab === 'to_order'
            ? 'grid grid-cols-1 lg:grid-cols-10 gap-4 items-start min-w-0'
            : 'flex flex-col min-w-0'
        }
      >
        {/* Table card */}
        <section
          className={`bg-surface border border-line rounded-lg flex flex-col min-w-0 ${
            activeTab === 'to_order' ? 'lg:col-span-7' : 'w-full'
          }`}
        >
          {/* Context note when viewing All while negative stock exists */}
          {activeTab === 'all' && tabBuckets.checkStock.length > 0 && (
            <div className="px-5 py-2 border-b border-line bg-surface-muted font-body text-[12px] text-ink-muted flex items-center justify-between gap-3 rounded-t-lg">
              <span>
                {tabBuckets.checkStock.length.toLocaleString('en-IN')} negative-stock{' '}
                {tabBuckets.checkStock.length === 1 ? 'item is' : 'items are'} listed only in Check Stock.
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('check_stock')}
                className="font-label text-label-sm text-danger hover:underline whitespace-nowrap cursor-pointer"
              >
                Open Check Stock
              </button>
            </div>
          )}

          {/* Active supplier filter chip strip on To Order */}
          {activeTab === 'to_order' && selectedSupplierFilter && (
            <div className="px-5 py-2 border-b border-line bg-accent-soft/50 font-body text-[12px] text-ink flex items-center justify-between gap-3 rounded-t-lg">
              <span className="truncate">
                Filtered by supplier:{' '}
                <strong className="font-label font-semibold">
                  {selectedSupplierFilter === '__NO_SUPPLIER__'
                    ? 'No supplier recorded'
                    : selectedSupplierFilter}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedSupplierFilter(null)}
                className="font-label text-label-sm text-accent hover:underline whitespace-nowrap cursor-pointer shrink-0"
              >
                Clear
              </button>
            </div>
          )}

          {/* Table */}
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[640px]">
              <thead>
                <tr className="border-b border-line bg-surface-muted/70">
                  <th className="w-10 px-4 py-2.5 text-center">
                    {activeTab !== 'check_stock' && (
                      <input
                        type="checkbox"
                        aria-label="Select all visible orderable items"
                        checked={allSelectableChecked}
                        onChange={toggleSelectAll}
                        disabled={selectableFiltered.length === 0}
                      />
                    )}
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium">Product</th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[112px]">
                    Stock
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[104px]">
                    Qty
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium w-[116px]">
                    Priority
                  </th>
                  <th className="px-5 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[116px]">
                    Est. value
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-14 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                          inventory_2
                        </span>
                        <div className="font-label text-label-md text-ink">
                          {search || categoryFilter !== 'All Categories' || selectedSupplierFilter
                            ? 'No matching products'
                            : activeTab === 'check_stock'
                              ? 'No negative stock items found'
                              : activeTab === 'excess_slow'
                                ? 'No excess or slow-moving products flagged'
                                : activeTab === 'to_order'
                                  ? 'No products need reordering right now'
                                  : 'No products evaluated yet'}
                        </div>
                        {(search || categoryFilter !== 'All Categories' || selectedSupplierFilter) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearch('');
                              setCategoryFilter('All Categories');
                              setSelectedSupplierFilter(null);
                            }}
                            className="font-label text-label-sm text-accent hover:underline mt-1 cursor-pointer"
                          >
                            Clear filters
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row) => {
                    const isChecked = !row.isNegativeStock && selectedIds.has(row.productId);
                    const qty = getEffectiveQty(row);
                    const estValue = getRowEstValue(row);
                    const pres = priorityPresentation(row.priorityKey);
                    const plainLine = buildShortPlainLine(row);
                    const rop = row.reorderItem?.reorder_point ?? null;
                    const showStockBar =
                      !row.isNegativeStock &&
                      row.currentStock !== null &&
                      rop !== null &&
                      Number.isFinite(rop) &&
                      rop > 0;
                    const rawStockPct =
                      showStockBar && rop && row.currentStock !== null
                        ? Math.round((row.currentStock / rop) * 100)
                        : 0;
                    const stockBarWidthPct =
                      row.currentStock !== null && row.currentStock <= 0
                        ? 0
                        : Math.max(4, Math.min(100, rawStockPct));
                    const stockBarColor =
                      row.priorityKey === 'CRITICAL'
                        ? 'bg-danger'
                        : row.priorityKey === 'HIGH'
                          ? 'bg-warn'
                          : 'bg-[#9CA3AF]';

                    return (
                      <tr
                        key={row.productId}
                        onClick={() => void openDrawer(row)}
                        className={`hover:bg-surface-muted/80 transition-colors cursor-pointer ${
                          isChecked ? 'bg-accent-soft/40' : ''
                        }`}
                      >
                        <td
                          className="px-4 py-3 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.isNegativeStock ? (
                            <span className="text-ink-subtle font-mono text-[12px]" aria-hidden="true">
                              —
                            </span>
                          ) : (
                            <input
                              type="checkbox"
                              aria-label={`Select ${row.productName}`}
                              checked={isChecked}
                              onChange={() => toggleSelectRow(row)}
                            />
                          )}
                        </td>

                        <td className="px-3 py-3 min-w-[200px] max-w-[380px]">
                          <div className="font-label text-label-md text-ink truncate" title={row.productName}>
                            {row.productName}
                          </div>
                          <div
                            className="font-body text-[12px] text-ink-muted truncate mt-0.5"
                            title={row.reason}
                          >
                            {plainLine}
                          </div>
                        </td>

                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <div
                            className={`font-mono text-mono-sm tabular-nums ${
                              row.isNegativeStock ? 'text-danger font-semibold' : 'text-ink'
                            }`}
                          >
                            {row.currentStock !== null
                              ? formatQuantity(row.currentStock, row.unit)
                              : '—'}
                          </div>
                          {showStockBar && (
                            <div
                              className="mt-1.5 h-1 w-[76px] ml-auto rounded-full bg-rail overflow-hidden"
                              title={`Stock ${formatQuantity(row.currentStock, row.unit)} vs reorder point ${formatQuantity(rop, row.unit)} (${Math.max(0, rawStockPct)}%)`}
                            >
                              <div
                                className={`h-full rounded-full ${stockBarColor}`}
                                style={{ width: `${stockBarWidthPct}%` }}
                              />
                            </div>
                          )}
                        </td>

                        <td
                          className="px-3 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.isNegativeStock ? (
                            <span className="font-mono text-mono-sm text-ink-subtle">—</span>
                          ) : (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`Order quantity for ${row.productName}`}
                              value={qty}
                              onChange={(e) => handleQtyChange(row.productId, e.target.value)}
                              className="w-20 px-2 py-1 text-right rounded-sm border border-line bg-surface font-mono text-mono-sm text-ink tabular-nums focus:outline-none focus:border-ink/40"
                            />
                          )}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 font-label text-label-sm ${pres.textClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pres.dotClass}`} aria-hidden="true" />
                            <span>{row.priorityLabel}</span>
                          </span>
                        </td>

                        <td
                          className="px-5 py-3 text-right font-mono text-mono-sm text-ink tabular-nums whitespace-nowrap"
                          title={estValue !== null ? formatExactINR(estValue) : undefined}
                        >
                          {estValue !== null ? formatCompactINR(estValue, '—') : '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Show more footer for large catalogs */}
          {filteredRows.length > visibleRows.length && (
            <div className="px-5 py-3 border-t border-line flex items-center justify-between gap-3 bg-surface-muted/40">
              <span className="font-body text-body-sm text-ink-muted tabular-nums">
                Showing {visibleRows.length.toLocaleString('en-IN')} of{' '}
                {filteredRows.length.toLocaleString('en-IN')} products
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + INITIAL_VISIBLE_ROWS)}
                  className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                >
                  Show {Math.min(INITIAL_VISIBLE_ROWS, filteredRows.length - visibleRows.length)} more
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filteredRows.length)}
                  className="font-label text-label-sm text-ink-muted hover:text-ink hover:underline cursor-pointer"
                >
                  Show all
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Side panel on To Order tab only: Order value by supplier */}
        {activeTab === 'to_order' && (
          <aside className="lg:col-span-3 bg-surface border border-line rounded-lg p-5 flex flex-col gap-4 min-w-0">
            <header className="flex items-baseline justify-between gap-2 min-w-0">
              <h2 className="font-display text-section-title text-ink">Order value by supplier</h2>
              {selectedSupplierFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedSupplierFilter(null)}
                  className="font-label text-label-sm text-accent hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </header>

            {supplierOrderBreakdown.length === 0 ? (
              <p className="font-body text-body-sm text-ink-muted">
                No supplier order values available yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {supplierOrderBreakdown.map((sup) => {
                  const isActive = selectedSupplierFilter === sup.key;
                  const widthPct =
                    sup.value > 0 ? Math.max(4, Math.round((sup.value / maxSupplierValue) * 100)) : 0;
                  return (
                    <button
                      key={sup.key}
                      type="button"
                      onClick={() =>
                        setSelectedSupplierFilter((prev) => (prev === sup.key ? null : sup.key))
                      }
                      aria-pressed={isActive}
                      title={`${sup.label} · ${sup.count.toLocaleString('en-IN')} ${sup.count === 1 ? 'item' : 'items'}${
                        sup.unpricedCount > 0 ? ` (${sup.unpricedCount} missing rate)` : ''
                      }`}
                      className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors cursor-pointer flex flex-col gap-1.5 ${
                        isActive
                          ? 'bg-accent-soft/60 border-accent/35'
                          : 'bg-transparent border-transparent hover:bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-3 min-w-0">
                        <span
                          className={`font-label text-label-sm truncate ${
                            isActive ? 'text-ink font-semibold' : sup.hasSupplier ? 'text-ink' : 'text-ink-muted'
                          }`}
                        >
                          {sup.label}
                        </span>
                        <span className="font-mono text-[12px] text-ink tabular-nums whitespace-nowrap shrink-0">
                          {sup.value > 0 ? formatCompactINR(sup.value, '—') : '—'}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-[2px] bg-rail overflow-hidden">
                        <div
                          className={`h-full rounded-[2px] ${
                            !sup.hasSupplier
                              ? 'bg-[#9CA3AF]'
                              : isActive
                                ? 'bg-accent'
                                : 'bg-accent/75'
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Sticky bottom action bar — shown ONLY when rows are selected */}
      {stickyStats.count > 0 && (
        <div
          role="region"
          aria-label="Purchase order selection actions"
          className="sticky bottom-0 z-20 -mx-1 px-5 py-3 rounded-lg border border-line bg-surface/95 backdrop-blur shadow-sm flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tabular-nums">
            <span className="font-label text-label-md text-ink">
              {stickyStats.count.toLocaleString('en-IN')} selected
            </span>
            <span
              className="font-mono text-[15px] font-semibold text-ink"
              title={formatExactINR(stickyStats.totalValue)}
            >
              {formatWholeINR(stickyStats.totalValue)}
            </span>
            {stickyStats.unpricedCount > 0 && (
              <span className="font-body text-body-sm text-ink-muted">
                {stickyStats.unpricedCount.toLocaleString('en-IN')} missing rate
              </span>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="font-body text-body-sm text-ink-subtle hover:text-ink underline cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyList()}
              className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-md whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                content_copy
              </span>
              <span>Copy list</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-md whitespace-nowrap cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                download
              </span>
              <span>Download PO (CSV)</span>
            </button>
          </div>
        </div>
      )}

      {/* Product Detail Slide-Over Drawer: Sales, Purchase, Stock */}
      {drawerProductId !== null && drawerRow && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={drawerRow.productName}>
          <div
            className="absolute inset-0 bg-ink/25 animate-backdrop-in"
            onClick={closeDrawer}
          />
          <aside className="relative z-10 w-full max-w-[460px] h-full bg-surface border-l border-line shadow-xl flex flex-col animate-drawer-in">
            <header className="px-6 py-4 border-b border-line flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="font-display text-[18px] leading-[24px] font-semibold text-ink">
                  {drawerRow.productName}
                </h2>
                <p className="font-body text-body-sm text-ink-muted mt-0.5">
                  {[
                    drawerRow.productCode ? `Code ${drawerRow.productCode}` : null,
                    drawerRow.category !== 'Uncategorized' ? drawerRow.category : null,
                    drawerRow.supplier || null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No product code or supplier on record'}
                </p>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={closeDrawer}
                aria-label="Close product details"
                className="p-1.5 rounded-md border border-line text-ink-muted hover:text-ink hover:bg-surface-muted shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-6">
              {drawerLoading && (
                <div className="font-body text-body-sm text-ink-muted">Loading latest details…</div>
              )}

              {/* Why order this + How calculated (at top of drawer) */}
              {(() => {
                const rec = drawerReorderDetail?.recommendation || drawerRow.reorderItem;
                const assumptions = drawerReorderDetail?.assumptions;
                const pres = priorityPresentation(drawerRow.priorityKey);
                const whyText = rec?.reason || drawerRow.reason;

                return (
                  <section className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 border-b border-line pb-1.5">
                        <h3 className="font-label text-label-sm text-ink-muted">Why order this</h3>
                        <span className={`inline-flex items-center gap-1.5 font-label text-[12px] ${pres.textClass}`}>
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pres.dotClass}`} aria-hidden="true" />
                          <span>{drawerRow.priorityLabel}</span>
                        </span>
                      </div>
                      <p className="font-body text-body-sm text-ink leading-relaxed">{whyText}</p>
                    </div>

                    <div className="rounded-md border border-line bg-surface-muted px-3.5 py-3 flex flex-col gap-2">
                      <div className="font-label text-[12px] font-semibold text-ink">How calculated</div>
                      {drawerRow.isNegativeStock ? (
                        <p className="font-body text-[12.5px] text-ink-muted">
                          No order quantity is calculated while stock is negative. Reconcile physical count first.
                        </p>
                      ) : rec ? (
                        <div className="flex flex-col gap-2 font-mono text-[11.5px] text-ink-muted leading-snug">
                          {assumptions?.safety_stock_formula && (
                            <div>
                              <span className="font-body text-ink-subtle block">Safety stock</span>
                              <span className="text-ink">
                                {assumptions.safety_stock_formula}
                                {rec.safety_stock !== null ? ` = ${formatQuantity(rec.safety_stock, drawerRow.unit)}` : ''}
                              </span>
                            </div>
                          )}
                          <div>
                            <span className="font-body text-ink-subtle block">Reorder point</span>
                            <span className="text-ink">
                              {assumptions?.reorder_point_formula || 'Lead-time demand + Safety stock'}
                              {rec.lead_time_demand !== null &&
                              rec.safety_stock !== null &&
                              rec.reorder_point !== null
                                ? ` (${formatQuantity(rec.lead_time_demand, drawerRow.unit)} + ${formatQuantity(rec.safety_stock, drawerRow.unit)} = ${formatQuantity(rec.reorder_point, drawerRow.unit)})`
                                : rec.reorder_point !== null
                                  ? ` = ${formatQuantity(rec.reorder_point, drawerRow.unit)}`
                                  : ''}
                            </span>
                          </div>
                          <div>
                            <span className="font-body text-ink-subtle block">Order qty</span>
                            <span className="text-ink">
                              {assumptions?.order_quantity_formula || 'Target stock − Current stock'}
                              {rec.target_stock !== null && rec.current_stock !== null
                                ? ` (${formatQuantity(rec.target_stock, drawerRow.unit)} − ${formatQuantity(rec.current_stock, drawerRow.unit)} → ${formatQuantity(rec.suggested_quantity, drawerRow.unit)})`
                                : ` = ${formatQuantity(rec.suggested_quantity, drawerRow.unit)}`}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <p className="font-body text-[12.5px] text-ink-muted">
                          Formula details are unavailable for this product.
                        </p>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* Sales section */}
              <section className="flex flex-col gap-2.5">
                <h3 className="font-label text-label-sm text-ink-muted border-b border-line pb-1.5">
                  Sales
                </h3>
                {drawerRow.productItem ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Total sold</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {formatQuantity(drawerRow.productItem.sales_quantity, drawerRow.unit || 'units')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Sales value</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {formatWholeINR(drawerRow.productItem.sales_value)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Avg monthly demand</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {formatQuantity(drawerRow.productItem.avg_monthly_demand, drawerRow.unit || 'units')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Transactions</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {drawerRow.productItem.sales_transactions.toLocaleString('en-IN')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Avg selling rate</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {drawerRow.productItem.avg_selling_rate !== null
                          ? formatExactINR(drawerRow.productItem.avg_selling_rate)
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Last sale date</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {formatShortDate(drawerRow.productItem.last_sale_date)}
                      </dd>
                    </div>
                  </dl>
                ) : drawerRiskDetail?.product_risk ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Total sold</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {drawerRiskDetail.product_risk.sales_quantity !== null
                          ? formatQuantity(drawerRiskDetail.product_risk.sales_quantity, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Avg monthly demand</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {drawerRiskDetail.product_risk.avg_monthly_demand !== null
                          ? formatQuantity(drawerRiskDetail.product_risk.avg_monthly_demand, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Last sale date</dt>
                      <dd className="font-mono text-ink tabular-nums">
                        {formatShortDate(drawerRiskDetail.product_risk.last_sale_date)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Movement</dt>
                      <dd className="font-body text-ink">
                        {drawerRiskDetail.product_risk.movement_class?.replace('_', ' ') || '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="font-body text-body-sm text-ink-muted">
                    Sales history unavailable for this product in the loaded dataset.
                  </p>
                )}
              </section>

              {/* Purchase section */}
              <section className="flex flex-col gap-2.5">
                <h3 className="font-label text-label-sm text-ink-muted border-b border-line pb-1.5">
                  Purchase
                </h3>
                {drawerRow.productItem || drawerReorderDetail?.recommendation ? (
                  <>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Total purchased</dt>
                        <dd className="font-mono text-ink tabular-nums">
                          {drawerRow.productItem
                            ? formatQuantity(drawerRow.productItem.purchase_quantity, drawerRow.unit || 'units')
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Purchase value</dt>
                        <dd className="font-mono text-ink tabular-nums">
                          {drawerRow.productItem
                            ? formatWholeINR(drawerRow.productItem.purchase_value)
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Latest / avg rate</dt>
                        <dd className="font-mono text-ink tabular-nums">
                          {drawerReorderDetail?.recommendation.estimated_unit_rate !== undefined &&
                          drawerReorderDetail?.recommendation.estimated_unit_rate !== null
                            ? formatExactINR(drawerReorderDetail.recommendation.estimated_unit_rate)
                            : drawerRow.productItem?.avg_purchase_rate !== null &&
                                drawerRow.productItem?.avg_purchase_rate !== undefined
                              ? formatExactINR(drawerRow.productItem.avg_purchase_rate)
                              : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Primary supplier</dt>
                        <dd className="font-body text-ink">
                          {drawerReorderDetail?.recommendation.suggested_supplier ||
                            drawerRow.productItem?.primary_supplier ||
                            '—'}
                        </dd>
                      </div>
                    </dl>
                    {drawerReorderDetail?.recommendation.supplier_options &&
                      drawerReorderDetail.recommendation.supplier_options.length > 0 && (
                        <div className="mt-1 border border-line rounded-md divide-y divide-line">
                          {drawerReorderDetail.recommendation.supplier_options.map((sup) => (
                            <div
                              key={sup.supplier_name}
                              className="px-3 py-2 flex items-center justify-between gap-3 text-[12.5px]"
                            >
                              <div className="min-w-0">
                                <div className="font-label text-ink truncate">{sup.supplier_name}</div>
                                <div className="font-body text-ink-subtle">
                                  Last purchase {formatShortDate(sup.last_purchase_date)}
                                </div>
                              </div>
                              <div className="font-mono text-ink tabular-nums shrink-0">
                                {sup.latest_rate !== null ? formatExactINR(sup.latest_rate) : '—'}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                  </>
                ) : (
                  <p className="font-body text-body-sm text-ink-muted">
                    Purchase history unavailable for this product in the loaded dataset.
                  </p>
                )}
              </section>

              {/* Stock section */}
              <section className="flex flex-col gap-2.5">
                <h3 className="font-label text-label-sm text-ink-muted border-b border-line pb-1.5">
                  Stock
                </h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
                  <div>
                    <dt className="text-ink-subtle font-body text-[12px]">Current stock</dt>
                    <dd
                      className={`font-mono tabular-nums ${
                        drawerRow.isNegativeStock ? 'text-danger font-semibold' : 'text-ink'
                      }`}
                    >
                      {drawerRow.currentStock !== null
                        ? formatQuantity(drawerRow.currentStock, drawerRow.unit || 'units')
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle font-body text-[12px]">Stock value</dt>
                    <dd className="font-mono text-ink tabular-nums">
                      {drawerRow.stockValue !== null ? formatWholeINR(drawerRow.stockValue) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle font-body text-[12px]">Days until stockout</dt>
                    <dd className="font-mono text-ink tabular-nums">
                      {drawerRiskDetail?.product_risk.stockout_risk?.days_until_stockout !== undefined &&
                      drawerRiskDetail?.product_risk.stockout_risk?.days_until_stockout !== null
                        ? `${Math.round(drawerRiskDetail.product_risk.stockout_risk.days_until_stockout)} days`
                        : drawerRow.stockoutItem?.days_until_stockout !== undefined &&
                            drawerRow.stockoutItem?.days_until_stockout !== null
                          ? `${Math.round(drawerRow.stockoutItem.days_until_stockout)} days`
                          : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle font-body text-[12px]">Snapshot date</dt>
                    <dd className="font-mono text-ink tabular-nums">
                      {formatShortDate(
                        drawerRiskDetail?.product_risk.stock_date ||
                          drawerRow.productItem?.stock_date ||
                          analytics?.summary?.stock_snapshot_date,
                      )}
                    </dd>
                  </div>
                  {!drawerRow.isNegativeStock && (
                    <>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Order qty</dt>
                        <dd className="font-mono text-ink tabular-nums">
                          {formatQuantity(getEffectiveQty(drawerRow), drawerRow.unit || 'units')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Reorder point</dt>
                        <dd className="font-mono text-ink tabular-nums">
                          {drawerReorderDetail?.recommendation.reorder_point !== undefined &&
                          drawerReorderDetail?.recommendation.reorder_point !== null
                            ? formatQuantity(drawerReorderDetail.recommendation.reorder_point, drawerRow.unit)
                            : drawerRow.reorderItem?.reorder_point !== undefined &&
                                drawerRow.reorderItem?.reorder_point !== null
                              ? formatQuantity(drawerRow.reorderItem.reorder_point, drawerRow.unit)
                              : '—'}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>

                {drawerRiskDetail?.product_risk.excess_stock && (
                  <div className="border border-warn/25 rounded-md bg-warn-soft px-3.5 py-2.5 font-body text-body-sm text-warn">
                    <div className="font-label font-semibold">
                      Excess stock: {formatQuantity(drawerRiskDetail.product_risk.excess_stock.excess_quantity, drawerRow.unit)}
                    </div>
                    <div className="mt-0.5 text-ink-muted">
                      {drawerRiskDetail.product_risk.excess_stock.reason}
                    </div>
                  </div>
                )}

                {drawerRiskDetail?.product_risk.slow_dead_status && (
                  <div className="border border-warn/25 rounded-md bg-warn-soft px-3.5 py-2.5 font-body text-body-sm text-warn">
                    <div className="font-label font-semibold">
                      {drawerRiskDetail.product_risk.slow_dead_status.status.replace('_', ' ')}
                    </div>
                    <div className="mt-0.5 text-ink-muted">
                      {drawerRiskDetail.product_risk.slow_dead_status.reason}
                    </div>
                  </div>
                )}
              </section>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
