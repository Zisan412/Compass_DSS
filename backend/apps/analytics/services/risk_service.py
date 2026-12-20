"""Phase 6 Inventory Risk Analysis orchestration, compatibility checks, and PostgreSQL persistence."""

from __future__ import annotations

from datetime import date as date_type
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import Business
from apps.analytics.models import (
    AnalysisRun,
    DemandForecast,
    ExcessStock,
    SlowDeadStock,
    StockoutRisk,
)
from apps.analytics.services.analysis_service import load_analysis_report
from apps.analytics.services.data_loader import AnalyticsInputError
from apps.analytics.services.excess_stock_service import analyze_excess_stock
from apps.analytics.services.risk_config import RiskThresholds
from apps.analytics.services.slow_dead_stock_service import analyze_slow_dead_stock
from apps.analytics.services.stockout_risk_service import analyze_stockout_risks
from apps.ingestion.models import UploadBatch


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


def _risk_sidecar_path(business_id: int, analysis_id: int) -> Path:
    media_root = Path(getattr(settings, 'MEDIA_ROOT', Path(settings.BASE_DIR) / 'media'))
    return media_root / 'analytics' / f'business_{business_id}' / f'run_{analysis_id}' / 'risk_report.json'


def _save_risk_sidecar(business_id: int, analysis_id: int, payload: dict[str, Any]) -> None:
    path = _risk_sidecar_path(business_id, analysis_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, default=str), encoding='utf-8')


def has_persisted_risk_results(run: AnalysisRun) -> bool:
    return (
        StockoutRisk.objects.filter(analysis=run).exists()
        or ExcessStock.objects.filter(analysis=run).exists()
        or SlowDeadStock.objects.filter(analysis=run).exists()
        or _risk_sidecar_path(run.business_id, run.analysis_id).exists()
    )


def _compute_risk_summary(
    stockout_rows: list[dict[str, Any]],
    excess_rows: list[dict[str, Any]],
    slow_dead_data: dict[str, Any],
    snapshot_date_str: str | None,
) -> dict[str, Any]:
    """
    Build mutually exclusive primary risk partition summing strictly to total_products,
    plus explicitly labelled overlapping inventory diagnostic counts.
    """
    total_products = len(stockout_rows)
    missing_stock_count = sum(1 for r in stockout_rows if r['risk_level'] == 'MISSING_STOCK')
    negative_stock_count = sum(1 for r in stockout_rows if r['is_negative_stock'])
    critical_stockout_only = sum(
        1 for r in stockout_rows if r['risk_level'] == 'CRITICAL' and not r['is_negative_stock']
    )
    high_risk_count = sum(1 for r in stockout_rows if r['risk_level'] == 'HIGH')
    medium_risk_count = sum(1 for r in stockout_rows if r['risk_level'] == 'MEDIUM')
    low_risk_count = sum(1 for r in stockout_rows if r['risk_level'] == 'LOW')
    insufficient_data_count = sum(1 for r in stockout_rows if r['risk_level'] == 'INSUFFICIENT_DATA')
    zero_demand_count = sum(1 for r in stockout_rows if r['risk_level'] == 'ZERO_DEMAND')

    zero_stock_count = sum(1 for r in stockout_rows if r['is_zero_stock'])

    slow_rows = slow_dead_data['slow_moving']
    dead_rows = slow_dead_data['dead_stock']
    no_sales_insuff_rows = slow_dead_data['no_sales_insufficient_history']

    reliable_excess_vals = [float(x['excess_value']) for x in excess_rows if x.get('excess_value') is not None]
    reliable_slow_vals = [float(x['stock_value']) for x in slow_rows if x.get('stock_value') is not None]
    reliable_dead_vals = [float(x['stock_value']) for x in dead_rows if x.get('stock_value') is not None]

    return {
        'total_products_analysed': total_products,
        'snapshot_date': snapshot_date_str,
        # Mutually exclusive primary classification partition (sums strictly to total_products_analysed)
        'primary_risk_partition': {
            'critical_stockout_products': critical_stockout_only,
            'negative_stock_critical_products': negative_stock_count,
            'high_risk_products': high_risk_count,
            'medium_risk_products': medium_risk_count,
            'low_risk_products': low_risk_count,
            'insufficient_data_products': insufficient_data_count,
            'zero_demand_products': zero_demand_count,
            'missing_stock_products': missing_stock_count,
        },
        # Clear UI / summary counts (note critical_total combines zero/cover critical + negative stock issues)
        'critical_stockout_products': critical_stockout_only + negative_stock_count,
        'critical_cover_or_zero_products': critical_stockout_only,
        'high_risk_products': high_risk_count,
        'medium_risk_products': medium_risk_count,
        'low_risk_products': low_risk_count,
        'negative_stock_products': negative_stock_count,
        'zero_stock_products': zero_stock_count,
        'missing_stock_products': missing_stock_count,
        'insufficient_data_products': insufficient_data_count,
        'zero_demand_products': zero_demand_count,
        # Explicitly labelled overlapping diagnostic categories
        'overlapping_diagnostics': {
            'excess_stock_products': len(excess_rows),
            'total_excess_quantity': round(sum(float(x['excess_quantity']) for x in excess_rows), 2),
            'total_excess_value': round(sum(reliable_excess_vals), 2),
            'excess_missing_value_count': sum(1 for x in excess_rows if x.get('excess_value') is None),
            'slow_moving_products': len(slow_rows),
            'slow_moving_stock_value': round(sum(reliable_slow_vals), 2),
            'dead_stock_products': len(dead_rows),
            'dead_stock_value': round(sum(reliable_dead_vals), 2),
            'no_sales_insufficient_history_products': len(no_sales_insuff_rows),
        },
        'excess_stock_products': len(excess_rows),
        'slow_moving_products': len(slow_rows),
        'dead_stock_products': len(dead_rows),
    }


