"""Authenticated REST API views for Phase 8 Local Qwen AI Business Advisor."""

from __future__ import annotations

from django.db import transaction
from django.db.models import Count
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.advisor.models import ChatConversation, ChatMessage
from apps.advisor.serializers import (
    ChatConversationSummarySerializer,
    ChatMessageSerializer,
    ConversationCreateSerializer,
    SendAdvisorMessageSerializer,
)
from apps.advisor.services.context_service import build_business_context
from apps.advisor.services.ollama_client import (
    OllamaServiceError,
    chat_with_ollama,
    check_ollama_status,
)
from apps.advisor.services.prompt_builder import build_advisor_messages
from apps.advisor.services.structured_answers import sanitize_advisor_reply
from apps.analytics.models import AnalysisRun
from apps.analytics.views import _get_user_business

RECENT_HISTORY_LIMIT = 6


class AdvisorStatusView(APIView):
    """GET /api/advisor/status/ — check local Ollama/Qwen availability and business context readiness."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        ollama_status = check_ollama_status()
        latest_run = (
            AnalysisRun.objects.filter(business=business, status='COMPLETED')
            .select_related('sales_batch', 'purchase_batch', 'stock_batch', 'summary')
            .order_by('-created_at', '-analysis_id')
            .first()
        )
        return Response({
            'ollama': ollama_status,
            'business': {
                'business_id': business.business_id,
                'business_name': business.business_name,
                'has_analysis': latest_run is not None,
                'latest_analysis_id': latest_run.analysis_id if latest_run else None,
            },
        })


class ConversationListCreateView(APIView):
    """GET/POST /api/advisor/conversations/ — list or start isolated advisor chat threads."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'conversations': []})

        convs = (
            ChatConversation.objects.filter(business=business)
            .annotate(message_count=Count('messages', distinct=True))
            .prefetch_related('messages')
            .order_by('-updated_at', '-conversation_id')[:50]
        )
        return Response({'conversations': ChatConversationSummarySerializer(convs, many=True).data})

    def post(self, request):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        serializer = ConversationCreateSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        raw_title = (serializer.validated_data.get('title') or '').strip()

        conv = ChatConversation.objects.create(
            business=business,
            title=raw_title or 'New Advisor Session',
        )
        return Response(
            {
                'conversation': {
                    'conversation_id': conv.conversation_id,
                    'title': conv.title,
                    'created_at': conv.created_at.isoformat() if conv.created_at else None,
                    'updated_at': conv.updated_at.isoformat() if conv.updated_at else None,
                    'message_count': 0,
                    'last_message_preview': None,
                },
                'messages': [],
            },
            status=status.HTTP_201_CREATED,
        )


