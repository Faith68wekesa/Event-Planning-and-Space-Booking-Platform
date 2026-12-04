# Marketplace interaction integrity

## Identity and listing type

Persistent customer interactions use only `request.user` when the account is authenticated, active, and has the `CUSTOMER` role with `is_customer=True`. The User model has no separate customer-verification flag. `X-User-Id`, query parameters, and payload user IDs are not identity proof. Anonymous and non-customer activity may retain a session ID, but is stored without a customer user and is never merged into customer history.

For a `Venue` foreign key, `UserInteraction.listing_type` is derived from that record's `listing_type` (`VENUE` or `SERVICE`). A `VendorProfile` reference is classified as `VENDOR` and is not an individual service listing.

## Duplicate policy and feedback history

The frontend assigns a UUID to each tracking request and sends it as `client_event_id` and `Idempotency-Key`. Replaying the same UUID with the same event returns the existing record; reusing it for different event data returns HTTP 409. A new UUID represents a new event, including repeated views or feedback. Requests without an idempotency UUID remain append-only for backward compatibility. There is no time-window deduplication.

Recommendation feedback is append-only. A retry is deduplicated only by its idempotency UUID; later feedback for the same listing is retained as a separate record.

## Booking outcomes

`Booking` records remain authoritative for booking creation and status. Interaction rows are supplemental signals only. Booking interactions use the actual `Venue` when present; a `VendorProfile` is recorded only for vendor-only bookings. Each booking submission may carry an `Idempotency-Key` UUID. Replaying the same key with the same customer and booking fields returns the existing booking; reusing it for different booking data returns HTTP 409. Distinct keys permit distinct booking records. Status updates already short-circuit when the requested status matches the current status. Interaction keys are deterministic per booking/status signal, and logging failures are reported without silently changing the booking outcome.
