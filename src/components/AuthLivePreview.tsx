import React, { useEffect, useState } from 'react';

interface ForecastPoint {
  month: string;
  x: number;
  y: number;
  growth: string;
  units: string;
}

const FORECAST_POINTS: ForecastPoint[] = [
  { month: 'Jan', x: 10, y: 50, growth: '+8%', units: '820 u' },
  { month: 'Feb', x: 52, y: 44, growth: '+12%', units: '960 u' },
  { month: 'Mar', x: 94, y: 35, growth: '+16%', units: '1,180 u' },
  { month: 'Apr', x: 136, y: 31, growth: '+19%', units: '1,340 u' },
  { month: 'May', x: 178, y: 21, growth: '+24%', units: '1,580 u' },
  { month: 'Jun', x: 220, y: 11, growth: '+28%', units: '1,780 u' },
];

const PRIORITY_FEED = [
  {
    sku: 'LED Bulb 9W',
    detail: 'Reorder 120 units · ₹ 12,000',
    badge: 'PO Ready',
    tone: 'accent' as const,
  },
  {
    sku: 'Desktop UPS 600VA',
    detail: 'Supplier rate +11.5% · Margin 21.6%',
    badge: 'Cost Hike',
    tone: 'warn' as const,
  },
  {
    sku: 'Copper Wire 1.5mm',
    detail: '0 units on hand · 4d lead time',
    badge: 'Out of Stock',
    tone: 'danger' as const,
  },
];

interface AuthLivePreviewProps {
  mode: 'login' | 'signup';
}

