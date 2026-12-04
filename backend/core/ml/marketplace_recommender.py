"""Sparse, temporal collaborative filtering for LOCYFY marketplace listings."""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone as datetime_timezone
from pathlib import Path
from typing import Iterable, Mapping

import joblib
import numpy as np
from django.contrib.auth import get_user_model
from django.utils import timezone
from scipy.sparse import csr_matrix
from sklearn.metrics.pairwise import cosine_similarity

from core.catalog import get_public_catalog_queryset
from core.models import Booking, Event, UserInteraction, Venue
from core.ml.recommender import (
    INTERACTION_PREFERENCE_WEIGHTS,
    _build_venue_text,
    get_service_recommendations as content_service_recommendations,
    get_venue_recommendations as content_venue_recommendations,
)


LISTING_TYPES = ('VENUE', 'SERVICE')
ARTIFACT_VERSION = 1
MIN_CF_HISTORY = 2
DEFAULT_ARTIFACT_PATH = (
    Path(__file__).resolve().parents[2]
    / 'ml_models'
    / 'recommender'
    / 'locyfy_marketplace_recommender.joblib'
)

# Transparent equal-event-count baseline. These are configurable starting
# values, not evaluated or production-calibrated signal weights.
BASELINE_SIGNAL_WEIGHTS = {
    'LISTING_VIEW': 1.0,
    'LISTING_CLICK': 1.0,
    'BOOKING_FORM_OPEN': 1.0,
    'SEARCH': 1.0,
    'CATEGORY_INTEREST': 1.0,
    'FEEDBACK_RELEVANT': 1.0,
    'FEEDBACK_NOT_RELEVANT': -1.0,
    'BOOKING_PENDING': 1.0,
    'BOOKING_APPROVED': 1.0,
    'BOOKING_COMPLETED': 1.0,
    'BOOKING_REJECTED': 0.0,
    'BOOKING_CANCELLED': 0.0,
}

LISTING_INTERACTION_TYPES = {
    'LISTING_VIEW',
    'LISTING_CLICK',
    'BOOKING_FORM_OPEN',
    'SEARCH',
    'CATEGORY_INTEREST',
}
BOOKING_SIGNALS = {
    'PENDING': 'BOOKING_PENDING',
    'APPROVED': 'BOOKING_APPROVED',
    'COMPLETED': 'BOOKING_COMPLETED',
    'REJECTED': 'BOOKING_REJECTED',
    'CANCELLED': 'BOOKING_CANCELLED',
}


@dataclass(frozen=True)
class InteractionEvent:
    customer_id: int
    item_id: int
    listing_type: str
    signal: str
    timestamp: datetime


@dataclass
class CollectedMarketplaceData:
    active_customer_ids: tuple[int, ...]
    listings_by_type: dict[str, tuple[Venue, ...]]
    events: tuple[InteractionEvent, ...]
    customer_context_events: tuple['CustomerContextEvent', ...]
    raw_source_counts: dict


@dataclass(frozen=True)
class CustomerContextEvent:
    customer_id: int
    source: str
    timestamp: datetime
    updated_at: datetime | None = None
    listing_type: str | None = None
    item_id: int | None = None
    event_type: str = ''
    search_query: str = ''
    category: str = ''
    location: str = ''
    listing_text: str = ''
    event_name: str = ''
    description: str = ''
    guest_count: int | None = None
    budget: float | None = None


@dataclass
class SparseItemModel:
    listing_type: str
    customer_to_index: dict[int, int]
    item_to_index: dict[int, int]
    customer_ids: tuple[int, ...]
    item_ids: tuple[int, ...]
    interaction_matrix: csr_matrix
    item_similarity: csr_matrix
    seen_items_by_customer: dict[int, tuple[int, ...]]
    signal_weights: dict[str, float]
    min_history: int


@dataclass(frozen=True)
class EvaluationFold:
    customer_id: int
    target_item_id: int
    target_timestamp: datetime
    train_events: tuple[InteractionEvent, ...]
    candidate_listings: tuple[Venue, ...]


def _validate_signal_weights(signal_weights: Mapping[str, float] | None) -> dict[str, float]:
    weights = dict(BASELINE_SIGNAL_WEIGHTS)
    if signal_weights:
        unknown_signals = set(signal_weights) - set(BASELINE_SIGNAL_WEIGHTS)
        if unknown_signals:
            raise ValueError(
                'Unsupported signal weight names: '
                + ', '.join(sorted(unknown_signals))
            )
        weights.update(signal_weights)

    for signal, value in weights.items():
        try:
            numeric_value = float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f'Signal weight for {signal!r} must be numeric.') from exc
        if not np.isfinite(numeric_value):
            raise ValueError(f'Signal weight for {signal!r} must be finite.')
        weights[signal] = numeric_value
    return weights


def _timestamp_key(value: datetime) -> float:
    if timezone.is_naive(value):
        value = value.replace(tzinfo=datetime_timezone.utc)
    return value.astimezone(datetime_timezone.utc).timestamp()


