"""Ingestion domain models: upload batches and validation issues."""

from django.db import models
from django.db.models.functions import Now


class UploadBatch(models.Model):
    """Dataset upload batch mapped strictly to the `upload_batches` table."""

    class DatasetType(models.TextChoices):
        SALES = 'Sales', 'Sales'
        PURCHASE = 'Purchase', 'Purchase'
        STOCK = 'Stock', 'Stock'

    batch_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='upload_batches',
        db_column='business_id',
    )
    dataset_type = models.CharField(max_length=20, choices=DatasetType.choices)
    file_name = models.CharField(max_length=255)
    status = models.CharField(max_length=20, default='PENDING', db_default='PENDING')
    row_count = models.IntegerField(default=0, db_default=0)
    uploaded_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'upload_batches'

    def __str__(self) -> str:
        return f'{self.dataset_type} · {self.file_name} ({self.status})'


class ValidationIssue(models.Model):
    """Row/column validation finding mapped strictly to the `validation_issues` table."""

    class IssueType(models.TextChoices):
        MISSING = 'MISSING', 'Missing'
        DUPLICATE = 'DUPLICATE', 'Duplicate'
        INVALID = 'INVALID', 'Invalid'

    issue_id = models.BigAutoField(primary_key=True)
    batch = models.ForeignKey(
        UploadBatch,
        on_delete=models.CASCADE,
        related_name='validation_issues',
        db_column='batch_id',
    )
    row_number = models.IntegerField(null=True, blank=True)
    column_name = models.CharField(max_length=100, null=True, blank=True)
    issue_type = models.CharField(max_length=30, choices=IssueType.choices)
    message = models.TextField()

    class Meta:
        db_table = 'validation_issues'

    def __str__(self) -> str:
        return f'Batch {self.batch_id} [{self.issue_type}] row={self.row_number}'
