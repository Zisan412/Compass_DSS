"""Serializers for authentication, registration, and user/business profile management."""

from django.contrib.auth.models import update_last_login
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed

from apps.accounts.models import Business, User


class UserSerializer(serializers.ModelSerializer):
    """Public representation of an authenticated User (never includes password)."""

    class Meta:
        model = User
        fields = [
            'user_id',
            'full_name',
            'email',
            'is_active',
            'last_login',
            'created_at',
            'updated_at',
        ]
        read_only_fields = fields


class BusinessSerializer(serializers.ModelSerializer):
    """Public representation of a user's Business profile."""

    class Meta:
        model = Business
        fields = [
            'business_id',
            'business_name',
            'business_type',
            'contact_number',
            'address',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['business_id', 'created_at', 'updated_at']


class RegisterSerializer(serializers.Serializer):
    """Validate and create a new User and associated Business."""

    full_name = serializers.CharField(max_length=150, required=True, allow_blank=False)
    email = serializers.EmailField(max_length=254, required=True)
    password = serializers.CharField(write_only=True, min_length=8, max_length=128, trim_whitespace=False)
    business_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    business_type = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)
    contact_number = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)
    address = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            normalized = dict(data)
            if 'full_name' not in normalized:
                if 'name' in normalized:
                    normalized['full_name'] = normalized['name']
                elif 'fullName' in normalized:
                    normalized['full_name'] = normalized['fullName']
            if 'business_name' not in normalized and 'businessName' in normalized:
                normalized['business_name'] = normalized['businessName']
            data = normalized
        return super().to_internal_value(data)

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        if User.objects.filter(email__iexact=normalized).exists():
            raise serializers.ValidationError('An account with this email already exists.')
        return normalized

    def validate_full_name(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError('Full name is required.')
        return cleaned

    def validate_password(self, value: str) -> str:
        try:
            validate_password(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages))
        return value

    @transaction.atomic
    def create(self, validated_data):
        full_name = validated_data['full_name']
        email = validated_data['email']
        password = validated_data['password']

        raw_business_name = (validated_data.get('business_name') or '').strip()
        business_name = raw_business_name or f"{full_name}'s Business"

        user = User.objects.create_user(
            email=email,
            full_name=full_name,
            password=password,
        )
        Business.objects.create(
            owner_user=user,
            business_name=business_name,
            business_type=(validated_data.get('business_type') or None),
            contact_number=(validated_data.get('contact_number') or None),
            address=(validated_data.get('address') or None),
        )
        update_last_login(None, user)
        return user


class LoginSerializer(serializers.Serializer):
    """Validate email + password credentials against the custom User model."""

    email = serializers.EmailField(max_length=254, required=True)
    password = serializers.CharField(write_only=True, required=True, trim_whitespace=False)

    def validate(self, attrs):
        email = attrs['email'].strip().lower()
        password = attrs['password']

        user = User.objects.select_related('business').filter(email__iexact=email).first()
        if user is None or not user.check_password(password):
            raise AuthenticationFailed('Invalid email or password.')
        if not user.is_active:
            raise AuthenticationFailed('This account is inactive.')

        attrs['user'] = user
        return attrs


class BusinessUpdateSerializer(serializers.Serializer):
    """Permitted editable fields on Business."""

    business_name = serializers.CharField(max_length=150, required=False, allow_blank=False)
    business_type = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)
    contact_number = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)
    address = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    def validate_business_name(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError('Business name cannot be empty.')
        return cleaned


class ProfileUpdateSerializer(serializers.Serializer):
    """Update permitted fields on the authenticated User and their Business."""

    full_name = serializers.CharField(max_length=150, required=False, allow_blank=False)
    email = serializers.EmailField(max_length=254, required=False)
    new_password = serializers.CharField(
        write_only=True, required=False, min_length=8, max_length=128, trim_whitespace=False
    )
    business_name = serializers.CharField(max_length=150, required=False, allow_blank=False)
    business_type = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)
    contact_number = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)
    address = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    business = BusinessUpdateSerializer(required=False)

    def validate_full_name(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError('Full name cannot be empty.')
        return cleaned

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        user = self.context['user']
        if User.objects.filter(email__iexact=normalized).exclude(pk=user.pk).exists():
            raise serializers.ValidationError('An account with this email already exists.')
        return normalized

    def validate_business_name(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError('Business name cannot be empty.')
        return cleaned

    def validate_new_password(self, value: str) -> str:
        user = self.context['user']
        try:
            validate_password(value, user=user)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages))
        return value

    @transaction.atomic
    def save(self):
        user: User = self.context['user']
        data = self.validated_data

        user_changed = False
        if 'full_name' in data:
            user.full_name = data['full_name']
            user_changed = True
        if 'email' in data:
            user.email = data['email']
            user_changed = True
        if 'new_password' in data:
            user.set_password(data['new_password'])
            user_changed = True
        if user_changed:
            user.save()

        business_patch = {}
        nested = data.get('business') or {}
        for field in ('business_name', 'business_type', 'contact_number', 'address'):
            if field in data:
                business_patch[field] = data[field]
            elif field in nested:
                business_patch[field] = nested[field]

        business = getattr(user, 'business', None)
        if business_patch:
            if business is None:
                business = Business.objects.create(
                    owner_user=user,
                    business_name=business_patch.get('business_name') or f"{user.full_name}'s Business",
                    business_type=business_patch.get('business_type'),
                    contact_number=business_patch.get('contact_number'),
                    address=business_patch.get('address'),
                )
            else:
                for field, val in business_patch.items():
                    setattr(business, field, val if val != '' else None if field != 'business_name' else val)
                business.save()

        return user, business
