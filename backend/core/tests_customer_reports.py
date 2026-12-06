from datetime import date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Booking, Payment, Review, User, Venue, VenueOwnerProfile


NAIROBI = ZoneInfo('Africa/Nairobi')
REPORTS_URL = '/api/customer/reports/'
EXPORT_URL = '/api/customer/reports/export/'
REPORT_CATEGORIES = ('bookings', 'spending', 'payments', 'reviews', 'cancellations')


class CustomerReportsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.customer = User.objects.create_user(
            username='customer_report_user',
            email='customer-report@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
        )
        self.other_customer = User.objects.create_user(
            username='other_report_user',
            email='other-report@example.com',
            password='Password123!',
            role='CUSTOMER',
            is_customer=True,
        )
        self.provider = User.objects.create_user(
            username='provider_report_user',
            email='provider-report@example.com',
            password='Password123!',
            role='VENUE_OWNER',
            is_venue_owner=True,
        )
        owner = VenueOwnerProfile.objects.create(
            user=self.provider,
            business_name='Report Venue Owner',
            location='Nyeri',
        )
        self.venue = Venue.objects.create(
            owner=owner,
            title='Customer Report Venue',
            listing_type='VENUE',
            category='WEDDING',
            location='Nyeri',
            capacity=80,
            price_per_day=Decimal('25000.00'),
            approval_status='APPROVED',
        )
        self.client.force_authenticate(user=self.customer)

    def set_timestamp(self, model, instance, field, value):
        timestamp = timezone.make_aware(datetime.combine(value, time(hour=12)), NAIROBI)
        model.objects.filter(pk=instance.pk).update(**{field: timestamp})
        instance.refresh_from_db()
        return timestamp

    def create_booking(self, customer=None, event_date=date(2026, 3, 15), status='PENDING'):
        booking = Booking.objects.create(
            customer=customer or self.customer,
            venue=self.venue,
            event_title='Report Test Event',
            event_type='Wedding',
            event_date=event_date,
            guest_count=25,
            total_price=Decimal('25000.00'),
            status=status,
        )
        self.set_timestamp(Booking, booking, 'created_at', event_date)
        return booking

    def create_payment(self, booking, checkout_id, amount, status='SUCCESS', simulated=False):
        return Payment.objects.create(
            booking=booking,
            checkout_request_id=checkout_id,
            customer_phone='254700000001',
            amount=Decimal(amount),
            status=status,
            paid_at=timezone.make_aware(datetime(2026, 3, 15, 12), NAIROBI),
            is_simulated=simulated,
            mpesa_receipt_number=checkout_id.upper() if status == 'SUCCESS' else '',
        )

    def get_report(self, category, **params):
        query = {'category': category, **params}
        return self.client.get(REPORTS_URL, query)

    def summary_value(self, response, key):
        return next(item['value'] for item in response.data['summary'] if item['key'] == key)

    def test_customer_authentication_and_report_endpoints(self):
        self.client.force_authenticate(user=None)
        protected_endpoints = (
            REPORTS_URL,
            f'{EXPORT_URL}csv/',
            f'{EXPORT_URL}pdf/',
        )
        for endpoint in protected_endpoints:
            response = self.client.get(endpoint, {
                'category': 'bookings',
                'period': 'daily',
                'date': '2026-03-15',
            })
            self.assertEqual(response.status_code, 401)

        self.client.force_authenticate(user=self.provider)
        for endpoint in protected_endpoints:
            response = self.client.get(endpoint, {
                'category': 'bookings',
                'period': 'daily',
                'date': '2026-03-15',
            })
            self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=self.customer)
        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.get_report(category, period='daily', date='2026-03-15')
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(response.data['category'], category)
                self.assertIn('summary', response.data)
                self.assertIn('columns', response.data)
                self.assertIn('results', response.data)
                self.assertIn('pagination', response.data)

    def test_each_report_is_scoped_to_authenticated_customer_not_supplied_identity(self):
        own_booking = self.create_booking()
        other_booking = self.create_booking(customer=self.other_customer)
        self.create_payment(own_booking, 'own-payment', '1250.00')
        self.create_payment(other_booking, 'other-payment', '9750.00')
        own_review = Review.objects.create(
            user=self.customer,
            booking=own_booking,
            venue=self.venue,
            rating=5,
            comment='Mine',
        )
        other_review = Review.objects.create(
            user=self.other_customer,
            booking=other_booking,
            venue=self.venue,
            rating=1,
            comment='Not mine',
        )
        self.set_timestamp(Review, own_review, 'created_at', date(2026, 3, 15))
        self.set_timestamp(Review, other_review, 'created_at', date(2026, 3, 15))

        Booking.objects.filter(pk=own_booking.pk).update(
            status='CANCELLED',
            cancelled_at=timezone.make_aware(datetime(2026, 3, 15, 13), NAIROBI),
            cancelled_by='CUSTOMER',
            cancellation_reason='My cancellation',
        )
        Booking.objects.filter(pk=other_booking.pk).update(
            status='CANCELLED',
            cancelled_at=timezone.make_aware(datetime(2026, 3, 15, 13), NAIROBI),
            cancelled_by='CUSTOMER',
            cancellation_reason='Other cancellation',
        )

        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.client.get(
                    REPORTS_URL,
                    {
                        'category': category,
                        'period': 'daily',
                        'date': '2026-03-15',
                        'customer': self.other_customer.pk,
                        'customer_id': self.other_customer.pk,
                        'user_id': self.other_customer.pk,
                    },
                    HTTP_X_USER_ID=str(self.other_customer.pk),
                )
                self.assertEqual(response.status_code, 200)
                records = response.data['results']
                if category in {'bookings', 'cancellations'}:
                    self.assertTrue(all(row['booking_reference'] == f'#{own_booking.pk}' for row in records))
                elif category in {'payments', 'spending'}:
                    self.assertTrue(all(row['booking_reference'] == f'#{own_booking.pk}' for row in records))
                elif category == 'reviews':
                    self.assertEqual([row['comment'] for row in records], ['Mine'])

    def test_successful_spending_excludes_pending_failed_simulated_and_other_customer_payments(self):
        own_booking = self.create_booking()
        other_booking = self.create_booking(customer=self.other_customer)
        self.create_payment(own_booking, 'paid-one', '1250.00')
        self.create_payment(own_booking, 'paid-two', '750.00')
        self.create_payment(own_booking, 'pending-one', '3000.00', status='PENDING')
        self.create_payment(own_booking, 'failed-one', '4000.00', status='FAILED')
        self.create_payment(own_booking, 'simulated-one', '9000.00', simulated=True)
        self.create_payment(other_booking, 'foreign-payment', '5000.00')

        spending = self.get_report('spending', period='daily', date='2026-03-15')
        payments = self.get_report('payments', period='daily', date='2026-03-15')
        self.assertEqual(spending.status_code, 200)
        self.assertEqual(payments.status_code, 200)
        self.assertEqual(self.summary_value(spending, 'total_paid'), '2000.00')
        self.assertEqual(self.summary_value(spending, 'lifetime_total_paid'), '2000.00')
        self.assertEqual(self.summary_value(spending, 'successful_transactions'), 2)
        self.assertEqual(self.summary_value(payments, 'successful_amount'), '2000.00')
        self.assertEqual(len(spending.data['results']), 2)
        self.assertEqual(self.summary_value(spending, 'refund_tracking'), 'Not tracked in payment records')
        self.assertEqual(spending.data['charts']['category_spending'][0]['amount'], '2000.00')

    def test_payment_search_filters_transaction_rows_without_changing_summary_totals(self):
        first_booking = self.create_booking()
        second_booking = self.create_booking()
        self.create_payment(first_booking, 'search-receipt-one', '1250.00')
        self.create_payment(second_booking, 'search-receipt-two', '750.00', status='PENDING')

        response = self.get_report(
            'payments',
            period='daily',
            date='2026-03-15',
            search='search-receipt-one',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data['results']), 1)
        self.assertEqual(response.data['results'][0]['transaction_reference'], 'SEARCH-RECEIPT-ONE')
        self.assertEqual(self.summary_value(response, 'total_transactions'), 2)
        self.assertEqual(self.summary_value(response, 'successful_amount'), '1250.00')

    def test_customer_with_no_report_records_gets_empty_results_and_zero_summaries(self):
        for category in REPORT_CATEGORIES:
            with self.subTest(category=category):
                response = self.get_report(category, period='daily', date='2026-03-15')
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data['results'], [])
                for metric in response.data['summary']:
                    if metric['format'] in {'number', 'currency', 'rating'}:
                        self.assertIn(metric['value'], {0, 0.0, '0.00'})

    def test_reporting_periods_custom_dates_listing_filters_and_pagination(self):
        target = self.create_booking(event_date=date(2026, 3, 2))
        sunday = self.create_booking(event_date=date(2026, 3, 8))
        outside = self.create_booking(event_date=date(2026, 3, 9))

        daily = self.get_report('bookings', period='daily', date='2026-03-02')
        weekly = self.get_report('bookings', period='weekly', date='2026-03-04')
        monthly = self.get_report('bookings', period='monthly', month='2026-03')
        yearly = self.get_report('bookings', period='yearly', year='2026')
        custom = self.get_report(
            'bookings',
            period='custom',
            start_date='2026-03-02',
            end_date='2026-03-08',
            listing_category='WEDDING',
            page_size=1,
        )

        self.assertEqual(daily.data['pagination']['total_records'], 1)
        self.assertEqual(daily.data['results'][0]['booking_reference'], f'#{target.pk}')
        self.assertEqual(weekly.data['period']['start_date'], '2026-03-02')
        self.assertEqual(weekly.data['period']['end_date'], '2026-03-08')
        self.assertEqual(weekly.data['pagination']['total_records'], 2)
        self.assertEqual(monthly.data['pagination']['total_records'], 3)
        self.assertEqual(yearly.data['pagination']['total_records'], 3)
        self.assertEqual(custom.data['pagination']['total_records'], 2)
        self.assertEqual(custom.data['pagination']['total_pages'], 2)
        self.assertEqual(custom.data['pagination']['page_size'], 1)

        next_page = self.get_report(
            'bookings',
            period='custom',
            start_date='2026-03-02',
            end_date='2026-03-08',
            listing_category='WEDDING',
            page=2,
            page_size=1,
        )
        self.assertEqual(next_page.data['pagination']['page'], 2)
        self.assertNotEqual(custom.data['results'][0]['id'], next_page.data['results'][0]['id'])
        self.assertEqual(outside.event_date, date(2026, 3, 9))

    def test_review_and_cancellation_summaries_use_existing_records(self):
        completed_booking = self.create_booking(status='COMPLETED')
        cancelled_booking = self.create_booking(status='CANCELLED')
        Booking.objects.filter(pk=cancelled_booking.pk).update(
            cancelled_at=timezone.make_aware(datetime(2026, 3, 15, 10), NAIROBI),
            cancelled_by='CUSTOMER',
            cancellation_reason='Plans changed',
        )
        review_record = Review.objects.create(
            user=self.customer,
            booking=completed_booking,
            venue=self.venue,
            rating=4,
            comment='Good venue',
        )
        self.set_timestamp(Review, review_record, 'created_at', date(2026, 3, 15))
        review = self.get_report('reviews', period='daily', date='2026-03-15')
        cancellations = self.get_report('cancellations', period='daily', date='2026-03-15')
        self.assertEqual(self.summary_value(review, 'total_reviews'), 1)
        self.assertEqual(self.summary_value(review, 'average_rating'), 4)
        self.assertEqual(review.data['results'][0]['comment'], 'Good venue')
        self.assertEqual(self.summary_value(cancellations, 'cancelled_bookings'), 1)
        self.assertEqual(cancellations.data['results'][0]['cancellation_reason'], 'Plans changed')
        self.assertEqual(cancellations.data['results'][0]['refund_tracking'], 'Not tracked')

    def test_csv_and_pdf_exports_respect_customer_scope_and_report_category(self):
        own_booking = self.create_booking()
        other_booking = self.create_booking(customer=self.other_customer)
        review_record = Review.objects.create(
            user=self.customer,
            booking=own_booking,
            venue=self.venue,
            rating=5,
            comment='=1+1 formula-like content',
        )
        self.set_timestamp(Review, review_record, 'created_at', date(2026, 3, 15))
        other_review = Review.objects.create(
            user=self.other_customer,
            booking=other_booking,
            venue=self.venue,
            rating=1,
            comment='Other customer private review',
        )
        self.set_timestamp(Review, other_review, 'created_at', date(2026, 3, 15))
        query = {
            'category': 'reviews',
            'period': 'daily',
            'date': '2026-03-15',
            'customer_id': self.other_customer.pk,
        }
        csv_response = self.client.get(f'{EXPORT_URL}csv/', query, HTTP_X_USER_ID=str(self.other_customer.pk))
        self.assertEqual(csv_response.status_code, 200)
        csv_body = b''.join(csv_response.streaming_content).decode('utf-8')
        self.assertIn('Venue or Service Reviewed', csv_body)
        self.assertIn("'=1+1 formula-like content", csv_body)
        self.assertNotIn('Other customer private review', csv_body)

        pdf_response = self.client.get(f'{EXPORT_URL}pdf/', query, HTTP_X_USER_ID=str(self.other_customer.pk))
        self.assertEqual(pdf_response.status_code, 200)
        self.assertEqual(pdf_response['Content-Type'], 'application/pdf')
        self.assertTrue(pdf_response.content.startswith(b'%PDF'))

        for category in REPORT_CATEGORIES:
            category_query = {**query, 'category': category}
            for export_format in ('csv', 'pdf'):
                with self.subTest(category=category, export_format=export_format):
                    response = self.client.get(
                        f'{EXPORT_URL}{export_format}/',
                        category_query,
                        HTTP_X_USER_ID=str(self.other_customer.pk),
                    )
                    self.assertEqual(response.status_code, 200)
