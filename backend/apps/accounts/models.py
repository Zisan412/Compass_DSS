"""Accounts domain models: custom User and Business profile."""

from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models.functions import Now
from django.utils import timezone


class UserManager(BaseUserManager):
    """Manager for email-authenticated COMPASS users."""

    use_in_migrations = True

    def create_user(self, email: str, full_name: str, password: str | None = None, **extra_fields):
        if not email:
            raise ValueError('The email address must be set.')
        if not full_name:
            raise ValueError('The full_name must be set.')
        normalized_email = self.normalize_email(email)
        user = self.model(
            email=normalized_email,
            full_name=full_name.strip(),
            **extra_fields,
        )
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, full_name: str, password: str | None = None, **extra_fields):
        extra_fields.setdefault('is_active', True)
        return self.create_user(email=email, full_name=full_name, password=password, **extra_fields)


class User(AbstractBaseUser):
    """Custom user model mapped strictly to the `users` table."""

    user_id = models.BigAutoField(primary_key=True)
    full_name = models.CharField(max_length=150)
    email = models.EmailField(max_length=254, unique=True)
    is_active = models.BooleanField(default=True, db_default=True)
    created_at = models.DateTimeField(db_default=Now())
    updated_at = models.DateTimeField(db_default=Now())

    objects = UserManager()

    USERNAME_FIELD = 'email'
    REQUIRED_FIELDS = ['full_name']

    class Meta:
        db_table = 'users'

    def save(self, *args, **kwargs):
        if self.pk is not None:
            self.updated_at = timezone.now()
            if 'update_fields' in kwargs and kwargs['update_fields'] is not None:
                update_fields = set(kwargs['update_fields'])
                update_fields.add('updated_at')
                kwargs['update_fields'] = list(update_fields)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f'{self.full_name} <{self.email}>'


class Business(models.Model):
    """Business workspace entity mapped strictly to the `businesses` table."""

    business_id = models.BigAutoField(primary_key=True)
    owner_user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='business',
        db_column='owner_user_id',
    )
    business_name = models.CharField(max_length=150)
    business_type = models.CharField(max_length=100, null=True, blank=True)
    contact_number = models.CharField(max_length=20, null=True, blank=True)
    address = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(db_default=Now())
    updated_at = models.DateTimeField(db_default=Now())

    class Meta:
        db_table = 'businesses'

    def save(self, *args, **kwargs):
        if self.pk is not None:
            self.updated_at = timezone.now()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.business_name
