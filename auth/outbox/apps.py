from django.apps import AppConfig


class OutboxConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'outbox'
    verbose_name = 'Transactional Outbox'

    def ready(self):
        import outbox.signals  # noqa: F401
