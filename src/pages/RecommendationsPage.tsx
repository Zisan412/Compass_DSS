import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type ExcessStockItem,
  type ProductReorderDetailResponse,
  type ProductRiskDetailResponse,
  type ReorderLatestResponse,
  type ReorderRecommendationItem,
  type RiskLatestResponse,
  type SlowDeadStockItem,
  type StockoutRiskItem,
  type SupplierDraftOrderGroup,
  downloadReorderCsvApi,
  getDeadStockApi,
  getExcessStockApi,
  getLatestAnalyticsApi,
  getLatestReorderRecommendationsApi,
  getLatestRiskSummaryApi,
  getProductReorderDetailApi,
  getProductRiskDetailApi,
  getReorderSuppliersApi,
  getSlowMovingApi,
  getStockoutRisksApi,
  runAnalyticsApi,
  runReorderAnalysisApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatINR } from '../data/compassDemoData';
import { formatCompactINR, formatExactINR, formatQuantity } from '../utils/formatters';

type RecTab = 'all' | 'reorder' | 'hike' | 'overstock';
type RealWorkspaceTab =
  | 'reorder_queue'
  | 'supplier_pos'
  | 'all_evaluated'
  | 'critical_high'
  | 'excess'
  | 'slow'
  | 'dead';

function riskLevelBadgeClass(level: string): string {
  switch (level) {
    case 'CRITICAL':
      return 'bg-danger-soft text-danger';
    case 'HIGH':
      return 'bg-warn-soft text-warn';
    case 'MEDIUM':
      return 'bg-surface-muted border border-line text-ink';
    case 'LOW':
      return 'bg-accent-soft text-accent';
    case 'EXCESS':
    case 'DEAD_STOCK':
    case 'SLOW_MOVING':
      return 'bg-warn-soft text-warn';
    default:
      return 'bg-rail text-ink-muted';
  }
}

