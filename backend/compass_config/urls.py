"""URL configuration for compass_config project."""

from django.contrib import admin
from django.urls import include, path

from compass_config.views import health_check

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/health/', health_check, name='api-health'),
    path('api/auth/', include('apps.accounts.urls')),
    path('api/ingestion/', include('apps.ingestion.urls')),
    path('api/analytics/', include('apps.analytics.urls')),
    path('api/advisor/', include('apps.advisor.urls')),
]