export const AuthLivePreview: React.FC<AuthLivePreviewProps> = ({ mode }) => {
  const [monthIdx, setMonthIdx] = useState(5);
  const [feedIdx, setFeedIdx] = useState(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const forecastTimer = window.setInterval(() => {
      setMonthIdx((prev) => (prev + 1) % FORECAST_POINTS.length);
    }, 1850);

    const feedTimer = window.setInterval(() => {
      setFeedIdx((prev) => (prev + 1) % PRIORITY_FEED.length);
    }, 3300);

    return () => {
      window.clearInterval(forecastTimer);
      window.clearInterval(feedTimer);
    };
  }, []);

  const activePoint = FORECAST_POINTS[monthIdx];
  const primaryAlert = PRIORITY_FEED[feedIdx];
  const secondaryAlert = PRIORITY_FEED[(feedIdx + 1) % PRIORITY_FEED.length];

  const badgeStyle = (tone: 'accent' | 'warn' | 'danger') =>
    tone === 'danger'
      ? 'bg-danger-soft text-danger'
      : tone === 'warn'
        ? 'bg-warn-soft text-warn'
        : 'bg-accent-soft text-accent';

  const dotStyle = (tone: 'accent' | 'warn' | 'danger') =>
    tone === 'danger' ? 'bg-danger' : tone === 'warn' ? 'bg-warn' : 'bg-accent';

  return (
    <div className="animate-stagger-2 w-full max-w-[540px] bg-surface border border-line-strong/80 rounded-xl shadow-[0_20px_44px_-22px_rgba(20,20,23,0.2),0_2px_8px_rgba(20,20,23,0.04)] overflow-hidden">
      {/* Subtle Product Window Chrome */}
      <div className="px-4 py-2.5 bg-surface-muted border-b border-line flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1" aria-hidden="true">
            <span className="w-2 h-2 rounded-full bg-line-strong" />
            <span className="w-2 h-2 rounded-full bg-line-strong" />
            <span className="w-2 h-2 rounded-full bg-line-strong" />
          </span>
          <span className="font-mono text-[11px] text-ink-muted ml-1">
            {mode === 'login' ? 'Today’s Priorities · Live Preview' : 'Compass Engine · Live Preview'}
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ok">
          <span className="w-1.5 h-1.5 rounded-full bg-ok animate-sync-pulse" />
          Synced
        </span>
      </div>

      {/* 2-Column Live Data Grid */}
      <div className="p-4 grid grid-cols-1 sm:grid-cols-12 gap-4 items-stretch">
        {/* Left: Tracing 6-Month Demand Forecast */}
        <div className="sm:col-span-6 bg-surface-muted/65 border border-line rounded-lg p-3.5 flex flex-col justify-between gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className="font-label text-[11.5px] text-ink-muted">Demand Forecast</div>
              <div
                key={`units-${activePoint.month}`}
                className="animate-ticker-in font-mono text-[15px] font-semibold text-ink tabular-nums"
              >
                {activePoint.units}
              </div>
            </div>
            <span
              key={`growth-${activePoint.month}`}
              className="animate-ticker-in px-1.5 py-0.5 rounded-sm bg-accent-soft font-mono text-[11.5px] font-semibold text-accent tabular-nums"
            >
              {activePoint.growth}
            </span>
          </div>

          <svg
            viewBox="0 0 230 62"
            className="w-full h-[54px] overflow-visible"
            role="img"
            aria-label="6-month demand forecast curve"
          >
            <defs>
              <linearGradient id={`authSpark-${mode}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0F766E" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#0F766E" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <line x1="8" y1="58" x2="222" y2="58" stroke="#E6E4DF" strokeWidth="1" />
            <path
              d="M 10 50 C 28 48, 39 46, 52 44 C 66 42, 80 38, 94 35 C 109 32, 122 32, 136 31 C 151 29, 164 25, 178 21 C 193 17, 206 14, 220 11 L 220 58 L 10 58 Z"
              fill={`url(#authSpark-${mode})`}
              className="animate-area-fade"
            />
            <path
              d="M 10 50 C 28 48, 39 46, 52 44 C 66 42, 80 38, 94 35 C 109 32, 122 32, 136 31 C 151 29, 164 25, 178 21 C 193 17, 206 14, 220 11"
              fill="none"
              stroke="#141417"
              strokeWidth="2.1"
              strokeLinecap="round"
              pathLength={1}
              className="animate-draw-line"
            />
            <line
              x1={activePoint.x}
              y1={activePoint.y + 4}
              x2={activePoint.x}
              y2="58"
              stroke="#0F766E"
              strokeOpacity="0.4"
              strokeWidth="1.2"
              strokeDasharray="2.5 2.5"
              style={{ transition: 'all 520ms cubic-bezier(0.16, 1, 0.3, 1)' }}
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="3.5"
              fill="none"
              stroke="#0F766E"
              strokeWidth="1.5"
              className="animate-beacon-ring"
              style={{ transition: 'cx 520ms cubic-bezier(0.16, 1, 0.3, 1), cy 520ms cubic-bezier(0.16, 1, 0.3, 1)' }}
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="3.5"
              fill="#0F766E"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              style={{ transition: 'cx 520ms cubic-bezier(0.16, 1, 0.3, 1), cy 520ms cubic-bezier(0.16, 1, 0.3, 1)' }}
            />
          </svg>

          <div className="flex items-center justify-between font-mono text-[10px]">
            {FORECAST_POINTS.map((pt, idx) => (
              <span
                key={pt.month}
                className={`transition-colors duration-300 ${
                  idx === monthIdx ? 'text-ink font-semibold' : 'text-ink-subtle'
                }`}
              >
                {pt.month}
              </span>
            ))}
          </div>
        </div>

        {/* Right: Rotating Priority Actions Queue */}
        <div className="sm:col-span-6 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-label text-[11.5px] text-ink-muted">Automated Action Queue</span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {[0, 1, 2].map((dot) => (
                <span
                  key={dot}
                  className={`h-1 rounded-full transition-all duration-300 ${
                    dot === feedIdx ? 'w-3.5 bg-ink' : 'w-1.5 bg-line-strong'
                  }`}
                />
              ))}
            </div>
          </div>

          <div key={feedIdx} className="animate-ticker-in flex flex-col gap-2">
            {[primaryAlert, secondaryAlert].map((item, idx) => (
              <div
                key={item.sku}
                className={`rounded-lg border px-3 py-2 flex flex-col gap-0.5 transition-colors ${
                  idx === 0
                    ? 'bg-surface border-line-strong/80 shadow-[0_2px_6px_rgba(20,20,23,0.04)]'
                    : 'bg-surface-muted/60 border-line opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotStyle(item.tone)}`} />
                    <span className="font-label text-[12.5px] font-semibold text-ink truncate">{item.sku}</span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded-sm font-label text-[10.5px] shrink-0 whitespace-nowrap ${badgeStyle(
                      item.tone
                    )}`}
                  >
                    {item.badge}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-ink-muted truncate pl-3">{item.detail}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
