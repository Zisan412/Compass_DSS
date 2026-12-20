"""Authenticated REST API views for file upload, preview, validation issues, and batch processing."""

from django.db.models import Count
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ingestion.models import UploadBatch, ValidationIssue
from apps.ingestion.serializers import UploadBatchSerializer, ValidationIssueSerializer
from apps.ingestion.services.column_mapper import ColumnMappingError
from apps.ingestion.services.file_parser import FileParseError
from apps.ingestion.services.import_service import (
    BatchStateError,
    create_upload_batch_and_preview,
    load_or_build_batch_preview,
    process_upload_batch,
)


def _get_user_business(request):
    business = getattr(request.user, 'business', None)
    return business


def _persisted_record_count(batch: UploadBatch) -> int:
    if batch.status != 'PROCESSED':
        return 0
    if batch.dataset_type == UploadBatch.DatasetType.SALES:
        return batch.sales_records.count()
    if batch.dataset_type == UploadBatch.DatasetType.PURCHASE:
        return batch.purchase_records.count()
    if batch.dataset_type == UploadBatch.DatasetType.STOCK:
        return batch.stock_records.count()
    return 0


class UploadBatchCreateView(APIView):
    """POST /api/ingestion/upload/ — upload CSV/XLSX/XLS file, clean, validate, and preview."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response(
                {'detail': 'No business workspace is associated with this account.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        uploaded_file = request.FILES.get('file')
        if not uploaded_file:
            return Response(
                {'detail': 'Please attach a CSV or Excel file under the "file" field.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_dataset_type = request.data.get('dataset_type', '')
        try:
            batch, preview = create_upload_batch_and_preview(business, uploaded_file, raw_dataset_type)
        except ColumnMappingError as exc:
            return Response(
                {
                    'detail': str(exc),
                    'detected_headers': exc.detected_headers,
                    'missing_fields': exc.missing_fields,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        except (FileParseError, ValueError) as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        batch_data = UploadBatchSerializer(batch).data
        batch_data['issues_count'] = preview.get('warnings_count', 0)
        return Response(
            {
                'batch': batch_data,
                'preview': preview,
            },
            status=status.HTTP_201_CREATED,
        )


class UploadBatchListView(APIView):
    """GET /api/ingestion/batches/ — list upload batches for the authenticated user's business."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'batches': []}, status=status.HTTP_200_OK)

        batches = (
            UploadBatch.objects.filter(business=business)
            .annotate(issues_count=Count('validation_issues'))
            .order_by('-uploaded_at', '-batch_id')
        )
        return Response(
            {'batches': UploadBatchSerializer(batches, many=True).data},
            status=status.HTTP_200_OK,
        )


class UploadBatchDetailView(APIView):
    """GET /api/ingestion/batches/<id>/ — retrieve batch details and preview scoped to business."""

    permission_classes = [IsAuthenticated]

    def get(self, request, batch_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Upload batch not found.'}, status=status.HTTP_404_NOT_FOUND)

        batch = (
            UploadBatch.objects.filter(batch_id=batch_id, business=business)
            .annotate(issues_count=Count('validation_issues'))
            .first()
        )
        if batch is None:
            return Response({'detail': 'Upload batch not found.'}, status=status.HTTP_404_NOT_FOUND)

        try:
            preview = load_or_build_batch_preview(batch)
        except (FileParseError, ColumnMappingError, ValueError):
            preview = None

        return Response(
            {
                'batch': UploadBatchSerializer(batch).data,
                'preview': preview,
                'persisted_records_count': _persisted_record_count(batch),
            },
            status=status.HTTP_200_OK,
        )


class UploadBatchIssuesView(APIView):
    """GET /api/ingestion/batches/<id>/issues/ — list validation issues for a batch."""

    permission_classes = [IsAuthenticated]

    def get(self, request, batch_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Upload batch not found.'}, status=status.HTTP_404_NOT_FOUND)

        batch = UploadBatch.objects.filter(batch_id=batch_id, business=business).first()
        if batch is None:
            return Response({'detail': 'Upload batch not found.'}, status=status.HTTP_404_NOT_FOUND)

        issues_qs = ValidationIssue.objects.filter(batch=batch).order_by('issue_id')
        total_count = issues_qs.count()
        limit_raw = request.query_params.get('limit')
        if limit_raw:
            try:
                limit = max(1, min(1000, int(limit_raw)))
                issues_qs = issues_qs[:limit]
            except ValueError:
                pass

        return Response(
            {
                'batch_id': batch.batch_id,
                'count': total_count,
                'issues': ValidationIssueSerializer(issues_qs, many=True).data,
            },
            status=status.HTTP_200_OK,
        )


class UploadBatchProcessView(APIView):
    """POST /api/ingestion/batches/<id>/process/ — persist cleaned valid rows into Neon PostgreSQL."""

    permission_classes = [IsAuthenticated]

    def post(self, request, batch_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response(
                {'detail': 'No business workspace is associated with this account.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            summary = process_upload_batch(business, batch_id)
        except BatchStateError as exc:
            return Response({'detail': str(exc)}, status=exc.status_code)
        except (FileParseError, ColumnMappingError, ValueError) as exc:
            return Response({'detail': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        batch = (
            UploadBatch.objects.filter(batch_id=batch_id, business=business)
            .annotate(issues_count=Count('validation_issues'))
            .first()
        )
        return Response(
            {
                'detail': 'Batch processed and persisted successfully.',
                'summary': summary,
                'batch': UploadBatchSerializer(batch).data if batch else None,
            },
            status=status.HTTP_200_OK,
        )
