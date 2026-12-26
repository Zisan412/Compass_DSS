"""Authenticated REST API views for Phase 5 analytics, trends, inventory summary, and demand forecasting."""

from __future__ import annotations

from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.analytics.models import AnalysisRun
from apps.analytics.serializers import AnalysisRunSerializer, RunAnalyticsRequestSerializer
from apps.analytics.services.analysis_service import (
    execute_analytics_and_forecasting,
    load_analysis_report,
)
from apps.analytics.services.analytics_engine import (
    _finite_stock_value,
    compute_stock_ageing,
    query_movement_products,
    query_stock_ageing_products,
)
from apps.analytics.services.data_loader import AnalyticsInputError
from apps.analytics.services.forecasting_engine import ALLOWED_MODELS
from apps.inventory.models import Product


def _get_user_business(request):
    return getattr(request.user, 'business', None)


def _get_target_run(business, analysis_id_raw: str | None) -> AnalysisRun | None:
    qs = AnalysisRun.objects.filter(business=business, status='COMPLETED').select_related(
        'sales_batch', 'purchase_batch', 'stock_batch', 'summary'
    )
    if analysis_id_raw:
        try:
            aid = int(analysis_id_raw)
        except ValueError as exc:
            raise AnalyticsInputError('Invalid analysis_id parameter.', status_code=400) from exc
        run = qs.filter(analysis_id=aid).first()
        if run is None:
            raise AnalyticsInputError('Requested analysis run was not found for your business.', status_code=404)
        return run
    return qs.order_by('-created_at', '-analysis_id').first()


def _slice_months(trends: list[dict], months_param: str | None) -> list[dict]:
    if not months_param or months_param.lower() == 'all':
        return trends
    raw = months_param.lower().rstrip('m')
    try:
        n = int(raw)
    except ValueError:
        return trends
    if n <= 0:
        return trends
    return trends[-n:]


class RunAnalyticsView(APIView):
    """POST /api/analytics/run/ — compute analytics & 5-model forecasting and save to PostgreSQL."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        serializer = RunAnalyticsRequestSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        params = serializer.validated_data

        try:
            report = execute_analytics_and_forecasting(
                business=business,
                sales_batch_id=params.get('sales_batch_id'),
                purchase_batch_id=params.get('purchase_batch_id'),
                stock_batch_id=params.get('stock_batch_id'),
            )
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        return Response(
            {
                'has_analysis': True,
                'analysis_id': report['analysis_id'],
                'status': report['status'],
                'created_at': report['created_at'],
                'completed_at': report['completed_at'],
                'batches': report['batches'],
                'warnings': report['warnings'],
                'summary': report['summary'],
                'forecasting_overview': {
                    'forecast_date': report['forecasting']['forecast_date'],
                    'history_months': report['forecasting']['history_months'],
                    'products_analyzed': report['forecasting']['products_analyzed'],
                    'products_forecasted': report['forecasting']['products_forecasted'],
                    'insufficient_data_count': report['forecasting']['insufficient_data_count'],
                    'model_win_counts': report['forecasting']['model_win_counts'],
                    'model_summary': report['forecasting']['model_summary'],
                },
            },
            status=status.HTTP_201_CREATED,
        )


class AnalysisRunListView(APIView):
    """GET /api/analytics/runs/ — list analysis runs for the authenticated business."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'runs': []})
        runs = (
            AnalysisRun.objects.filter(business=business)
            .select_related('sales_batch', 'purchase_batch', 'stock_batch', 'summary')
            .order_by('-created_at', '-analysis_id')[:30]
        )
        return Response({'runs': AnalysisRunSerializer(runs, many=True).data})


