import logging
from django.utils import timezone
from django.db import transaction
from celery import shared_task
from outbox.models import OutboxEvent
from outbox.publisher import publish_event

logger = logging.getLogger(__name__)


@shared_task
def process_outbox_messages(batch_size=100):
    """Poll unpublished outbox events, publish them to RabbitMQ, and mark
    them published. select_for_update(skip_locked=True) so multiple beat/
    worker processes never double-publish the same row."""
    with transaction.atomic():
        events = (
            OutboxEvent.objects
            .filter(published_at__isnull=True)
            .select_for_update(skip_locked=True)
            .order_by('created_at')[:batch_size]
        )

        published_count = 0
        failed_count = 0

        for event in events:
            try:
                publish_event(event.event_type, event.payload)
                event.published_at = timezone.now()
                event.save(update_fields=['published_at'])
                published_count += 1
            except Exception:
                logger.exception(f'Failed to publish outbox event {event.id}')
                failed_count += 1

    return f'Published: {published_count}, Failed: {failed_count}'
