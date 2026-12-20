"""URL routes for data ingestion, preview, validation issues, and processing."""

from django.urls import path

from apps.ingestion.views import (
    UploadBatchCreateView,
    UploadBatchDetailView,
    UploadBatchIssuesView,
    UploadBatchListView,
    UploadBatchProcessView,
)

urlpatterns = [
    path('upload/', UploadBatchCreateView.as_view(), name='ingestion-upload'),
    path('batches/', UploadBatchListView.as_view(), name='ingestion-batch-list'),
    path('batches/<int:batch_id>/', UploadBatchDetailView.as_view(), name='ingestion-batch-detail'),
    path('batches/<int:batch_id>/issues/', UploadBatchIssuesView.as_view(), name='ingestion-batch-issues'),
    path('batches/<int:batch_id>/process/', UploadBatchProcessView.as_view(), name='ingestion-batch-process'),
]
