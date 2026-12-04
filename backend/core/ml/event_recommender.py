"""Collaborative filtering for the external RelBench event-interest experiment.

Event IDs in this module belong to RelBench and are not LOCYFY marketplace IDs.
"""

from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix
from sklearn.metrics.pairwise import cosine_similarity


REQUIRED_COLUMNS = (
    'user',
    'event',
    'invited',
    'timestamp',
    'interested',
    'not_interested',
)
ARTIFACT_VERSION = 1
DEFAULT_ARTIFACT_PATH = (
    Path(__file__).resolve().parents[2]
    / 'ml_models'
    / 'recommender'
    / 'locyfy_event_recommender.joblib'
)


def prepare_positive_interactions(data):
    """Validate the source CSV and collapse positive duplicate user-event rows."""
    if not isinstance(data, pd.DataFrame):
        raise TypeError('Interactions must be provided as a pandas DataFrame.')

    missing_columns = [column for column in REQUIRED_COLUMNS if column not in data.columns]
    if missing_columns:
        raise ValueError(
            'Dataset is missing required columns: '
            + ', '.join(missing_columns)
        )
    if data.empty:
        raise ValueError('Dataset contains no interaction records.')

    interactions = data.loc[:, REQUIRED_COLUMNS].copy()
    null_counts = interactions.isna().sum()
    missing_values = {
        column: int(count)
        for column, count in null_counts.items()
        if count
    }
    if missing_values:
        raise ValueError(f'Dataset contains missing values: {missing_values}')

    for column in ('user', 'event'):
        blank_ids = interactions[column].map(
            lambda value: isinstance(value, str) and not value.strip()
        )
        if blank_ids.any():
            raise ValueError(f'Dataset contains blank {column} identifiers.')

    for column in ('invited', 'interested', 'not_interested'):
        values = pd.to_numeric(interactions[column], errors='coerce')
        if values.isna().any() or not values.isin((0, 1)).all():
            raise ValueError(f'Column {column!r} must contain only 0 or 1.')
        interactions[column] = values.astype('int8')

    interactions['timestamp'] = pd.to_datetime(
        interactions['timestamp'],
        errors='coerce',
        utc=True,
    )
    if interactions['timestamp'].isna().any():
        raise ValueError('Dataset contains invalid timestamps.')

    positive_records = interactions.loc[
        interactions['interested'].eq(1),
        ['user', 'event', 'timestamp'],
    ]
    if positive_records.empty:
        raise ValueError('Dataset contains no positive interested interactions.')

    positive_pairs = (
        positive_records
        .groupby(['user', 'event'], as_index=False, sort=False)
        .agg(timestamp=('timestamp', 'max'))
    )
    stats = {
        'records': int(len(interactions)),
        'positive_records': int(len(positive_records)),
        'positive_pairs': int(len(positive_pairs)),
        'duplicate_positive_records_collapsed': int(
            len(positive_records) - len(positive_pairs)
        ),
        'positive_users': int(positive_pairs['user'].nunique()),
        'positive_events': int(positive_pairs['event'].nunique()),
    }
    return positive_pairs, stats


def leave_latest_positive_out(positive_pairs):
    """Hold out each eligible user's latest positive interaction.

    Users with only one positive interaction remain in training but cannot be
    evaluated without removing their only training signal.
    """
    if positive_pairs.empty:
        raise ValueError('Cannot split an empty set of positive interactions.')

    unique_pairs = positive_pairs.drop_duplicates(['user', 'event']).copy()
    counts = unique_pairs.groupby('user', sort=False)['event'].nunique()
    eligible_users = set(counts[counts >= 2].index)
    if not eligible_users:
        raise ValueError(
            'User-based holdout requires at least one user with two '
            'distinct positive events.'
        )

    latest = (
        unique_pairs
        .sort_values('timestamp', kind='mergesort')
        .groupby('user', sort=False)
        .tail(1)
    )
    heldout = latest.loc[latest['user'].isin(eligible_users)].copy()

    pair_index = pd.MultiIndex.from_frame(unique_pairs[['user', 'event']])
    heldout_index = pd.MultiIndex.from_frame(heldout[['user', 'event']])
    train = unique_pairs.loc[~pair_index.isin(heldout_index)].copy()

    return train.reset_index(drop=True), heldout.reset_index(drop=True), {
        'users_with_holdout': int(len(heldout)),
        'training_pairs': int(len(train)),
    }


def _python_scalar(value):
    return value.item() if isinstance(value, np.generic) else value


def _stable_id_key(value):
    return type(value).__name__, str(value)


