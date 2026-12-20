from django.contrib import admin

from .models import UploadBatch, ValidationIssue


@admin.register(UploadBatch)
class UploadBatchAdmin(admin.ModelAdmin):
    list_display = ('batch_id', 'business', 'dataset_type', 'file_name', 'status', 'row_count', 'uploaded_at')
    list_filter = ('dataset_type', 'status')


@admin.register(ValidationIssue)
class ValidationIssueAdmin(admin.ModelAdmin):
    list_display = ('issue_id', 'batch', 'row_number', 'column_name', 'issue_type')
    list_filter = ('issue_type',)
