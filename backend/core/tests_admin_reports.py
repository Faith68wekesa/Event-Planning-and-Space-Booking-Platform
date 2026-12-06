from datetime import date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import (
    Booking,
    Payment,
    Review,
    User,
    Venue,
    VendorProfile,
    VenueOwnerProfile,
)


NAIROBI = ZoneInfo('Africa/Nairobi')
REPORTS_URL = '/api/admin/reports/'
EXPORT_URL = '/api/admin/reports/export/'
REPORT_CATEGORIES = [
    'users',
    'bookings',
    'listings',
    'financial',
    'providers',
    'reviews',
]


class AdminReportsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_user(
            username='reports_admin',
            email='reports-admin@example.com',
            password='Password123!',
            role='ADMIN',
            is_staff=True,
        )
        self.customer = User.objects.create_user(
            username='reports_customer',
            email='reports-customer@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
        )
        self.vendor_user = User.objects.create_user(
            username='reports_vendor',
            email='reports-vendor@example.com',
            password='Password123!',
            role='VENDOR',
            is_vendor=True,
        )
        self.vendor = VendorProfile.objects.create(
            user=self.vendor_user,
            business_name='Reports Catering',
            vendor_type='Catering',
            description='Catering services',
            location='Nyeri',
        )
        self.owner_user = User.objects.create_user(
            username='reports_owner',
            email='reports-owner@example.com',
            password='Password123!',
            role='VENUE_OWNER',
            is_venue_owner=True,
        )
        self.owner = VenueOwnerProfile.objects.create(
            user=self.owner_user,
            business_name='Reports Garden',
            location='Nyeri',
        )
        self.venue = Venue.objects.create(
            owner=self.owner,
            title='Reports Event Garden',
            listing_type='VENUE',
            category='WEDDING',
            location='Nyeri',
            capacity=100,
            price_per_day=Decimal('25000.00'),
            approval_status='APPROVED',
        )

    def set_timestamp(self, model, instance, field, value):
        timestamp = timezone.make_aware(
            datetime.combine(value, time(hour=12)),
            NAIROBI,
        )
        model.objects.filter(pk=instance.pk).update(**{field: timestamp})
        instance.refresh_from_db()
        return timestamp

    def create_booking(self, event_date=date(2026, 3, 15), status='PENDING'):
        return Booking.objects.create(
            customer=self.customer,
            venue=self.venue,
            event_title='Reports Test Event',
            event_type='Wedding',
            event_date=event_date,
            guest_count=25,
            total_price=Decimal('25000.00'),
            status=status,
        )

    def summary_value(self, response, key):
        return next(
            item['value']
            for item in response.json()['summary']
            if item['key'] == key
        )

    def test_reports_require_an_authenticated_admin_not_a_user_id_header(self):
        response = self.client.get(
            REPORTS_URL,
            {'category': 'users', 'period': 'daily', 'date': '2026-03-15'},
            HTTP_X_USER_ID=str(self.admin.id),
        )
        self.assertEqual(response.status_code, 401)

        self.client.force_authenticate(user=self.customer)
        response = self.client.get(
            REPORTS_URL,
            {'category': 'users', 'period': 'daily', 'date': '2026-03-15'},
        )
        self.assertEqual(response.status_code, 403)

    def test_customers_and_providers_cannot_access_reports_or_exports(self):
        query = {
            'category': 'users',
            'period': 'daily',
            'date': '2026-03-15',
        }
        endpoints = (
            REPORTS_URL,
            f'{EXPORT_URL}csv/',
            f'{EXPORT_URL}pdf/',
        )
        for user in (self.customer, self.vendor_user, self.owner_user):
            self.client.force_authenticate(user=user)
            for endpoint in endpoints:
                with self.subTest(user=user.username, endpoint=endpoint):
                    response = self.client.get(
                        endpoint,
                        query,
                        HTTP_X_USER_ID=str(self.admin.id),
                    )
                    self.assertEqual(response.status_code, 403)

    def test_every_report_category_returns_structured_data_for_admin(self):
        self.client.force_authenticate(user=self.admin)
        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.client.get(REPORTS_URL, {
                    'category': category,
                    'period': 'daily',
                    'date': '2026-03-15',
                })
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(response.data['category'], category)
                self.assertIn('summary', response.data)
                self.assertIn('columns', response.data)
                self.assertIn('results', response.data)
                self.assertIn('pagination', response.data)

    def test_daily_weekly_monthly_yearly_and_custom_boundaries(self):
        dates = [
            date(2025, 12, 31),
            date(2026, 3, 2),
            date(2026, 3, 8),
            date(2026, 3, 9),
            date(2026, 3, 15),
            date(2027, 1, 1),
        ]
        created_users = []
        for index, created_date in enumerate(dates):
            user = User.objects.create_user(
                username=f'period_user_{index}',
                email=f'period{index}@example.com',
                password='Password123!',
                role='CUSTOMER',
            )
            self.set_timestamp(User, user, 'date_joined', created_date)
            created_users.append(user)

        self.client.force_authenticate(user=self.admin)
        daily = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'daily',
            'date': '2026-03-15',
            'search': 'period_user_',
        })
        self.assertEqual(daily.status_code, 200)
        self.assertEqual([row['id'] for row in daily.data['results']], [created_users[4].id])

        weekly = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'weekly',
            'date': '2026-03-04',
            'search': 'period_user_',
        })
        self.assertEqual(weekly.status_code, 200)
        self.assertEqual(
            {row['id'] for row in weekly.data['results']},
            {created_users[1].id, created_users[2].id},
        )
        self.assertEqual(weekly.data['period']['start_date'], '2026-03-02')
        self.assertEqual(weekly.data['period']['end_date'], '2026-03-08')

        monthly = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'monthly',
            'month': '2026-03',
            'search': 'period_user_',
        })
        self.assertEqual(monthly.status_code, 200)
        self.assertEqual(
            {row['id'] for row in monthly.data['results']},
            {created_users[1].id, created_users[2].id, created_users[3].id, created_users[4].id},
        )

        yearly = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'yearly',
            'year': '2026',
            'search': 'period_user_',
        })
        self.assertEqual(yearly.status_code, 200)
        self.assertEqual(len(yearly.data['results']), 4)

        custom = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'custom',
            'start_date': '2026-03-08',
            'end_date': '2026-03-15',
            'search': 'period_user_',
        })
        self.assertEqual(custom.status_code, 200)
        self.assertEqual(
            {row['id'] for row in custom.data['results']},
            {created_users[2].id, created_users[3].id, created_users[4].id},
        )

    def test_invalid_period_and_date_range_return_validation_errors(self):
        self.client.force_authenticate(user=self.admin)
        unsupported_category = self.client.get(REPORTS_URL, {
            'category': 'fraud',
            'period': 'daily',
            'date': '2026-03-15',
        })
        self.assertEqual(unsupported_category.status_code, 400)

        invalid_period = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'last_30_days',
            'date': '2026-03-15',
        })
        self.assertEqual(invalid_period.status_code, 400)

        invalid_range = self.client.get(REPORTS_URL, {
            'category': 'users',
            'period': 'custom',
            'start_date': '2026-03-16',
            'end_date': '2026-03-15',
        })
        self.assertEqual(invalid_range.status_code, 400)

    def test_empty_period_returns_no_rows(self):
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(REPORTS_URL, {
            'category': 'reviews',
            'period': 'daily',
            'date': '1900-01-01',
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['results'], [])
        self.assertEqual(self.summary_value(response, 'total_reviews'), 0)

    @override_settings(PLATFORM_COMMISSION_RATE='0.10')
    def test_financial_report_includes_legacy_real_commission_and_excludes_simulated(self):
        booking = self.create_booking()
        collected_at = timezone.make_aware(datetime(2026, 3, 15, 9), NAIROBI)
        Payment.objects.create(
            booking=booking,
            checkout_request_id='reports-real-success',
            customer_phone='254700000001',
            amount=Decimal('25000.00'),
            commission_amount=Decimal('2500.00'),
            status='SUCCESS',
            paid_at=collected_at,
            mpesa_receipt_number='RPT123',
        )
        Payment.objects.create(
            booking=booking,
            checkout_request_id='reports-simulated-success',
            customer_phone='254700000002',
            amount=Decimal('90000.00'),
            commission_amount=Decimal('9000.00'),
            status='SUCCESS',
            paid_at=collected_at,
            is_simulated=True,
        )
        legacy_payment = Payment.objects.create(
            booking=booking,
            checkout_request_id='reports-legacy-success',
            customer_phone='254700000003',
            amount=Decimal('40000.00'),
            status='SUCCESS',
            paid_at=None,
        )
        self.set_timestamp(Payment, legacy_payment, 'created_at', date(2026, 3, 15))

        self.client.force_authenticate(user=self.admin)
        response = self.client.get(REPORTS_URL, {
            'category': 'financial',
            'period': 'daily',
            'date': '2026-03-15',
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.summary_value(response, 'total_transactions'), 2)
        self.assertEqual(self.summary_value(response, 'successful_payments'), 2)
        self.assertEqual(self.summary_value(response, 'successful_amount'), '65000.00')
        self.assertEqual(self.summary_value(response, 'commission_revenue'), '6500.00')
        legacy_row = next(
            row for row in response.data['results']
            if row['transaction_reference'] == 'reports-legacy-success'
        )
        self.assertEqual(legacy_row['commission'], '4000.00')
        self.assertEqual(legacy_row['commission_basis'], 'Estimated from platform rate')
        self.assertEqual(
            self.summary_value(response, 'refund_tracking'),
            'Not supported by the payment model',
        )

    def test_provider_listing_booking_and_review_summaries_use_real_records(self):
        booking = self.create_booking(status='COMPLETED')
        self.set_timestamp(Booking, booking, 'created_at', date(2026, 3, 15))

        self.venue.vendor = self.vendor
        self.venue.save(update_fields=['vendor'])
        self.venue.refresh_from_db()
        self.set_timestamp(Venue, self.venue, 'created_at', date(2026, 3, 15))

        self.client.force_authenticate(user=self.admin)
        provider_report = self.client.get(REPORTS_URL, {
            'category': 'providers',
            'period': 'daily',
            'date': '2026-03-15',
        })
        self.assertEqual(provider_report.status_code, 200)
        self.assertGreaterEqual(self.summary_value(provider_report, 'total_providers'), 2)

        listing_report = self.client.get(REPORTS_URL, {
            'category': 'listings',
            'period': 'daily',
            'date': '2026-03-15',
        })
        self.assertEqual(listing_report.status_code, 200)
        self.assertEqual(self.summary_value(listing_report, 'total'), 1, listing_report.data)
        self.assertEqual(self.summary_value(listing_report, 'approved'), 1)

        filtered_listing_report = self.client.get(REPORTS_URL, {
            'category': 'listings',
            'period': 'daily',
            'date': '2026-03-15',
            'listing_category': 'WEDDING',
        })
        self.assertEqual(filtered_listing_report.status_code, 200)
        self.assertEqual(self.summary_value(filtered_listing_report, 'total'), 1)

        review = Review.objects.create(
            user=self.customer,
            booking=booking,
            venue=self.venue,
            rating=5,
            comment='Excellent service.',
        )
        self.set_timestamp(Review, review, 'created_at', date(2026, 3, 15))
        review_report = self.client.get(REPORTS_URL, {
            'category': 'reviews',
            'period': 'daily',
            'date': '2026-03-15',
        })
        self.assertEqual(review_report.status_code, 200)
        self.assertEqual(self.summary_value(review_report, 'rating_5'), 1)

        booking_report = self.client.get(REPORTS_URL, {
            'category': 'bookings',
            'period': 'daily',
            'date': '2026-03-15',
            'status': 'COMPLETED',
        })
        self.assertEqual(booking_report.status_code, 200)
        self.assertEqual(self.summary_value(booking_report, 'completed'), 1)

        filtered_booking_report = self.client.get(REPORTS_URL, {
            'category': 'bookings',
            'period': 'daily',
            'date': '2026-03-15',
            'service_category': 'WEDDING',
        })
        self.assertEqual(filtered_booking_report.status_code, 200)
        self.assertEqual(self.summary_value(filtered_booking_report, 'total'), 1)

    def test_csv_and_pdf_downloads_include_report_period_and_real_records(self):
        user = User.objects.create_user(
            username='csv_period_user',
            email='csv-period@example.com',
            password='Password123!',
            role='CUSTOMER',
            first_name='=1+1',
            last_name='Spreadsheet',
        )
        self.set_timestamp(User, user, 'date_joined', date(2026, 3, 15))
        self.client.force_authenticate(user=self.admin)
        query = {
            'category': 'users',
            'period': 'daily',
            'date': '2026-03-15',
        }

        csv_response = self.client.get(f'{EXPORT_URL}csv/', query)
        self.assertEqual(csv_response.status_code, 200)
        self.assertIn('text/csv', csv_response['Content-Type'])
        csv_body = b''.join(csv_response.streaming_content).decode('utf-8')
        self.assertIn('User Name', csv_body)
        self.assertIn('csv-period@example.com', csv_body)
        self.assertIn("'=1+1 Spreadsheet", csv_body)
        self.assertIn('2026-03-15', csv_body)

        pdf_response = self.client.get(f'{EXPORT_URL}pdf/', query)
        self.assertEqual(pdf_response.status_code, 200)
        self.assertEqual(pdf_response['Content-Type'], 'application/pdf')
        self.assertTrue(pdf_response.content.startswith(b'%PDF'))

    def test_csv_and_pdf_exports_are_available_for_every_category(self):
        self.client.force_authenticate(user=self.admin)
        for category in REPORT_CATEGORIES:
            query = {
                'category': category,
                'period': 'daily',
                'date': '1900-01-01',
            }
            for export_format in ('csv', 'pdf'):
                with self.subTest(category=category, export_format=export_format):
                    response = self.client.get(f'{EXPORT_URL}{export_format}/', query)
                    self.assertEqual(response.status_code, 200)
                    if export_format == 'pdf':
                        self.assertEqual(response['Content-Type'], 'application/pdf')
                        self.assertTrue(response.content.startswith(b'%PDF'))
                    else:
                        self.assertIn('text/csv', response['Content-Type'])
                        self.assertIn(b'LOCYFY', b''.join(response.streaming_content))