def collect_marketplace_training_data() -> CollectedMarketplaceData:
    """Collect only active customer events attached to eligible Venue listings."""
    User = get_user_model()
    active_customer_ids = tuple(
        User.objects.filter(
            role='CUSTOMER',
            is_customer=True,
            is_active=True,
        ).values_list('id', flat=True)
    )
    listings_by_type = {listing_type: [] for listing_type in LISTING_TYPES}
    eligible_listings = list(
        get_public_catalog_queryset()
        .filter(listing_type__in=LISTING_TYPES)
        .select_related('owner__user', 'vendor__user')
        .order_by('id')
    )
    listing_type_by_id = {}
    for listing in eligible_listings:
        listings_by_type[listing.listing_type].append(listing)
        listing_type_by_id[listing.id] = listing.listing_type
    listings_by_id = {listing.id: listing for listing in eligible_listings}

    raw_source_counts = {
        'active_customers': len(active_customer_ids),
        'eligible_listings': {
            listing_type: len(listings_by_type[listing_type])
            for listing_type in LISTING_TYPES
        },
        'user_interaction_rows': UserInteraction.objects.count(),
        'booking_rows': Booking.objects.count(),
        'event_rows': Event.objects.count(),
    }

    if not active_customer_ids or not listing_type_by_id:
        return CollectedMarketplaceData(
            active_customer_ids=active_customer_ids,
            listings_by_type={
                listing_type: tuple(listings)
                for listing_type, listings in listings_by_type.items()
            },
            events=(),
            customer_context_events=(),
            raw_source_counts=raw_source_counts,
        )

    now = timezone.now()
    events = []
    customer_context_events = []
    interactions = (
        UserInteraction.objects.filter(
            user_id__in=active_customer_ids,
            venue_id__in=listing_type_by_id,
            vendor__isnull=True,
            event_type__in=(
                *LISTING_INTERACTION_TYPES,
                'RECOMMENDATION_FEEDBACK',
            ),
        )
        .only(
            'user_id',
            'venue_id',
            'event_type',
            'metadata',
            'timestamp',
        )
        .order_by('timestamp', 'id')
    )
    for interaction in interactions.iterator(chunk_size=1000):
        timestamp = interaction.timestamp
        if timestamp is None or _timestamp_key(timestamp) > _timestamp_key(now):
            continue

        if interaction.event_type == 'RECOMMENDATION_FEEDBACK':
            metadata = interaction.metadata if isinstance(interaction.metadata, dict) else {}
            feedback = metadata.get('feedback')
            signal = {
                'RELEVANT': 'FEEDBACK_RELEVANT',
                'NOT_RELEVANT': 'FEEDBACK_NOT_RELEVANT',
            }.get(feedback)
            if signal is None:
                continue
        else:
            signal = interaction.event_type

        events.append(InteractionEvent(
            customer_id=interaction.user_id,
            item_id=interaction.venue_id,
            listing_type=listing_type_by_id[interaction.venue_id],
            signal=signal,
            timestamp=timestamp,
        ))

    context_interactions = (
        UserInteraction.objects.filter(
            user_id__in=active_customer_ids,
            vendor__isnull=True,
            event_type__in=(
                'SEARCH',
                'CATEGORY_INTEREST',
                'LISTING_VIEW',
                'LISTING_CLICK',
                'BOOKING_FORM_OPEN',
                'BOOKING_SUBMITTED',
            ),
        )
        .only(
            'user_id',
            'venue_id',
            'listing_type',
            'event_type',
            'search_query',
            'category',
            'location_filter',
            'timestamp',
        )
        .order_by('timestamp', 'id')
    )
    for interaction in context_interactions.iterator(chunk_size=1000):
        if (
            interaction.timestamp is None
            or _timestamp_key(interaction.timestamp) > _timestamp_key(now)
        ):
            continue
        listing = listings_by_id.get(interaction.venue_id)
        listing_text = ''
        if (
            listing
            and interaction.event_type in {
                'LISTING_VIEW',
                'LISTING_CLICK',
                'BOOKING_FORM_OPEN',
                'BOOKING_SUBMITTED',
            }
        ):
            listing_text = _build_venue_text(listing)
        customer_context_events.append(CustomerContextEvent(
            customer_id=interaction.user_id,
            source='INTERACTION',
            timestamp=interaction.timestamp,
            listing_type=listing.listing_type if listing else None,
            item_id=listing.id if listing else None,
            event_type=interaction.event_type,
            search_query=interaction.search_query or '',
            category=interaction.category or '',
            location=interaction.location_filter or '',
            listing_text=listing_text,
        ))

    planned_events = (
        Event.objects.filter(owner_id__in=active_customer_ids)
        .exclude(status='Cancelled')
        .only(
            'owner_id',
            'name',
            'event_type',
            'location',
            'expected_guest_count',
            'budget',
            'description',
            'created_at',
            'updated_at',
        )
        .order_by('created_at', 'id')
    )
    for event in planned_events.iterator(chunk_size=1000):
        if (
            event.created_at is None
            or event.updated_at is None
            or _timestamp_key(event.created_at) > _timestamp_key(now)
            or _timestamp_key(event.updated_at) > _timestamp_key(now)
        ):
            continue
        customer_context_events.append(CustomerContextEvent(
            customer_id=event.owner_id,
            source='EVENT',
            timestamp=event.created_at,
            updated_at=event.updated_at,
            event_type=event.event_type or '',
            location=event.location or '',
            event_name=event.name or '',
            description=event.description or '',
            guest_count=event.expected_guest_count,
            budget=float(event.budget) if event.budget is not None else None,
        ))

    bookings = (
        Booking.objects.filter(
            customer_id__in=active_customer_ids,
            venue_id__in=listing_type_by_id,
            vendor__isnull=True,
        )
        .only(
            'customer_id',
            'venue_id',
            'event_type',
            'guest_count',
            'total_price',
            'status',
            'created_at',
            'updated_at',
        )
        .select_related('venue')
        .order_by('updated_at', 'id')
    )
    for booking in bookings.iterator(chunk_size=1000):
        signal = BOOKING_SIGNALS.get(booking.status)
        timestamp = booking.updated_at or booking.created_at
        if (
            signal is None
            or timestamp is None
            or _timestamp_key(timestamp) > _timestamp_key(now)
        ):
            continue
        if (
            booking.status == 'COMPLETED'
            and booking.created_at is not None
            and booking.updated_at is not None
            and _timestamp_key(booking.created_at) <= _timestamp_key(now)
            and _timestamp_key(booking.updated_at) <= _timestamp_key(now)
        ):
            listing = listings_by_id.get(booking.venue_id)
            if listing:
                customer_context_events.append(CustomerContextEvent(
                    customer_id=booking.customer_id,
                    source='BOOKING',
                    timestamp=timestamp,
                    updated_at=booking.updated_at,
                    listing_type=listing.listing_type,
                    item_id=listing.id,
                    event_type=booking.event_type or '',
                    listing_text=_build_venue_text(listing),
                    guest_count=booking.guest_count,
                    budget=(
                        float(booking.total_price)
                        if booking.total_price is not None else None
                    ),
                ))
        events.append(InteractionEvent(
            customer_id=booking.customer_id,
            item_id=booking.venue_id,
            listing_type=listing_type_by_id[booking.venue_id],
            signal=signal,
            timestamp=timestamp,
        ))

    events.sort(key=lambda event: (
        _timestamp_key(event.timestamp),
        event.customer_id,
        event.item_id,
        event.signal,
    ))
    return CollectedMarketplaceData(
        active_customer_ids=active_customer_ids,
        listings_by_type={
            listing_type: tuple(listings)
            for listing_type, listings in listings_by_type.items()
        },
        events=tuple(events),
        customer_context_events=tuple(customer_context_events),
        raw_source_counts=raw_source_counts,
    )


