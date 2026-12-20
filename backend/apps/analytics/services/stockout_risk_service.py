"""Stockout Risk Analysis service using PostgreSQL stock snapshots and Phase 5 DemandForecasts."""

from __future__ import annotations

from datetime import date as date_type, timedelta
from typing import Any

from apps.analytics.services.risk_config import RiskThresholds


def _round2(val: float) -> float:
    return round(float(val), 2)


def evaluate_stockout_risk(
    product: dict[str, Any],
    forecast: dict[str, Any] | None,
    as_of_date: date_type,
    thresholds: RiskThresholds,
) -> dict[str, Any]:
    """
    Compute stockout risk for a single product using actual snapshot stock and Phase 5
    selected-model DemandForecast (monthly horizon = 30 days). Never invents stock or
    marks insufficient-history products as LOW risk.
    """
    pid = int(product['product_id'])
    current_stock = product.get('current_stock')
    stock_value = product.get('stock_value')
    fc_status = forecast.get('status') if forecast else 'INSUFFICIENT_DATA'
    predicted_demand = float(forecast.get('predicted_quantity') or 0.0) if forecast else 0.0
    selected_model = forecast.get('model_name') if forecast else 'Insufficient Data'

    has_reliable_forecast = fc_status == 'FORECASTED'
    avg_daily_demand = round(predicted_demand / 30.0, 4) if has_reliable_forecast and predicted_demand > 0 else 0.0

    # 1. Missing stock snapshot row -> cannot calculate stockout cover
    if current_stock is None:
        return {
            'product_id': pid,
            'product_code': product.get('product_code'),
            'product_name': product['product_name'],
            'category': product.get('category') or 'Uncategorized',
            'current_stock': None,
            'stock_value': None,
            'predicted_demand': _round2(predicted_demand) if has_reliable_forecast else 0.0,
            'avg_daily_demand': _round2(avg_daily_demand) if avg_daily_demand > 0 else None,
            'days_until_stockout': None,
            'expected_stockout_date': None,
            'risk_level': 'MISSING_STOCK',
            'is_negative_stock': False,
            'is_zero_stock': False,
            'has_missing_stock': True,
            'selected_model': selected_model,
            'forecast_status': fc_status,
            'reason': 'Missing current stock information in the selected stock snapshot.',
            'persist_in_stockout_table': False,
        }

    curr_qty = float(current_stock)

    # 2. Negative stock -> critical inventory/data reconciliation issue; never compute normal cover
    if curr_qty < 0:
        return {
            'product_id': pid,
            'product_code': product.get('product_code'),
            'product_name': product['product_name'],
            'category': product.get('category') or 'Uncategorized',
            'current_stock': _round2(curr_qty),
            'stock_value': _round2(stock_value) if stock_value is not None else None,
            'predicted_demand': _round2(predicted_demand) if has_reliable_forecast else 0.0,
            'avg_daily_demand': _round2(avg_daily_demand) if avg_daily_demand > 0 else None,
            'days_until_stockout': None,
            'expected_stockout_date': None,
            'risk_level': 'CRITICAL',
            'is_negative_stock': True,
            'is_zero_stock': False,
            'has_missing_stock': False,
            'selected_model': selected_model,
            'forecast_status': fc_status,
            'reason': (
                f'Critical inventory issue: negative stock balance ({_round2(curr_qty)} units) in snapshot; '
                f'normal stock cover is undefined until inventory is reconciled.'
            ),
            'persist_in_stockout_table': True,
        }

    # 3. Insufficient Phase 5 forecast history -> never falsely label LOW risk
    if not has_reliable_forecast:
        zero_flag = curr_qty == 0
        limitation = (forecast.get('limitation') if forecast else None) or 'Insufficient historical sales data.'
        return {
            'product_id': pid,
            'product_code': product.get('product_code'),
            'product_name': product['product_name'],
            'category': product.get('category') or 'Uncategorized',
            'current_stock': _round2(curr_qty),
            'stock_value': _round2(stock_value) if stock_value is not None else None,
            'predicted_demand': 0.0,
            'avg_daily_demand': None,
            'days_until_stockout': None,
            'expected_stockout_date': None,
            'risk_level': 'INSUFFICIENT_DATA',
            'is_negative_stock': False,
            'is_zero_stock': zero_flag,
            'has_missing_stock': False,
            'selected_model': selected_model,
            'forecast_status': fc_status,
            'reason': f'Insufficient forecast history ({limitation}) — cannot score stockout cover reliably.',
            'persist_in_stockout_table': True,
        }

    # 4. Zero forecasted demand -> never divide by zero or invent a stockout date
    if predicted_demand <= 0 or avg_daily_demand <= 0:
        zero_flag = curr_qty == 0
        return {
            'product_id': pid,
            'product_code': product.get('product_code'),
            'product_name': product['product_name'],
            'category': product.get('category') or 'Uncategorized',
            'current_stock': _round2(curr_qty),
            'stock_value': _round2(stock_value) if stock_value is not None else None,
            'predicted_demand': 0.0,
            'avg_daily_demand': 0.0,
            'days_until_stockout': None,
            'expected_stockout_date': None,
            'risk_level': 'ZERO_DEMAND',
            'is_negative_stock': False,
            'is_zero_stock': zero_flag,
            'has_missing_stock': False,
            'selected_model': selected_model,
            'forecast_status': fc_status,
            'reason': (
                f'Zero forecasted demand ({selected_model}); '
                + ('currently out of stock (0 units).' if zero_flag else f'{_round2(curr_qty)} units on hand.')
            ),
            'persist_in_stockout_table': True,
        }

    # 5. Zero stock with positive forecasted demand -> CRITICAL stockout risk
    if curr_qty == 0:
        return {
            'product_id': pid,
            'product_code': product.get('product_code'),
            'product_name': product['product_name'],
            'category': product.get('category') or 'Uncategorized',
            'current_stock': 0.0,
            'stock_value': _round2(stock_value) if stock_value is not None else None,
            'predicted_demand': _round2(predicted_demand),
            'avg_daily_demand': _round2(avg_daily_demand),
            'days_until_stockout': 0.0,
            'expected_stockout_date': as_of_date.isoformat(),
            'risk_level': 'CRITICAL',
            'is_negative_stock': False,
            'is_zero_stock': True,
            'has_missing_stock': False,
            'selected_model': selected_model,
            'forecast_status': fc_status,
            'reason': (
                f'Out of stock (0 units) with forecasted demand of {_round2(predicted_demand)} units/month '
                f'({selected_model}).'
            ),
            'persist_in_stockout_table': True,
        }

    # 6. Positive stock & positive forecasted demand -> compute cover days
    cover_days = _round2(curr_qty / avg_daily_demand)
    safe_offset = min(int(round(cover_days)), 3650)
    expected_dt = (as_of_date + timedelta(days=safe_offset)).isoformat() if cover_days <= 3650 else None

    if cover_days <= thresholds.critical_days:
        level = 'CRITICAL'
        reason = (
            f'Only {cover_days} days of cover ({_round2(curr_qty)} units vs {_round2(avg_daily_demand)} units/day); '
            f'below {thresholds.critical_days:g}-day critical threshold.'
        )
    elif cover_days <= thresholds.high_days:
        level = 'HIGH'
        reason = (
            f'{cover_days} days of cover ({_round2(curr_qty)} units vs {_round2(avg_daily_demand)} units/day); '
            f'within {thresholds.critical_days:g}–{thresholds.high_days:g}-day high-risk window.'
        )
    elif cover_days <= thresholds.medium_days:
        level = 'MEDIUM'
        reason = (
            f'{cover_days} days of cover ({_round2(curr_qty)} units vs {_round2(avg_daily_demand)} units/day); '
            f'within {thresholds.high_days:g}–{thresholds.medium_days:g}-day medium-risk window.'
        )
    else:
        level = 'LOW'
        reason = (
            f'{cover_days} days of cover ({_round2(curr_qty)} units vs {_round2(avg_daily_demand)} units/day); '
            f'exceeds {thresholds.medium_days:g}-day threshold.'
        )

    return {
        'product_id': pid,
        'product_code': product.get('product_code'),
        'product_name': product['product_name'],
        'category': product.get('category') or 'Uncategorized',
        'current_stock': _round2(curr_qty),
        'stock_value': _round2(stock_value) if stock_value is not None else None,
        'predicted_demand': _round2(predicted_demand),
        'avg_daily_demand': _round2(avg_daily_demand),
        'days_until_stockout': cover_days,
        'expected_stockout_date': expected_dt,
        'risk_level': level,
        'is_negative_stock': False,
        'is_zero_stock': False,
        'has_missing_stock': False,
        'selected_model': selected_model,
        'forecast_status': fc_status,
        'reason': reason,
        'persist_in_stockout_table': True,
    }


def analyze_stockout_risks(
    products: list[dict[str, Any]],
    forecast_by_pid: dict[int, dict[str, Any]],
    as_of_date: date_type,
    thresholds: RiskThresholds,
) -> list[dict[str, Any]]:
    """Evaluate stockout risk across every catalog product and order by urgency."""
    severity_rank = {
        'CRITICAL': 1,
        'HIGH': 2,
        'MEDIUM': 3,
        'LOW': 4,
        'MISSING_STOCK': 5,
        'INSUFFICIENT_DATA': 6,
        'ZERO_DEMAND': 7,
    }
    results = [
        evaluate_stockout_risk(p, forecast_by_pid.get(int(p['product_id'])), as_of_date, thresholds)
        for p in products
    ]
    results.sort(
        key=lambda r: (
            severity_rank.get(r['risk_level'], 99),
            0 if r['is_negative_stock'] else 1,
            r['days_until_stockout'] if r['days_until_stockout'] is not None else 999999.0,
            -(r['predicted_demand'] or 0.0),
            r['product_name'],
        )
    )
    return results
