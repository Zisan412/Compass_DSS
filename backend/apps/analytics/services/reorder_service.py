"""Phase 7 Reorder Point, Safety Stock, Replenishment Quantity & Draft PO Service."""

from __future__ import annotations

import calendar
import csv
from datetime import date as date_type
from decimal import Decimal, InvalidOperation
import io
import json
import math
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone
import numpy as np
import pandas as pd

from apps.accounts.models import Business
from apps.analytics.models import (
    AnalysisRun,
    DemandForecast,
    ReorderRecommendation,
)
from apps.analytics.services.analysis_service import load_analysis_report
from apps.analytics.services.data_loader import AnalyticsInputError, load_business_datasets
from apps.analytics.services.reorder_config import ReorderConfig, round_order_quantity
from apps.analytics.services.risk_service import load_risk_report, run_inventory_risk_analysis
from apps.analytics.services.supplier_service import extract_supplier_profiles
from apps.ingestion.models import UploadBatch

PRIORITY_ORDER = {'CRITICAL': 0, 'HIGH': 1, 'MEDIUM': 2, 'LOW': 3, 'INSUFFICIENT_DATA': 4}


def _round2(val: float) -> float:
    return round(float(val), 2)


def _to_dec(val: Any, places: int = 2) -> Decimal | None:
    if val is None:
        return None
    try:
        d = Decimal(str(val))
        if not d.is_finite():
            return None
        q = Decimal('1.' + '0' * places) if places > 0 else Decimal('1')
        return d.quantize(q)
    except (InvalidOperation, ValueError, TypeError):
        return None


def _reorder_sidecar_path(business_id: int, analysis_id: int) -> Path:
    media_root = Path(getattr(settings, 'MEDIA_ROOT', Path(settings.BASE_DIR) / 'media'))
    return media_root / 'analytics' / f'business_{business_id}' / f'run_{analysis_id}' / 'reorder_report.json'


def _save_reorder_sidecar(business_id: int, analysis_id: int, payload: dict[str, Any]) -> None:
    path = _reorder_sidecar_path(business_id, analysis_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, default=str), encoding='utf-8')


def compute_daily_demand_stats(
    sales_df: pd.DataFrame,
    sales_end_date: date_type | None,
) -> dict[int, dict[str, Any]]:
    """
    Compute exact daily demand sample standard deviation (including zero-sale days after launch)
    for each product from SalesRecord history without allocating full dense calendar matrices.
    """
    if sales_df is None or sales_df.empty:
        return {}

    work = sales_df.copy()
    work['sale_dt'] = pd.to_datetime(work['sale_date'], errors='coerce')
    work['qty_num'] = pd.to_numeric(work['quantity'], errors='coerce').fillna(0.0)
    work = work.dropna(subset=['sale_dt'])
    if work.empty:
        return {}

    daily = (
        work.groupby(['product_id', 'sale_dt'], as_index=False)['qty_num']
        .sum()
    )
    end_dt = sales_end_date or work['sale_dt'].max().date()

    stats: dict[int, dict[str, Any]] = {}
    for pid_raw, grp in daily.groupby('product_id', sort=False):
        pid = int(pid_raw)
        first_dt = grp['sale_dt'].min().date()
        span_days = max(1, (end_dt - first_dt).days + 1)
        active_days = int((grp['qty_num'] > 0).sum())
        vals = grp['qty_num'].to_numpy(dtype=float)
        total_qty = float(np.sum(vals))
        sum_sq = float(np.sum(vals ** 2))
        daily_mean = total_qty / float(span_days)

        if span_days >= 2 and active_days >= 1:
            ss = max(0.0, sum_sq - float(span_days) * (daily_mean ** 2))
            daily_std = math.sqrt(ss / float(span_days - 1))
        else:
            daily_std = None

        stats[pid] = {
            'first_sale_date': first_dt.isoformat(),
            'span_days': span_days,
            'active_days': active_days,
            'daily_mean': round(daily_mean, 4),
            'daily_std': round(daily_std, 4) if daily_std is not None else None,
        }
    return stats