def build_sparse_interaction_matrix(
    events: Iterable[InteractionEvent],
    listing_type: str,
    signal_weights: Mapping[str, float] | None = None,
):
    """Build a customer × Venue-ID CSR matrix and preserve all seen pairs."""
    if listing_type not in LISTING_TYPES:
        raise ValueError(f'Unsupported listing type: {listing_type!r}.')

    weights = _validate_signal_weights(signal_weights)
    selected_events = [
        event for event in events
        if event.listing_type == listing_type
    ]
    customer_ids = tuple(sorted({event.customer_id for event in selected_events}))
    item_ids = tuple(sorted({event.item_id for event in selected_events}))
    customer_to_index = {customer_id: index for index, customer_id in enumerate(customer_ids)}
    item_to_index = {item_id: index for index, item_id in enumerate(item_ids)}

    pair_values = Counter()
    seen_items = defaultdict(set)
    for event in selected_events:
        if event.signal not in weights:
            raise ValueError(f'No configured weight for signal {event.signal!r}.')
        seen_items[event.customer_id].add(event.item_id)
        pair_values[(event.customer_id, event.item_id)] += weights[event.signal]

    rows = []
    columns = []
    values = []
    for (customer_id, item_id), value in pair_values.items():
        if value == 0:
            continue
        rows.append(customer_to_index[customer_id])
        columns.append(item_to_index[item_id])
        values.append(float(value))

    matrix = csr_matrix(
        (values, (rows, columns)),
        shape=(len(customer_ids), len(item_ids)),
        dtype=np.float64,
    )
    return (
        matrix,
        customer_to_index,
        item_to_index,
        {customer_id: tuple(sorted(items)) for customer_id, items in seen_items.items()},
        weights,
    )


def fit_item_model(
    events: Iterable[InteractionEvent],
    listing_type: str,
    signal_weights: Mapping[str, float] | None = None,
    min_history: int = MIN_CF_HISTORY,
) -> SparseItemModel:
    if min_history < 1:
        raise ValueError('min_history must be at least one.')
    matrix, customer_to_index, item_to_index, seen_items, weights = (
        build_sparse_interaction_matrix(events, listing_type, signal_weights)
    )
    if matrix.shape[1]:
        similarity = cosine_similarity(matrix.transpose(), dense_output=False).tocsr()
        similarity.setdiag(0)
        similarity.eliminate_zeros()
    else:
        similarity = csr_matrix((0, 0), dtype=np.float64)

    customer_ids = tuple(
        customer_id
        for customer_id, _ in sorted(customer_to_index.items(), key=lambda pair: pair[1])
    )
    item_ids = tuple(
        item_id
        for item_id, _ in sorted(item_to_index.items(), key=lambda pair: pair[1])
    )
    return SparseItemModel(
        listing_type=listing_type,
        customer_to_index=customer_to_index,
        item_to_index=item_to_index,
        customer_ids=customer_ids,
        item_ids=item_ids,
        interaction_matrix=matrix,
        item_similarity=similarity,
        seen_items_by_customer=seen_items,
        signal_weights=weights,
        min_history=min_history,
    )


def collaborative_scores(
    model: SparseItemModel,
    customer_id: int,
    candidate_item_ids: Iterable[int],
    top_k: int,
    additional_seen_item_ids: Iterable[int] = (),
) -> list[tuple[int, float]]:
    """Rank eligible, unseen trained items by the model's raw CF score."""
    if top_k <= 0 or model.listing_type not in LISTING_TYPES:
        return []
    customer_index = model.customer_to_index.get(customer_id)
    if customer_index is None:
        return []

    user_row = model.interaction_matrix.getrow(customer_index)
    positive_history = int(np.count_nonzero(user_row.data > 0))
    if positive_history < model.min_history:
        return []

    scores = (user_row @ model.item_similarity).toarray().ravel()
    seen = set(model.seen_items_by_customer.get(customer_id, ()))
    seen.update(additional_seen_item_ids)
    ranked = []
    for item_id in set(candidate_item_ids):
        item_index = model.item_to_index.get(item_id)
        if item_index is None or item_id in seen:
            continue
        score = float(scores[item_index])
        if np.isfinite(score) and score > 0:
            ranked.append((item_id, score))
    ranked.sort(key=lambda pair: (-pair[1], pair[0]))
    return ranked[:top_k]


def temporal_train_test_split(
    events: Iterable[InteractionEvent],
    train_fraction: float = 0.8,
):
    """Split at a timestamp boundary; no event after the cutoff enters training."""
    if not 0 < train_fraction < 1:
        raise ValueError('train_fraction must be strictly between zero and one.')
    events = list(events)
    timestamps = sorted({_timestamp_key(event.timestamp) for event in events})
    if len(timestamps) < 2:
        return events, [], None

    split_index = max(
        1,
        min(len(timestamps) - 1, int(len(timestamps) * train_fraction)),
    )
    cutoff = timestamps[split_index - 1]
    train = [event for event in events if _timestamp_key(event.timestamp) <= cutoff]
    test = [event for event in events if _timestamp_key(event.timestamp) > cutoff]
    return train, test, cutoff


def _positive_history_counts(model: SparseItemModel) -> dict[int, int]:
    counts = {}
    for customer_id, customer_index in model.customer_to_index.items():
        counts[customer_id] = int(
            np.count_nonzero(model.interaction_matrix.getrow(customer_index).data > 0)
        )
    return counts


def _popularity_scores(
    model: SparseItemModel,
    customer_id: int,
    candidate_item_ids: Iterable[int],
    top_k: int,
):
    if top_k <= 0:
        return []
    positive_matrix = model.interaction_matrix.copy()
    positive_matrix.data = np.maximum(positive_matrix.data, 0)
    positive_matrix.eliminate_zeros()
    popularity = np.asarray(positive_matrix.sum(axis=0)).ravel()
    seen = set(model.seen_items_by_customer.get(customer_id, ()))
    ranked = []
    for item_id in set(candidate_item_ids):
        item_index = model.item_to_index.get(item_id)
        if item_index is None or item_id in seen:
            continue
        score = float(popularity[item_index])
        if score > 0:
            ranked.append((item_id, score))
    ranked.sort(key=lambda pair: (-pair[1], pair[0]))
    return ranked[:top_k]


