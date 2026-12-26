"""URL routing for COMPASS analytics & demand forecasting endpoints."""

from django.urls import path

from apps.analytics.reorder_views import (
    CriticalHighReorderView,
    LatestReorderRecommendationsView,
    ProductReorderDetailView,
    ReorderCsvExportView,
    ReorderHistoryView,
    ReorderPurchaseSummaryView,
    ReorderSupplierSuggestionsView,
    RunReorderAnalysisView,
)
from apps.analytics.risk_views import (
    CriticalHighRiskListView,
    DeadStockListView,
    ExcessStockListView,
    LatestRiskSummaryView,
    ProductRiskDetailView,
    RiskHistoryView,
    RunRiskAnalysisView,
    SlowMovingListView,
    StockoutRiskListView,
)
from apps.analytics.views import (
    AnalysisRunListView,
    DemandForecastListView,
    InventorySummaryView,
    LatestAnalyticsSummaryView,
    ModelSummaryComparisonView,
    MovementProductsView,
    ProductModelComparisonView,
    ProductPerformanceView,
    PurchaseTrendsView,
    RunAnalyticsView,
    SalesTrendsView,
    StockAgeingProductsView,
    StockAgeingView,
)

urlpatterns = [
    path('run/', RunAnalyticsView.as_view(), name='analytics-run'),
    path('runs/', AnalysisRunListView.as_view(), name='analytics-run-list'),
    path('latest/', LatestAnalyticsSummaryView.as_view(), name='analytics-latest'),
    path('trends/sales/', SalesTrendsView.as_view(), name='analytics-sales-trends'),
    path('trends/purchase/', PurchaseTrendsView.as_view(), name='analytics-purchase-trends'),
    path('products/', ProductPerformanceView.as_view(), name='analytics-products'),
    path('inventory-summary/', InventorySummaryView.as_view(), name='analytics-inventory-summary'),
    path('stock-ageing/', StockAgeingView.as_view(), name='analytics-stock-ageing'),
    path('stock-ageing/products/', StockAgeingProductsView.as_view(), name='analytics-stock-ageing-products'),
    path('movement/products/', MovementProductsView.as_view(), name='analytics-movement-products'),
    path('forecasts/', DemandForecastListView.as_view(), name='analytics-forecasts'),
    path(
        'forecasts/<int:product_id>/comparison/',
        ProductModelComparisonView.as_view(),
        name='analytics-forecast-comparison',
    ),
    path('models/summary/', ModelSummaryComparisonView.as_view(), name='analytics-models-summary'),
    # Phase 6 Inventory Risk Analysis routes
    path('risks/run/', RunRiskAnalysisView.as_view(), name='risks-run'),
    path('risks/latest/', LatestRiskSummaryView.as_view(), name='risks-latest'),
    path('risks/history/', RiskHistoryView.as_view(), name='risks-history'),
    path('risks/stockouts/', StockoutRiskListView.as_view(), name='risks-stockouts'),
    path('risks/critical-high/', CriticalHighRiskListView.as_view(), name='risks-critical-high'),
    path('risks/excess/', ExcessStockListView.as_view(), name='risks-excess'),
    path('risks/slow-moving/', SlowMovingListView.as_view(), name='risks-slow-moving'),
    path('risks/dead-stock/', DeadStockListView.as_view(), name='risks-dead-stock'),
    path('risks/products/<int:product_id>/', ProductRiskDetailView.as_view(), name='risks-product-detail'),
    # Phase 7 Reorder Point, Quantity & Draft PO Recommendations routes
    path('reorder/run/', RunReorderAnalysisView.as_view(), name='reorder-run'),
    path('reorder/latest/', LatestReorderRecommendationsView.as_view(), name='reorder-latest'),
    path('reorder/critical-high/', CriticalHighReorderView.as_view(), name='reorder-critical-high'),
    path('reorder/suppliers/', ReorderSupplierSuggestionsView.as_view(), name='reorder-suppliers'),
    path('reorder/summary/', ReorderPurchaseSummaryView.as_view(), name='reorder-summary'),
    path('reorder/history/', ReorderHistoryView.as_view(), name='reorder-history'),
    path('reorder/export/', ReorderCsvExportView.as_view(), name='reorder-export'),
    path('reorder/products/<int:product_id>/', ProductReorderDetailView.as_view(), name='reorder-product-detail'),
]
