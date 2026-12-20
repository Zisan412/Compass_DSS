"""Analytics domain models: analysis runs, forecasts, metrics, risks, and recommendations."""

from django.db import models
from django.db.models.functions import Now


class AnalysisRun(models.Model):
    """Analysis execution record mapped strictly to the `analysis_runs` table."""

    analysis_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='analysis_runs',
        db_column='business_id',
    )
    sales_batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='sales_analysis_runs',
        db_column='sales_batch_id',
    )
    purchase_batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='purchase_analysis_runs',
        db_column='purchase_batch_id',
    )
    stock_batch = models.ForeignKey(
        'ingestion.UploadBatch',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='stock_analysis_runs',
        db_column='stock_batch_id',
    )
    status = models.CharField(max_length=20, default='PENDING', db_default='PENDING')
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'analysis_runs'


class AnalyticsSummary(models.Model):
    """Aggregated KPI summary mapped strictly to the `analytics_summary` table."""

    summary_id = models.BigAutoField(primary_key=True)
    analysis = models.OneToOneField(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='summary',
        db_column='analysis_id',
    )
    total_sales = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, default=0, db_default=0)
    total_purchases = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, default=0, db_default=0)
    total_products = models.IntegerField(null=True, blank=True, default=0, db_default=0)
    total_stock_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, default=0, db_default=0)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'analytics_summary'


class DemandForecast(models.Model):
    """Product demand forecast point mapped strictly to the `demand_forecasts` table."""

    forecast_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='demand_forecasts',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.CASCADE,
        related_name='demand_forecasts',
        db_column='product_id',
    )
    forecast_date = models.DateField()
    predicted_quantity = models.DecimalField(max_digits=12, decimal_places=2)
    lower_bound = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    upper_bound = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    model_name = models.CharField(max_length=100, null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'demand_forecasts'


class ModelMetric(models.Model):
    """Forecast model error metric mapped strictly to the `model_metrics` table."""

    metric_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='model_metrics',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='model_metrics',
        db_column='product_id',
    )
    model_name = models.CharField(max_length=100)
    mae = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    rmse = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    mape = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'model_metrics'


class StockoutRisk(models.Model):
    """Stockout risk record mapped strictly to the `stockout_risks` table."""

    risk_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='stockout_risks',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.CASCADE,
        related_name='stockout_risks',
        db_column='product_id',
    )
    current_stock = models.DecimalField(max_digits=12, decimal_places=2)
    predicted_demand = models.DecimalField(max_digits=12, decimal_places=2)
    risk_level = models.CharField(max_length=20)
    days_until_stockout = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    recommendation = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'stockout_risks'


class ExcessStock(models.Model):
    """Overstock record mapped strictly to the `excess_stock` table."""

    excess_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='excess_stock_items',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.CASCADE,
        related_name='excess_stock_items',
        db_column='product_id',
    )
    current_stock = models.DecimalField(max_digits=12, decimal_places=2)
    predicted_demand = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    excess_quantity = models.DecimalField(max_digits=12, decimal_places=2)
    excess_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'excess_stock'


class SlowDeadStock(models.Model):
    """Slow-moving and dead-stock classification mapped strictly to `slow_dead_stock`."""

    class StockStatus(models.TextChoices):
        SLOW_MOVING = 'SLOW_MOVING', 'Slow Moving'
        DEAD_STOCK = 'DEAD_STOCK', 'Dead Stock'

    stock_analysis_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='slow_dead_stock_items',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.CASCADE,
        related_name='slow_dead_stock_items',
        db_column='product_id',
    )
    last_sale_date = models.DateField(null=True, blank=True)
    days_without_sale = models.IntegerField(null=True, blank=True)
    current_stock = models.DecimalField(max_digits=12, decimal_places=2)
    stock_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=20, choices=StockStatus.choices)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'slow_dead_stock'


class ReorderRecommendation(models.Model):
    """Reorder recommendation mapped strictly to `reorder_recommendations`."""

    recommendation_id = models.BigAutoField(primary_key=True)
    analysis = models.ForeignKey(
        AnalysisRun,
        on_delete=models.CASCADE,
        related_name='reorder_recommendations',
        db_column='analysis_id',
    )
    product = models.ForeignKey(
        'inventory.Product',
        on_delete=models.CASCADE,
        related_name='reorder_recommendations',
        db_column='product_id',
    )
    current_stock = models.DecimalField(max_digits=12, decimal_places=2)
    predicted_demand = models.DecimalField(max_digits=12, decimal_places=2)
    safety_stock = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    reorder_point = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    suggested_quantity = models.DecimalField(max_digits=12, decimal_places=2)
    estimated_cost = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    priority = models.CharField(max_length=20)
    reason = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'reorder_recommendations'
