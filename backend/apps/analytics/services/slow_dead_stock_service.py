"""Slow-Moving and Dead Stock Analysis service adhering strictly to stock/history rules."""

from __future__ import annotations

from datetime import date as date_type
from typing import Any

from apps.analytics.services.risk_config import RiskThresholds


def _round2(val: float) -> float:
    return round(float(val), 2)


def analyze_slow_dead_stock(
    products: list[dict[str, Any]],
    as_of_date: date_type,
    business_history_days: int,
    thresholds: RiskThresholds,
) -> dict[str, Any]:
    """
    Classify products holding positive stock into:
    - DEAD_STOCK: positive stock + zero sales over >= dead_stock_lookback_days (with sufficient history)
    - SLOW_MOVING: positive stock + active sales with low frequency or prolonged days without sale
    - NO_SALES_INSUFFICIENT_HISTORY: positive stock + zero sales when dataset history < lookback window
    Products with zero or negative stock or missing stock info are never classified as dead stock.
    """
    slow_items: list[dict[str, Any]] = []
    dead_items: list[dict[str, Any]] = []
    no_sales_insufficient_history: list[dict[str, Any]] = []

    for p in products:
        current_stock = p.get('current_stock')
        if current_stock is None or float(current_stock) <= 0:
            # Zero stock or negative stock must NOT be classified as slow/dead inventory on hand
            continue

        curr_qty = _round2(float(current_stock))
        raw_val = p.get('stock_value')
        stock_val = _round2(float(raw_val)) if raw_val is not None else None
        sales_qty = float(p.get('sales_quantity') or 0.0)
        movement = p.get('movement_class') or 'NON_MOVING'
        last_sale_str = p.get('last_sale_date')
        first_sale_str = p.get('first_sale_date')
        sales_freq = float(p.get('sales_frequency_pct') or 0.0)
        avg_monthly = float(p.get('avg_monthly_demand') or 0.0)

        last_sale_dt = date_type.fromisoformat(last_sale_str) if last_sale_str else None
        first_sale_dt = date_type.fromisoformat(first_sale_str) if first_sale_str else None
        days_without_sale = max(0, (as_of_date - last_sale_dt).days) if last_sale_dt else None
        age_since_first_sale = max(0, (as_of_date - first_sale_dt).days) if first_sale_dt else None

        base = {
            'product_id': int(p['product_id']),
            'product_code': p.get('product_code'),
            'product_name': p['product_name'],
            'category': p.get('category') or 'Uncategorized',
            'current_stock': curr_qty,
            'stock_value': stock_val,
            'last_sale_date': last_sale_str,
            'days_without_sale': days_without_sale,
            'sales_quantity': _round2(sales_qty),
            'avg_monthly_demand': _round2(avg_monthly),
            'sales_frequency_pct': sales_freq,
            'movement_class': movement,
        }

        # Case A: Zero sales throughout the entire available dataset
        if sales_qty <= 0 or last_sale_dt is None:
            if business_history_days >= thresholds.dead_stock_lookback_days:
                dead_items.append({
                    **base,
                    'status': 'DEAD_STOCK',
                    'reason': (
                        f'Zero sales recorded across the entire {business_history_days}-day sales history '
                        f'(>= {thresholds.dead_stock_lookback_days}d lookback) with {curr_qty} units on hand.'
                    ),
                })
            else:
                no_sales_insufficient_history.append({
                    **base,
                    'status': 'NO_SALES_INSUFFICIENT_HISTORY',
                    'reason': (
                        f'Zero sales recorded, but available sales history spans only {business_history_days} days '
                        f'(< {thresholds.dead_stock_lookback_days}-day lookback required to confirm dead stock).'
                    ),
                })
            continue

        # Case B: Has prior sales, no sale within lookback window (>= 180 days) -> DEAD_STOCK
        if days_without_sale is not None and days_without_sale >= thresholds.dead_stock_lookback_days:
            dead_items.append({
                **base,
                'status': 'DEAD_STOCK',
                'reason': (
                    f'No sales for {days_without_sale} days (last sale {last_sale_str}) '
                    f'while holding {curr_qty} positive units on hand.'
                ),
            })
            continue

        # Case C: Recent sales exist, check Slow-Moving criteria without falsely flagging brand-new launches
        is_recent_slow_gap = (
            days_without_sale is not None
            and days_without_sale >= thresholds.slow_moving_days_without_sale
        )
        is_established_low_freq = (
            movement == 'SLOW_MOVING'
            and age_since_first_sale is not None
            and age_since_first_sale >= 120
        )

        if is_recent_slow_gap or is_established_low_freq:
            reasons: list[str] = []
            if is_recent_slow_gap:
                reasons.append(f'{days_without_sale} days since last sale ({last_sale_str})')
            if movement == 'SLOW_MOVING':
                reasons.append(f'low sales frequency ({sales_freq:g}% of active months)')
            slow_items.append({
                **base,
                'status': 'SLOW_MOVING',
                'reason': (
                    f'Slow-moving inventory ({"; ".join(reasons)}) with {curr_qty} units on hand '
                    f'(avg {avg_monthly:.2f}/mo).'
                ),
            })

    slow_items.sort(
        key=lambda x: (
            -(x['stock_value'] if x['stock_value'] is not None else -1.0),
            -(x['days_without_sale'] if x['days_without_sale'] is not None else 0),
            x['product_name'],
        )
    )
    dead_items.sort(
        key=lambda x: (
            -(x['stock_value'] if x['stock_value'] is not None else -1.0),
            -(x['days_without_sale'] if x['days_without_sale'] is not None else 99999),
            x['product_name'],
        )
    )

    return {
        'slow_moving': slow_items,
        'dead_stock': dead_items,
        'no_sales_insufficient_history': no_sales_insufficient_history,
        'all_persistable': dead_items + slow_items,
    }
