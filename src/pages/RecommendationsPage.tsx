import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

type RecWorkspaceTab = 'to_order' | 'check_stock' | 'excess_slow';
type SortKey = 'priority' | 'stock_value_desc' | 'value_desc' | 'qty_desc' | 'stock_asc' | 'name_asc';
type ExcessSlowChip = 'all' | 'dead' | 'slow' | 'excess';

const MOVEMENT_CLASSES = ['FAST_MOVING', 'MEDIUM_MOVING', 'SLOW_MOVING', 'NON_MOVING'] as const;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
const TABLE_PAGE_SIZE = 10;
const NO_SUPPLIER_KEY = '__NO_SUPPLIER__';

function getDefaultSortForTab(tab: RecWorkspaceTab): SortKey {
  if (tab === 'check_stock') return 'stock_asc';
  if (tab === 'excess_slow') return 'stock_value_desc';
  return 'priority';
}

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

function formatPlainNum(value: number | null | undefined, roundWhole = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (roundWhole) return Math.round(value).toLocaleString('en-IN');
  const rounded = Math.abs(value) >= 10 || Number.isInteger(value) ? Math.round(value) : Number(value.toFixed(1));
  return rounded.toLocaleString('en-IN');
}

function getUrgencyDays(row: UnifiedRow): number {
  if (row.currentStock === 0) return 0;
  const days = row.stockoutItem?.days_until_stockout;
  if (days !== null && days !== undefined && Number.isFinite(days)) {
    return Math.max(0, Math.round(days));
  }
  return Number.POSITIVE_INFINITY;
}

