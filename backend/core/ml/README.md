# RelBench event-interest recommender experiment

This is an isolated experiment using the external RelBench `rel-event` dataset.
Its event IDs are not LOCYFY venue or service IDs, and this artifact is not used
by the production LOCYFY recommendation endpoints.

## Dataset

The local dataset is under `data/external/rel-event/`. The recommender trains
from `training/event_interest.csv`; its 15,398 rows were verified against
`db/event_interest.parquet`. The CSV contains `user`, `event`, `invited`,
`timestamp`, `interested`, and `not_interested`.

The model uses only rows where `interested == 1`, represented as binary
user-event interactions. `timestamp` is used to select the holdout interaction.
`invited` and `not_interested` are validated but are not model features.
Other RelBench tables and the supplied `user-attendance`, `user-ignore`, and
`user-repeat` task splits are not inputs to this model; those tasks predict
attendance counts or invitation behavior rather than event-interest
recommendations.

## Model and evaluation

`event_recommender.py` builds a sparse binary user-event matrix and computes
item-item cosine similarity. A user's unseen events are ranked by their mean
similarity to events they previously marked as interesting. Previously
interested events are excluded. Unknown users and users without usable history
receive no recommendations.

Evaluation holds out each eligible user's latest distinct positive event.
Users with one positive event remain in training but cannot be evaluated.
The evaluation model is fitted only on the remaining interactions. Held-out
targets absent from the training event vocabulary are excluded as cold-item
cases. A training-set popularity recommender is evaluated on the same cases.
After evaluation, the saved model is refitted on all positive interactions.

On the local dataset, the run used 4,131 positive records, 2,034 users, and
2,623 positive events. There were no duplicate positive user-event pairs.
Of 856 held-out users, 361 had an evaluable warm-item target; 495 unseen target
events were excluded.

| Metric | Item-based cosine CF | Popularity baseline |
| --- | ---: | ---: |
| Precision@10 | 0.040997 | 0.026316 |
| Recall@10 | 0.409972 | 0.263158 |
| MAP@10 | 0.195713 | 0.138350 |

These are offline ranking metrics for the external RelBench experiment, not
LOCYFY marketplace accuracy or a production performance guarantee.

## Retraining and tests

From the repository root, train, evaluate, save, and reload the artifact with:

```powershell
.\.venv\Scripts\python.exe backend\core\ml\train_recommender.py
```

Run the focused tests with:

```powershell
Set-Location backend
..\.venv\Scripts\python.exe -m unittest core.tests_event_recommender
```

The trained artifact is written to
`backend/ml_models/recommender/locyfy_event_recommender.joblib`. Model artifacts
are excluded from Git and must be generated locally.

## Limitations

- The experiment contains external event IDs and must not be used as LOCYFY
  venue or service IDs.
- It learns only from positive event-interest interactions; it does not use
  event metadata, social relationships, attendance, or negative feedback.
- New users and events without training interactions are cold-start cases.
- Production recommendations still require a separately trained or designed
  model using real LOCYFY customer interactions and eligible `Venue` listings.
