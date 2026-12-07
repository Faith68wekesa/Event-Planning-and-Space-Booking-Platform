from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from core.models import (
    Booking,
    Event,
    User,
    Venue,
    VendorProfile,
    Recommendation,
    UserInteraction,
    VerificationDocument,
)
from core.ml.recommender import (
    _extract_customer_preferences,
    calculate_cold_start_score,
    get_service_recommendations,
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
        self.venue1.vendor = self.vendor1
        self.venue1.save(update_fields=['vendor'])
        VerificationDocument.objects.create(
            user=self.provider,
            vendor=self.vendor1,
            listing=self.venue1,
            document_type='BUSINESS_REGISTRATION',
            status='APPROVED',
            file='venue1-business-document.pdf',
        )

    def tearDown(self):
        # Invalidate cache after test so isolated test records do not leak out
        invalidate_recommendation_cache()

    def create_listing(self, **overrides):
        fields = {
            'vendor': self.vendor1,
            'title': 'Test Nyeri Listing',
            'category': 'WEDDING',
            'location': 'Nyeri County, Kenya',
            'capacity': 200,
            'price_per_day': 50000,
            'approval_status': 'APPROVED',
            'is_available': True,
        }
        fields.update(overrides)
        listing = Venue.objects.create(**fields)
        profile = listing.vendor or listing.owner
        if profile:
            VerificationDocument.objects.create(
                user=profile.user,
                vendor=listing.vendor,
                venue_owner=listing.owner,
                listing=listing,
                document_type='BUSINESS_REGISTRATION',
                status='APPROVED',
                file=f'listing-{listing.pk}-business-document.pdf',
            )
        return listing

    def create_vendor_profile(self, name, *, is_active=True, is_verified=True):
        user = User.objects.create_user(
            username=f'{name.lower()}_provider',
            email=f'{name.lower()}@locyfy.test',
            password='testpassword123',
            role='VENDOR',
            is_active=is_active,
        )
        return VendorProfile.objects.create(
            user=user,
            business_name=name,
            vendor_type='Catering',
            location='Nyeri County, Kenya',
            verification_status='APPROVED',
            is_verified=is_verified,
        )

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
        self.create_listing(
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

    def test_candidate_venue_scoring_uses_only_the_supplied_fold_catalog(self):
        later_listing = self.create_listing(
            title='Later Listing Excluded From Historical Fold',
        )

        recommendations = get_venue_recommendations(
            preferences={'query': 'sapphire ballroom'},
            candidate_venues=[self.venue1],
            top_k=10,
        )

        self.assertTrue(recommendations)
        self.assertEqual(
            [item['venue'].id for item in recommendations],
            [self.venue1.id],
        )
        self.assertNotIn(
            later_listing.id,
            [item['venue'].id for item in recommendations],
        )

        self.venue1.delete()

        recommendations = get_venue_recommendations(customer=self.customer)
        self.assertNotIn(self.venue1.id, [item['venue'].id for item in recommendations])

    def test_provider_deactivation_invalidates_cached_candidates(self):
        recommendations = get_venue_recommendations(customer=self.customer)
        self.assertIn(self.venue1.id, [item['venue'].id for item in recommendations])

        self.provider.is_active = False
        self.provider.save(update_fields=['is_active'])

        recommendations = get_venue_recommendations(customer=self.customer)
        self.assertNotIn(self.venue1.id, [item['venue'].id for item in recommendations])

    def test_service_recommendations_return_match_scores_and_exclude_out_of_county(self):
        nyeri_service = self.create_listing(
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
        self.create_listing(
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

    def test_service_recommendations_use_authenticated_customer_history(self):
        jazz_service = self.create_listing(
            title='Nyeri Live Jazz and Saxophone Entertainment',
            listing_type='SERVICE',
            category='ENTERTAINMENT',
            description='Live jazz band and saxophone music for concerts.',
        )
        self.create_listing(
            title='Nyeri Floral Table Styling',
            listing_type='SERVICE',
            category='DECORATION',
            description='Wedding flowers and table decor.',
        )
        other_customer = User.objects.create_user(
            username='other_service_customer',
            email='other_service_customer@locyfy.test',
            password='testpassword123',
            role='CUSTOMER',
        )
        UserInteraction.objects.create(
            user=self.customer,
            event_type='SEARCH',
            search_query='live jazz saxophone music',
            category='ENTERTAINMENT',
            location_filter='Nyeri County',
        )
        UserInteraction.objects.create(
            user=self.customer,
            venue=jazz_service,
            listing_type='SERVICE',
            event_type='LISTING_CLICK',
        )
        UserInteraction.objects.create(
            user=other_customer,
            event_type='SEARCH',
            search_query='wedding flowers table decor',
        )
        Event.objects.create(
            owner=self.customer,
            name='Summer Concert',
            event_type='CONCERT',
            date=timezone.localdate() + timedelta(days=30),
            location='Nyeri County',
            description='Outdoor live jazz and saxophone music.',
        )

        self.client.force_login(self.customer)
        response = self.client.get(
            '/api/recommendations/services/',
            {'user_id': other_customer.id},
        )

        self.assertEqual(response.status_code, 200)
        results = response.json()['results']
        self.assertEqual(results[0]['id'], jazz_service.id)
        self.assertEqual(results[0]['listing_type'], 'SERVICE')
        self.assertFalse(results[0]['is_cold_start'])

    def test_completed_service_booking_informs_service_recommendations(self):
        booked_service = self.create_listing(
            title='Nyeri Wedding Catering and Buffet',
            listing_type='SERVICE',
            category='CATERING',
            description='Wedding catering, buffet meals and food service.',
        )
        self.create_listing(
            title='Nyeri Live Music Entertainment',
            listing_type='SERVICE',
            category='ENTERTAINMENT',
            description='Live music and performance entertainment.',
        )
        Booking.objects.create(
            customer=self.customer,
            venue=booked_service,
            event_title='Completed catering booking',
            event_type='WEDDING',
            event_date=timezone.localdate() - timedelta(days=1),
            guest_count=80,
            total_price=45000,
            status='COMPLETED',
        )
        self.client.force_login(self.customer)

        response = self.client.get('/api/recommendations/services/')

        self.assertEqual(response.status_code, 200)
        results = response.json()['results']
        self.assertEqual(results[0]['id'], booked_service.id)
        self.assertFalse(results[0]['is_cold_start'])

    def test_account_without_service_history_gets_calculated_cold_start(self):
        higher_rated_service = self.create_listing(
            title='Nyeri Event Catering',
            listing_type='SERVICE',
            rating=4.8,
            review_count=6,
        )
        lower_rated_service = self.create_listing(
            title='Nyeri Event Photography',
            listing_type='SERVICE',
            rating=3.5,
            review_count=2,
        )
        self.client.force_login(self.customer)

        response = self.client.get('/api/recommendations/services/')

        self.assertEqual(response.status_code, 200)
        results = response.json()['results']
        self.assertTrue(results)
        self.assertTrue(all(result['is_cold_start'] for result in results))
        self.assertEqual(results[0]['id'], higher_rated_service.id)
        scores_by_id = {result['id']: result['match_score'] for result in results}
        self.assertEqual(
            scores_by_id[higher_rated_service.id],
            calculate_cold_start_score(
                higher_rated_service.rating,
                higher_rated_service.review_count,
                higher_rated_service.is_verified,
            ),
        )
        self.assertIn(lower_rated_service.id, scores_by_id)

    def test_cancelled_service_booking_does_not_create_personalization(self):
        cancelled_service = self.create_listing(
            title='Nyeri Wedding Catering Service',
            listing_type='SERVICE',
            category='CATERING',
        )
        self.create_listing(
            title='Nyeri Photography Service',
            listing_type='SERVICE',
            category='PHOTOGRAPHY',
        )
        Booking.objects.create(
            customer=self.customer,
            venue=cancelled_service,
            event_title='Cancelled catering booking',
            event_type='WEDDING',
            event_date=timezone.localdate() + timedelta(days=30),
            guest_count=60,
            total_price=30000,
            status='CANCELLED',
        )
        self.client.force_login(self.customer)

        response = self.client.get('/api/recommendations/services/')

        self.assertEqual(response.status_code, 200)
        results = response.json()['results']
        self.assertTrue(results)
        self.assertTrue(all(result['is_cold_start'] for result in results))

    def test_venue_and_service_recommendations_use_separate_listing_spaces(self):
        service = self.create_listing(
            title='Separate Space Floral Service',
            listing_type='SERVICE',
            category='DECORATION',
            description='Floral decoration for events.',
        )

        venue_response = self.client.get(
            '/api/recommendations/venues/',
            {'query': 'separate space floral'},
        )
        service_response = self.client.get(
            '/api/recommendations/services/',
            {'query': 'separate space floral'},
        )

        self.assertEqual(venue_response.status_code, 200)
        self.assertEqual(service_response.status_code, 200)
        venue_results = venue_response.json()['results']
        service_results = service_response.json()['results']
        self.assertTrue(all(item['listing_type'] == 'VENUE' for item in venue_results))
        self.assertEqual([item['id'] for item in service_results], [service.id])
        self.assertTrue(all(item['listing_type'] == 'SERVICE' for item in service_results))

    def test_public_recommendations_exclude_ineligible_listing_and_provider_states(self):
        eligible_venue = self.create_listing(title='Eligibility Physical Venue')
        eligible_service = self.create_listing(
            title='Eligibility Service Listing',
            listing_type='SERVICE',
        )
        missing_listing_document = Venue.objects.create(
            vendor=self.vendor1,
            title='Eligibility Missing Listing Document Venue',
            category='WEDDING',
            location='Nyeri County, Kenya',
            capacity=100,
            price_per_day=30000,
            approval_status='APPROVED',
            is_available=True,
        )
        vendor_without_documents = self.create_vendor_profile('Provider Without Documents')
        missing_business_document = Venue.objects.create(
            vendor=vendor_without_documents,
            listing_type='SERVICE',
            title='Eligibility Missing Business Document Service',
            category='CATERING',
            location='Nyeri County, Kenya',
            capacity=0,
            price_per_day=10000,
            approval_status='APPROVED',
            is_available=True,
        )
        self.create_listing(
            title='Eligibility Unapproved Venue',
            approval_status='PENDING',
        )
        self.create_listing(
            title='Eligibility Unavailable Service',
            listing_type='SERVICE',
            is_available=False,
        )
        unverified_vendor = self.create_vendor_profile(
            'Unverified Provider',
            is_verified=False,
        )
        self.create_listing(
            title='Eligibility Unverified Provider Venue',
            vendor=unverified_vendor,
        )
        inactive_vendor = self.create_vendor_profile(
            'Inactive Provider',
            is_active=False,
        )
        self.create_listing(
            title='Eligibility Inactive Provider Service',
            vendor=inactive_vendor,
            listing_type='SERVICE',
        )

        venue_response = self.client.get(
            '/api/recommendations/venues/',
            {'query': 'eligibility'},
        )
        service_response = self.client.get(
            '/api/recommendations/services/',
            {'query': 'eligibility'},
        )

        self.assertEqual(venue_response.status_code, 200)
        self.assertEqual(service_response.status_code, 200)
        venue_ids = {item['id'] for item in venue_response.json()['results']}
        service_ids = {item['id'] for item in service_response.json()['results']}
        self.assertIn(eligible_venue.id, venue_ids)
        self.assertNotIn(missing_listing_document.id, venue_ids)
        self.assertTrue(venue_ids.issubset({self.venue1.id, eligible_venue.id}))
        self.assertEqual(service_ids, {eligible_service.id})
        self.assertNotIn(missing_business_document.id, service_ids)

    def test_cold_start_and_new_listing_recommendations_use_real_listing_content(self):
        cold_start_recommendations = get_venue_recommendations(
            customer=self.customer,
        )
        self.assertTrue(cold_start_recommendations)
        self.assertTrue(all(item['is_cold_start'] for item in cold_start_recommendations))

        new_listing = self.create_listing(
            title='Azure Orchard Wedding Grounds',
            category='GARDEN',
            description='A newly listed garden venue for wedding celebrations.',
        )
        personalized = get_venue_recommendations(
            customer=self.customer,
            preferences={'query': 'Azure Orchard wedding grounds'},
        )

        self.assertIn(new_listing.id, [item['venue'].id for item in personalized])
        self.assertTrue(all(not item['is_cold_start'] for item in personalized))

    def test_booking_submission_influences_recommendations_more_than_a_view(self):
        wedding_venue = self.create_listing(
            title='Copper Fern Wedding Pavilion',
            category='GARDEN',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            description='Outdoor wedding ceremonies among copper ferns.',
            approval_status='APPROVED',
            is_available=True,
        )
        conference_venue = self.create_listing(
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

    def test_service_listing_interaction_does_not_personalize_venue_recommendations(self):
        service = self.create_listing(
            title='Nyeri Live Jazz and Saxophone Service',
            listing_type='SERVICE',
            category='ENTERTAINMENT',
        )
        UserInteraction.objects.create(
            user=self.customer,
            venue=service,
            listing_type='SERVICE',
            event_type='LISTING_CLICK',
        )

        recommendations = get_venue_recommendations(customer=self.customer)

        self.assertTrue(recommendations)
        self.assertTrue(all(item['is_cold_start'] for item in recommendations))

    def test_completed_service_booking_does_not_set_venue_listing_text_or_budget(self):
        service = self.create_listing(
            title='Nyeri Wedding Catering Service',
            listing_type='SERVICE',
            category='CATERING',
        )
        Booking.objects.create(
            customer=self.customer,
            venue=service,
            event_title='Completed service booking',
            event_type='WEDDING',
            event_date=timezone.localdate() - timedelta(days=1),
            guest_count=80,
            total_price=45000,
            status='COMPLETED',
        )

        preferences = _extract_customer_preferences(self.customer)

        self.assertNotIn(service.title, preferences['text_query'])
        self.assertIsNone(preferences['venue_budget'])
        self.assertEqual(preferences['guest_count'], 80)

    def test_venue_endpoint_does_not_personalize_non_customer_accounts(self):
        UserInteraction.objects.create(
            user=self.provider,
            event_type='SEARCH',
            search_query='Sapphire Ballroom wedding',
        )
        self.client.force_login(self.provider)

        response = self.client.get('/api/recommendations/venues/')

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()['results'])
        self.assertTrue(all(
            item['is_cold_start']
            for item in response.json()['results']
        ))

    def test_recommendation_accuracy_metrics(self):
        relevant_venue = self.create_listing(
            title='Copper Fern Wedding Pavilion',
            category='GARDEN',
            location='Nyeri County, Kenya',
            capacity=200,
            price_per_day=90000,
            approval_status='APPROVED',
            is_available=True,
        )
        self.create_listing(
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

    def test_venue_recommendation_hard_filters(self):
        matching = self.create_listing(
            title='Karatina Wedding Hall',
            listing_type='VENUE',
            category='WEDDING',
            location='Karatina',
            capacity=300,
            price_per_day=25000,
            price_per_hour=3000,
            approval_status='APPROVED',
            is_available=True,
        )
        self.create_listing(
            title='Othaya Small Hall',
            listing_type='VENUE',
            category='WEDDING',
            location='Othaya',
            capacity=80,
            price_per_day=10000,
            price_per_hour=1200,
            approval_status='APPROVED',
            is_available=True,
        )

        response = self.client.get('/api/recommendations/venues/', {
            'location': 'Karatina',
            'category': 'WEDDING',
            'min_budget': '20000',
            'max_budget': '30000',
            'guest_count': '250',
            'event_type': 'Wedding',
        })

        self.assertEqual(response.status_code, 200)
        ids = [item['id'] for item in response.json()['results']]
        self.assertIn(matching.id, ids)
        self.assertTrue(all(item['listing_type'] == 'VENUE' for item in response.json()['results']))

    def test_service_recommendation_hard_filters(self):
        matching = self.create_listing(
            title='Karatina Catering',
            listing_type='SERVICE',
            category='CATERING',
            location='Karatina',
            capacity=200,
            price_per_day=5000,
            approval_status='APPROVED',
            is_available=True,
        )
        self.create_listing(
            title='Othaya Photography',
            listing_type='SERVICE',
            category='PHOTOGRAPHY',
            location='Othaya',
            capacity=50,
            price_per_day=15000,
            approval_status='APPROVED',
            is_available=True,
        )

        response = self.client.get('/api/recommendations/services/', {
            'location': 'Karatina',
            'category': 'CATERING',
            'min_budget': '4000',
            'max_budget': '6000',
            'guest_count': '150',
            'event_type': 'Wedding',
        })

        self.assertEqual(response.status_code, 200)
        ids = [item['id'] for item in response.json()['results']]
        self.assertIn(matching.id, ids)
        self.assertTrue(all(item['listing_type'] == 'SERVICE' for item in response.json()['results']))

    def test_county_listing_does_not_match_town_filter(self):
        county_listing = self.create_listing(
            title='County-level Hall',
            listing_type='VENUE',
            category='WEDDING',
            location='Nyeri County, Kenya',
            capacity=300,
            price_per_day=20000,
            approval_status='APPROVED',
            is_available=True,
        )

        response = self.client.get('/api/recommendations/venues/', {'location': 'Karatina'})
        ids = [item['id'] for item in response.json()['results']]
        self.assertNotIn(county_listing.id, ids)

    def test_invalid_recommendation_budget_returns_bad_request(self):
        response = self.client.get('/api/recommendations/venues/', {
            'min_budget': '-1',
        })
        self.assertEqual(response.status_code, 400)

    def test_custom_locality_is_accepted_and_address_stays_separate(self):
        custom_location = 'Kimathi, Nyeri County, Kenya'
        listing = self.create_listing(
            title='Custom Locality Hall',
            listing_type='VENUE',
            category='WEDDING',
            location=custom_location,
            address='Kimathi Road 12',
            capacity=250,
            price_per_day=22000,
            approval_status='APPROVED',
            is_available=True,
        )
        response = self.client.get('/api/recommendations/venues/', {
            'location': custom_location,
        })
        self.assertEqual(response.status_code, 200)
        ids = [item['id'] for item in response.json()['results']]
        self.assertIn(listing.id, ids)
