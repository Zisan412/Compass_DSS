"""Authenticated REST API views for Phase 7 Reorder Point, Quantity & Draft PO Recommendations."""

from __future__ import annotations

from django.db.models import Count
from django.http import HttpResponse
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.analytics.models import AnalysisRun
from apps.analytics.risk_views import _filter_by_search_and_category, _parse_pagination
from apps.analytics.serializers import RunReorderAnalysisRequestSerializer
from apps.analytics.services.data_loader import AnalyticsInputError
from apps.analytics.services.reorder_config import ReorderConfig
from apps.analytics.services.reorder_service import (
    PRIORITY_ORDER,
    generate_reorder_csv,
    load_reorder_report,
    run_reorder_recommendations,
)
from apps.analytics.views import _get_target_run, _get_user_business
from apps.inventory.models import Product


def _resolve_latest_reorder_report(business, analysis_id_raw: str | None) -> tuple[AnalysisRun | None, dict | None]:
    if analysis_id_raw:
        run = _get_target_run(business, analysis_id_raw)
        if run is None:
            return None, None
        return run, load_reorder_report(run)

    runs = (
        AnalysisRun.objects.filter(business=business, status='COMPLETED')
        .select_related('sales_batch', 'purchase_batch', 'stock_batch', 'summary')
        .order_by('-created_at', '-analysis_id')[:10]
    )
    for run in runs:
        rep = load_reorder_report(run)
        if rep is not None:
            return run, rep
    return None, None


def _filter_and_sort_recommendations(items: list[dict], request) -> list[dict]:
    filtered = _filter_by_search_and_category(list(items), request)

    priority = (request.query_params.get('priority') or '').strip().upper()
    if priority and priority != 'ALL':
        if priority == 'NEEDS_REORDER':
            filtered = [x for x in filtered if x.get('needs_reorder')]
        else:
            filtered = [x for x in filtered if str(x.get('priority', '')).upper() == priority]

    needs_raw = (request.query_params.get('needs_reorder') or '').strip().lower()
    if needs_raw in ('1', 'true', 'yes'):
        filtered = [x for x in filtered if x.get('needs_reorder')]
    elif needs_raw in ('0', 'false', 'no'):
        filtered = [x for x in filtered if not x.get('needs_reorder')]

    supplier = (request.query_params.get('supplier') or '').strip().lower()
    if supplier:
        filtered = [
            x for x in filtered
            if supplier in str(x.get('supplier_display') or '').lower()
        ]

    sort_by = (request.query_params.get('sort') or 'priority').strip().lower()
    if sort_by == 'cost_desc':
        filtered.sort(key=lambda x: (x.get('estimated_cost') is None, -(x.get('estimated_cost') or 0.0)))
    elif sort_by == 'qty_desc':
        filtered.sort(key=lambda x: -float(x.get('suggested_quantity') or 0.0))
    elif sort_by == 'stock_asc':
        filtered.sort(key=lambda x: (x.get('current_stock') is None, float(x.get('current_stock') or 0.0)))
    elif sort_by == 'rop_desc':
        filtered.sort(key=lambda x: (x.get('reorder_point') is None, -(float(x.get('reorder_point') or 0.0))))
    else:
        filtered.sort(
            key=lambda x: (
                PRIORITY_ORDER.get(str(x.get('priority')), 9),
                -(x.get('estimated_cost') if x.get('estimated_cost') is not None else -1.0),
                -float(x.get('suggested_quantity') or 0.0),
                str(x.get('product_name') or ''),
            )
        )
    return filtered