class LatestAnalyticsSummaryView(APIView):
    """GET /api/analytics/latest/ — return full analytics overview for dashboard and insights."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'detail': 'No completed analytics run found for your business.'})

        report = load_analysis_report(run)
        fc = report.get('forecasting', {})
        summary = dict(report['summary'])
        if 'movement_values' not in summary:
            mv_vals = {
                'FAST_MOVING': 0.0,
                'MEDIUM_MOVING': 0.0,
                'SLOW_MOVING': 0.0,
                'NON_MOVING': 0.0,
            }
            for prod in report.get('products') or []:
                mv_cls = prod.get('movement_class')
                if mv_cls in mv_vals:
                    sv = _finite_stock_value(prod)
                    if sv is not None:
                        mv_vals[mv_cls] += sv
            summary['movement_values'] = {k: round(v, 2) for k, v in mv_vals.items()}
        return Response({
            'has_analysis': True,
            'analysis_id': report['analysis_id'],
            'status': report['status'],
            'created_at': report.get('created_at'),
            'completed_at': report.get('completed_at'),
            'batches': report.get('batches', {}),
            'warnings': report.get('warnings', []),
            'summary': summary,
            'monthly_trends': report['monthly_trends'],
            'categories': report['categories'],
            'highlights': report['highlights'],
            'inventory_summary': {
                k: v for k, v in report['inventory_summary'].items()
                if k not in ('negative_stock_sample', 'zero_stock_sample', 'missing_stock_sample')
            },
            'forecasting_overview': {
                'forecast_date': fc.get('forecast_date'),
                'history_months': fc.get('history_months'),
                'products_analyzed': fc.get('products_analyzed', 0),
                'products_forecasted': fc.get('products_forecasted', 0),
                'insufficient_data_count': fc.get('insufficient_data_count', 0),
                'model_win_counts': fc.get('model_win_counts', {}),
                'model_summary': fc.get('model_summary', []),
                'total_predicted_next_period_quantity': round(
                    sum(float(x.get('predicted_quantity') or 0) for x in fc.get('forecasts', []) if x.get('status') == 'FORECASTED'),
                    2,
                ),
            },
        })


class SalesTrendsView(APIView):
    """GET /api/analytics/trends/sales/ — monthly sales trends from PostgreSQL analysis."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'trends': []})

        report = load_analysis_report(run)
        sliced = _slice_months(report['monthly_trends'], request.query_params.get('months'))
        trends = [
            {
                'month': m['month'],
                'label': m['label'],
                'short_label': m['short_label'],
                'sales_value': m['sales_value'],
                'sales_quantity': m['sales_quantity'],
                'sales_transactions': m['sales_transactions'],
                'active_products': m['active_products'],
            }
            for m in sliced
        ]
        return Response({'has_analysis': True, 'analysis_id': run.analysis_id, 'trends': trends})


class PurchaseTrendsView(APIView):
    """GET /api/analytics/trends/purchase/ — monthly purchase trends from PostgreSQL analysis."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'trends': []})

        report = load_analysis_report(run)
        sliced = _slice_months(report['monthly_trends'], request.query_params.get('months'))
        trends = [
            {
                'month': m['month'],
                'label': m['label'],
                'short_label': m['short_label'],
                'purchase_value': m['purchase_value'],
                'purchase_quantity': m['purchase_quantity'],
                'purchase_transactions': m['purchase_transactions'],
            }
            for m in sliced
        ]
        return Response({'has_analysis': True, 'analysis_id': run.analysis_id, 'trends': trends})


class ProductPerformanceView(APIView):
    """GET /api/analytics/products/ — filterable product performance & movement ledger."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'total': 0, 'products': []})

        report = load_analysis_report(run)
        items = list(report.get('products', []))

        search = (request.query_params.get('search') or '').strip().lower()
        category = (request.query_params.get('category') or '').strip()
        movement = (request.query_params.get('movement') or '').strip().upper()
        flt = (request.query_params.get('filter') or '').strip().lower()

        if search:
            items = [
                p for p in items
                if search in p['product_name'].lower()
                or (p.get('product_code') and search in str(p['product_code']).lower())
                or (p.get('primary_supplier') and search in str(p['primary_supplier']).lower())
            ]
        if category and category.lower() != 'all categories':
            items = [p for p in items if p.get('category', '').lower() == category.lower()]
        if movement and movement != 'ALL':
            items = [p for p in items if p.get('movement_class') == movement]

        if flt == 'top':
            items = sorted([p for p in items if p['sales_quantity'] > 0], key=lambda x: x['sales_value'], reverse=True)
        elif flt == 'low':
            items = sorted([p for p in items if p['sales_quantity'] > 0], key=lambda x: (x['sales_quantity'], x['sales_value']))
        elif flt == 'zero_sales':
            items = [p for p in items if p['sales_quantity'] == 0]
        elif flt == 'negative_stock':
            items = [p for p in items if 'NEGATIVE_STOCK' in p.get('stock_flags', [])]
        elif flt == 'zero_stock':
            items = [p for p in items if 'ZERO_STOCK' in p.get('stock_flags', [])]
        elif flt == 'missing_stock':
            items = [p for p in items if 'MISSING_STOCK_INFO' in p.get('stock_flags', [])]

        total = len(items)
        try:
            limit = int(request.query_params.get('limit') or 100)
        except ValueError:
            limit = 100
        limit = max(1, min(limit, 1000))

        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            'total': total,
            'movement_breakdown': report['summary']['movement_breakdown'],
            'products': items[:limit],
        })


