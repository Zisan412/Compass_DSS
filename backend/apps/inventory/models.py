"""Inventory domain models: products and sales, purchase, and stock records."""

from django.db import models
from django.db.models.functions import Now
from django.utils import timezone


class Product(models.Model):
    """Product catalog item mapped strictly to the `products` table."""

    product_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='products',
        db_column='business_id',
    )
    product_code = models.CharField(max_length=100, null=True, blank=True)
    product_name = models.CharField(max_length=255)
    category = models.CharField(max_length=100, null=True, blank=True)
    unit = models.CharField(max_length=30, null=True, blank=True)
    is_active = models.BooleanField(default=True, db_default=True)
    created_at = models.DateTimeField(db_default=Now())
    updated_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'products'
        constraints = [
            models.UniqueConstraint(
                fields=['business', 'product_code'],
                name='uq_products_business_product_code',
            ),
        ]

    def save(self, *args, **kwargs):
        if self.pk is not None:
            self.updated_at = timezone.now()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f'{self.product_code or "NO-CODE"} · {self.product_name}'


class SalesRecord(models.Model):
    """Sales transaction line mapped strictly to the `sales_records` table."""

    sales_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='sales_records',
        db_column='business_id',
    )
    product = models.ForeignKey(
        Product,
        on_delete=models.CASCADE,
        related_name='sales_records',
        db_column='product_id',
    )
    batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='sales_records',
        db_column='batch_id',
    )
    voucher_number = models.CharField(max_length=100, null=True, blank=True)
    sale_date = models.DateField()
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    selling_rate = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    sales_value = models.DecimalField(max_digits=14, decimal_places=2)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'sales_records'


class PurchaseRecord(models.Model):
    """Purchase transaction line mapped strictly to the `purchase_records` table."""

    purchase_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='purchase_records',
        db_column='business_id',
    )
    product = models.ForeignKey(
        Product,
        on_delete=models.CASCADE,
        related_name='purchase_records',
        db_column='product_id',
    )
    batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='purchase_records',
        db_column='batch_id',
    )
    voucher_number = models.CharField(max_length=100, null=True, blank=True)
    supplier_name = models.CharField(max_length=255, null=True, blank=True)
    purchase_date = models.DateField()
    quantity = models.DecimalField(max_digits=12, decimal_places=2)
    purchase_rate = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    purchase_value = models.DecimalField(max_digits=14, decimal_places=2)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'purchase_records'


class StockRecord(models.Model):
    """Stock snapshot line mapped strictly to the `stock_records` table."""

    stock_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='stock_records',
        db_column='business_id',
    )
    product = models.ForeignKey(
        Product,
        on_delete=models.CASCADE,
        related_name='stock_records',
        db_column='product_id',
    )
    batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='stock_records',
        db_column='batch_id',
    )
    stock_date = models.DateField()
    available_quantity = models.DecimalField(max_digits=12, decimal_places=2)
    stock_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'stock_records'