def _history_query(
    customer_id: int,
    train_events: Iterable[InteractionEvent],
    listings_by_id: Mapping[int, Venue],
    weights: Mapping[str, float],
):
    history = [
        event for event in train_events
        if event.customer_id == customer_id and weights[event.signal] > 0
    ]
    history.sort(key=lambda event: _timestamp_key(event.timestamp))
    snippets = []
    for event in history:
        listing = listings_by_id.get(event.item_id)
        if listing:
            snippets.extend((
                listing.title,
                listing.category,
                listing.location,
                listing.description,
            ))
    return ' '.join(str(value).strip() for value in snippets if value and str(value).strip())


def _as_of_customer_context(
    customer_id: int,
    as_of: datetime,
    customer_context_events: Iterable[CustomerContextEvent],
):
    cutoff = _timestamp_key(as_of)
    eligible = [
        event for event in customer_context_events
        if event.customer_id == customer_id
        and _timestamp_key(event.timestamp) < cutoff
        and (
            event.updated_at is None
            or _timestamp_key(event.updated_at) < cutoff
        )
    ]
    by_source = {
        source: sorted(
            (event for event in eligible if event.source == source),
            key=lambda event: (
                _timestamp_key(event.timestamp),
                event.item_id or 0,
            ),
            reverse=True,
        )[:limit]
        for source, limit in (
            ('INTERACTION', 50),
            ('EVENT', 3),
            ('BOOKING', 5),
        )
    }
    return tuple(
        event
        for source in ('EVENT', 'BOOKING', 'INTERACTION')
        for event in by_source[source]
    )


def _as_of_customer_preferences(
    customer_id: int,
    listing_type: str,
    as_of: datetime,
    customer_context_events: Iterable[CustomerContextEvent],
):
    context = _as_of_customer_context(
        customer_id,
        as_of,
        customer_context_events,
    )
    preferences = {}
    text_tokens = []
    for event in context:
        if event.source == 'INTERACTION':
            interaction_tokens = [
                value for value in (
                    event.search_query,
                    event.category,
                    event.location,
                )
                if value and value.strip()
            ]
            if (
                event.listing_type == listing_type
                and event.event_type in {
                    'LISTING_VIEW',
                    'LISTING_CLICK',
                    'BOOKING_FORM_OPEN',
                    'BOOKING_SUBMITTED',
                }
                and event.listing_text
            ):
                interaction_tokens.append(event.listing_text)
            text_tokens.extend(
                interaction_tokens
                * INTERACTION_PREFERENCE_WEIGHTS.get(event.event_type, 1)
            )
        elif event.source == 'EVENT':
            text_tokens.extend(
                value for value in (
                    event.event_name,
                    event.event_type,
                    event.location,
                    event.description,
                )
                if value and value.strip()
            )
            if event.event_type and 'event_type' not in preferences:
                preferences['event_type'] = event.event_type
            if (
                event.guest_count
                and event.guest_count > 0
                and 'guest_count' not in preferences
                and listing_type == 'VENUE'
            ):
                preferences['guest_count'] = event.guest_count
            if (
                event.budget
                and event.budget > 0
                and 'overall_budget' not in preferences
                and listing_type == 'VENUE'
            ):
                preferences['overall_budget'] = event.budget
        elif event.source == 'BOOKING':
            if event.event_type:
                text_tokens.append(event.event_type)
            if event.listing_type == listing_type and event.listing_text:
                text_tokens.append(event.listing_text)
            if listing_type == 'VENUE':
                if (
                    event.guest_count
                    and event.guest_count > 0
                    and 'guest_count' not in preferences
                ):
                    preferences['guest_count'] = event.guest_count
                if (
                    event.listing_type == 'VENUE'
                    and event.budget
                    and event.budget > 0
                    and 'venue_budget' not in preferences
                ):
                    preferences['venue_budget'] = event.budget

    query = ' '.join(token.strip() for token in text_tokens if token.strip())
    if query:
        preferences['query'] = query
    counts = {
        f'prior_{source.lower()}_records': sum(
            event.source == source for event in context
        )
        for source in ('INTERACTION', 'EVENT', 'BOOKING')
    }
    return preferences, counts


def _content_ranked_ids(
    customer_id: int,
    listing_type: str,
    train_events: Iterable[InteractionEvent],
    listings: Iterable[Venue],
    weights: Mapping[str, float],
    top_k: int,
    candidate_item_ids: Iterable[int] | None = None,
    customer_context_events: Iterable[CustomerContextEvent] = (),
    as_of: datetime | None = None,
):
    customer_context_events = tuple(customer_context_events)
    listings = list(listings)
    listings_by_id = {listing.id: listing for listing in listings}
    preferences = {}
    if as_of is not None:
        preferences, _ = _as_of_customer_preferences(
            customer_id,
            listing_type,
            as_of,
            customer_context_events,
        )
    history_query = _history_query(
        customer_id,
        train_events,
        listings_by_id,
        weights,
    )
    if history_query and not customer_context_events:
        preferences['query'] = ' '.join(
            part for part in (preferences.get('query', ''), history_query)
            if part
        )
    if listing_type == 'VENUE':
        recommendations = content_venue_recommendations(
            customer=None,
            preferences=preferences,
            top_k=top_k,
            candidate_venues=listings,
        )
        ranked = [
            (recommendation['venue'].id, float(recommendation['match_score']))
            for recommendation in recommendations
        ]
    else:
        recommendations = content_service_recommendations(
            services=listings,
            query=preferences.get('query'),
            top_k=top_k,
            preferences=preferences,
        )
        ranked = [
            (recommendation['service'].id, float(recommendation['match_score']))
            for recommendation in recommendations
        ]
    if candidate_item_ids is not None:
        allowed = set(candidate_item_ids)
        ranked = [row for row in ranked if row[0] in allowed]
    return ranked


def _metric_values(ranked_item_ids, relevant_item_id, top_k):
    if relevant_item_id is None:
        return None
    rank = next(
        (
            index
            for index, item_id in enumerate(ranked_item_ids[:top_k], start=1)
            if item_id == relevant_item_id
        ),
        None,
    )
    hit = rank is not None
    return {
        f'precision@{top_k}': (1.0 / top_k) if hit else 0.0,
        f'recall@{top_k}': 1.0 if hit else 0.0,
        f'map@{top_k}': (1.0 / rank) if hit else 0.0,
        f'ndcg@{top_k}': (1.0 / np.log2(rank + 1)) if hit else 0.0,
        f'hit_rate@{top_k}': 1.0 if hit else 0.0,
    }


