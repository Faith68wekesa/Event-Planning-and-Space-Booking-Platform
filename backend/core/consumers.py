from channels.generic.websocket import AsyncJsonWebsocketConsumer


class RealtimeConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        user = self.scope.get('user')
        if not user or not user.is_authenticated or not user.is_active:
            await self.close(code=4401)
            return

        self.user_group = f'user_{user.pk}'
        await self.channel_layer.group_add(self.user_group, self.channel_name)

        self.admin_group = None
        if user.role == 'ADMIN' or user.is_staff or user.is_superuser:
            self.admin_group = 'role_admin'
            await self.channel_layer.group_add(self.admin_group, self.channel_name)

        await self.accept()

    async def disconnect(self, close_code):
        user_group = getattr(self, 'user_group', None)
        if user_group:
            await self.channel_layer.group_discard(user_group, self.channel_name)

        admin_group = getattr(self, 'admin_group', None)
        if admin_group:
            await self.channel_layer.group_discard(admin_group, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if content.get('type') == 'PING':
            await self.send_json({'type': 'PONG'})

    async def realtime_event(self, event):
        await self.send_json(event['payload'])
