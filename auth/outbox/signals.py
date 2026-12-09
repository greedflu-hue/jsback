import logging
from django.db.models.signals import post_save, post_delete
from django.dispatch import receiver
from django.contrib.auth import get_user_model
from django.utils import timezone
from outbox.utils import record_event

logger = logging.getLogger(__name__)
User = get_user_model()


# 'user.created' vs 'user.updated' covers register() AND the internal
# activate() endpoint (a plain save(update_fields=['is_active'])) — no
# separate 'user.approved' type; a consumer that cares can tell the two
# apart from is_active in the payload.
@receiver(post_save, sender=User)
def handle_user_save(sender, instance, created, **kwargs):
    event_type = 'user.created' if created else 'user.updated'
    payload = {
        'id': instance.pk,
        'email': instance.email,
        'full_name': instance.full_name,
        'first_name': instance.first_name,
        'last_name': instance.last_name,
        'is_active': instance.is_active,
        'is_staff': instance.is_staff,
        'is_superuser': instance.is_superuser,
        'date_joined': instance.date_joined.isoformat() if instance.date_joined else None,
        'last_login': instance.last_login.isoformat() if instance.last_login else None,
        # Set by RegisterView on a fresh self-registration, never persisted
        # on the model itself — absent (None) on every other save, update
        # included, so core/'s UserConsumerService only ever applies it on
        # the 'created' branch.
        'role_key': getattr(instance, '_registration_role_key', None),
        'timestamp': timezone.now().isoformat(),
    }
    try:
        record_event(event_type=event_type, payload=payload)
        logger.info(f"Recorded outbox event '{event_type}' for User {instance.pk}")
    except Exception:
        logger.exception(f"Failed to record outbox event '{event_type}' for User {instance.pk}")


@receiver(post_delete, sender=User)
def handle_user_delete(sender, instance, **kwargs):
    payload = {
        'id': instance.pk,
        'email': instance.email,
        'timestamp': timezone.now().isoformat(),
    }
    try:
        record_event(event_type='user.deleted', payload=payload)
        logger.info(f"Recorded outbox event 'user.deleted' for User {instance.pk}")
    except Exception:
        logger.exception(f"Failed to record outbox event 'user.deleted' for User {instance.pk}")
