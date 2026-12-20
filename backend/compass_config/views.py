"""Project-level API views (health and connectivity checks)."""

from django.db import DatabaseError, OperationalError, connection
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def health_check(request):
    """Verify Django service availability and Neon PostgreSQL connectivity via SELECT 1."""
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1;')
            row = cursor.fetchone()
        db_ok = bool(row and row[0] == 1)
    except (OperationalError, DatabaseError):
        return Response(
            {
                'status': 'degraded',
                'django': 'ok',
                'database': 'unavailable',
            },
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    return Response(
        {
            'status': 'ok' if db_ok else 'degraded',
            'django': 'ok',
            'database': 'connected' if db_ok else 'error',
            'engine': 'postgresql',
        },
        status=status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE,
    )
