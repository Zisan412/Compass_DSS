from django.contrib import admin

from .models import Business, User


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    list_display = ('user_id', 'email', 'full_name', 'is_active', 'created_at')
    search_fields = ('email', 'full_name')
    readonly_fields = ('created_at', 'updated_at', 'last_login')


@admin.register(Business)
class BusinessAdmin(admin.ModelAdmin):
    list_display = ('business_id', 'business_name', 'owner_user', 'business_type', 'created_at')
    search_fields = ('business_name', 'owner_user__email')
