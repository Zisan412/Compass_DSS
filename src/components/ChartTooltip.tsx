import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ChartTooltipRow {
  label: string;
  value: string;
  dotColor?: string;
  highlight?: boolean;
}

export interface ChartTooltipData {
  title: string;
  subtitle?: string;
  rows: ChartTooltipRow[];
  x: number;
  y: number;
}

export const ChartTooltip: React.FC<{ data: ChartTooltipData | null }> = ({ data }) => {
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 208, h: 96 });

  useLayoutEffect(() => {
    if (!data || !tipRef.current) return;
    const rect = tipRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize((prev) =>
        Math.abs(prev.w - rect.width) > 2 || Math.abs(prev.h - rect.height) > 2
          ? { w: rect.width, h: rect.height }
          : prev,
      );
    }
  }, [data?.title, data?.rows.length]);

  if (!data || typeof document === 'undefined') return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 12;

  // Sit tightly next to cursor, flipping cleanly only when near viewport edges
  const fitsRight = data.x + gap + size.w <= vw - 10;
  const left = fitsRight ? data.x + gap : Math.max(10, data.x - size.w - gap);

  const fitsAbove = data.y - size.h - gap >= 10;
  const top = fitsAbove
    ? data.y - size.h - gap
    : Math.min(vh - size.h - 10, data.y + gap);

  return createPortal(
    <div
      ref={tipRef}
      role="status"
      aria-live="polite"
      style={{ left, top }}
      className="fixed z-[9999] pointer-events-none min-w-[196px] rounded-lg bg-ink text-surface border border-surface/15 shadow-xl px-3 py-2 flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-3 border-b border-surface/15 pb-1">
        <span className="font-display text-[12px] font-semibold text-surface leading-tight">{data.title}</span>
        {data.subtitle && (
          <span className="font-mono text-[10.5px] text-surface/70 whitespace-nowrap">{data.subtitle}</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {data.rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 text-[12px]">
            <span className="inline-flex items-center gap-1.5 text-surface/80 font-body">
              {row.dotColor && (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: row.dotColor }}
                />
              )}
              <span>{row.label}</span>
            </span>
            <span
              className={`font-mono tabular-nums whitespace-nowrap ${
                row.highlight ? 'text-[#5EEAD4] font-semibold' : 'text-surface font-medium'
              }`}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
};
