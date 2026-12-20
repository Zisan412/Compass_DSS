"""Authenticated REST API views for Phase 6 Inventory Risk Analysis."""

from __future__ import annotations

from django.db.models import Count
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.analytics.models import AnalysisRun
from apps.analytics.serializers import RunRiskAnalysisRequestSerializer
from apps.analytics.services.data_loader import AnalyticsInputError
from apps.analytics.services.risk_config import RiskThresholds
from apps.analytics.services.risk_service import load_risk_report, run_inventory_risk_analysis
from apps.analytics.views import _get_target_run, _get_user_business
from apps.inventory.models import Product


def _parse_pagination(request) -> tuple[int, int]:
    try:
        limit = int(request.query_params.get('limit') or 100)
    except ValueError:
        limit = 100
    try:
        offset = int(request.query_params.get('offset') or 0)
    except ValueError:
        offset = 0
    return max(1, min(limit, 1000)), max(0, offset)


def _filter_by_search_and_category(items: list[dict], request) -> list[dict]:
    search = (request.query_params.get('search') or '').strip().lower()
    category = (request.query_params.get('category') or '').strip()
    filtered = items
    if search:
        filtered = [
            x for x in filtered
            if search in str(x.get('product_name', '')).lower()
            or (x.get('product_code') and search in str(x['product_code']).lower())
        ]
    if category and category.lower() != 'all categories':
        filtered = [x for x in filtered if str(x.get('category', '')).lower() == category.lower()]
    return filtered


def _resolve_latest_risk_report(business, analysis_id_raw: str | None) -> tuple[AnalysisRun | None, dict | None]:
    if analysis_id_raw:
        run = _get_target_run(business, analysis_id_raw)
        if run is None:
            return None, None
        return run, load_risk_report(run)

    # Search latest COMPLETED analysis runs belonging to this business that have persisted risk results
    runs = (
        AnalysisRun.objects.filter(business=business, status='COMPLETED')
        .select_related('sales_batch', 'purchase_batch', 'stock_batch', 'summary')
        .order_by('-created_at', '-analysis_id')[:10]
    )
    for run in runs:
        rep = load_risk_report(run)
        if rep is not None:
            return run, rep
    return None, None


class RunRiskAnalysisView(APIView):
    """POST /api/analytics/risks/run/ — run stockout, excess, and slow/dead stock analysis."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        serializer = RunRiskAnalysisRequestSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        params = serializer.validated_data

        defaults = RiskThresholds()
        thresholds = RiskThresholds(
            critical_days=params.get('critical_days', defaults.critical_days),
            high_days=params.get('high_days', defaults.high_days),
            medium_days=params.get('medium_days', defaults.medium_days),
            excess_horizon_days=params.get('excess_horizon_days', defaults.excess_horizon_days),
            excess_cover_days=params.get('excess_cover_days', defaults.excess_cover_days),
            slow_moving_days_without_sale=params.get(
                'slow_moving_days_without_sale', defaults.slow_moving_days_without_sale
            ),
            dead_stock_lookback_days=params.get('dead_stock_lookback_days', defaults.dead_stock_lookback_days),
        )

        try:
            report = run_inventory_risk_analysis(
                business=business,
                analysis_id=params.get('analysis_id'),
                stock_batch_id=params.get('stock_batch_id'),
                thresholds=thresholds,
            )
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        return Response(
            {
                'has_risk_analysis': True,
                'analysis_id': report['analysis_id'],
                'detected_at': report['detected_at'],
                'as_of_date': report['as_of_date'],
                'batches': report['batches'],
                'warnings': report['warnings'],
                'thresholds': report['thresholds'],
                'summary': report['summary'],
                'persisted_counts': report['persisted_counts'],
            },
            status=status.HTTP_201_CREATED,
        )


class LatestRiskSummaryView(APIView):
    """GET /api/analytics/risks/latest/ — latest risk summary and snapshot compatibility."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None or report is None:
            return Response({
                'has_risk_analysis': False,
                'detail': 'No inventory risk analysis has been run yet for your business.',
            })

        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'detected_at': report.get('detected_at'),
            'as_of_date': report.get('as_of_date'),
            'batches': report.get('batches', {}),
            'warnings': report.get('warnings', []),
            'thresholds': report.get('thresholds', {}),
            'summary': report['summary'],
            'persisted_counts': report.get('persisted_counts', {}),
        })


