from django.contrib import admin
from .models import OutboxEvent


@admin.register(OutboxEvent)
class OutboxEventAdmin(admin.ModelAdmin):
    list_display = ('id', 'event_type', 'created_at', 'published_at')
    list_filter = ('event_type', 'published_at')
    search_fields = ('event_type', 'id')
    readonly_fields = ('id', 'event_type', 'payload', 'created_at', 'published_at')
    ordering = ('-created_at',)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
