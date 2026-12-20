"""Authentication and account/business profile API views."""

from django.contrib.auth.models import update_last_login
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from apps.accounts.serializers import (
    BusinessSerializer,
    LoginSerializer,
    ProfileUpdateSerializer,
    RegisterSerializer,
    UserSerializer,
)


def _auth_payload(user, include_tokens: bool = True) -> dict:
    business = getattr(user, 'business', None)
    payload = {
        'user': UserSerializer(user).data,
        'business': BusinessSerializer(business).data if business is not None else None,
    }
    if include_tokens:
        refresh = RefreshToken.for_user(user)
        payload['access'] = str(refresh.access_token)
        payload['refresh'] = str(refresh)
    return payload


class RegisterView(APIView):
    """POST /api/auth/register/ — create user, business, and return JWT tokens."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(_auth_payload(user, include_tokens=True), status=status.HTTP_201_CREATED)


class LoginView(APIView):
    """POST /api/auth/login/ — authenticate via email & password and return JWT tokens."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except AuthenticationFailed as exc:
            return Response({'detail': str(exc.detail)}, status=status.HTTP_401_UNAUTHORIZED)
        user = serializer.validated_data['user']
        update_last_login(None, user)
        return Response(_auth_payload(user, include_tokens=True), status=status.HTTP_200_OK)


class RefreshView(TokenRefreshView):
    """POST /api/auth/refresh/ — refresh expired access token using SimpleJWT."""

    authentication_classes = []
    permission_classes = [AllowAny]


class MeView(APIView):
    """GET / PATCH /api/auth/me/ — retrieve or update the authenticated user's profile & business."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(_auth_payload(request.user, include_tokens=False), status=status.HTTP_200_OK)

    def patch(self, request):
        serializer = ProfileUpdateSerializer(
            data=request.data,
            partial=True,
            context={'user': request.user},
        )
        serializer.is_valid(raise_exception=True)
        user, _business = serializer.save()
        user.refresh_from_db()
        return Response(_auth_payload(user, include_tokens=False), status=status.HTTP_200_OK)
