from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from django.contrib.auth.models import AnonymousUser
from django.core import signing

from .models import User


@database_sync_to_async
def _get_active_user(user_id):
    try:
        user = User.objects.get(pk=int(user_id))
    except (User.DoesNotExist, TypeError, ValueError):
        return AnonymousUser()
    return user if user.is_active else AnonymousUser()


class RealtimeTicketAuthMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        scope = dict(scope)
        query = parse_qs(scope.get('query_string', b'').decode('utf-8'))
        ticket = query.get('ticket', [None])[0]
        user = AnonymousUser()

        if ticket:
            try:
                claims = signing.loads(
                    ticket,
                    salt='core.realtime.websocket',
                    max_age=60,
                )
            except signing.BadSignature:
                pass
            else:
                if isinstance(claims, dict):
                    user = await _get_active_user(claims.get('user_id'))

        scope['user'] = user
        return await self.app(scope, receive, send)