class InventorySummaryView(APIView):
    """GET /api/analytics/inventory-summary/ — combined snapshot, negative/zero/missing stock metrics."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'inventory_summary': None})

        report = load_analysis_report(run)
        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            'warnings': report.get('warnings', []),
            'inventory_summary': report['inventory_summary'],
        })


class StockAgeingView(APIView):
    """GET /api/analytics/stock-ageing/ — server-computed positive stock ageing buckets (no 1,000 cap)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({
                'has_analysis': False,
                'has_stock_snapshot': False,
                'analysis_id': None,
                'snapshot_date': None,
                'total_products': 0,
                'total_stock_value': 0.0,
                'total_missing_value': 0,
                'has_any_value': False,
                'buckets': [],
            })

        report = load_analysis_report(run)
        ageing = compute_stock_ageing(report)
        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            **ageing,
        })


class StockAgeingProductsView(APIView):
    """GET /api/analytics/stock-ageing/products/ — paginated positive-stock products for an ageing bar."""

    permission_classes = [IsAuthenticated]

    VALID_BUCKETS = ('d0_30', 'd31_60', 'd61_90', 'd90_plus')

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        bucket = (request.query_params.get('bucket') or '').strip()
        if bucket not in self.VALID_BUCKETS:
            return Response(
                {'detail': 'bucket must be one of: d0_30, d31_60, d61_90, d90_plus.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            page = max(1, int(request.query_params.get('page', '1')))
        except ValueError:
            page = 1
        try:
            page_size = max(1, min(100, int(request.query_params.get('page_size', '20'))))
        except ValueError:
            page_size = 20
        search = (request.query_params.get('search') or '').strip()

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({
                'has_analysis': False,
                'has_stock_snapshot': False,
                'analysis_id': None,
                'snapshot_date': None,
                'bucket': bucket,
                'label': bucket,
                'group_total_count': 0,
                'group_total_value': 0.0,
                'missing_value_count': 0,
                'total': 0,
                'filtered_value': 0.0,
                'page': 1,
                'page_size': page_size,
                'total_pages': 1,
                'products': [],
            })

        report = load_analysis_report(run)
        result = query_stock_ageing_products(report, bucket, search=search, page=page, page_size=page_size)
        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            **result,
        })


class MovementProductsView(APIView):
    """GET /api/analytics/movement/products/ — paginated products for a Product Movement slice."""

    permission_classes = [IsAuthenticated]

    VALID_MOVEMENTS = ('FAST_MOVING', 'MEDIUM_MOVING', 'SLOW_MOVING', 'NON_MOVING')

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        movement = (request.query_params.get('movement') or '').strip().upper()
        if movement not in self.VALID_MOVEMENTS:
            return Response(
                {'detail': 'movement must be one of: FAST_MOVING, MEDIUM_MOVING, SLOW_MOVING, NON_MOVING.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            page = max(1, int(request.query_params.get('page', '1')))
        except ValueError:
            page = 1
        try:
            page_size = max(1, min(100, int(request.query_params.get('page_size', '20'))))
        except ValueError:
            page_size = 20
        search = (request.query_params.get('search') or '').strip()

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({
                'has_analysis': False,
                'analysis_id': None,
                'snapshot_date': None,
                'movement': movement,
                'label': movement,
                'group_total_count': 0,
                'group_total_value': 0.0,
                'missing_value_count': 0,
                'total': 0,
                'filtered_value': 0.0,
                'page': 1,
                'page_size': page_size,
                'total_pages': 1,
                'products': [],
            })

        report = load_analysis_report(run)
        result = query_movement_products(report, movement, search=search, page=page, page_size=page_size)
        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            **result,
        })