def _resolve_horizon_days(forecast_date_str: str | None) -> tuple[int, str]:
    """Derive exact calendar days of the forecast period instead of blindly assuming 30 days."""
    if forecast_date_str:
        try:
            f_dt = date_type.fromisoformat(forecast_date_str[:10])
            days = calendar.monthrange(f_dt.year, f_dt.month)[1]
            return days, f'{f_dt.strftime("%b %Y")} ({days} days)'
        except ValueError:
            pass
    return 30, 'Fallback horizon (30 days; forecast date unavailable)'


def evaluate_product_reorder(
    product: dict[str, Any],
    forecast: dict[str, Any] | None,
    phase6_stockout: dict[str, Any] | None,
    daily_stats: dict[str, Any] | None,
    supplier_profile: dict[str, Any] | None,
    config: ReorderConfig,
    has_purchase_history: bool,
) -> dict[str, Any]:
    """
    Evaluate Reorder Point, Safety Stock, Target Stock, Recommended Order Quantity,
    Suggested Supplier, and Estimated Purchase Cost for a single SKU cleanly.
    """
    pid = int(product['product_id'])
    unit = product.get('unit') or None
    current_stock_raw = product.get('current_stock')
    fc_status = forecast.get('status') if forecast else 'INSUFFICIENT_DATA'
    predicted_demand = float(forecast.get('predicted_quantity') or 0.0) if forecast else 0.0
    forecast_date_str = forecast.get('forecast_date') if forecast else None
    selected_model = forecast.get('model_name') if forecast else 'Insufficient Data'
    horizon_days, horizon_label = _resolve_horizon_days(forecast_date_str)
    phase6_level = phase6_stockout.get('risk_level') if phase6_stockout else None

    sup_prof = supplier_profile or {}
    suggested_supplier = sup_prof.get('suggested_supplier')
    supplier_source = sup_prof.get('supplier_source') or (
        'No supplier recorded in purchase history' if has_purchase_history else 'No processed purchase batch attached'
    )
    supplier_options = sup_prof.get('supplier_options') or []
    unit_rate = sup_prof.get('estimated_unit_rate')
    rate_source = sup_prof.get('rate_source') or 'UNAVAILABLE'
    rate_date = sup_prof.get('rate_date')

    lead_time_days = int(config.lead_time_days)
    review_period_days = int(config.review_period_days)
    z_score = config.z_score
    service_level = config.canonical_service_level
    lead_time_source = (
        f'Assumed configurable default ({lead_time_days}d; historical purchase_records lack order-to-receipt dates)'
    )

    base = {
        'product_id': pid,
        'product_code': product.get('product_code'),
        'product_name': product['product_name'],
        'category': product.get('category') or 'Uncategorized',
        'unit': unit,
        'current_stock': _round2(float(current_stock_raw)) if current_stock_raw is not None else None,
        'predicted_demand': _round2(predicted_demand) if fc_status == 'FORECASTED' else 0.0,
        'forecast_date': forecast_date_str,
        'forecast_horizon_days': horizon_days,
        'forecast_horizon_label': horizon_label,
        'selected_model': selected_model,
        'forecast_status': fc_status,
        'phase6_risk_level': phase6_level,
        'lead_time_days': lead_time_days,
        'lead_time_source': lead_time_source,
        'review_period_days': review_period_days,
        'service_level': service_level,
        'z_score': z_score,
        'suggested_supplier': suggested_supplier,
        'supplier_display': suggested_supplier or 'Supplier not available',
        'supplier_source': supplier_source,
        'supplier_options': supplier_options,
        'estimated_unit_rate': unit_rate,
        'rate_source': rate_source,
        'rate_date': rate_date,
    }

    # Case 1: Missing stock snapshot -> cannot fabricate stock or recommend order
    if current_stock_raw is None:
        return {
            **base,
            'forecast_daily_demand': round(predicted_demand / horizon_days, 4) if fc_status == 'FORECASTED' else None,
            'daily_demand_std': daily_stats.get('daily_std') if daily_stats else None,
            'lead_time_demand': None,
            'review_period_demand': None,
            'safety_stock': None,
            'safety_stock_method': 'UNAVAILABLE',
            'safety_stock_verified': False,
            'reorder_point': None,
            'target_stock': None,
            'raw_order_quantity': 0.0,
            'suggested_quantity': 0.0,
            'rounding_rule': 'NONE',
            'estimated_cost': None,
            'needs_reorder': False,
            'reconciliation_required': False,
            'priority': 'INSUFFICIENT_DATA',
            'status': 'UNAVAILABLE_MISSING_STOCK',
            'reason': 'Unavailable: missing current stock balance in the selected stock snapshot.',
            'persist_in_reorder_table': False,
        }

    curr_stock = float(current_stock_raw)
    is_negative = curr_stock < 0

    # Case 2: Insufficient Phase 5 forecast -> cannot compute verified ROP/order qty
    if fc_status != 'FORECASTED':
        lim = (forecast.get('limitation') if forecast else None) or 'Insufficient historical sales.'
        extra = f' Negative snapshot stock ({_round2(curr_stock)}) requires reconciliation.' if is_negative else ''
        return {
            **base,
            'forecast_daily_demand': None,
            'daily_demand_std': daily_stats.get('daily_std') if daily_stats else None,
            'lead_time_demand': None,
            'review_period_demand': None,
            'safety_stock': None,
            'safety_stock_method': 'UNAVAILABLE',
            'safety_stock_verified': False,
            'reorder_point': None,
            'target_stock': None,
            'raw_order_quantity': 0.0,
            'suggested_quantity': 0.0,
            'rounding_rule': 'NONE',
            'estimated_cost': None,
            'needs_reorder': False,
            'reconciliation_required': is_negative,
            'priority': 'INSUFFICIENT_DATA',
            'status': 'INSUFFICIENT_FORECAST_DATA',
            'reason': f'Unavailable for replenishment: insufficient Phase 5 forecast history ({lim}).{extra}',
            'persist_in_reorder_table': True,
        }

    # Case 3: Forecasted zero demand (including negative stock with zero demand -> do NOT blindly reorder)
    if predicted_demand <= 0:
        if is_negative:
            return {
                **base,
                'forecast_daily_demand': 0.0,
                'daily_demand_std': daily_stats.get('daily_std') if daily_stats else 0.0,
                'lead_time_demand': 0.0,
                'review_period_demand': 0.0,
                'safety_stock': 0.0,
                'safety_stock_method': 'ZERO_DEMAND',
                'safety_stock_verified': True,
                'reorder_point': 0.0,
                'target_stock': 0.0,
                'raw_order_quantity': 0.0,
                'suggested_quantity': 0.0,
                'rounding_rule': 'NONE',
                'estimated_cost': None,
                'needs_reorder': False,
                'reconciliation_required': True,
                'priority': 'INSUFFICIENT_DATA',
                'status': 'NEGATIVE_STOCK_NO_DEMAND',
                'reason': (
                    f'Negative stock ({_round2(curr_stock)} units) requires physical reconciliation, '
                    f'but forecasted demand is 0 ({selected_model}) — replenishment is NOT recommended.'
                ),
                'persist_in_reorder_table': True,
            }
        return {
            **base,
            'forecast_daily_demand': 0.0,
            'daily_demand_std': daily_stats.get('daily_std') if daily_stats else 0.0,
            'lead_time_demand': 0.0,
            'review_period_demand': 0.0,
            'safety_stock': 0.0,
            'safety_stock_method': 'ZERO_DEMAND',
            'safety_stock_verified': True,
            'reorder_point': 0.0,
            'target_stock': 0.0,
            'raw_order_quantity': 0.0,
            'suggested_quantity': 0.0,
            'rounding_rule': 'NONE',
            'estimated_cost': None,
            'needs_reorder': False,
            'reconciliation_required': False,
            'priority': 'LOW',
            'status': 'SUFFICIENT_ZERO_DEMAND',
            'reason': f'Zero forecasted demand ({selected_model}); replenishment not required.',
            'persist_in_reorder_table': True,
        }

    # Case 4: Negative stock belongs in "Check stock" (reconcile before ordering), NEVER reorder
    if is_negative:
        return {
            **base,
            'forecast_daily_demand': round(predicted_demand / float(horizon_days), 4),
            'daily_demand_std': daily_stats.get('daily_std') if daily_stats else None,
            'lead_time_demand': None,
            'review_period_demand': None,
            'safety_stock': None,
            'safety_stock_method': 'UNAVAILABLE',
            'safety_stock_verified': False,
            'reorder_point': None,
            'target_stock': None,
            'raw_order_quantity': 0.0,
            'suggested_quantity': 0.0,
            'rounding_rule': 'NONE',
            'estimated_cost': None,
            'needs_reorder': False,
            'reconciliation_required': True,
            'priority': 'INSUFFICIENT_DATA',
            'status': 'CHECK_STOCK_NEGATIVE',
            'reason': (
                f'Negative stock ({_round2(curr_stock)} units) requires physical count check '
                f'before placing a purchase order.'
            ),
            'persist_in_reorder_table': True,
        }

    # Case 5: Positive forecasted demand & non-negative snapshot balance -> calculate ROP & Order Quantity
    forecast_daily = predicted_demand / float(horizon_days)
    lead_time_demand = _round2(forecast_daily * lead_time_days)
    review_period_demand = _round2(forecast_daily * review_period_days)

    active_days = int(daily_stats.get('active_days', 0)) if daily_stats else 0
    span_days = int(daily_stats.get('span_days', 0)) if daily_stats else 0
    daily_std = daily_stats.get('daily_std') if daily_stats else None

    if (
        daily_std is not None
        and active_days >= config.min_daily_active_days_for_sigma
        and span_days >= config.min_history_span_days_for_sigma
    ):
        safety_stock = _round2(z_score * float(daily_std) * math.sqrt(lead_time_days))
        ss_method = 'STATISTICAL_Z_SIGMA_SQRT_LT'
        ss_verified = True
    else:
        safety_stock = _round2(config.fallback_safety_fraction * lead_time_demand)
        ss_method = 'ESTIMATED_FALLBACK'
        ss_verified = False

    reorder_point = _round2(lead_time_demand + safety_stock)
    target_stock = _round2(lead_time_demand + review_period_demand + safety_stock)

    needs_reorder = curr_stock <= reorder_point
    effective_on_hand = max(0.0, curr_stock)

    if needs_reorder:
        raw_qty = max(0.0, target_stock - effective_on_hand)
        suggested_qty, rounding_rule = round_order_quantity(raw_qty, unit)
    else:
        raw_qty = 0.0
        suggested_qty, rounding_rule = 0.0, 'NONE'

    # Priority classification combining ROP threshold and Phase 6 risk level
    if not needs_reorder or suggested_qty <= 0:
        priority = 'LOW'
        status_label = 'SUFFICIENT_STOCK'
    elif curr_stock == 0 or phase6_level == 'CRITICAL':
        priority = 'CRITICAL'
        status_label = 'REORDER_REQUIRED'
    elif phase6_level == 'HIGH' or curr_stock <= 0.5 * reorder_point:
        priority = 'HIGH'
        status_label = 'REORDER_REQUIRED'
    else:
        priority = 'MEDIUM'
        status_label = 'REORDER_REQUIRED'

    estimated_cost: float | None = None
    if needs_reorder and suggested_qty > 0 and unit_rate is not None:
        estimated_cost = _round2(suggested_qty * float(unit_rate))

    # Build clear human-readable explanation & transparent assumptions
    ss_note = (
        f'SS {safety_stock} (Z={z_score} @ {service_level:g}%)'
        if ss_verified
        else f'Est. SS {safety_stock} (fallback: limited daily history)'
    )
    if not needs_reorder:
        reason = (
            f'Sufficient stock: {_round2(curr_stock)} units exceeds Reorder Point {reorder_point} '
            f'(LT demand {lead_time_demand} + {ss_note}). Replenishment not required.'
        )
    else:
        sup_bit = f'Suggested supplier: {suggested_supplier}' if suggested_supplier else 'Supplier not available in purchase history'
        cost_bit = f'Est. cost {estimated_cost:,.2f}' if estimated_cost is not None else 'Cost unavailable (no purchase rate)'
        reason = (
            f'Stock ({_round2(curr_stock)}) <= Reorder Point ({reorder_point} = {lead_time_demand} LT + {ss_note}). '
            f'Order {suggested_qty} units to reach {lead_time_days + review_period_days}d target ({target_stock}). '
            f'{sup_bit}; {cost_bit}.'
        )

    return {
        **base,
        'forecast_daily_demand': round(forecast_daily, 4),
        'daily_demand_std': daily_std,
        'lead_time_demand': lead_time_demand,
        'review_period_demand': review_period_demand,
        'safety_stock': safety_stock,
        'safety_stock_method': ss_method,
        'safety_stock_verified': ss_verified,
        'reorder_point': reorder_point,
        'target_stock': target_stock,
        'raw_order_quantity': _round2(raw_qty),
        'suggested_quantity': suggested_qty,
        'rounding_rule': rounding_rule,
        'estimated_cost': estimated_cost,
        'needs_reorder': bool(needs_reorder and suggested_qty > 0),
        'reconciliation_required': is_negative,
        'priority': priority,
        'status': status_label,
        'reason': reason,
        'persist_in_reorder_table': True,
    }


