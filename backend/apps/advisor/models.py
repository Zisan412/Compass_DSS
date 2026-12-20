"""Advisor domain models: AI chat conversations and messages."""

from django.db import models
from django.db.models.functions import Now
from django.utils import timezone


class ChatConversation(models.Model):
    """Chat conversation thread mapped strictly to `chat_conversations`."""

    conversation_id = models.BigAutoField(primary_key=True)
    business = models.ForeignKey(
        'accounts.Business',
        on_delete=models.CASCADE,
        related_name='chat_conversations',
        db_column='business_id',
    )
    title = models.CharField(max_length=255, null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())
    updated_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'chat_conversations'

    def save(self, *args, **kwargs):
        if self.pk is not None:
            self.updated_at = timezone.now()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.title or f'Conversation #{self.conversation_id}'


class ChatMessage(models.Model):
    """Chat message mapped strictly to `chat_messages`."""

    class Sender(models.TextChoices):
        USER = 'USER', 'User'
        ASSISTANT = 'ASSISTANT', 'Assistant'

    message_id = models.BigAutoField(primary_key=True)
    conversation = models.ForeignKey(
        ChatConversation,
        on_delete=models.CASCADE,
        related_name='messages',
        db_column='conversation_id',
    )
    sender = models.CharField(max_length=20, choices=Sender.choices)
    message_text = models.TextField()
    created_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'chat_messages'

    def __str__(self) -> str:
        return f'[{self.sender}] {self.message_text[:40]}'
