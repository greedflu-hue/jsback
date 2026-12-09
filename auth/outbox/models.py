import uuid
from django.db import models


# Transactional outbox — ported from jsw-kol-backend/auth's outbox app.
# signals.py writes a row here in the same DB transaction as the User
# save that triggered it, so the event can never be lost even if the
# process crashes right after commit (unlike publishing straight to
# RabbitMQ from inside the request). tasks.py's beat-scheduled task is the
# only thing that ever reads `published_at` and pushes to the broker.
class OutboxEvent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event_type = models.CharField(max_length=100)
    payload = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    published_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'outbox_events'
        ordering = ['created_at']

    def __str__(self):
        return f'{self.event_type} ({self.id})'