def _compute_reorder_summary(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Mutually exclusive summary counts — zero double-counting across priority buckets."""
    total_evaluated = len(items)
    critical = sum(1 for r in items if r['priority'] == 'CRITICAL')
    high = sum(1 for r in items if r['priority'] == 'HIGH')
    medium = sum(1 for r in items if r['priority'] == 'MEDIUM')
    low = sum(1 for r in items if r['priority'] == 'LOW')
    insufficient = sum(1 for r in items if r['priority'] == 'INSUFFICIENT_DATA')

    reorder_items = [r for r in items if r['needs_reorder']]
    total_qty = _round2(sum(float(r['suggested_quantity']) for r in reorder_items))
    priced_items = [r for r in reorder_items if r['estimated_cost'] is not None]
    unpriced_items = [r for r in reorder_items if r['estimated_cost'] is None]
    total_cost = _round2(sum(float(r['estimated_cost']) for r in priced_items))

    with_supplier = sum(1 for r in reorder_items if r['suggested_supplier'])
    without_supplier = sum(1 for r in reorder_items if not r['suggested_supplier'])

    return {
        'total_products_evaluated': total_evaluated,
        'products_requiring_reorder': len(reorder_items),
        'critical_reorder_products': critical,
        'high_priority_reorder_products': high,
        'medium_priority_reorder_products': medium,
        'sufficient_stock_products': low,
        'insufficient_information_products': insufficient,
        'priority_partition': {
            'CRITICAL': critical,
            'HIGH': high,
            'MEDIUM': medium,
            'LOW': low,
            'INSUFFICIENT_DATA': insufficient,
        },
        'total_recommended_quantity': total_qty,
        'estimated_total_purchase_cost': total_cost,
        'priced_reorder_items_count': len(priced_items),
        'unpriced_reorder_items_count': len(unpriced_items),
        'items_with_supplier_count': with_supplier,
        'items_without_supplier_count': without_supplier,
        'reconciliation_required_count': sum(1 for r in items if r['reconciliation_required']),
        'estimated_safety_stock_count': sum(
            1 for r in reorder_items if r.get('safety_stock_method') == 'ESTIMATED_FALLBACK'
        ),
    }


def build_supplier_draft_orders(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group replenish-needed products by suggested supplier for Draft Purchase Planning."""
    groups: dict[str, list[dict[str, Any]]] = {}
    for item in items:
        if not item['needs_reorder'] or item['suggested_quantity'] <= 0:
            continue
        key = item['suggested_supplier'] or 'Supplier not available'
        groups.setdefault(key, []).append(item)

    result: list[dict[str, Any]] = []
    for sup_name, sup_items in groups.items():
        sup_items_sorted = sorted(
            sup_items,
            key=lambda x: (
                PRIORITY_ORDER.get(x['priority'], 9),
                -(x['estimated_cost'] if x['estimated_cost'] is not None else -1.0),
                x['product_name'],
            ),
        )
        priced = [x for x in sup_items_sorted if x['estimated_cost'] is not None]
        est_total = _round2(sum(float(x['estimated_cost']) for x in priced)) if priced else None
        result.append({
            'supplier_name': sup_name,
            'has_known_supplier': sup_name != 'Supplier not available',
            'is_draft_only': True,
            'status': 'DRAFT_SUGGESTION',
            'item_count': len(sup_items_sorted),
            'total_recommended_quantity': _round2(sum(float(x['suggested_quantity']) for x in sup_items_sorted)),
            'priced_items_count': len(priced),
            'unpriced_items_count': len(sup_items_sorted) - len(priced),
            'estimated_total_cost': est_total,
            'critical_count': sum(1 for x in sup_items_sorted if x['priority'] == 'CRITICAL'),
            'high_count': sum(1 for x in sup_items_sorted if x['priority'] == 'HIGH'),
            'items': [
                {
                    'product_id': x['product_id'],
                    'product_code': x['product_code'],
                    'product_name': x['product_name'],
                    'category': x['category'],
                    'unit': x['unit'],
                    'current_stock': x['current_stock'],
                    'reorder_point': x['reorder_point'],
                    'safety_stock': x['safety_stock'],
                    'suggested_quantity': x['suggested_quantity'],
                    'estimated_unit_rate': x['estimated_unit_rate'],
                    'estimated_cost': x['estimated_cost'],
                    'priority': x['priority'],
                    'reconciliation_required': x['reconciliation_required'],
                }
                for x in sup_items_sorted
            ],
        })

    result.sort(
        key=lambda g: (
            0 if g['has_known_supplier'] else 1,
            -(g['estimated_total_cost'] if g['estimated_total_cost'] is not None else -1.0),
            -g['item_count'],
            g['supplier_name'],
        )
    )
    return result


def generate_reorder_csv(items: list[dict[str, Any]], analysis_id: int, snapshot_date: str | None) -> str:
    """Render draft purchase recommendations cleanly as CSV (explicitly labelled Draft Only)."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        'Draft_Status', 'Analysis_ID', 'Snapshot_Date', 'Priority', 'Suggested_Supplier',
        'Product_Code', 'Product_Name', 'Category', 'Unit',
        'Current_Stock', 'Forecasted_Demand', 'Forecast_Horizon_Days',
        'Lead_Time_Days', 'Review_Period_Days', 'Service_Level_Pct',
        'Safety_Stock', 'Safety_Stock_Method', 'Reorder_Point',
        'Recommended_Order_Qty', 'Estimated_Unit_Rate', 'Estimated_Purchase_Cost', 'Reason',
    ])
    for r in items:
        writer.writerow([
            'DRAFT_SUGGESTION_NO_EXTERNAL_PO',
            analysis_id,
            snapshot_date or '',
            r['priority'],
            r['supplier_display'],
            r.get('product_code') or '',
            r['product_name'],
            r['category'],
            r.get('unit') or '',
            r['current_stock'] if r['current_stock'] is not None else '',
            r['predicted_demand'],
            r['forecast_horizon_days'],
            r['lead_time_days'],
            r['review_period_days'],
            r['service_level'],
            r['safety_stock'] if r['safety_stock'] is not None else '',
            r['safety_stock_method'],
            r['reorder_point'] if r['reorder_point'] is not None else '',
            r['suggested_quantity'],
            r['estimated_unit_rate'] if r['estimated_unit_rate'] is not None else '',
            r['estimated_cost'] if r['estimated_cost'] is not None else '',
            r['reason'],
        ])
    return buf.getvalue()


def run_reorder_recommendations(
    business: Business,
    analysis_id: int | None = None,
    stock_batch_id: int | None = None,
    config: ReorderConfig | None = None,
) -> dict[str, Any]:
    """
    Execute Phase 7 Reorder Point, Safety Stock, Replenishment Quantity, Supplier Suggestion,
    and Estimated Cost calculations reusing Phase 5 & Phase 6 outputs without retraining models.
    """
    active_cfg = config or ReorderConfig()

    run_qs = AnalysisRun.objects.filter(business=business, status='COMPLETED').select_related(
        'sales_batch', 'purchase_batch', 'stock_batch', 'summary'
    )
    if analysis_id is not None:
        run = run_qs.filter(analysis_id=analysis_id).first()
        if run is None:
            raise AnalyticsInputError(
                f'Completed Phase 5 AnalysisRun #{analysis_id} was not found for your business.',
                status_code=404,
            )
    else:
        run = run_qs.order_by('-created_at', '-analysis_id').first()
        if run is None:
            raise AnalyticsInputError(
                'No completed Phase 5 analytics & forecasting run found. Please run Phase 5 Analytics before running Reorder Recommendations.',
                status_code=400,
            )

    if stock_batch_id is not None:
        req_stock = UploadBatch.objects.filter(
            business=business,
            batch_id=stock_batch_id,
            dataset_type=UploadBatch.DatasetType.STOCK,
        ).first()
        if req_stock is None:
            raise AnalyticsInputError(
                f'Stock batch #{stock_batch_id} was not found for your business.',
                status_code=404,
            )
        if req_stock.status != 'PROCESSED':
            raise AnalyticsInputError(
                f'Stock batch #{stock_batch_id} has status "{req_stock.status}". Only PROCESSED batches can be used.',
                status_code=400,
            )
        if run.stock_batch_id is not None and run.stock_batch_id != req_stock.batch_id:
            raise AnalyticsInputError(
                f'AnalysisRun #{run.analysis_id} is paired with Stock batch #{run.stock_batch_id}, not #{req_stock.batch_id}. '
                f'Run Phase 5 Analytics with Stock batch #{req_stock.batch_id} first to ensure alignment.',
                status_code=400,
            )

    phase5_report = load_analysis_report(run)
    summary = phase5_report.get('summary', {})
    products = phase5_report.get('products', [])
    if not products:
        raise AnalyticsInputError(
            f'AnalysisRun #{run.analysis_id} contains no product records to evaluate.',
            status_code=400,
        )

    # Reuse or compute compatible Phase 6 inventory risk results (no duplicate ML)
    risk_report = load_risk_report(run)
    if risk_report is None:
        risk_report = run_inventory_risk_analysis(business, analysis_id=run.analysis_id)
    phase6_by_pid = {
        int(r['product_id']): r
        for r in risk_report.get('stockout_risks', [])
    }

    # Load verified historical Sales & Purchase lines once (bulk queries, zero N+1 loops)
    loaded = load_business_datasets(
        business=business,
        sales_batch_id=run.sales_batch_id,
        purchase_batch_id=run.purchase_batch_id,
        stock_batch_id=run.stock_batch_id,
    )
    sales_end_str = summary.get('sales_end_date')
    stock_snap_str = summary.get('stock_snapshot_date')
    sales_end_dt = date_type.fromisoformat(sales_end_str) if sales_end_str else None
    daily_stats_map = compute_daily_demand_stats(loaded.sales_df, sales_end_dt)
    supplier_map = extract_supplier_profiles(loaded.purchase_df)
    has_purchase_history = not loaded.purchase_df.empty

    unit_by_pid: dict[int, str | None] = {}
    if not loaded.products_df.empty:
        for _, prow in loaded.products_df.iterrows():
            u = prow.get('unit')
            unit_by_pid[int(prow['product_id'])] = str(u).strip() if pd.notna(u) and str(u).strip() else None

    # Reuse Phase 5 DemandForecasts (sidecar + DB fallback)
    db_forecasts = {df.product_id: df for df in DemandForecast.objects.filter(analysis=run)}
    sidecar_forecasts = {
        int(f['product_id']): f
        for f in phase5_report.get('forecasting', {}).get('forecasts', [])
    }
    forecast_by_pid: dict[int, dict[str, Any]] = {}
    for p in products:
        pid = int(p['product_id'])
        if pid in sidecar_forecasts:
            forecast_by_pid[pid] = sidecar_forecasts[pid]
        elif pid in db_forecasts:
            dbf = db_forecasts[pid]
            m_name = dbf.model_name or 'Insufficient Data'
            forecast_by_pid[pid] = {
                'product_id': pid,
                'predicted_quantity': float(dbf.predicted_quantity),
                'model_name': m_name,
                'status': 'INSUFFICIENT_DATA' if m_name == 'Insufficient Data' else 'FORECASTED',
                'forecast_date': dbf.forecast_date.isoformat(),
                'limitation': None,
            }

    # Compatibility warnings (stale snapshot, missing stock, missing purchase batch)
    warnings: list[str] = list(risk_report.get('warnings', []))
    if not has_purchase_history:
        warnings.append(
            'No processed purchase batch is attached; supplier suggestions and estimated unit purchase costs are marked unavailable.'
        )

    items: list[dict[str, Any]] = []
    for p in products:
        pid = int(p['product_id'])
        p_enriched = {**p, 'unit': p.get('unit') or unit_by_pid.get(pid)}
        rec = evaluate_product_reorder(
            product=p_enriched,
            forecast=forecast_by_pid.get(pid),
            phase6_stockout=phase6_by_pid.get(pid),
            daily_stats=daily_stats_map.get(pid),
            supplier_profile=supplier_map.get(pid),
            config=active_cfg,
            has_purchase_history=has_purchase_history,
        )
        items.append(rec)

    items.sort(
        key=lambda x: (
            PRIORITY_ORDER.get(x['priority'], 9),
            -(x['estimated_cost'] if x['estimated_cost'] is not None else -1.0),
            -float(x['suggested_quantity']),
            x['product_name'],
        )
    )

    reorder_summary = _compute_reorder_summary(items)
    supplier_orders = build_supplier_draft_orders(items)
    calculated_at = timezone.now()

    # Atomic PostgreSQL persistence in `reorder_recommendations` (idempotent per analysis_id)
    with transaction.atomic():
        locked_run = AnalysisRun.objects.select_for_update().get(pk=run.analysis_id, business=business)
        ReorderRecommendation.objects.filter(analysis=locked_run).delete()

        db_objs = [
            ReorderRecommendation(
                analysis=locked_run,
                product_id=int(r['product_id']),
                current_stock=_to_dec(r['current_stock'], 2) or Decimal('0.00'),
                predicted_demand=_to_dec(r['predicted_demand'], 2) or Decimal('0.00'),
                safety_stock=_to_dec(r.get('safety_stock'), 2),
                reorder_point=_to_dec(r.get('reorder_point'), 2),
                suggested_quantity=_to_dec(r['suggested_quantity'], 2) or Decimal('0.00'),
                estimated_cost=_to_dec(r.get('estimated_cost'), 2),
                priority=str(r['priority'])[:20],
                reason=r.get('reason'),
            )
            for r in items
            if r.get('persist_in_reorder_table')
        ]
        if db_objs:
            ReorderRecommendation.objects.bulk_create(db_objs, batch_size=2000)

    payload: dict[str, Any] = {
        'has_reorder_analysis': True,
        'is_draft_only': True,
        'analysis_id': run.analysis_id,
        'calculated_at': calculated_at.isoformat(),
        'snapshot_date': stock_snap_str,
        'batches': phase5_report.get('batches', {}),
        'warnings': warnings,
        'config': active_cfg.to_dict(),
        'assumptions': {
            'lead_time_source': 'ASSUMED_CONFIGURED',
            'lead_time_note': (
                f'Historical purchase_records store purchase/invoice dates without order-to-receipt pairs; '
                f'using configured {active_cfg.lead_time_days}-day lead time and {active_cfg.review_period_days}-day review cycle.'
            ),
            'safety_stock_formula': 'Z * Daily Demand Std Dev * sqrt(Lead Time Days)',
            'reorder_point_formula': 'Forecast Daily Demand * Lead Time Days + Safety Stock',
            'order_quantity_formula': 'MAX(0, Forecast Demand During (Lead Time + Review Period) + Safety Stock - MAX(0, Current Stock))',
            'draft_po_notice': 'Draft suggestions only — no external purchase orders are placed automatically.',
        },
        'summary': reorder_summary,
        'recommendations': items,
        'supplier_orders': supplier_orders,
        'product_reorder_map': {str(r['product_id']): r for r in items},
        'persisted_count': len(db_objs),
    }
    _save_reorder_sidecar(business.business_id, run.analysis_id, payload)
    return payload


def load_reorder_report(run: AnalysisRun) -> dict[str, Any] | None:
    """Load cached reorder_report.json sidecar, or reconstruct cleanly from PostgreSQL if DB rows exist."""
    sidecar = _reorder_sidecar_path(run.business_id, run.analysis_id)
    if sidecar.exists():
        try:
            return json.loads(sidecar.read_text(encoding='utf-8'))
        except Exception:
            pass

    if not ReorderRecommendation.objects.filter(analysis=run).exists():
        return None
    return run_reorder_recommendations(run.business, analysis_id=run.analysis_id)
