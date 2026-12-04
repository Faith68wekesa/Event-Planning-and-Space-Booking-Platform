import uuid
from unittest import mock

from django.db import DatabaseError
from django.test import TestCase
from django.utils import timezone
from datetime import timedelta
from rest_framework.test import APIClient
from core.models import User, Venue, VendorProfile, VenueOwnerProfile, Booking, UserInteraction
from core.views import _record_booking_interaction


class InteractionTrackingAndAnalyticsTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_tester',
            email='admin@locyfy.com',
            password='Password123!',
            role='ADMIN',
            is_staff=True
        )
        self.customer = User.objects.create_user(
            username='customer_jane',
            email='jane@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True
        )
        self.vendor_user = User.objects.create_user(
            username='vendor_bob',
            email='bob@example.com',
            password='Password123!',
            role='VENDOR',
            is_vendor=True
        )
        self.vendor_profile = VendorProfile.objects.create(
            user=self.vendor_user,
            business_name='Bob Photography',
            vendor_type='Photography',
            description='Elite wedding photography',
            location='Nairobi'
        )
        self.owner_user = User.objects.create_user(
            username='owner_alice',
            email='alice@example.com',
            password='Password123!',
            role='VENUE_OWNER',
            is_venue_owner=True
        )
        self.owner_profile = VenueOwnerProfile.objects.create(
            user=self.owner_user,
            business_name='Alice Gardens',
            location='Nairobi'
        )
        self.venue = Venue.objects.create(
            owner=self.owner_profile,
            title='Alice Grand Hall',
            category='WEDDING',
            location='Nairobi',
            capacity=300,
            price_per_day=50000,
            approval_status='APPROVED',
            is_verified=True
        )

    def test_record_search_interaction(self):
        url = '/api/analytics/track/'
        payload = {
            'event_type': 'SEARCH',
            'search_query': 'Nairobi Garden Weddings',
            'category': 'WEDDING',
            'location_filter': 'Nairobi',
            'session_id': 'anon-sess-12345'
        }
        res = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res.status_code, 201)
        interaction = UserInteraction.objects.get(
            event_type='SEARCH',
            search_query='Nairobi Garden Weddings',
        )
        self.assertIsNone(interaction.user)
        self.assertIsNone(interaction.venue)
        self.assertEqual(interaction.session_id, 'anon-sess-12345')

    def test_listing_view_idempotency_deduplicates_retries_not_repeated_activity(self):
        url = '/api/analytics/track/'
        payload = {
            'event_type': 'LISTING_VIEW',
            'venue': self.venue.id,
            'session_id': 'session-xyz-987'
        }
        event_id = str(uuid.uuid4())
        payload['client_event_id'] = event_id
        res1 = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res1.status_code, 201)

        res2 = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()['id'], res1.json()['id'])
        self.assertEqual(UserInteraction.objects.filter(venue=self.venue, event_type='LISTING_VIEW').count(), 1)

        payload['client_event_id'] = str(uuid.uuid4())
        res3 = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res3.status_code, 201)
        self.assertEqual(UserInteraction.objects.filter(venue=self.venue, event_type='LISTING_VIEW').count(), 2)

    def test_idempotency_key_cannot_be_reused_for_a_different_event(self):
        event_id = str(uuid.uuid4())
        first_response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'LISTING_CLICK',
                'venue': self.venue.id,
                'client_event_id': event_id,
            },
            content_type='application/json',
        )
        conflict_response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'LISTING_VIEW',
                'venue': self.venue.id,
                'client_event_id': event_id,
            },
            content_type='application/json',
        )

        self.assertEqual(first_response.status_code, 201)
        self.assertEqual(conflict_response.status_code, 409)
        self.assertEqual(UserInteraction.objects.count(), 1)

    def test_context_and_booking_form_events_share_the_idempotency_policy(self):
        events = [
            {'event_type': 'SEARCH', 'search_query': 'wedding venue'},
            {'event_type': 'CATEGORY_INTEREST', 'category': 'WEDDING'},
            {'event_type': 'BOOKING_FORM_OPEN', 'venue': self.venue.id},
        ]
        for event in events:
            with self.subTest(event_type=event['event_type']):
                payload = {
                    **event,
                    'client_event_id': str(uuid.uuid4()),
                    'session_id': 'repeatable-session',
                }
                first_response = self.client.post(
                    '/api/analytics/track/',
                    payload,
                    content_type='application/json',
                )
                retry_response = self.client.post(
                    '/api/analytics/track/',
                    payload,
                    content_type='application/json',
                )

                self.assertEqual(first_response.status_code, 201)
                self.assertEqual(retry_response.status_code, 200)
                self.assertEqual(retry_response.json()['id'], first_response.json()['id'])

    def test_invalid_event_type_rejected(self):
        url = '/api/analytics/track/'
        payload = {'event_type': 'INVENTED_EVENT'}
        res = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res.status_code, 400)

    def test_invalid_venue_reference_rejected(self):
        url = '/api/analytics/track/'
        payload = {'event_type': 'LISTING_VIEW', 'venue': 999999}
        res = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(res.status_code, 400)

    def test_recommendation_feedback_requires_login(self):
        response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'RECOMMENDATION_FEEDBACK',
                'venue': self.venue.id,
                'metadata': {'feedback': 'RELEVANT'},
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 403)

    def test_recommendation_feedback_history_is_retained_and_retries_are_idempotent(self):
        self.client.force_login(self.customer)
        url = '/api/analytics/track/'
        payload = {
            'event_type': 'RECOMMENDATION_FEEDBACK',
            'venue': self.venue.id,
            'search_query': 'wedding garden',
            'metadata': {'feedback': 'RELEVANT'},
            'client_event_id': str(uuid.uuid4()),
        }

        first_response = self.client.post(
            url,
            payload,
            content_type='application/json',
        )
        self.assertEqual(first_response.status_code, 201)

        payload['client_event_id'] = str(uuid.uuid4())
        payload['metadata'] = {'feedback': 'NOT_RELEVANT'}
        second_response = self.client.post(
            url,
            payload,
            content_type='application/json',
        )
        self.assertEqual(second_response.status_code, 201)
        retry_response = self.client.post(url, payload, content_type='application/json')
        self.assertEqual(retry_response.status_code, 200)
        self.assertEqual(retry_response.json()['id'], second_response.json()['id'])
        interactions = UserInteraction.objects.filter(
            user=self.customer,
            venue=self.venue,
            event_type='RECOMMENDATION_FEEDBACK',
        )
        self.assertEqual(interactions.count(), 2)
        self.assertEqual(
            set(interactions.values_list('metadata__feedback', flat=True)),
            {'RELEVANT', 'NOT_RELEVANT'},
        )

    def test_caller_supplied_user_ids_do_not_attribute_anonymous_interactions(self):
        response = self.client.post(
            '/api/analytics/track/?user_id={}'.format(self.customer.id),
            {
                'event_type': 'LISTING_CLICK',
                'venue': self.venue.id,
                'user': self.customer.id,
                'session_id': 'untrusted-session',
            },
            content_type='application/json',
            HTTP_X_USER_ID=str(self.customer.id),
        )

        self.assertEqual(response.status_code, 201)
        interaction = UserInteraction.objects.get(pk=response.json()['id'])
        self.assertIsNone(interaction.user)
        self.assertEqual(interaction.session_id, 'untrusted-session')

    def test_authenticated_active_customer_is_attributed(self):
        self.client.force_login(self.customer)
        response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'LISTING_CLICK',
                'venue': self.venue.id,
                'session_id': 'customer-session',
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 201)
        interaction = UserInteraction.objects.get(pk=response.json()['id'])
        self.assertEqual(interaction.user, self.customer)

    def test_authenticated_customer_cannot_override_trusted_actor(self):
        other_customer = User.objects.create_user(
            username='customer_other',
            email='other@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
        )
        self.client.force_login(self.customer)
        response = self.client.post(
            f'/api/analytics/track/?user_id={other_customer.id}',
            {
                'event_type': 'LISTING_CLICK',
                'venue': self.venue.id,
                'user': other_customer.id,
            },
            content_type='application/json',
            HTTP_X_USER_ID=str(other_customer.id),
        )

        self.assertEqual(response.status_code, 201)
        interaction = UserInteraction.objects.get(pk=response.json()['id'])
        self.assertEqual(interaction.user, self.customer)

    def test_inactive_customer_is_not_attributed(self):
        inactive_customer = User.objects.create_user(
            username='inactive_customer',
            email='inactive@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
            is_active=False,
        )
        client = APIClient()
        client.force_authenticate(user=inactive_customer)
        response = client.post(
            '/api/analytics/track/',
            {'event_type': 'LISTING_VIEW', 'venue': self.venue.id},
            format='json',
        )

        self.assertEqual(response.status_code, 201)
        interaction = UserInteraction.objects.get(pk=response.json()['id'])
        self.assertIsNone(interaction.user)

    def test_provider_and_admin_interactions_do_not_enter_customer_histories(self):
        for account in (self.vendor_user, self.admin):
            with self.subTest(role=account.role):
                self.client.force_login(account)
                response = self.client.post(
                    '/api/analytics/track/',
                    {
                        'event_type': 'LISTING_VIEW',
                        'venue': self.venue.id,
                        'session_id': 'provider-session',
                    },
                    content_type='application/json',
                )
                self.assertEqual(response.status_code, 201)
                interaction = UserInteraction.objects.get(pk=response.json()['id'])
                self.assertIsNone(interaction.user)
        self.client.logout()

    def test_service_interaction_uses_linked_venue_type(self):
        service = Venue.objects.create(
            vendor=self.vendor_profile,
            listing_type='SERVICE',
            title='Bob Photography Service',
            category='PHOTOGRAPHY',
            location='Nyeri County, Kenya',
            capacity=0,
            price_per_day=30000,
        )
        self.client.force_login(self.customer)
        response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'LISTING_VIEW',
                'venue': service.id,
                'listing_type': 'VENUE',
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 201)
        interaction = UserInteraction.objects.get(pk=response.json()['id'])
        self.assertEqual(interaction.listing_type, 'SERVICE')
        self.assertEqual(interaction.venue, service)

    def test_booking_remains_authoritative_and_booking_log_is_idempotent(self):
        service = Venue.objects.create(
            vendor=self.vendor_profile,
            listing_type='SERVICE',
            title='Bob Photography Service',
            category='PHOTOGRAPHY',
            location='Nyeri County, Kenya',
            capacity=0,
            price_per_day=30000,
        )
        booking = Booking.objects.create(
            customer=self.customer,
            venue=service,
            event_type='Wedding',
            event_date=timezone.localdate() + timedelta(days=14),
            guest_count=100,
            total_price=50000,
            status='APPROVED',
        )

        _record_booking_interaction(
            booking,
            'BOOKING_STATUS_CHANGE',
            old_status='PENDING',
            new_status='APPROVED',
        )
        _record_booking_interaction(
            booking,
            'BOOKING_STATUS_CHANGE',
            old_status='PENDING',
            new_status='APPROVED',
        )

        booking.refresh_from_db()
        self.assertEqual(booking.status, 'APPROVED')
        self.assertEqual(
            UserInteraction.objects.filter(
                event_type='BOOKING_STATUS_CHANGE',
                venue=service,
            ).count(),
            1,
        )
        interaction = UserInteraction.objects.get(
            event_type='BOOKING_STATUS_CHANGE',
            venue=service,
        )
        self.assertEqual(interaction.listing_type, 'SERVICE')

    def test_booking_survives_interaction_logging_database_failure(self):
        booking = Booking.objects.create(
            customer=self.customer,
            venue=self.venue,
            event_type='Wedding',
            event_date=timezone.localdate() + timedelta(days=14),
            guest_count=100,
            total_price=50000,
            status='PENDING',
        )

        with mock.patch.object(
            UserInteraction.objects,
            'get_or_create',
            side_effect=DatabaseError('interaction storage unavailable'),
        ):
            _record_booking_interaction(booking, 'BOOKING_SUBMITTED')

        booking.refresh_from_db()
        self.assertEqual(booking.status, 'PENDING')
        self.assertTrue(Booking.objects.filter(pk=booking.pk).exists())
        self.assertFalse(
            UserInteraction.objects.filter(
                event_type='BOOKING_SUBMITTED',
            ).exists()
        )

    def test_recommendation_feedback_rejects_unknown_label(self):
        self.client.force_login(self.customer)
        response = self.client.post(
            '/api/analytics/track/',
            {
                'event_type': 'RECOMMENDATION_FEEDBACK',
                'venue': self.venue.id,
                'metadata': {'feedback': 'MAYBE'},
            },
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 400)

    def test_admin_analytics_authorization(self):
        # An unauthenticated request must be denied,
        # even if it supplies an administrator's ID.
        res_unauthorized = self.client.get(
            '/api/analytics/admin/',
            HTTP_X_USER_ID=str(self.admin.id)
        )
        self.assertEqual(res_unauthorized.status_code, 403)

        # An authenticated customer must be denied.
        self.client.force_login(self.customer)
        res_denied = self.client.get('/api/analytics/admin/')
        self.assertEqual(res_denied.status_code, 403)

        # An authenticated administrator should succeed.
        self.client.force_login(self.admin)
        res_admin = self.client.get('/api/analytics/admin/')
        self.assertEqual(res_admin.status_code, 200)

        data = res_admin.json()
        self.assertIn('summary', data)
        self.assertIn('funnel', data)
        self.assertIn('trends', data)

    def test_vendor_analytics_isolation(self):
        # Alice should NOT be allowed to view Bob's vendor analytics
        res_forbidden = self.client.get(f'/api/analytics/vendor/{self.vendor_profile.id}/', HTTP_X_USER_ID=str(self.owner_user.id))
        self.assertEqual(res_forbidden.status_code, 403)

        # Bob can view his own analytics
        self.client.force_login(self.vendor_user)
        res_allowed = self.client.get(f'/api/analytics/vendor/{self.vendor_profile.id}/')
        self.assertEqual(res_allowed.status_code, 200)
        self.assertEqual(res_allowed.json().get('vendor_id'), self.vendor_profile.id)

    def test_vendor_analytics_reports_confirmed_bookings_per_listing(self):
        service = Venue.objects.create(
            vendor=self.vendor_profile,
            listing_type='SERVICE',
            title='Bob Photography Service',
            category='PHOTOGRAPHY',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=30000,
        )
        Booking.objects.create(
            customer=self.customer,
            venue=service,
            event_type='Wedding Reception',
            event_date=(timezone.localdate() + timedelta(days=14)),
            guest_count=100,
            total_price=30000,
            status='APPROVED',
        )

        self.client.force_login(self.vendor_user)
        response = self.client.get(
            f'/api/analytics/vendor/{self.vendor_profile.id}/',
            {'preset': '30d'},
        )

        self.assertEqual(response.status_code, 200)
        performance = next(
            item for item in response.json()['service_performance']
            if item['id'] == service.id
        )
        self.assertEqual(performance['requests'], 1)
        self.assertEqual(performance['confirmed_bookings'], 1)

    def test_venue_owner_analytics_isolation(self):
        # Bob cannot view Alice's venue owner analytics
        res_forbidden = self.client.get(f'/api/analytics/venue-owner/{self.owner_profile.id}/', HTTP_X_USER_ID=str(self.vendor_user.id))
        self.assertEqual(res_forbidden.status_code, 403)

        # Alice can view her own analytics
        self.client.force_login(self.owner_user)
        res_allowed = self.client.get(f'/api/analytics/venue-owner/{self.owner_profile.id}/')
        self.assertEqual(res_allowed.status_code, 200)
        self.assertEqual(res_allowed.json().get('owner_id'), self.owner_profile.id)

    def test_csv_exports(self):
        # Admin CSV export requires an authenticated administrator.
        self.client.force_login(self.admin)
        res_admin_csv = self.client.get('/api/analytics/admin/export-csv/')
        self.assertEqual(res_admin_csv.status_code, 200)
        self.assertEqual(res_admin_csv['Content-Type'], 'text/csv')

        # Log out before testing the existing vendor and owner flows.
        self.client.logout()

        self.client.force_login(self.vendor_user)
        res_vendor_csv = self.client.get(
            f'/api/analytics/vendor/{self.vendor_profile.id}/export-csv/'
        )
        self.assertEqual(res_vendor_csv.status_code, 200)
        self.assertEqual(res_vendor_csv['Content-Type'], 'text/csv')

        self.client.force_login(self.owner_user)
        res_owner_csv = self.client.get(
            f'/api/analytics/venue-owner/{self.owner_profile.id}/export-csv/'
        )
        self.assertEqual(res_owner_csv.status_code, 200)
        self.assertEqual(res_owner_csv['Content-Type'], 'text/csv')