class RunReorderAnalysisView(APIView):
    """POST /api/analytics/reorder/run/ — compute & persist Phase 7 reorder recommendations."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        serializer = RunReorderAnalysisRequestSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        params = serializer.validated_data

        defaults = ReorderConfig()
        cfg = ReorderConfig(
            lead_time_days=params.get('lead_time_days', defaults.lead_time_days),
            review_period_days=params.get('review_period_days', defaults.review_period_days),
            service_level=params.get('service_level', defaults.service_level),
        )

        try:
            report = run_reorder_recommendations(
                business=business,
                analysis_id=params.get('analysis_id'),
                stock_batch_id=params.get('stock_batch_id'),
                config=cfg,
            )
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        return Response(
            {
                'has_reorder_analysis': True,
                'is_draft_only': True,
                'analysis_id': report['analysis_id'],
                'calculated_at': report['calculated_at'],
                'snapshot_date': report.get('snapshot_date'),
                'batches': report['batches'],
                'warnings': report['warnings'],
                'config': report['config'],
                'assumptions': report['assumptions'],
                'summary': report['summary'],
                'persisted_count': report['persisted_count'],
            },
            status=status.HTTP_201_CREATED,
        )


class LatestReorderRecommendationsView(APIView):
    """GET /api/analytics/reorder/latest/ — filterable, sortable, paginated reorder recommendations."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            run, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if run is None or report is None:
            return Response({
                'has_reorder_analysis': False,
                'detail': 'No reorder recommendation analysis has been run yet for your business.',
                'total': 0,
                'results': [],
            })

        items = _filter_and_sort_recommendations(report.get('recommendations', []), request)
        limit, offset = _parse_pagination(request)
        return Response({
            'has_reorder_analysis': True,
            'is_draft_only': True,
            'analysis_id': report['analysis_id'],
            'calculated_at': report.get('calculated_at'),
            'snapshot_date': report.get('snapshot_date'),
            'batches': report.get('batches', {}),
            'warnings': report.get('warnings', []),
            'config': report.get('config', {}),
            'assumptions': report.get('assumptions', {}),
            'summary': report['summary'],
            'persisted_count': report.get('persisted_count', 0),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class CriticalHighReorderView(APIView):
    """GET /api/analytics/reorder/critical-high/ — CRITICAL and HIGH replenishment queue."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_reorder_analysis': False, 'total': 0, 'results': []})

        urgent = [
            x for x in report.get('recommendations', [])
            if x.get('priority') in ('CRITICAL', 'HIGH') and x.get('needs_reorder')
        ]
        items = _filter_and_sort_recommendations(urgent, request)
        limit, offset = _parse_pagination(request)
        return Response({
            'has_reorder_analysis': True,
            'is_draft_only': True,
            'analysis_id': report['analysis_id'],
            'snapshot_date': report.get('snapshot_date'),
            'total': len(items),
            'limit': limit,
            'offset': offset,
            'results': items[offset : offset + limit],
        })


class ReorderSupplierSuggestionsView(APIView):
    """GET /api/analytics/reorder/suppliers/ — supplier-grouped Draft Purchase Order suggestions."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_reorder_analysis': False, 'total': 0, 'suppliers': []})

        groups = list(report.get('supplier_orders', []))
        search = (request.query_params.get('search') or '').strip().lower()
        if search:
            groups = [
                g for g in groups
                if search in g['supplier_name'].lower()
                or any(search in str(it.get('product_name', '')).lower() for it in g.get('items', []))
            ]
        if (request.query_params.get('known_only') or '').lower() in ('1', 'true', 'yes'):
            groups = [g for g in groups if g.get('has_known_supplier')]

        limit, offset = _parse_pagination(request)
        return Response({
            'has_reorder_analysis': True,
            'is_draft_only': True,
            'analysis_id': report['analysis_id'],
            'snapshot_date': report.get('snapshot_date'),
            'summary': report['summary'],
            'total': len(groups),
            'limit': limit,
            'offset': offset,
            'suppliers': groups[offset : offset + limit],
        })


class ReorderPurchaseSummaryView(APIView):
    """GET /api/analytics/reorder/summary/ — business-level replenishment & cost summary."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'has_reorder_analysis': False})

        return Response({
            'has_reorder_analysis': True,
            'is_draft_only': True,
            'analysis_id': report['analysis_id'],
            'calculated_at': report.get('calculated_at'),
            'snapshot_date': report.get('snapshot_date'),
            'batches': report.get('batches', {}),
            'warnings': report.get('warnings', []),
            'config': report.get('config', {}),
            'assumptions': report.get('assumptions', {}),
            'summary': report['summary'],
            'persisted_count': report.get('persisted_count', 0),
        })


class ReorderHistoryView(APIView):
    """GET /api/analytics/reorder/history/ — list runs with persisted reorder recommendations."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'history': []})

        runs = (
            AnalysisRun.objects.filter(business=business, status='COMPLETED')
            .select_related('sales_batch', 'purchase_batch', 'stock_batch')
            .annotate(reorder_count=Count('reorder_recommendations', distinct=True))
            .order_by('-created_at', '-analysis_id')[:30]
        )
        history = []
        for r in runs:
            if r.reorder_count == 0:
                continue
            history.append({
                'analysis_id': r.analysis_id,
                'sales_file_name': r.sales_batch.file_name if r.sales_batch else None,
                'purchase_file_name': r.purchase_batch.file_name if r.purchase_batch else None,
                'stock_file_name': r.stock_batch.file_name if r.stock_batch else None,
                'created_at': r.created_at.isoformat() if r.created_at else None,
                'persisted_count': r.reorder_count,
            })
        return Response({'history': history})


class ProductReorderDetailView(APIView):
    """GET /api/analytics/reorder/products/<product_id>/ — detailed reorder math & supplier options."""

    permission_classes = [IsAuthenticated]

    def get(self, request, product_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        product = Product.objects.filter(business=business, product_id=product_id).first()
        if product is None:
            return Response({'detail': 'Product not found for your business.'}, status=status.HTTP_404_NOT_FOUND)

        try:
            _, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'detail': 'No completed reorder recommendation run found.'}, status=status.HTTP_404_NOT_FOUND)

        detail = report.get('product_reorder_map', {}).get(str(product_id))
        if detail is None:
            return Response({'detail': 'Product was not evaluated in the selected analysis run.'}, status=status.HTTP_404_NOT_FOUND)

        return Response({
            'is_draft_only': True,
            'analysis_id': report['analysis_id'],
            'snapshot_date': report.get('snapshot_date'),
            'config': report.get('config', {}),
            'assumptions': report.get('assumptions', {}),
            'warnings': report.get('warnings', []),
            'recommendation': detail,
        })


class ReorderCsvExportView(APIView):
    """GET /api/analytics/reorder/export/ — export Draft Purchase Order suggestions as CSV."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            _, report = _resolve_latest_reorder_report(business, request.query_params.get('analysis_id'))
        except AnalyticsInputError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)

        if report is None:
            return Response({'detail': 'No reorder recommendation data available to export.'}, status=status.HTTP_404_NOT_FOUND)

        base_items = report.get('recommendations', [])
        include_all = (request.query_params.get('include_all') or '').lower() in ('1', 'true', 'yes')
        if not include_all:
            base_items = [x for x in base_items if x.get('needs_reorder')]
        filtered = _filter_and_sort_recommendations(base_items, request)

        csv_body = generate_reorder_csv(filtered, report['analysis_id'], report.get('snapshot_date'))
        response = HttpResponse(csv_body, content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = (
            f'attachment; filename="compass_draft_reorder_run_{report["analysis_id"]}.csv"'
        )
        return response