class ItemBasedEventRecommender:
    """Rank unseen events by mean item-item cosine similarity to user history."""

    def __init__(self, user_ids, event_ids, interactions, item_similarity):
        self.user_ids = tuple(_python_scalar(value) for value in user_ids)
        self.event_ids = tuple(_python_scalar(value) for value in event_ids)
        self.user_to_index = {
            user_id: index for index, user_id in enumerate(self.user_ids)
        }
        self.event_to_index = {
            event_id: index for index, event_id in enumerate(self.event_ids)
        }
        self.interactions = csr_matrix(interactions, dtype=np.float32)
        self.item_similarity = csr_matrix(item_similarity, dtype=np.float32)
        self.metadata = {}

        expected_shape = (len(self.user_ids), len(self.event_ids))
        if self.interactions.shape != expected_shape:
            raise ValueError('Interaction matrix dimensions do not match mappings.')
        if self.item_similarity.shape != (len(self.event_ids), len(self.event_ids)):
            raise ValueError('Item similarity matrix dimensions do not match events.')

    @classmethod
    def fit(cls, positive_pairs):
        if positive_pairs.empty:
            raise ValueError('Cannot train from an empty set of positive interactions.')
        if not {'user', 'event'}.issubset(positive_pairs.columns):
            raise ValueError('Training interactions require user and event columns.')

        pairs = positive_pairs[['user', 'event']].drop_duplicates().copy()
        user_ids = sorted(
            {_python_scalar(value) for value in pairs['user']},
            key=_stable_id_key,
        )
        event_ids = sorted(
            {_python_scalar(value) for value in pairs['event']},
            key=_stable_id_key,
        )
        user_to_index = {value: index for index, value in enumerate(user_ids)}
        event_to_index = {value: index for index, value in enumerate(event_ids)}

        row_indices = [
            user_to_index[_python_scalar(value)]
            for value in pairs['user']
        ]
        column_indices = [
            event_to_index[_python_scalar(value)]
            for value in pairs['event']
        ]
        interaction_matrix = csr_matrix(
            (
                np.ones(len(pairs), dtype=np.float32),
                (row_indices, column_indices),
            ),
            shape=(len(user_ids), len(event_ids)),
            dtype=np.float32,
        )
        item_user_matrix = interaction_matrix.transpose().tocsr()
        item_similarity = cosine_similarity(
            item_user_matrix,
            dense_output=False,
        ).tocsr()

        return cls(user_ids, event_ids, interaction_matrix, item_similarity)

    def recommend(self, user_id, top_k=10):
        """Return ``event_id`` and calculated similarity score pairs as dicts."""
        try:
            top_k = int(top_k)
        except (TypeError, ValueError) as exc:
            raise ValueError('top_k must be a positive integer.') from exc
        if top_k < 1:
            raise ValueError('top_k must be a positive integer.')

        user_index = self.user_to_index.get(_python_scalar(user_id))
        if user_index is None:
            return []

        history = self.interactions.getrow(user_index)
        if history.nnz == 0:
            return []

        scores = (history @ self.item_similarity).toarray().ravel()
        scores /= history.nnz
        scores[history.indices] = 0.0

        candidates = np.flatnonzero(scores > 0.0)
        ranked_indices = sorted(
            candidates.tolist(),
            key=lambda index: (-float(scores[index]), index),
        )[:top_k]
        return [
            {
                'event_id': self.event_ids[index],
                'score': float(scores[index]),
            }
            for index in ranked_indices
        ]


def evaluate_model_at_k(model, heldout, top_k=10):
    return _evaluate_at_k(
        model,
        heldout,
        top_k,
        lambda user_id: [
            item['event_id']
            for item in model.recommend(user_id, top_k)
        ],
    )


def evaluate_popularity_at_k(model, train_pairs, heldout, top_k=10):
    """Evaluate an empirical training-set event-popularity baseline."""
    popularity = train_pairs['event'].value_counts().to_dict()
    ranked_events = sorted(
        model.event_ids,
        key=lambda event_id: (
            -int(popularity.get(event_id, 0)),
            model.event_to_index[event_id],
        ),
    )

    def recommend_popular(user_id):
        user_index = model.user_to_index.get(_python_scalar(user_id))
        if user_index is None:
            return []
        seen_indices = set(model.interactions.getrow(user_index).indices)
        return [
            event_id
            for index, event_id in enumerate(ranked_events)
            if model.event_to_index[event_id] not in seen_indices
        ][:top_k]

    return _evaluate_at_k(model, heldout, top_k, recommend_popular)


def _evaluate_at_k(model, heldout, top_k, recommend):
    if top_k < 1:
        raise ValueError('top_k must be a positive integer.')

    known_cases = []
    unseen_targets = 0
    unknown_users = 0
    for row in heldout.itertuples(index=False):
        user_id = _python_scalar(row.user)
        event_id = _python_scalar(row.event)
        if user_id not in model.user_to_index:
            unknown_users += 1
        elif event_id not in model.event_to_index:
            unseen_targets += 1
        else:
            known_cases.append((user_id, event_id))

    precision_sum = 0.0
    recall_sum = 0.0
    average_precision_sum = 0.0
    for user_id, target_event in known_cases:
        recommendations = recommend(user_id)
        try:
            rank = recommendations.index(target_event) + 1
        except ValueError:
            rank = None

        if rank is not None and rank <= top_k:
            precision_sum += 1.0 / top_k
            recall_sum += 1.0
            average_precision_sum += 1.0 / rank

    evaluated_users = len(known_cases)
    if evaluated_users:
        precision_sum /= evaluated_users
        recall_sum /= evaluated_users
        average_precision_sum /= evaluated_users

    return {
        f'precision@{top_k}': precision_sum,
        f'recall@{top_k}': recall_sum,
        f'map@{top_k}': average_precision_sum,
        'evaluated_users': evaluated_users,
        'unseen_target_events': unseen_targets,
        'unknown_users': unknown_users,
    }


def save_recommender(model, path=DEFAULT_ARTIFACT_PATH, metadata=None):
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    model.metadata = dict(metadata or {})
    payload = {
        'artifact_version': ARTIFACT_VERSION,
        'model': model,
        'metadata': model.metadata,
    }
    temporary_path = destination.with_name(destination.name + '.tmp')
    try:
        joblib.dump(payload, temporary_path, compress=3)
        temporary_path.replace(destination)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()
    return destination


def load_recommender(path=DEFAULT_ARTIFACT_PATH):
    artifact = joblib.load(Path(path))
    if not isinstance(artifact, dict) or artifact.get('artifact_version') != ARTIFACT_VERSION:
        raise ValueError('Unsupported event recommender artifact format.')
    model = artifact.get('model')
    if not isinstance(model, ItemBasedEventRecommender):
        raise ValueError('Artifact does not contain an event recommender model.')
    model.metadata = dict(artifact.get('metadata') or {})
    return model
