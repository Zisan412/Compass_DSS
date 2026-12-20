"""Excess Stock Analysis service using snapshot stock, Phase 5 demand forecasts, and unit valuation."""

from __future__ import annotations

from typing import Any

from apps.analytics.services.risk_config import RiskThresholds


def _round2(val: float) -> float:
    return round(float(val), 2)


def evaluate_excess_stock(
    product: dict[str, Any],
    forecast: dict[str, Any] | None,
    thresholds: RiskThresholds,
) -> dict[str, Any] | None:
    """
    Identify confirmed excess inventory strictly when:
    - current_stock > 0 (never negative, zero, or missing)
    - product has reliable Phase 5 forecast history (status == 'FORECASTED') and positive demand
    - stock cover exceeds `thresholds.excess_cover_days` (default 90 days)
    """
    current_stock = product.get('current_stock')
    if current_stock is None or float(current_stock) <= 0:
        return None

    if not forecast or forecast.get('status') != 'FORECASTED':
        return None

    monthly_forecast = float(forecast.get('predicted_quantity') or 0.0)
    if monthly_forecast <= 0:
        return None

    curr_qty = float(current_stock)
    avg_daily_demand = monthly_forecast / 30.0
    cover_days = _round2(curr_qty / avg_daily_demand)
    expected_horizon_demand = _round2(avg_daily_demand * thresholds.excess_horizon_days)

    if cover_days <= thresholds.excess_cover_days or curr_qty <= expected_horizon_demand:
        return None

    excess_qty = _round2(curr_qty - expected_horizon_demand)
    raw_stock_val = product.get('stock_value')
    excess_val: float | None = None
    if raw_stock_val is not None and float(raw_stock_val) > 0:
        unit_cost = float(raw_stock_val) / curr_qty
        excess_val = _round2(excess_qty * unit_cost)

    return {
        'product_id': int(product['product_id']),
        'product_code': product.get('product_code'),
        'product_name': product['product_name'],
        'category': product.get('category') or 'Uncategorized',
        'current_stock': _round2(curr_qty),
        'predicted_demand': _round2(expected_horizon_demand),
        'monthly_forecast': _round2(monthly_forecast),
        'excess_quantity': excess_qty,
        'excess_value': excess_val,
        'stock_value': _round2(float(raw_stock_val)) if raw_stock_val is not None else None,
        'stock_cover_days': cover_days,
        'horizon_days': thresholds.excess_horizon_days,
        'selected_model': forecast.get('model_name'),
        'reason': (
            f'{_round2(curr_qty)} units on hand covers {cover_days} days vs {thresholds.excess_horizon_days}-day '
            f'expected demand of {expected_horizon_demand} units ({excess_qty} excess units).'
            + (' Stock value missing/unreliable.' if excess_val is None else '')
        ),
    }


def analyze_excess_stock(
    products: list[dict[str, Any]],
    forecast_by_pid: dict[int, dict[str, Any]],
    thresholds: RiskThresholds,
) -> list[dict[str, Any]]:
    """Evaluate excess stock across all products and sort by releasable capital/excess quantity."""
    items: list[dict[str, Any]] = []
    for p in products:
        row = evaluate_excess_stock(p, forecast_by_pid.get(int(p['product_id'])), thresholds)
        if row is not None:
            items.append(row)

    items.sort(
        key=lambda x: (
            -(x['excess_value'] if x['excess_value'] is not None else -1.0),
            -x['excess_quantity'],
            x['product_name'],
        )
    )
    return items
