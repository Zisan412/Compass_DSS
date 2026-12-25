import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type DemandForecastItem,
  type ExcessStockItem,
  type LatestAnalyticsResponse,
  type ModelComparisonResponse,
  type MonthlyTrendPoint,
  type ProductAnalyticsItem,
  type RiskLatestResponse,
  type SlowDeadStockItem,
  type StockoutRiskItem,
  getDeadStockApi,
  getDemandForecastsApi,
  getExcessStockApi,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getProductModelComparisonApi,
  getProductPerformanceApi,
  getSlowMovingApi,
  getStockoutRisksApi,
  runAnalyticsApi,
  runRiskAnalysisApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { ChartTooltip, type ChartTooltipData } from '../components/ChartTooltip';
import { EditorialSelect, type EditorialSelectOption } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import { formatAxisINR, formatCompactINR, formatQuantity } from '../utils/formatters';

type InsightTab = 'overview' | 'forecast' | 'sales' | 'purchase' | 'stock' | 'risks';
type PeriodKey = '3m' | '6m' | '12m' | '24m' | 'all';
type MetricMode = 'value' | 'units';
type RiskSubTab = 'stockouts' | 'excess' | 'slow' | 'dead';

// Consistent semantic chart palette
const SALES_COLOR = '#0F766E';
const PURCHASE_COLOR = '#9CA3AF';
const MEDIUM_TEAL = '#2DD4BF';
const WARN_AMBER = '#B45309';
const HIGH_AMBER = '#D97706';
const DANGER_RED = '#B91C1C';
const INK_CHECK = '#141417';
const SLATE_MED = '#64748B';
const OK_GREEN = '#15803D';
const NEUTRAL_GREY = '#9CA3AF';
const LIGHT_GREY = '#D4D4D8';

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
  if (abs >= 10000000) return `${sign}${(abs / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `${sign}${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function riskBadgeClass(level: string): string {
  switch ((level || '').toUpperCase()) {
    case 'CRITICAL':
      return 'bg-danger-soft text-danger';
    case 'HIGH':
    case 'EXCESS':
    case 'SLOW_MOVING':
    case 'DEAD_STOCK':
      return 'bg-warn-soft text-warn';
    case 'MEDIUM':
      return 'bg-surface-muted border border-line text-ink';
    case 'LOW':
      return 'bg-accent-soft text-ok';
    default:
      return 'bg-rail text-ink-muted';
  }
}

interface DonutSegment {
  key: string;
  label: string;
  count: number;
  color: string;
}

interface DonutCardProps {
  title: string;
  subtitle: string;
  centerLabel: string;
  segments: DonutSegment[];
  caption?: string;
  emptyIcon: string;
  emptyTitle: string;
  emptyBody: string;
  emptyAction?: React.ReactNode;
  setTooltip: React.Dispatch<React.SetStateAction<ChartTooltipData | null>>;
}

const DonutCard: React.FC<DonutCardProps> = ({
  title,
  subtitle,
  centerLabel,
  segments,
  caption,
  emptyIcon,
  emptyTitle,
  emptyBody,
  emptyAction,
  setTooltip,
}) => {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const total = segments.reduce((s, seg) => s + seg.count, 0);
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = segments.map((seg) => {
    const sharePct = total > 0 ? (seg.count / total) * 100 : 0;
    const len = total > 0 ? (seg.count / total) * circumference : 0;
    const item = { ...seg, sharePct, len, offset };
    offset -= len;
    return item;
  });

  return (
    <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
      <div className="flex items-baseline justify-between gap-2 min-w-0">
        <h2 className="font-display text-section-title text-ink truncate">{title}</h2>
        <span className="font-body text-body-sm text-ink-muted whitespace-nowrap shrink-0">{subtitle}</span>
      </div>

      {total === 0 ? (
        <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
          <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
            {emptyIcon}
          </span>
          <div className="font-label text-label-md text-ink">{emptyTitle}</div>
          <p className="font-body text-body-sm text-ink-muted max-w-xs">{emptyBody}</p>
          {emptyAction}
        </div>
      ) : (
        <div className="flex-1 flex flex-col sm:flex-row items-center gap-7 min-w-0 py-1">
          <div className="relative w-44 h-44 shrink-0">
            <svg
              viewBox="0 0 156 156"
              className="w-full h-full -rotate-90"
              role="img"
              aria-label={title}
            >
              <circle cx="78" cy="78" r={radius} fill="none" stroke="#F2F0EC" strokeWidth="20" />
              {arcs.map((arc) =>
                arc.len > 0 ? (
                  <circle
                    key={arc.key}
                    cx="78"
                    cy="78"
                    r={radius}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth={hoveredKey === arc.key ? 22 : 20}
                    strokeDasharray={`${arc.len} ${circumference}`}
                    strokeDashoffset={arc.offset}
                    opacity={hoveredKey === null || hoveredKey === arc.key ? 1 : 0.4}
                    className="transition-all duration-150 cursor-pointer"
                    onMouseEnter={(e) => {
                      setHoveredKey(arc.key);
                      setTooltip({
                        title: arc.label,
                        subtitle: `${arc.sharePct.toFixed(1)}%`,
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: 'Products',
                            value: arc.count.toLocaleString('en-IN'),
                            dotColor: arc.color,
                            highlight: true,
                          },
                        ],
                      });
                    }}
                    onMouseMove={(e) =>
                      setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                    }
                    onMouseLeave={() => {
                      setHoveredKey(null);
                      setTooltip(null);
                    }}
                  />
                ) : null,
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="font-mono text-kpi font-semibold text-ink tabular-nums leading-tight">
                {total.toLocaleString('en-IN')}
              </span>
              <span className="font-body text-[12px] text-ink-muted leading-tight">{centerLabel}</span>
            </div>
          </div>

          <ul className="w-full flex-1 min-w-0 flex flex-col gap-2.5">
            {arcs.map((seg) => (
              <li
                key={seg.key}
                onMouseEnter={(e) => {
                  setHoveredKey(seg.key);
                  setTooltip({
                    title: seg.label,
                    subtitle: `${seg.sharePct.toFixed(1)}%`,
                    x: e.clientX,
                    y: e.clientY,
                    rows: [
                      {
                        label: 'Products',
                        value: seg.count.toLocaleString('en-IN'),
                        dotColor: seg.color,
                        highlight: true,
                      },
                    ],
                  });
                }}
                onMouseMove={(e) =>
                  setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                }
                onMouseLeave={() => {
                  setHoveredKey(null);
                  setTooltip(null);
                }}
                className={`flex items-center justify-between gap-2 rounded px-1.5 py-1 transition-colors cursor-default ${
                  hoveredKey === seg.key ? 'bg-surface-muted' : ''
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="font-label text-label-sm text-ink truncate">{seg.label}</span>
                </span>
                <span className="inline-flex items-baseline gap-2.5 shrink-0 tabular-nums font-mono text-[12px]">
                  <span className="text-ink font-medium">{seg.count.toLocaleString('en-IN')}</span>
                  <span className="text-ink-muted w-11 text-right">{seg.sharePct.toFixed(1)}%</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {caption && total > 0 && (
        <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
          {caption}
        </p>
      )}
    </section>
  );
};

interface HorizontalBarItem {
  key: string;
  label: string;
  value: number;
  displayValue: string;
  subValue?: string;
}

interface HorizontalBarCardProps {
  title: string;
  subtitle: string;
  items: HorizontalBarItem[];
  caption?: string;
  barColor?: string;
  headerRight?: React.ReactNode;
  emptyIcon: string;
  emptyTitle: string;
  emptyBody: string;
  setTooltip: React.Dispatch<React.SetStateAction<ChartTooltipData | null>>;
}

const HorizontalBarCard: React.FC<HorizontalBarCardProps> = ({
  title,
  subtitle,
  items,
  caption,
  barColor = SALES_COLOR,
  headerRight,
  emptyIcon,
  emptyTitle,
  emptyBody,
  setTooltip,
}) => {
  const maxVal = Math.max(1, ...items.map((i) => i.value));

  return (
    <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-2 min-w-0">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-display text-section-title text-ink truncate">{title}</h2>
          <p className="font-body text-body-sm text-ink-muted">{subtitle}</p>
        </div>
        {headerRight}
      </header>

      {items.length === 0 ? (
        <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
          <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
            {emptyIcon}
          </span>
          <div className="font-label text-label-md text-ink">{emptyTitle}</div>
          <p className="font-body text-body-sm text-ink-muted max-w-xs">{emptyBody}</p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-center gap-3.5 min-w-0">
          {items.map((item, idx) => {
            const pct = Math.max(3, Math.round((item.value / maxVal) * 100));
            return (
              <div
                key={item.key}
                className="flex flex-col gap-1 group cursor-default min-w-0"
                onMouseEnter={(e) =>
                  setTooltip({
                    title: item.label,
                    subtitle: `#${idx + 1}`,
                    x: e.clientX,
                    y: e.clientY,
                    rows: [
                      {
                        label: 'Value',
                        value: item.displayValue,
                        dotColor: barColor,
                        highlight: true,
                      },
                      ...(item.subValue ? [{ label: 'Detail', value: item.subValue }] : []),
                    ],
                  })
                }
                onMouseMove={(e) =>
                  setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                }
                onMouseLeave={() => setTooltip(null)}
              >
                <div className="flex items-baseline justify-between gap-3 min-w-0">
                  <span className="font-label text-label-sm text-ink truncate" title={item.label}>
                    {item.label}
                  </span>
                  <span className="font-mono text-[12px] text-ink tabular-nums whitespace-nowrap shrink-0">
                    {item.displayValue}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-[2px] bg-rail overflow-hidden">
                  <div
                    className="h-full rounded-[2px] transition-opacity"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: barColor,
                      opacity: idx === 0 ? 1 : 0.78,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {caption && items.length > 0 && (
        <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
          {caption}
        </p>
      )}
    </section>
  );
};

interface ActualAndForecastCardProps {
  trends: MonthlyTrendPoint[];
  totalProductsCount: number;
  forecastDate: string | null | undefined;
  predictedQty: number | null;
  forecastedSkuCount: number;
  caption: string;
  setTooltip: React.Dispatch<React.SetStateAction<ChartTooltipData | null>>;
}

/**
 * Actual monthly demand covers all products from monthly_trends, whereas the
 * next-period forecast covers only forecasted SKUs. Per scope alignment rules,
 * the two are NOT joined into one line; the forecast is rendered separately.
 */
const ActualAndForecastCard: React.FC<ActualAndForecastCardProps> = ({
  trends,
  totalProductsCount,
  forecastDate,
  predictedQty,
  forecastedSkuCount,
  caption,
  setTooltip,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const hasForecast = Boolean(forecastDate && predictedQty !== null && Number.isFinite(predictedQty));

  const svgW = 600;
  const svgH = 264;
  const padLeft = 52;
  const padRight = 22;
  const padTop = 22;
  const padBottom = 220;
  const plotW = svgW - padLeft - padRight;
  const plotH = padBottom - padTop;

  const maxQty = Math.max(1, ...trends.map((m) => m.sales_quantity || 0));
  const scaleMax = maxQty * 1.18;
  const count = Math.max(trends.length - 1, 1);

  const coords = trends.map((m, i) => ({
    key: m.month,
    label: trends.length > 7 ? m.short_label : m.label,
    fullLabel: m.label,
    qty: m.sales_quantity || 0,
    x: trends.length === 1 ? padLeft + plotW / 2 : Math.round(padLeft + 18 + (i / count) * (plotW - 36)),
    y: Math.round(padBottom - ((m.sales_quantity || 0) / scaleMax) * plotH),
  }));

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const area =
    coords.length >= 2
      ? `${polyline} ${coords[coords.length - 1].x},${padBottom} ${coords[0].x},${padBottom}`
      : '';
  const hitW = coords.length > 1 ? Math.max(36, Math.floor(plotW / coords.length)) : 100;

  return (
    <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-display text-section-title text-ink truncate">Actual vs Forecast Demand</h2>
          <p className="font-body text-body-sm text-ink-muted">
            All {totalProductsCount.toLocaleString('en-IN')} products · monthly units sold
          </p>
        </div>
        {hasForecast && (
          <div className="px-3 py-1.5 rounded-md border border-line bg-surface-muted flex flex-col items-end shrink-0">
            <span className="font-label text-[11px] text-ink-muted whitespace-nowrap">
              Next Forecast ({forecastDate})
            </span>
            <span className="font-mono text-label-md font-semibold text-ink tabular-nums whitespace-nowrap">
              {Math.round(predictedQty as number).toLocaleString('en-IN')} units
            </span>
            <span className="font-body text-[11px] text-ink-subtle whitespace-nowrap">
              {forecastedSkuCount.toLocaleString('en-IN')} forecasted SKUs only
            </span>
          </div>
        )}
      </header>

      {coords.length === 0 ? (
        <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
          <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
            show_chart
          </span>
          <div className="font-label text-label-md text-ink">No demand data yet</div>
          <p className="font-body text-body-sm text-ink-muted max-w-xs">
            Run analytics after uploading sales data to plot demand trends.
          </p>
        </div>
      ) : (
        <div className="flex-1 w-full overflow-x-auto flex items-center">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full min-w-[400px] h-[272px] overflow-visible"
            role="img"
            aria-label="Actual monthly unit demand for all products"
          >
            {[1, 0.66, 0.33, 0].map((ratio) => {
              const y = Math.round(padBottom - ratio * plotH);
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
                    {formatCompactUnits(scaleMax * ratio)}
                  </text>
                </g>
              );
            })}

            {area && <polygon points={area} fill="#F0FDFA" fillOpacity="0.9" />}
            {coords.length >= 2 && (
              <polyline
                points={polyline}
                fill="none"
                stroke={SALES_COLOR}
                strokeWidth="2.25"
                strokeLinejoin="round"
              />
            )}

            {coords.map((pt, idx) => {
              const isHovered = hoveredIdx === idx;
              return (
                <g key={pt.key}>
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
                    cy={pt.y}
                    r={isHovered ? 4.75 : 3.5}
                    fill="#FFFFFF"
                    stroke={SALES_COLOR}
                    strokeWidth="2"
                  />
                  <text
                    x={pt.x}
                    y={padBottom + 22}
                    textAnchor="middle"
                    fill={isHovered ? '#141417' : '#71717A'}
                    fontSize="11"
                    fontWeight={isHovered ? '600' : '400'}
                    fontFamily="Public Sans, sans-serif"
                  >
                    {pt.label}
                  </text>
                  <rect
                    x={pt.x - hitW / 2}
                    y={padTop - 8}
                    width={hitW}
                    height={padBottom - padTop + 30}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={(e) => {
                      setHoveredIdx(idx);
                      setTooltip({
                        title: pt.fullLabel,
                        subtitle: 'All products (actual)',
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: 'Units sold',
                            value: formatQuantity(Math.round(pt.qty), 'units'),
                            dotColor: SALES_COLOR,
                            highlight: true,
                          },
                        ],
                      });
                    }}
                    onMouseMove={(e) =>
                      setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                    }
                    onMouseLeave={() => {
                      setHoveredIdx(null);
                      setTooltip(null);
                    }}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}

      <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
        {caption}
      </p>
    </section>
  );
};

interface GroupedSalesPurchaseChartProps {
  title: string;
  subtitle: string;
  trends: MonthlyTrendPoint[];
  mode: 'value' | 'units';
  caption: string;
  setTooltip: React.Dispatch<React.SetStateAction<ChartTooltipData | null>>;
}

const GroupedSalesPurchaseChart: React.FC<GroupedSalesPurchaseChartProps> = ({
  title,
  subtitle,
  trends,
  mode,
  caption,
  setTooltip,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const svgW = 600;
  const svgH = 264;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 220;
  const plotW = svgW - padLeft - padRight;
  const plotH = padBottom - padTop;

  const getSales = (m: MonthlyTrendPoint) => (mode === 'value' ? m.sales_value || 0 : m.sales_quantity || 0);
  const getPurch = (m: MonthlyTrendPoint) => (mode === 'value' ? m.purchase_value || 0 : m.purchase_quantity || 0);

  const maxVal = Math.max(1, ...trends.map((m) => Math.max(getSales(m), getPurch(m))));
  const scaleMax = maxVal * 1.15;
  const slotW = trends.length > 0 ? plotW / trends.length : plotW;
  const barW = Math.max(7, Math.min(26, Math.floor((slotW - 14) / 2)));
  const gap = 3;

  const groups = trends.map((m, i) => {
    const sales = getSales(m);
    const purch = getPurch(m);
    const centerX = padLeft + slotW * i + slotW / 2;
    const salesH = Math.max(0, Math.round((sales / scaleMax) * plotH));
    const purchH = Math.max(0, Math.round((purch / scaleMax) * plotH));
    return {
      ...m,
      sales,
      purch,
      centerX,
      salesX: Math.round(centerX - gap / 2 - barW),
      salesY: padBottom - salesH,
      salesH,
      purchX: Math.round(centerX + gap / 2),
      purchY: padBottom - purchH,
      purchH,
    };
  });

  return (
    <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-display text-section-title text-ink truncate">{title}</h2>
          <p className="font-body text-body-sm text-ink-muted">{subtitle}</p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: SALES_COLOR }} />
            <span>{mode === 'value' ? 'Sales' : 'Sold'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-ink-muted whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-[2px] inline-block" style={{ backgroundColor: PURCHASE_COLOR }} />
            <span>{mode === 'value' ? 'Purchases' : 'Purchased'}</span>
          </span>
        </div>
      </header>

      {groups.length === 0 ? (
        <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
          <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
            bar_chart
          </span>
          <div className="font-label text-label-md text-ink">No monthly data yet</div>
          <p className="font-body text-body-sm text-ink-muted max-w-xs">
            Upload sales and purchase files to compare monthly trends.
          </p>
        </div>
      ) : (
        <div className="flex-1 w-full overflow-x-auto flex items-center">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full min-w-[400px] h-[272px] overflow-visible"
            role="img"
            aria-label={title}
          >
            {[1, 0.66, 0.33, 0].map((ratio) => {
              const y = Math.round(padBottom - ratio * plotH);
              const label =
                mode === 'value' ? formatAxisINR(scaleMax * ratio) : formatCompactUnits(scaleMax * ratio);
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
                    {label}
                  </text>
                </g>
              );
            })}

            {groups.map((g, idx) => {
              const isHovered = hoveredIdx === idx;
              return (
                <g key={g.month}>
                  {isHovered && (
                    <rect
                      x={padLeft + slotW * idx + 2}
                      y={padTop - 4}
                      width={Math.max(10, slotW - 4)}
                      height={plotH + 4}
                      rx="4"
                      fill="#F2F0EC"
                      fillOpacity="0.6"
                    />
                  )}
                  {g.salesH > 0 && (
                    <rect
                      x={g.salesX}
                      y={g.salesY}
                      width={barW}
                      height={g.salesH}
                      rx="2"
                      fill={SALES_COLOR}
                      opacity={hoveredIdx === null || isHovered ? 1 : 0.72}
                    />
                  )}
                  {g.purchH > 0 && (
                    <rect
                      x={g.purchX}
                      y={g.purchY}
                      width={barW}
                      height={g.purchH}
                      rx="2"
                      fill={PURCHASE_COLOR}
                      opacity={hoveredIdx === null || isHovered ? 0.92 : 0.6}
                    />
                  )}
                  <text
                    x={g.centerX}
                    y={padBottom + 22}
                    textAnchor="middle"
                    fill={isHovered ? '#141417' : '#71717A'}
                    fontSize="11"
                    fontWeight={isHovered ? '600' : '400'}
                    fontFamily="Public Sans, sans-serif"
                  >
                    {groups.length > 7 ? g.short_label : g.label}
                  </text>
                  <rect
                    x={padLeft + slotW * idx}
                    y={padTop - 4}
                    width={slotW}
                    height={padBottom - padTop + 30}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={(e) => {
                      setHoveredIdx(idx);
                      setTooltip({
                        title: g.label,
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: mode === 'value' ? 'Sales' : 'Sold',
                            value:
                              mode === 'value'
                                ? formatWholeINR(g.sales, '—')
                                : formatQuantity(g.sales, 'units'),
                            dotColor: SALES_COLOR,
                            highlight: true,
                          },
                          {
                            label: mode === 'value' ? 'Purchases' : 'Purchased',
                            value:
                              mode === 'value'
                                ? formatWholeINR(g.purch, '—')
                                : formatQuantity(g.purch, 'units'),
                            dotColor: PURCHASE_COLOR,
                          },
                        ],
                      });
                    }}
                    onMouseMove={(e) =>
                      setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                    }
                    onMouseLeave={() => {
                      setHoveredIdx(null);
                      setTooltip(null);
                    }}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {groups.length > 0 && (
        <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
          {caption}
        </p>
      )}
    </section>
  );
};

interface SingleSalesBarChartProps {
  trends: MonthlyTrendPoint[];
  mode: MetricMode;
  onModeChange: (m: MetricMode) => void;
  caption: string;
  setTooltip: React.Dispatch<React.SetStateAction<ChartTooltipData | null>>;
}

const SingleSalesBarChart: React.FC<SingleSalesBarChartProps> = ({
  trends,
  mode,
  onModeChange,
  caption,
  setTooltip,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const svgW = 600;
  const svgH = 264;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 220;
  const plotW = svgW - padLeft - padRight;
  const plotH = padBottom - padTop;

  const getVal = (m: MonthlyTrendPoint) => (mode === 'value' ? m.sales_value || 0 : m.sales_quantity || 0);
  const maxVal = Math.max(1, ...trends.map(getVal));
  const scaleMax = maxVal * 1.15;
  const slotW = trends.length > 0 ? plotW / trends.length : plotW;
  const barW = Math.max(12, Math.min(46, Math.floor(slotW - 18)));

  return (
    <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-display text-section-title text-ink truncate">Monthly Sales</h2>
          <p className="font-body text-body-sm text-ink-muted">
            {mode === 'value' ? 'Sales value in rupees' : 'Units sold per month'}
          </p>
        </div>
        <div className="inline-flex rounded-md border border-line bg-surface-muted p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onModeChange('value')}
            className={`px-2.5 py-1 rounded-sm font-label text-label-sm whitespace-nowrap cursor-pointer ${
              mode === 'value' ? 'bg-surface text-ink shadow-sm font-semibold' : 'text-ink-muted hover:text-ink'
            }`}
          >
            ₹ Value
          </button>
          <button
            type="button"
            onClick={() => onModeChange('units')}
            className={`px-2.5 py-1 rounded-sm font-label text-label-sm whitespace-nowrap cursor-pointer ${
              mode === 'units' ? 'bg-surface text-ink shadow-sm font-semibold' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Units
          </button>
        </div>
      </header>

      {trends.length === 0 ? (
        <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
          <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
            bar_chart
          </span>
          <div className="font-label text-label-md text-ink">No monthly sales yet</div>
          <p className="font-body text-body-sm text-ink-muted max-w-xs">
            Upload sales history to view monthly performance.
          </p>
        </div>
      ) : (
        <div className="flex-1 w-full overflow-x-auto flex items-center">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full min-w-[400px] h-[272px] overflow-visible"
            role="img"
            aria-label="Monthly sales bar chart"
          >
            {[1, 0.66, 0.33, 0].map((ratio) => {
              const y = Math.round(padBottom - ratio * plotH);
              const label =
                mode === 'value' ? formatAxisINR(scaleMax * ratio) : formatCompactUnits(scaleMax * ratio);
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
                    {label}
                  </text>
                </g>
              );
            })}

            {trends.map((m, idx) => {
              const val = getVal(m);
              const h = Math.max(0, Math.round((val / scaleMax) * plotH));
              const centerX = padLeft + slotW * idx + slotW / 2;
              const x = Math.round(centerX - barW / 2);
              const y = padBottom - h;
              const isHovered = hoveredIdx === idx;
              return (
                <g key={m.month}>
                  {h > 0 && (
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={h}
                      rx="2"
                      fill={SALES_COLOR}
                      opacity={hoveredIdx === null || isHovered ? 1 : 0.72}
                    />
                  )}
                  <text
                    x={centerX}
                    y={padBottom + 22}
                    textAnchor="middle"
                    fill={isHovered ? '#141417' : '#71717A'}
                    fontSize="11"
                    fontWeight={isHovered ? '600' : '400'}
                    fontFamily="Public Sans, sans-serif"
                  >
                    {trends.length > 7 ? m.short_label : m.label}
                  </text>
                  <rect
                    x={padLeft + slotW * idx}
                    y={padTop - 4}
                    width={slotW}
                    height={padBottom - padTop + 30}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={(e) => {
                      setHoveredIdx(idx);
                      setTooltip({
                        title: m.label,
                        x: e.clientX,
                        y: e.clientY,
                        rows: [
                          {
                            label: mode === 'value' ? 'Sales' : 'Units sold',
                            value:
                              mode === 'value'
                                ? formatWholeINR(m.sales_value, '—')
                                : formatQuantity(m.sales_quantity, 'units'),
                            dotColor: SALES_COLOR,
                            highlight: true,
                          },
                          {
                            label: 'Transactions',
                            value: m.sales_transactions.toLocaleString('en-IN'),
                          },
                        ],
                      });
                    }}
                    onMouseMove={(e) =>
                      setTooltip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                    }
                    onMouseLeave={() => {
                      setHoveredIdx(null);
                      setTooltip(null);
                    }}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {trends.length > 0 && (
        <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
          {caption}
        </p>
      )}
    </section>
  );
};

export const InsightsPage: React.FC = () => {
  const {
    isAuthenticated,
    uploadBatches,
    refreshUploadBatches,
    setImportModalOpen,
    showToast,
    navigate,
  } = useCompass();

  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);
  const [productsList, setProductsList] = useState<ProductAnalyticsItem[]>([]);
  const [forecastsList, setForecastsList] = useState<DemandForecastItem[]>([]);
  const [riskSummary, setRiskSummary] = useState<RiskLatestResponse | null>(null);
  const [stockoutRiskItems, setStockoutRiskItems] = useState<StockoutRiskItem[]>([]);
  const [excessRiskItems, setExcessRiskItems] = useState<ExcessStockItem[]>([]);
  const [slowRiskItems, setSlowRiskItems] = useState<SlowDeadStockItem[]>([]);
  const [deadRiskItems, setDeadRiskItems] = useState<SlowDeadStockItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [runningRisk, setRunningRisk] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<InsightTab>('overview');
  const [period, setPeriod] = useState<PeriodKey>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('All Categories');
  const [salesMode, setSalesMode] = useState<MetricMode>('value');
  const [salesRightView, setSalesRightView] = useState<'products' | 'categories'>('products');

  // Forecast technical details (collapsed by default)
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [forecastSearch, setForecastSearch] = useState('');
  const [forecastModelFilter, setForecastModelFilter] = useState('All');
  const [comparisonData, setComparisonData] = useState<ModelComparisonResponse | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);

  // Risks tab table filters
  const [riskSubTab, setRiskSubTab] = useState<RiskSubTab>('stockouts');
  const [riskSearch, setRiskSearch] = useState('');
  const [riskLevelFilter, setRiskLevelFilter] = useState<string>('ALL');

  const [tooltip, setTooltip] = useState<ChartTooltipData | null>(null);

  const hasProcessedBatches = useMemo(
    () => uploadBatches.some((b) => b.status === 'PROCESSED'),
    [uploadBatches],
  );

  const loadAnalytics = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAnalytics(null);
      setProductsList([]);
      setForecastsList([]);
      setRiskSummary(null);
      setStockoutRiskItems([]);
      setExcessRiskItems([]);
      setSlowRiskItems([]);
      setDeadRiskItems([]);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const latest = await getLatestAnalyticsApi();
      setAnalytics(latest);
      if (!latest.has_analysis || !latest.analysis_id) {
        setProductsList([]);
        setForecastsList([]);
        setRiskSummary(null);
        setStockoutRiskItems([]);
        setExcessRiskItems([]);
        setSlowRiskItems([]);
        setDeadRiskItems([]);
        return;
      }

      const [prodSettled, fcSettled, riskSettled] = await Promise.allSettled([
        getProductPerformanceApi({ limit: 1000, analysis_id: latest.analysis_id }),
        getDemandForecastsApi({ limit: 1000, analysis_id: latest.analysis_id }),
        getLatestRiskSummaryApi(latest.analysis_id),
      ]);

      setProductsList(prodSettled.status === 'fulfilled' ? prodSettled.value.products || [] : []);
      setForecastsList(fcSettled.status === 'fulfilled' ? fcSettled.value.forecasts || [] : []);

      if (riskSettled.status === 'fulfilled') {
        const riskLatest = riskSettled.value;
        setRiskSummary(riskLatest);
        if (riskLatest.has_risk_analysis) {
          const [soRes, exRes, slRes, deRes] = await Promise.allSettled([
            getStockoutRisksApi({ analysis_id: riskLatest.analysis_id, limit: 1000 }),
            getExcessStockApi({ analysis_id: riskLatest.analysis_id, limit: 1000 }),
            getSlowMovingApi({ analysis_id: riskLatest.analysis_id, limit: 1000 }),
            getDeadStockApi({ analysis_id: riskLatest.analysis_id, limit: 1000 }),
          ]);
          setStockoutRiskItems(soRes.status === 'fulfilled' ? soRes.value.results || [] : []);
          setExcessRiskItems(exRes.status === 'fulfilled' ? exRes.value.results || [] : []);
          setSlowRiskItems(slRes.status === 'fulfilled' ? slRes.value.results || [] : []);
          setDeadRiskItems(deRes.status === 'fulfilled' ? deRes.value.results || [] : []);
        } else {
          setStockoutRiskItems([]);
          setExcessRiskItems([]);
          setSlowRiskItems([]);
          setDeadRiskItems([]);
        }
      } else {
        setRiskSummary(null);
        setStockoutRiskItems([]);
        setExcessRiskItems([]);
        setSlowRiskItems([]);
        setDeadRiskItems([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load analytics and forecasts.');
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
          // Risk error surfaced separately if user runs risk directly
        }
      }
      await refreshUploadBatches();
      await loadAnalytics();
      showToast('Analytics and demand forecasts updated.');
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
      showToast('Inventory risk analysis updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run inventory risk analysis.');
    } finally {
      setRunningRisk(false);
    }
  };

  const handleOpenComparison = async (productId: number) => {
    setComparisonLoading(true);
    try {
      const res = await getProductModelComparisonApi(productId, analytics?.analysis_id);
      setComparisonData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load model comparison.');
    } finally {
      setComparisonLoading(false);
    }
  };

  const allTrends = useMemo(() => analytics?.monthly_trends || [], [analytics]);
  const categories = useMemo(() => analytics?.categories || [], [analytics]);

  const periodOptions = useMemo<EditorialSelectOption[]>(() => {
    const total = allTrends.length;
    const opts: EditorialSelectOption[] = [];
    if (total > 3) opts.push({ value: '3m', label: 'Last 3 Months' });
    if (total > 6) opts.push({ value: '6m', label: 'Last 6 Months' });
    if (total > 12) opts.push({ value: '12m', label: 'Last 12 Months' });
    if (total > 24) opts.push({ value: '24m', label: 'Last 24 Months' });
    opts.push({ value: 'all', label: total > 0 ? `All (${total}M)` : 'All Available' });
    return opts;
  }, [allTrends.length]);

  useEffect(() => {
    if (!periodOptions.some((o) => o.value === period)) {
      setPeriod('all');
    }
  }, [period, periodOptions]);

  const hasRealCategories = useMemo(() => {
    const names = new Set(
      [...categories.map((c) => c.category), ...productsList.map((p) => p.category)]
        .map((s) => (s || '').trim())
        .filter(Boolean),
    );
    return Array.from(names).some(
      (name) => !['uncategorized', 'unknown', 'none', 'n/a', '-'].includes(name.toLowerCase()),
    );
  }, [categories, productsList]);

  useEffect(() => {
    if (!hasRealCategories && categoryFilter !== 'All Categories') {
      setCategoryFilter('All Categories');
    }
    if (!hasRealCategories && salesRightView === 'categories') {
      setSalesRightView('products');
    }
  }, [hasRealCategories, categoryFilter, salesRightView]);

  const categoryOptions = useMemo<EditorialSelectOption[]>(() => {
    if (!hasRealCategories) return [];
    const sorted = Array.from(new Set(categories.map((c) => c.category).filter(Boolean))).sort();
    return [
      { value: 'All Categories', label: 'All Categories' },
      ...sorted.map((c) => ({ value: c, label: c })),
    ];
  }, [categories, hasRealCategories]);

  // --- Signed-out state ---
  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <section className="flex flex-col gap-8">
        <header className="flex items-center justify-between border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">
            Insights &amp; Demand Forecasting
          </h1>
        </header>
        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[32px] text-ink-subtle" aria-hidden="true">
            lock
          </span>
          <h2 className="font-display text-section-title text-ink">Sign in to view insights</h2>
          <p className="font-body text-body-md text-ink-muted max-w-md">
            Sign in to explore sales, purchase, stock, risk, and demand forecast analytics from your uploaded files.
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
      <section aria-busy="true" aria-label="Loading insights" className="flex flex-col gap-8">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="h-7 w-72 rounded bg-rail animate-pulse" />
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
            <div className="h-9 w-28 rounded-md bg-rail animate-pulse" />
          </div>
        </div>
        <div className="h-10 w-80 rounded-md bg-rail animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-80 rounded-lg border border-line bg-surface-muted animate-pulse" />
          ))}
        </div>
      </section>
    );
  }

  // --- Empty state when no analysis exists ---
  if (!analytics?.has_analysis || !analytics.summary) {
    return (
      <section className="flex flex-col gap-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">
            Insights &amp; Demand Forecasting
          </h1>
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
          <div className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 font-body text-body-sm text-danger">
            {errorMsg}
          </div>
        )}

        <div className="border border-line rounded-lg bg-surface p-10 flex flex-col items-center text-center gap-3">
          <span className="material-symbols-outlined text-[36px] text-ink-subtle" aria-hidden="true">
            insights
          </span>
          <h2 className="font-display text-section-title text-ink">
            {hasProcessedBatches ? 'Your uploaded files are ready to analyze' : 'Import inventory data to unlock insights'}
          </h2>
          <p className="font-body text-body-md text-ink-muted max-w-lg">
            {hasProcessedBatches
              ? 'Run analytics to generate historical trends, product movement, stockout risks, and demand forecasts.'
              : 'Upload your sales, purchase, and stock snapshot files to see real analytics. No sample or demo data is shown.'}
          </p>
        </div>
      </section>
    );
  }

  // --- Computed real data ---
  const summary = analytics.summary;
  const fcOverview = analytics.forecasting_overview;
  const risk = riskSummary?.has_risk_analysis ? riskSummary.summary ?? null : null;
  const updatedLabel = formatShortDate(analytics.completed_at || analytics.created_at);

  const periodTrends =
    period === '3m'
      ? allTrends.slice(-3)
      : period === '6m'
        ? allTrends.slice(-6)
        : period === '12m'
          ? allTrends.slice(-12)
          : period === '24m'
            ? allTrends.slice(-24)
            : allTrends;

  const periodCount = periodTrends.length;
  const periodSalesTotal = periodTrends.reduce((s, m) => s + (m.sales_value || 0), 0);
  const periodPurchaseTotal = periodTrends.reduce((s, m) => s + (m.purchase_value || 0), 0);
  const periodSalesUnits = periodTrends.reduce((s, m) => s + (m.sales_quantity || 0), 0);
  const periodPurchaseUnits = periodTrends.reduce((s, m) => s + (m.purchase_quantity || 0), 0);

  const filteredProducts =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? productsList.filter((p) => p.category === categoryFilter)
      : productsList;

  const filteredForecasts =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? forecastsList.filter((f) => f.category === categoryFilter)
      : forecastsList;

  const forecastedTotalQty =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? filteredForecasts
          .filter((f) => f.status === 'FORECASTED')
          .reduce((s, f) => s + (f.predicted_quantity || 0), 0)
      : fcOverview?.total_predicted_next_period_quantity ?? null;

  const forecastedSkuCount =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? filteredForecasts.filter((f) => f.status === 'FORECASTED').length
      : fcOverview?.products_forecasted ?? 0;

  // Product movement segments
  const movementSegments: DonutSegment[] =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? [
          {
            key: 'fast',
            label: 'Fast',
            count: filteredProducts.filter((p) => p.movement_class === 'FAST_MOVING').length,
            color: SALES_COLOR,
          },
          {
            key: 'medium',
            label: 'Medium',
            count: filteredProducts.filter((p) => p.movement_class === 'MEDIUM_MOVING').length,
            color: MEDIUM_TEAL,
          },
          {
            key: 'slow',
            label: 'Slow',
            count: filteredProducts.filter((p) => p.movement_class === 'SLOW_MOVING').length,
            color: WARN_AMBER,
          },
          {
            key: 'none',
            label: 'No sales',
            count: filteredProducts.filter((p) => p.movement_class === 'NON_MOVING').length,
            color: NEUTRAL_GREY,
          },
        ]
      : [
          { key: 'fast', label: 'Fast', count: summary.movement_breakdown.FAST_MOVING, color: SALES_COLOR },
          { key: 'medium', label: 'Medium', count: summary.movement_breakdown.MEDIUM_MOVING, color: MEDIUM_TEAL },
          { key: 'slow', label: 'Slow', count: summary.movement_breakdown.SLOW_MOVING, color: WARN_AMBER },
          { key: 'none', label: 'No sales', count: summary.movement_breakdown.NON_MOVING, color: NEUTRAL_GREY },
        ];

  const movementTotal = movementSegments.reduce((s, seg) => s + seg.count, 0);
  const fastMedCount = (movementSegments[0]?.count ?? 0) + (movementSegments[1]?.count ?? 0);
  const noSalesCount = movementSegments[3]?.count ?? 0;
  const movementCaption =
    movementTotal > 0
      ? `Shows how products are split by sales velocity. ${fastMedCount.toLocaleString('en-IN')} (${((fastMedCount / movementTotal) * 100).toFixed(1)}%) are Fast or Medium moving, while ${noSalesCount.toLocaleString('en-IN')} (${((noSalesCount / movementTotal) * 100).toFixed(1)}%) recorded no sales.`
      : '';

  // Stockout risk donut segments (includes "Stock needs checking" for negative stock so sum equals total_products_analysed)
  const riskSegments: DonutSegment[] = risk
    ? (() => {
        const part = risk.primary_risk_partition;
        const negCheck = part?.negative_stock_critical_products ?? risk.negative_stock_products ?? 0;
        const critOnly = part?.critical_stockout_products ?? risk.critical_cover_or_zero_products ?? 0;
        const highCount = part?.high_risk_products ?? risk.high_risk_products ?? 0;
        const medCount = part?.medium_risk_products ?? risk.medium_risk_products ?? 0;
        const lowCount = part?.low_risk_products ?? risk.low_risk_products ?? 0;
        const other =
          (part?.insufficient_data_products ?? risk.insufficient_data_products ?? 0) +
          (part?.zero_demand_products ?? risk.zero_demand_products ?? 0) +
          (part?.missing_stock_products ?? risk.missing_stock_products ?? 0);

        const list: DonutSegment[] = [];
        if (negCheck > 0) {
          list.push({
            key: 'needs_checking',
            label: 'Stock needs checking',
            count: negCheck,
            color: INK_CHECK,
          });
        }
        list.push(
          { key: 'critical', label: 'Critical', count: critOnly, color: DANGER_RED },
          { key: 'high', label: 'High', count: highCount, color: HIGH_AMBER },
          { key: 'medium', label: 'Medium', count: medCount, color: SLATE_MED },
          { key: 'low', label: 'Low', count: lowCount, color: OK_GREEN },
        );
        if (other > 0) {
          list.push({ key: 'other', label: 'Insufficient / Zero', count: other, color: LIGHT_GREY });
        }
        return list;
      })()
    : [];

  const riskTotal = riskSegments.reduce((s, seg) => s + seg.count, 0);
  const riskNegCount = risk?.primary_risk_partition?.negative_stock_critical_products ?? risk?.negative_stock_products ?? 0;
  const riskCritOnly = risk?.primary_risk_partition?.critical_stockout_products ?? risk?.critical_cover_or_zero_products ?? 0;
  const riskHighCount = risk?.primary_risk_partition?.high_risk_products ?? risk?.high_risk_products ?? 0;
  const riskCaption =
    risk && riskTotal > 0
      ? `Covers all ${riskTotal.toLocaleString('en-IN')} evaluated products by primary risk status. ${(riskCritOnly + riskHighCount).toLocaleString('en-IN')} (${(((riskCritOnly + riskHighCount) / riskTotal) * 100).toFixed(1)}%) are Critical or High stockout risk${riskNegCount > 0 ? `, and ${riskNegCount.toLocaleString('en-IN')} need stock checking (negative stock).` : '.'}`
      : '';

  // Actual vs Forecast caption (computed strictly from API data)
  const avgMonthlyUnits = periodCount > 0 ? periodSalesUnits / periodCount : 0;
  const peakUnitsMonth =
    periodCount > 0
      ? periodTrends.reduce((best, m) => (m.sales_quantity > best.sales_quantity ? m : best), periodTrends[0])
      : null;
  const actualForecastCaption =
    periodCount === 0
      ? 'No monthly unit sales records are available yet for the selected filters.'
      : `Actual monthly units sold across all ${summary.unique_products.toLocaleString('en-IN')} products averaged ${Math.round(avgMonthlyUnits).toLocaleString('en-IN')} units/month${peakUnitsMonth ? ` (peaking in ${peakUnitsMonth.label} at ${Math.round(peakUnitsMonth.sales_quantity).toLocaleString('en-IN')} units)` : ''}.${forecastedTotalQty !== null && fcOverview?.forecast_date ? ` The ${fcOverview.forecast_date} forecast (${Math.round(forecastedTotalQty).toLocaleString('en-IN')} units) covers only ${forecastedSkuCount.toLocaleString('en-IN')} forecasted SKUs, so it is shown separately rather than joined to the line.` : ''}`;

  // Sales vs Purchases (value) caption
  const valueDiff = periodSalesTotal - periodPurchaseTotal;
  const salesPurchValueCaption =
    periodCount > 0
      ? `Compares monthly sales revenue against purchase spend over ${periodCount} month${periodCount === 1 ? '' : 's'}. Sales (${formatWholeINR(periodSalesTotal)}) were ${formatWholeINR(Math.abs(valueDiff))} ${valueDiff >= 0 ? 'above' : 'below'} purchases (${formatWholeINR(periodPurchaseTotal)}).`
      : '';

  // Purchased vs Sold units caption
  const unitDiff = periodPurchaseUnits - periodSalesUnits;
  const purchSoldUnitsCaption =
    periodCount > 0
      ? `Compares units received against units sold over ${periodCount} month${periodCount === 1 ? '' : 's'}. ${Math.round(periodPurchaseUnits).toLocaleString('en-IN')} units were purchased vs ${Math.round(periodSalesUnits).toLocaleString('en-IN')} sold (net ${unitDiff >= 0 ? '+' : ''}${Math.round(unitDiff).toLocaleString('en-IN')} units).`
      : '';

  // Monthly Sales single bar caption
  const peakSalesMetricMonth =
    periodCount > 0
      ? periodTrends.reduce(
          (best, m) =>
            (salesMode === 'value' ? m.sales_value : m.sales_quantity) >
            (salesMode === 'value' ? best.sales_value : best.sales_quantity)
              ? m
              : best,
          periodTrends[0],
        )
      : null;
  const monthlySalesCaption =
    periodCount > 0 && peakSalesMetricMonth
      ? salesMode === 'value'
        ? `Tracks monthly sales revenue across ${periodCount} month${periodCount === 1 ? '' : 's'}. Peak month was ${peakSalesMetricMonth.label} at ${formatWholeINR(peakSalesMetricMonth.sales_value)}, with an average of ${formatWholeINR(periodSalesTotal / periodCount)}/month.`
        : `Tracks monthly units sold across ${periodCount} month${periodCount === 1 ? '' : 's'}. Peak month was ${peakSalesMetricMonth.label} at ${Math.round(peakSalesMetricMonth.sales_quantity).toLocaleString('en-IN')} units, averaging ${Math.round(periodSalesUnits / periodCount).toLocaleString('en-IN')} units/month.`
      : '';

  // Top 10 Forecast Demand horizontal bar items + caption
  const sortedForecastPositive = [...filteredForecasts]
    .filter((f) => f.status === 'FORECASTED' && f.predicted_quantity > 0)
    .sort((a, b) => b.predicted_quantity - a.predicted_quantity);
  const top10ForecastRaw = sortedForecastPositive.slice(0, 10);
  const top10ForecastSum = top10ForecastRaw.reduce((s, f) => s + f.predicted_quantity, 0);
  const allForecastSum = sortedForecastPositive.reduce((s, f) => s + f.predicted_quantity, 0);
  const top10ForecastItems: HorizontalBarItem[] = top10ForecastRaw.map((f) => ({
    key: String(f.product_id),
    label: f.product_name,
    value: f.predicted_quantity,
    displayValue: formatQuantity(Math.round(f.predicted_quantity), 'units'),
    subValue:
      f.current_stock !== null && f.current_stock !== undefined
        ? `Stock: ${f.current_stock.toLocaleString('en-IN')}`
        : undefined,
  }));
  const top10ForecastCaption =
    top10ForecastRaw.length > 0 && allForecastSum > 0
      ? `Highlights the ${top10ForecastRaw.length} highest-demand forecasted products. Together they represent ${Math.round(top10ForecastSum).toLocaleString('en-IN')} units (${((top10ForecastSum / allForecastSum) * 100).toFixed(1)}% of total forecasted demand).`
      : '';

  // Top 10 Products (Sales tab) + caption
  const sortedSalesProducts = [...filteredProducts]
    .filter((p) => (salesMode === 'value' ? p.sales_value > 0 : p.sales_quantity > 0))
    .sort((a, b) =>
      salesMode === 'value' ? b.sales_value - a.sales_value : b.sales_quantity - a.sales_quantity,
    );
  const top10SalesRaw = sortedSalesProducts.slice(0, 10);
  const top10SalesSum = top10SalesRaw.reduce(
    (s, p) => s + (salesMode === 'value' ? p.sales_value : p.sales_quantity),
    0,
  );
  const totalFilteredSales =
    hasRealCategories && categoryFilter !== 'All Categories'
      ? sortedSalesProducts.reduce((s, p) => s + (salesMode === 'value' ? p.sales_value : p.sales_quantity), 0)
      : salesMode === 'value'
        ? summary.total_sales_value
        : summary.total_sales_quantity;

  const top10SalesItems: HorizontalBarItem[] = top10SalesRaw.map((p) => ({
    key: String(p.product_id),
    label: p.product_name,
    value: salesMode === 'value' ? p.sales_value : p.sales_quantity,
    displayValue:
      salesMode === 'value'
        ? formatWholeINR(p.sales_value, '—')
        : formatQuantity(p.sales_quantity, p.unit || 'units'),
    subValue:
      salesMode === 'value'
        ? `${formatQuantity(p.sales_quantity, p.unit || 'units')} sold`
        : formatWholeINR(p.sales_value, '—'),
  }));
  const top10SalesCaption =
    top10SalesRaw.length > 0 && totalFilteredSales > 0
      ? salesMode === 'value'
        ? `Shows the top ${top10SalesRaw.length} products by historical sales revenue. Together they account for ${formatWholeINR(top10SalesSum)} (${((top10SalesSum / totalFilteredSales) * 100).toFixed(1)}% of total sales).`
        : `Shows the top ${top10SalesRaw.length} products by units sold. Together they account for ${Math.round(top10SalesSum).toLocaleString('en-IN')} units (${((top10SalesSum / totalFilteredSales) * 100).toFixed(1)}% of total units sold).`
      : '';

  // Category Share (only when real categories exist)
  const sortedCategories = hasRealCategories
    ? [...categories]
        .filter((c) => (salesMode === 'value' ? c.sales_value > 0 : c.units_sold > 0))
        .sort((a, b) => (salesMode === 'value' ? b.sales_value - a.sales_value : b.units_sold - a.units_sold))
    : [];
  const categoryTotal = sortedCategories.reduce(
    (s, c) => s + (salesMode === 'value' ? c.sales_value : c.units_sold),
    0,
  );
  const categoryShareItems: HorizontalBarItem[] = sortedCategories.slice(0, 10).map((c) => ({
    key: c.category,
    label: c.category,
    value: salesMode === 'value' ? c.sales_value : c.units_sold,
    displayValue:
      salesMode === 'value'
        ? formatWholeINR(c.sales_value, '—')
        : formatQuantity(c.units_sold, 'units'),
    subValue: `${c.product_count.toLocaleString('en-IN')} products`,
  }));
  const leadCategory = sortedCategories[0];
  const categoryCaption =
    leadCategory && categoryTotal > 0
      ? `Compares sales contribution across categories. ${leadCategory.category} leads at ${salesMode === 'value' ? formatWholeINR(leadCategory.sales_value) : formatQuantity(leadCategory.units_sold, 'units')} (${(((salesMode === 'value' ? leadCategory.sales_value : leadCategory.units_sold) / categoryTotal) * 100).toFixed(1)}%).`
      : '';

  // Stock tab: Excess vs Other stock value
  const excessValue = risk?.overlapping_diagnostics.total_excess_value ?? null;
  const totalStockValue = summary.total_stock_value;
  const hasExcessBreakdown =
    risk !== null && excessValue !== null && totalStockValue > 0 && excessValue >= 0;
  const clampedExcess = hasExcessBreakdown ? Math.min(excessValue, totalStockValue) : 0;
  const otherStockValue = hasExcessBreakdown ? Math.max(0, totalStockValue - clampedExcess) : 0;
  const excessPct = hasExcessBreakdown ? (clampedExcess / totalStockValue) * 100 : 0;
  const otherPct = hasExcessBreakdown ? Math.max(0, 100 - excessPct) : 0;
  const excessCaption = hasExcessBreakdown
    ? `Compares estimated excess stock capital against the remaining snapshot value. ${(risk?.excess_stock_products ?? 0).toLocaleString('en-IN')} products hold ${formatWholeINR(clampedExcess)} (${excessPct.toFixed(1)}%) in excess stock.`
    : '';

  // Technical details filtered forecast table
  const modelNames = Array.from(new Set(forecastsList.map((f) => f.model_name).filter(Boolean))).sort();
  const technicalRows = filteredForecasts.filter((f) => {
    if (forecastModelFilter !== 'All' && f.model_name !== forecastModelFilter) return false;
    const q = forecastSearch.trim().toLowerCase();
    if (q && !f.product_name.toLowerCase().includes(q) && !(f.product_code || '').toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  // Risks tab table filtering
  const rq = riskSearch.trim().toLowerCase();
  const matchesRisk = (item: { product_name: string; product_code?: string | null; category: string }) => {
    if (hasRealCategories && categoryFilter !== 'All Categories' && item.category !== categoryFilter) {
      return false;
    }
    if (rq && !item.product_name.toLowerCase().includes(rq) && !(item.product_code || '').toLowerCase().includes(rq)) {
      return false;
    }
    return true;
  };
  const filteredStockouts = stockoutRiskItems.filter(
    (s) => matchesRisk(s) && (riskLevelFilter === 'ALL' || s.risk_level === riskLevelFilter),
  );
  const filteredExcess = excessRiskItems.filter(matchesRisk);
  const filteredSlow = slowRiskItems.filter(matchesRisk);
  const filteredDead = deadRiskItems.filter(matchesRisk);

  const tabs: Array<{ id: InsightTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'forecast', label: 'Forecast' },
    { id: 'sales', label: 'Sales' },
    { id: 'purchase', label: 'Purchase' },
    { id: 'stock', label: 'Stock' },
    { id: 'risks', label: 'Risks' },
  ];

  return (
    <div className="flex flex-col gap-8 min-w-0">
      {/* Header + Filter Row + Tabs grouped cleanly */}
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink whitespace-nowrap">
            Insights &amp; Demand Forecasting
          </h1>
          <div className="flex items-center gap-2.5 shrink-0">
            {updatedLabel && (
              <span className="font-body text-body-sm text-ink-subtle hidden md:inline whitespace-nowrap">
                Updated {updatedLabel}
              </span>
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

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <EditorialSelect
              ariaLabel="Time period"
              icon="calendar_today"
              size="sm"
              value={period}
              onChange={(v) => setPeriod(v as PeriodKey)}
              options={periodOptions}
              className="min-w-[148px]"
            />
            {hasRealCategories && (
              <EditorialSelect
                ariaLabel="Category filter"
                icon="category"
                size="sm"
                value={categoryFilter}
                onChange={setCategoryFilter}
                options={categoryOptions}
                className="min-w-[164px]"
              />
            )}
          </div>
          <span className="font-body text-body-sm text-ink-muted tabular-nums whitespace-nowrap">
            Sales {formatCompactINR(periodSalesTotal, '—')} · Purchases {formatCompactINR(periodPurchaseTotal, '—')} · Stock{' '}
            {formatCompactINR(summary.total_stock_value, '—')}
          </span>
        </div>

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

        <nav
          role="tablist"
          aria-label="Insights views"
          className="flex items-center gap-1 border-b border-line overflow-x-auto"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2.5 border-b-2 font-label text-label-md whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                  active
                    ? 'border-ink text-ink font-semibold'
                    : 'border-transparent text-ink-muted hover:text-ink hover:border-line-strong'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* TAB: OVERVIEW (4 equal charts in a 2x2 grid, 32px gaps) */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
          <ActualAndForecastCard
            trends={periodTrends}
            totalProductsCount={summary.unique_products}
            forecastDate={fcOverview?.forecast_date}
            predictedQty={forecastedTotalQty}
            forecastedSkuCount={forecastedSkuCount}
            caption={actualForecastCaption}
            setTooltip={setTooltip}
          />
          <GroupedSalesPurchaseChart
            title="Sales vs Purchases"
            subtitle={`${periodCount} month${periodCount === 1 ? '' : 's'} · ₹ value`}
            trends={periodTrends}
            mode="value"
            caption={salesPurchValueCaption}
            setTooltip={setTooltip}
          />
          <DonutCard
            title="Product Movement"
            subtitle="Sales velocity"
            centerLabel="Total"
            segments={movementSegments}
            caption={movementCaption}
            emptyIcon="donut_large"
            emptyTitle="No movement data yet"
            emptyBody="Movement breakdown appears once sales data is analyzed."
            setTooltip={setTooltip}
          />
          <DonutCard
            title="Stockout Risk"
            subtitle={risk ? `${risk.total_products_analysed.toLocaleString('en-IN')} evaluated` : 'Not run'}
            centerLabel="Products"
            segments={riskSegments}
            caption={riskCaption}
            emptyIcon="health_and_safety"
            emptyTitle="Risk analysis not run yet"
            emptyBody="Run inventory risk analysis to classify products by stockout risk."
            emptyAction={
              <button
                type="button"
                disabled={runningRisk}
                onClick={() => void handleRunRiskAnalysis()}
                className="btn-tactile mt-1 px-3 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {runningRisk ? 'Running…' : 'Run Risk Analysis'}
              </button>
            }
            setTooltip={setTooltip}
          />
        </div>
      )}

      {/* TAB: FORECAST (2 charts + collapsed Technical details) */}
      {activeTab === 'forecast' && (
        <div className="flex flex-col gap-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
            <ActualAndForecastCard
              trends={periodTrends}
              totalProductsCount={summary.unique_products}
              forecastDate={fcOverview?.forecast_date}
              predictedQty={forecastedTotalQty}
              forecastedSkuCount={forecastedSkuCount}
              caption={actualForecastCaption}
              setTooltip={setTooltip}
            />
            <HorizontalBarCard
              title="Top 10 Forecast Demand"
              subtitle={
                fcOverview?.forecast_date
                  ? `Predicted units for ${fcOverview.forecast_date}`
                  : 'Highest predicted next-period unit demand'
              }
              items={top10ForecastItems}
              caption={top10ForecastCaption}
              barColor={SALES_COLOR}
              emptyIcon="trending_up"
              emptyTitle="No demand forecasts available"
              emptyBody="Products need sufficient historical sales to produce next-period forecasts."
              setTooltip={setTooltip}
            />
          </div>

          <section className="bg-surface border border-line rounded-lg overflow-hidden">
            <button
              type="button"
              aria-expanded={showTechnicalDetails}
              onClick={() => setShowTechnicalDetails((prev) => !prev)}
              className="w-full px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-surface-muted transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-[18px] text-ink-muted shrink-0" aria-hidden="true">
                  tune
                </span>
                <span className="font-display text-label-md font-semibold text-ink whitespace-nowrap">
                  Technical details
                </span>
                <span className="font-body text-body-sm text-ink-muted truncate">
                  Forecast models, validation MAE, and per-product comparison
                </span>
              </div>
              <span
                className={`material-symbols-outlined text-[18px] text-ink-muted shrink-0 transition-transform ${
                  showTechnicalDetails ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              >
                expand_more
              </span>
            </button>

            {showTechnicalDetails && (
              <div className="border-t border-line p-6 flex flex-col gap-6">
                {fcOverview?.model_summary && fcOverview.model_summary.length > 0 && (
                  <div className="overflow-x-auto border border-line rounded-md">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-surface-muted border-b border-line">
                        <tr>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Model</th>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Evaluated</th>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Selected</th>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Avg MAE</th>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Avg RMSE</th>
                          <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Avg MASE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {fcOverview.model_summary.map((m) => (
                          <tr key={m.model_name} className="hover:bg-surface-muted">
                            <td className="px-4 py-2.5 font-label text-label-sm text-ink whitespace-nowrap">{m.model_name}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums">{m.evaluated_products}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-accent font-medium text-right tabular-nums">{m.selected_products}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums">{m.avg_mae !== null ? m.avg_mae.toFixed(2) : '—'}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums">{m.avg_rmse !== null ? m.avg_rmse.toFixed(2) : '—'}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums">{m.avg_mase !== null ? m.avg_mase.toFixed(2) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative">
                    <span
                      className="material-symbols-outlined text-[16px] text-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    >
                      search
                    </span>
                    <input
                      type="text"
                      value={forecastSearch}
                      onChange={(e) => setForecastSearch(e.target.value)}
                      placeholder="Search product..."
                      aria-label="Search forecast products"
                      className="w-56 pl-8 pr-3 py-1.5 rounded-md border border-line bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:outline-none"
                    />
                  </div>
                  <EditorialSelect
                    ariaLabel="Filter by model"
                    size="sm"
                    value={forecastModelFilter}
                    onChange={setForecastModelFilter}
                    options={[
                      { value: 'All', label: 'All Models' },
                      ...modelNames.map((name) => ({ value: name, label: name })),
                    ]}
                    className="min-w-[164px]"
                  />
                </div>

                <div className="overflow-x-auto border border-line rounded-md">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-muted border-b border-line">
                      <tr>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Product</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Forecast</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Selected Model</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Val MAE</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Compare</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {technicalRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center font-body text-body-sm text-ink-muted">
                            No matching forecast records found.
                          </td>
                        </tr>
                      ) : (
                        technicalRows.slice(0, 50).map((f) => (
                          <tr key={f.product_id} className="hover:bg-surface-muted">
                            <td className="px-4 py-2.5 font-label text-label-sm text-ink max-w-[280px] truncate" title={f.product_name}>
                              {f.product_name}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums whitespace-nowrap">
                              {f.status === 'FORECASTED' ? Math.round(f.predicted_quantity).toLocaleString('en-IN') : '—'}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-sm bg-rail font-mono text-[11.5px] text-ink">
                                {f.model_name}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums whitespace-nowrap">
                              {f.validation_mae !== null && f.validation_mae !== undefined
                                ? f.validation_mae.toFixed(2)
                                : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => void handleOpenComparison(f.product_id)}
                                className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                              >
                                Compare
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {technicalRows.length > 50 && (
                  <p className="font-body text-[12px] text-ink-subtle">
                    Showing first 50 of {technicalRows.length.toLocaleString('en-IN')} rows. Use search to narrow results.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: SALES (2 charts max) */}
      {activeTab === 'sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
          <SingleSalesBarChart
            trends={periodTrends}
            mode={salesMode}
            onModeChange={setSalesMode}
            caption={monthlySalesCaption}
            setTooltip={setTooltip}
          />
          <HorizontalBarCard
            title={
              salesRightView === 'categories' && hasRealCategories
                ? 'Category Share'
                : 'Top 10 Selling Products'
            }
            subtitle={salesMode === 'value' ? 'Ranked by sales value (₹)' : 'Ranked by units sold'}
            items={salesRightView === 'categories' && hasRealCategories ? categoryShareItems : top10SalesItems}
            caption={salesRightView === 'categories' && hasRealCategories ? categoryCaption : top10SalesCaption}
            barColor={SALES_COLOR}
            headerRight={
              hasRealCategories ? (
                <div className="inline-flex rounded-md border border-line bg-surface-muted p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSalesRightView('products')}
                    className={`px-2 py-0.5 rounded-sm font-label text-[12px] whitespace-nowrap cursor-pointer ${
                      salesRightView === 'products'
                        ? 'bg-surface text-ink shadow-sm font-semibold'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Products
                  </button>
                  <button
                    type="button"
                    onClick={() => setSalesRightView('categories')}
                    className={`px-2 py-0.5 rounded-sm font-label text-[12px] whitespace-nowrap cursor-pointer ${
                      salesRightView === 'categories'
                        ? 'bg-surface text-ink shadow-sm font-semibold'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Categories
                  </button>
                </div>
              ) : undefined
            }
            emptyIcon="leaderboard"
            emptyTitle="No sales breakdown available"
            emptyBody="Sales data will appear after uploading and analyzing sales transactions."
            setTooltip={setTooltip}
          />
        </div>
      )}

      {/* TAB: PURCHASE */}
      {activeTab === 'purchase' && (
        <div className="flex flex-col gap-4">
          <GroupedSalesPurchaseChart
            title="Purchased vs Sold Units"
            subtitle={`${formatQuantity(periodPurchaseUnits, 'units')} purchased · ${formatQuantity(periodSalesUnits, 'units')} sold`}
            trends={periodTrends}
            mode="units"
            caption={purchSoldUnitsCaption}
            setTooltip={setTooltip}
          />
          <p className="font-body text-[12.5px] text-ink-muted px-1">
            Top Suppliers chart is not shown because the current analytics API does not expose historical purchase totals split per supplier (it only records a single primary supplier per product).
          </p>
        </div>
      )}

      {/* TAB: STOCK */}
      {activeTab === 'stock' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
          <DonutCard
            title="Product Movement"
            subtitle="Sales velocity"
            centerLabel="Total"
            segments={movementSegments}
            caption={movementCaption}
            emptyIcon="donut_large"
            emptyTitle="No movement data yet"
            emptyBody="Movement classification appears once products are analyzed."
            setTooltip={setTooltip}
          />
          <section className="h-full bg-surface border border-line rounded-lg p-6 flex flex-col gap-5 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-section-title text-ink truncate">Excess vs Other Stock Value</h2>
              <span className="font-mono text-label-sm text-ink-muted tabular-nums shrink-0">
                {formatWholeINR(summary.total_stock_value, '—')}
              </span>
            </div>

            {!hasExcessBreakdown ? (
              <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-line rounded-md bg-surface-muted p-6">
                <span className="material-symbols-outlined text-[26px] text-ink-subtle" aria-hidden="true">
                  inventory_2
                </span>
                <div className="font-label text-label-md text-ink">
                  {risk ? 'Stock value unavailable' : 'Risk analysis not run yet'}
                </div>
                <p className="font-body text-body-sm text-ink-muted max-w-xs">
                  {risk
                    ? 'A positive stock snapshot value is required to compare excess vs other stock.'
                    : 'Run inventory risk analysis to compare excess stock capital against other stock.'}
                </p>
                {!risk && (
                  <button
                    type="button"
                    disabled={runningRisk}
                    onClick={() => void handleRunRiskAnalysis()}
                    className="btn-tactile mt-1 px-3 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    {runningRisk ? 'Running…' : 'Run Risk Analysis'}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col justify-center gap-6 py-2">
                <div className="w-full h-7 rounded-sm overflow-hidden flex bg-rail">
                  <div
                    className="h-full bg-warn transition-all"
                    style={{ width: `${excessPct}%` }}
                    title={`Excess stock value: ${formatWholeINR(clampedExcess)} (${excessPct.toFixed(1)}%)`}
                  />
                  <div
                    className="h-full transition-all"
                    style={{ width: `${otherPct}%`, backgroundColor: SALES_COLOR }}
                    title={`Other stock value: ${formatWholeINR(otherStockValue)} (${otherPct.toFixed(1)}%)`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1 border border-line rounded-md p-4 bg-surface-muted/60">
                    <span className="inline-flex items-center gap-2 font-label text-label-sm text-ink-muted">
                      <span className="w-2.5 h-2.5 rounded-full bg-warn shrink-0" />
                      <span>Excess stock value</span>
                    </span>
                    <span className="font-mono text-kpi font-semibold text-ink tabular-nums">
                      {formatWholeINR(clampedExcess)}
                    </span>
                    <span className="font-body text-[12px] text-ink-muted tabular-nums">
                      {excessPct.toFixed(1)}% · {(risk?.excess_stock_products ?? 0).toLocaleString('en-IN')} SKUs
                    </span>
                  </div>

                  <div className="flex flex-col gap-1 border border-line rounded-md p-4 bg-surface-muted/60">
                    <span className="inline-flex items-center gap-2 font-label text-label-sm text-ink-muted">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: SALES_COLOR }} />
                      <span>Other stock value</span>
                    </span>
                    <span className="font-mono text-kpi font-semibold text-ink tabular-nums">
                      {formatWholeINR(otherStockValue)}
                    </span>
                    <span className="font-body text-[12px] text-ink-muted tabular-nums">
                      {otherPct.toFixed(1)}% of snapshot value
                    </span>
                  </div>
                </div>
              </div>
            )}

            {hasExcessBreakdown && (
              <p className="border-t border-line pt-3 font-body text-[12.5px] text-ink-muted leading-relaxed">
                {excessCaption}
              </p>
            )}
          </section>
        </div>
      )}

      {/* TAB: RISKS */}
      {activeTab === 'risks' && (
        <div className="flex flex-col gap-8">
          <DonutCard
            title="Stockout Risk Distribution"
            subtitle={risk ? `${risk.total_products_analysed.toLocaleString('en-IN')} evaluated` : 'Not run'}
            centerLabel="Products"
            segments={riskSegments}
            caption={riskCaption}
            emptyIcon="health_and_safety"
            emptyTitle="Risk analysis not run yet"
            emptyBody="Run inventory risk analysis to view stockout, excess, slow, and dead stock risks."
            emptyAction={
              <button
                type="button"
                disabled={runningRisk}
                onClick={() => void handleRunRiskAnalysis()}
                className="btn-tactile mt-1 px-3 py-1.5 rounded-md bg-ink text-surface font-label text-label-sm hover:opacity-90 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {runningRisk ? 'Running…' : 'Run Risk Analysis'}
              </button>
            }
            setTooltip={setTooltip}
          />

          {risk && (
            <section className="bg-surface border border-line rounded-lg overflow-hidden flex flex-col">
              <div className="px-6 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-md bg-rail/80 p-0.5 border border-line overflow-x-auto">
                  {([
                    ['stockouts', `Stockouts (${stockoutRiskItems.length})`],
                    ['excess', `Excess (${excessRiskItems.length})`],
                    ['slow', `Slow (${slowRiskItems.length})`],
                    ['dead', `Dead (${deadRiskItems.length})`],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setRiskSubTab(id)}
                      className={`px-2.5 py-1 rounded-sm font-label text-label-sm whitespace-nowrap cursor-pointer ${
                        riskSubTab === id
                          ? 'bg-surface text-ink shadow-sm font-semibold'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <span
                      className="material-symbols-outlined text-[16px] text-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    >
                      search
                    </span>
                    <input
                      type="text"
                      value={riskSearch}
                      onChange={(e) => setRiskSearch(e.target.value)}
                      placeholder="Search product..."
                      aria-label="Search risk items"
                      className="w-48 pl-8 pr-3 py-1.5 rounded-md border border-line bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:outline-none"
                    />
                  </div>
                  {riskSubTab === 'stockouts' && (
                    <EditorialSelect
                      ariaLabel="Filter by risk level"
                      size="sm"
                      value={riskLevelFilter}
                      onChange={setRiskLevelFilter}
                      options={[
                        { value: 'ALL', label: 'All Levels' },
                        { value: 'CRITICAL', label: 'Critical' },
                        { value: 'HIGH', label: 'High' },
                        { value: 'MEDIUM', label: 'Medium' },
                        { value: 'LOW', label: 'Low' },
                      ]}
                      className="min-w-[128px]"
                    />
                  )}
                </div>
              </div>

              <div className="w-full overflow-x-auto">
                {riskSubTab === 'stockouts' && (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-muted border-b border-line">
                      <tr>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Product</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">On Hand</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Days Cover</th>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredStockouts.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-6 py-8 text-center font-body text-body-sm text-ink-muted">
                            No matching stockout items found.
                          </td>
                        </tr>
                      ) : (
                        filteredStockouts.slice(0, 40).map((s) => (
                          <tr key={s.product_id} className="hover:bg-surface-muted">
                            <td className="px-6 py-2.5 font-label text-label-sm text-ink">{s.product_name}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {s.current_stock === null ? '—' : s.current_stock.toLocaleString('en-IN')}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {s.days_until_stockout === null ? '—' : `${Math.round(s.days_until_stockout)}d`}
                            </td>
                            <td className="px-6 py-2.5 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded-sm font-label text-[11.5px] ${riskBadgeClass(s.risk_level)}`}>
                                {s.risk_level}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {riskSubTab === 'excess' && (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-muted border-b border-line">
                      <tr>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Product</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Excess Qty</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Cover Days</th>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Excess Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredExcess.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-6 py-8 text-center font-body text-body-sm text-ink-muted">
                            No excess stock items found.
                          </td>
                        </tr>
                      ) : (
                        filteredExcess.slice(0, 40).map((item) => (
                          <tr key={item.product_id} className="hover:bg-surface-muted">
                            <td className="px-6 py-2.5 font-label text-label-sm text-ink">{item.product_name}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {item.excess_quantity.toLocaleString('en-IN')}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {Math.round(item.stock_cover_days)}d
                            </td>
                            <td className="px-6 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {formatWholeINR(item.excess_value)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {(riskSubTab === 'slow' || riskSubTab === 'dead') && (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-muted border-b border-line">
                      <tr>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap">Product</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">On Hand</th>
                        <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Days No Sale</th>
                        <th className="px-6 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap">Stock Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(riskSubTab === 'slow' ? filteredSlow : filteredDead).length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-6 py-8 text-center font-body text-body-sm text-ink-muted">
                            No {riskSubTab} stock items found.
                          </td>
                        </tr>
                      ) : (
                        (riskSubTab === 'slow' ? filteredSlow : filteredDead).slice(0, 40).map((item) => (
                          <tr key={item.product_id} className="hover:bg-surface-muted">
                            <td className="px-6 py-2.5 font-label text-label-sm text-ink">{item.product_name}</td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {item.current_stock.toLocaleString('en-IN')}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {item.days_without_sale === null ? '—' : `${item.days_without_sale}d`}
                            </td>
                            <td className="px-6 py-2.5 font-mono text-mono-sm text-right tabular-nums whitespace-nowrap">
                              {formatWholeINR(item.stock_value)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Model Comparison Modal */}
      {(comparisonLoading || comparisonData) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Model comparison"
          className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4"
          onClick={() => setComparisonData(null)}
        >
          <div
            className="w-full max-w-2xl bg-surface border border-line rounded-lg shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-section-title text-ink truncate">
                  {comparisonLoading ? 'Loading model comparison…' : comparisonData?.product_name}
                </h3>
                {comparisonData && (
                  <p className="font-body text-body-sm text-ink-muted">
                    Model validation metrics for product #{comparisonData.product_id}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close comparison"
                onClick={() => setComparisonData(null)}
                className="w-8 h-8 rounded-md inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
            <div className="p-5 overflow-x-auto">
              {comparisonLoading ? (
                <div className="h-32 rounded-md bg-rail animate-pulse" />
              ) : comparisonData ? (
                <table className="w-full text-left border-collapse border border-line rounded-md">
                  <thead className="bg-surface-muted border-b border-line">
                    <tr>
                      <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted">Model</th>
                      <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right">Predicted</th>
                      <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right">MAE</th>
                      <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right">RMSE</th>
                      <th className="px-4 py-2.5 font-label text-label-sm text-ink-muted text-right">MASE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {comparisonData.comparisons.map((c) => {
                      const isSelected = comparisonData.selected_forecast?.model_name === c.model_name;
                      return (
                        <tr key={c.model_name} className={isSelected ? 'bg-accent-soft/60' : ''}>
                          <td className="px-4 py-2.5 font-label text-label-sm text-ink whitespace-nowrap">
                            {c.model_name}
                            {isSelected && (
                              <span className="ml-2 font-mono text-[10.5px] text-accent">SELECTED</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums">
                            {c.predicted_quantity !== undefined ? Math.round(c.predicted_quantity).toLocaleString('en-IN') : '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums">
                            {c.mae !== null ? c.mae.toFixed(2) : '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums">
                            {c.rmse !== null ? c.rmse.toFixed(2) : '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-mono-sm text-right tabular-nums">
                            {c.mase !== null ? c.mase.toFixed(2) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <ChartTooltip data={tooltip} />
    </div>
  );
};
