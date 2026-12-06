from datetime import date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import (
    Booking,
    Payment,
    PayoutAttempt,
    ProviderAvailabilitySetting,
    Review,
    User,
    UserInteraction,
    Venue,
    VenueOwnerProfile,
    VendorProfile,
)


NAIROBI = ZoneInfo('Africa/Nairobi')
REPORTS_URL = '/api/provider/reports/'
EXPORT_URL = '/api/provider/reports/export/'
REPORT_CATEGORIES = (
    'performance',
    'listings',
    'bookings',
    'earnings',
    'payouts',
    'reviews',
    'cancellations',
    'availability',
)


class ProviderReportsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.provider = self.create_provider('provider_report_user', 'VENUE_OWNER')
        self.other_provider = self.create_provider('other_report_user', 'VENDOR')
        self.customer = User.objects.create_user(
            username='provider_report_customer',
            email='provider-report-customer@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
        )
        self.venue = self.create_listing(self.provider, 'Provider Report Venue')
        self.other_venue = self.create_listing(
            self.other_provider,
            'Other Provider Service',
            listing_type='SERVICE',
        )
        self.client.force_authenticate(user=self.provider)

    def create_provider(self, username, role):
        user = User.objects.create_user(
            username=username,
            email=f'{username}@example.com',
            password='Password123!',
            role=role,
            is_vendor=role == 'VENDOR',
            is_venue_owner=role == 'VENUE_OWNER',
        )
        if role == 'VENDOR':
            VendorProfile.objects.create(
                user=user,
                business_name=f'{username} business',
                vendor_type='Catering',
                description='Provider reports test profile',
                location='Nyeri',
            )
        else:
            VenueOwnerProfile.objects.create(
                user=user,
                business_name=f'{username} business',
                location='Nyeri',
            )
        return user

    def create_listing(self, provider, title, listing_type='VENUE'):
        owner = VenueOwnerProfile.objects.filter(user=provider).first()
        vendor = VendorProfile.objects.filter(user=provider).first()
        return Venue.objects.create(
            owner=owner,
            vendor=vendor,
            title=title,
            listing_type=listing_type,
            category='WEDDING',
            location='Nyeri',
            capacity=80,
            price_per_day=Decimal('25000.00'),
            approval_status='APPROVED',
        )

    def set_timestamp(self, model, instance, field, value):
        timestamp = timezone.make_aware(datetime.combine(value, time(hour=12)), NAIROBI)
        model.objects.filter(pk=instance.pk).update(**{field: timestamp})
        instance.refresh_from_db()
        return timestamp

    def create_booking(self, venue=None, status='PENDING', event_date=date(2026, 3, 15)):
        booking = Booking.objects.create(
            customer=self.customer,
            venue=venue or self.venue,
            event_title='Report Test Event',
            event_type='Wedding',
            event_date=event_date,
            guest_count=25,
            total_price=Decimal('25000.00'),
            status=status,
        )
        self.set_timestamp(Booking, booking, 'created_at', event_date)
        return booking

    def create_payment(
        self,
        booking,
        checkout_id,
        amount,
        status='SUCCESS',
        commission=None,
        provider_net=None,
        payout_status='NOT_STARTED',
        simulated=False,
    ):
        payment = Payment.objects.create(
            booking=booking,
            checkout_request_id=checkout_id,
            customer_phone='254700000001',
            amount=Decimal(amount),
            commission_amount=Decimal(commission) if commission is not None else None,
            provider_payout_amount=Decimal(provider_net) if provider_net is not None else None,
            payout_status=payout_status,
            payout_phone='254700000002',
            payout_reference=f'payout-{checkout_id}' if payout_status == 'PAID' else '',
            status=status,
            paid_at=timezone.make_aware(datetime(2026, 3, 15, 12), NAIROBI) if status == 'SUCCESS' else None,
            paid_out_at=timezone.make_aware(datetime(2026, 3, 15, 13), NAIROBI) if payout_status == 'PAID' else None,
            is_simulated=simulated,
            mpesa_receipt_number=checkout_id.upper() if status == 'SUCCESS' else '',
        )
        self.set_timestamp(Payment, payment, 'created_at', date(2026, 3, 15))
        return payment

    def get_report(self, category, **params):
        return self.client.get(
            REPORTS_URL,
            {'category': category, **params},
        )

    def summary_value(self, response, key):
        return next(item['value'] for item in response.data['summary'] if item['key'] == key)

    def test_authentication_and_all_report_categories(self):
        protected_endpoints = (
            REPORTS_URL,
            f'{EXPORT_URL}csv/',
            f'{EXPORT_URL}pdf/',
        )
        self.client.force_authenticate(user=None)
        for endpoint in protected_endpoints:
            response = self.client.get(endpoint, {
                'category': 'bookings',
                'period': 'daily',
                'date': '2026-03-15',
            })
            self.assertEqual(response.status_code, 401)

        self.client.force_authenticate(user=self.customer)
        for endpoint in protected_endpoints:
            response = self.client.get(endpoint, {
                'category': 'bookings',
                'period': 'daily',
                'date': '2026-03-15',
            })
            self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=self.provider)
        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.get_report(
                    category,
                    period='daily',
                    date='2026-03-15',
                )
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(response.data['category'], category)
                self.assertIn('summary', response.data)
                self.assertIn('columns', response.data)
                self.assertIn('results', response.data)
                self.assertIn('pagination', response.data)

    def test_reports_ignore_supplied_provider_identity_and_reject_foreign_listing(self):
        own_booking = self.create_booking()
        other_booking = self.create_booking(venue=self.other_venue)

        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.client.get(
                    REPORTS_URL,
                    {
                        'category': category,
                        'period': 'daily',
                        'date': '2026-03-15',
                        'provider_id': self.other_provider.pk,
                        'user_id': self.other_provider.pk,
                    },
                    HTTP_X_USER_ID=str(self.other_provider.pk),
                )
                self.assertEqual(response.status_code, 200)
                serialized = str(response.data['results'])
                self.assertNotIn(self.other_venue.title, serialized)
                if category == 'bookings':
                    self.assertEqual(
                        [row['booking_reference'] for row in response.data['results']],
                        [f'#{own_booking.pk}'],
                    )
                    self.assertNotIn(f'#{other_booking.pk}', serialized)
                if category == 'availability':
                    self.assertNotIn(f'#{other_booking.pk}', serialized)

        response = self.get_report(
            'bookings',
            period='daily',
            date='2026-03-15',
            listing_id=self.other_venue.pk,
        )
        self.assertEqual(response.status_code, 400)

        vendor_booking = self.create_booking(venue=self.other_venue, status='APPROVED')
        self.client.force_authenticate(user=self.other_provider)
        vendor_response = self.get_report(
            'bookings',
            period='daily',
            date='2026-03-15',
        )
        self.assertEqual(vendor_response.status_code, 200, vendor_response.data)
        self.assertEqual(
            [row['booking_reference'] for row in vendor_response.data['results']],
            [f'#{vendor_booking.pk}', f'#{other_booking.pk}'],
        )
        self.assertEqual(vendor_response.data['results'][0]['listing'], self.other_venue.title)

    @override_settings(PLATFORM_COMMISSION_RATE='0.10')
    def test_performance_overview_charts_and_activity_respect_booking_status(self):
        pending_booking = self.create_booking(status='PENDING')
        completed_booking = self.create_booking(status='COMPLETED')
        self.create_payment(pending_booking, 'pending-booking-paid', '5000.00')
        self.create_payment(
            completed_booking,
            'completed-booking-paid',
            '10000.00',
            commission='1000.00',
            provider_net='9000.00',
        )

        response = self.get_report(
            'performance',
            period='daily',
            date='2026-03-15',
            status='COMPLETED',
        )

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.summary_value(response, 'completed_bookings'), 1)
        self.assertEqual(self.summary_value(response, 'pending_bookings'), 0)
        self.assertEqual(self.summary_value(response, 'provider_net_earnings'), '9000.00')
        self.assertEqual(response.data['charts']['booking_performance'][0]['bookings'], 1)
        self.assertEqual(response.data['charts']['earnings_performance'][0]['provider_net'], '9000.00')
        self.assertEqual(
            response.data['charts']['booking_status_breakdown'],
            [
                {'label': 'Pending', 'status': 'PENDING', 'bookings': 0},
                {'label': 'Confirmed', 'status': 'APPROVED', 'bookings': 0},
                {'label': 'Completed', 'status': 'COMPLETED', 'bookings': 1},
                {'label': 'Cancelled', 'status': 'CANCELLED', 'bookings': 0},
            ],
        )
        self.assertEqual(
            [row['booking_reference'] for row in response.data['charts']['recent_booking_activity']],
            [f'#{completed_booking.pk}'],
        )
        self.assertEqual(
            response.data['charts']['top_performing_listings'],
            [{
                'listing': self.venue.title,
                'category': 'Wedding Gardens & Halls',
                'listing_type': 'Venue',
                'booking_count': 1,
                'provider_net_earnings': '9000.00',
            }],
        )

    @override_settings(PLATFORM_COMMISSION_RATE='0.10')
    def test_earnings_only_count_successful_real_collections_and_separate_payouts(self):
        booking = self.create_booking(status='APPROVED')
        self.create_payment(
            booking,
            'recorded-paid',
            '10000.00',
            commission='1000.00',
            provider_net='9000.00',
            payout_status='PAID',
        )
        self.create_payment(booking, 'legacy-paid', '2000.00')
        self.create_payment(booking, 'pending-payment', '5000.00', status='PENDING')
        self.create_payment(booking, 'failed-payment', '7000.00', status='FAILED')
        self.create_payment(booking, 'simulated-payment', '9000.00', simulated=True)

        response = self.get_report('earnings', period='daily', date='2026-03-15')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.summary_value(response, 'customer_payments'), '12000.00')
        self.assertEqual(self.summary_value(response, 'platform_commission'), '1200.00')
        self.assertEqual(self.summary_value(response, 'provider_net_earnings'), '10800.00')
        self.assertEqual(self.summary_value(response, 'actual_payouts'), '9000.00')
        self.assertEqual(self.summary_value(response, 'outstanding_balance'), '1800.00')
        self.assertEqual(self.summary_value(response, 'pending_payments'), 1)
        self.assertEqual(self.summary_value(response, 'failed_payments'), 1)
        self.assertEqual(self.summary_value(response, 'refund_tracking'), 'Not tracked in payment records')

        listing_report = self.get_report('listings', period='daily', date='2026-03-15')
        self.assertEqual(listing_report.status_code, 200, listing_report.data)
        self.assertEqual(listing_report.data['results'][0]['provider_net_earnings'], '10800.00')

    def test_payout_report_counts_payment_state_once_even_with_multiple_attempts(self):
        booking = self.create_booking()
        payment = self.create_payment(
            booking,
            'payout-history',
            '10000.00',
            commission='1000.00',
            provider_net='9000.00',
            payout_status='PAID',
        )
        first_attempt = PayoutAttempt.objects.create(
            payment=payment,
            attempt_number=1,
            amount=Decimal('9000.00'),
            phone='254700000002',
            status='FAILED',
        )
        second_attempt = PayoutAttempt.objects.create(
            payment=payment,
            attempt_number=2,
            amount=Decimal('9000.00'),
            phone='254700000002',
            status='PAID',
            transaction_id='B2C-RECEIPT-1',
        )
        request_time = timezone.make_aware(datetime(2026, 3, 15, 13), NAIROBI)
        PayoutAttempt.objects.filter(pk=first_attempt.pk).update(requested_at=request_time)
        PayoutAttempt.objects.filter(pk=second_attempt.pk).update(
            requested_at=request_time,
            completed_at=request_time,
        )

        response = self.get_report('payouts', period='daily', date='2026-03-15')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['pagination']['total_records'], 1)
        self.assertEqual(self.summary_value(response, 'successful_payouts'), 1)
        self.assertEqual(self.summary_value(response, 'total_paid_out'), '9000.00')
        self.assertEqual(response.data['results'][0]['payout_reference'], 'payout-payout-history')

    def test_reviews_cancellations_availability_and_listing_views_use_saved_records(self):
        booking = self.create_booking(status='CANCELLED')
        Booking.objects.filter(pk=booking.pk).update(
            cancelled_at=timezone.make_aware(datetime(2026, 3, 15, 14), NAIROBI),
            cancelled_by='PROVIDER',
            cancellation_reason='Schedule conflict',
        )
        review = Review.objects.create(
            user=self.customer,
            booking=booking,
            venue=self.venue,
            rating=5,
            comment='Great venue',
        )
        self.set_timestamp(Review, review, 'created_at', date(2026, 3, 15))
        interaction = UserInteraction.objects.create(
            event_type='LISTING_VIEW',
            venue=self.venue,
            listing_type='VENUE',
        )
        self.set_timestamp(UserInteraction, interaction, 'timestamp', date(2026, 3, 15))
        ProviderAvailabilitySetting.objects.create(
            user=self.provider,
            unavailable_dates=['2026-03-16'],
            day_statuses={'2026-03-16': 'UNAVAILABLE'},
            max_guests=80,
        )

        reviews = self.get_report('reviews', period='daily', date='2026-03-15')
        cancellations = self.get_report('cancellations', period='daily', date='2026-03-15')
        listings = self.get_report('listings', period='daily', date='2026-03-15')
        availability = self.get_report(
            'availability',
            period='custom',
            start_date='2026-03-15',
            end_date='2026-03-17',
        )
        self.assertEqual(reviews.status_code, 200, reviews.data)
        self.assertEqual(self.summary_value(reviews, 'total_reviews'), 1)
        self.assertEqual(reviews.data['charts']['rating_distribution'][-1]['reviews'], 1)
        self.assertEqual(cancellations.status_code, 200, cancellations.data)
        self.assertEqual(self.summary_value(cancellations, 'provider_cancellations'), 1)
        self.assertEqual(cancellations.data['results'][0]['refund_status'], 'Not tracked')
        self.assertEqual(listings.status_code, 200, listings.data)
        self.assertEqual(listings.data['results'][0]['views'], 1)
        self.assertEqual(availability.status_code, 200, availability.data)
        self.assertEqual(self.summary_value(availability, 'unavailable_dates'), 1)
        self.assertEqual(self.summary_value(availability, 'available_dates'), 2)

    def test_periods_filters_pagination_and_exports(self):
        self.create_booking(status='APPROVED')
        custom_category_listing = self.create_listing(self.provider, 'Custom Category Service')
        Venue.objects.filter(pk=custom_category_listing.pk).update(category='CUSTOM EVENTS')
        custom_category_booking = self.create_booking(
            venue=custom_category_listing,
            status='COMPLETED',
            event_date=date(2027, 4, 15),
        )
        for period_params in (
            {'period': 'daily', 'date': '2026-03-15'},
            {'period': 'weekly', 'date': '2026-03-15'},
            {'period': 'monthly', 'month': '2026-03'},
            {'period': 'yearly', 'year': '2026'},
            {'period': 'custom', 'start_date': '2026-03-01', 'end_date': '2026-03-31'},
        ):
            with self.subTest(period=period_params['period']):
                response = self.get_report('bookings', page=1, page_size=1, **period_params)
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(response.data['pagination']['total_records'], 1)
                self.assertEqual(len(response.data['results']), 1)

        category_response = self.get_report(
            'bookings',
            period='daily',
            date='2027-04-15',
            listing_category='CUSTOM EVENTS',
        )
        self.assertEqual(category_response.status_code, 200, category_response.data)
        self.assertEqual(
            [row['booking_reference'] for row in category_response.data['results']],
            [f'#{custom_category_booking.pk}'],
        )

        csv_response = self.client.get(
            f'{EXPORT_URL}csv/',
            {'category': 'bookings', 'period': 'daily', 'date': '2026-03-15'},
        )
        pdf_response = self.client.get(
            f'{EXPORT_URL}pdf/',
            {'category': 'bookings', 'period': 'daily', 'date': '2026-03-15'},
        )
        self.assertEqual(csv_response.status_code, 200)
        csv_content = b''.join(csv_response.streaming_content).decode('utf-8')
        self.assertIn('Booking Reference', csv_content)
        self.assertEqual(pdf_response.status_code, 200)
        self.assertTrue(pdf_response.content.startswith(b'%PDF'))

    def test_booking_report_paginates_provider_records(self):
        first_booking = self.create_booking(status='PENDING')
        second_booking = self.create_booking(status='APPROVED')
        first_page = self.get_report(
            'bookings',
            period='daily',
            date='2026-03-15',
            page=1,
            page_size=1,
        )
        second_page = self.get_report(
            'bookings',
            period='daily',
            date='2026-03-15',
            page=2,
            page_size=1,
        )
        self.assertEqual(first_page.status_code, 200, first_page.data)
        self.assertEqual(second_page.status_code, 200, second_page.data)
        self.assertEqual(first_page.data['pagination']['total_records'], 2)
        self.assertEqual(first_page.data['pagination']['total_pages'], 2)
        self.assertNotEqual(
            first_page.data['results'][0]['booking_reference'],
            second_page.data['results'][0]['booking_reference'],
        )
        self.assertEqual(
            {first_page.data['results'][0]['booking_reference'], second_page.data['results'][0]['booking_reference']},
            {f'#{first_booking.pk}', f'#{second_booking.pk}'},
        )

    def test_csv_export_escapes_spreadsheet_formulas(self):
        self.create_listing(self.provider, '=1+1')
        response = self.client.get(
            f'{EXPORT_URL}csv/',
            {'category': 'listings', 'period': 'daily', 'date': '2026-03-15'},
        )
        self.assertEqual(response.status_code, 200)
        csv_content = b''.join(response.streaming_content).decode('utf-8')
        self.assertIn("'=1+1", csv_content)
