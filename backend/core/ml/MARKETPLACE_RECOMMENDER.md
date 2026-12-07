# LOCYFY marketplace recommendations

## Final architecture and deployment state

Production recommendations currently use the existing content-based
implementation in `core/ml/recommender.py`. The marketplace collaborative and
hybrid implementation in `core/ml/marketplace_recommender.py` is an
independent, opt-in path and is not active in production. The
`LOCYFY_MARKETPLACE_RECOMMENDER_ENABLED` setting defaults to false. No
production marketplace `.joblib` artifact exists, and the hybrid must remain
disabled until a sufficiently informative evaluation and artifact-backed
inference are verified.

The separate RelBench event-interest experiment is not a LOCYFY data source,
model, or evaluation. No RelBench user or event IDs are used as LOCYFY
customers or listings.

## Data sources and listing separation

The production fallback reads current customer context from LOCYFY's
authenticated `User`, planned `Event`, completed `Booking`, and
`UserInteraction` records and recommends actual `Venue` model records.
Anonymous users and newly created accounts with no preference context do not
receive fabricated personal history.

Both catalog spaces use `Venue.pk` as the listing identifier and the
authoritative `Venue.listing_type`:

- `VENUE` recommendations are eligible `Venue` rows with
  `listing_type='VENUE'`.
- `SERVICE` recommendations are eligible `Venue` rows with
  `listing_type='SERVICE'`.

Service listings are never replaced with `VendorProfile` identity records.
Both listing spaces use the shared public catalog eligibility filter. A
candidate must have an approved and verified active business profile, a valid
approved document linked to that profile, an approved and verified available
listing, and a valid approved document linked to that listing and its
associated profile. Expired, pending, rejected, mismatched, or missing
documents exclude the listing. Eligibility is rechecked against the current
catalog; a stale model cannot make a listing public.

The latest evaluation source snapshot found 11 active customers, 3 eligible
VENUE listings, 6 eligible SERVICE listings, 388 `UserInteraction` rows, 23
booking rows, and 1 Event row. Of those raw rows, 81 interactions and 17
bookings (98 events total) met the evaluator's active-customer and
currently-eligible-listing criteria. The resulting data contained 15 positive
VENUE and 8 positive SERVICE customer-listing pairs, from 8 and 3 customers
respectively. Search-only interactions and customer context records are not
counted as listing-positive examples. Raw table counts are not the evaluation
sample size. No database migration was created or applied for this evaluation.
Migration
`0036_interaction_and_booking_idempotency` remains unapplied; the optional
idempotency columns it adds are not required to collect or evaluate these
records.

## Production recommendation workflow and scoring

For VENUE recommendations, the content model extracts explicit event type,
location, search text, guests, and budget from request preferences; it also
uses the customer's recent planned events, completed bookings, and relevant
search/category/listing interaction history where present. Account creation by
itself does not mark a customer as personalized. Text matching uses TF-IDF
cosine similarity over venue title, category, location, address, and
description. Capacity and budget use normalized numerical similarity. The
available text/capacity/budget components are combined with normalized
weights; missing components are omitted and the remaining weights are
renormalized. Only a completed booking of a `Venue` with
`listing_type='VENUE'` contributes that listing's text or its total price as
venue-budget context. Event type and guest count remain general event context.
Service-linked `Venue` listing text and service booking totals are excluded
from venue-specific preference signals.

The service content model ranks eligible SERVICE `Venue` rows by TF-IDF cosine
similarity between a customer text profile and each listing's title, category,
location, address, and description. An explicit search query takes priority
and retains the existing query-only behavior. When there is no current query,
an authenticated active CUSTOMER can be profiled from:

- the customer's three most recent non-cancelled planned events (name, event
  type, location, and description);
- completed bookings whose actual linked `Venue` has
  `listing_type='SERVICE'` (booking event type and service listing metadata);
- up to 50 recent interaction records, using search text, category, and
  location filters, plus listing metadata only for views, clicks, booking-form
  opens, or submissions tied to an actual SERVICE `Venue`.

Cancelled/rejected/pending bookings do not become positive service-history
signals; only completed service bookings enter this profile. `SEARCH` and
`CATEGORY_INTEREST` rows without a listing may supply profile text, but they
are not converted into customer-listing training pairs. The account itself is
not evidence of a preference. Service ranking currently uses textual context;
event budgets and guest counts are not converted into service price/capacity
scores because those relationships have not been validated.

With no query, request preference, or usable customer history, the service
endpoint returns eligible service listings using the existing calculated
rating/review/verification cold-start score and marks them as general
recommendations. It does not invent a customer profile. The customer UI hides
the match percentage for those cold-start results. The dashboard requests
recommendations without a search query on initial customer load, so it can
show personalized historical recommendations or general cold-start results
before the customer searches.

