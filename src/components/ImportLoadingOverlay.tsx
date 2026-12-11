import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

interface CompassSpinnerProps {
  size?: number;
  className?: string;
}

/**
 * Minimal, calm rotating Compass logo mark.
 * Reuse this anywhere an API call or background sync is in progress.
 */
export const CompassSpinner: React.FC<CompassSpinnerProps> = ({ size = 56, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 overflow-visible ${className}`}
  >
    {/* Subtle warm-stone base ring */}
    <circle cx="32" cy="32" r="27" stroke="#E6E4DF" strokeWidth="1.75" />

    {/* Calm orbiting teal accent arc */}
    <circle
      cx="32"
      cy="32"
      r="27"
      stroke="#0F766E"
      strokeWidth="2"
      strokeLinecap="round"
      strokeDasharray="44 128"
      className="animate-compass-orbit"
    />

    {/* Smoothly rotating minimal Compass diamond needle */}
    <g className="animate-compass-needle">
      <polygon points="32,12 37.5,32 32,29.5 26.5,32" fill="#0F766E" />
      <polygon points="32,52 37.5,32 32,34.5 26.5,32" fill="#141417" />
      <circle cx="32" cy="32" r="2.75" fill="#FFFFFF" stroke="#141417" strokeWidth="1.25" />
    </g>
  </svg>
);

interface ImportLoadingOverlayProps {
  open: boolean;
  title?: string;
  fileName?: string;
  subtitle?: string;
  /** Duration in ms when auto-completing (default 3500ms for calm 3–4s feel). Omit when controlled by a live API promise. */
  durationMs?: number | null;
  onComplete?: () => void;
}

export const ImportLoadingOverlay: React.FC<ImportLoadingOverlayProps> = ({
  open,
  title,
  fileName,
  subtitle,
  durationMs = 3500,
  onComplete,
}) => {
  useEffect(() => {
    if (!open || durationMs === null || !onComplete) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const timer = window.setTimeout(onComplete, prefersReduced ? 600 : durationMs);
    return () => window.clearTimeout(timer);
  }, [open, durationMs, onComplete]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-label={title || subtitle || 'Loading'}
      className="animate-backdrop-in fixed inset-0 z-[9995] bg-canvas/92 backdrop-blur-sm flex flex-col items-center justify-center p-6"
    >
      <div className="animate-step-in flex flex-col items-center text-center gap-4">
        <CompassSpinner size={64} />

        <div className="flex flex-col items-center gap-1">
          <p className="font-display text-[15px] font-medium text-ink tracking-[-0.01em]">
            {title || (subtitle ? 'Updating your workspace…' : 'Syncing your data…')}
          </p>
          {fileName && (
            <span className="font-mono text-[12px] text-ink-muted truncate max-w-[280px]">{fileName}</span>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
