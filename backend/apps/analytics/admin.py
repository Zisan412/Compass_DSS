from django.contrib import admin

from .models import (
    AnalysisRun,
    AnalyticsSummary,
    DemandForecast,
    ExcessStock,
    ModelMetric,
    ReorderRecommendation,
    SlowDeadStock,
    StockoutRisk,
)

admin.site.register(AnalysisRun)
admin.site.register(AnalyticsSummary)
admin.site.register(DemandForecast)
admin.site.register(ModelMetric)
admin.site.register(StockoutRisk)
admin.site.register(ExcessStock)
admin.site.register(SlowDeadStock)
admin.site.register(ReorderRecommendation)
