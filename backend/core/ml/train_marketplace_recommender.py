"""Evaluate and train the LOCYFY marketplace recommender from PostgreSQL."""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
import os
from pathlib import Path
import sys
from datetime import datetime, timezone


PROJECT_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = PROJECT_ROOT / 'backend'
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings')

DEFAULT_ARTIFACT_PATH = (
    BACKEND_ROOT
    / 'ml_models'
    / 'recommender'
    / 'locyfy_marketplace_recommender.joblib'
)
DEFAULT_EVALUATION_PATH = (
    BACKEND_ROOT
    / 'ml_models'
    / 'recommender'
    / 'locyfy_marketplace_evaluation.json'
)


def _parse_signal_weights(raw_value):
    try:
        value = json.loads(raw_value)
    except json.JSONDecodeError as exc:
        raise argparse.ArgumentTypeError(
            '--signal-weights-json must be a JSON object.'
        ) from exc
    if not isinstance(value, dict):
        raise argparse.ArgumentTypeError(
            '--signal-weights-json must be a JSON object.'
        )
    return value


def _save_evaluation_report(evaluation, path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = path.with_suffix(path.suffix + '.tmp')
    try:
        temporary_path.write_text(
            json.dumps(evaluation, indent=2, sort_keys=True, allow_nan=False),
            encoding='utf-8',
        )
        temporary_path.replace(path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()
    return path


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=(
            'Evaluate and train the LOCYFY marketplace model from the configured '
            'PostgreSQL database. This command refuses SQLite and other engines.'
        )
    )
    parser.add_argument('--train-fraction', type=float, default=0.8)
    parser.add_argument('--top-k', type=int, default=10)
    parser.add_argument('--min-history', type=int, default=2)
    parser.add_argument(
        '--evaluation-method',
        choices=('rolling_leave_one_out', 'global_temporal'),
        default='rolling_leave_one_out',
        help=(
            'Use strict per-customer rolling leave-one-out by default, or the '
            'global chronological split.'
        ),
    )
    parser.add_argument('--signal-weights-json', default='')
    parser.add_argument('--artifact', type=Path, default=DEFAULT_ARTIFACT_PATH)
    parser.add_argument(
        '--evaluation-report',
        type=Path,
        default=DEFAULT_EVALUATION_PATH,
        help='Path for the JSON report; written only when metrics are evaluable.',
    )
    parser.add_argument(
        '--evaluate-only',
        action='store_true',
        help='Print evaluation without saving a final model.',
    )
    args = parser.parse_args(argv)

    if not 0 < args.train_fraction < 1:
        parser.error('--train-fraction must be greater than 0 and less than 1.')
    if args.top_k < 1:
        parser.error('--top-k must be at least 1.')
    if args.min_history < 1:
        parser.error('--min-history must be at least 1.')

    import django

    django.setup()

    from django.db import DatabaseError, connection

    from core.ml.marketplace_recommender import (
        BASELINE_SIGNAL_WEIGHTS,
        BOOKING_SIGNALS,
        collect_marketplace_training_data,
        evaluate_rolling_leave_one_out_models,
        evaluate_temporal_models,
        save_marketplace_artifact,
        train_marketplace_artifact,
    )

    try:
        weights = (
            _parse_signal_weights(args.signal_weights_json)
            if args.signal_weights_json
            else dict(BASELINE_SIGNAL_WEIGHTS)
        )
    except argparse.ArgumentTypeError as exc:
        parser.error(str(exc))

    if connection.vendor != 'postgresql':
        raise SystemExit(
            'Marketplace training requires the configured PostgreSQL database; '
            'SQLite/test databases are not accepted.'
        )
    try:
        connection.ensure_connection()
        dataset = collect_marketplace_training_data()
    except DatabaseError:
        raise SystemExit(
            'Could not read the configured PostgreSQL database. '
            'No training artifact was saved.'
        ) from None

    if not dataset.events:
        print(json.dumps({
            'data_summary': {
                'active_customers': len(dataset.active_customer_ids),
                'eligible_listings': {
                    listing_type: len(dataset.listings_by_type[listing_type])
                    for listing_type in ('VENUE', 'SERVICE')
                },
                'interaction_records': 0,
                'booking_records': 0,
                'total_event_records': 0,
                'positive_training_examples': {
                    'VENUE': 0,
                    'SERVICE': 0,
                },
            },
            'listing_types': {},
        }, indent=2, sort_keys=True))
        raise SystemExit(
            'No eligible real customer-to-Venue interactions were found. '
            'No metrics or model were produced.'
        )

    if args.evaluation_method == 'rolling_leave_one_out':
        evaluation = evaluate_rolling_leave_one_out_models(
            dataset.events,
            dataset.active_customer_ids,
            dataset.listings_by_type,
            signal_weights=weights,
            top_k=args.top_k,
            min_history=args.min_history,
            customer_context_events=dataset.customer_context_events,
        )
        temporal_diagnostic = evaluate_temporal_models(
            dataset.events,
            dataset.active_customer_ids,
            dataset.listings_by_type,
            signal_weights=weights,
            train_fraction=args.train_fraction,
            top_k=args.top_k,
            min_history=args.min_history,
            customer_context_events=dataset.customer_context_events,
        )
        evaluation['global_temporal_diagnostic'] = temporal_diagnostic
    else:
        evaluation = evaluate_temporal_models(
            dataset.events,
            dataset.active_customer_ids,
            dataset.listings_by_type,
            signal_weights=weights,
            train_fraction=args.train_fraction,
            top_k=args.top_k,
            min_history=args.min_history,
            customer_context_events=dataset.customer_context_events,
        )
        rolling_diagnostic = evaluate_rolling_leave_one_out_models(
            dataset.events,
            dataset.active_customer_ids,
            dataset.listings_by_type,
            signal_weights=weights,
            top_k=args.top_k,
            min_history=args.min_history,
            customer_context_events=dataset.customer_context_events,
        )
        evaluation['rolling_leave_one_out_diagnostic'] = rolling_diagnostic

    booking_signals = set(BOOKING_SIGNALS.values())
    positive_pair_weights = defaultdict(float)
    for event in dataset.events:
        positive_pair_weights[
            (event.listing_type, event.customer_id, event.item_id)
        ] += weights[event.signal]
    evaluation['report_generated_at_utc'] = datetime.now(timezone.utc).isoformat()
    evaluation['source_snapshot'] = {
        **dataset.raw_source_counts,
        'evaluator_event_counts': {
            'interaction_records': sum(
                event.signal not in booking_signals for event in dataset.events
            ),
            'booking_records': sum(
                event.signal in booking_signals for event in dataset.events
            ),
            'total_event_records': len(dataset.events),
            'positive_customer_listing_pairs': {
                listing_type: sum(
                    1 for (event_listing_type, _, _), signal_sum
                    in positive_pair_weights.items()
                    if event_listing_type == listing_type and signal_sum > 0
                )
                for listing_type in ('VENUE', 'SERVICE')
            },
        },
    }
    evaluation['evaluation_scope'] = {
        'training_events': (
            'Interaction and booking events attached to current eligible Venue '
            'records and active customers only. Search/context-only records '
            'are not counted as listing-positive examples.'
        ),
        'customer_context': (
            'Up to 50 prior interactions, 3 planned Events, and 5 completed '
            'Venue-linked Bookings per customer, strictly before the simulated '
            'recommendation timestamp. Mutable Events and Bookings updated at '
            'or after that timestamp are excluded.'
        ),
        'candidate_listings': (
            'Current public catalog eligibility is required, and a listing '
            'must have been created and last updated strictly before its '
            'customer target event.'
        ),
        'planned_events_are_test_targets': False,
        'production_feature_limitations': (
            'Historical event and booking values are available only when their '
            'stored timestamps establish they predate the fold. Historical '
            'approval and availability transitions cannot be reconstructed, '
            'so current public eligibility is used.'
        ),
    }

    print(json.dumps(evaluation, indent=2, sort_keys=True, allow_nan=False))
    try:
        evaluation_path = _save_evaluation_report(
            evaluation,
            args.evaluation_report,
        )
    except OSError as exc:
        raise SystemExit(f'Could not save evaluation report: {exc}') from None
    print(f'Saved LOCYFY evaluation report to {evaluation_path}')
    if args.evaluate_only:
        return 0

    try:
        artifact = train_marketplace_artifact(
            dataset.events,
            dataset.active_customer_ids,
            dataset.listings_by_type,
            signal_weights=weights,
            min_history=args.min_history,
            evaluation=evaluation,
        )
        artifact_path = save_marketplace_artifact(artifact, args.artifact)
    except (OSError, ValueError, DatabaseError) as exc:
        raise SystemExit(f'Marketplace training failed: {exc}') from None

    print(f'Saved LOCYFY marketplace model to {artifact_path}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
