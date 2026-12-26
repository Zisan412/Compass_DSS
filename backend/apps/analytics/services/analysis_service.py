"""Orchestration service for Phase 5 analytics execution, DB persistence, and query retrieval."""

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
from apps.analytics.models import AnalysisRun, AnalyticsSummary, DemandForecast, ModelMetric
from apps.analytics.services.analytics_engine import compute_business_analytics
from apps.analytics.services.data_loader import AnalyticsInputError, load_business_datasets
from apps.analytics.services.forecasting_engine import run_demand_forecasting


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


def _report_sidecar_path(business_id: int, analysis_id: int) -> Path:
    media_root = Path(getattr(settings, 'MEDIA_ROOT', Path(settings.BASE_DIR) / 'media'))
    return media_root / 'analytics' / f'business_{business_id}' / f'run_{analysis_id}' / 'report.json'


def _save_report_sidecar(business_id: int, analysis_id: int, payload: dict[str, Any]) -> None:
    path = _report_sidecar_path(business_id, analysis_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, default=str), encoding='utf-8')


def load_analysis_report(analysis: AnalysisRun) -> dict[str, Any]:
    """Load cached analysis report JSON sidecar, or reconstruct cleanly from PostgreSQL if missing."""
    sidecar = _report_sidecar_path(analysis.business_id, analysis.analysis_id)
    if sidecar.exists():
        try:
            return json.loads(sidecar.read_text(encoding='utf-8'))
        except Exception:
            pass

    # Reconstruct from persisted batches & DB records cleanly
    loaded = load_business_datasets(
        analysis.business,
        sales_batch_id=analysis.sales_batch_id,
        purchase_batch_id=analysis.purchase_batch_id,
        stock_batch_id=analysis.stock_batch_id,
    )
    analytics_data = compute_business_analytics(loaded)
    forecast_rows = list(
        DemandForecast.objects.filter(analysis=analysis)
        .select_related('product')
        .order_by('-predicted_quantity', 'product__product_name')
    )
    metric_rows = list(
        ModelMetric.objects.filter(analysis=analysis)
        .select_related('product')
        .order_by('product_id', 'mae')
    )

    prod_analytics_by_id = {p['product_id']: p for p in analytics_data['products']}
    metrics_by_pid: dict[int, list[dict[str, Any]]] = {}
    summary_rows: list[dict[str, Any]] = []
    for m in metric_rows:
        entry = {
            'product_id': m.product_id,
            'product_name': m.product.product_name if m.product else None,
            'model_name': m.model_name,
            'mae': float(m.mae) if m.mae is not None else None,
            'rmse': float(m.rmse) if m.rmse is not None else None,
            'mape': float(m.mape) if m.mape is not None else None,
        }
        if m.product_id is None:
            summary_rows.append(entry)
        else:
            metrics_by_pid.setdefault(m.product_id, []).append(entry)

    forecasts_list: list[dict[str, Any]] = []
    win_counts: dict[str, int] = {}
    for df_row in forecast_rows:
        m_name = df_row.model_name or 'Insufficient Data'
        status_str = 'INSUFFICIENT_DATA' if m_name == 'Insufficient Data' else 'FORECASTED'
        if status_str == 'FORECASTED':
            win_counts[m_name] = win_counts.get(m_name, 0) + 1
        p_info = prod_analytics_by_id.get(df_row.product_id, {})
        cand_list = metrics_by_pid.get(df_row.product_id, [])
        winner_metric = next((c for c in cand_list if c['model_name'] == m_name), None)
        forecasts_list.append({
            'product_id': df_row.product_id,
            'product_code': df_row.product.product_code,
            'product_name': df_row.product.product_name,
            'category': p_info.get('category') or df_row.product.category or 'Uncategorized',
            'forecast_date': df_row.forecast_date.isoformat(),
            'predicted_quantity': float(df_row.predicted_quantity),
            'lower_bound': float(df_row.lower_bound) if df_row.lower_bound is not None else None,
            'upper_bound': float(df_row.upper_bound) if df_row.upper_bound is not None else None,
            'model_name': m_name,
            'status': status_str,
            'historical_total_demand': p_info.get('sales_quantity', 0.0),
            'avg_monthly_demand': p_info.get('avg_monthly_demand', 0.0),
            'active_months': p_info.get('sales_months_active', 0),
            'validation_mae': winner_metric['mae'] if winner_metric else None,
            'validation_rmse': winner_metric['rmse'] if winner_metric else None,
            'validation_mase': None,
            'validation_mape': winner_metric['mape'] if winner_metric else None,
            'eligible_models': [c['model_name'] for c in cand_list],
            'limitation': 'Reconstructed from persisted database rows.',
        })

    return {
        'analysis_id': analysis.analysis_id,
        'status': analysis.status,
        'created_at': analysis.created_at.isoformat() if analysis.created_at else None,
        'completed_at': analysis.completed_at.isoformat() if analysis.completed_at else None,
        'batches': {
            'sales_batch_id': analysis.sales_batch_id,
            'purchase_batch_id': analysis.purchase_batch_id,
            'stock_batch_id': analysis.stock_batch_id,
        },
        'warnings': loaded.warnings,
        'summary': analytics_data['summary'],
        'monthly_trends': analytics_data['monthly_trends'],
        'categories': analytics_data['categories'],
        'products': analytics_data['products'],
        'highlights': analytics_data['highlights'],
        'inventory_summary': analytics_data['inventory_summary'],
        'forecasting': {
            'forecast_date': forecast_rows[0].forecast_date.isoformat() if forecast_rows else None,
            'history_months': analytics_data['summary']['sales_months_covered'],
            'products_analyzed': len(forecasts_list),
            'products_forecasted': sum(1 for f in forecasts_list if f['status'] == 'FORECASTED'),
            'insufficient_data_count': sum(1 for f in forecasts_list if f['status'] != 'FORECASTED'),
            'model_win_counts': win_counts,
            'model_summary': summary_rows,
            'forecasts': forecasts_list,
            'metrics': [m for rows in metrics_by_pid.values() for m in rows],
        },
    }


