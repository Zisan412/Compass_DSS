"""DRF serializers for COMPASS AI Business Advisor conversations and messages."""

from rest_framework import serializers

from apps.advisor.models import ChatConversation, ChatMessage


class ChatMessageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatMessage
        fields = ['message_id', 'sender', 'message_text', 'created_at']
        read_only_fields = fields


class ChatConversationSummarySerializer(serializers.ModelSerializer):
    message_count = serializers.IntegerField(read_only=True)
    last_message_preview = serializers.SerializerMethodField()

    class Meta:
        model = ChatConversation
        fields = ['conversation_id', 'title', 'created_at', 'updated_at', 'message_count', 'last_message_preview']
        read_only_fields = fields

    def get_last_message_preview(self, obj: ChatConversation) -> str | None:
        last = obj.messages.order_by('-created_at', '-message_id').first()
        if last is None:
            return None
        txt = ' '.join((last.message_text or '').split())
        return txt[:120] + ('...' if len(txt) > 120 else '')


class ConversationCreateSerializer(serializers.Serializer):
    title = serializers.CharField(required=False, allow_blank=True, max_length=255)


class SendAdvisorMessageSerializer(serializers.Serializer):
    message = serializers.CharField(required=True, min_length=1, max_length=2000, trim_whitespace=True)
    analysis_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)

    def validate_message(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError('Please enter a non-empty question for the AI Advisor.')
        return cleaned