class ConversationDetailView(APIView):
    """GET/DELETE /api/advisor/conversations/<id>/ — inspect or remove one business conversation."""

    permission_classes = [IsAuthenticated]

    def get(self, request, conversation_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Conversation not found.'}, status=status.HTTP_404_NOT_FOUND)

        conv = ChatConversation.objects.filter(business=business, conversation_id=conversation_id).first()
        if conv is None:
            return Response({'detail': 'Conversation not found.'}, status=status.HTTP_404_NOT_FOUND)

        msgs = ChatMessage.objects.filter(conversation=conv).order_by('created_at', 'message_id')
        return Response({
            'conversation': {
                'conversation_id': conv.conversation_id,
                'title': conv.title,
                'created_at': conv.created_at.isoformat() if conv.created_at else None,
                'updated_at': conv.updated_at.isoformat() if conv.updated_at else None,
            },
            'messages': ChatMessageSerializer(msgs, many=True).data,
        })

    def delete(self, request, conversation_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Conversation not found.'}, status=status.HTTP_404_NOT_FOUND)

        conv = ChatConversation.objects.filter(business=business, conversation_id=conversation_id).first()
        if conv is None:
            return Response({'detail': 'Conversation not found.'}, status=status.HTTP_404_NOT_FOUND)

        conv.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SendMessageView(APIView):
    """POST /api/advisor/conversations/<id>/messages/ — grounded Qwen3:4B response via Ollama."""

    permission_classes = [IsAuthenticated]

    def post(self, request, conversation_id: int):
        business = _get_user_business(request)
        if business is None:
            return Response({'detail': 'Authenticated user has no associated business.'}, status=status.HTTP_400_BAD_REQUEST)

        conv = ChatConversation.objects.filter(business=business, conversation_id=conversation_id).first()
        if conv is None:
            return Response({'detail': 'Conversation not found.'}, status=status.HTTP_404_NOT_FOUND)

        serializer = SendAdvisorMessageSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        question = serializer.validated_data['message']
        analysis_id = serializer.validated_data.get('analysis_id')

        if analysis_id is not None:
            run_exists = AnalysisRun.objects.filter(
                business=business, analysis_id=analysis_id, status='COMPLETED'
            ).exists()
            if not run_exists:
                return Response(
                    {'detail': f'Completed AnalysisRun #{analysis_id} was not found for your business.'},
                    status=status.HTTP_404_NOT_FOUND,
                )

        # Retrieve recent conversation history window chronologically for follow-up understanding
        recent_qs = list(
            ChatMessage.objects.filter(conversation=conv)
            .order_by('-created_at', '-message_id')[:RECENT_HISTORY_LIMIT]
        )
        recent_qs.reverse()
        recent_history = [
            {'sender': m.sender, 'message_text': m.message_text}
            for m in recent_qs
        ]

        # Build concise business-isolated context from Phase 5-7 calculations & PostgreSQL
        business_context = build_business_context(
            business=business,
            question=question,
            recent_history=recent_history,
            analysis_id=analysis_id,
        )
        suggested_report = business_context.pop('_suggested_report', None)
        ollama_messages = build_advisor_messages(
            business_context,
            recent_history,
            question,
            explanation_only_facts=suggested_report['facts'] if suggested_report else None,
        )

        try:
            llm_result = chat_with_ollama(ollama_messages)
        except OllamaServiceError as exc:
            return Response(
                {
                    'detail': str(exc),
                    'error_code': exc.code,
                },
                status=exc.status_code,
            )

        clean_model_text = sanitize_advisor_reply(llm_result['content'])
        if suggested_report is not None:
            # Strip any accidental tables/headings from Qwen so Python's verified table stays authoritative
            plain_lines = [
                ln.strip()
                for ln in clean_model_text.splitlines()
                if ln.strip() and '|' not in ln and not ln.strip().startswith('#')
            ]
            explanation = ' '.join(plain_lines).strip()
            combined = (
                f"{suggested_report['markdown']}\n\n{explanation}"
                if explanation
                else suggested_report['markdown']
            )
            final_reply = sanitize_advisor_reply(combined)
        else:
            final_reply = clean_model_text

        with transaction.atomic():
            user_msg = ChatMessage.objects.create(
                conversation=conv,
                sender=ChatMessage.Sender.USER,
                message_text=question,
            )
            assistant_msg = ChatMessage.objects.create(
                conversation=conv,
                sender=ChatMessage.Sender.ASSISTANT,
                message_text=final_reply,
            )
            # Auto-title untitled/default thread on first message
            if not conv.title or conv.title == 'New Advisor Session':
                conv.title = question[:72] + ('...' if len(question) > 72 else '')
            conv.updated_at = timezone.now()
            conv.save(update_fields=['title', 'updated_at'])

        return Response(
            {
                'conversation': {
                    'conversation_id': conv.conversation_id,
                    'title': conv.title,
                    'updated_at': conv.updated_at.isoformat() if conv.updated_at else None,
                },
                'user_message': ChatMessageSerializer(user_msg).data,
                'assistant_message': ChatMessageSerializer(assistant_msg).data,
                'meta': {
                    'model': llm_result['model'],
                    'duration_ms': llm_result.get('total_duration_ms'),
                    'analysis_available': business_context.get('analysis_available', False),
                    'analysis_id': business_context.get('metadata', {}).get('analysis_id'),
                    'snapshot_date': business_context.get('metadata', {}).get('stock_snapshot_date'),
                    'dataset_origin': business_context.get('metadata', {}).get('dataset_origin'),
                    'matched_products': [
                        p.get('product_name') for p in business_context.get('matched_product_details', [])
                    ],
                },
            },
            status=status.HTTP_201_CREATED,
        )