For each query/profile, the service scorer fits TF-IDF on the current eligible
SERVICE listing text, transforms the query into a vector, and calculates
cosine similarity against each listing vector. This is runtime fitting, not a
persisted or supervised service model. The venue content pipeline caches its
listing features; the service text vectorizer is fitted for the service
request. Both default and opt-in content paths use the same service scorer.

Scores are ranking similarities, not probabilities, booking likelihoods, or
recommendation accuracy:

- Venue personalized score: weighted content cosine/numerical similarity,
  rounded to four decimal places.
- Service score: TF-IDF cosine similarity, rounded to four decimal places.
- Generic venue cold-start score: a deterministic baseline derived from
  rating, review count, and verification status; it is not personalized.
- Generic service cold-start score: the same existing calculated
  rating/review/verification baseline applied to actual eligible SERVICE Venue
  rows; it is not personalized.

The customer dashboard converts the returned `match_score` from the 0–1 scale
to a rounded percentage for display (`round(score * 100)`). Thus a displayed
26% means a similarity/ranking score of approximately 0.26 under the relevant
content scorer. It does **not** mean a 26% probability of booking or a
statistical confidence. Cold-start venue results display “General
recommendation” instead of a match percentage. The API's persisted
`RecommendationSerializer.match_percentage` applies the same conversion.

## Evaluation methodology and interpretation

Two chronological methods are run separately for VENUE and SERVICE:

- **Rolling-origin leave-one-positive-listing-out:** At most one target per
  customer: their latest net-positive customer/listing pair. Training contains
  only eligible events strictly earlier than the target pair's first recorded
  event; timestamp ties are excluded. The target must be unseen in that
  customer's training history, and at least two distinct positive training
  items are required for a warm-user fold.
- **Global chronological 80/20 diagnostic:** Events at or before the global
  timestamp boundary form training; later positive unseen events form the
  holdout. At most one latest positive target is scored per warm customer.

For both methods, candidates must be currently publicly eligible and must
have been created **and last updated strictly before the simulated target
timestamp**. This prevents using current listing content that was edited
after a historical target. Customer context is also strictly as-of: up to 50
prior interactions (including search-only query/category/location), 3 prior
non-cancelled Events, and 5 prior completed Venue-linked Bookings. Events and
Bookings updated at or after the simulated timestamp are excluded because
their prior values cannot be reconstructed. Search-only interactions and
Events are context, not positive listing targets. Venue content scoring uses
the production scorer with historical event type, guest count and budget
where available; service scoring uses its production text scorer and does not
turn guest count or budget into unvalidated service features. The evaluator
reports which context sources were available per fold.

In the latest rolling folds, VENUE used 2 prior interaction-context records
and no prior Event/Booking context; SERVICE used the 50-record interaction
cap, 1 prior Event, and 2 prior completed Bookings. These counts describe the
single eligible fold for each type, not all database context rows.

Repeated listing events are aggregated by configured signal weights; each
customer/listing pair is counted once as a target. Rejected and cancelled
booking statuses have zero positive weight; pending, approved, and completed
statuses use the documented baseline weight. Current public eligibility is
used because historical approval, provider verification, and availability
transitions are not represented in the database snapshot. Listing text edits
are guarded by `Venue.updated_at`, but no historical catalog/approval snapshot
exists.

For one relevant target per fold:

- Precision@K is 1/K if the target is in the top K, otherwise 0.
- Recall@K and Hit Rate@K are 1 if it is in the top K, otherwise 0.
- AP@K is reciprocal rank for the single target if retrieved, otherwise 0;
  MAP@K is its macro-average across evaluated users.
- NDCG@K is reciprocal log2 discount at the target rank, otherwise 0;
  reported values are macro-averaged across evaluated users.

Metrics are calculated for popularity, content, collaborative filtering, and
the experimental content-backfilled hybrid. Each listing type reports its
evaluated users, positive targets, and available candidate pool. An empty
target set yields unavailable (`null`) metrics, not invented zeros. With K=10
and one relevant target, recall and hit rate are equivalent by definition.
If the candidate pool is smaller than K, Precision@K still uses K as its
denominator and the smaller pool is disclosed.

### Real LOCYFY results (K=10)

The evaluation report is stored at
`backend/ml_models/recommender/locyfy_marketplace_evaluation.json`.