def execute_analytics_and_forecasting(
    business: Business,
    sales_batch_id: int | None = None,
    purchase_batch_id: int | None = None,
    stock_batch_id: int | None = None,
    analysis_id: int | None = None,
) -> dict[str, Any]:
    """
    Load business-isolated PROCESSED records, compute Pandas analytics, run & validate
    all 5 forecasting approaches per product, and persist results atomically to PostgreSQL.
    When `analysis_id` is supplied, updates that existing AnalysisRun atomically in-place.
    """
    if analysis_id is not None:
        existing_run = AnalysisRun.objects.filter(business=business, analysis_id=analysis_id).first()
        if existing_run is None:
            raise AnalyticsInputError(
                f'AnalysisRun #{analysis_id} was not found for your business.',
                status_code=404,
            )
        if sales_batch_id is None:
            sales_batch_id = existing_run.sales_batch_id
        if purchase_batch_id is None:
            purchase_batch_id = existing_run.purchase_batch_id
        if stock_batch_id is None:
            stock_batch_id = existing_run.stock_batch_id

    loaded = load_business_datasets(
        business,
        sales_batch_id=sales_batch_id,
        purchase_batch_id=purchase_batch_id,
        stock_batch_id=stock_batch_id,
    )

    started_at = timezone.now()
    analytics_data = compute_business_analytics(loaded)
    forecast_data = run_demand_forecasting(loaded.sales_df, loaded.products_df)
    completed_at = timezone.now()

    default_forecast_dt = (
        date_type.fromisoformat(forecast_data['forecast_date'])
        if forecast_data.get('forecast_date')
        else timezone.localdate().replace(day=1)
    )

    with transaction.atomic():
        if analysis_id is not None:
            run = AnalysisRun.objects.select_for_update().get(analysis_id=analysis_id, business=business)
            run.sales_batch = loaded.sales_batch
            run.purchase_batch = loaded.purchase_batch
            run.stock_batch = loaded.stock_batch
            run.status = 'COMPLETED'
            run.started_at = started_at
            run.completed_at = completed_at
            run.save(update_fields=['sales_batch', 'purchase_batch', 'stock_batch', 'status', 'started_at', 'completed_at'])
            AnalyticsSummary.objects.filter(analysis=run).delete()
            DemandForecast.objects.filter(analysis=run).delete()
            ModelMetric.objects.filter(analysis=run).delete()
        else:
            run = AnalysisRun.objects.create(
                business=business,
                sales_batch=loaded.sales_batch,
                purchase_batch=loaded.purchase_batch,
                stock_batch=loaded.stock_batch,
                status='COMPLETED',
                started_at=started_at,
                completed_at=completed_at,
            )

        AnalyticsSummary.objects.create(
            analysis=run,
            total_sales=_to_dec(analytics_data['summary']['total_sales_value'], 2) or Decimal('0.00'),
            total_purchases=_to_dec(analytics_data['summary']['total_purchase_value'], 2) or Decimal('0.00'),
            total_products=int(analytics_data['summary']['unique_products']),
            total_stock_value=_to_dec(analytics_data['summary']['total_stock_value'], 2) or Decimal('0.00'),
        )

        df_objs: list[DemandForecast] = []
        for f in forecast_data['forecasts']:
            f_dt = date_type.fromisoformat(f['forecast_date']) if f.get('forecast_date') else default_forecast_dt
            df_objs.append(
                DemandForecast(
                    analysis=run,
                    product_id=int(f['product_id']),
                    forecast_date=f_dt,
                    predicted_quantity=_to_dec(f['predicted_quantity'], 2) or Decimal('0.00'),
                    lower_bound=_to_dec(f.get('lower_bound'), 2),
                    upper_bound=_to_dec(f.get('upper_bound'), 2),
                    model_name=str(f['model_name'])[:100],
                )
            )
        if df_objs:
            DemandForecast.objects.bulk_create(df_objs, batch_size=2000)

        mm_objs: list[ModelMetric] = []
        for m in forecast_data['metrics']:
            mm_objs.append(
                ModelMetric(
                    analysis=run,
                    product_id=int(m['product_id']),
                    model_name=str(m['model_name'])[:100],
                    mae=_to_dec(m.get('mae'), 4),
                    rmse=_to_dec(m.get('rmse'), 4),
                    mape=_to_dec(m.get('mape'), 4),
                )
            )
        # Also store aggregate per-model rows (product=None) per model_metrics nullable FK design
        for agg in forecast_data['model_summary']:
            mm_objs.append(
                ModelMetric(
                    analysis=run,
                    product=None,
                    model_name=str(agg['model_name'])[:100],
                    mae=_to_dec(agg.get('avg_mae'), 4),
                    rmse=_to_dec(agg.get('avg_rmse'), 4),
                    mape=None,
                )
            )
        if mm_objs:
            ModelMetric.objects.bulk_create(mm_objs, batch_size=2000)

    # Enrich product list with winning forecast summary for unified frontend queries
    forecast_by_pid = {int(f['product_id']): f for f in forecast_data['forecasts']}
    for p in analytics_data['products']:
        f_match = forecast_by_pid.get(int(p['product_id']))
        if f_match:
            p['forecast_quantity'] = f_match['predicted_quantity']
            p['forecast_date'] = f_match['forecast_date']
            p['selected_model'] = f_match['model_name']
            p['validation_mae'] = f_match['validation_mae']
            p['forecast_status'] = f_match['status']

    report_payload: dict[str, Any] = {
        'analysis_id': run.analysis_id,
        'status': run.status,
        'started_at': started_at.isoformat(),
        'completed_at': completed_at.isoformat(),
        'created_at': run.created_at.isoformat() if run.created_at else completed_at.isoformat(),
        'batches': {
            'sales_batch_id': loaded.sales_batch.batch_id if loaded.sales_batch else None,
            'sales_file_name': loaded.sales_batch.file_name if loaded.sales_batch else None,
            'purchase_batch_id': loaded.purchase_batch.batch_id if loaded.purchase_batch else None,
            'purchase_file_name': loaded.purchase_batch.file_name if loaded.purchase_batch else None,
            'stock_batch_id': loaded.stock_batch.batch_id if loaded.stock_batch else None,
            'stock_file_name': loaded.stock_batch.file_name if loaded.stock_batch else None,
        },
        'warnings': loaded.warnings,
        'summary': analytics_data['summary'],
        'monthly_trends': analytics_data['monthly_trends'],
        'categories': analytics_data['categories'],
        'products': analytics_data['products'],
        'highlights': analytics_data['highlights'],
        'inventory_summary': analytics_data['inventory_summary'],
        'forecasting': forecast_data,
    }
    _save_report_sidecar(business.business_id, run.analysis_id, report_payload)
    return report_payload