def _build_unified_product_risks(
    products: list[dict[str, Any]],
    stockout_rows: list[dict[str, Any]],
    excess_rows: list[dict[str, Any]],
    slow_dead_data: dict[str, Any],
) -> dict[int, dict[str, Any]]:
    so_map = {int(r['product_id']): r for r in stockout_rows}
    ex_map = {int(r['product_id']): r for r in excess_rows}
    sd_map: dict[int, dict[str, Any]] = {}
    for item in slow_dead_data['all_persistable'] + slow_dead_data['no_sales_insufficient_history']:
        sd_map[int(item['product_id'])] = item

    unified: dict[int, dict[str, Any]] = {}
    for p in products:
        pid = int(p['product_id'])
        unified[pid] = {
            'product_id': pid,
            'product_code': p.get('product_code'),
            'product_name': p['product_name'],
            'category': p.get('category') or 'Uncategorized',
            'current_stock': p.get('current_stock'),
            'stock_value': p.get('stock_value'),
            'stock_date': p.get('stock_date'),
            'sales_quantity': p.get('sales_quantity'),
            'avg_monthly_demand': p.get('avg_monthly_demand'),
            'last_sale_date': p.get('last_sale_date'),
            'movement_class': p.get('movement_class'),
            'stockout_risk': so_map.get(pid),
            'excess_stock': ex_map.get(pid),
            'slow_dead_status': sd_map.get(pid),
        }
    return unified