function getDaysLeftBadge(row: UnifiedRow): { label: string; className: string } {
  const toneClass =
    row.priorityKey === 'CRITICAL'
      ? 'bg-danger-soft text-danger border-danger/20'
      : row.priorityKey === 'HIGH'
        ? 'bg-warn-soft text-warn border-warn/20'
        : 'bg-rail text-ink-muted border-line';

  if (row.currentStock === 0) {
    return { label: 'Out of stock', className: toneClass };
  }
  const days = row.stockoutItem?.days_until_stockout;
  if (days !== null && days !== undefined && Number.isFinite(days)) {
    const rounded = Math.max(0, Math.round(days));
    if (rounded === 0) {
      return { label: 'Runs out today', className: toneClass };
    }
    return {
      label: `${rounded} ${rounded === 1 ? 'day' : 'days'} left`,
      className: toneClass,
    };
  }
  return { label: row.priorityLabel, className: toneClass };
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

function getTabFromUrlOrStorage(): RecWorkspaceTab {
  try {
    const hash = window.location.hash;
    const query = hash.includes('?') ? hash.split('?')[1] : '';
    const tabParam = new URLSearchParams(query).get('tab');
    if (tabParam === 'excess' || tabParam === 'slow' || tabParam === 'dead' || tabParam === 'excess_slow') {
      return 'excess_slow';
    }
    if (tabParam === 'check_stock') return 'check_stock';
    if (tabParam === 'to_order') return 'to_order';

    const saved = window.sessionStorage.getItem('compass_rec_initial_tab');
    if (saved === 'excess' || saved === 'slow' || saved === 'dead' || saved === 'excess_slow') {
      return 'excess_slow';
    }
    if (saved === 'check_stock') return 'check_stock';
  } catch {
    // Ignore storage access errors
  }
  return 'to_order';
}

function getProductIdFromUrl(): number | null {
  try {
    const hash = window.location.hash;
    const query = hash.includes('?') ? hash.split('?')[1] : '';
    const raw = new URLSearchParams(query).get('product');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function getExplicitTabFromUrl(): RecWorkspaceTab | null {
  try {
    const hash = window.location.hash;
    const query = hash.includes('?') ? hash.split('?')[1] : '';
    const tabParam = new URLSearchParams(query).get('tab');
    if (tabParam === 'excess' || tabParam === 'slow' || tabParam === 'dead' || tabParam === 'excess_slow') {
      return 'excess_slow';
    }
    if (tabParam === 'check_stock') return 'check_stock';
    if (tabParam === 'to_order') return 'to_order';
  } catch {
    // Ignore URL errors
  }
  return null;
}

interface DrawerHint {
  productId: number;
  productName: string;
  unit: string | null;
}

function readDrawerHint(productId: number): DrawerHint | null {
  try {
    const raw = window.sessionStorage.getItem('compass_rec_drawer_hint');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DrawerHint>;
    if (parsed.productId === productId && typeof parsed.productName === 'string' && parsed.productName.trim()) {
      return {
        productId,
        productName: parsed.productName.trim(),
        unit: typeof parsed.unit === 'string' ? parsed.unit : null,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function clearDrawerHint() {
  try {
    window.sessionStorage.removeItem('compass_rec_drawer_hint');
  } catch {
    // Ignore storage errors
  }
}

export const RecommendationsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    consumePendingScrollY,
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

  const [activeTab, setActiveTab] = useState<RecWorkspaceTab>(getTabFromUrlOrStorage);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All Categories');
  const [supplierFilter, setSupplierFilter] = useState('All Suppliers');
  const [excessSlowFilter, setExcessSlowFilter] = useState<ExcessSlowChip>('all');
  const [sortBy, setSortBy] = useState<SortKey>(() => getDefaultSortForTab(getTabFromUrlOrStorage()));
  const [currentPage, setCurrentPage] = useState(1);

  // To Order rows are ticked by default; track only unticked product IDs
  const [excludedOrderIds, setExcludedOrderIds] = useState<Set<number>>(new Set());
  const [supplierOpenOverrides, setSupplierOpenOverrides] = useState<Record<string, boolean>>({});
  const [qtyOverrides, setQtyOverrides] = useState<Record<number, number>>({});

  const [drawerProductId, setDrawerProductId] = useState<number | null>(null);
  const [drawerTab, setDrawerTab] = useState<'summary' | 'sales' | 'purchase' | 'stock'>('summary');
  const [drawerHint, setDrawerHint] = useState<DrawerHint | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerRiskDetail, setDrawerRiskDetail] = useState<ProductRiskDetailResponse | null>(null);
  const [drawerReorderDetail, setDrawerReorderDetail] = useState<ProductReorderDetailResponse | null>(null);
  const [highlightedProductId, setHighlightedProductId] = useState<number | null>(null);
  const [pendingScrollProductId, setPendingScrollProductId] = useState<number | null>(null);
  const [hashToken, setHashToken] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hash : '',
  );
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const drawerBodyRef = useRef<HTMLDivElement | null>(null);
  const handledProductHashRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const handleTabChange = useCallback((nextTab: RecWorkspaceTab) => {
    setActiveTab(nextTab);
    setSortBy(getDefaultSortForTab(nextTab));
    setExcessSlowFilter('all');
    setCurrentPage(1);
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.removeItem('compass_rec_initial_tab');
    } catch {
      // Ignore storage access errors
    }
    const onHashChange = () => {
      const nextHash = window.location.hash;
      setHashToken(nextHash);
      const nextTab = getTabFromUrlOrStorage();
      setActiveTab(nextTab);
      setSortBy(getDefaultSortForTab(nextTab));
      handledProductHashRef.current = null;
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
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

  // Partition into the 3 tabs — negative stock strictly lives ONLY in Check Stock
  const tabBuckets = useMemo(() => {
    const toOrder = unifiedRows.filter((r) => r.needsReorder && !r.isNegativeStock);
    const checkStock = unifiedRows.filter((r) => r.isNegativeStock);
    const excessSlow = unifiedRows.filter((r) => r.isExcessOrSlow && !r.isNegativeStock);
    return { toOrder, checkStock, excessSlow };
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

  const activeTabBaseRows = useMemo(
    () =>
      activeTab === 'to_order'
        ? tabBuckets.toOrder
        : activeTab === 'check_stock'
          ? tabBuckets.checkStock
          : tabBuckets.excessSlow,
    [activeTab, tabBuckets],
  );

  const supplierOptions = useMemo(() => {
    const names = new Set<string>();
    let hasMissing = false;
    for (const r of activeTabBaseRows) {
      const trimmed = r.supplier?.trim();
      if (trimmed) {
        names.add(trimmed);
      } else {
        hasMissing = true;
      }
    }
    const opts = Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
    if (hasMissing) {
      opts.push({ value: NO_SUPPLIER_KEY, label: 'No supplier recorded' });
    }
    return opts;
  }, [activeTabBaseRows]);

  const showSupplierFilter = activeTab !== 'check_stock' && supplierOptions.length > 0;

  useEffect(() => {
    if (
      supplierFilter !== 'All Suppliers' &&
      !supplierOptions.some((o) => o.value === supplierFilter)
    ) {
      setSupplierFilter('All Suppliers');
    }
  }, [supplierFilter, supplierOptions]);

  const excessSlowChipCounts = useMemo(() => {
    let dead = 0;
    let slow = 0;
    let excess = 0;
    for (const r of tabBuckets.excessSlow) {
      if (r.deadItem) dead += 1;
      if (r.slowItem) slow += 1;
      if (r.excessItem) excess += 1;
    }
    return { all: tabBuckets.excessSlow.length, dead, slow, excess };
  }, [tabBuckets.excessSlow]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, search, categoryFilter, supplierFilter, excessSlowFilter, sortBy]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = activeTabBaseRows.filter((row) => {
      if (activeTab !== 'check_stock' && categoryFilter !== 'All Categories' && row.category !== categoryFilter) return false;
      if (activeTab !== 'check_stock' && supplierFilter !== 'All Suppliers') {
        const rowKey = row.supplier?.trim() || NO_SUPPLIER_KEY;
        if (rowKey !== supplierFilter) return false;
      }
      if (activeTab === 'excess_slow' && excessSlowFilter !== 'all') {
        if (excessSlowFilter === 'dead' && !row.deadItem) return false;
        if (excessSlowFilter === 'slow' && !row.slowItem) return false;
        if (excessSlowFilter === 'excess' && !row.excessItem) return false;
      }
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        (row.productCode && row.productCode.toLowerCase().includes(q)) ||
        (row.supplier && row.supplier.toLowerCase().includes(q)) ||
        row.reason.toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered];
    if (activeTab === 'to_order') {
      sorted.sort((a, b) => {
        const pa = PRIORITY_RANK[a.priorityKey] ?? 9;
        const pb = PRIORITY_RANK[b.priorityKey] ?? 9;
        if (pa !== pb) return pa - pb;
        const da = getUrgencyDays(a);
        const db = getUrgencyDays(b);
        if (da !== db) return da - db;
        const va = getRowEstValue(a) ?? -1;
        const vb = getRowEstValue(b) ?? -1;
        if (vb !== va) return vb - va;
        return a.productName.localeCompare(b.productName);
      });
      return sorted;
    }

    if (activeTab === 'check_stock') {
      sorted.sort((a, b) => {
        const sa = a.currentStock ?? Number.POSITIVE_INFINITY;
        const sb = b.currentStock ?? Number.POSITIVE_INFINITY;
        if (sa !== sb) return sa - sb;
        return a.productName.localeCompare(b.productName);
      });
      return sorted;
    }

    sorted.sort((a, b) => {
      if (sortBy === 'stock_value_desc') {
        const sva = a.stockValue ?? a.excessValue ?? -1;
        const svb = b.stockValue ?? b.excessValue ?? -1;
        if (svb !== sva) return svb - sva;
        return a.productName.localeCompare(b.productName);
      }
      if (sortBy === 'value_desc') {
        return (getRowEstValue(b) ?? -1) - (getRowEstValue(a) ?? -1);
      }
      if (sortBy === 'qty_desc') {
        return getEffectiveQty(b) - getEffectiveQty(a);
      }
      if (sortBy === 'stock_asc') {
        const sa = a.currentStock ?? Number.POSITIVE_INFINITY;
        const sb = b.currentStock ?? Number.POSITIVE_INFINITY;
        if (sa !== sb) return sa - sb;
        return a.productName.localeCompare(b.productName);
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
  }, [
    activeTab,
    activeTabBaseRows,
    search,
    categoryFilter,
    supplierFilter,
    excessSlowFilter,
    sortBy,
    getRowEstValue,
    getEffectiveQty,
  ]);

  const supplierOrderCards = useMemo(() => {
    if (activeTab !== 'to_order') return [];
    const groups = new Map<
      string,
      {
        key: string;
        label: string;
        hasSupplier: boolean;
        rows: UnifiedRow[];
        tickedRows: UnifiedRow[];
        tickedValue: number;
        tickedUnpricedCount: number;
        minPriorityRank: number;
        minUrgencyDays: number;
      }
    >();

    for (const row of filteredRows) {
      const hasSupplier = Boolean(row.supplier && row.supplier.trim());
      const key = hasSupplier ? row.supplier!.trim() : '__NO_SUPPLIER__';
      const label = hasSupplier ? row.supplier!.trim() : 'No supplier recorded';
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          label,
          hasSupplier,
          rows: [],
          tickedRows: [],
          tickedValue: 0,
          tickedUnpricedCount: 0,
          minPriorityRank: Number.POSITIVE_INFINITY,
          minUrgencyDays: Number.POSITIVE_INFINITY,
        };
        groups.set(key, group);
      }

      group.rows.push(row);
      const rank = PRIORITY_RANK[row.priorityKey] ?? 9;
      if (rank < group.minPriorityRank) group.minPriorityRank = rank;
      const urgencyDays = getUrgencyDays(row);
      if (urgencyDays < group.minUrgencyDays) group.minUrgencyDays = urgencyDays;

      if (!excludedOrderIds.has(row.productId)) {
        group.tickedRows.push(row);
        const val = getRowEstValue(row);
        if (val !== null && Number.isFinite(val)) {
          group.tickedValue += val;
        } else if (getEffectiveQty(row) > 0) {
          group.tickedUnpricedCount += 1;
        }
      }
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.minPriorityRank !== b.minPriorityRank) return a.minPriorityRank - b.minPriorityRank;
      if (a.minUrgencyDays !== b.minUrgencyDays) return a.minUrgencyDays - b.minUrgencyDays;
      if (b.tickedValue !== a.tickedValue) return b.tickedValue - a.tickedValue;
      return a.label.localeCompare(b.label);
    });
  }, [activeTab, filteredRows, excludedOrderIds, getRowEstValue, getEffectiveQty]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / TABLE_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIndex = (safePage - 1) * TABLE_PAGE_SIZE;
  const pageEndIndex = Math.min(pageStartIndex + TABLE_PAGE_SIZE, filteredRows.length);

  const pageRows = useMemo(
    () => filteredRows.slice(pageStartIndex, pageStartIndex + TABLE_PAGE_SIZE),
    [filteredRows, pageStartIndex],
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

  const toggleOrderRow = (productId: number) => {
    setExcludedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const toggleSupplierCard = (rows: UnifiedRow[]) => {
    const allTicked = rows.length > 0 && rows.every((r) => !excludedOrderIds.has(r.productId));
    setExcludedOrderIds((prev) => {
      const next = new Set(prev);
      if (allTicked) {
        for (const r of rows) next.add(r.productId);
      } else {
        for (const r of rows) next.delete(r.productId);
      }
      return next;
    });
  };

  const handleQtyChange = (productId: number, raw: string) => {
    if (raw === '') {
      setQtyOverrides((prev) => ({ ...prev, [productId]: 0 }));
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setQtyOverrides((prev) => ({ ...prev, [productId]: Math.round(parsed) }));
  };

  const handleDownloadSupplierCsv = (supplierLabel: string, rowsToExport: UnifiedRow[]) => {
    if (rowsToExport.length === 0) {
      showToast('Tick at least one item to download a CSV.');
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
      'urgency',
      'reason',
    ];
    const lines = [
      header.join(','),
      ...rowsToExport.map((row) => {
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
          getDaysLeftBadge(row).label,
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
    const slug =
      supplierLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'supplier';
    a.download = `compass_po_${slug}_${aid}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Downloaded CSV for ${supplierLabel} (${rowsToExport.length} ${rowsToExport.length === 1 ? 'item' : 'items'}).`);
  };

  const allTickedToOrderRows = useMemo(
    () => supplierOrderCards.flatMap((card) => card.tickedRows),
    [supplierOrderCards],
  );

  const handleDownloadAllTickedCsv = () => {
    if (allTickedToOrderRows.length === 0) {
      showToast('Tick at least one item to download a CSV.');
      return;
    }
    const header = [
      'supplier',
      'product_code',
      'product_name',
      'category',
      'current_stock',
      'order_qty',
      'unit',
      'est_unit_rate',
      'est_total_value',
      'days_left',
    ];
    const lines = [
      header.join(','),
      ...allTickedToOrderRows.map((row) => {
        const qty = getEffectiveQty(row);
        const totalVal =
          qty > 0 && row.unitRate !== null && Number.isFinite(row.unitRate)
            ? Number((qty * row.unitRate).toFixed(2))
            : '';
        return [
          row.supplier?.trim() || 'No supplier recorded',
          row.productCode || '',
          row.productName,
          row.category,
          row.currentStock ?? '',
          qty,
          row.unit || '',
          row.unitRate ?? '',
          totalVal,
          getDaysLeftBadge(row).label,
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
    a.download = `compass_po_all_${aid}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Downloaded CSV for ${allTickedToOrderRows.length} ticked ${allTickedToOrderRows.length === 1 ? 'item' : 'items'}.`);
  };

  const toggleSupplierCardOpen = (key: string, defaultOpen: boolean) => {
    setSupplierOpenOverrides((prev) => {
      const current = Object.prototype.hasOwnProperty.call(prev, key) ? prev[key] : defaultOpen;
      return { ...prev, [key]: !current };
    });
  };

  const handleCopySupplierOrder = async (
    supplierLabel: string,
    rowsToExport: UnifiedRow[],
    totalValue: number,
    unpricedCount: number,
  ) => {
    if (rowsToExport.length === 0) {
      showToast('Tick at least one item to copy.');
      return;
    }
    const lines = rowsToExport.map((row) => {
      const qty = getEffectiveQty(row);
      const unitPart = row.unit ? ` ${row.unit}` : '';
      const valPart =
        qty > 0 && row.unitRate !== null && Number.isFinite(row.unitRate)
          ? ` (${formatWholeINR(qty * row.unitRate)})`
          : '';
      return `${row.productName}: ${qty.toLocaleString('en-IN')}${unitPart}${valPart}`;
    });
    const text = [
      `${supplierLabel} — Purchase Order (${rowsToExport.length} ${rowsToExport.length === 1 ? 'item' : 'items'})`,
      `Estimated total: ${formatWholeINR(totalValue)}${
        unpricedCount > 0 ? ` (${unpricedCount} missing rate)` : ''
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
      showToast(`Copied ${rowsToExport.length} ${rowsToExport.length === 1 ? 'item' : 'items'} for ${supplierLabel}.`);
    } else {
      showToast('Clipboard access blocked in this browser window.');
    }
  };

  // Drawer open & close
  const openDrawerById = useCallback(
    async (productId: number, hint?: DrawerHint | null) => {
      setDrawerProductId(productId);
      setDrawerTab('summary');
      setDrawerHint(hint ?? readDrawerHint(productId));
      setDrawerRiskDetail(null);
      setDrawerReorderDetail(null);
      if (drawerBodyRef.current) {
        drawerBodyRef.current.scrollTop = 0;
      }
      const aid = reorderLatest?.analysis_id || riskLatest?.analysis_id || analytics?.analysis_id;
      if (!aid) return;

      setDrawerLoading(true);
      try {
        const [riskRes, reorderRes] = await Promise.allSettled([
          getProductRiskDetailApi(productId, aid),
          getProductReorderDetailApi(productId, aid),
        ]);
        setDrawerRiskDetail(riskRes.status === 'fulfilled' ? riskRes.value : null);
        setDrawerReorderDetail(reorderRes.status === 'fulfilled' ? reorderRes.value : null);
      } finally {
        setDrawerLoading(false);
      }
    },
    [reorderLatest?.analysis_id, riskLatest?.analysis_id, analytics?.analysis_id],
  );

  const openDrawer = useCallback(
    async (row: UnifiedRow) => {
      await openDrawerById(row.productId, {
        productId: row.productId,
        productName: row.productName,
        unit: row.unit,
      });
    },
    [openDrawerById],
  );

  const closeDrawer = useCallback(() => {
    clearDrawerHint();
    setDrawerProductId(null);
    setDrawerTab('summary');
    setDrawerHint(null);
    setDrawerRiskDetail(null);
    setDrawerReorderDetail(null);
  }, []);

  useEffect(() => {
    if (drawerProductId === null) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0;
    }
    drawerCloseRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerProductId, closeDrawer]);

  useEffect(() => {
    if (drawerProductId === null || !drawerBodyRef.current) return;
    drawerBodyRef.current.scrollTop = 0;
  }, [drawerProductId, drawerTab]);

  const hasAnyAnalysis = Boolean(
    analytics?.has_analysis || riskLatest?.has_risk_analysis || reorderLatest?.has_reorder_analysis,
  );

  // Restore scroll position on Browser Back when not deep-linking to a product
  useEffect(() => {
    if (loading || !hasAnyAnalysis) return;
    if (getProductIdFromUrl()) return;
    const savedY = consumePendingScrollY('recommendations');
    if (savedY === null) return;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, hasAnyAnalysis, hashToken, consumePendingScrollY]);

  // Handle ?product=<id> deep links (including supplier card expand, row highlight, and non-To-Order drawer)
  useEffect(() => {
    if (loading || !hasAnyAnalysis) return;
    const targetProductId = getProductIdFromUrl();
    if (!targetProductId) return;
    const currentHash = window.location.hash || '';
    if (handledProductHashRef.current === currentHash) return;
    handledProductHashRef.current = currentHash;

    const match = unifiedRows.find((r) => r.productId === targetProductId) ?? null;

    if (match) {
      // Ensure filters don't hide the target row
      setSearch('');
      setCategoryFilter('All Categories');
      setSupplierFilter('All Suppliers');
      setExcessSlowFilter('all');

      const explicitTab = getExplicitTabFromUrl();
      const inToOrder = match.needsReorder && !match.isNegativeStock;
      const inCheckStock = match.isNegativeStock;
      const inExcessSlow = match.isExcessOrSlow && !match.isNegativeStock;

      let targetTab: RecWorkspaceTab = activeTab;
      if (explicitTab === 'to_order' && inToOrder) {
        targetTab = 'to_order';
      } else if (explicitTab === 'check_stock' && inCheckStock) {
        targetTab = 'check_stock';
      } else if (explicitTab === 'excess_slow' && inExcessSlow) {
        targetTab = 'excess_slow';
      } else if (inToOrder) {
        targetTab = 'to_order';
      } else if (inCheckStock) {
        targetTab = 'check_stock';
      } else if (inExcessSlow) {
        targetTab = 'excess_slow';
      }

      setActiveTab(targetTab);
      setSortBy(getDefaultSortForTab(targetTab));

      if (targetTab === 'to_order') {
        const cardKey =
          match.supplier && match.supplier.trim() ? match.supplier.trim() : NO_SUPPLIER_KEY;
        setSupplierOpenOverrides((prev) => ({ ...prev, [cardKey]: true }));
      }

      setPendingScrollProductId(match.productId);
      void openDrawer(match);
    } else {
      // Product is outside To Order / Check Stock / Excess & Slow (e.g. healthy Top 5 seller)
      void openDrawerById(targetProductId);
    }
  }, [loading, hasAnyAnalysis, hashToken, unifiedRows, activeTab, openDrawer, openDrawerById]);

  // Once the target product row is rendered (and on the right page), scroll it into view and briefly highlight it
  useEffect(() => {
    if (pendingScrollProductId === null) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (activeTab !== 'to_order') {
      const idx = filteredRows.findIndex((r) => r.productId === pendingScrollProductId);
      if (idx >= 0) {
        const neededPage = Math.floor(idx / TABLE_PAGE_SIZE) + 1;
        if (currentPage !== neededPage) {
          setCurrentPage(neededPage);
          return;
        }
      }
    }

    const frame = window.requestAnimationFrame(() => {
      const el = document.getElementById(`rec-product-${pendingScrollProductId}`);
      if (!el) return;
      el.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'center',
      });
      setHighlightedProductId(pendingScrollProductId);
      setPendingScrollProductId(null);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedProductId(null);
        highlightTimerRef.current = null;
      }, 1900);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pendingScrollProductId, activeTab, filteredRows, currentPage, supplierOpenOverrides]);

  const drawerRow = useMemo<UnifiedRow | null>(() => {
    if (drawerProductId === null) return null;
    const existing = unifiedRows.find((r) => r.productId === drawerProductId);
    if (existing) return existing;

    const riskProd = drawerRiskDetail?.product_risk ?? null;
    const rec = drawerReorderDetail?.recommendation ?? null;
    const prodItem = productsById.get(drawerProductId) ?? null;
    const hint = drawerHint && drawerHint.productId === drawerProductId ? drawerHint : null;

    if (!riskProd && !rec && !prodItem && !hint) return null;

    const currentStock =
      riskProd?.current_stock ?? rec?.current_stock ?? prodItem?.current_stock ?? null;
    const isNeg = currentStock !== null && currentStock < 0;
    const productName =
      riskProd?.product_name ||
      rec?.product_name ||
      prodItem?.product_name ||
      hint?.productName ||
      `Product #${drawerProductId}`;

    return {
      productId: drawerProductId,
      productCode: riskProd?.product_code ?? rec?.product_code ?? prodItem?.product_code ?? null,
      productName,
      subtitle: null,
      category: riskProd?.category || rec?.category || prodItem?.category || 'Uncategorized',
      unit: rec?.unit ?? prodItem?.unit ?? hint?.unit ?? null,
      currentStock,
      stockValue: riskProd?.stock_value ?? prodItem?.stock_value ?? null,
      isNegativeStock: isNeg,
      needsReorder: Boolean(rec?.needs_reorder && !isNeg),
      isExcessOrSlow: Boolean(riskProd?.excess_stock || riskProd?.slow_dead_status),
      excessValue: riskProd?.excess_stock?.excess_value ?? null,
      defaultQty: rec?.suggested_quantity ?? null,
      unitRate: rec?.estimated_unit_rate ?? prodItem?.avg_purchase_rate ?? null,
      supplier: rec?.suggested_supplier ?? prodItem?.primary_supplier ?? null,
      priorityKey: rec?.priority || 'NONE',
      priorityLabel: rec?.priority || '—',
      reason: '',
      reorderItem: rec,
      stockoutItem: riskProd?.stockout_risk ?? null,
      excessItem: riskProd?.excess_stock ?? null,
      slowItem: riskProd?.slow_dead_status ?? null,
      deadItem: null,
      productItem: prodItem,
    };
  }, [drawerProductId, unifiedRows, drawerRiskDetail, drawerReorderDetail, productsById, drawerHint]);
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
    <div className="flex flex-col gap-6 min-w-0 pb-6">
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
          onClick={() => handleTabChange('to_order')}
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
          onClick={() => handleTabChange('excess_slow')}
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

        <button
          type="button"
          onClick={() => handleTabChange('check_stock')}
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
      </section>

      {/* Shared tabs + toolbar strip (stays visible on page scroll) */}
      <section className="bg-surface border border-line rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 min-w-0 sticky top-0 z-20 shadow-[0_6px_16px_-14px_rgba(20,20,23,0.18)]">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-md bg-rail/80 p-0.5 border border-line" role="tablist">
          {(
            [
              { id: 'to_order' as const, label: 'To Order', count: tabBuckets.toOrder.length },
              { id: 'excess_slow' as const, label: 'Excess & Slow', count: tabBuckets.excessSlow.length },
              { id: 'check_stock' as const, label: 'Check Stock', count: tabBuckets.checkStock.length },
            ] as const
          ).map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => handleTabChange(tab.id)}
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

          {showSupplierFilter && (
            <EditorialSelect
              ariaLabel="Supplier filter"
              size="sm"
              value={supplierFilter}
              onChange={setSupplierFilter}
              options={[
                { value: 'All Suppliers', label: 'All Suppliers' },
                ...supplierOptions,
              ]}
              className="min-w-[156px]"
            />
          )}

          {activeTab !== 'check_stock' && showCategoryFilter && (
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

          {activeTab !== 'to_order' && activeTab !== 'check_stock' && (
            <EditorialSelect
              ariaLabel="Sort recommendations"
              size="sm"
              value={sortBy}
              onChange={(v) => setSortBy(v as SortKey)}
              options={[
                { value: 'stock_value_desc', label: 'Sort: Stock value' },
                { value: 'stock_asc', label: 'Sort: Lowest stock' },
                { value: 'priority', label: 'Sort: Priority' },
                { value: 'value_desc', label: 'Sort: Est. value' },
                { value: 'qty_desc', label: 'Sort: Qty' },
                { value: 'name_asc', label: 'Sort: Name' },
              ]}
              className="min-w-[156px]"
            />
          )}
        </div>
      </section>

      {/* To Order tab: collapsible supplier cards, most urgent first, only first open */}
      {activeTab === 'to_order' ? (
        <div className="flex flex-col gap-3 min-w-0">
          {supplierOrderCards.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-body text-body-sm text-ink-muted tabular-nums">
                {allTickedToOrderRows.length.toLocaleString('en-IN')} ticked across{' '}
                {supplierOrderCards.length.toLocaleString('en-IN')}{' '}
                {supplierOrderCards.length === 1 ? 'supplier' : 'suppliers'}
              </span>
              <button
                type="button"
                disabled={allTickedToOrderRows.length === 0}
                onClick={handleDownloadAllTickedCsv}
                className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-sm disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  download
                </span>
                <span>Download all (CSV)</span>
              </button>
            </div>
          )}

          {supplierOrderCards.length === 0 ? (
            <section className="bg-surface border border-line rounded-lg px-5 py-14 text-center">
              <div className="flex flex-col items-center gap-1.5">
                <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                  inventory_2
                </span>
                <div className="font-label text-label-md text-ink">
                  {search || categoryFilter !== 'All Categories' || supplierFilter !== 'All Suppliers'
                    ? 'No matching products'
                    : 'No products need reordering right now'}
                </div>
                {(search || categoryFilter !== 'All Categories' || supplierFilter !== 'All Suppliers') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setCategoryFilter('All Categories');
                      setSupplierFilter('All Suppliers');
                    }}
                    className="font-label text-label-sm text-accent hover:underline mt-1 cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </section>
          ) : (
            supplierOrderCards.map((card, cardIndex) => {
              const allTicked = card.tickedRows.length === card.rows.length;
              const noneTicked = card.tickedRows.length === 0;
              const defaultOpen = cardIndex === 0;
              const isOpen = Object.prototype.hasOwnProperty.call(supplierOpenOverrides, card.key)
                ? supplierOpenOverrides[card.key]
                : defaultOpen;
              const earliestBadge = getDaysLeftBadge(card.rows[0]);

              return (
                <section
                  key={card.key}
                  aria-label={card.label}
                  className="bg-surface border border-line rounded-lg overflow-hidden min-w-0"
                >
                  {/* Supplier card header */}
                  <header
                    className={`px-4 py-2.5 bg-surface-muted/50 flex flex-wrap items-center justify-between gap-3 ${
                      isOpen ? 'border-b border-line' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        aria-label={`Toggle all items for ${card.label}`}
                        checked={allTicked}
                        onChange={() => toggleSupplierCard(card.rows)}
                        className="shrink-0 cursor-pointer"
                      />
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleSupplierCardOpen(card.key, defaultOpen)}
                        className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 flex-1 text-left cursor-pointer py-0.5"
                      >
                        <span
                          className={`material-symbols-outlined text-[18px] text-ink-subtle shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        >
                          expand_more
                        </span>
                        <h2
                          className={`font-display text-section-title truncate ${
                            card.hasSupplier ? 'text-ink' : 'text-ink-muted'
                          }`}
                        >
                          {card.label}
                        </h2>
                        <span className="font-body text-body-sm text-ink-muted tabular-nums whitespace-nowrap">
                          {allTicked
                            ? `${card.rows.length.toLocaleString('en-IN')} ${card.rows.length === 1 ? 'item' : 'items'}`
                            : `${card.tickedRows.length.toLocaleString('en-IN')} of ${card.rows.length.toLocaleString('en-IN')} ticked`}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-label text-[11.5px] font-medium whitespace-nowrap ${earliestBadge.className}`}
                        >
                          {earliestBadge.label}
                        </span>
                      </button>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right tabular-nums" title={formatExactINR(card.tickedValue)}>
                        <div className="font-mono text-[14px] font-semibold text-ink whitespace-nowrap">
                          {noneTicked
                            ? '₹0'
                            : card.tickedValue > 0
                              ? formatWholeINR(card.tickedValue)
                              : '—'}
                        </div>
                        {card.tickedUnpricedCount > 0 && (
                          <div className="font-body text-[11px] text-ink-muted whitespace-nowrap">
                            {card.tickedUnpricedCount.toLocaleString('en-IN')} missing rate
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={noneTicked}
                          title="Copy order"
                          aria-label={`Copy order for ${card.label}`}
                          onClick={() =>
                            void handleCopySupplierOrder(
                              card.label,
                              card.tickedRows,
                              card.tickedValue,
                              card.tickedUnpricedCount,
                            )
                          }
                          className="btn-tactile inline-flex items-center justify-center p-1.5 rounded-md border border-line bg-surface text-ink-muted hover:text-ink hover:bg-surface-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            content_copy
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={noneTicked}
                          title="Download CSV"
                          aria-label={`Download CSV for ${card.label}`}
                          onClick={() => handleDownloadSupplierCsv(card.label, card.tickedRows)}
                          className="btn-tactile inline-flex items-center justify-center p-1.5 rounded-md border border-line bg-surface text-ink-muted hover:text-ink hover:bg-surface-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            download
                          </span>
                        </button>
                      </div>
                    </div>
                  </header>

                  {/* Compact supplier items table (only when card is open) */}
                  {isOpen && (
                    <div className="w-full overflow-x-auto">
                      <table className="w-full border-collapse text-left min-w-[600px]">
                        <thead>
                          <tr className="border-b border-line bg-surface">
                            <th className="w-9 px-3 py-1.5 text-center">
                              <span className="sr-only">Include</span>
                            </th>
                            <th className="px-2.5 py-1.5 font-label text-label-sm text-ink-muted font-medium">
                              Product
                            </th>
                            <th className="px-2.5 py-1.5 font-label text-label-sm text-ink-muted font-medium w-[124px]">
                              Stockout
                            </th>
                            <th className="px-2.5 py-1.5 font-label text-label-sm text-ink-muted font-medium text-right w-[108px]">
                              Stock
                            </th>
                            <th className="px-2.5 py-1.5 font-label text-label-sm text-ink-muted font-medium text-right w-[96px]">
                              Qty
                            </th>
                            <th className="px-4 py-1.5 font-label text-label-sm text-ink-muted font-medium text-right w-[112px]">
                              Value
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {card.rows.map((row) => {
                            const isTicked = !excludedOrderIds.has(row.productId);
                            const qty = getEffectiveQty(row);
                            const estValue = getRowEstValue(row);
                            const badge = getDaysLeftBadge(row);
                            const rop = row.reorderItem?.reorder_point ?? null;
                            const showStockBar =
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
                                id={`rec-product-${row.productId}`}
                                onClick={() => void openDrawer(row)}
                                className={`scroll-mt-24 hover:bg-surface-muted/80 transition-colors cursor-pointer ${
                                  isTicked ? '' : 'opacity-55'
                                } ${highlightedProductId === row.productId ? 'animate-focus-highlight' : ''}`}
                              >
                                <td
                                  className="px-3 py-2 text-center"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    aria-label={`Include ${row.productName} in order`}
                                    checked={isTicked}
                                    onChange={() => toggleOrderRow(row.productId)}
                                    className="cursor-pointer"
                                  />
                                </td>

                                <td className="px-2.5 py-2 min-w-[200px] max-w-[440px]">
                                  <div className="font-label text-[13px] text-ink truncate" title={row.productName}>
                                    {row.productName}
                                  </div>
                                </td>

                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-label text-[11.5px] font-medium whitespace-nowrap ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                </td>

                                <td className="px-2.5 py-2 text-right whitespace-nowrap">
                                  <div className="font-mono text-[12px] tabular-nums text-ink">
                                    {row.currentStock !== null
                                      ? formatQuantity(row.currentStock, row.unit)
                                      : '—'}
                                  </div>
                                  {showStockBar && (
                                    <div
                                      className="mt-1 h-1 w-[68px] ml-auto rounded-full bg-rail overflow-hidden"
                                      title={`Stock ${formatQuantity(row.currentStock, row.unit)} vs reorder level ${formatQuantity(rop, row.unit)} (${Math.max(0, rawStockPct)}%)`}
                                    >
                                      <div
                                        className={`h-full rounded-full ${stockBarColor}`}
                                        style={{ width: `${stockBarWidthPct}%` }}
                                      />
                                    </div>
                                  )}
                                </td>

                                <td
                                  className="px-2.5 py-2 text-right"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    aria-label={`Order quantity for ${row.productName}`}
                                    value={qty}
                                    onChange={(e) => handleQtyChange(row.productId, e.target.value)}
                                    className="w-[72px] px-1.5 py-0.5 text-right rounded-sm border border-line bg-surface font-mono text-[12px] text-ink tabular-nums focus:outline-none focus:border-ink/40"
                                  />
                                </td>

                                <td
                                  className={`px-4 py-2 text-right font-mono text-[12px] tabular-nums whitespace-nowrap ${
                                    isTicked ? 'text-ink' : 'text-ink-subtle line-through'
                                  }`}
                                  title={estValue !== null ? formatExactINR(estValue) : undefined}
                                >
                                  {estValue !== null ? formatCompactINR(estValue, '—') : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      ) : activeTab === 'check_stock' ? (
        /* Check Stock tab: Product, Supplier, Stock (10 rows per page, no inner scroll) */
        <section className="bg-surface border border-line rounded-lg flex flex-col min-w-0 w-full">
          <div className="px-5 py-2 border-b border-line bg-surface-muted font-body text-[12.5px] text-ink-muted rounded-t-lg">
            Recount before ordering
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[480px]">
              <thead>
                <tr className="border-b border-line bg-surface-muted/70">
                  <th className="px-5 py-2.5 font-label text-label-sm text-ink-muted font-medium">
                    Product
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium w-[240px]">
                    Supplier
                  </th>
                  <th className="px-5 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[132px]">
                    Stock
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-5 py-14 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                          inventory_2
                        </span>
                        <div className="font-label text-label-md text-ink">
                          {search
                            ? 'No matching products'
                            : 'No negative stock items found'}
                        </div>
                        {search && (
                          <button
                            type="button"
                            onClick={() => setSearch('')}
                            className="font-label text-label-sm text-accent hover:underline mt-1 cursor-pointer"
                          >
                            Clear search
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row) => (
                    <tr
                      key={row.productId}
                      id={`rec-product-${row.productId}`}
                      onClick={() => void openDrawer(row)}
                      className={`scroll-mt-24 hover:bg-surface-muted/80 transition-colors cursor-pointer ${
                        highlightedProductId === row.productId ? 'animate-focus-highlight' : ''
                      }`}
                    >
                      <td className="px-5 py-2.5 min-w-[200px] max-w-[460px]">
                        <div className="font-label text-label-md text-ink truncate" title={row.productName}>
                          {row.productName}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-body text-body-sm text-ink-muted truncate max-w-[240px]">
                        {row.supplier?.trim() || '—'}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-mono-sm font-semibold text-danger tabular-nums whitespace-nowrap">
                        {row.currentStock !== null
                          ? formatQuantity(row.currentStock, row.unit)
                          : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {filteredRows.length > 0 && (
            <div className="px-5 py-3 border-t border-line flex flex-wrap items-center justify-between gap-3 bg-surface-muted/50 rounded-b-lg">
              <span className="font-body text-body-sm text-ink-muted font-mono tabular-nums">
                {(pageStartIndex + 1).toLocaleString('en-IN')}-{pageEndIndex.toLocaleString('en-IN')} of{' '}
                {filteredRows.length.toLocaleString('en-IN')}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                  className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-sm disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    chevron_left
                  </span>
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                  className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-sm disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <span>Next</span>
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    chevron_right
                  </span>
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        /* Excess & Slow tab: chips + Product, Type, Stock, Stock value, Last sale (10 rows per page, no inner scroll) */
        <section className="bg-surface border border-line rounded-lg flex flex-col min-w-0 w-full">
          <div className="px-5 py-2.5 border-b border-line bg-surface flex flex-wrap items-center gap-2 rounded-t-lg">
            {(
              [
                {
                  id: 'all' as const,
                  label: 'All',
                  count: excessSlowChipCounts.all,
                  activeClass: 'bg-ink text-surface border-ink',
                },
                {
                  id: 'dead' as const,
                  label: 'Dead',
                  count: excessSlowChipCounts.dead,
                  activeClass: 'bg-danger-soft text-danger border-danger/30 font-semibold',
                },
                {
                  id: 'slow' as const,
                  label: 'Slow',
                  count: excessSlowChipCounts.slow,
                  activeClass: 'bg-warn-soft text-warn border-warn/30 font-semibold',
                },
                {
                  id: 'excess' as const,
                  label: 'Excess',
                  count: excessSlowChipCounts.excess,
                  activeClass: 'bg-warn-soft text-warn border-warn/30 font-semibold',
                },
              ] as const
            ).map((chip) => {
              const isActive = excessSlowFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() =>
                    setExcessSlowFilter((prev) =>
                      chip.id === 'all' ? 'all' : prev === chip.id ? 'all' : chip.id,
                    )
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-sm border font-label text-label-sm transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? chip.activeClass
                      : 'bg-surface text-ink-muted border-line hover:text-ink hover:bg-surface-muted'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className="font-mono text-[11.5px] tabular-nums opacity-80">
                    {chip.count.toLocaleString('en-IN')}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[600px]">
              <thead>
                <tr className="border-b border-line bg-surface-muted/70">
                  <th className="px-5 py-2.5 font-label text-label-sm text-ink-muted font-medium">
                    Product
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium w-[152px]">
                    Type
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[112px]">
                    Stock
                  </th>
                  <th className="px-3 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[124px]">
                    Stock value
                  </th>
                  <th className="px-5 py-2.5 font-label text-label-sm text-ink-muted font-medium text-right w-[124px]">
                    Last sale
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-14 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <span className="material-symbols-outlined text-[28px] text-ink-subtle" aria-hidden="true">
                          inventory_2
                        </span>
                        <div className="font-label text-label-md text-ink">
                          {search ||
                          categoryFilter !== 'All Categories' ||
                          supplierFilter !== 'All Suppliers' ||
                          excessSlowFilter !== 'all'
                            ? 'No matching products'
                            : 'No excess or slow-moving products flagged'}
                        </div>
                        {(search ||
                          categoryFilter !== 'All Categories' ||
                          supplierFilter !== 'All Suppliers' ||
                          excessSlowFilter !== 'all') && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearch('');
                              setCategoryFilter('All Categories');
                              setSupplierFilter('All Suppliers');
                              setExcessSlowFilter('all');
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
                  pageRows.map((row) => {
                    const stockVal = row.stockValue ?? row.excessValue ?? null;
                    const lastSale =
                      row.productItem?.last_sale_date ||
                      row.deadItem?.last_sale_date ||
                      row.slowItem?.last_sale_date ||
                      null;
                    const types: Array<{ label: string; className: string }> = [];
                    if (row.deadItem) {
                      types.push({ label: 'Dead', className: 'bg-danger-soft text-danger border-danger/20' });
                    }
                    if (row.excessItem) {
                      types.push({ label: 'Excess', className: 'bg-warn-soft text-warn border-warn/20' });
                    }
                    if (row.slowItem) {
                      types.push({ label: 'Slow', className: 'bg-warn-soft text-warn border-warn/20' });
                    }

                    return (
                      <tr
                        key={row.productId}
                        id={`rec-product-${row.productId}`}
                        onClick={() => void openDrawer(row)}
                        className={`scroll-mt-24 hover:bg-surface-muted/80 transition-colors cursor-pointer ${
                          highlightedProductId === row.productId ? 'animate-focus-highlight' : ''
                        }`}
                      >
                        <td className="px-5 py-2.5 min-w-[220px] max-w-[440px]">
                          <div className="font-label text-label-md text-ink truncate" title={row.productName}>
                            {row.productName}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="inline-flex flex-wrap items-center gap-1">
                            {types.map((t) => (
                              <span
                                key={t.label}
                                className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-label text-[11.5px] font-medium whitespace-nowrap ${t.className}`}
                              >
                                {t.label}
                              </span>
                            ))}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right font-mono text-mono-sm text-ink tabular-nums whitespace-nowrap">
                          {row.currentStock !== null
                            ? formatQuantity(row.currentStock, row.unit)
                            : '—'}
                        </td>

                        <td
                          className="px-3 py-2.5 text-right font-mono text-mono-sm text-ink tabular-nums whitespace-nowrap"
                          title={stockVal !== null ? formatExactINR(stockVal) : undefined}
                        >
                          {stockVal !== null ? formatCompactINR(stockVal, '—') : '—'}
                        </td>

                        <td className="px-5 py-2.5 text-right font-mono text-mono-sm text-ink-muted tabular-nums whitespace-nowrap">
                          {formatShortDate(lastSale)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filteredRows.length > 0 && (
            <div className="px-5 py-3 border-t border-line flex flex-wrap items-center justify-between gap-3 bg-surface-muted/50 rounded-b-lg">
              <span className="font-body text-body-sm text-ink-muted font-mono tabular-nums">
                {(pageStartIndex + 1).toLocaleString('en-IN')}-{pageEndIndex.toLocaleString('en-IN')} of{' '}
                {filteredRows.length.toLocaleString('en-IN')}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                  className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-sm disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    chevron_left
                  </span>
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                  className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-line bg-surface text-ink hover:bg-surface-muted font-label text-label-sm disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                >
                  <span>Next</span>
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    chevron_right
                  </span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Product Detail Centered Popup (~640px wide, max 85% viewport height) */}
      {drawerProductId !== null && drawerRow && (() => {
        const rec = drawerReorderDetail?.recommendation || drawerRow.reorderItem;
        const isToOrderItem = drawerRow.needsReorder && !drawerRow.isNegativeStock;

        const monthlyAvg =
          drawerRow.productItem?.avg_monthly_demand ??
          drawerRiskDetail?.product_risk.avg_monthly_demand ??
          drawerRow.deadItem?.avg_monthly_demand ??
          drawerRow.slowItem?.avg_monthly_demand ??
          null;

        const lastSaleDate =
          drawerRow.productItem?.last_sale_date ||
          drawerRow.deadItem?.last_sale_date ||
          drawerRow.slowItem?.last_sale_date ||
          drawerRiskDetail?.product_risk.last_sale_date ||
          null;

        const purchaseSupplier =
          rec?.suggested_supplier ||
          drawerRow.productItem?.primary_supplier ||
          drawerRow.supplier ||
          null;

        const matchedSupplierOpt =
          rec?.supplier_options?.find(
            (opt) =>
              purchaseSupplier &&
              opt.supplier_name.trim().toLowerCase() === purchaseSupplier.trim().toLowerCase(),
          ) || rec?.supplier_options?.[0] || null;

        const lastPurchaseRate =
          rec?.estimated_unit_rate !== undefined && rec?.estimated_unit_rate !== null
            ? rec.estimated_unit_rate
            : matchedSupplierOpt?.latest_rate !== undefined && matchedSupplierOpt?.latest_rate !== null
              ? matchedSupplierOpt.latest_rate
              : drawerRow.productItem?.avg_purchase_rate ?? null;

        const lastPurchaseDate = matchedSupplierOpt?.last_purchase_date || rec?.rate_date || null;

        const orderQty = getEffectiveQty(drawerRow);
        const estCost =
          lastPurchaseRate !== null && Number.isFinite(lastPurchaseRate) && orderQty > 0
            ? orderQty * lastPurchaseRate
            : rec?.estimated_cost ?? null;

        const plainReasonSentence = drawerRow.isNegativeStock
          ? `Stock shows ${formatPlainNum(drawerRow.currentStock)}. Verify physical stock count before placing an order.`
          : isToOrderItem
            ? monthlyAvg !== null && Number.isFinite(monthlyAvg)
              ? `Only ${formatPlainNum(drawerRow.currentStock)} left against ~${formatPlainNum(monthlyAvg)}/mo demand — order ${formatPlainNum(orderQty, true)}.`
              : `Stock (${formatPlainNum(drawerRow.currentStock)}) is at or below reorder level — order ${formatPlainNum(orderQty, true)}.`
            : drawerRow.deadItem
              ? `No sales recorded for ${drawerRow.deadItem.days_without_sale ?? 'many'} days while holding ${formatPlainNum(drawerRow.currentStock)} in stock.`
              : drawerRow.slowItem
                ? `Low sales velocity (${formatPlainNum(monthlyAvg ?? 0)}/mo) compared to current stock of ${formatPlainNum(drawerRow.currentStock)}.`
                : drawerRow.excessItem
                  ? `Current stock of ${formatPlainNum(drawerRow.currentStock)} exceeds expected demand (~${formatPlainNum(drawerRow.excessItem.excess_quantity ?? 0)} excess).`
                  : 'Review current sales velocity, supplier rate, and available inventory details.';

        const priorityToneClass =
          drawerRow.isNegativeStock || drawerRow.priorityKey === 'CRITICAL'
            ? 'bg-danger-soft text-danger border-danger/20'
            : drawerRow.priorityKey === 'HIGH'
              ? 'bg-warn-soft text-warn border-warn/20'
              : drawerRow.priorityKey === 'MEDIUM'
                ? 'bg-accent-soft text-accent border-accent/20'
                : 'bg-surface-muted text-ink-muted border-line';

        const priorityBadgeText = drawerRow.isNegativeStock
          ? 'Check stock'
          : drawerRow.priorityLabel && drawerRow.priorityLabel !== '—'
            ? drawerRow.priorityLabel
            : drawerRow.deadItem
              ? 'Dead stock'
              : drawerRow.slowItem
                ? 'Slow moving'
                : drawerRow.excessItem
                  ? 'Excess stock'
                  : 'Overview';

        const popupTabs: Array<{ id: 'summary' | 'sales' | 'purchase' | 'stock'; label: string }> = [
          { id: 'summary', label: 'Summary' },
          { id: 'sales', label: 'Sales' },
          { id: 'purchase', label: 'Purchase' },
          { id: 'stock', label: 'Stock' },
        ];

        return createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-detail-popup-title"
          >
            <div
              className="fixed inset-0 bg-ink/30 backdrop-blur-[2px] animate-backdrop-in"
              onClick={closeDrawer}
              aria-hidden="true"
            />
            <div className="relative z-10 w-full max-w-[640px] max-h-[85vh] bg-surface border border-line rounded-xl shadow-drawer flex flex-col overflow-hidden animate-dialog-in">
              {/* Popup Header: Name, Supplier, Priority, One-line Reason, Close */}
              <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3 shrink-0 bg-surface">
                <div className="min-w-0 flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id="product-detail-popup-title"
                      className="font-display text-[18px] leading-[24px] font-semibold text-ink truncate max-w-[460px]"
                      title={drawerRow.productName}
                    >
                      {drawerRow.productName}
                    </h2>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded border font-label text-label-sm ${priorityToneClass}`}
                    >
                      {priorityBadgeText}
                    </span>
                  </div>
                  <div className="font-label text-label-sm text-ink-muted truncate">
                    Supplier: <span className="text-ink">{purchaseSupplier || 'Not recorded'}</span>
                  </div>
                  <p className="font-body text-body-sm text-ink leading-snug">{plainReasonSentence}</p>
                </div>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={closeDrawer}
                  aria-label="Close product details"
                  className="btn-tactile w-8 h-8 rounded-md border border-line bg-surface text-ink-muted hover:text-ink hover:bg-surface-muted flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    close
                  </span>
                </button>
              </header>

              {/* Tabs */}
              <nav
                className="px-5 border-b border-line bg-surface-muted/40 flex items-center gap-1 shrink-0"
                role="tablist"
                aria-label="Product details sections"
              >
                {popupTabs.map((tab) => {
                  const active = drawerTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setDrawerTab(tab.id)}
                      className={`px-3.5 py-2.5 font-label text-label-sm border-b-2 transition-colors cursor-pointer ${
                        active
                          ? 'border-accent text-ink'
                          : 'border-transparent text-ink-muted hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </nav>

              {/* Tab Content Body */}
              <div ref={drawerBodyRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
                {drawerLoading && (
                  <div className="font-body text-body-sm text-ink-muted">Loading latest details…</div>
                )}

                {drawerTab === 'summary' && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2.5">
                        <div className="font-body text-[12px] text-ink-subtle">Current stock</div>
                        <div
                          className={`font-mono text-[15px] font-semibold tabular-nums mt-0.5 ${
                            drawerRow.isNegativeStock ? 'text-danger' : 'text-ink'
                          }`}
                        >
                          {drawerRow.currentStock !== null
                            ? formatQuantity(drawerRow.currentStock, drawerRow.unit || 'units')
                            : '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2.5">
                        <div className="font-body text-[12px] text-ink-subtle">
                          {isToOrderItem ? 'Order qty' : 'Monthly avg'}
                        </div>
                        <div className="font-mono text-[15px] font-semibold text-ink tabular-nums mt-0.5">
                          {isToOrderItem
                            ? formatPlainNum(orderQty, true)
                            : monthlyAvg !== null && Number.isFinite(monthlyAvg)
                              ? formatQuantity(monthlyAvg, drawerRow.unit || 'units')
                              : '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2.5">
                        <div className="font-body text-[12px] text-ink-subtle">
                          {isToOrderItem ? 'Est. order cost' : 'Stock value'}
                        </div>
                        <div
                          className="font-mono text-[15px] font-semibold text-ink tabular-nums mt-0.5"
                          title={
                            isToOrderItem && estCost !== null
                              ? formatExactINR(estCost)
                              : drawerRow.stockValue !== null
                                ? formatExactINR(drawerRow.stockValue)
                                : undefined
                          }
                        >
                          {isToOrderItem
                            ? estCost !== null
                              ? formatCompactINR(estCost)
                              : '—'
                            : drawerRow.stockValue !== null
                              ? formatCompactINR(drawerRow.stockValue)
                              : '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2.5">
                        <div className="font-body text-[12px] text-ink-subtle">Last rate</div>
                        <div className="font-mono text-[15px] font-semibold text-ink tabular-nums mt-0.5">
                          {lastPurchaseRate !== null ? formatExactINR(lastPurchaseRate) : '—'}
                        </div>
                      </div>
                    </div>

                    <details className="rounded-md border border-line bg-surface-muted group">
                      <summary className="px-3.5 py-2.5 font-label text-[12px] font-semibold text-ink cursor-pointer list-none flex items-center justify-between gap-2 select-none [&::-webkit-details-marker]:hidden">
                        <span>How calculated</span>
                        <span
                          className="material-symbols-outlined text-[16px] text-ink-subtle transition-transform duration-150 group-open:rotate-180"
                          aria-hidden="true"
                        >
                          expand_more
                        </span>
                      </summary>
                      <div className="px-3.5 pb-3 pt-2 border-t border-line/70 flex flex-col gap-1.5 font-body text-[13px] text-ink-muted">
                        {rec ? (
                          <>
                            <p>
                              Safety stock ={' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.safety_stock)}
                              </span>
                            </p>
                            <p>
                              Reorder level = sales during delivery{' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.lead_time_demand)}
                              </span>{' '}
                              + safety{' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.safety_stock)}
                              </span>{' '}
                              ={' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.reorder_point)}
                              </span>
                            </p>
                            <p>
                              Order qty = target{' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.target_stock)}
                              </span>{' '}
                              - stock{' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.current_stock ?? drawerRow.currentStock)}
                              </span>{' '}
                              ={' '}
                              <span className="font-mono text-ink tabular-nums">
                                {formatPlainNum(rec.suggested_quantity, true)}
                              </span>{' '}
                              (rounded)
                            </p>
                          </>
                        ) : (
                          <p>
                            {drawerLoading
                              ? 'Loading calculation…'
                              : 'Reorder calculation details are not available for this product.'}
                          </p>
                        )}
                      </div>
                    </details>
                  </>
                )}

                {drawerTab === 'sales' && (
                  <dl className="grid grid-cols-2 gap-4 text-body-sm">
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Monthly average sales</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {monthlyAvg !== null && Number.isFinite(monthlyAvg)
                          ? formatQuantity(monthlyAvg, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Last sale date</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {formatShortDate(lastSaleDate)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Total historical sales qty</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {drawerRow.productItem?.sales_quantity !== undefined &&
                        drawerRow.productItem?.sales_quantity !== null
                          ? formatQuantity(drawerRow.productItem.sales_quantity, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Movement group</dt>
                      <dd className="font-body text-ink mt-0.5">
                        {drawerRow.productItem?.movement_class
                          ? drawerRow.productItem.movement_class.replace(/_/g, ' ')
                          : '—'}
                      </dd>
                    </div>
                  </dl>
                )}

                {drawerTab === 'purchase' && (
                  <div className="flex flex-col gap-4">
                    <dl className="grid grid-cols-2 gap-4 text-body-sm">
                      <div className="col-span-2">
                        <dt className="text-ink-subtle font-body text-[12px]">Primary supplier</dt>
                        <dd className="font-body text-ink mt-0.5">{purchaseSupplier || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Last purchase rate</dt>
                        <dd className="font-mono text-ink tabular-nums mt-0.5">
                          {lastPurchaseRate !== null ? formatExactINR(lastPurchaseRate) : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-subtle font-body text-[12px]">Last purchase date</dt>
                        <dd className="font-mono text-ink tabular-nums mt-0.5">
                          {formatShortDate(lastPurchaseDate)}
                        </dd>
                      </div>
                    </dl>
                    {rec?.supplier_options && rec.supplier_options.length > 0 && (
                      <div className="border-t border-line pt-3">
                        <div className="font-label text-label-sm text-ink-muted mb-2">
                          Supplier history ({rec.supplier_options.length})
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {rec.supplier_options.slice(0, 3).map((opt) => (
                            <div
                              key={opt.supplier_name}
                              className="flex items-center justify-between gap-3 text-body-sm rounded border border-line bg-surface-muted/40 px-3 py-1.5"
                            >
                              <span className="font-body text-ink truncate">{opt.supplier_name}</span>
                              <span className="font-mono text-ink-muted tabular-nums whitespace-nowrap">
                                {opt.latest_rate !== null ? formatExactINR(opt.latest_rate) : '—'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === 'stock' && (
                  <dl className="grid grid-cols-2 gap-4 text-body-sm">
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Current stock</dt>
                      <dd
                        className={`font-mono tabular-nums mt-0.5 ${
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
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {drawerRow.stockValue !== null ? formatWholeINR(drawerRow.stockValue) : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Reorder level</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {rec?.reorder_point !== undefined && rec?.reorder_point !== null
                          ? formatQuantity(rec.reorder_point, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-subtle font-body text-[12px]">Safety stock</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {rec?.safety_stock !== undefined && rec?.safety_stock !== null
                          ? formatQuantity(rec.safety_stock, drawerRow.unit || 'units')
                          : '—'}
                      </dd>
                    </div>
                  </dl>
                )}
              </div>
            </div>
          </div>,
          document.body,
        );
      })()}
    </div>
  );
};
