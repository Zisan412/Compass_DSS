/**
 * Reusable Indian Rupee (INR) & quantity formatting helpers for COMPASS.
 * - Below ₹1,00,000 -> exact readable rupee amounts (e.g., ₹25,000, ₹85,500)
 * - ₹1,00,000 to < ₹1,00,00,000 -> Lakhs with 2 decimals (e.g., ₹1.25 L, ₹26.55 L)
 * - >= ₹1,00,00,000 -> Crores with 2 decimals (e.g., ₹1.28 Cr)
 * - Exact tooltips/modals show full precision Indian-grouped rupees (e.g., ₹26,55,021.74)
 * - Product quantities retain readable numeric values + units (never currency-formatted).
 */

export function formatCompactINR(
  value: number | null | undefined,
  fallback = 'Unavailable',
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (abs < 100_000) {
    return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
  }
  if (abs < 10_000_000) {
    return `${sign}₹${(abs / 100_000).toFixed(2)} L`;
  }
  return `${sign}₹${(abs / 10_000_000).toFixed(2)} Cr`;
}

export function formatExactINR(
  value: number | null | undefined,
  fallback = 'Unavailable',
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const hasCents = Math.abs(abs - Math.round(abs)) >= 0.005;
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${sign}₹${formatted}`;
}

export function formatAxisINR(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '₹0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10_000_000) {
    const cr = abs / 10_000_000;
    return `${sign}₹${cr.toFixed(cr >= 10 ? 1 : 2)} Cr`;
  }
  if (abs >= 100_000) {
    const l = abs / 100_000;
    return `${sign}₹${l.toFixed(l >= 10 ? 1 : 2)} L`;
  }
  if (abs >= 1_000) {
    return `${sign}₹${Math.round(abs / 1_000)}k`;
  }
  return `${sign}₹${Math.round(abs)}`;
}

export function formatQuantity(
  value: number | null | undefined,
  unit?: string | null,
  fallback = '—',
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const formatted = value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return unit && unit.trim() ? `${formatted} ${unit.trim()}` : formatted;
}
