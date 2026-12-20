"""DRF serializers for upload batches and validation issues."""

from rest_framework import serializers

from apps.ingestion.models import UploadBatch, ValidationIssue


class UploadBatchSerializer(serializers.ModelSerializer):
    """Public representation of an UploadBatch (never exposes server file paths)."""

    issues_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = UploadBatch
        fields = [
            'batch_id',
            'dataset_type',
            'file_name',
            'status',
            'row_count',
            'uploaded_at',
            'issues_count',
        ]
        read_only_fields = fields


class ValidationIssueSerializer(serializers.ModelSerializer):
    """Public representation of a ValidationIssue row."""

    severity = serializers.SerializerMethodField()

    class Meta:
        model = ValidationIssue
        fields = [
            'issue_id',
            'row_number',
            'column_name',
            'issue_type',
            'message',
            'severity',
        ]
        read_only_fields = fields

    def get_severity(self, obj: ValidationIssue) -> str:
        msg = (obj.message or '').lower()
        if obj.issue_type == ValidationIssue.IssueType.DUPLICATE or 'warning' in msg or 'negative' in msg or 'preserved as null' in msg:
            return 'warning'
        return 'error'
