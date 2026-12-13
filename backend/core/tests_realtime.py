from urllib.parse import urlencode

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from channels.testing import WebsocketCommunicator
from django.core import signing
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from backend.asgi import application
from core.models import Booking, User, VendorProfile, VenueOwnerProfile


class RealtimeTicketTests(TestCase):
    def test_ticket_endpoint_requires_existing_token_authentication(self):
        response = APIClient().post('/api/auth/realtime-ticket/', {}, format='json')
        self.assertEqual(response.status_code, 401)

    def test_ticket_is_signed_for_authenticated_user(self):
        user = User.objects.create_user(
            username='realtime-ticket-user',
            email='realtime-ticket@example.com',
            password='TestPassword123!',
        )
        token = Token.objects.create(user=user)
        response = APIClient().post(
            '/api/auth/realtime-ticket/',
            {},
            format='json',
            HTTP_AUTHORIZATION=f'Token {token.key}',
        )

        self.assertEqual(response.status_code, 200)
        claims = signing.loads(
            response.data['ticket'],
            salt='core.realtime.websocket',
            max_age=60,
        )
        self.assertEqual(claims['user_id'], user.pk)

    def test_booking_events_are_scheduled_after_database_save(self):
        customer = User.objects.create_user(
            username='realtime-booking-user',
            email='realtime-booking@example.com',
            password='TestPassword123!',
        )
        booking_data = {
            'customer': customer,
            'event_type': 'Wedding',
            'event_date': '2027-01-15',
            'guest_count': 30,
            'total_price': 1000,
        }

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            booking = Booking.objects.create(**booking_data)

        self.assertEqual(booking.status, 'PENDING')
        self.assertEqual(len(callbacks), 1)

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            booking.event_title = 'Updated event title'
            booking.save(update_fields=['event_title'])
        self.assertEqual(callbacks, [])

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            booking.status = 'APPROVED'
            booking.save(update_fields=['status', 'updated_at'])
        self.assertEqual(len(callbacks), 1)