def _mean_metrics(per_user):
    if not per_user:
        return None
    keys = per_user[0].keys()
    return {
        key: float(np.mean([metric[key] for metric in per_user]))
        for key in keys
    }


def _period_bounds(events):
    timestamps = sorted(_timestamp_key(event.timestamp) for event in events)
    if not timestamps:
        return {'start_utc': None, 'end_utc': None}
    return {
        'start_utc': datetime.fromtimestamp(
            timestamps[0],
            datetime_timezone.utc,
        ).isoformat(),
        'end_utc': datetime.fromtimestamp(
            timestamps[-1],
            datetime_timezone.utc,
        ).isoformat(),
    }


def _candidate_pool_summary(candidate_counts):
    return {
        'folds_with_one_available_candidate': sum(
            count == 1 for count in candidate_counts
        ),
        'min_available_candidates': (
            min(candidate_counts) if candidate_counts else None
        ),
        'max_available_candidates': (
            max(candidate_counts) if candidate_counts else None
        ),
        'mean_available_candidates': (
            float(np.mean(candidate_counts)) if candidate_counts else None
        ),
    }


def _empty_profile_context():
    return {
        'folds_with_prior_interaction_context': 0,
        'prior_interaction_context_records': 0,
        'folds_with_prior_planned_events': 0,
        'prior_planned_events': 0,
        'folds_with_prior_completed_bookings': 0,
        'prior_completed_bookings': 0,
    }


def _record_profile_context(
    summary,
    customer_id,
    as_of,
    customer_context_events,
):
    context = _as_of_customer_context(
        customer_id,
        as_of,
        customer_context_events,
    )
    for source, fold_key, count_key in (
        ('INTERACTION', 'folds_with_prior_interaction_context', 'prior_interaction_context_records'),
        ('EVENT', 'folds_with_prior_planned_events', 'prior_planned_events'),
        ('BOOKING', 'folds_with_prior_completed_bookings', 'prior_completed_bookings'),
    ):
        count = sum(event.source == source for event in context)
        if count:
            summary[fold_key] += 1
            summary[count_key] += count


def evaluate_temporal_models(
    events: Iterable[InteractionEvent],
    active_customer_ids: Iterable[int],
    listings_by_type: Mapping[str, Iterable[Venue]],
    signal_weights: Mapping[str, float] | None = None,
    train_fraction: float = 0.8,
    top_k: int = 10,
    min_history: int = MIN_CF_HISTORY,
    customer_context_events: Iterable[CustomerContextEvent] = (),
):
    """Compare popularity, content, CF, and content-backfilled CF temporally."""
    weights = _validate_signal_weights(signal_weights)
    active_customer_ids = set(active_customer_ids)
    events = list(events)
    customer_context_events = tuple(customer_context_events)
    booking_signals = set(BOOKING_SIGNALS.values())
    eligible_listings = {
        listing_type: tuple(listings_by_type.get(listing_type, ()))
        for listing_type in LISTING_TYPES
    }
    report = {
        'temporal_split': {
            'method': 'global chronological timestamp boundary',
            'train_fraction': train_fraction,
            'top_k': top_k,
            'min_history': min_history,
            'candidate_window': (
                'currently eligible listings created and last updated '
                'strictly before the target timestamp'
            ),
        },
        'signal_weights': weights,
        'data_summary': {
            'active_customers': len(active_customer_ids),
            'eligible_listings': {
                listing_type: len(eligible_listings[listing_type])
                for listing_type in LISTING_TYPES
            },
            'interaction_records': sum(
                event.signal not in booking_signals for event in events
            ),
            'booking_records': sum(
                event.signal in booking_signals for event in events
            ),
            'total_event_records': len(events),
            'positive_training_examples': {},
        },
        'listing_types': {},
    }

    for listing_type in LISTING_TYPES:
        typed_events = [event for event in events if event.listing_type == listing_type]
        listings = list(eligible_listings[listing_type])
        eligible_item_ids = {listing.id for listing in listings}
        listings_by_id = {listing.id: listing for listing in listings}
        train_events, test_events, cutoff = temporal_train_test_split(
            typed_events,
            train_fraction=train_fraction,
        )
        model = fit_item_model(
            train_events,
            listing_type,
            signal_weights=weights,
            min_history=min_history,
        )
        history_counts = _positive_history_counts(model)
        positive_training_examples = int(
            np.count_nonzero(model.interaction_matrix.data > 0)
        )
        warm_users = {
            customer_id
            for customer_id, count in history_counts.items()
            if count >= min_history
        }
        cold_users = active_customer_ids - warm_users
        training_seen = model.seen_items_by_customer

        heldout_pair_weights = Counter()
        heldout_pair_latest = {}
        for event in test_events:
            if event.customer_id not in warm_users:
                continue
            if event.item_id not in eligible_item_ids:
                continue
            listing = listings_by_id[event.item_id]
            if (
                _timestamp_key(listing.created_at) >= _timestamp_key(event.timestamp)
                or _timestamp_key(listing.updated_at) >= _timestamp_key(event.timestamp)
            ):
                continue
            if event.item_id in training_seen.get(event.customer_id, ()):
                continue
            pair = (event.customer_id, event.item_id)
            heldout_pair_weights[pair] += weights[event.signal]
            latest = heldout_pair_latest.get(pair)
            if latest is None or _timestamp_key(event.timestamp) >= _timestamp_key(latest.timestamp):
                heldout_pair_latest[pair] = event

        heldout_by_customer = {}
        for pair, pair_weight in heldout_pair_weights.items():
            if pair_weight <= 0:
                continue
            customer_id, _ = pair
            event = heldout_pair_latest[pair]
            current = heldout_by_customer.get(customer_id)
            if current is None or _timestamp_key(event.timestamp) >= _timestamp_key(current.timestamp):
                heldout_by_customer[customer_id] = event

        model_metrics = {
            name: []
            for name in ('popularity', 'content', 'collaborative', 'hybrid')
        }
        candidate_counts = []
        profile_context = _empty_profile_context()
        for customer_id, heldout in heldout_by_customer.items():
            additional_seen = training_seen.get(customer_id, ())
            candidate_listings = tuple(
                listing for listing in listings
                if _timestamp_key(listing.created_at)
                < _timestamp_key(heldout.timestamp)
                and _timestamp_key(listing.updated_at)
                < _timestamp_key(heldout.timestamp)
            )
            candidate_ids = {
                listing.id for listing in candidate_listings
            }.difference(additional_seen)
            candidate_counts.append(len(candidate_ids))
            if heldout.item_id not in candidate_ids:
                continue
            as_of = (
                datetime.fromtimestamp(cutoff, datetime_timezone.utc)
                if cutoff is not None else heldout.timestamp
            )
            _record_profile_context(
                profile_context,
                customer_id,
                as_of,
                customer_context_events,
            )
            popularity = _popularity_scores(
                model,
                customer_id,
                candidate_ids,
                top_k,
            )
            content = _content_ranked_ids(
                customer_id,
                listing_type,
                train_events,
                candidate_listings,
                weights,
                max(top_k, len(candidate_ids)),
                candidate_item_ids=candidate_ids,
                customer_context_events=customer_context_events,
                as_of=as_of,
            )
            collaborative = collaborative_scores(
                model,
                customer_id,
                candidate_ids,
                top_k,
            )
            hybrid = list(collaborative)
            hybrid_ids = {item_id for item_id, _ in hybrid}
            for item_id, score in content:
                if item_id not in hybrid_ids:
                    hybrid.append((item_id, score))
                    hybrid_ids.add(item_id)
                    if len(hybrid) >= top_k:
                        break

            rankings = {
                'popularity': [item_id for item_id, _ in popularity],
                'content': [item_id for item_id, _ in content[:top_k]],
                'collaborative': [item_id for item_id, _ in collaborative],
                'hybrid': [item_id for item_id, _ in hybrid[:top_k]],
            }
            for model_name, ranked_ids in rankings.items():
                metrics = _metric_values(ranked_ids, heldout.item_id, top_k)
                if metrics is not None:
                    model_metrics[model_name].append(metrics)

        pair_count = len({
            (event.customer_id, event.item_id)
            for event in typed_events
        })
        report['listing_types'][listing_type] = {
            'customers': len(active_customer_ids),
            'interacting_customers': len({
                event.customer_id for event in typed_events
            }),
            'eligible_listings': len(listings),
            'interaction_records': sum(
                event.signal not in booking_signals for event in typed_events
            ),
            'booking_records': sum(
                event.signal in booking_signals for event in typed_events
            ),
            'training_event_records': len(train_events),
            'holdout_event_records': len(test_events),
            'training_positive_examples': positive_training_examples,
            'training_period_utc': _period_bounds(train_events),
            'holdout_period_utc': _period_bounds(test_events),
            'interaction_pairs': pair_count,
            'warm_users': len(warm_users),
            'cold_users': len(cold_users),
            'warm_users_without_holdout': (
                len(warm_users) - len(heldout_by_customer)
            ),
            'evaluated_users': len(model_metrics['content']),
            'heldout_interactions': len(model_metrics['content']),
            'positive_test_targets': len(model_metrics['content']),
            'candidate_pool': _candidate_pool_summary(candidate_counts),
            'profile_context': profile_context,
            'temporal_cutoff_utc': (
                datetime.fromtimestamp(cutoff, datetime_timezone.utc).isoformat()
                if cutoff is not None else None
            ),
            'metrics': {
                name: _mean_metrics(values)
                for name, values in model_metrics.items()
            },
            'unavailable_reason': (
                None if model_metrics['content'] else (
                    'No warm customer had a later positive target that was '
                    'unseen in training and whose listing was already created '
                    'and last updated before the target timestamp.'
                )
            ),
        }
        report['data_summary']['positive_training_examples'][listing_type] = (
            positive_training_examples
        )
    return report


