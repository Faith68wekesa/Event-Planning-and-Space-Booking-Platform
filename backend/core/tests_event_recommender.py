import tempfile
import unittest
from pathlib import Path

import pandas as pd

from core.ml.event_recommender import (
    REQUIRED_COLUMNS,
    ItemBasedEventRecommender,
    evaluate_model_at_k,
    leave_latest_positive_out,
    load_recommender,
    prepare_positive_interactions,
    save_recommender,
)


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATASET_PATH = (
    PROJECT_ROOT
    / 'data'
    / 'external'
    / 'rel-event'
    / 'training'
    / 'event_interest.csv'
)


class RelBenchEventRecommenderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not DATASET_PATH.is_file():
            raise unittest.SkipTest(
                f'Real RelBench training data is not available at {DATASET_PATH}.'
            )

        interactions = pd.read_csv(DATASET_PATH)
        cls.positive_pairs, cls.data_stats = prepare_positive_interactions(interactions)
        cls.train_pairs, cls.heldout, cls.split_stats = leave_latest_positive_out(
            cls.positive_pairs
        )
        cls.evaluation_model = ItemBasedEventRecommender.fit(cls.train_pairs)
        cls.metrics = evaluate_model_at_k(cls.evaluation_model, cls.heldout, top_k=10)
        cls.final_model = ItemBasedEventRecommender.fit(cls.positive_pairs)
        cls.temp_directory = tempfile.TemporaryDirectory()
        cls.artifact_path = Path(cls.temp_directory.name) / 'event-recommender.joblib'
        save_recommender(cls.final_model, cls.artifact_path, {'test': True})
        cls.loaded_model = load_recommender(cls.artifact_path)

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, 'temp_directory'):
            cls.temp_directory.cleanup()

    def test_trains_on_real_data_and_produces_holdout_metrics(self):
        self.assertGreater(self.data_stats['records'], 0)
        self.assertGreater(self.data_stats['positive_pairs'], 0)
        self.assertGreater(self.metrics['evaluated_users'], 0)
        for metric in ('precision@10', 'recall@10', 'map@10'):
            self.assertGreaterEqual(self.metrics[metric], 0.0)
            self.assertLessEqual(self.metrics[metric], 1.0)

    def test_holdout_interactions_are_not_in_training_matrix(self):
        train_pairs = set(zip(self.train_pairs['user'], self.train_pairs['event']))
        heldout_pairs = set(zip(self.heldout['user'], self.heldout['event']))
        self.assertTrue(train_pairs.isdisjoint(heldout_pairs))

    def test_saved_artifact_loads_and_returns_recommendations(self):
        user_with_recommendations = next(
            (
                user_id
                for user_id in self.loaded_model.user_ids
                if self.loaded_model.recommend(user_id, top_k=1)
            ),
            None,
        )
        self.assertIsNotNone(user_with_recommendations)
        self.assertTrue(self.artifact_path.is_file())
        self.assertEqual(self.loaded_model.metadata, {'test': True})
        self.assertEqual(
            self.loaded_model.recommend(user_with_recommendations, top_k=3),
            self.final_model.recommend(user_with_recommendations, top_k=3),
        )

    def test_recommendations_exclude_previously_interested_events(self):
        user_id = next(
            user_id
            for user_id in self.loaded_model.user_ids
            if self.loaded_model.recommend(user_id, top_k=1)
        )
        user_index = self.loaded_model.user_to_index[user_id]
        history = self.loaded_model.interactions.getrow(user_index)
        liked_events = {
            self.loaded_model.event_ids[index]
            for index in history.indices
        }
        recommendations = self.loaded_model.recommend(user_id, top_k=10)

        self.assertTrue(recommendations)
        self.assertTrue(
            all(item['event_id'] not in liked_events for item in recommendations)
        )

    def test_scores_equal_mean_calculated_item_similarity(self):
        user_id = next(
            user_id
            for user_id in self.loaded_model.user_ids
            if self.loaded_model.recommend(user_id, top_k=1)
        )
        recommendation = self.loaded_model.recommend(user_id, top_k=1)[0]
        user_index = self.loaded_model.user_to_index[user_id]
        event_index = self.loaded_model.event_to_index[recommendation['event_id']]
        history = self.loaded_model.interactions.getrow(user_index)
        expected = (
            history @ self.loaded_model.item_similarity
        ).toarray().ravel()[event_index] / history.nnz

        self.assertAlmostEqual(recommendation['score'], float(expected), places=6)

    def test_unknown_user_returns_no_recommendations(self):
        self.assertEqual(self.loaded_model.recommend(object()), [])

    def test_empty_and_invalid_datasets_raise_clear_errors(self):
        with self.assertRaisesRegex(ValueError, 'no interaction records'):
            prepare_positive_interactions(pd.DataFrame(columns=REQUIRED_COLUMNS))
        with self.assertRaisesRegex(ValueError, 'missing required columns'):
            prepare_positive_interactions(pd.DataFrame({'user': [1]}))


if __name__ == '__main__':
    unittest.main()