class DemandForecastListView(APIView):
    """GET /api/analytics/forecasts/ — selected best-model demand forecasts per product."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'total': 0, 'forecasts': []})

        report = load_analysis_report(run)
        fc = report.get('forecasting', {})
        items = list(fc.get('forecasts', []))

        # Attach current stock snapshot value cleanly per product for UI convenience
        prod_map = {int(p['product_id']): p for p in report.get('products', [])}

        search = (request.query_params.get('search') or '').strip().lower()
        model_filter = (request.query_params.get('model') or '').strip()
        status_filter = (request.query_params.get('status') or '').strip().upper()
        category = (request.query_params.get('category') or '').strip()

        enriched = []
        for f in items:
            p_info = prod_map.get(int(f['product_id']), {})
            row = {
                **f,
                'current_stock': p_info.get('current_stock'),
                'stock_value': p_info.get('stock_value'),
                'stock_flags': p_info.get('stock_flags', []),
                'movement_class': p_info.get('movement_class'),
            }
            if search:
                if (
                    search not in row['product_name'].lower()
                    and not (row.get('product_code') and search in str(row['product_code']).lower())
                ):
                    continue
            if model_filter and model_filter.lower() != 'all':
                if row['model_name'].lower() != model_filter.lower():
                    continue
            if status_filter and status_filter != 'ALL':
                if row['status'] != status_filter:
                    continue
            if category and category.lower() != 'all categories':
                if row.get('category', '').lower() != category.lower():
                    continue
            enriched.append(row)

        # Order highest forecasted demand first, putting INSUFFICIENT_DATA cleanly below
        enriched.sort(
            key=lambda r: (
                1 if r['status'] == 'FORECASTED' else 0,
                float(r.get('predicted_quantity') or 0.0),
                float(r.get('historical_total_demand') or 0.0),
            ),
            reverse=True,
        )

        total = len(enriched)
        try:
            limit = int(request.query_params.get('limit') or 100)
        except ValueError:
            limit = 100
        limit = max(1, min(limit, 1000))

        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            'forecast_date': fc.get('forecast_date'),
            'history_months': fc.get('history_months'),
            'products_analyzed': fc.get('products_analyzed', 0),
            'products_forecasted': fc.get('products_forecasted', 0),
            'insufficient_data_count': fc.get('insufficient_data_count', 0),
            'model_win_counts': fc.get('model_win_counts', {}),
            'total': total,
            'forecasts': enriched[:limit],
        })


class ProductModelComparisonView(APIView):
    """GET /api/analytics/forecasts/<product_id>/comparison/ — all eligible model metrics for one SKU."""

    permission_classes = [IsAuthenticated]

    def get(self, request, product_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        product = Product.objects.filter(business=business, product_id=product_id).first()
        if product is None:
            return Response({'detail': 'Product not found for your business.'}, status=status.HTTP_404_NOT_FOUND)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'detail': 'No completed analysis run found.'}, status=status.HTTP_404_NOT_FOUND)

        report = load_analysis_report(run)
        fc = report.get('forecasting', {})
        forecast_row = next(
            (f for f in fc.get('forecasts', []) if int(f['product_id']) == int(product_id)),
            None,
        )
        comparisons = [
            m for m in fc.get('metrics', [])
            if m.get('product_id') is not None and int(m['product_id']) == int(product_id)
        ]
        comparisons.sort(key=lambda m: (float(m['mae']) if m.get('mae') is not None else float('inf')))

        return Response({
            'analysis_id': run.analysis_id,
            'product_id': product.product_id,
            'product_name': product.product_name,
            'selected_forecast': forecast_row,
            'allowed_models': list(ALLOWED_MODELS),
            'comparisons': comparisons,
        })


class ModelSummaryComparisonView(APIView):
    """GET /api/analytics/models/summary/ — aggregate model performance & win counts across products."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run = _get_target_run(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None:
            return Response({'has_analysis': False, 'models': []})

        report = load_analysis_report(run)
        fc = report.get('forecasting', {})
        return Response({
            'has_analysis': True,
            'analysis_id': run.analysis_id,
            'products_analyzed': fc.get('products_analyzed', 0),
            'products_forecasted': fc.get('products_forecasted', 0),
            'insufficient_data_count': fc.get('insufficient_data_count', 0),
            'model_win_counts': fc.get('model_win_counts', {}),
            'models': fc.get('model_summary', []),
        })
