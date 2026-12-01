from django.test import TestCase
from core.models import User, Venue, VendorProfile, Recommendation, UserInteraction
from core.ml.recommender import (
    get_venue_recommendations,
    get_vendor_recommendations,
    persist_customer_recommendations,
    invalidate_recommendation_cache
)

class IsolatedRecommenderPersistenceTests(TestCase):
    """
    Runs in Django's isolated test database environment.
    Guarantees that no real production or development database records are touched.
    Explicitly invalidates cache in setUp and tearDown for absolute test isolation.
    """
    def setUp(self):
        # Invalidate cache before test so development catalog does not leak in
        invalidate_recommendation_cache()

        # Create genuine customer user in isolated test database
        self.customer = User.objects.create_user(
            username='testcustomer_iso',
            email='testcustomer_iso@locyfy.com',
            password='testpassword123',
            role='CUSTOMER'
        )

        # Create provider user
        self.provider = User.objects.create_user(
            username='testprovider_iso',
            email='testprovider_iso@locyfy.com',
            password='testpassword123',
            role='PROVIDER'
        )

        # Create test venue in isolated database
        self.venue1 = Venue.objects.create(
            owner=None,
            title='Grand Sapphire Ballroom',
            category='BANQUET',
            location='Nyeri County, Kenya',
            capacity=350,
            price_per_day=150000.0,
            approval_status='APPROVED',
            is_available=True,
            rating=4.5,
            review_count=12
        )

        # Create test vendor in isolated database
        self.vendor1 = VendorProfile.objects.create(
            user=self.provider,
            business_name='Savory Catering Services',
            vendor_type='Catering',
            location='Nyeri County, Kenya',
            starting_price=50000.0,
            verification_status='APPROVED',
            is_verified=True,
            rating=4.8,
            review_count=18
        )

    def tearDown(self):
        # Invalidate cache after test so isolated test records do not leak out
        invalidate_recommendation_cache()

    def test_persistence_and_unique_constraints_in_isolated_db(self):
        # Verify test database isolation
        self.assertEqual(User.objects.filter(username='testcustomer_iso').count(), 1)
        self.assertEqual(Recommendation.objects.count(), 0)

        # Run recommendations in isolated environment
        venue_recs = get_venue_recommendations(customer=self.customer, preferences={'guest_count': 300, 'venue_budget': 150000})
        vendor_recs = get_vendor_recommendations(customer=self.customer, preferences={'vendor_budget': 50000})

        # Persist recommendations
        persist_customer_recommendations(self.customer, venue_recs, vendor_recs)
        count_first = Recommendation.objects.filter(customer=self.customer).count()
        self.assertEqual(count_first, 2)

        # Verify fields and constraints
        for r in Recommendation.objects.filter(customer=self.customer):
            self.assertEqual(r.customer, self.customer)
            self.assertTrue(0.0 <= r.match_score <= 1.0)
            self.assertTrue((r.venue is not None) ^ (r.vendor is not None))

        # Re-run and refresh recommendations to confirm duplicate prevention
        persist_customer_recommendations(self.customer, venue_recs, vendor_recs)
        count_second = Recommendation.objects.filter(customer=self.customer).count()
        self.assertEqual(count_second, count_first)

    def test_venue_recommendations_endpoint_uses_search_query(self):
        Venue.objects.create(
            vendor=self.vendor1,
            title='Sapphire DJ Entertainment',
            listing_type='SERVICE',
            category='ENTERTAINMENT',
            location='Nyeri County, Kenya',
            capacity=0,
            price_per_day=30000,
            approval_status='APPROVED',
            is_available=True,
        )

        response = self.client.get(
            '/api/recommendations/venues/',
            {'query': 'sapphire'}
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            [item['id'] for item in response.json()['results']],
            [self.venue1.id],
        )
        self.assertGreater(response.json()['results'][0]['match_score'], 0)

    def test_deleting_venue_removes_it_from_cached_recommendations(self):
        recommendations = get_venue_recommendations(customer=self.customer)
        self.assertIn(self.venue1.id, [item['venue'].id for item in recommendations])

        self.venue1.delete()

        recommendations = get_venue_recommendations(customer=self.customer)
        self.assertNotIn(self.venue1.id, [item['venue'].id for item in recommendations])

    def test_service_recommendations_return_match_scores_and_exclude_out_of_county(self):
        nyeri_service = Venue.objects.create(
            vendor=self.vendor1,
            title='Sapphire Floral Decoration',
            listing_type='SERVICE',
            category='DECORATION',
            location='Nyeri County, Kenya',
            capacity=0,
            price_per_day=30000,
            description='Floral decoration and styling for wedding events.',
            approval_status='APPROVED',
            is_available=True,
        )
        Venue.objects.create(
            vendor=self.vendor1,
            title='Nairobi Floral Decoration',
            listing_type='SERVICE',
            category='DECORATION',
            location='Nairobi',
            capacity=0,
            price_per_day=30000,
            description='Floral decoration and styling for wedding events.',
            approval_status='APPROVED',
            is_available=True,
        )

        response = self.client.get(
            '/api/recommendations/services/',
            {'query': 'floral decoration'},
        )

        self.assertEqual(response.status_code, 200)
        results = response.json()['results']
        self.assertEqual([item['id'] for item in results], [nyeri_service.id])
        self.assertGreater(results[0]['match_score'], 0)
        self.assertLessEqual(results[0]['match_score'], 1)

    def test_booking_submission_influences_recommendations_more_than_a_view(self):
        wedding_venue = Venue.objects.create(
            title='Copper Fern Wedding Pavilion',
            category='GARDEN',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            description='Outdoor wedding ceremonies among copper ferns.',
            approval_status='APPROVED',
            is_available=True,
        )
        conference_venue = Venue.objects.create(
            title='Summit Conference Centre',
            category='CONFERENCE',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            description='Professional business conference and summit hall.',
            approval_status='APPROVED',
            is_available=True,
        )
        UserInteraction.objects.create(
            user=self.customer,
            venue=wedding_venue,
            event_type='BOOKING_SUBMITTED',
        )
        UserInteraction.objects.create(
            user=self.customer,
            venue=conference_venue,
            event_type='LISTING_VIEW',
        )

        recommendations = get_venue_recommendations(customer=self.customer)

        self.assertEqual(recommendations[0]['venue'], wedding_venue)

    def test_recommendation_accuracy_metrics(self):
        relevant_venue = Venue.objects.create(
            title='Copper Fern Wedding Pavilion',
            category='GARDEN',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            approval_status='APPROVED',
            is_available=True,
        )
        Venue.objects.create(
            title='Summit Conference Centre',
            category='CONFERENCE',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            approval_status='APPROVED',
            is_available=True,
        )
        UserInteraction.objects.create(
            user=self.customer,
            venue=relevant_venue,
            event_type='BOOKING_SUBMITTED',
        )

        recommendations = get_venue_recommendations(
            customer=self.customer,
            top_k=2,
        )
        relevant_ids = {relevant_venue.id}
        recommended_ids = [
            item['venue'].id
            for item in recommendations[:2]
        ]

        hits_at_1 = int(recommended_ids[:1] and recommended_ids[0] in relevant_ids)
        hits_at_2 = len(set(recommended_ids) & relevant_ids)
        precision_at_1 = hits_at_1
        recall_at_1 = (
            hits_at_1 / len(relevant_ids)
            if relevant_ids
            else 0.0
        )

        print(
            'Recommendation evaluation: '
            f'Top-1 accuracy={hits_at_1 * 100:.2f}%, '
            f'Precision@1={precision_at_1 * 100:.2f}%, '
            f'Recall@1={recall_at_1 * 100:.2f}%, '
            f'Hit@2={hits_at_2}'
        )

        self.assertEqual(recommended_ids[0], relevant_venue.id)
