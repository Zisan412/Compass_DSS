"""DRF serializers for analytics run requests and run history."""

from rest_framework import serializers

from apps.analytics.models import AnalysisRun, AnalyticsSummary


class RunAnalyticsRequestSerializer(serializers.Serializer):
    """Validated optional batch selection payload for triggering analytics & forecasting."""

    sales_batch_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    purchase_batch_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    stock_batch_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)


class AnalyticsSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = AnalyticsSummary
        fields = [
            'summary_id',
            'total_sales',
            'total_purchases',
            'total_products',
            'total_stock_value',
            'created_at',
        ]
        read_only_fields = fields


class AnalysisRunSerializer(serializers.ModelSerializer):
    summary = AnalyticsSummarySerializer(read_only=True)
    sales_file_name = serializers.CharField(source='sales_batch.file_name', read_only=True, default=None)
    purchase_file_name = serializers.CharField(source='purchase_batch.file_name', read_only=True, default=None)
    stock_file_name = serializers.CharField(source='stock_batch.file_name', read_only=True, default=None)

    class Meta:
        model = AnalysisRun
        fields = [
            'analysis_id',
            'sales_batch_id',
            'sales_file_name',
            'purchase_batch_id',
            'purchase_file_name',
            'stock_batch_id',
            'stock_file_name',
            'status',
            'started_at',
            'completed_at',
            'created_at',
            'summary',
        ]
        read_only_fields = fields


class RunRiskAnalysisRequestSerializer(serializers.Serializer):
    """Validated optional analysis run, batch, and threshold parameters for Phase 6 Risk Analysis."""

    analysis_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    stock_batch_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    critical_days = serializers.FloatField(required=False, min_value=1.0, max_value=90.0)
    high_days = serializers.FloatField(required=False, min_value=1.0, max_value=180.0)
    medium_days = serializers.FloatField(required=False, min_value=1.0, max_value=365.0)
    excess_horizon_days = serializers.IntegerField(required=False, min_value=30, max_value=365)
    excess_cover_days = serializers.FloatField(required=False, min_value=30.0, max_value=730.0)
    slow_moving_days_without_sale = serializers.IntegerField(required=False, min_value=15, max_value=365)
    dead_stock_lookback_days = serializers.IntegerField(required=False, min_value=30, max_value=730)

    def validate(self, attrs):
        crit = attrs.get('critical_days', 7.0)
        high = attrs.get('high_days', 14.0)
        med = attrs.get('medium_days', 30.0)
        if not (crit <= high <= med):
            raise serializers.ValidationError(
                'Thresholds must satisfy critical_days <= high_days <= medium_days.'
            )
        slow_d = attrs.get('slow_moving_days_without_sale', 60)
        dead_d = attrs.get('dead_stock_lookback_days', 180)
        if slow_d >= dead_d:
            raise serializers.ValidationError(
                'slow_moving_days_without_sale must be smaller than dead_stock_lookback_days.'
            )
        return attrs


class RunReorderAnalysisRequestSerializer(serializers.Serializer):
    """Validated optional analysis run, batch, and replenishment parameters for Phase 7."""

    analysis_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    stock_batch_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    lead_time_days = serializers.IntegerField(required=False, min_value=1, max_value=180)
    review_period_days = serializers.IntegerField(required=False, min_value=1, max_value=365)
    service_level = serializers.FloatField(required=False, min_value=80.0, max_value=99.9)

    def validate_service_level(self, value: float) -> float:
        allowed = (90.0, 95.0, 97.5, 99.0)
        if min(abs(value - a) for a in allowed) > 0.05:
            raise serializers.ValidationError(
                'service_level must be one of 90, 95, 97.5, or 99.'
            )
        return min(allowed, key=lambda a: abs(value - a))

