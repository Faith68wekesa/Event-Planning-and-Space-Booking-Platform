"""Train the external RelBench event-interest recommender experiment.

This artifact uses RelBench event IDs and is intentionally not wired into the
LOCYFY venue or service recommendation endpoints.
"""

import argparse
from datetime import datetime, timezone
from pathlib import Path
import sys

import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = PROJECT_ROOT / 'backend'
DEFAULT_DATASET_PATH = (
    PROJECT_ROOT
    / 'data'
    / 'external'
    / 'rel-event'
    / 'training'
    / 'event_interest.csv'
)
DEFAULT_ARTIFACT_PATH = (
    BACKEND_ROOT
    / 'ml_models'
    / 'recommender'
    / 'locyfy_event_recommender.joblib'
)

if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from core.ml.event_recommender import (  # noqa: E402
    ItemBasedEventRecommender,
    evaluate_model_at_k,
    evaluate_popularity_at_k,
    leave_latest_positive_out,
    load_recommender,
    prepare_positive_interactions,
    save_recommender,
)


def train_from_csv(
    dataset_path=DEFAULT_DATASET_PATH,
    artifact_path=DEFAULT_ARTIFACT_PATH,
    top_k=10,
):
    source = Path(dataset_path)
    interactions = pd.read_csv(source)
    positive_pairs, data_stats = prepare_positive_interactions(interactions)
    train_pairs, heldout, split_stats = leave_latest_positive_out(positive_pairs)

    evaluation_model = ItemBasedEventRecommender.fit(train_pairs)
    model_metrics = evaluate_model_at_k(evaluation_model, heldout, top_k)
    baseline_metrics = evaluate_popularity_at_k(
        evaluation_model,
        train_pairs,
        heldout,
        top_k,
    )

    final_model = ItemBasedEventRecommender.fit(positive_pairs)
    metadata = {
        'dataset': str(source.resolve()),
        'training_method': 'item-based collaborative filtering with cosine similarity',
        'holdout_method': 'latest distinct positive event per user with at least two positives',
        'trained_at': datetime.now(timezone.utc).isoformat(),
        'top_k': int(top_k),
        'data_stats': data_stats,
        'holdout_stats': {
            **split_stats,
            'evaluation_users': model_metrics['evaluated_users'],
            'unseen_target_events': model_metrics['unseen_target_events'],
        },
        'evaluation': model_metrics,
        'popularity_baseline': baseline_metrics,
        'final_model_users': len(final_model.user_ids),
        'final_model_events': len(final_model.event_ids),
        'final_model_positive_pairs': int(len(positive_pairs)),
    }
    artifact = save_recommender(final_model, artifact_path, metadata)

    # Verify the just-written artifact through the same public loader used by Django.
    loaded_model = load_recommender(artifact)
    if len(loaded_model.user_ids) != len(final_model.user_ids):
        raise RuntimeError('Loaded artifact user mapping does not match trained model.')
    if len(loaded_model.event_ids) != len(final_model.event_ids):
        raise RuntimeError('Loaded artifact event mapping does not match trained model.')

    return {
        'data_stats': data_stats,
        'split_stats': split_stats,
        'model_metrics': model_metrics,
        'baseline_metrics': baseline_metrics,
        'model': loaded_model,
        'artifact_path': artifact,
    }


def main():
    parser = argparse.ArgumentParser(
        description='Train and evaluate the RelBench event-interest recommender.'
    )
    parser.add_argument(
        '--dataset',
        type=Path,
        default=DEFAULT_DATASET_PATH,
        help='Path to the real event_interest.csv training data.',
    )
    parser.add_argument(
        '--artifact',
        type=Path,
        default=DEFAULT_ARTIFACT_PATH,
        help='Path where the trained joblib artifact will be saved.',
    )
    parser.add_argument(
        '--top-k',
        type=int,
        default=10,
        help='Cutoff used for Precision, Recall, and MAP evaluation.',
    )
    args = parser.parse_args()

    if args.top_k < 1:
        parser.error('--top-k must be a positive integer.')

    result = train_from_csv(args.dataset, args.artifact, args.top_k)
    stats = result['data_stats']
    split = result['split_stats']
    model_metrics = result['model_metrics']
    baseline = result['baseline_metrics']
    k = args.top_k

    print(f'Dataset: {Path(args.dataset).resolve()}')
    print(f'Input rows: {stats["records"]}')
    print(f'Positive rows (interested == 1): {stats["positive_records"]}')
    print(f'Unique positive user-event pairs: {stats["positive_pairs"]}')
    print(
        'Duplicate positive rows collapsed: '
        f'{stats["duplicate_positive_records_collapsed"]}'
    )
    print(
        f'Positive users: {stats["positive_users"]}; '
        f'positive events: {stats["positive_events"]}'
    )
    print(
        f'Holdout users: {split["users_with_holdout"]}; '
        f'training pairs in evaluation model: {split["training_pairs"]}'
    )
    print(
        f'Evaluated warm-item users: {model_metrics["evaluated_users"]}; '
        f'unseen holdout events excluded: {model_metrics["unseen_target_events"]}'
    )
    print(
        f'Item-CF Precision@{k}: {model_metrics[f"precision@{k}"]:.6f}; '
        f'Recall@{k}: {model_metrics[f"recall@{k}"]:.6f}; '
        f'MAP@{k}: {model_metrics[f"map@{k}"]:.6f}'
    )
    print(
        f'Popularity baseline Precision@{k}: {baseline[f"precision@{k}"]:.6f}; '
        f'Recall@{k}: {baseline[f"recall@{k}"]:.6f}; '
        f'MAP@{k}: {baseline[f"map@{k}"]:.6f}'
    )
    print(
        f'Final model mappings: {len(result["model"].user_ids)} users, '
        f'{len(result["model"].event_ids)} events'
    )
    print(f'Artifact saved and loaded: {result["artifact_path"]}')


if __name__ == '__main__':
    main()
