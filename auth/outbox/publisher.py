import json

from django.conf import settings
from kombu import Connection, Exchange
from kombu.pools import connections, producers

# Shared connection object — pools are keyed by this.
_connection = Connection(
    getattr(settings, 'CELERY_BROKER_URL', 'amqp://guest:guest@localhost:5672//'),
    connect_timeout=5,
)

# Own exchange, distinct from jsw-kol-backend's 'kol.events' — same broker,
# different logical event stream, so the two never mix.
EVENTS_EXCHANGE = Exchange('dashboard.events', type='topic', durable=True)


def publish_event(event_type: str, payload: dict, source='auth-service'):
    """Publishes an event to RabbitMQ using the configured Celery broker."""
    routing_key = f'auth.{event_type}'
    buff = json.dumps(payload).encode()

    with connections[_connection].acquire(block=True, timeout=5) as conn:
        with producers[conn].acquire(block=True) as producer:
            producer.publish(
                buff,
                exchange=EVENTS_EXCHANGE,
                routing_key=routing_key,
                declare=[EVENTS_EXCHANGE],  # idempotent: only declares if not exists
                serializer='json',
                delivery_mode=2,  # persistent: survives RabbitMQ restart
                retry=True,
                retry_policy={
                    'max_retries': 3,
                    'interval_start': 0.5,
                    'interval_step': 1.0,
                    'interval_max': 5.0,
                    'errback': _on_retry_error,
                },
                headers={
                    'event_type': event_type,
                    'source': source,
                    'version': '1',
                },
                content_type='application/json',
            )


def _on_retry_error(exc, interval):
    import logging
    logger = logging.getLogger(__name__)
    logger.warning('RabbitMQ publish failed, retrying in %.1fs: %s', interval, exc)
