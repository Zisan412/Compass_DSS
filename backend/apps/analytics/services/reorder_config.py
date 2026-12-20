"""Configurable parameters, Z-scores, and rounding helpers for Phase 7 reorder recommendations."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import math
from typing import Any

SERVICE_LEVEL_Z_SCORES: dict[str, float] = {
    '90': 1.2816,
    '90.0': 1.2816,
    '95': 1.6449,
    '95.0': 1.6449,
    '97.5': 1.9600,
    '99': 2.3263,
    '99.0': 2.3263,
}

CONTINUOUS_UNITS = {
    'kg', 'kgs', 'kilogram', 'kilograms', 'g', 'gm', 'gms', 'gram', 'grams',
    'l', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres', 'ml',
    'm', 'mtr', 'mtrs', 'meter', 'meters', 'metre', 'metres', 'ft',
}


def resolve_z_score(service_level: float) -> tuple[float, float]:
    """Return canonical (service_level_pct, z_score) for supported service levels."""
    rounded = round(float(service_level), 1)
    if rounded <= 90.0:
        return 90.0, 1.2816
    if rounded <= 95.0:
        return 95.0, 1.6449
    if rounded <= 97.5:
        return 97.5, 1.9600
    return 99.0, 2.3263


def round_order_quantity(raw_qty: float, unit: str | None) -> tuple[float, str]:
    """
    Round recommended order quantity cleanly according to product unit.
    Count-based SKUs (or unspecified discrete items like tyres/tubes) round up via math.ceil
    to avoid under-ordering below safety stock; continuous weight/volume units round to 2 decimals.
    """
    if raw_qty <= 0:
        return 0.0, 'NONE'
    norm_unit = (unit or '').strip().lower()
    if norm_unit in CONTINUOUS_UNITS:
        return round(float(raw_qty), 2), 'DECIMAL_2DP'
    return float(math.ceil(float(raw_qty) - 1e-9)), 'INTEGER_CEIL'


@dataclass
class ReorderConfig:
    lead_time_days: int = 7
    review_period_days: int = 30
    service_level: float = 95.0
    min_daily_active_days_for_sigma: int = 3
    min_history_span_days_for_sigma: int = 30
    fallback_safety_fraction: float = 0.25
    stale_snapshot_gap_days: int = 90

    @property
    def z_score(self) -> float:
        _, z = resolve_z_score(self.service_level)
        return z

    @property
    def canonical_service_level(self) -> float:
        sl, _ = resolve_z_score(self.service_level)
        return sl

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d['service_level'] = self.canonical_service_level
        d['z_score'] = self.z_score
        return d