@override_settings(CHANNEL_LAYERS={
    'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'},
})
class RealtimeWebsocketTests(TransactionTestCase):
    def test_vendor_verification_updates_reach_the_provider(self):
        provider = User.objects.create_user(
            username='realtime-vendor-verification',
            email='realtime-vendor-verification@example.com',
            password='TestPassword123!',
            role='VENDOR',
            is_vendor=True,
        )
        vendor = VendorProfile.objects.create(
            user=provider,
            business_name='Realtime Verification Vendor',
            vendor_type='Catering',
            description='Realtime verification test',
            location='Nairobi',
        )
        ticket = signing.dumps(
            {'user_id': provider.pk},
            salt='core.realtime.websocket',
            compress=True,
        )

        async def exercise_verification_update():
            socket = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": ticket})}',
            )
            connected, _ = await socket.connect()
            self.assertTrue(connected)

            def approve_vendor():
                profile = VendorProfile.objects.get(pk=vendor.pk)
                profile.verification_status = 'APPROVED'
                profile.is_verified = True
                profile.save(update_fields=['verification_status', 'is_verified'])

            await async_to_sync_in_async(approve_vendor)
            event = await socket.receive_json_from()
            self.assertEqual(event['type'], 'PROVIDER_PROFILE_VERIFICATION_UPDATED')
            self.assertEqual(event['provider_profile_type'], 'vendor')
            self.assertEqual(event['provider_profile_id'], vendor.pk)
            self.assertEqual(event['verification_status'], 'APPROVED')
            self.assertTrue(event['is_verified'])
            await socket.disconnect()

        async_to_sync(exercise_verification_update)()

    def test_venue_owner_verification_updates_reach_the_provider(self):
        provider = User.objects.create_user(
            username='realtime-owner-verification',
            email='realtime-owner-verification@example.com',
            password='TestPassword123!',
            role='VENUE_OWNER',
            is_venue_owner=True,
        )
        owner = VenueOwnerProfile.objects.create(
            user=provider,
            business_name='Realtime Verification Owner',
        )
        ticket = signing.dumps(
            {'user_id': provider.pk},
            salt='core.realtime.websocket',
            compress=True,
        )

        async def exercise_verification_update():
            socket = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": ticket})}',
            )
            connected, _ = await socket.connect()
            self.assertTrue(connected)

            def approve_owner():
                profile = VenueOwnerProfile.objects.get(pk=owner.pk)
                profile.verification_status = 'APPROVED'
                profile.is_verified = True
                profile.save(update_fields=['verification_status', 'is_verified'])

            await async_to_sync_in_async(approve_owner)
            event = await socket.receive_json_from()
            self.assertEqual(event['type'], 'PROVIDER_PROFILE_VERIFICATION_UPDATED')
            self.assertEqual(event['provider_profile_type'], 'venue_owner')
            self.assertEqual(event['provider_profile_id'], owner.pk)
            self.assertEqual(event['verification_status'], 'APPROVED')
            self.assertTrue(event['is_verified'])
            await socket.disconnect()

    def test_booking_create_and_status_change_reach_customer_and_provider(self):
        customer = User.objects.create_user(
            username='realtime-booking-customer',
            email='realtime-booking-customer@example.com',
            password='TestPassword123!',
        )
        provider = User.objects.create_user(
            username='realtime-booking-provider',
            email='realtime-booking-provider@example.com',
            password='TestPassword123!',
            role='VENDOR',
            is_vendor=True,
        )
        vendor = VendorProfile.objects.create(
            user=provider,
            business_name='Realtime Provider',
            vendor_type='Catering',
            description='Realtime test provider',
            location='Nairobi',
        )
        customer_ticket = signing.dumps(
            {'user_id': customer.pk},
            salt='core.realtime.websocket',
            compress=True,
        )
        provider_ticket = signing.dumps(
            {'user_id': provider.pk},
            salt='core.realtime.websocket',
            compress=True,
        )

        async def exercise_booking_flow():
            customer_socket = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": customer_ticket})}',
            )
            provider_socket = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": provider_ticket})}',
            )
            customer_connected, _ = await customer_socket.connect()
            provider_connected, _ = await provider_socket.connect()
            self.assertTrue(customer_connected)
            self.assertTrue(provider_connected)

            booking = await async_to_sync_in_async(
                Booking.objects.create,
                customer=customer,
                vendor=vendor,
                event_type='Wedding',
                event_date='2027-01-15',
                guest_count=30,
                total_price=1000,
            )
            new_booking_event = await provider_socket.receive_json_from()
            self.assertEqual(new_booking_event['type'], 'NEW_BOOKING')
            self.assertEqual(new_booking_event['booking_id'], booking.pk)
            self.assertTrue(await customer_socket.receive_nothing(timeout=0.1))

            def approve_booking():
                booking_row = Booking.objects.get(pk=booking.pk)
                booking_row.status = 'APPROVED'
                booking_row.save(update_fields=['status', 'updated_at'])

            await async_to_sync_in_async(approve_booking)
            customer_event = await customer_socket.receive_json_from()
            provider_event = await provider_socket.receive_json_from()
            self.assertEqual(customer_event['type'], 'BOOKING_STATUS_UPDATED')
            self.assertEqual(provider_event['type'], 'BOOKING_STATUS_UPDATED')
            self.assertEqual(customer_event['booking_id'], booking.pk)
            self.assertEqual(provider_event['status'], 'APPROVED')
            await customer_socket.disconnect()
            await provider_socket.disconnect()

        async_to_sync(exercise_booking_flow)()

    def test_events_are_delivered_only_to_the_authenticated_users_group(self):
        first_user = User.objects.create_user(
            username='realtime-first-user',
            email='realtime-first@example.com',
            password='TestPassword123!',
        )
        second_user = User.objects.create_user(
            username='realtime-second-user',
            email='realtime-second@example.com',
            password='TestPassword123!',
        )
        first_ticket = signing.dumps(
            {'user_id': first_user.pk},
            salt='core.realtime.websocket',
            compress=True,
        )
        second_ticket = signing.dumps(
            {'user_id': second_user.pk},
            salt='core.realtime.websocket',
            compress=True,
        )

        async def exercise_connections():
            first = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": first_ticket})}',
            )
            second = WebsocketCommunicator(
                application,
                f'/ws/dashboard/?{urlencode({"ticket": second_ticket})}',
            )
            first_connected, _ = await first.connect()
            second_connected, _ = await second.connect()
            self.assertTrue(first_connected)
            self.assertTrue(second_connected)

            payload = {
                'event_id': 'private-booking-event',
                'type': 'NEW_BOOKING',
                'booking_id': 123,
            }
            await get_channel_layer().group_send(
                f'user_{first_user.pk}',
                {'type': 'realtime.event', 'payload': payload},
            )

            self.assertEqual(await first.receive_json_from(), payload)
            self.assertTrue(await second.receive_nothing(timeout=0.1))
            await first.disconnect()
            await second.disconnect()

        async_to_sync(exercise_connections)()


async def async_to_sync_in_async(function, **kwargs):
    from channels.db import database_sync_to_async

    return await database_sync_to_async(function)(**kwargs)