def run_inventory_risk_analysis(
    business: Business,
    analysis_id: int | None = None,
    stock_batch_id: int | None = None,
    thresholds: RiskThresholds | None = None,
) -> dict[str, Any]:
    """
    Execute Phase 6 Inventory Risk Analysis reusing a compatible completed Phase 5 AnalysisRun
    and its DemandForecast outputs without retraining models or duplicating DB rows.
    """
    active_thresholds = thresholds or RiskThresholds()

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
                'No completed Phase 5 analytics & forecasting run found. Please run Phase 5 Analytics before running Inventory Risk Analysis.',
                status_code=400,
            )

    # Validate batch ownership & prevent silently mixing mismatched stock batches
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
                f'Run Phase 5 Analytics with Stock batch #{req_stock.batch_id} first to ensure forecast and stock alignment.',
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

    # Reuse Phase 5 DemandForecasts (from DB + sidecar metadata) — never retrain models here
    db_forecasts = {
        df.product_id: df
        for df in DemandForecast.objects.filter(analysis=run)
    }
    sidecar_forecasts = {
        int(f['product_id']): f
        for f in phase5_report.get('forecasting', {}).get('forecasts', [])
    }
    forecast_by_pid: dict[int, dict[str, Any]] = {}
    for p in products:
        pid = int(p['product_id'])
        sf = sidecar_forecasts.get(pid)
        dbf = db_forecasts.get(pid)
        if sf is not None:
            forecast_by_pid[pid] = sf
        elif dbf is not None:
            m_name = dbf.model_name or 'Insufficient Data'
            forecast_by_pid[pid] = {
                'product_id': pid,
                'predicted_quantity': float(dbf.predicted_quantity),
                'model_name': m_name,
                'status': 'INSUFFICIENT_DATA' if m_name == 'Insufficient Data' else 'FORECASTED',
                'forecast_date': dbf.forecast_date.isoformat(),
                'limitation': None,
            }

    warnings: list[str] = list(phase5_report.get('warnings', []))
    sales_start_str = summary.get('sales_start_date')
    sales_end_str = summary.get('sales_end_date')
    stock_snap_str = summary.get('stock_snapshot_date')

    if not stock_snap_str:
        warnings.append(
            'No stock snapshot is attached to this analysis run; all products are marked MISSING_STOCK without cover estimates.'
        )

    if sales_end_str and stock_snap_str:
        s_end_dt = date_type.fromisoformat(sales_end_str)
        st_dt = date_type.fromisoformat(stock_snap_str)
        gap_days = abs((st_dt - s_end_dt).days)
        if gap_days > active_thresholds.stale_snapshot_gap_days:
            stale_msg = (
                f'Stock snapshot ({stock_snap_str}) and sales end date ({sales_end_str}) are {gap_days} days apart '
                f'(> {active_thresholds.stale_snapshot_gap_days}d threshold); days-since-sale and stockout cover should be interpreted cautiously.'
            )
            if stale_msg not in warnings:
                warnings.append(stale_msg)

    if stock_snap_str:
        as_of_date = date_type.fromisoformat(stock_snap_str)
    elif sales_end_str:
        as_of_date = date_type.fromisoformat(sales_end_str)
    else:
        as_of_date = timezone.localdate()

    if sales_start_str and sales_end_str:
        business_history_days = max(
            1,
            (date_type.fromisoformat(sales_end_str) - date_type.fromisoformat(sales_start_str)).days + 1,
        )
    else:
        business_history_days = 0

    stockout_rows = analyze_stockout_risks(products, forecast_by_pid, as_of_date, active_thresholds)
    excess_rows = analyze_excess_stock(products, forecast_by_pid, active_thresholds)
    slow_dead_data = analyze_slow_dead_stock(products, as_of_date, business_history_days, active_thresholds)

    risk_summary = _compute_risk_summary(stockout_rows, excess_rows, slow_dead_data, stock_snap_str)
    unified_by_pid = _build_unified_product_risks(products, stockout_rows, excess_rows, slow_dead_data)

    detected_at = timezone.now()

    # Atomic PostgreSQL replacement per analysis_id (idempotent rerun, zero duplicate rows)
    with transaction.atomic():
        locked_run = AnalysisRun.objects.select_for_update().get(pk=run.analysis_id, business=business)

        StockoutRisk.objects.filter(analysis=locked_run).delete()
        ExcessStock.objects.filter(analysis=locked_run).delete()
        SlowDeadStock.objects.filter(analysis=locked_run).delete()

        so_objs = [
            StockoutRisk(
                analysis=locked_run,
                product_id=int(r['product_id']),
                current_stock=_to_dec(r['current_stock'], 2) or Decimal('0.00'),
                predicted_demand=_to_dec(r['predicted_demand'], 2) or Decimal('0.00'),
                risk_level=str(r['risk_level'])[:20],
                days_until_stockout=_to_dec(r.get('days_until_stockout'), 2),
                recommendation=r.get('reason'),
            )
            for r in stockout_rows
            if r.get('persist_in_stockout_table')
        ]
        if so_objs:
            StockoutRisk.objects.bulk_create(so_objs, batch_size=2000)

        ex_objs = [
            ExcessStock(
                analysis=locked_run,
                product_id=int(x['product_id']),
                current_stock=_to_dec(x['current_stock'], 2) or Decimal('0.00'),
                predicted_demand=_to_dec(x.get('predicted_demand'), 2),
                excess_quantity=_to_dec(x['excess_quantity'], 2) or Decimal('0.00'),
                excess_value=_to_dec(x.get('excess_value'), 2),
            )
            for x in excess_rows
        ]
        if ex_objs:
            ExcessStock.objects.bulk_create(ex_objs, batch_size=2000)

        sd_objs = [
            SlowDeadStock(
                analysis=locked_run,
                product_id=int(s['product_id']),
                last_sale_date=date_type.fromisoformat(s['last_sale_date']) if s.get('last_sale_date') else None,
                days_without_sale=s.get('days_without_sale'),
                current_stock=_to_dec(s['current_stock'], 2) or Decimal('0.00'),
                stock_value=_to_dec(s.get('stock_value'), 2),
                status=str(s['status'])[:20],
            )
            for s in slow_dead_data['all_persistable']
        ]
        if sd_objs:
            SlowDeadStock.objects.bulk_create(sd_objs, batch_size=2000)

    payload: dict[str, Any] = {
        'has_risk_analysis': True,
        'analysis_id': run.analysis_id,
        'detected_at': detected_at.isoformat(),
        'as_of_date': as_of_date.isoformat(),
        'business_history_days': business_history_days,
        'batches': phase5_report.get('batches', {}),
        'warnings': warnings,
        'thresholds': active_thresholds.to_dict(),
        'summary': risk_summary,
        'stockout_risks': stockout_rows,
        'excess_stock': excess_rows,
        'slow_moving': slow_dead_data['slow_moving'],
        'dead_stock': slow_dead_data['dead_stock'],
        'no_sales_insufficient_history': slow_dead_data['no_sales_insufficient_history'],
        'product_risk_map': {str(k): v for k, v in unified_by_pid.items()},
        'persisted_counts': {
            'stockout_risks': len(so_objs),
            'excess_stock': len(ex_objs),
            'slow_dead_stock': len(sd_objs),
        },
    }
    _save_risk_sidecar(business.business_id, run.analysis_id, payload)
    return payload


def load_risk_report(run: AnalysisRun) -> dict[str, Any] | None:
    """Load cached risk_report.json sidecar, or reconstruct cleanly from PostgreSQL if DB rows exist."""
    sidecar = _risk_sidecar_path(run.business_id, run.analysis_id)
    if sidecar.exists():
        try:
            return json.loads(sidecar.read_text(encoding='utf-8'))
        except Exception:
            pass

    has_db = (
        StockoutRisk.objects.filter(analysis=run).exists()
        or ExcessStock.objects.filter(analysis=run).exists()
        or SlowDeadStock.objects.filter(analysis=run).exists()
    )
    if not has_db:
        return None

    # Reconstruct deterministically using persisted Phase 5 run + DB records
    return run_inventory_risk_analysis(run.business, analysis_id=run.analysis_id)
