from outbox.models import OutboxEvent


def record_event(event_type: str, payload: dict) -> OutboxEvent:
    """Write an outbox event row. Must be called inside an active
    transaction.atomic() block (or Django's default autocommit-per-save,
    which the User signals below rely on) for the outbox guarantee to hold.
    """
    return OutboxEvent.objects.create(event_type=event_type, payload=payload)
