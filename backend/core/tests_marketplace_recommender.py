import tempfile
from decimal import Decimal
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone
from scipy import sparse

from core.ml.marketplace_recommender import (
    BASELINE_SIGNAL_WEIGHTS,
    CustomerContextEvent,
    InteractionEvent,
    SparseItemModel,
    build_sparse_interaction_matrix,
    collect_marketplace_training_data,
    collaborative_scores,
    evaluate_temporal_models,
    evaluate_rolling_leave_one_out_models,
    fit_item_model,
    load_marketplace_artifact,
    recommend_for_customer,
    save_marketplace_artifact,
    temporal_train_test_split,
    train_marketplace_artifact,
    _rolling_leave_one_out_folds,
    _as_of_customer_preferences,
)
from core.models import (
    Booking,
    Event,
    User,
    UserInteraction,
    Venue,
    VendorProfile,
    VerificationDocument,
)


class MarketplaceRecommenderTests(TestCase):
    def setUp(self):
        self.customer = User.objects.create_user(
            username='marketplace_customer',
            email='marketplace_customer@example.test',
            password='test-password',
            role='CUSTOMER',
            is_customer=True,
        )
        self.other_customer = User.objects.create_user(
            username='marketplace_other_customer',
            email='marketplace_other_customer@example.test',
            password='test-password',
            role='CUSTOMER',
            is_customer=True,
        )
        self.provider = User.objects.create_user(
            username='marketplace_provider',
            email='marketplace_provider@example.test',
            password='test-password',
            role='VENDOR',
            is_customer=False,
        )
        self.vendor = VendorProfile.objects.create(
            user=self.provider,
            business_name='Verified Marketplace Provider',
            vendor_type='Events',
            description='Venue and event services',
            location='Nyeri County, Kenya',
            verification_status='APPROVED',
            is_verified=True,
        )
        self.venue = self.create_listing('VENUE', 'Garden Venue')
        self.service = self.create_listing('SERVICE', 'Garden Catering Service')
        self.other_venue = self.create_listing('VENUE', 'Garden Hall')
        self.third_venue = self.create_listing('VENUE', 'Garden Pavilion')
        self.fourth_venue = self.create_listing('VENUE', 'Garden Estate')

    def create_listing(self, listing_type, title, **overrides):
        fields = {
            'vendor': self.vendor,
            'listing_type': listing_type,
            'title': title,
            'description': 'Garden event venue and catering service',
            'category': 'WEDDING',
            'location': 'Nyeri County, Kenya',
            'capacity': 100 if listing_type == 'VENUE' else 0,
            'price_per_day': 25000,
            'approval_status': 'APPROVED',
            'is_available': True,
        }
        fields.update(overrides)
        listing = Venue.objects.create(**fields)
        VerificationDocument.objects.create(
            user=listing.vendor.user,
            vendor=listing.vendor,
            listing=listing,
            document_type='BUSINESS_REGISTRATION',
            status='APPROVED',
            file=f'listing-{listing.pk}-business-document.pdf',
        )
        return listing

    @staticmethod
    def event(customer_id, item_id, listing_type, signal, days_ago):
        return InteractionEvent(
            customer_id=customer_id,
            item_id=item_id,
            listing_type=listing_type,
            signal=signal,
            timestamp=timezone.now() - timedelta(days=days_ago),
        )

    def test_collection_uses_actual_listing_type_and_excludes_context_only_pairs(self):
        UserInteraction.objects.create(
            user=self.customer,
            venue=self.service,
            listing_type='VENUE',
            event_type='LISTING_VIEW',
        )
        UserInteraction.objects.create(
            user=self.customer,
            event_type='SEARCH',
            search_query='garden venue',
        )
        UserInteraction.objects.create(
            user=self.provider,
            venue=self.venue,
            event_type='LISTING_CLICK',
        )
        UserInteraction.objects.create(
            user=self.customer,
            vendor=self.vendor,
            event_type='LISTING_CLICK',
        )

        dataset = collect_marketplace_training_data()

        service_events = [
            event for event in dataset.events
            if event.customer_id == self.customer.id
        ]
        self.assertEqual(
            [(event.item_id, event.listing_type) for event in service_events],
            [(self.service.id, 'SERVICE')],
        )
        self.assertEqual(dataset.listings_by_type['VENUE'][0].listing_type, 'VENUE')
        self.assertEqual(dataset.listings_by_type['SERVICE'][0].id, self.service.id)

    def test_collection_preserves_search_event_and_completed_booking_context(self):
        UserInteraction.objects.create(
            user=self.customer,
            event_type='SEARCH',
            search_query='outdoor wedding venue',
            category='WEDDING',
            location_filter='Nyeri County',
        )
        Event.objects.create(
            owner=self.customer,
            name='Garden Wedding',
            event_type='WEDDING',
            date=timezone.localdate() + timedelta(days=30),
            location='Nyeri County',
            expected_guest_count=120,
            budget=Decimal('80000'),
            description='Outdoor garden celebration',
        )
        Booking.objects.create(
            customer=self.customer,
            venue=self.venue,
            event_title='Completed venue booking',
            event_type='WEDDING',
            event_date=timezone.localdate() - timedelta(days=3),
            guest_count=90,
            total_price=60000,
            status='COMPLETED',
        )

        dataset = collect_marketplace_training_data()
        customer_context = [
            event for event in dataset.customer_context_events
            if event.customer_id == self.customer.id
        ]
        preferences, counts = _as_of_customer_preferences(
            self.customer.id,
            'VENUE',
            timezone.now() + timedelta(seconds=1),
            customer_context,
        )

        self.assertIn('outdoor wedding venue', preferences['query'])
        self.assertIn('Garden Wedding', preferences['query'])
        self.assertEqual(preferences['guest_count'], 120)
        self.assertEqual(preferences['overall_budget'], 80000.0)
        self.assertEqual(preferences['venue_budget'], 60000.0)
        self.assertEqual(counts['prior_interaction_records'], 1)
        self.assertEqual(counts['prior_event_records'], 1)
        self.assertEqual(counts['prior_booking_records'], 1)

    def test_as_of_customer_context_excludes_timestamp_ties_and_later_updates(self):
        cutoff = timezone.now()
        context = (
            CustomerContextEvent(
                customer_id=self.customer.id,
                source='INTERACTION',
                timestamp=cutoff - timedelta(hours=2),
                search_query='prior real search',
            ),
            CustomerContextEvent(
                customer_id=self.customer.id,
                source='INTERACTION',
                timestamp=cutoff,
                search_query='tied search',
            ),
            CustomerContextEvent(
                customer_id=self.customer.id,
                source='EVENT',
                timestamp=cutoff - timedelta(days=1),
                updated_at=cutoff,
                event_name='edited after cutoff',
            ),
            CustomerContextEvent(
                customer_id=self.other_customer.id,
                source='INTERACTION',
                timestamp=cutoff - timedelta(hours=1),
                search_query='another customer search',
            ),
        )

        preferences, counts = _as_of_customer_preferences(
            self.customer.id,
            'SERVICE',
            cutoff,
            context,
        )

        self.assertEqual(preferences['query'], 'prior real search')
        self.assertEqual(counts['prior_interaction_records'], 1)
        self.assertEqual(counts['prior_event_records'], 0)

    def test_booking_is_collected_from_booking_record_with_actual_listing_type(self):
        Booking.objects.create(
            customer=self.customer,
            venue=self.service,
            event_title='Catering event',
            event_type='WEDDING',
            event_date=timezone.localdate() + timedelta(days=10),
            guest_count=50,
            total_price=25000,
            status='APPROVED',
        )

        dataset = collect_marketplace_training_data()

        self.assertTrue(any(
            event.customer_id == self.customer.id
            and event.item_id == self.service.id
            and event.listing_type == 'SERVICE'
            and event.signal == 'BOOKING_APPROVED'
            for event in dataset.events
        ))

    def test_sparse_matrices_are_separate_and_include_only_venue_ids(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 4),
            self.event(self.customer.id, self.service.id, 'SERVICE', 'LISTING_CLICK', 3),
        ]

        venue_matrix, venue_customers, venue_items, _, _ = (
            build_sparse_interaction_matrix(events, 'VENUE')
        )
        service_matrix, service_customers, service_items, _, _ = (
            build_sparse_interaction_matrix(events, 'SERVICE')
        )

        self.assertTrue(sparse.isspmatrix_csr(venue_matrix))
        self.assertEqual(venue_customers, {self.customer.id: 0})
        self.assertEqual(venue_items, {self.venue.id: 0})
        self.assertEqual(service_customers, {self.customer.id: 0})
        self.assertEqual(service_items, {self.service.id: 0})
        self.assertEqual(venue_matrix.shape, (1, 1))
        self.assertEqual(service_matrix.shape, (1, 1))

    def test_temporal_split_keeps_all_future_events_out_of_training(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 4),
            self.event(self.customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 3),
            self.event(self.other_customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 2),
            self.event(self.other_customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 1),
        ]

        train, holdout, cutoff = temporal_train_test_split(events, train_fraction=0.5)

        self.assertIsNotNone(cutoff)
        self.assertTrue(train)
        self.assertTrue(holdout)
        self.assertLessEqual(max(event.timestamp.timestamp() for event in train), cutoff)
        self.assertGreater(min(event.timestamp.timestamp() for event in holdout), cutoff)

    def test_temporal_evaluation_reports_all_baselines_and_counts(self):
        base_time = timezone.now()
        Venue.objects.filter(
            id__in=(
                self.venue.id,
                self.other_venue.id,
                self.third_venue.id,
                self.fourth_venue.id,
            )
        ).update(
            created_at=base_time - timedelta(days=20),
            updated_at=base_time - timedelta(days=20),
        )
        venue_listings = [
            Venue.objects.get(pk=listing.pk)
            for listing in (
                self.venue,
                self.other_venue,
                self.third_venue,
                self.fourth_venue,
            )
        ]
        events = [
            InteractionEvent(
                self.customer.id,
                self.venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=10),
            ),
            InteractionEvent(
                self.customer.id,
                self.other_venue.id,
                'VENUE',
                'LISTING_CLICK',
                base_time - timedelta(days=9),
            ),
            InteractionEvent(
                self.customer.id,
                self.third_venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=1),
            ),
            InteractionEvent(
                self.other_customer.id,
                self.venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=10),
            ),
            InteractionEvent(
                self.other_customer.id,
                self.other_venue.id,
                'VENUE',
                'LISTING_CLICK',
                base_time - timedelta(days=9),
            ),
            InteractionEvent(
                self.other_customer.id,
                self.fourth_venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=1),
            ),
        ]

        report = evaluate_temporal_models(
            events,
            [self.customer.id, self.other_customer.id],
            {
                'VENUE': venue_listings,
                'SERVICE': [self.service],
            },
            train_fraction=0.67,
            top_k=2,
        )

        venue_report = report['listing_types']['VENUE']
        self.assertEqual(report['data_summary']['active_customers'], 2)
        self.assertEqual(report['data_summary']['interaction_records'], 6)
        self.assertEqual(report['data_summary']['booking_records'], 0)
        self.assertEqual(report['data_summary']['eligible_listings']['VENUE'], 4)
        self.assertEqual(
            report['data_summary']['positive_training_examples']['VENUE'],
            4,
        )
        self.assertEqual(venue_report['warm_users'], 2)
        self.assertEqual(venue_report['heldout_interactions'], 2)
        self.assertEqual(venue_report['evaluated_users'], 2)
        self.assertEqual(venue_report['training_event_records'], 4)
        self.assertEqual(venue_report['holdout_event_records'], 2)
        self.assertIsNotNone(venue_report['training_period_utc']['start_utc'])
        self.assertIsNotNone(venue_report['holdout_period_utc']['end_utc'])
        self.assertEqual(
            set(venue_report['metrics']),
            {'popularity', 'content', 'collaborative', 'hybrid'},
        )
        self.assertTrue(all(
            metrics is not None
            for metrics in venue_report['metrics'].values()
        ))
        self.assertIn('hit_rate@2', venue_report['metrics']['content'])

    def test_global_temporal_pool_excludes_listings_created_after_target(self):
        base_time = timezone.now()
        historic_created_at = base_time - timedelta(days=30)
        Venue.objects.filter(
            id__in=(
                self.venue.id,
                self.other_venue.id,
                self.third_venue.id,
            )
        ).update(
            created_at=historic_created_at,
            updated_at=historic_created_at,
        )
        future_listing_created_at = base_time - timedelta(hours=12)
        Venue.objects.filter(id=self.fourth_venue.id).update(
            created_at=future_listing_created_at,
            updated_at=future_listing_created_at,
        )
        edited_listing = self.create_listing(
            'VENUE',
            'Listing edited after target',
        )
        Venue.objects.filter(id=edited_listing.id).update(
            created_at=historic_created_at,
            updated_at=base_time - timedelta(hours=12),
        )
        listings = [
            Venue.objects.get(pk=listing.pk)
            for listing in (
                self.venue,
                self.other_venue,
                self.third_venue,
                self.fourth_venue,
                edited_listing,
            )
        ]
        target_time = base_time - timedelta(days=1)
        events = [
            InteractionEvent(
                self.customer.id,
                self.venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=10),
            ),
            InteractionEvent(
                self.customer.id,
                self.other_venue.id,
                'VENUE',
                'LISTING_CLICK',
                base_time - timedelta(days=9),
            ),
            InteractionEvent(
                self.customer.id,
                self.third_venue.id,
                'VENUE',
                'LISTING_VIEW',
                target_time,
            ),
        ]

        report = evaluate_temporal_models(
            events,
            [self.customer.id],
            {'VENUE': listings, 'SERVICE': [self.service]},
            train_fraction=0.67,
            top_k=10,
        )

        venue_report = report['listing_types']['VENUE']
        self.assertEqual(venue_report['evaluated_users'], 1)
        self.assertEqual(venue_report['positive_test_targets'], 1)
        self.assertEqual(
            venue_report['candidate_pool']['min_available_candidates'],
            1,
        )
        self.assertEqual(
            venue_report['candidate_pool']['max_available_candidates'],
            1,
        )

    def test_rolling_leave_one_out_uses_only_strictly_earlier_unseen_targets(self):
        base_time = timezone.now()
        historical_created_at = base_time - timedelta(days=20)
        Venue.objects.filter(
            id__in=(
                self.venue.id,
                self.other_venue.id,
                self.third_venue.id,
                self.fourth_venue.id,
            )
        ).update(
            created_at=historical_created_at,
            updated_at=historical_created_at,
        )
        listings = [
            Venue.objects.get(pk=listing.pk)
            for listing in (
                self.venue,
                self.other_venue,
                self.third_venue,
                self.fourth_venue,
            )
        ]
        events = [
            InteractionEvent(
                self.customer.id,
                self.venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=10),
            ),
            InteractionEvent(
                self.customer.id,
                self.other_venue.id,
                'VENUE',
                'LISTING_CLICK',
                base_time - timedelta(days=9),
            ),
            InteractionEvent(
                self.customer.id,
                self.third_venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=1),
            ),
            InteractionEvent(
                self.other_customer.id,
                self.venue.id,
                'VENUE',
                'LISTING_VIEW',
                base_time - timedelta(days=8),
            ),
            InteractionEvent(
                self.other_customer.id,
                self.third_venue.id,
                'VENUE',
                'LISTING_CLICK',
                base_time - timedelta(days=7),
            ),
        ]
        folds, *_ = _rolling_leave_one_out_folds(
            events,
            {self.customer.id, self.other_customer.id},
            listings,
            'VENUE',
            BASELINE_SIGNAL_WEIGHTS,
            min_history=2,
        )
        customer_fold = next(
            fold for fold in folds if fold.customer_id == self.customer.id
        )
        self.assertTrue(all(
            event.timestamp < customer_fold.target_timestamp
            for event in customer_fold.train_events
        ))
        self.assertFalse(any(
            event.customer_id == self.customer.id
            and event.item_id == customer_fold.target_item_id
            for event in customer_fold.train_events
        ))

        report = evaluate_rolling_leave_one_out_models(
            events,
            [self.customer.id, self.other_customer.id],
            {'VENUE': listings, 'SERVICE': [self.service]},
            top_k=10,
            min_history=2,
        )

        venue_report = report['listing_types']['VENUE']
        self.assertEqual(
            report['evaluation']['method'],
            'rolling-origin leave-one-positive-listing-out',
        )
        self.assertEqual(venue_report['evaluated_users'], 1)
        self.assertEqual(venue_report['positive_test_targets'], 1)
        self.assertEqual(
            venue_report['candidate_pool']['min_available_candidates'],
            2,
        )
        self.assertIsNone(report['listing_types']['SERVICE']['metrics']['content'])
        self.assertTrue(all(
            metrics is not None
            for metrics in venue_report['metrics'].values()
        ))
        self.assertIn('hit_rate@10', venue_report['metrics']['collaborative'])

    def test_temporal_holdout_uses_net_repeated_feedback(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 10),
            self.event(self.customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 9),
            self.event(self.customer.id, self.third_venue.id, 'VENUE', 'FEEDBACK_RELEVANT', 2),
            self.event(self.customer.id, self.third_venue.id, 'VENUE', 'FEEDBACK_NOT_RELEVANT', 1),
        ]

        report = evaluate_temporal_models(
            events,
            [self.customer.id],
            {
                'VENUE': [self.venue, self.other_venue, self.third_venue],
                'SERVICE': [self.service],
            },
            train_fraction=0.5,
            top_k=2,
        )

        self.assertEqual(report['listing_types']['VENUE']['warm_users'], 1)
        self.assertEqual(report['listing_types']['VENUE']['heldout_interactions'], 0)

    def test_collaborative_recommendations_exclude_seen_and_unknown_items(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 4),
            self.event(self.customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 3),
            self.event(self.other_customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 2),
            self.event(self.other_customer.id, self.third_venue.id, 'VENUE', 'LISTING_CLICK', 1),
        ]
        model = fit_item_model(events, 'VENUE', min_history=2)

        results = collaborative_scores(
            model,
            self.customer.id,
            [self.venue.id, self.other_venue.id, self.third_venue.id, 999999],
            top_k=10,
        )

        self.assertEqual([item_id for item_id, _ in results], [self.third_venue.id])
        self.assertEqual(collaborative_scores(model, 999999, [self.third_venue.id], 5), [])

    def test_model_save_reload_preserves_sparse_type_models(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 4),
            self.event(self.customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 3),
        ]
        artifact = train_marketplace_artifact(
            events,
            [self.customer.id],
            {'VENUE': [self.venue, self.other_venue], 'SERVICE': [self.service]},
        )

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'marketplace.joblib'
            save_marketplace_artifact(artifact, path)
            reloaded = load_marketplace_artifact(path)

        self.assertIsInstance(reloaded['models']['VENUE'], SparseItemModel)
        self.assertTrue(sparse.isspmatrix_csr(
            reloaded['models']['VENUE'].interaction_matrix
        ))
        self.assertEqual(reloaded['models']['SERVICE'].listing_type, 'SERVICE')
        self.assertFalse(reloaded['metadata']['customer_pii_persisted'])

    def test_content_cold_start_works_without_interaction_or_artifact(self):
        recommendations = recommend_for_customer(
            self.customer.id,
            'VENUE',
            preferences={'event_type': 'WEDDING'},
            top_k=2,
            artifact_path=Path('missing-marketplace-model.joblib'),
        )

        self.assertTrue(recommendations)
        self.assertTrue(all(result['source'] == 'content' for result in recommendations))
        self.assertTrue(all(isinstance(result['listing'], Venue) for result in recommendations))

    def test_stale_model_candidates_are_filtered_by_current_eligibility(self):
        events = [
            self.event(self.customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 4),
            self.event(self.customer.id, self.other_venue.id, 'VENUE', 'LISTING_CLICK', 3),
            self.event(self.other_customer.id, self.venue.id, 'VENUE', 'LISTING_VIEW', 2),
            self.event(self.other_customer.id, self.third_venue.id, 'VENUE', 'LISTING_CLICK', 1),
        ]
        model = fit_item_model(events, 'VENUE')
        artifact = {
            'artifact_version': 1,
            'models': {'VENUE': model, 'SERVICE': fit_item_model([], 'SERVICE')},
            'metadata': {},
        }
        with tempfile.TemporaryDirectory() as directory:
            artifact_path = Path(directory) / 'marketplace.joblib'
            save_marketplace_artifact(artifact, artifact_path)
            self.third_venue.is_available = False
            self.third_venue.save(update_fields=['is_available'])

            recommendations = recommend_for_customer(
                self.customer.id,
                'VENUE',
                top_k=10,
                artifact_path=artifact_path,
            )

        self.assertNotIn(
            self.third_venue.id,
            [result['listing'].id for result in recommendations],
        )

    @override_settings(LOCYFY_MARKETPLACE_RECOMMENDER_ENABLED=True)
    def test_opt_in_api_keeps_venue_and_service_candidates_separate(self):
        venue_response = self.client.get('/api/recommendations/venues/')
        service_response = self.client.get(
            '/api/recommendations/services/',
            {'query': 'garden catering'},
        )

        self.assertEqual(venue_response.status_code, 200)
        self.assertEqual(service_response.status_code, 200)
        self.assertTrue(all(
            item['listing_type'] == 'VENUE'
            for item in venue_response.json()['results']
        ))
        self.assertTrue(all(
            item['listing_type'] == 'SERVICE'
            for item in service_response.json()['results']
        ))
        self.assertEqual(
            [item['id'] for item in service_response.json()['results']],
            [self.service.id],
        )

    @override_settings(LOCYFY_MARKETPLACE_RECOMMENDER_ENABLED=True)
    @patch('core.views.recommend_for_customer', return_value=[])
    def test_opt_in_api_passes_content_cold_start_preferences(self, recommend):
        response = self.client.get(
            '/api/recommendations/venues/',
            {
                'event_type': 'WEDDING',
                'guest_count': '80',
                'venue_budget': '30000',
                'location': 'Nyeri County, Kenya',
            },
        )

        self.assertEqual(response.status_code, 200)
        recommend.assert_called_once_with(
            customer_id=None,
            listing_type='VENUE',
            preferences={
                'event_type': 'WEDDING',
                'location': 'Nyeri County, Kenya',
                'guest_count': '80',
                'venue_budget': '30000',
            },
            top_k=6,
            candidate_listing_ids=[
                self.venue.id,
                self.other_venue.id,
                self.third_venue.id,
                self.fourth_venue.id,
            ],
        )