def _rolling_leave_one_out_folds(
    events: Iterable[InteractionEvent],
    active_customer_ids: Iterable[int],
    listings: Iterable[Venue],
    listing_type: str,
    signal_weights: Mapping[str, float],
    min_history: int,
):
    """Build per-customer as-of folds with an unseen, positive listing target."""
    typed_events = [
        event for event in events
        if event.listing_type == listing_type
        and event.customer_id in active_customer_ids
    ]
    events_by_pair = defaultdict(list)
    for event in typed_events:
        events_by_pair[(event.customer_id, event.item_id)].append(event)

    listings_by_id = {listing.id: listing for listing in listings}
    folds = []
    customers_with_positive_pairs = set()
    customers_without_warm_history = set()
    customers_without_eligible_target = set()
    positive_pair_count = 0

    for customer_id in active_customer_ids:
        positive_pairs = []
        for (pair_customer_id, item_id), pair_events in events_by_pair.items():
            if pair_customer_id != customer_id:
                continue
            if sum(signal_weights[event.signal] for event in pair_events) <= 0:
                continue
            listing = listings_by_id.get(item_id)
            if listing is None:
                continue
            positive_pair_count += 1
            first_seen = min(
                pair_events,
                key=lambda event: _timestamp_key(event.timestamp),
            )
            positive_pairs.append((first_seen, item_id, listing))

        if not positive_pairs:
            continue
        customers_with_positive_pairs.add(customer_id)
        positive_pairs.sort(
            key=lambda row: (_timestamp_key(row[0].timestamp), row[1]),
            reverse=True,
        )

        found_warm_history = False
        for target_event, target_item_id, target_listing in positive_pairs:
            target_timestamp = _timestamp_key(target_event.timestamp)
            if (
                _timestamp_key(target_listing.created_at) >= target_timestamp
                or _timestamp_key(target_listing.updated_at) >= target_timestamp
            ):
                continue

            # Strictly earlier events only; timestamp ties cannot leak into training.
            train_events = tuple(
                event for event in typed_events
                if _timestamp_key(event.timestamp) < target_timestamp
            )
            model = fit_item_model(
                train_events,
                listing_type,
                signal_weights=signal_weights,
                min_history=min_history,
            )
            history = _positive_history_counts(model)
            if history.get(customer_id, 0) < min_history:
                continue
            found_warm_history = True

            candidate_listings = tuple(
                listing for listing in listings_by_id.values()
                if (
                    _timestamp_key(listing.created_at) < target_timestamp
                    and _timestamp_key(listing.updated_at) < target_timestamp
                )
            )
            candidate_ids = {listing.id for listing in candidate_listings}
            if (
                target_item_id not in candidate_ids
                or target_item_id in model.seen_items_by_customer.get(customer_id, ())
            ):
                continue

            folds.append(EvaluationFold(
                customer_id=customer_id,
                target_item_id=target_item_id,
                target_timestamp=target_event.timestamp,
                train_events=train_events,
                candidate_listings=candidate_listings,
            ))
            break

        if not found_warm_history:
            customers_without_warm_history.add(customer_id)
        elif not any(fold.customer_id == customer_id for fold in folds):
            customers_without_eligible_target.add(customer_id)

    return (
        folds,
        customers_with_positive_pairs,
        customers_without_warm_history,
        customers_without_eligible_target,
        positive_pair_count,
    )