export const RecommendationsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    skus,
    isDemoCleared,
    setImportModalOpen,
    restoreDemoData,
    openSkuDrawer,
    batchQueuePos,
    markClearancePlanned,
    showToast,
  } = useCompass();

  // Phase 6 & Phase 7 real PostgreSQL-backed state
  const [riskLatest, setRiskLatest] = useState<RiskLatestResponse | null>(null);
  const [reorderLatest, setReorderLatest] = useState<ReorderLatestResponse | null>(null);
  const [hasPhase5, setHasPhase5] = useState(false);
  const [reorderItems, setReorderItems] = useState<ReorderRecommendationItem[]>([]);
  const [supplierGroups, setSupplierGroups] = useState<SupplierDraftOrderGroup[]>([]);
  const [stockouts, setStockouts] = useState<StockoutRiskItem[]>([]);
  const [excessItems, setExcessItems] = useState<ExcessStockItem[]>([]);
  const [slowItems, setSlowItems] = useState<SlowDeadStockItem[]>([]);
  const [deadItems, setDeadItems] = useState<SlowDeadStockItem[]>([]);
  const [riskLoading, setRiskLoading] = useState(false);
  const [runningWorkflow, setRunningWorkflow] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [riskError, setRiskError] = useState<string | null>(null);

  // Phase 7 interactive replenishment configuration
  const [leadTimeDays, setLeadTimeDays] = useState<number>(7);
  const [reviewPeriodDays, setReviewPeriodDays] = useState<number>(30);
  const [serviceLevel, setServiceLevel] = useState<number>(95);

  // Filters, sorting, and inspect modal state
  const [realTab, setRealTab] = useState<RealWorkspaceTab>(() => {
    try {
      const saved = window.sessionStorage.getItem('compass_rec_initial_tab');
      if (saved === 'excess' || saved === 'slow' || saved === 'dead') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'reorder_queue';
  });
  useEffect(() => {
    try {
      window.sessionStorage.removeItem('compass_rec_initial_tab');
    } catch {
      // Ignore storage access errors
    }
  }, []);
  const [realCategoryFilter, setRealCategoryFilter] = useState<string>('All Categories');
  const [realSearch, setRealSearch] = useState('');
  const [realSort, setRealSort] = useState<'priority' | 'cost_desc' | 'qty_desc' | 'stock_asc'>('priority');
  const [productDetail, setProductDetail] = useState<{
    risk: ProductRiskDetailResponse | null;
    reorder: ProductReorderDetailResponse | null;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Legacy demo state (preserved cleanly when no backend processed batches exist)
  const [horizonMult, setHorizonMult] = useState<number>(1);
  const [categoryFilter, setCategoryFilter] = useState<string>('All Categories');
  const [scenarioMult, setScenarioMult] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<RecTab>('all');
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(['sku-led-009', 'sku-rtr-db2', 'sku-stb-220']);
  const [savingsFilter, setSavingsFilter] = useState<'Overstock Only' | 'Dead Stock Only' | 'All Excess'>('Overstock Only');
  const [batchQueued, setBatchQueued] = useState(false);
  const [savingsTooltip, setSavingsTooltip] = useState<ChartTooltipData | null>(null);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadWorkspaceData = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setRiskLatest(null);
      setReorderLatest(null);
      setHasPhase5(false);
      return;
    }
    setRiskLoading(true);
    setRiskError(null);
    try {
      const [latestAnalytics, latestRisk, latestReorder] = await Promise.all([
        getLatestAnalyticsApi(),
        getLatestRiskSummaryApi(),
        getLatestReorderRecommendationsApi({ limit: 1000 }),
      ]);
      setHasPhase5(Boolean(latestAnalytics.has_analysis));
      setRiskLatest(latestRisk);
      setReorderLatest(latestReorder);

      if (latestReorder.has_reorder_analysis && latestReorder.config) {
        setLeadTimeDays(latestReorder.config.lead_time_days);
        setReviewPeriodDays(latestReorder.config.review_period_days);
        setServiceLevel(latestReorder.config.service_level);
      }
      setReorderItems(latestReorder.results || []);

      const targetAid = latestReorder.analysis_id || latestRisk.analysis_id || latestAnalytics.analysis_id;
      const [supRes, soRes, exRes, slRes, deRes] = await Promise.all([
        latestReorder.has_reorder_analysis
          ? getReorderSuppliersApi({ analysis_id: targetAid, limit: 500 })
          : Promise.resolve({ has_reorder_analysis: false, total: 0, suppliers: [] }),
        latestRisk.has_risk_analysis
          ? getStockoutRisksApi({ analysis_id: targetAid, limit: 1000 })
          : Promise.resolve({ has_risk_analysis: false, total: 0, results: [] }),
        latestRisk.has_risk_analysis
          ? getExcessStockApi({ analysis_id: targetAid, limit: 1000 })
          : Promise.resolve({ has_risk_analysis: false, total: 0, results: [] }),
        latestRisk.has_risk_analysis
          ? getSlowMovingApi({ analysis_id: targetAid, limit: 1000 })
          : Promise.resolve({ has_risk_analysis: false, total: 0, results: [] }),
        latestRisk.has_risk_analysis
          ? getDeadStockApi({ analysis_id: targetAid, limit: 1000 })
          : Promise.resolve({ has_risk_analysis: false, total: 0, results: [] }),
      ]);

      setSupplierGroups(supRes.suppliers || []);
      setStockouts(soRes.results || []);
      setExcessItems(exRes.results || []);
      setSlowItems(slRes.results || []);
      setDeadItems(deRes.results || []);
    } catch (err) {
      setRiskError(err instanceof Error ? err.message : 'Unable to load reorder recommendations and risk analysis.');
    } finally {
      setRiskLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData, uploadBatches]);

  const handleRunReorderWorkflow = async () => {
    setRunningWorkflow(true);
    setRiskError(null);
    try {
      let targetAnalysisId = reorderLatest?.analysis_id || riskLatest?.analysis_id;
      if (!hasPhase5) {
        const p5 = await runAnalyticsApi();
        targetAnalysisId = p5.analysis_id;
      }
      if (!riskLatest?.has_risk_analysis || !targetAnalysisId) {
        const p6 = await runRiskAnalysisApi(targetAnalysisId ? { analysis_id: targetAnalysisId } : {});
        targetAnalysisId = p6.analysis_id;
      }
      const p7 = await runReorderAnalysisApi({
        ...(targetAnalysisId ? { analysis_id: targetAnalysisId } : {}),
        lead_time_days: Math.max(1, Math.min(180, Math.round(leadTimeDays || 7))),
        review_period_days: Math.max(1, Math.min(365, Math.round(reviewPeriodDays || 30))),
        service_level: serviceLevel,
      });
      await refreshUploadBatches();
      await loadWorkspaceData();
      showToast(
        `Calculated ${p7.summary?.products_requiring_reorder ?? 0} reorder suggestions (Lead time ${leadTimeDays}d, ${serviceLevel}% service level).`,
      );
    } catch (err) {
      setRiskError(err instanceof Error ? err.message : 'Failed to calculate reorder recommendations.');
    } finally {
      setRunningWorkflow(false);
    }
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      await downloadReorderCsvApi({
        analysis_id: reorderLatest?.analysis_id,
        include_all: realTab === 'all_evaluated',
      });
      showToast('Exported Draft Purchase Order suggestions CSV.');
    } catch (err) {
      setRiskError(err instanceof Error ? err.message : 'Failed to export CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleInspectProduct = async (productId: number) => {
    setDetailLoading(true);
    const aid = reorderLatest?.analysis_id || riskLatest?.analysis_id;
    try {
      const [reoDet, riskDet] = await Promise.all([
        reorderLatest?.has_reorder_analysis
          ? getProductReorderDetailApi(productId, aid).catch(() => null)
          : Promise.resolve(null),
        riskLatest?.has_risk_analysis
          ? getProductRiskDetailApi(productId, aid).catch(() => null)
          : Promise.resolve(null),
      ]);
      setProductDetail({ reorder: reoDet, risk: riskDet });
    } catch (err) {
      setRiskError(err instanceof Error ? err.message : 'Unable to load product calculation breakdown.');
    } finally {
      setDetailLoading(false);
    }
  };

  // --- Demo fallback computations (used ONLY when no backend processed batches exist) ---
  const effectiveMult = horizonMult * scenarioMult;
  const actionSkus = useMemo(() => {
    return skus.filter((s) => {
      if (!s.recType) return false;
      if (categoryFilter !== 'All Categories' && s.category !== categoryFilter) return false;
      return true;
    });
  }, [skus, categoryFilter]);

  const counts = useMemo(() => {
    const reorderSkus = actionSkus.filter((s) => s.recType === 'reorder');
    const hikeSkus = actionSkus.filter((s) => s.recType === 'hike');
    const overstockSkus = actionSkus.filter((s) => s.recType === 'overstock');
    const totalProductsToReorder = reorderSkus.length + hikeSkus.length;
    const totalReorderWorth = [...reorderSkus, ...hikeSkus].reduce(
      (sum, s) => sum + Math.round(s.estOrderValue * effectiveMult),
      0,
    );
    const outOfStockCount = actionSkus.filter((s) => s.status === 'out_of_stock').length;
    const lowStockCount = actionSkus.filter((s) => s.status === 'low_stock' || s.status === 'cost_hike').length;
    const overstockOnlyCount = actionSkus.filter((s) => s.status === 'overstock').length;
    const deadStockCount = actionSkus.filter((s) => s.status === 'dead_stock').length;
    const potentialSavings = overstockSkus.reduce((sum, s) => sum + s.excessValue, 0);

    return {
      all: actionSkus.length,
      reorder: reorderSkus.length,
      hike: hikeSkus.length,
      overstock: overstockSkus.length,
      totalProductsToReorder,
      totalReorderWorth,
      outOfStockCount,
      lowStockCount,
      overstockOnlyCount,
      deadStockCount,
      potentialSavings,
    };
  }, [actionSkus, effectiveMult]);

  const visibleRows = useMemo(() => {
    const priorityOrder = ['sku-led-009', 'sku-rtr-db2', 'sku-stb-220', 'sku-wir-015', 'sku-ups-600', 'sku-plg-16a'];
    const ordered = [...actionSkus].sort((a, b) => {
      const ia = priorityOrder.indexOf(a.id);
      const ib = priorityOrder.indexOf(b.id);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return 0;
    });
    const filtered = activeTab === 'all' ? ordered : ordered.filter((s) => s.recType === activeTab);
    if (!showAllRows && activeTab === 'all') return filtered.slice(0, 6);
    return filtered;
  }, [actionSkus, activeTab, showAllRows]);

  const batchStats = useMemo(() => {
    let count = 0;
    let total = 0;
    actionSkus.forEach((s) => {
      if (selectedIds.includes(s.id)) {
        count += 1;
        const mult = s.recType === 'overstock' ? 1 : effectiveMult;
        const base = s.recType === 'overstock' ? s.excessValue : s.estOrderValue;
        total += Math.round(base * mult);
      }
    });
    return { count, total };
  }, [actionSkus, selectedIds, effectiveMult]);

  const savingsBreakdown = useMemo(() => {
    const excessSkus = skus.filter((s) => {
      if (savingsFilter === 'Dead Stock Only') return s.status === 'dead_stock';
      return s.status === 'overstock' || s.status === 'dead_stock';
    });
    const total = excessSkus.reduce((sum, s) => sum + s.excessValue, 0);
    const homeAppliances = skus
      .filter((s) => s.category === 'Home Appliances' && (s.status === 'overstock' || s.status === 'dead_stock'))
      .reduce((sum, s) => sum + s.excessValue, 0);
    const otherExcess = Math.max(0, total - homeAppliances);
    const haPct = total > 0 ? Math.round((homeAppliances / total) * 100) : 54;
    return {
      total,
      bars:
        savingsFilter === 'Dead Stock Only'
          ? [{ label: 'Lighting & Electrical', amount: total || 4625, pct: 100, color: 'bg-ink' }]
          : [
              { label: 'Home Appliances', amount: homeAppliances, pct: haPct, color: 'bg-accent' },
              { label: 'Lighting & Electrical', amount: otherExcess, pct: 100 - haPct, color: 'bg-ink' },
            ],
    };
  }, [skus, savingsFilter]);

  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedIds.includes(r.id));

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleRows.some((r) => r.id === id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleRows.map((r) => r.id)])));
    }
  };

  const handleToggleRow = (id: string) => {
    setBatchQueued(false);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBatchGenerate = () => {
    if (selectedIds.length === 0) {
      showToast('Select at least one item to generate purchase orders.');
      return;
    }
    batchQueuePos(selectedIds);
    setBatchQueued((prev) => !prev);
    showToast(
      batchQueued
        ? 'Cleared queued batch purchase orders'
        : `Queued ${batchStats.count} purchase orders (${formatINR(batchStats.total)})`,
    );
  };

  // ===========================================================================
  // MODE A: REAL PHASE 7 REORDER + PHASE 6 RISK WORKSPACE (PostgreSQL-backed)
  // ===========================================================================
  if ((reorderLatest?.has_reorder_analysis && reorderLatest.summary) || (riskLatest?.has_risk_analysis && riskLatest.summary)) {
    const hasReorder = Boolean(reorderLatest?.has_reorder_analysis && reorderLatest.summary);
    const reoSummary = reorderLatest?.summary;
    const riskSummary = riskLatest?.summary;
    const diag = riskSummary?.overlapping_diagnostics;
    const thresholds = riskLatest?.thresholds;
    const activeAnalysisId = reorderLatest?.analysis_id || riskLatest?.analysis_id;
    const snapshotDate = reorderLatest?.snapshot_date || riskSummary?.snapshot_date || 'N/A';

    const allCats = Array.from(
      new Set([
        ...reorderItems.map((r) => r.category),
        ...stockouts.map((s) => s.category),
        ...excessItems.map((x) => x.category),
        ...slowItems.map((s) => s.category),
        ...deadItems.map((d) => d.category),
      ]),
    )
      .filter(Boolean)
      .sort();

    const q = realSearch.trim().toLowerCase();
    const matchesSearchCat = (item: {
      product_name: string;
      product_code?: string | null;
      category: string;
      supplier_display?: string;
    }) => {
      if (realCategoryFilter !== 'All Categories' && item.category !== realCategoryFilter) return false;
      if (
        q &&
        !item.product_name.toLowerCase().includes(q) &&
        !(item.product_code && item.product_code.toLowerCase().includes(q)) &&
        !(item.supplier_display && item.supplier_display.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    };

    const sortReorders = (list: ReorderRecommendationItem[]) => {
      const copy = [...list];
      const pOrd: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INSUFFICIENT_DATA: 4 };
      if (realSort === 'cost_desc') {
        copy.sort((a, b) => (b.estimated_cost ?? -1) - (a.estimated_cost ?? -1));
      } else if (realSort === 'qty_desc') {
        copy.sort((a, b) => b.suggested_quantity - a.suggested_quantity);
      } else if (realSort === 'stock_asc') {
        copy.sort((a, b) => (a.current_stock ?? 999999) - (b.current_stock ?? 999999));
      } else {
        copy.sort((a, b) => {
          const pd = (pOrd[a.priority] ?? 9) - (pOrd[b.priority] ?? 9);
          if (pd !== 0) return pd;
          return (b.estimated_cost ?? -1) - (a.estimated_cost ?? -1);
        });
      }
      return copy;
    };

    const reorderQueue = sortReorders(reorderItems.filter((r) => r.needs_reorder && matchesSearchCat(r)));
    const allEvaluatedList = sortReorders(reorderItems.filter(matchesSearchCat));
    const filteredSuppliers = supplierGroups.filter(
      (g) =>
        (!q ||
          g.supplier_name.toLowerCase().includes(q) ||
          g.items.some(
            (it) =>
              it.product_name.toLowerCase().includes(q) ||
              (realCategoryFilter !== 'All Categories' && it.category === realCategoryFilter),
          )) &&
        (realCategoryFilter === 'All Categories' || g.items.some((it) => it.category === realCategoryFilter)),
    );

    const critHighList = stockouts.filter(
      (s) => (s.risk_level === 'CRITICAL' || s.risk_level === 'HIGH') && matchesSearchCat(s),
    );
    const filteredExcess = excessItems.filter(matchesSearchCat);
    const filteredSlow = slowItems.filter(matchesSearchCat);
    const filteredDead = deadItems.filter(matchesSearchCat);

    const effectiveRealTab: RealWorkspaceTab =
      !hasReorder && (realTab === 'reorder_queue' || realTab === 'supplier_pos' || realTab === 'all_evaluated')
        ? 'critical_high'
        : realTab;

    const capitalTotal = diag
      ? diag.total_excess_value + diag.dead_stock_value + diag.slow_moving_stock_value
      : 0;

    return (
      <>
        <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-page-title text-ink">Reorder &amp; Purchase Recommendations</h1>
              <span className="px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-mono text-[11px] uppercase">
                Draft Only · No Auto-PO Placed
              </span>
              <span className="px-2 py-0.5 rounded-sm bg-surface-muted border border-line font-mono text-[11px] text-ink-muted">
                {[reorderLatest?.batches?.sales_file_name, reorderLatest?.batches?.purchase_file_name, reorderLatest?.batches?.stock_file_name]
                  .join(' ')
                  .toLowerCase()
                  .includes('synthetic')
                  ? 'Synthetic Test Dataset'
                  : 'Uploaded Business Ledger'}
              </span>
            </div>
            <p className="font-body text-body-md text-ink-muted text-pretty">
              Analysis #{activeAnalysisId} · Snapshot {snapshotDate} · Phase 5 demand forecasts + Phase 6 risks +
              historical suppliers &amp; purchase rates.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5 shrink-0">
            <div className="flex flex-col gap-0.5">
              <label htmlFor="lt-input" className="font-label text-[11px] text-ink-muted">
                Lead Time (d)
              </label>
              <input
                id="lt-input"
                type="number"
                min={1}
                max={180}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(Number(e.target.value) || 7)}
                className="w-20 px-2.5 py-1.5 rounded-md border border-line bg-surface font-mono text-body-sm text-ink"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label htmlFor="rp-input" className="font-label text-[11px] text-ink-muted">
                Review Cycle (d)
              </label>
              <input
                id="rp-input"
                type="number"
                min={1}
                max={365}
                value={reviewPeriodDays}
                onChange={(e) => setReviewPeriodDays(Number(e.target.value) || 30)}
                className="w-24 px-2.5 py-1.5 rounded-md border border-line bg-surface font-mono text-body-sm text-ink"
              />
            </div>
            <EditorialSelect
              ariaLabel="Service level"
              icon="verified_user"
              value={String(serviceLevel)}
              onChange={(v) => setServiceLevel(Number(v))}
              options={[
                { value: '90', label: '90% Service (Z=1.28)' },
                { value: '95', label: '95% Service (Z=1.64)' },
                { value: '97.5', label: '97.5% Service (Z=1.96)' },
              ]}
              className="min-w-[172px]"
            />
            <EditorialSelect
              ariaLabel="Category filter"
              icon="category"
              value={realCategoryFilter}
              onChange={setRealCategoryFilter}
              options={[
                { value: 'All Categories', label: 'All Categories' },
                ...allCats.map((c) => ({ value: c, label: c })),
              ]}
              className="min-w-[152px]"
            />
            <button
              type="button"
              disabled={runningWorkflow}
              onClick={() => void handleRunReorderWorkflow()}
              className="btn-tactile inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                calculate
              </span>
              <span>{runningWorkflow ? 'Calculating…' : hasReorder ? 'Recalculate Reorders' : 'Run Reorder Engine'}</span>
            </button>
            {hasReorder && (
              <button
                type="button"
                disabled={exportingCsv}
                onClick={() => void handleExportCsv()}
                className="btn-tactile inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-line bg-surface hover:bg-canvas font-label text-label-sm text-ink cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  download
                </span>
                <span>{exportingCsv ? 'Exporting…' : 'Export Draft CSV'}</span>
              </button>
            )}
          </div>
        </header>

        {riskError && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {riskError}
          </div>
        )}

        {(() => {
          const negativeCount =
            riskSummary?.negative_stock_products ??
            reorderItems.filter((r) => r.current_stock !== null && r.current_stock < 0).length;
          if (negativeCount <= 0) return null;
          return (
            <div
              role="alert"
              className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex flex-wrap items-center justify-between gap-3 font-body text-body-sm text-danger"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  warning
                </span>
                <span>
                  <strong className="font-semibold tabular-nums">
                    {negativeCount.toLocaleString('en-IN')}{' '}
                    {negativeCount === 1 ? 'product has' : 'products have'} negative stock
                  </strong>{' '}
                  in the latest snapshot. Verify physical counts before confirming orders.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRealTab('critical_high')}
                className="font-label text-label-sm text-danger hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Inspect critical risks →
              </button>
            </div>
          );
        })()}

        {(() => {
          const warnings = (reorderLatest?.warnings || riskLatest?.warnings || []).filter(
            (w) => !w.toLowerCase().includes('negative stock'),
          );
          if (warnings.length === 0) return null;
          return (
            <div className="border border-warn/30 rounded-lg bg-warn-soft px-4 py-3 flex flex-col gap-1 font-body text-body-sm text-warn">
              {warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5" aria-hidden="true">
                    warning
                  </span>
                  <span>{w}</span>
                </div>
              ))}
            </div>
          );
        })()}

        {!hasReorder && riskLatest?.has_risk_analysis && (
          <div className="border border-line rounded-lg bg-surface-muted px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="font-body text-body-sm text-ink">
              Phase 6 risk diagnostics are loaded, but Phase 7 reorder points &amp; purchase quantities have not been calculated yet for Analysis #{activeAnalysisId}.
            </div>
            <button
              type="button"
              disabled={runningWorkflow}
              onClick={() => void handleRunReorderWorkflow()}
              className="btn-tactile px-4 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm cursor-pointer"
            >
              {runningWorkflow ? 'Calculating…' : 'Generate Reorder Plan'}
            </button>
          </div>
        )}

        {/* 4-Metric Reorder & Risk Summary Strip */}
        {hasReorder && reoSummary ? (
          <section
            aria-label="Reorder recommendation summary"
            className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
          >
            <div className="py-5 sm:pr-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Products Requiring Reorder</span>
              <AnimatedNumber
                value={reoSummary.products_requiring_reorder}
                className="font-mono text-kpi text-ink tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                of {reoSummary.total_products_evaluated} evaluated · {reoSummary.sufficient_stock_products} sufficient ·{' '}
                {reoSummary.insufficient_information_products} unavail.
              </span>
            </div>
            <div className="py-5 sm:px-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Critical &amp; High Priority</span>
              <AnimatedNumber
                value={reoSummary.critical_reorder_products + reoSummary.high_priority_reorder_products}
                className="font-mono text-kpi text-danger tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {reoSummary.critical_reorder_products} critical · {reoSummary.high_priority_reorder_products} high ·{' '}
                {reoSummary.medium_priority_reorder_products} medium
              </span>
            </div>
            <div className="py-5 sm:px-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Recommended Order Qty</span>
              <AnimatedNumber
                value={reoSummary.total_recommended_quantity}
                className="font-mono text-kpi text-ink tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {reorderLatest?.config?.lead_time_days ?? leadTimeDays}d LT + {reorderLatest?.config?.review_period_days ?? reviewPeriodDays}d cycle ·{' '}
                {reoSummary.items_with_supplier_count} with supplier
              </span>
            </div>
            <div className="py-5 sm:pl-6 flex flex-col gap-1" title={formatExactINR(reoSummary.estimated_total_purchase_cost)}>
              <span className="font-body text-body-sm text-ink-muted">Estimated Purchase Cost</span>
              <AnimatedNumber
                value={reoSummary.estimated_total_purchase_cost}
                format={formatCompactINR}
                className="font-mono text-kpi text-ink tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {reoSummary.priced_reorder_items_count} priced · {reoSummary.unpriced_reorder_items_count} missing rate
              </span>
            </div>
          </section>
        ) : riskSummary ? (
          <section
            aria-label="Inventory risk summary"
            className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
          >
            <div className="py-5 sm:pr-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Critical &amp; High Risk</span>
              <AnimatedNumber
                value={riskSummary.critical_stockout_products + riskSummary.high_risk_products}
                className="font-mono text-kpi text-danger tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {riskSummary.critical_cover_or_zero_products} critical · {riskSummary.negative_stock_products} negative ·{' '}
                {riskSummary.high_risk_products} high
              </span>
            </div>
            <div className="py-5 sm:px-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Excess Inventory SKUs</span>
              <AnimatedNumber value={riskSummary.excess_stock_products} className="font-mono text-kpi text-ink tabular-nums" />
              <span className="font-body text-label-sm text-warn">
                {diag?.total_excess_quantity.toLocaleString('en-IN') || 0} excess units
              </span>
            </div>
            <div className="py-5 sm:px-6 flex flex-col gap-1">
              <span className="font-body text-body-sm text-ink-muted">Slow &amp; Dead Stock</span>
              <AnimatedNumber
                value={riskSummary.slow_moving_products + riskSummary.dead_stock_products}
                className="font-mono text-kpi text-ink tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {riskSummary.slow_moving_products} slow · {riskSummary.dead_stock_products} dead
              </span>
            </div>
            <div className="py-5 sm:pl-6 flex flex-col gap-1" title={formatExactINR((diag?.total_excess_value || 0) + (diag?.dead_stock_value || 0))}>
              <span className="font-body text-body-sm text-ink-muted">Excess + Dead Capital</span>
              <AnimatedNumber
                value={(diag?.total_excess_value || 0) + (diag?.dead_stock_value || 0)}
                format={formatCompactINR}
                className="font-mono text-kpi text-ink tabular-nums"
              />
              <span className="font-body text-label-sm text-ink-muted">
                {riskSummary.insufficient_data_products} insuff. · {riskSummary.missing_stock_products} missing
              </span>
            </div>
          </section>
        ) : null}

        {/* Visual Reorder Priority & Quantity Overview */}
        {hasReorder && reoSummary && reorderItems.length > 0 && (() => {
          const prioritySegs = [
            { label: 'Critical', count: reoSummary.critical_reorder_products, cls: 'bg-danger', dotCls: 'bg-danger' },
            { label: 'High', count: reoSummary.high_priority_reorder_products, cls: 'bg-warn', dotCls: 'bg-warn' },
            { label: 'Medium', count: reoSummary.medium_priority_reorder_products, cls: 'bg-ink/75', dotCls: 'bg-ink/75' },
            { label: 'Sufficient Stock', count: reoSummary.sufficient_stock_products, cls: 'bg-accent', dotCls: 'bg-accent' },
          ];
          const segTotal = Math.max(1, prioritySegs.reduce((a, b) => a + b.count, 0));
          const topQtyBars = [...reorderItems]
            .filter((r) => r.needs_reorder && r.suggested_quantity > 0)
            .sort((a, b) => b.suggested_quantity - a.suggested_quantity)
            .slice(0, 5);
          const maxQtyBar = Math.max(1, ...topQtyBars.map((r) => r.suggested_quantity));
          return (
            <section aria-label="Reorder priority distribution" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="editorial-card border border-line rounded-lg bg-surface p-4 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-ink">Reorder Priority Breakdown</span>
                  <span className="font-mono text-[11px] text-ink-muted">{reoSummary.products_requiring_reorder} to order</span>
                </div>
                <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-rail">
                  {prioritySegs.map((s) =>
                    s.count > 0 ? (
                      <div
                        key={s.label}
                        className={`${s.cls} h-full`}
                        style={{ width: `${Math.max(3, (s.count / segTotal) * 100)}%` }}
                        title={`${s.label}: ${s.count} products`}
                      />
                    ) : null,
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[12px]">
                  {prioritySegs.map((s) => (
                    <span key={s.label} className="inline-flex items-center gap-1.5 text-ink">
                      <span className={`w-2.5 h-2.5 rounded-sm ${s.dotCls}`} />
                      <span>{s.label}:</span>
                      <strong className="font-mono">{s.count}</strong>
                    </span>
                  ))}
                </div>
              </div>

              <div className="editorial-card border border-line rounded-lg bg-surface p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-ink">Largest Recommended Orders</span>
                  <span className="font-mono text-[11px] text-ink-muted">
                    {formatQuantity(reoSummary.total_recommended_quantity, 'units')} total
                  </span>
                </div>
                {topQtyBars.length === 0 ? (
                  <div className="font-body text-body-sm text-ink-muted py-2">No products currently require reordering.</div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {topQtyBars.map((item) => {
                      const pct = Math.max(8, Math.round((item.suggested_quantity / maxQtyBar) * 100));
                      return (
                        <div key={item.product_id} className="grid grid-cols-12 items-center gap-2 text-[12px]" title={`${item.product_name}: ${formatQuantity(item.suggested_quantity, item.unit)}`}>
                          <span className="col-span-5 text-ink truncate">{item.product_name}</span>
                          <div className="col-span-4 h-2.5 rounded-full bg-rail overflow-hidden">
                            <div className={`h-full rounded-full ${item.priority === 'CRITICAL' ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
                          </div>
                          <span className="col-span-3 font-mono font-semibold text-right text-ink tabular-nums whitespace-nowrap">
                            {formatQuantity(item.suggested_quantity, item.unit)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          );
        })()}

        {/* Main 9-Col Reorder + Risk Workspace & 3-Col Summary Sidebar */}
        <section aria-label="Reorder and risk explorer" className="animate-stagger-2 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="editorial-card lg:col-span-9 border border-line rounded-lg bg-surface p-5 flex flex-col gap-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-section-title text-ink">
                  {effectiveRealTab === 'supplier_pos'
                    ? 'Draft Supplier Purchase Plan'
                    : effectiveRealTab === 'reorder_queue' || effectiveRealTab === 'all_evaluated'
                      ? 'Product Reorder Recommendations'
                      : 'Phase 6 Risk Diagnostics'}
                </h2>
                <p className="font-body text-body-sm text-ink-muted">
                  {reorderLatest?.assumptions?.lead_time_note ||
                    'Safety stock, reorder points, suggested order quantities, and supplier purchase estimates.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  value={realSearch}
                  onChange={(e) => setRealSearch(e.target.value)}
                  placeholder="Search SKU or supplier..."
                  aria-label="Search product or supplier"
                  className="w-52 px-3 py-1.5 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:outline-none"
                />
                {(effectiveRealTab === 'reorder_queue' || effectiveRealTab === 'all_evaluated') && (
                  <EditorialSelect
                    ariaLabel="Sort reorder items"
                    size="sm"
                    variant="muted"
                    value={realSort}
                    onChange={(v) => setRealSort(v as typeof realSort)}
                    options={[
                      { value: 'priority', label: 'Sort: Priority' },
                      { value: 'cost_desc', label: 'Sort: Highest Cost' },
                      { value: 'qty_desc', label: 'Sort: Order Qty' },
                      { value: 'stock_asc', label: 'Sort: Lowest Stock' },
                    ]}
                    className="min-w-[146px]"
                  />
                )}
              </div>
            </div>

            <div className="inline-flex flex-wrap items-center rounded-md bg-rail/80 p-0.5 border border-line" role="tablist">
              {[
                ...(hasReorder
                  ? [
                      { id: 'reorder_queue' as const, label: `Reorder Queue (${reorderQueue.length})` },
                      { id: 'supplier_pos' as const, label: `Supplier Draft POs (${filteredSuppliers.length})` },
                      { id: 'all_evaluated' as const, label: `All Evaluated (${allEvaluatedList.length})` },
                    ]
                  : []),
                { id: 'critical_high' as const, label: `Critical & High Risks (${critHighList.length})` },
                { id: 'excess' as const, label: `Excess Stock (${filteredExcess.length})` },
                { id: 'slow' as const, label: `Slow Moving (${filteredSlow.length})` },
                { id: 'dead' as const, label: `Dead Stock (${filteredDead.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={effectiveRealTab === t.id}
                  onClick={() => setRealTab(t.id)}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap cursor-pointer ${
                    effectiveRealTab === t.id
                      ? 'bg-surface text-ink border-line font-semibold'
                      : 'text-ink-muted hover:text-ink border-transparent'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {effectiveRealTab === 'supplier_pos' ? (
              <div className="flex flex-col gap-4 max-h-[580px] overflow-auto pr-1">
                {filteredSuppliers.length === 0 ? (
                  <div className="border border-line rounded-lg p-8 text-center font-body text-body-sm text-ink-muted">
                    No supplier-grouped reorder items match your current filter.
                  </div>
                ) : (
                  filteredSuppliers.map((grp) => (
                    <div key={grp.supplier_name} className="border border-line rounded-lg overflow-hidden bg-surface">
                      <div className="px-4 py-3 bg-surface-muted border-b border-line flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-label text-label-md text-ink">{grp.supplier_name}</span>
                          <span className="px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-mono text-[10px]">
                            DRAFT ONLY
                          </span>
                          {grp.critical_count > 0 && (
                            <span className="px-2 py-0.5 rounded-sm bg-danger-soft text-danger font-mono text-[10px]">
                              {grp.critical_count} Critical
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-body-sm text-ink flex flex-wrap items-center gap-4">
                          <span>{grp.item_count} SKUs</span>
                          <span>{grp.total_recommended_quantity.toLocaleString('en-IN')} units</span>
                          <span className="font-semibold" title={grp.estimated_total_cost !== null ? formatExactINR(grp.estimated_total_cost) : undefined}>
                            {grp.estimated_total_cost !== null
                              ? formatCompactINR(grp.estimated_total_cost)
                              : 'Cost unavailable'}
                          </span>
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead className="border-b border-line font-label text-[11px] text-ink-muted">
                            <tr>
                              <th className="px-3 py-2">Product</th>
                              <th className="px-3 py-2 text-right">Stock</th>
                              <th className="px-3 py-2 text-right">ROP</th>
                              <th className="px-3 py-2 text-right">Order Qty</th>
                              <th className="px-3 py-2 text-right">Est. Rate</th>
                              <th className="px-3 py-2 text-right">Est. Cost</th>
                              <th className="px-3 py-2">Priority</th>
                              <th className="px-3 py-2 text-right">Detail</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line font-body text-body-sm">
                            {grp.items.map((it) => (
                              <tr key={it.product_id} className="hover:bg-surface-muted/40">
                                <td className="px-3 py-2">
                                  <div className="font-label text-ink">{it.product_name}</div>
                                  <div className="font-mono text-[11px] text-ink-muted">
                                    {it.product_code || 'NO-CODE'} · {it.category}
                                  </div>
                                </td>
                                <td className="px-3 py-2 font-mono text-right">{it.current_stock ?? 'Missing'}</td>
                                <td className="px-3 py-2 font-mono text-right">{it.reorder_point ?? '—'}</td>
                                <td className="px-3 py-2 font-mono text-right font-semibold text-ink">
                                  {it.suggested_quantity} {it.unit || ''}
                                </td>
                                <td className="px-3 py-2 font-mono text-right">
                                  {it.estimated_unit_rate !== null ? formatExactINR(it.estimated_unit_rate) : '—'}
                                </td>
                                <td className="px-3 py-2 font-mono text-right font-semibold">
                                  {it.estimated_cost !== null ? formatExactINR(it.estimated_cost) : 'Unavailable'}
                                </td>
                                <td className="px-3 py-2">
                                  <span className={`px-2 py-0.5 rounded-sm font-mono text-[10px] ${riskLevelBadgeClass(it.priority)}`}>
                                    {it.priority}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => void handleInspectProduct(it.product_id)}
                                    className="px-2 py-0.5 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-[11px] cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : effectiveRealTab === 'reorder_queue' || effectiveRealTab === 'all_evaluated' ? (
              <div className="border border-line rounded-lg overflow-auto max-h-[540px] bg-surface">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                    <tr>
                      <th className="px-3 py-2.5">Product</th>
                      <th className="px-3 py-2.5 text-right">Current Stock</th>
                      {effectiveRealTab === 'all_evaluated' && (
                        <>
                          <th className="px-3 py-2.5 text-right">Forecast</th>
                          <th className="px-3 py-2.5 text-right">Safety Stock</th>
                          <th className="px-3 py-2.5 text-right">Reorder Pt</th>
                        </>
                      )}
                      <th className="px-3 py-2.5 text-right">Order Qty</th>
                      <th className="px-3 py-2.5">Priority</th>
                      <th className="px-3 py-2.5">Suggested Supplier</th>
                      {effectiveRealTab === 'all_evaluated' && (
                        <th className="px-3 py-2.5 text-right">Est. Rate</th>
                      )}
                      <th className="px-3 py-2.5 text-right">Est. Cost</th>
                      <th className="px-3 py-2.5 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-body text-body-sm">
                    {(effectiveRealTab === 'reorder_queue' ? reorderQueue : allEvaluatedList).length === 0 ? (
                      <tr>
                        <td colSpan={effectiveRealTab === 'all_evaluated' ? 11 : 7} className="px-4 py-8 text-center text-ink-muted">
                          No matching products found for your current filters.
                        </td>
                      </tr>
                    ) : (effectiveRealTab === 'reorder_queue' ? reorderQueue : allEvaluatedList).slice(0, 150).map((r) => (
                      <tr key={r.product_id} className="hover:bg-surface-muted/50">
                        <td className="px-3 py-3">
                          <div className="font-label text-ink">{r.product_name}</div>
                          <div className="font-mono text-[11px] text-ink-muted">
                            {r.category} {r.product_code ? `· ${r.product_code}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono text-right tabular-nums">
                          {r.current_stock === null ? (
                            <span className="text-ink-muted">Missing</span>
                          ) : r.current_stock < 0 ? (
                            <span className="text-danger font-semibold">{r.current_stock} (Neg)</span>
                          ) : (
                            <span>{formatQuantity(r.current_stock, r.unit)}</span>
                          )}
                        </td>
                        {effectiveRealTab === 'all_evaluated' && (
                          <>
                            <td className="px-3 py-3 font-mono text-right tabular-nums">{r.predicted_demand}</td>
                            <td className="px-3 py-3 font-mono text-right tabular-nums">
                              {r.safety_stock !== null ? r.safety_stock : '—'}
                              {r.safety_stock_method === 'ESTIMATED_FALLBACK' && (
                                <span className="block text-[10px] text-warn">Est.</span>
                              )}
                            </td>
                            <td className="px-3 py-3 font-mono text-right tabular-nums">
                              {r.reorder_point !== null ? r.reorder_point : '—'}
                            </td>
                          </>
                        )}
                        <td className="px-3 py-3 font-mono text-right tabular-nums font-semibold text-ink whitespace-nowrap">
                          {r.suggested_quantity > 0 ? formatQuantity(r.suggested_quantity, r.unit) : '0'}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-sm font-mono text-[11px] ${riskLevelBadgeClass(r.priority)}`}>
                            {r.priority}
                          </span>
                        </td>
                        <td className="px-3 py-3 max-w-[180px] text-ink">
                          <div className="truncate" title={r.supplier_display}>{r.supplier_display}</div>
                          {r.supplier_options.length > 1 && (
                            <div className="font-mono text-[10px] text-ink-muted">
                              +{r.supplier_options.length - 1} alt.
                            </div>
                          )}
                        </td>
                        {effectiveRealTab === 'all_evaluated' && (
                          <td className="px-3 py-3 font-mono text-right tabular-nums">
                            {r.estimated_unit_rate !== null ? formatExactINR(r.estimated_unit_rate) : '—'}
                          </td>
                        )}
                        <td
                          className="px-3 py-3 font-mono text-right tabular-nums font-semibold whitespace-nowrap"
                          title={r.estimated_cost !== null ? formatExactINR(r.estimated_cost) : undefined}
                        >
                          {r.estimated_cost !== null ? (
                            formatCompactINR(r.estimated_cost)
                          ) : (
                            <span className="text-ink-muted font-normal">Unavailable</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleInspectProduct(r.product_id)}
                            className="px-2.5 py-1 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-label-sm cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="border border-line rounded-lg overflow-auto max-h-[520px] bg-surface">
                {effectiveRealTab === 'excess' ? (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                      <tr>
                        <th className="px-3 py-2.5">Product</th>
                        <th className="px-3 py-2.5 text-right">Stock</th>
                        <th className="px-3 py-2.5 text-right">90d Demand</th>
                        <th className="px-3 py-2.5 text-right">Excess Qty</th>
                        <th className="px-3 py-2.5 text-right">Excess Value</th>
                        <th className="px-3 py-2.5 text-right">Cover</th>
                        <th className="px-3 py-2.5">Reason</th>
                        <th className="px-3 py-2.5 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-body text-body-sm">
                      {filteredExcess.slice(0, 100).map((x) => (
                        <tr key={x.product_id} className="hover:bg-surface-muted/50">
                          <td className="px-3 py-3">
                            <div className="font-label text-ink">{x.product_name}</div>
                            <div className="font-mono text-[11px] text-ink-muted">{x.category}</div>
                          </td>
                          <td className="px-3 py-3 font-mono text-right">{x.current_stock}</td>
                          <td className="px-3 py-3 font-mono text-right">{x.predicted_demand}</td>
                          <td className="px-3 py-3 font-mono text-right font-semibold text-warn">{x.excess_quantity}</td>
                          <td className="px-3 py-3 font-mono text-right" title={x.excess_value !== null ? formatExactINR(x.excess_value) : undefined}>
                            {x.excess_value !== null ? formatCompactINR(x.excess_value) : 'Missing val'}
                          </td>
                          <td className="px-3 py-3 font-mono text-right">{x.stock_cover_days}d</td>
                          <td className="px-3 py-3 text-ink-muted max-w-[260px]">{x.reason}</td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleInspectProduct(x.product_id)}
                              className="px-2.5 py-1 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-label-sm cursor-pointer"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : effectiveRealTab === 'slow' || effectiveRealTab === 'dead' ? (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                      <tr>
                        <th className="px-3 py-2.5">Product</th>
                        <th className="px-3 py-2.5 text-right">Stock</th>
                        <th className="px-3 py-2.5 text-right">Stock Value</th>
                        <th className="px-3 py-2.5">Last Sale</th>
                        <th className="px-3 py-2.5 text-right">Days No Sale</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Explanation</th>
                        <th className="px-3 py-2.5 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-body text-body-sm">
                      {(effectiveRealTab === 'slow' ? filteredSlow : filteredDead).slice(0, 100).map((s) => (
                        <tr key={s.product_id} className="hover:bg-surface-muted/50">
                          <td className="px-3 py-3">
                            <div className="font-label text-ink">{s.product_name}</div>
                            <div className="font-mono text-[11px] text-ink-muted">{s.category}</div>
                          </td>
                          <td className="px-3 py-3 font-mono text-right">{s.current_stock}</td>
                          <td className="px-3 py-3 font-mono text-right" title={s.stock_value !== null ? formatExactINR(s.stock_value) : undefined}>
                            {s.stock_value !== null ? formatCompactINR(s.stock_value) : 'Missing val'}
                          </td>
                          <td className="px-3 py-3 font-mono text-ink-muted">{s.last_sale_date || 'None'}</td>
                          <td className="px-3 py-3 font-mono text-right">
                            {s.days_without_sale !== null ? `${s.days_without_sale}d` : 'N/A'}
                          </td>
                          <td className="px-3 py-3">
                            <span className={`px-2 py-0.5 rounded-sm font-mono text-[11px] ${riskLevelBadgeClass(s.status)}`}>
                              {s.status}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-ink-muted max-w-[260px]">{s.reason}</td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleInspectProduct(s.product_id)}
                              className="px-2.5 py-1 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-label-sm cursor-pointer"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                      <tr>
                        <th className="px-3 py-2.5">Product</th>
                        <th className="px-3 py-2.5 text-right">Stock</th>
                        <th className="px-3 py-2.5 text-right">Forecast/Mo</th>
                        <th className="px-3 py-2.5 text-right">Cover (Days)</th>
                        <th className="px-3 py-2.5">Est. Stockout</th>
                        <th className="px-3 py-2.5">Risk Level</th>
                        <th className="px-3 py-2.5">Problem Explanation</th>
                        <th className="px-3 py-2.5 text-right">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-body text-body-sm">
                      {critHighList.slice(0, 120).map((r) => (
                        <tr key={r.product_id} className="hover:bg-surface-muted/50">
                          <td className="px-3 py-3">
                            <div className="font-label text-ink">{r.product_name}</div>
                            <div className="font-mono text-[11px] text-ink-muted">
                              {r.category} · {r.selected_model}
                            </div>
                          </td>
                          <td className="px-3 py-3 font-mono text-right tabular-nums">
                            {r.current_stock === null ? (
                              <span className="text-ink-muted">Missing</span>
                            ) : r.is_negative_stock ? (
                              <span className="text-danger font-semibold">{r.current_stock} (Neg)</span>
                            ) : (
                              <span>{r.current_stock}</span>
                            )}
                          </td>
                          <td className="px-3 py-3 font-mono text-right tabular-nums">{r.predicted_demand}</td>
                          <td className="px-3 py-3 font-mono text-right tabular-nums">
                            {r.days_until_stockout !== null ? `${r.days_until_stockout}d` : '—'}
                          </td>
                          <td className="px-3 py-3 font-mono text-ink-muted whitespace-nowrap">
                            {r.expected_stockout_date || '—'}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-sm font-mono text-[11px] ${riskLevelBadgeClass(r.risk_level)}`}>
                              {r.risk_level}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-ink-muted max-w-[260px]">{r.reason}</td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleInspectProduct(r.product_id)}
                              className="px-2.5 py-1 rounded-sm border border-line bg-surface hover:bg-canvas font-label text-label-sm cursor-pointer"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          <aside className="editorial-card lg:col-span-3 border border-line rounded-lg bg-surface p-5 flex flex-col gap-5">
            {hasReorder && reoSummary && (
              <div className="flex flex-col gap-3 pb-4 border-b border-line">
                <div>
                  <h2 className="font-display text-section-title text-ink">Purchase Summary</h2>
                  <p className="font-body text-body-sm text-ink-muted">Draft replenishment spend &amp; supplier readiness</p>
                </div>
                <div className="font-mono text-kpi text-ink tabular-nums" title={formatExactINR(reoSummary.estimated_total_purchase_cost)}>
                  {formatCompactINR(reoSummary.estimated_total_purchase_cost)}
                </div>
                <div className="text-[12px] text-ink-muted flex flex-col gap-1">
                  <div>
                    Priced SKUs: <span className="font-mono text-ink">{reoSummary.priced_reorder_items_count}</span> · Missing rate:{' '}
                    <span className="font-mono text-ink">{reoSummary.unpriced_reorder_items_count}</span>
                  </div>
                  <div>
                    Supplier matched: <span className="font-mono text-ink">{reoSummary.items_with_supplier_count}</span> · Unassigned:{' '}
                    <span className="font-mono text-ink">{reoSummary.items_without_supplier_count}</span>
                  </div>
                  {reoSummary.reconciliation_required_count > 0 && (
                    <div className="text-danger">
                      {reoSummary.reconciliation_required_count} negative stock SKUs flagged for reconciliation.
                    </div>
                  )}
                </div>
                <div className="bg-surface-muted border border-line rounded-md p-3 text-[11.5px] text-ink-muted flex flex-col gap-1">
                  <div className="font-label text-ink">Replenishment Formulas</div>
                  <div>ROP = Daily Demand × {reorderLatest?.config?.lead_time_days ?? leadTimeDays}d + Safety Stock</div>
                  <div>SS = Z ({reorderLatest?.config?.z_score ?? 1.6449}) × σ_daily × √LT</div>
                  <div>Order = MAX(0, Target({(reorderLatest?.config?.lead_time_days ?? leadTimeDays) + (reorderLatest?.config?.review_period_days ?? reviewPeriodDays)}d) − Stock)</div>
                </div>
              </div>
            )}

            {diag && (
              <>
                <div>
                  <h2 className="font-display text-section-title text-ink">Capital At Risk</h2>
                  <p className="font-body text-body-sm text-ink-muted">Verified stock value locked in excess &amp; slow stock</p>
                </div>
                <div className="flex flex-col gap-1 pb-4 border-b border-line" title={formatExactINR(capitalTotal)}>
                  <AnimatedNumber value={capitalTotal} format={formatCompactINR} className="font-mono text-kpi text-ink tabular-nums" />
                  <span className="font-body text-label-sm text-ink-muted">
                    Reliable valuations only ({diag.excess_missing_value_count} excess SKUs missing valuation)
                  </span>
                </div>
                <div className="flex flex-col gap-3">
                  {[
                    { label: 'Excess Stock Value', val: diag.total_excess_value, cls: 'bg-accent' },
                    { label: 'Dead Stock Value', val: diag.dead_stock_value, cls: 'bg-danger' },
                    { label: 'Slow-Moving Value', val: diag.slow_moving_stock_value, cls: 'bg-warn' },
                  ].map((b) => {
                    const pct = capitalTotal > 0 ? Math.max(0, Math.round((b.val / capitalTotal) * 100)) : 0;
                    return (
                      <div key={b.label} className="flex flex-col gap-1" title={formatExactINR(b.val)}>
                        <div className="flex justify-between text-body-sm">
                          <span className="text-ink font-medium">{b.label}</span>
                          <span className="font-mono text-mono-sm font-semibold">{formatCompactINR(b.val)}</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-rail overflow-hidden">
                          <div className={`h-full rounded-full ${b.cls}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {thresholds && (
              <div className="bg-surface-muted border border-line rounded-md p-3.5 flex flex-col gap-1 text-[11.5px] text-ink-muted">
                <div className="font-label text-label-sm text-ink">Phase 6 Risk Thresholds</div>
                <div>Critical: ≤ {thresholds.critical_days}d · High: ≤ {thresholds.high_days}d</div>
                <div>Medium: ≤ {thresholds.medium_days}d · Excess: &gt; {thresholds.excess_cover_days}d</div>
              </div>
            )}
          </aside>
        </section>

        {(detailLoading || productDetail) && (
          <div className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-3xl max-h-[88vh] bg-surface border border-line rounded-lg shadow-xl overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-line bg-surface-muted flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-section-title text-ink">
                    {detailLoading
                      ? 'Loading product calculation breakdown…'
                      : productDetail?.reorder?.recommendation.product_name ||
                        productDetail?.risk?.product_risk.product_name}
                  </h3>
                  <p className="font-body text-body-sm text-ink-muted">
                    Snapshot {productDetail?.reorder?.snapshot_date || productDetail?.risk?.as_of_date} ·{' '}
                    {productDetail?.reorder?.recommendation.category || productDetail?.risk?.product_risk.category}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProductDetail(null)}
                  className="w-8 h-8 rounded-md inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
                  aria-label="Close product breakdown"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>
              {productDetail && (
                <div className="p-5 overflow-y-auto flex flex-col gap-4 text-body-sm">
                  {productDetail.reorder?.recommendation && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border border-line rounded-md p-3 bg-surface-muted font-mono">
                        <div>
                          <div className="text-[11px] text-ink-muted">Current Stock</div>
                          <div className="font-semibold text-ink">
                            {productDetail.reorder.recommendation.current_stock ?? 'Missing'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">Forecast ({productDetail.reorder.recommendation.forecast_horizon_days}d)</div>
                          <div className="font-semibold text-ink">
                            {productDetail.reorder.recommendation.predicted_demand} ({productDetail.reorder.recommendation.forecast_daily_demand ?? '—'}/d)
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">Reorder Point</div>
                          <div className="font-semibold text-ink">
                            {productDetail.reorder.recommendation.reorder_point ?? 'Unavailable'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">Recommended Qty</div>
                          <div className="font-semibold text-danger">
                            {productDetail.reorder.recommendation.suggested_quantity} {productDetail.reorder.recommendation.unit || ''}
                          </div>
                        </div>
                      </div>

                      <div className="border border-line rounded-md p-3.5 flex flex-col gap-1.5">
                        <div className="font-label text-ink">
                          Replenishment Calculation &amp; Assumptions ({productDetail.reorder.recommendation.priority})
                        </div>
                        <div className="text-ink-muted">{productDetail.reorder.recommendation.reason}</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 text-[12px] font-mono text-ink-muted border-t border-line mt-1">
                          <div>Lead Time: {productDetail.reorder.recommendation.lead_time_days}d (Demand: {productDetail.reorder.recommendation.lead_time_demand ?? '—'})</div>
                          <div>Safety Stock: {productDetail.reorder.recommendation.safety_stock ?? '—'} ({productDetail.reorder.recommendation.safety_stock_method})</div>
                          <div>Daily Demand σ: {productDetail.reorder.recommendation.daily_demand_std ?? 'N/A'} · Z={productDetail.reorder.recommendation.z_score}</div>
                          <div>Target Stock: {productDetail.reorder.recommendation.target_stock ?? '—'} · Rounding: {productDetail.reorder.recommendation.rounding_rule}</div>
                        </div>
                        <div className="text-[11.5px] text-ink-muted">
                          Lead Time Source: {productDetail.reorder.recommendation.lead_time_source}
                        </div>
                      </div>

                      <div className="border border-line rounded-md p-3.5 flex flex-col gap-2">
                        <div className="font-label text-ink">
                          Supplier Suggestion &amp; Cost Estimate ({productDetail.reorder.recommendation.supplier_display})
                        </div>
                        <div className="text-[12px] text-ink-muted">
                          Source: {productDetail.reorder.recommendation.supplier_source} · Rate:{' '}
                          {productDetail.reorder.recommendation.estimated_unit_rate !== null
                            ? `${formatExactINR(productDetail.reorder.recommendation.estimated_unit_rate)} (${productDetail.reorder.recommendation.rate_source})`
                            : 'Unavailable'}{' '}
                          · Est. Purchase Cost:{' '}
                          <span className="font-mono font-semibold text-ink">
                            {productDetail.reorder.recommendation.estimated_cost !== null
                              ? formatExactINR(productDetail.reorder.recommendation.estimated_cost)
                              : 'Unavailable'}
                          </span>
                        </div>
                        {productDetail.reorder.recommendation.supplier_options.length > 0 && (
                          <div className="overflow-x-auto border border-line rounded-sm">
                            <table className="w-full text-left font-mono text-[11px]">
                              <thead className="bg-surface-muted border-b border-line text-ink-muted">
                                <tr>
                                  <th className="px-2.5 py-1.5">Historical Supplier</th>
                                  <th className="px-2.5 py-1.5 text-right">Orders</th>
                                  <th className="px-2.5 py-1.5 text-right">Total Qty</th>
                                  <th className="px-2.5 py-1.5">Last Date</th>
                                  <th className="px-2.5 py-1.5 text-right">Latest Rate</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-line">
                                {productDetail.reorder.recommendation.supplier_options.map((opt) => (
                                  <tr key={opt.supplier_name}>
                                    <td className="px-2.5 py-1.5 text-ink">{opt.supplier_name}</td>
                                    <td className="px-2.5 py-1.5 text-right">{opt.transactions_count}</td>
                                    <td className="px-2.5 py-1.5 text-right">{opt.total_quantity}</td>
                                    <td className="px-2.5 py-1.5">{opt.last_purchase_date || '—'}</td>
                                    <td className="px-2.5 py-1.5 text-right">
                                      {opt.latest_rate !== null ? formatExactINR(opt.latest_rate) : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {productDetail.risk?.product_risk.stockout_risk && (
                    <div className="border border-line rounded-md p-3">
                      <div className="font-label text-ink">
                        Phase 6 Stockout Risk: {productDetail.risk.product_risk.stockout_risk.risk_level}
                      </div>
                      <div className="text-ink-muted mt-1">{productDetail.risk.product_risk.stockout_risk.reason}</div>
                    </div>
                  )}
                  {productDetail.risk?.product_risk.excess_stock && (
                    <div className="border border-line rounded-md p-3">
                      <div className="font-label text-ink">
                        Excess Stock: {productDetail.risk.product_risk.excess_stock.excess_quantity} excess units
                      </div>
                      <div className="text-ink-muted mt-1">{productDetail.risk.product_risk.excess_stock.reason}</div>
                    </div>
                  )}
                  {productDetail.risk?.product_risk.slow_dead_status && (
                    <div className="border border-line rounded-md p-3">
                      <div className="font-label text-ink">
                        Movement Risk: {productDetail.risk.product_risk.slow_dead_status.status}
                      </div>
                      <div className="text-ink-muted mt-1">{productDetail.risk.product_risk.slow_dead_status.reason}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </>
    );
  }

  // ===========================================================================
  // MODE B: USER HAS REAL PROCESSED BATCHES, PHASE 7 NOT RUN YET
  // ===========================================================================
  if (
    isAuthenticated &&
    (hasProcessedBatches || hasPhase5) &&
    !riskLoading &&
    !reorderLatest?.has_reorder_analysis
  ) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Reorder &amp; Purchase Recommendations</h1>
            <p className="font-body text-body-md text-ink-muted">
              Processed datasets are available. Run Phase 7 Reorder Point, Safety Stock &amp; Draft PO Engine.
            </p>
          </div>
        </header>
        {riskError && (
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {riskError}
          </div>
        )}
        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-accent">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">shopping_cart_checkout</span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Generate Reorder Recommendations</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Compute safety stock, reorder points, recommended order quantities, supplier suggestions, and draft purchase totals from your PostgreSQL data.
            </p>
          </div>
          <button
            type="button"
            disabled={runningWorkflow}
            onClick={() => void handleRunReorderWorkflow()}
            className="btn-tactile px-5 py-2.5 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {runningWorkflow ? 'Calculating Reorder Plan…' : 'Calculate Reorder Recommendations'}
          </button>
        </section>
      </>
    );
  }

  // ===========================================================================
  // MODE C: DEMO WORKSPACE (only when no real processed batches exist)
  // ===========================================================================
  if (isDemoCleared || skus.length === 0) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Recommendations</h1>
            <p className="font-body text-body-md text-ink-muted text-pretty">
              Actionable reorder suggestions and excess-stock diagnostics based on demand forecasts.
            </p>
          </div>
        </header>
        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-ink">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">inventory_2</span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">No reorder recommendations yet</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Upload your ledger or load sample data to inspect reorder points, supplier suggestions, and inventory risks.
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
      {riskLoading && (
        <div className="border border-line rounded-md bg-surface-muted px-4 py-2.5 font-body text-body-sm text-ink-muted">
          Checking backend reorder analysis…
        </div>
      )}
      {riskError && (
        <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
          {riskError}
        </div>
      )}
      {/* Existing Demo View preserved intact */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Recommendations (Demo)</h1>
          <p className="font-body text-body-md text-ink-muted text-pretty">
            Actionable reorder suggestions and excess-stock savings based on sample demand forecasts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <EditorialSelect
            ariaLabel="Forecast horizon"
            icon="schedule"
            value={String(horizonMult)}
            onChange={(v) => setHorizonMult(Number(v))}
            options={[
              { value: '1', label: 'Next 30 days' },
              { value: '0.65', label: 'Next 14 days' },
              { value: '1.75', label: 'Next 60 days' },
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
              { value: 'Lighting & Electrical', label: 'Lighting & Electrical' },
              { value: 'Smart Devices', label: 'Smart Devices' },
              { value: 'Power & Backup', label: 'Power & Backup' },
              { value: 'Home Appliances', label: 'Home Appliances' },
              { value: 'Accessories', label: 'Accessories' },
            ]}
            className="min-w-[172px]"
          />
        </div>
      </header>

      <section aria-label="Recommendations summary" className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="py-5 sm:pr-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Products to Reorder</span>
          <AnimatedNumber value={counts.totalProductsToReorder} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ink-muted">worth {formatINR(counts.totalReorderWorth)}</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Low Stock Products</span>
          <AnimatedNumber value={counts.lowStockCount} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-danger">{counts.outOfStockCount} out of stock · {counts.lowStockCount} low</span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Overstock Products</span>
          <AnimatedNumber value={counts.overstock} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-warn">{counts.overstockOnlyCount} overstock · {counts.deadStockCount} dead stock</span>
        </div>
        <div className="py-5 sm:pl-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Potential Savings</span>
          <AnimatedNumber value={counts.potentialSavings} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ok">Overstock release value</span>
        </div>
      </section>

      <section className="animate-stagger-2 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="editorial-card lg:col-span-9 border border-line rounded-lg bg-surface p-5 flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center rounded-md bg-rail/80 p-0.5 border border-line">
              {[
                { id: 'all' as const, label: `All (${counts.all})` },
                { id: 'reorder' as const, label: `Stock Reorder (${counts.reorder})` },
                { id: 'hike' as const, label: `Price Hike (${counts.hike})` },
                { id: 'overstock' as const, label: `Overstock (${counts.overstock})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border cursor-pointer ${
                    activeTab === tab.id ? 'bg-surface text-ink border-line font-semibold' : 'text-ink-muted border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line">
              {[
                { mult: 1, label: 'Normal' },
                { mult: 1.2, label: '+20%' },
                { mult: 1.4, label: '+40%' },
              ].map((sc) => (
                <button
                  key={sc.label}
                  type="button"
                  onClick={() => setScenarioMult(sc.mult)}
                  className={`px-2.5 py-1 rounded-sm font-label text-label-sm border cursor-pointer ${
                    scenarioMult === sc.mult ? 'bg-surface text-ink border-line font-semibold' : 'text-ink-muted border-transparent'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border border-line rounded-lg overflow-x-auto bg-surface">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-muted border-b border-line font-label text-label-sm text-ink-muted">
                <tr>
                  <th className="pl-3 pr-1.5 py-2.5 w-8">
                    <input type="checkbox" checked={allVisibleSelected} onChange={handleToggleSelectAll} aria-label="Select all" />
                  </th>
                  <th className="px-2 py-2.5">Product</th>
                  <th className="px-2 py-2.5 text-right">Stock</th>
                  <th className="px-2 py-2.5 text-right">Rec. Qty</th>
                  <th className="px-2 py-2.5">Priority</th>
                  <th className="px-2 py-2.5">Reason</th>
                  <th className="px-2 py-2.5 text-right">Est. Value</th>
                  <th className="pl-2 pr-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visibleRows.map((row) => {
                  const isOverstock = row.recType === 'overstock';
                  const isHike = row.recType === 'hike';
                  const scaledQty = isOverstock ? 0 : Math.round(row.recommendedQty * effectiveMult);
                  const scaledVal = isOverstock ? row.excessValue : Math.round(row.estOrderValue * effectiveMult);
                  const isDone = isOverstock ? row.clearancePlanned : isHike ? row.costReviewed : row.queuedPo;
                  return (
                    <tr key={row.id}>
                      <td className="pl-3 pr-1.5 py-3">
                        <input type="checkbox" checked={selectedIds.includes(row.id)} onChange={() => handleToggleRow(row.id)} aria-label={`Select ${row.name}`} />
                      </td>
                      <td className="px-2 py-3 font-label text-ink">{row.name}</td>
                      <td className="px-2 py-3 font-mono text-right">{row.currentStock}</td>
                      <td className="px-2 py-3 font-mono text-right">{isOverstock ? '—' : scaledQty}</td>
                      <td className="px-2 py-3">{row.priority}</td>
                      <td className="px-2 py-3 text-ink-muted">{row.reason}</td>
                      <td className="px-2 py-3 font-mono text-right">{formatINR(scaledVal)}</td>
                      <td className="pl-2 pr-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => (isOverstock ? markClearancePlanned(row.id) : openSkuDrawer(row.id, scaledQty))}
                          className="px-2.5 py-1 rounded-md border border-line bg-surface font-label text-label-sm cursor-pointer"
                        >
                          {isDone ? 'Done ✓' : isOverstock ? 'Clear Stock' : 'Review'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between px-4 py-3 rounded-lg bg-surface-muted border border-line">
            <span className="font-label text-label-md text-ink">{batchStats.count} selected · {formatINR(batchStats.total)}</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setShowAllRows((p) => !p)} className="font-label text-label-sm text-ink hover:text-accent cursor-pointer">
                {showAllRows ? 'Show compact' : 'View All →'}
              </button>
              <button type="button" onClick={handleBatchGenerate} className="btn-tactile px-4 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm cursor-pointer">
                {batchQueued ? 'POs Queued ✓' : 'Generate POs →'}
              </button>
            </div>
          </div>
        </div>

        <aside className="editorial-card lg:col-span-3 border border-line rounded-lg bg-surface p-5 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Potential Savings</h2>
            <EditorialSelect
              ariaLabel="Savings filter"
              size="sm"
              variant="muted"
              value={savingsFilter}
              onChange={(v) => setSavingsFilter(v as typeof savingsFilter)}
              options={[
                { value: 'Overstock Only', label: 'Overstock Only' },
                { value: 'Dead Stock Only', label: 'Dead Stock Only' },
                { value: 'All Excess', label: 'All Excess' },
              ]}
              className="min-w-[128px]"
            />
          </div>
          <AnimatedNumber value={savingsBreakdown.total} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <div className="flex flex-col gap-2">
            {savingsBreakdown.bars.map((bar) => (
              <div key={bar.label} onMouseEnter={(e) => setSavingsTooltip({ title: bar.label, subtitle: `${bar.pct}%`, rows: [{ label: 'Capital', value: formatINR(bar.amount) }], x: e.clientX, y: e.clientY })} onMouseLeave={() => setSavingsTooltip(null)}>
                <div className="flex justify-between text-body-sm">
                  <span>{bar.label}</span>
                  <span className="font-mono">{formatINR(bar.amount)}</span>
                </div>
                <div className="w-full h-2 rounded-full bg-rail overflow-hidden">
                  <div className={`h-full rounded-full ${bar.color}`} style={{ width: `${bar.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </aside>
      </section>
      <ChartTooltip data={savingsTooltip} />
    </>
  );
};
