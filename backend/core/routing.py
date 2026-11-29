from django.urls import path

from .consumers import RealtimeConsumer

websocket_urlpatterns = [
    path('ws/dashboard/', RealtimeConsumer.as_asgi()),
]