def evaluate_rolling_leave_one_out_models(
    events: Iterable[InteractionEvent],
    active_customer_ids: Iterable[int],
    listings_by_type: Mapping[str, Iterable[Venue]],
    signal_weights: Mapping[str, float] | None = None,
    top_k: int = 10,
    min_history: int = MIN_CF_HISTORY,
    customer_context_events: Iterable[CustomerContextEvent] = (),
):
    """Evaluate one latest unseen-positive target per customer using rolling origins.

    Every fold trains only on events strictly earlier than that customer's
    first recorded event for the held-out listing. The fold requires a warm
    interaction history and listings that existed by its target timestamp.
    """
    if top_k < 1:
        raise ValueError('top_k must be at least one.')
    if min_history < 1:
        raise ValueError('min_history must be at least one.')

    weights = _validate_signal_weights(signal_weights)
    active_customer_ids = set(active_customer_ids)
    events = list(events)
    customer_context_events = tuple(customer_context_events)
    booking_signals = set(BOOKING_SIGNALS.values())
    report = {
        'evaluation': {
            'method': 'rolling-origin leave-one-positive-listing-out',
            'target_definition': (
                'latest customer-listing pair with positive net signal; '
                'the pair is unseen before its first recorded event'
            ),
            'training_window': (
                'all eligible events strictly earlier than the target timestamp; '
                'timestamp ties are excluded'
            ),
            'candidate_window': (
                'currently eligible listings created and last updated '
                'strictly before target time'
            ),
            'top_k': top_k,
            'min_history': min_history,
        },
        'signal_weights': weights,
        'data_summary': {
            'active_customers': len(active_customer_ids),
            'eligible_listings': {},
            'interaction_records': sum(
                event.signal not in booking_signals for event in events
            ),
            'booking_records': sum(
                event.signal in booking_signals for event in events
            ),
            'total_event_records': len(events),
        },
        'listing_types': {},
    }

    for listing_type in LISTING_TYPES:
        listings = tuple(listings_by_type.get(listing_type, ()))
        typed_events = tuple(
            event for event in events if event.listing_type == listing_type
        )
        (
            folds,
            customers_with_positive_pairs,
            customers_without_warm_history,
            customers_without_eligible_target,
            positive_pair_count,
        ) = _rolling_leave_one_out_folds(
            typed_events,
            active_customer_ids,
            listings,
            listing_type,
            weights,
            min_history,
        )

        model_metrics = {
            name: []
            for name in ('popularity', 'content', 'collaborative', 'hybrid')
        }
        candidate_counts = []
        profile_context = _empty_profile_context()
        for fold in folds:
            model = fit_item_model(
                fold.train_events,
                listing_type,
                signal_weights=weights,
                min_history=min_history,
            )
            candidate_ids = {listing.id for listing in fold.candidate_listings}
            seen = set(model.seen_items_by_customer.get(fold.customer_id, ()))
            candidate_ids.difference_update(seen)
            candidate_counts.append(len(candidate_ids))
            if fold.target_item_id not in candidate_ids:
                continue

            _record_profile_context(
                profile_context,
                fold.customer_id,
                fold.target_timestamp,
                customer_context_events,
            )
            popularity = _popularity_scores(
                model,
                fold.customer_id,
                candidate_ids,
                top_k,
            )
            content = _content_ranked_ids(
                fold.customer_id,
                listing_type,
                fold.train_events,
                fold.candidate_listings,
                weights,
                max(top_k, len(listings)),
                candidate_item_ids=candidate_ids,
                customer_context_events=customer_context_events,
                as_of=fold.target_timestamp,
            )
            collaborative = collaborative_scores(
                model,
                fold.customer_id,
                candidate_ids,
                top_k,
            )
            hybrid = list(collaborative)
            hybrid_ids = {item_id for item_id, _ in hybrid}
            for item_id, score in content:
                if item_id not in hybrid_ids:
                    hybrid.append((item_id, score))
                    hybrid_ids.add(item_id)
                    if len(hybrid) >= top_k:
                        break

            rankings = {
                'popularity': [item_id for item_id, _ in popularity],
                'content': [item_id for item_id, _ in content[:top_k]],
                'collaborative': [item_id for item_id, _ in collaborative],
                'hybrid': [item_id for item_id, _ in hybrid[:top_k]],
            }
            for model_name, ranked_ids in rankings.items():
                metrics = _metric_values(
                    ranked_ids,
                    fold.target_item_id,
                    top_k,
                )
                if metrics is not None:
                    model_metrics[model_name].append(metrics)

        evaluated_users = len(folds)
        report['data_summary']['eligible_listings'][listing_type] = len(listings)
        report['listing_types'][listing_type] = {
            'customers_with_positive_pairs': len(customers_with_positive_pairs),
            'positive_test_targets': evaluated_users,
            'evaluated_users': evaluated_users,
            'users_without_warm_history': len(customers_without_warm_history),
            'users_without_eligible_unseen_target': len(
                customers_without_eligible_target
            ),
            'positive_customer_listing_pairs': positive_pair_count,
            'candidate_pool': _candidate_pool_summary(candidate_counts),
            'interaction_records': sum(
                event.signal not in booking_signals for event in typed_events
            ),
            'booking_records': sum(
                event.signal in booking_signals for event in typed_events
            ),
            'metrics': {
                name: _mean_metrics(values)
                for name, values in model_metrics.items()
            },
            'profile_context': profile_context,
            'unavailable_reason': (
                None if folds else (
                    'No customer had the required number of positive prior '
                    'items and a later, eligible, previously unseen positive target.'
                )
            ),
        }
    return report


