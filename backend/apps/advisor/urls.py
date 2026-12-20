"""URL routing for COMPASS Phase 8 AI Business Advisor."""

from django.urls import path

from apps.advisor.views import (
    AdvisorStatusView,
    ConversationDetailView,
    ConversationListCreateView,
    SendMessageView,
)

urlpatterns = [
    path('status/', AdvisorStatusView.as_view(), name='advisor-status'),
    path('conversations/', ConversationListCreateView.as_view(), name='advisor-conversations'),
    path('conversations/<int:conversation_id>/', ConversationDetailView.as_view(), name='advisor-conversation-detail'),
    path('conversations/<int:conversation_id>/messages/', SendMessageView.as_view(), name='advisor-send-message'),
]