| Listing space | Evaluated users / folds | Positive targets | Available candidates per fold | Model | Precision@10 | Recall@10 | MAP@10 | NDCG@10 | Hit Rate@10 |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|
| VENUE | 1 | 1 | 1 (min/mean/max 1) | Popularity baseline | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| VENUE | 1 | 1 | 1 (min/mean/max 1) | Content | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| VENUE | 1 | 1 | 1 (min/mean/max 1) | Collaborative | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| VENUE | 1 | 1 | 1 (min/mean/max 1) | Hybrid (offline only) | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| SERVICE | 1 | 1 | 1 (min/mean/max 1) | Popularity baseline | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| SERVICE | 1 | 1 | 1 (min/mean/max 1) | Content | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |
| SERVICE | 1 | 1 | 1 (min/mean/max 1) | Collaborative | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| SERVICE | 1 | 1 | 1 (min/mean/max 1) | Hybrid (offline only) | 0.10 | 1.00 | 1.00 | 1.00 | 1.00 |

The latest stricter as-of run evaluated **one VENUE and one SERVICE customer**
(one positive target each). Both folds had exactly one available candidate.
The other two earlier VENUE folds were excluded because their target listings
had been edited after the target timestamps. These are descriptive
calculations, not statistically meaningful evidence of general
recommendation quality: a one-candidate pool leaves no ranking choice to
make. In particular, Precision@10 is 0.10 because it uses 10 as the
denominator even when only one candidate is available. Do not describe these
values as accuracy or validation. No combined VENUE/SERVICE metric is
reported because they are separate recommendation tasks.

The global chronological split had 4 warm VENUE and 2 warm SERVICE customers,
but **0 evaluable users and 0 positive test targets** for either type. Its
metrics are unavailable because no warm customer had a later positive target
that was unseen in training and whose listing was already created and last
updated before the target timestamp. The rolling metrics are preliminary;
their singleton candidate pools and two total targets make them academically
insufficient as evidence of recommendation quality. Identical
popularity/content values do not establish that personalization outperforms
the baseline.

## Artifacts, commands, and limitations

Artifacts and valid evaluation JSON are stored under
`backend/ml_models/recommender/`, which is ignored by Git. Evaluation-only
does not create a model artifact. A production artifact must not be trained or enabled on the basis of the
current two-fold singleton-candidate result.

From `backend`, run a fresh real-database evaluation with:

```powershell
..\venv\Scripts\python.exe core\ml\train_marketplace_recommender.py --evaluation-method rolling_leave_one_out --evaluate-only
```

The trainer refuses SQLite and other database engines. It saves the source
snapshot and both temporal diagnostics in the JSON report, including null
metrics and the reason when a split has no valid targets. It does not save a
model with `--evaluate-only`; the default deployment feature flag remains
disabled.

The current production fallback was verified read-only against configured
PostgreSQL. Authenticated customer-context requests returned 3 eligible VENUE
rows and 6 eligible SERVICE rows, using stored customer history without a
current query. Anonymous no-query requests returned 3 general VENUE and 6
general SERVICE cold-start listings. An explicit real search query was also
checked against customer history and retained query-only ranking. Responses
contained the correct actual Venue listing types, current public eligibility,
and bounded scores. The content fallback is active; a trained artifact is
absent; hybrid is disabled and is not safe to enable based on the small
evaluation snapshot.

The principal blocker is data sufficiency: more real customers, listing
choices per historical fold, and longer history are required for an
informative offline comparison. The present production fallback remains
demonstrable and functional, but recommendation quality is not established by
this small dataset. RelBench results remain entirely separate.

## Location and customer filter extension

Venue and service recommendations now accept optional hard filters before TF-IDF
and numerical ranking:

- `location`: exact listing locality or Nyeri county scope.
- `category`: exact listing category, preserving real values that are not in
  the declared category choice set.
- `guest_count`: listing capacity must be at least the requested number.
- `min_budget` and `max_budget`: listing price bounds.
- `price_basis=hourly` applies the bounds to `price_per_hour` for venues;
  the default and service behavior use `price_per_day`.
- `event_type`: text preference input for existing similarity matching.

Provider locations may be `Nyeri County, Kenya`, a Nyeri town/locality, or a
custom locality explicitly stored with a `Nyeri County, Kenya` suffix. Existing
county-level records are preserved and do not falsely match a selected town.
Detailed street information remains in the separate `address` field. No
location migration is required.

Hard filters restrict candidates before the existing venue or service scorer
runs. Event type, search text, historical Events, completed Bookings, and
interactions still feed preference text and numerical similarity as before.
An explicit search keeps priority. Cold-start results remain general and
respect the same hard filters. Filter availability, category, and location
changes do not change the TF-IDF weights or enable hybrid/collaborative
recommendations.