def train_marketplace_artifact(
    events: Iterable[InteractionEvent],
    active_customer_ids: Iterable[int],
    listings_by_type: Mapping[str, Iterable[Venue]],
    signal_weights: Mapping[str, float] | None = None,
    min_history: int = MIN_CF_HISTORY,
    evaluation: Mapping | None = None,
):
    weights = _validate_signal_weights(signal_weights)
    events = list(events)
    if not events:
        raise ValueError('No valid customer-to-Venue interactions were found.')

    models = {
        listing_type: fit_item_model(
            events,
            listing_type,
            signal_weights=weights,
            min_history=min_history,
        )
        for listing_type in LISTING_TYPES
    }
    if not any(model.interaction_matrix.nnz for model in models.values()):
        raise ValueError('Interactions produced no non-zero training matrix.')

    metadata = {
        'trained_at_utc': timezone.now().astimezone(datetime_timezone.utc).isoformat(),
        'active_customer_count': len(set(active_customer_ids)),
        'eligible_listings': {
            listing_type: len(tuple(listings_by_type.get(listing_type, ())))
            for listing_type in LISTING_TYPES
        },
        'interaction_events': len(events),
        'interaction_pairs': {
            listing_type: len({
                (event.customer_id, event.item_id)
                for event in events
                if event.listing_type == listing_type
            })
            for listing_type in LISTING_TYPES
        },
        'signal_weights': weights,
        'weighting_policy': 'configurable weighted event aggregation; baseline weights are uncalibrated',
        'min_history': min_history,
        'evaluation': dict(evaluation or {}),
        'customer_pii_persisted': False,
    }
    return {
        'artifact_version': ARTIFACT_VERSION,
        'models': models,
        'metadata': metadata,
    }


def save_marketplace_artifact(artifact: Mapping, path=DEFAULT_ARTIFACT_PATH):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = path.with_suffix(path.suffix + '.tmp')
    try:
        joblib.dump(dict(artifact), temporary_path, compress=3)
        temporary_path.replace(path)
    finally:
        temporary_path.unlink(missing_ok=True)
    return path


def load_marketplace_artifact(path=DEFAULT_ARTIFACT_PATH):
    artifact = joblib.load(Path(path))
    if not isinstance(artifact, dict) or artifact.get('artifact_version') != ARTIFACT_VERSION:
        raise ValueError('Unsupported LOCYFY marketplace recommender artifact.')
    return artifact


def _content_fallback(customer, listing_type, preferences, eligible_listings, top_k):
    if listing_type == 'VENUE':
        recommendations = content_venue_recommendations(
            customer=customer,
            preferences=preferences,
            top_k=max(top_k, len(eligible_listings)),
        )
        return [
            {
                'listing': result['venue'],
                'score': float(result['match_score']),
                'source': 'content',
                'is_cold_start': bool(result.get('is_cold_start', False)),
            }
            for result in recommendations
        ]

    recommendations = content_service_recommendations(
        services=eligible_listings,
        customer=customer,
        preferences=preferences,
        top_k=max(top_k, len(eligible_listings)),
    )
    return [
        {
            'listing': result['service'],
            'score': float(result['match_score']),
            'source': 'content',
            'is_cold_start': bool(result.get('is_cold_start', False)),
        }
        for result in recommendations
    ]


def recommend_for_customer(
    customer_id,
    listing_type,
    preferences=None,
    top_k=10,
    artifact_path=DEFAULT_ARTIFACT_PATH,
    candidate_listing_ids=None,
):
    """Use warm-start CF, with eligible content-ranked listings as fallback/backfill."""
    if listing_type not in LISTING_TYPES:
        raise ValueError(f'Unsupported listing type: {listing_type!r}.')
    if top_k <= 0:
        return []

    eligible_queryset = (
        get_public_catalog_queryset()
        .filter(listing_type=listing_type)
        .select_related('owner__user', 'vendor__user')
        .order_by('id')
    )
    if candidate_listing_ids is not None:
        candidate_ids = set(candidate_listing_ids)
        if not candidate_ids:
            return []
        eligible_queryset = eligible_queryset.filter(id__in=candidate_ids)
    eligible_listings = list(eligible_queryset)
    if not eligible_listings:
        return []
    eligible_by_id = {listing.id: listing for listing in eligible_listings}

    User = get_user_model()
    customer = None
    try:
        customer = User.objects.filter(
            pk=customer_id,
            role='CUSTOMER',
            is_customer=True,
            is_active=True,
        ).first()
    except (TypeError, ValueError):
        customer = None

    content = _content_fallback(
        customer,
        listing_type,
        preferences,
        eligible_listings,
        top_k,
    )
    content = [
        result
        for result in content
        if isinstance(result.get('listing'), Venue)
        and result['listing'].id in eligible_by_id
        and result['listing'].listing_type == listing_type
    ]
    artifact_path = Path(artifact_path)
    if not customer or not artifact_path.is_file():
        return content[:top_k]

    artifact = load_marketplace_artifact(artifact_path)
    model = artifact['models'].get(listing_type)
    if not isinstance(model, SparseItemModel):
        return content[:top_k]

    eligible_ids = set(eligible_by_id)
    seen_now = set(UserInteraction.objects.filter(
        user_id=customer.id,
        venue_id__in=eligible_ids,
    ).values_list('venue_id', flat=True))
    seen_now.update(Booking.objects.filter(
        customer_id=customer.id,
        venue_id__in=eligible_ids,
    ).values_list('venue_id', flat=True))

    collaborative = collaborative_scores(
        model,
        customer.id,
        eligible_ids,
        top_k,
        additional_seen_item_ids=seen_now,
    )
    results = [
        {
            'listing': eligible_by_id[item_id],
            'score': score,
            'source': 'collaborative',
            'is_cold_start': False,
        }
        for item_id, score in collaborative
    ]
    result_ids = {result['listing'].id for result in results}
    for candidate in content:
        item_id = candidate['listing'].id
        if item_id in seen_now or item_id in result_ids or item_id not in eligible_by_id:
            continue
        results.append(candidate)
        result_ids.add(item_id)
        if len(results) >= top_k:
            break
    return results[:top_k]
