import React, { useEffect, useMemo, useState } from 'react';
import { ChartTooltip, type ChartTooltipData } from './ChartTooltip';
import { useCompass } from '../context/CompassContext';
import { formatINR } from '../data/compassDemoData';
import type { SkuItem } from '../types/compass';

function getCategoryIcon(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('power') || lower.includes('backup')) return 'battery_charging_full';
  if (lower.includes('appliance') || lower.includes('fan')) return 'mode_fan';
  if (lower.includes('smart')) return 'router';
  if (lower.includes('light') || lower.includes('wire') || lower.includes('electrical')) return 'cable';
  return 'inventory_2';
}

function getAbcClass(priority: SkuItem['priority']): string {
  if (priority === 'High') return 'Class A';
  if (priority === 'Medium') return 'Class A';
  return 'Class B';
}

export const SkuDecisionDrawer: React.FC = () => {
  const {
    drawerSkuId,
    drawerInitialQty,
    closeSkuDrawer,
    skus,
    company,
    confirmSkuAction,
    showToast,
  } = useCompass();

  const sku = useMemo(
    () => (drawerSkuId ? skus.find((s) => s.id === drawerSkuId) || null : null),
    [drawerSkuId, skus],
  );

  const [orderQty, setOrderQty] = useState<number>(0);
  const [runwayTooltip, setRunwayTooltip] = useState<ChartTooltipData | null>(null);

  useEffect(() => {
    if (!sku) return;
    const baseQty =
      drawerInitialQty !== null && drawerInitialQty > 0
        ? drawerInitialQty
        : sku.recommendedQty > 0
          ? sku.recommendedQty
          : Math.max(10, Math.round(sku.demand15d * 1.5));
    setOrderQty(baseQty);
  }, [sku, drawerInitialQty]);

  useEffect(() => {
    if (!sku) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSkuDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sku, closeSkuDrawer]);

  if (!sku) return null;

  const isCostHike = sku.status === 'cost_hike' || sku.recType === 'hike' || Boolean(sku.previousCost);
  const demand30d = Math.max(4, sku.demand15d * 2);
  const dailyDemand = demand30d / 30;
  const safetyStock = Math.max(4, Math.round(dailyDemand * sku.leadTimeDays * 1.6));
  const rop = Math.max(safetyStock + 4, Math.round(dailyDemand * sku.leadTimeDays + safetyStock));
  const daysRemaining = sku.currentStock === 0 ? 0 : Math.max(1, Math.round(sku.currentStock / Math.max(dailyDemand, 0.2)));

  // Pricing & Margin math for Cost Hike Alert
  const oldCost = sku.previousCost ?? Math.round(sku.unitCost * 0.9);
  const costChangePct = sku.costChangePct ?? Number((((sku.unitCost - oldCost) / oldCost) * 100).toFixed(1));
  const marginBefore = sku.marginBeforePct ?? 29.7;
  const currentSellingPrice = Math.round(oldCost / (1 - marginBefore / 100) / 10) * 10;
  const marginAfter = Number((((currentSellingPrice - sku.unitCost) / currentSellingPrice) * 100).toFixed(1));
  const suggestedSellingPrice = Math.round(sku.unitCost / (1 - marginBefore / 100) / 10) * 10;

  const estTotal = orderQty * sku.unitCost;

  // Compute SVG runway coordinates
  const peakStock = Math.max(orderQty, safetyStock * 2, sku.currentStock, 20);
  const yTop = 14;
  const yBottom = 64;
  const mapY = (units: number) => {
    const ratio = Math.min(1, Math.max(0, units / peakStock));
    return Number((yBottom - ratio * (yBottom - yTop)).toFixed(1));
  };

  const safetyY = mapY(safetyStock);
  const todayY = mapY(sku.currentStock);
  const reorderPeakY = mapY(orderQty);
  const endStock = Math.max(safetyStock, orderQty - Math.round(demand30d * 0.55));
  const endY = mapY(endStock);

  // Stockout point X coordinate
  const stockoutX = sku.currentStock === 0 ? 64 : Math.min(115, 48 + Math.min(daysRemaining, 10) * 7);
  const reorderJumpX = stockoutX + 12;

  const handleDownloadPoCsv = () => {
    const today = new Date().toISOString().slice(0, 10);
    const csvRows = [
      ['PO Reference', 'Date', 'Buyer', 'Supplier', 'SKU Code', 'Product Name', 'Category', 'Order Qty', 'Unit Cost (INR)', 'Est. Total (INR)'],
      [
        `PO-${sku.skuCode}-${today.replace(/-/g, '')}`,
        today,
        company.name,
        sku.supplier,
        sku.skuCode,
        sku.name,
        sku.category,
        String(orderQty),
        String(sku.unitCost),
        String(estTotal),
      ],
    ];
    const csvContent = csvRows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `PO_${sku.skuCode}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`Downloaded PO_${sku.skuCode}.csv (${orderQty} units)`);
  };

  const handleConfirm = () => {
    confirmSkuAction(sku.id, {
      orderQty,
      markCostReviewed: isCostHike,
    });
    showToast(
      isCostHike
        ? `Confirmed reorder (${orderQty} units) & cost review for ${sku.name}`
        : `Confirmed reorder for ${sku.name} (${orderQty} units · ${formatINR(estTotal)})`,
    );
    closeSkuDrawer();
  };

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex justify-end bg-ink/35 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`${sku.name} decision details`}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSkuDrawer();
      }}
    >
      <aside className="animate-drawer-in w-full max-w-[448px] bg-surface border-l border-line h-full flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <header className="px-5 py-4 border-b border-line flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-accent-soft border border-accent/20 text-accent flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                {getCategoryIcon(sku.category)}
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-[17px] font-semibold text-ink leading-snug truncate">
                {sku.name}
              </h2>
              <p className="font-mono text-[12px] text-ink-muted truncate mt-0.5">
                SKU: {sku.skuCode} · {sku.category} · {getAbcClass(sku.priority)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSkuDrawer}
            aria-label="Close drawer"
            className="w-8 h-8 rounded-md flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-muted transition-colors shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
          {/* DSS Recommendation Alert Banner */}
          {isCostHike ? (
            <div className="rounded-lg bg-[#F7F5FF] border border-[#DDD6FE] px-4 py-3 flex items-start gap-2.5 text-[#4C1D95]">
              <span className="material-symbols-outlined text-[18px] text-[#6D28D9] mt-0.5 shrink-0" aria-hidden="true">
                warning
              </span>
              <p className="font-body text-body-sm leading-relaxed">
                <strong className="font-semibold">DSS Recommendation:</strong> Supplier cost up {costChangePct}% (
                <span className="font-mono tabular-nums">
                  {formatINR(oldCost)} → {formatINR(sku.unitCost)}
                </span>
                ).
              </p>
            </div>
          ) : (
            <div className="rounded-lg bg-danger-soft border border-danger/25 px-4 py-3 flex items-start gap-2.5 text-danger">
              <span className="material-symbols-outlined text-[18px] mt-0.5 shrink-0" aria-hidden="true">
                warning
              </span>
              <p className="font-body text-body-sm leading-relaxed">
                <strong className="font-semibold">DSS Recommendation:</strong> {sku.reason}.
              </p>
            </div>
          )}

          {/* Projected Stock Runway Card */}
          <section className="border border-line rounded-lg bg-surface p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-ink font-semibold">Projected Stock Runway</span>
              <span
                className={`font-label text-label-sm font-semibold ${
                  sku.currentStock === 0 ? 'text-danger' : 'text-accent'
                }`}
              >
                {sku.currentStock === 0 ? 'Stockout Now' : `Hits 0 in ${daysRemaining} days`}
              </span>
            </div>

            <div className="w-full pt-1">
              <svg
                viewBox="0 0 360 88"
                className="w-full h-auto overflow-visible"
                role="img"
                aria-label="Projected stock runway before and after reorder"
              >
                {/* Safety Stock Dashed Threshold */}
                <line
                  x1="12"
                  y1={safetyY}
                  x2="348"
                  y2={safetyY}
                  stroke="#D97706"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />
                <text
                  x="348"
                  y={Math.max(10, safetyY - 5)}
                  textAnchor="end"
                  className="font-mono text-[10px]"
                  fill="#B45309"
                  fontWeight="600"
                >
                  Safety ({safetyStock})
                </text>

                {/* Pre-reorder descent line (Red) */}
                <line
                  x1="16"
                  y1={todayY}
                  x2={stockoutX}
                  y2={yBottom}
                  stroke="#DC2626"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  pathLength={1}
                  className="animate-draw-line-fast"
                />

                {/* Post-reorder recovery jump & depletion (Dark ink dashed) */}
                <polyline
                  points={`${stockoutX},${yBottom} ${reorderJumpX},${reorderPeakY} 344,${endY}`}
                  fill="none"
                  stroke="#141417"
                  strokeWidth="2.25"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Stockout point marker */}
                <circle cx={stockoutX} cy={yBottom} r="4" fill="#DC2626" stroke="#FFFFFF" strokeWidth="1.5" />

                {/* Interactive Hover Zones for Runway Details */}
                <rect
                  x="0"
                  y="6"
                  width={stockoutX + 4}
                  height="68"
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={(e) =>
                    setRunwayTooltip({
                      title: 'Current Stock Runway',
                      subtitle: sku.currentStock === 0 ? 'Stockout Now' : `${daysRemaining}d left`,
                      rows: [
                        { label: 'On Hand Today', value: `${sku.currentStock} units`, dotColor: '#EF4444', highlight: true },
                        { label: 'Safety Threshold', value: `${safetyStock} units`, dotColor: '#F59E0B' },
                        { label: 'Daily Demand', value: `~${dailyDemand.toFixed(1)} units/day` },
                      ],
                      x: e.clientX,
                      y: e.clientY,
                    })
                  }
                  onMouseMove={(e) =>
                    setRunwayTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                  }
                  onMouseLeave={() => setRunwayTooltip(null)}
                />
                <rect
                  x={stockoutX + 4}
                  y="6"
                  width={Math.max(40, 360 - (stockoutX + 4))}
                  height="68"
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={(e) =>
                    setRunwayTooltip({
                      title: `After Reorder (+${orderQty} units)`,
                      subtitle: `${sku.leadTimeDays}d lead time`,
                      rows: [
                        { label: 'Restocked Peak', value: `${orderQty} units`, dotColor: '#2DD4BF', highlight: true },
                        { label: 'Projected 30d End', value: `${endStock} units`, dotColor: '#FFFFFF' },
                        { label: 'Safety Buffer', value: `${safetyStock} units`, dotColor: '#F59E0B' },
                      ],
                      x: e.clientX,
                      y: e.clientY,
                    })
                  }
                  onMouseMove={(e) =>
                    setRunwayTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                  }
                  onMouseLeave={() => setRunwayTooltip(null)}
                />

                {/* Bottom axis annotations */}
                <text x="16" y="82" className="font-mono text-[10.5px]" fill="#52525B">
                  Today
                </text>
                <text
                  x="344"
                  y="82"
                  textAnchor="end"
                  className="font-mono text-[10.5px]"
                  fill="#0F766E"
                  fontWeight="600"
                >
                  After Reorder (+{orderQty})
                </text>
              </svg>
            </div>
          </section>

          {/* Purchase Cost Hike & Margin Alert (Cost Hike SKUs) */}
          {isCostHike && (
            <section className="rounded-lg bg-[#F7F5FF] border border-[#DDD6FE] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-label-md font-semibold text-[#4C1D95]">
                  Purchase Cost Hike &amp; Margin Alert
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#EDE9FE] text-[#5B21B6] font-mono text-[11px] font-semibold tabular-nums shrink-0">
                  +{costChangePct}% Cost
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-md bg-surface border border-[#E9D5FF] px-3 py-2.5 flex flex-col gap-0.5">
                  <span className="font-body text-[11.5px] text-ink-muted">Old Cost → New Cost</span>
                  <span className="font-mono text-body-sm font-semibold text-ink tabular-nums">
                    {formatINR(oldCost)} → {formatINR(sku.unitCost)}
                  </span>
                </div>
                <div className="rounded-md bg-surface border border-[#E9D5FF] px-3 py-2.5 flex flex-col gap-0.5">
                  <span className="font-body text-[11.5px] text-ink-muted">Current Margin %</span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-body-sm font-semibold text-[#6D28D9] tabular-nums">
                      {marginAfter}%
                    </span>
                    <span className="font-body text-[11.5px] text-ink-muted">(was {marginBefore}%)</span>
                  </div>
                </div>
              </div>

              <div className="rounded-md bg-surface border border-[#E9D5FF] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <span className="font-body text-label-sm text-ink">
                  Suggested Selling Price{' '}
                  <span className="text-ink-muted">(current {formatINR(currentSellingPrice)})</span>
                </span>
                <span className="font-mono text-label-md font-semibold text-accent tabular-nums shrink-0">
                  {formatINR(suggestedSellingPrice)}
                </span>
              </div>
            </section>
          )}

          {/* Decision Parameters */}
          <section className="flex flex-col gap-2.5">
            <h3 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted font-semibold">
              Decision Parameters
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="border border-line rounded-lg bg-surface p-3.5 flex flex-col gap-1">
                <span className="font-body text-label-sm text-ink-muted">Current Stock</span>
                <span className="font-mono text-[18px] font-semibold text-ink tabular-nums">
                  {sku.currentStock} units
                </span>
              </div>
              <div className="border border-line rounded-lg bg-surface p-3.5 flex flex-col gap-1">
                <span className="font-body text-label-sm text-ink-muted">30-Day Forecast</span>
                <div className="flex items-center gap-1.5 text-accent">
                  <span className="font-mono text-[18px] font-semibold tabular-nums">{demand30d} units</span>
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    trending_up
                  </span>
                </div>
              </div>
              <div className="border border-line rounded-lg bg-surface p-3.5 flex flex-col gap-1">
                <span className="inline-flex items-center gap-1.5 font-body text-label-sm text-ink-muted">
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    schedule
                  </span>
                  <span>Supplier Lead Time</span>
                </span>
                <span className="font-mono text-[15px] font-semibold text-ink tabular-nums">
                  {sku.leadTimeDays} days
                </span>
              </div>
              <div className="border border-line rounded-lg bg-surface p-3.5 flex flex-col gap-1">
                <span className="inline-flex items-center gap-1.5 font-body text-label-sm text-ink-muted">
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    verified_user
                  </span>
                  <span>Safety Stock / ROP</span>
                </span>
                <span className="font-mono text-[15px] font-semibold text-ink tabular-nums">
                  {safetyStock} / {rop} units
                </span>
              </div>
            </div>
          </section>

          {/* Supplier, Cost & Order Quantity Summary */}
          <section className="border border-line rounded-lg bg-surface-muted/50 p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  storefront
                </span>
                <span>Primary Supplier</span>
              </span>
              <span className="font-label font-semibold text-ink text-right">{sku.supplier}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <span className="text-ink-muted">Unit Cost</span>
              <span className="font-mono text-mono-sm font-semibold text-ink tabular-nums">
                {formatINR(sku.unitCost)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <span className="text-ink-muted">Days of Stock Remaining</span>
              <span
                className={`font-mono text-mono-sm font-semibold tabular-nums ${
                  daysRemaining <= 3 ? 'text-danger' : daysRemaining <= 7 ? 'text-warn' : 'text-ok'
                }`}
              >
                {daysRemaining} days
              </span>
            </div>

            <div className="pt-2.5 mt-1 border-t border-line flex items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="font-label text-label-sm text-ink">Reorder Quantity</span>
                <span className="font-mono text-[12px] text-ink-muted tabular-nums">
                  Est. PO: <strong className="text-ink font-semibold">{formatINR(estTotal)}</strong>
                </span>
              </div>
              <div className="inline-flex items-center rounded-md border border-line bg-surface overflow-hidden">
                <button
                  type="button"
                  aria-label="Decrease order quantity"
                  onClick={() => setOrderQty((q) => Math.max(5, q - 5))}
                  className="px-2.5 py-1 text-ink-muted hover:text-ink hover:bg-surface-muted font-mono text-body-sm cursor-pointer"
                >
                  −
                </button>
                <span className="px-3 py-1 font-mono text-mono-sm font-semibold text-ink tabular-nums min-w-[48px] text-center border-x border-line">
                  {orderQty}
                </span>
                <button
                  type="button"
                  aria-label="Increase order quantity"
                  onClick={() => setOrderQty((q) => q + 5)}
                  className="px-2.5 py-1 text-ink-muted hover:text-ink hover:bg-surface-muted font-mono text-body-sm cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Drawer Footer */}
        <footer className="px-5 py-4 border-t border-line bg-surface flex flex-col gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleDownloadPoCsv}
            className="btn-tactile w-full py-2.5 px-4 rounded-lg border border-line bg-surface hover:bg-surface-muted font-label text-label-md text-ink flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              download
            </span>
            <span>Download PO (CSV)</span>
          </button>

          <div className="grid grid-cols-12 gap-2.5">
            <button
              type="button"
              onClick={closeSkuDrawer}
              className="btn-tactile col-span-4 py-2.5 px-4 rounded-lg border border-line bg-surface hover:bg-surface-muted font-label text-label-md text-ink cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="btn-tactile col-span-8 py-2.5 px-4 rounded-lg bg-accent hover:bg-accent/90 text-surface font-label text-label-md font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                check_circle
              </span>
              <span>Confirm Reorder ({orderQty} units)</span>
            </button>
          </div>
        </footer>
      </aside>

      <ChartTooltip data={runwayTooltip} />
    </div>
  );
};
