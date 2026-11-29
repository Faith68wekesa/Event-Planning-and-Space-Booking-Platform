import logging
import uuid

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction
from django.utils import timezone

logger = logging.getLogger(__name__)


def publish_realtime_event(
    event_type,
    *,
    user_ids=(),
    include_admin=False,
    message='',
    **data,
):
    recipients = tuple({int(user_id) for user_id in user_ids if user_id})
    payload = {
        'event_id': str(uuid.uuid4()),
        'type': event_type,
        'message': message,
        'timestamp': timezone.now().isoformat(),
        **data,
    }
    transaction.on_commit(
        lambda: _send_realtime_event(payload, recipients, include_admin),
        robust=True,
    )


def _send_realtime_event(payload, user_ids, include_admin):
    channel_layer = get_channel_layer()
    if channel_layer is None:
        logger.error('Cannot publish realtime event: channel layer is unavailable.')
        return

    groups = {f'user_{user_id}' for user_id in user_ids}
    if include_admin:
        groups.add('role_admin')

    for group in groups:
        try:
            async_to_sync(channel_layer.group_send)(
                group,
                {'type': 'realtime.event', 'payload': payload},
            )
        except Exception:
            logger.exception('Failed to publish realtime event to group %s.', group)