class RiskHistoryView(APIView):
    """GET /api/analytics/risks/history/ — list risk-analyzed runs for the authenticated business."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'history': []})

        runs = (
            AnalysisRun.objects.filter(business=business, status='COMPLETED')
            .select_related('sales_batch', 'purchase_batch', 'stock_batch')
            .annotate(
                stockout_count=Count('stockout_risks', distinct=True),
                excess_count=Count('excess_stock_items', distinct=True),
                slow_dead_count=Count('slow_dead_stock_items', distinct=True),
            )
            .order_by('-created_at', '-analysis_id')[:30]
        )

        history = []
        for r in runs:
            if r.stockout_count == 0 and r.excess_count == 0 and r.slow_dead_count == 0:
                continue
            history.append({
                'analysis_id': r.analysis_id,
                'sales_file_name': r.sales_batch.file_name if r.sales_batch else None,
                'purchase_file_name': r.purchase_batch.file_name if r.purchase_batch else None,
                'stock_file_name': r.stock_batch.file_name if r.stock_batch else None,
                'created_at': r.created_at.isoformat() if r.created_at else None,
                'persisted_counts': {
                    'stockout_risks': r.stockout_count,
                    'excess_stock': r.excess_count,
                    'slow_dead_stock': r.slow_dead_count,
                },
            })
        return Response({'history': history})


class StockoutRiskListView(APIView):
    """GET /api/analytics/risks/stockouts/ — filterable, sortable, paginated stockout risks."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_risk_analysis': False, 'total': 0, 'results': []})

        items = _filter_by_search_and_category(list(report.get('stockout_risks', [])), request)
        level = (request.query_params.get('level') or request.query_params.get('risk_level') or '').strip().upper()
        if level and level != 'ALL':
            items = [x for x in items if x.get('risk_level') == level]
        if (request.query_params.get('negative_only') or '').lower() in ('1', 'true', 'yes'):
            items = [x for x in items if x.get('is_negative_stock')]
        if (request.query_params.get('zero_only') or '').lower() in ('1', 'true', 'yes'):
            items = [x for x in items if x.get('is_zero_stock')]

        sort_by = (request.query_params.get('sort') or 'urgency').strip().lower()
        if sort_by == 'cover_asc':
            items.sort(key=lambda x: (x['days_until_stockout'] is None, x['days_until_stockout'] or 0.0))
        elif sort_by == 'cover_desc':
            items.sort(key=lambda x: (x['days_until_stockout'] is None, -(x['days_until_stockout'] or 0.0)))
        elif sort_by == 'demand_desc':
            items.sort(key=lambda x: -(x.get('predicted_demand') or 0.0))
        elif sort_by == 'stock_asc':
            items.sort(key=lambda x: (x['current_stock'] is None, x['current_stock'] or 0.0))

        limit, offset = _parse_pagination(request)
        total = len(items)
        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'thresholds': report.get('thresholds', {}),
            'total': total,
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class CriticalHighRiskListView(APIView):
    """GET /api/analytics/risks/critical-high/ — CRITICAL and HIGH stockout risk products."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_risk_analysis': False, 'total': 0, 'results': []})

        items = _filter_by_search_and_category(
            [x for x in report.get('stockout_risks', []) if x.get('risk_level') in ('CRITICAL', 'HIGH')],
            request,
        )
        if (request.query_params.get('include_negative') or 'true').lower() in ('0', 'false', 'no'):
            items = [x for x in items if not x.get('is_negative_stock')]

        limit, offset = _parse_pagination(request)
        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class ExcessStockListView(APIView):
    """GET /api/analytics/risks/excess/ — excess inventory products."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_risk_analysis': False, 'total': 0, 'results': []})

        items = _filter_by_search_and_category(list(report.get('excess_stock', [])), request)
        sort_by = (request.query_params.get('sort') or 'value_desc').strip().lower()
        if sort_by == 'qty_desc':
            items.sort(key=lambda x: -float(x.get('excess_quantity') or 0.0))
        elif sort_by == 'cover_desc':
            items.sort(key=lambda x: -float(x.get('stock_cover_days') or 0.0))

        limit, offset = _parse_pagination(request)
        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class SlowMovingListView(APIView):
    """GET /api/analytics/risks/slow-moving/ — slow-moving inventory products."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_risk_analysis': False, 'total': 0, 'results': []})

        items = _filter_by_search_and_category(list(report.get('slow_moving', [])), request)
        sort_by = (request.query_params.get('sort') or 'value_desc').strip().lower()
        if sort_by == 'days_desc':
            items.sort(key=lambda x: -(x.get('days_without_sale') or 0))

        limit, offset = _parse_pagination(request)
        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class DeadStockListView(APIView):
    """GET /api/analytics/risks/dead-stock/ — confirmed dead stock products."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_risk_analysis': False, 'total': 0, 'results': []})

        items = _filter_by_search_and_category(list(report.get('dead_stock', [])), request)
        sort_by = (request.query_params.get('sort') or 'value_desc').strip().lower()
        if sort_by == 'days_desc':
            items.sort(key=lambda x: -(x.get('days_without_sale') or 999999))

        limit, offset = _parse_pagination(request)
        return Response({
            'has_risk_analysis': True,
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'no_sales_insufficient_history_count': len(report.get('no_sales_insufficient_history', [])),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class ProductRiskDetailView(APIView):
    """GET /api/analytics/risks/products/<product_id>/ — unified risk profile for one SKU."""

    permission_classes = [IsAuthenticated]

    def get(self, request, product_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        product = Product.objects.filter(business=business, product_id=product_id).first()
        if product is None:
            return Response({'detail': 'Product not found for your business.'}, status=status.HTTP_404_NOT_FOUND)

        try:
            _, report = _resolve_latest_risk_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'detail': 'No completed inventory risk analysis found.'}, status=status.HTTP_404_NOT_FOUND)

        detail = report.get('product_risk_map', {}).get(str(product_id))
        if detail is None:
            return Response({'detail': 'Product was not included in the selected analysis run.'}, status=status.HTTP_404_NOT_FOUND)

        return Response({
            'analysis_id': report['analysis_id'],
            'as_of_date': report.get('as_of_date'),
            'thresholds': report.get('thresholds', {}),
            'warnings': report.get('warnings', []),
            'product_risk': detail,
        })
