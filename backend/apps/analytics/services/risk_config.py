"""Configurable transparent thresholds for COMPASS Phase 6 Inventory Risk Analysis."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


@dataclass(frozen=True)
class RiskThresholds:
    """
    Initial configurable business thresholds for Phase 6 risk classification.
    All values can be customized per run and are returned verbatim with every report.
    """

    critical_days: float = 7.0
    high_days: float = 14.0
    medium_days: float = 30.0
    excess_horizon_days: int = 90
    excess_cover_days: float = 90.0
    slow_moving_days_without_sale: int = 60
    dead_stock_lookback_days: int = 180
    stale_snapshot_gap_days: int = 90

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
