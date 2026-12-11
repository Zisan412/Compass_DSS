import React, { useMemo, useState } from 'react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatINR } from '../data/compassDemoData';

type RecTab = 'all' | 'reorder' | 'hike' | 'overstock';

export const RecommendationsPage: React.FC = () => {
  const {
    skus,
    isDemoCleared,
    setImportModalOpen,
    restoreDemoData,
    openSkuDrawer,
    batchQueuePos,
    markClearancePlanned,
    showToast,
  } = useCompass();

  const [horizonMult, setHorizonMult] = useState<number>(1);
  const [categoryFilter, setCategoryFilter] = useState<string>('All Categories');
  const [scenarioMult, setScenarioMult] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<RecTab>('all');
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(['sku-led-009', 'sku-rtr-db2', 'sku-stb-220']);
  const [savingsFilter, setSavingsFilter] = useState<'Overstock Only' | 'Dead Stock Only' | 'All Excess'>('Overstock Only');
  const [batchQueued, setBatchQueued] = useState(false);
  const [savingsTooltip, setSavingsTooltip] = useState<ChartTooltipData | null>(null);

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
    // Order matches the Stitch table first (LED Bulb 9W, Router, Stabilizer, Copper Wire, UPS, Smart Plug, etc.)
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
    if (!showAllRows && activeTab === 'all') {
      return filtered.slice(0, 6);
    }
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
      if (savingsFilter === 'Overstock Only') return s.status === 'overstock' || s.status === 'dead_stock';
      if (savingsFilter === 'Dead Stock Only') return s.status === 'dead_stock';
      return s.status === 'overstock' || s.status === 'dead_stock';
    });

    const total =
      savingsFilter === 'Dead Stock Only'
        ? excessSkus.reduce((sum, s) => sum + s.excessValue, 0)
        : skus.filter((s) => s.status === 'overstock' || s.status === 'dead_stock').reduce((sum, s) => sum + s.excessValue, 0);

    if (savingsFilter === 'Dead Stock Only') {
      return {
        total,
        bars: [
          { label: 'Lighting & Electrical', amount: total || 4625, pct: 100, color: 'bg-ink' },
        ],
      };
    }

    const homeAppliances = skus
      .filter((s) => s.category === 'Home Appliances' && (s.status === 'overstock' || s.status === 'dead_stock'))
      .reduce((sum, s) => sum + s.excessValue, 0);
    const otherExcess = Math.max(0, total - homeAppliances);
    const haPct = total > 0 ? Math.round((homeAppliances / total) * 100) : 54;
    const otherPct = total > 0 ? 100 - haPct : 46;

    return {
      total,
      bars: [
        { label: 'Home Appliances', amount: homeAppliances, pct: haPct, color: 'bg-accent' },
        { label: 'Lighting & Electrical', amount: otherExcess, pct: otherPct, color: 'bg-ink' },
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

  if (isDemoCleared || skus.length === 0) {
    return (
      <>
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-page-title text-ink">Recommendations</h1>
            <p className="font-body text-body-md text-ink-muted text-pretty">
              Actionable reorder suggestions and excess-stock savings based on demand forecasts.
            </p>
          </div>
        </header>

        <section className="animate-stagger-1 border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-ink">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              inventory_2
            </span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">No reorder recommendations yet</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Upload your ledger or load sample data to generate prioritized reorder quantities, cost-hike alerts, and excess-stock savings.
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
      {/* Calm Editorial Header + Controls */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Recommendations</h1>
          <p className="font-body text-body-md text-ink-muted text-pretty">
            Actionable reorder suggestions and excess-stock savings based on demand forecasts.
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

      {/* Clean 4-Metric Strip */}
      <section
        aria-label="Recommendations summary"
        className="animate-stagger-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line"
      >
        <div className="py-5 sm:pr-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Products to Reorder</span>
          <AnimatedNumber value={counts.totalProductsToReorder} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ink-muted">
            worth <AnimatedNumber value={counts.totalReorderWorth} format={formatINR} className="font-mono tabular-nums" />
          </span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Low Stock Products</span>
          <AnimatedNumber value={counts.lowStockCount} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-danger">
            {counts.outOfStockCount} out of stock · {counts.lowStockCount} low
          </span>
        </div>
        <div className="py-5 sm:px-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Overstock Products</span>
          <AnimatedNumber value={counts.overstock} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-warn">
            {counts.overstockOnlyCount} overstock · {counts.deadStockCount} dead stock
          </span>
        </div>
        <div className="py-5 sm:pl-6 flex flex-col gap-1">
          <span className="font-body text-body-sm text-ink-muted">Potential Savings</span>
          <AnimatedNumber value={counts.potentialSavings} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
          <span className="font-body text-label-sm text-ok">Overstock release value</span>
        </div>
      </section>

      {/* Asymmetric 2-Column Workspace: Recommended Actions (9 cols) + Potential Savings (3 cols) */}
      <section aria-label="Action plan and savings" className="animate-stagger-2 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Recommended Actions Card */}
        <div className="editorial-card lg:col-span-9 border border-line rounded-lg bg-surface p-5 flex flex-col gap-5">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-section-title text-ink">Recommended Actions</h2>
              <p className="font-body text-body-sm text-ink-muted">
                Products requiring immediate reorder or excess-stock review.
              </p>
            </div>

            {/* Demand Scenario Switcher */}
            <div
              className="inline-flex items-center rounded-md bg-rail/80 p-0.5 border border-line shrink-0"
              role="group"
              aria-label="Demand forecast scenario"
            >
              {[
                { mult: 1, label: 'Normal' },
                { mult: 1.2, label: '+20% Festive' },
                { mult: 1.4, label: '+40% Peak' },
              ].map((sc) => {
                const active = scenarioMult === sc.mult;
                return (
                  <button
                    key={sc.label}
                    type="button"
                    onClick={() => setScenarioMult(sc.mult)}
                    className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
                      active
                        ? 'bg-surface text-ink border-line shadow-[0_1px_2px_rgba(20,20,23,0.06)] font-semibold'
                        : 'text-ink-muted hover:text-ink border-transparent'
                    }`}
                  >
                    {sc.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filter Tabs + View All */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex flex-wrap items-center rounded-md bg-rail/80 p-0.5 border border-line"
              role="tablist"
              aria-label="Filter recommendations"
            >
              {[
                { id: 'all' as const, label: `All (${counts.all})` },
                { id: 'reorder' as const, label: `Stock Reorder (${counts.reorder})` },
                { id: 'hike' as const, label: `Price Hike (${counts.hike})` },
                { id: 'overstock' as const, label: `Overstock (${counts.overstock})` },
              ].map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-2.5 py-1 rounded-sm font-label text-label-sm border whitespace-nowrap transition-all cursor-pointer ${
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
            <button
              type="button"
              onClick={() => setShowAllRows((prev) => !prev)}
              className="font-label text-label-sm text-ink hover:text-accent transition-colors shrink-0 cursor-pointer"
            >
              {showAllRows ? 'Show compact' : 'View All →'}
            </button>
          </div>

          {/* Recommendations Ledger Table */}
          <div className="border border-line rounded-lg overflow-x-auto bg-surface">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-muted border-b border-line">
                <tr>
                  <th scope="col" className="pl-3 pr-1.5 py-2.5 w-8">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={handleToggleSelectAll}
                      aria-label="Select all recommendations"
                      className="w-4 h-4 rounded-sm border-line-strong text-ink focus:ring-ink"
                    />
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted">
                    Product
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted text-right">
                    Stock
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">
                    Rec. Qty
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted">
                    Priority
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted">
                    Reason
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">
                    Est. Value
                  </th>
                  <th scope="col" className="pl-2 pr-3 py-2.5 font-label text-label-sm text-ink-muted text-right">
                    Action
                  </th>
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
                    <tr key={row.id} className="hover:bg-surface-muted transition-colors">
                      <td className="pl-3 pr-1.5 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(row.id)}
                          onChange={() => handleToggleRow(row.id)}
                          aria-label={`Select ${row.name}`}
                          className="w-4 h-4 rounded-sm border-line-strong text-ink focus:ring-ink"
                        />
                      </td>
                      <td className="px-2 py-3">
                        <div className="font-label text-label-md text-ink">{row.name}</div>
                        <div className="font-body text-label-sm text-ink-muted mt-0.5">{row.category}</div>
                      </td>
                      <td
                        className={`px-2 py-3 font-mono text-mono-sm text-right tabular-nums ${
                          row.currentStock === 0 ? 'text-danger' : 'text-ink'
                        }`}
                      >
                        {row.currentStock}
                      </td>
                      <td
                        className={`px-2 py-3 font-mono text-mono-sm text-right tabular-nums ${
                          isOverstock ? 'text-ink-muted' : 'text-ink font-semibold'
                        }`}
                      >
                        {isOverstock ? '—' : scaledQty}
                      </td>
                      <td className="px-2 py-3">
                        {row.priority === 'High' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-danger-soft text-danger font-label text-label-sm whitespace-nowrap">
                            High
                          </span>
                        ) : row.priority === 'Medium' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-warn-soft text-warn font-label text-label-sm whitespace-nowrap">
                            Medium
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-surface-muted border border-line text-ink-muted font-label text-label-sm whitespace-nowrap">
                            Low
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-3 font-body text-body-sm text-ink-muted">{row.reason}</td>
                      <td className="px-2 py-3 font-mono text-mono-sm text-ink font-semibold text-right tabular-nums whitespace-nowrap">
                        {formatINR(scaledVal)}
                      </td>
                      <td className="pl-2 pr-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            if (isOverstock) {
                              markClearancePlanned(row.id);
                              showToast(
                                row.clearancePlanned
                                  ? `Removed clearance flag for ${row.name}`
                                  : `Clearance plan prepared for ${row.name}`,
                              );
                            } else {
                              openSkuDrawer(row.id, scaledQty);
                            }
                          }}
                          className={`inline-flex items-center justify-center px-2.5 py-1.5 rounded-md font-label text-label-sm transition-colors whitespace-nowrap min-w-[84px] cursor-pointer ${
                            isDone
                              ? 'bg-accent text-surface border border-accent'
                              : row.recType === 'reorder'
                                ? 'bg-ink text-surface hover:opacity-90'
                                : 'bg-surface border border-line text-ink hover:bg-canvas'
                          }`}
                        >
                          {isDone
                            ? 'Queued ✓'
                            : isOverstock
                              ? 'Clear Stock'
                              : isHike
                                ? 'Review Cost'
                                : 'Reorder'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Batch PO Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-surface-muted border border-line">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-accent shrink-0" />
              <span className="font-label text-label-md text-ink tabular-nums">
                {batchStats.count} {batchStats.count === 1 ? 'item' : 'items'} selected · {formatINR(batchStats.total)}
              </span>
            </div>
            <button
              type="button"
              onClick={handleBatchGenerate}
              className={`btn-tactile inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-md text-surface font-label text-label-sm transition-all whitespace-nowrap cursor-pointer ${
                batchQueued ? 'bg-accent' : 'bg-ink hover:opacity-90'
              }`}
            >
              <span>{batchQueued ? 'POs Queued ✓' : 'Generate POs →'}</span>
            </button>
          </div>
        </div>

        {/* Potential Savings Side Panel */}
        <aside
          aria-label="Potential savings breakdown"
          className="editorial-card lg:col-span-3 border border-line rounded-lg bg-surface p-5 flex flex-col gap-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Potential Savings</h2>
            <EditorialSelect
              ariaLabel="Savings filter"
              size="sm"
              variant="muted"
              align="right"
              value={savingsFilter}
              onChange={(v) =>
                setSavingsFilter(v as 'Overstock Only' | 'Dead Stock Only' | 'All Excess')
              }
              options={[
                { value: 'Overstock Only', label: 'Overstock Only' },
                { value: 'Dead Stock Only', label: 'Dead Stock Only' },
                { value: 'All Excess', label: 'All Excess' },
              ]}
              className="shrink-0 min-w-[132px]"
              menuMinWidth={152}
            />
          </div>

          <div className="flex flex-col gap-1 pb-4 border-b border-line">
            <AnimatedNumber value={savingsBreakdown.total} format={formatINR} className="font-mono text-kpi text-ink tabular-nums" />
            <span className="font-body text-body-sm text-ink-muted">Value of excess stock that can be released</span>
          </div>

          <div className="flex flex-col gap-3">
            {savingsBreakdown.bars.map((bar, idx) => (
              <div
                key={bar.label}
                onMouseEnter={(e) =>
                  setSavingsTooltip({
                    title: bar.label,
                    subtitle: `${bar.pct}% of excess`,
                    rows: [
                      {
                        label: 'Releasable Capital',
                        value: formatINR(bar.amount),
                        dotColor: bar.color === 'bg-accent' ? '#2DD4BF' : '#FFFFFF',
                        highlight: true,
                      },
                      { label: 'Filter Scope', value: savingsFilter },
                      { label: 'Suggested Action', value: '15–20% bundle discount' },
                    ],
                    x: e.clientX,
                    y: e.clientY,
                  })
                }
                onMouseMove={(e) =>
                  setSavingsTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                }
                onMouseLeave={() => setSavingsTooltip(null)}
                className="flex flex-col gap-1.5 px-2 py-1.5 -mx-2 rounded-md hover:bg-surface-muted cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-body-sm text-ink font-medium">{bar.label}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">{bar.pct}%</span>
                    <span className="font-mono text-mono-sm text-ink font-semibold tabular-nums">
                      {formatINR(bar.amount)}
                    </span>
                  </div>
                </div>
                <div className="w-full h-2.5 rounded-full bg-rail overflow-hidden">
                  <div
                    className={`animate-bar-x h-full rounded-full ${bar.color}`}
                    style={{ width: `${bar.pct}%`, animationDelay: `${120 + idx * 90}ms` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="bg-surface-muted border border-line rounded-md p-3.5 flex flex-col gap-3 mt-1">
            <p className="font-body text-body-sm text-ink-muted text-pretty">
              Clearing 3 slow-moving SKUs frees {formatINR(savingsBreakdown.total)} in working capital for high-velocity
              stockouts.
            </p>
            <button
              type="button"
              onClick={() => {
                markClearancePlanned();
                showToast('Clearance discount plan prepared for 3 slow-moving SKUs.');
              }}
              className="btn-tactile w-full inline-flex items-center justify-center px-3 py-2 rounded-md bg-surface border border-line text-ink font-label text-label-sm hover:bg-canvas cursor-pointer"
            >
              <span>Create Clearance Plan →</span>
            </button>
          </div>
        </aside>
      </section>

      <ChartTooltip data={savingsTooltip} />
    </>
  );
};
