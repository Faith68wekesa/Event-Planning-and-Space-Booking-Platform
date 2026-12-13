from django.db import transaction
from django.db.models.signals import post_delete, post_save, pre_delete, pre_save
from django.dispatch import receiver

from .models import (
    Booking,
    Event,
    EventService,
    Message,
    Notification,
    Review,
    User,
    Venue,
    VendorProfile,
    VenueOwnerProfile,
)
from .realtime import publish_realtime_event


def _invalidate_recommendation_cache():
    from .ml.recommender import invalidate_recommendation_cache

    invalidate_recommendation_cache()
    transaction.on_commit(invalidate_recommendation_cache, robust=True)


def _booking_provider_ids(booking):
    provider_ids = set()
    if booking.venue:
        if booking.venue.owner and booking.venue.owner.user_id:
            provider_ids.add(booking.venue.owner.user_id)
        if booking.venue.vendor and booking.venue.vendor.user_id:
            provider_ids.add(booking.venue.vendor.user_id)
    if booking.vendor and booking.vendor.user_id:
        provider_ids.add(booking.vendor.user_id)
    return provider_ids


@receiver(pre_save, sender=User)
def remember_user_status(sender, instance, **kwargs):
    if instance.pk:
        instance._realtime_previous_user = (
            sender.objects.filter(pk=instance.pk)
            .values('role', 'is_active', 'is_staff', 'is_superuser')
            .first()
        )
    else:
        instance._realtime_previous_user = None


@receiver(post_save, sender=User)
def publish_user_event(sender, instance, created, **kwargs):
    previous = getattr(instance, '_realtime_previous_user', None)
    if not created and previous and all(
        previous[field] == getattr(instance, field)
        for field in ('role', 'is_active', 'is_staff', 'is_superuser')
    ):
        return

    provider_roles = {'PROVIDER', 'VENDOR', 'VENUE_OWNER'}
    previous_role = previous.get('role') if previous else None
    previous_active = previous.get('is_active') if previous else None
    if (
        (created and instance.role in provider_roles)
        or (
            previous
            and (previous_role in provider_roles or instance.role in provider_roles)
            and (
                previous_role != instance.role
                or previous_active != instance.is_active
            )
        )
    ):
        _invalidate_recommendation_cache()

    publish_realtime_event(
        'USER_CREATED' if created else 'USER_STATUS_UPDATED',
        user_ids={instance.pk},
        include_admin=True,
        message='A new user account was created.' if created else 'A user account status changed.',
        user_id=instance.pk,
    )


@receiver(post_delete, sender=User)
def publish_user_removal(sender, instance, **kwargs):
    publish_realtime_event(
        'USER_REMOVED',
        include_admin=True,
        message='A user account was removed.',
        user_id=instance.pk,
    )


@receiver(pre_save, sender=Booking)
def remember_booking_status(sender, instance, **kwargs):
    if instance.pk:
        instance._realtime_previous_status = (
            sender.objects.filter(pk=instance.pk)
            .values_list('status', flat=True)
            .first()
        )
    else:
        instance._realtime_previous_status = None


@receiver(post_save, sender=Booking)
def publish_booking_event(sender, instance, created, **kwargs):
    previous_status = getattr(instance, '_realtime_previous_status', None)
    if created:
        event_type = 'NEW_BOOKING'
        message = 'A new booking has been submitted.'
    elif previous_status != instance.status:
        event_type = 'BOOKING_STATUS_UPDATED'
        message = f'Booking status changed to {instance.get_status_display()}.'
    else:
        return

    publish_realtime_event(
        event_type,
        user_ids=(
            _booking_provider_ids(instance)
            if created
            else {instance.customer_id, *_booking_provider_ids(instance)}
        ),
        include_admin=True,
        message=message,
        booking_id=instance.pk,
        status=instance.status,
        old_status=previous_status,
    )


@receiver(post_delete, sender=Booking)
def publish_booking_removal(sender, instance, **kwargs):
    publish_realtime_event(
        'BOOKING_REMOVED',
        user_ids={instance.customer_id, *_booking_provider_ids(instance)},
        include_admin=True,
        message='A booking has been removed.',
        booking_id=instance.pk,
    )


@receiver(pre_save, sender=Venue)
def remember_listing_fields(sender, instance, **kwargs):
    tracked_fields = (
        'title',
        'description',
        'category',
        'location',
        'capacity',
        'price_per_day',
        'is_available',
        'approval_status',
        'rejection_reason',
    )
    if instance.pk:
        instance._realtime_previous_listing = (
            sender.objects.filter(pk=instance.pk)
            .values(*tracked_fields)
            .first()
        )
    else:
        instance._realtime_previous_listing = None


@receiver(post_save, sender=Venue)
def publish_listing_event(sender, instance, created, **kwargs):
    _invalidate_recommendation_cache()
    owner_ids = set()
    if instance.owner and instance.owner.user_id:
        owner_ids.add(instance.owner.user_id)
    if instance.vendor and instance.vendor.user_id:
        owner_ids.add(instance.vendor.user_id)

    if created:
        event_type = 'LISTING_CREATED'
        message = 'A listing has been created.'
    else:
        previous = getattr(instance, '_realtime_previous_listing', None)
        current = {
            'title': instance.title,
            'description': instance.description,
            'category': instance.category,
            'location': instance.location,
            'capacity': instance.capacity,
            'price_per_day': instance.price_per_day,
            'is_available': instance.is_available,
            'approval_status': instance.approval_status,
            'rejection_reason': instance.rejection_reason,
        }
        if not previous or all(previous[field] == current[field] for field in current):
            return

        if previous['approval_status'] != instance.approval_status:
            event_type = {
                'APPROVED': 'LISTING_APPROVED',
                'REJECTED': 'LISTING_REJECTED',
            }.get(instance.approval_status, 'LISTING_STATUS_UPDATED')
            message = f'Listing status changed to {instance.approval_status.lower()}.'
        else:
            event_type = 'LISTING_UPDATED'
            message = 'A listing has been updated.'

    publish_realtime_event(
        event_type,
        user_ids=owner_ids,
        include_admin=True,
        message=message,
        listing_id=instance.pk,
        approval_status=instance.approval_status,
    )


@receiver(post_delete, sender=Venue)
def publish_listing_removal(sender, instance, **kwargs):
    _invalidate_recommendation_cache()

    owner_ids = set()
    if instance.owner and instance.owner.user_id:
        owner_ids.add(instance.owner.user_id)
    if instance.vendor and instance.vendor.user_id:
        owner_ids.add(instance.vendor.user_id)
    publish_realtime_event(
        'LISTING_REMOVED',
        user_ids=owner_ids,
        include_admin=True,
        message='A listing has been removed.',
        listing_id=instance.pk,
    )


@receiver(post_save, sender=VendorProfile)
@receiver(post_delete, sender=VendorProfile)
@receiver(post_save, sender=VenueOwnerProfile)
@receiver(post_delete, sender=VenueOwnerProfile)
def invalidate_recommendations_for_provider_profile(sender, **kwargs):
    _invalidate_recommendation_cache()


@receiver(pre_save, sender=VendorProfile)
@receiver(pre_save, sender=VenueOwnerProfile)
def remember_provider_verification_status(sender, instance, **kwargs):
    if instance.pk:
        instance._realtime_previous_verification = (
            sender.objects.filter(pk=instance.pk)
            .values('verification_status', 'is_verified')
            .first()
        )
    else:
        instance._realtime_previous_verification = None


@receiver(post_save, sender=VendorProfile)
@receiver(post_save, sender=VenueOwnerProfile)
def publish_provider_verification_event(sender, instance, created, **kwargs):
    previous = getattr(instance, '_realtime_previous_verification', None)
    if created or not previous or (
        previous['verification_status'] == instance.verification_status
        and previous['is_verified'] == instance.is_verified
    ):
        return

    profile_type = 'vendor' if sender is VendorProfile else 'venue_owner'
    publish_realtime_event(
        'PROVIDER_PROFILE_VERIFICATION_UPDATED',
        user_ids={instance.user_id},
        message=f'Your business account was {instance.verification_status.lower()}.',
        provider_profile_id=instance.pk,
        provider_profile_type=profile_type,
        verification_status=instance.verification_status,
        is_verified=instance.is_verified,
    )


@receiver(post_save, sender=Review)
def publish_review_event(sender, instance, created, **kwargs):
    provider_ids = set()
    if instance.venue:
        if instance.venue.owner and instance.venue.owner.user_id:
            provider_ids.add(instance.venue.owner.user_id)
        if instance.venue.vendor and instance.venue.vendor.user_id:
            provider_ids.add(instance.venue.vendor.user_id)
    if instance.vendor and instance.vendor.user_id:
        provider_ids.add(instance.vendor.user_id)

    publish_realtime_event(
        'NEW_REVIEW' if created else 'REVIEW_UPDATED',
        user_ids=provider_ids,
        include_admin=True,
        message='A customer review has been submitted.' if created else 'A review has been updated.',
        review_id=instance.pk,
        venue_id=instance.venue_id,
        vendor_id=instance.vendor_id,
    )


@receiver(post_delete, sender=Review)
def publish_review_removal(sender, instance, **kwargs):
    provider_ids = set()
    if instance.venue:
        if instance.venue.owner and instance.venue.owner.user_id:
            provider_ids.add(instance.venue.owner.user_id)
        if instance.venue.vendor and instance.venue.vendor.user_id:
            provider_ids.add(instance.venue.vendor.user_id)
    if instance.vendor and instance.vendor.user_id:
        provider_ids.add(instance.vendor.user_id)

    publish_realtime_event(
        'REVIEW_REMOVED',
        user_ids=provider_ids,
        include_admin=True,
        message='A review has been removed.',
        review_id=instance.pk,
        venue_id=instance.venue_id,
        vendor_id=instance.vendor_id,
    )


@receiver(post_save, sender=Message)
def publish_message_event(sender, instance, created, **kwargs):
    if not created:
        return
    publish_realtime_event(
        'NEW_MESSAGE',
        user_ids={instance.recipient_id},
        message='You have received a new message.',
        message_id=instance.pk,
        booking_id=instance.booking_id,
        sender_id=instance.sender_id,
    )


@receiver(pre_save, sender=Notification)
def remember_notification_read_status(sender, instance, **kwargs):
    if instance.pk:
        instance._realtime_previous_is_read = (
            sender.objects.filter(pk=instance.pk)
            .values_list('is_read', flat=True)
            .first()
        )
    else:
        instance._realtime_previous_is_read = None


@receiver(post_save, sender=Notification)
def publish_notification_event(sender, instance, created, **kwargs):
    previous_is_read = getattr(instance, '_realtime_previous_is_read', None)
    if not created and previous_is_read == instance.is_read:
        return
    publish_realtime_event(
        'NOTIFICATION_CREATED' if created else 'NOTIFICATION_UPDATED',
        user_ids={instance.user_id},
        message=instance.title,
        notification_id=instance.pk,
        notification_type=instance.notification_type,
        target_tab=instance.target_tab,
        booking_id=instance.booking_id,
        is_read=instance.is_read,
    )


@receiver(post_save, sender=Event)
def publish_customer_event(sender, instance, created, **kwargs):
    publish_realtime_event(
        'CUSTOMER_EVENT_CREATED' if created else 'CUSTOMER_EVENT_UPDATED',
        user_ids={instance.owner_id},
        message='An event has been created.' if created else 'An event has been updated.',
        customer_event_id=instance.pk,
    )


@receiver(post_delete, sender=Event)
def publish_customer_event_removal(sender, instance, **kwargs):
    publish_realtime_event(
        'CUSTOMER_EVENT_REMOVED',
        user_ids={instance.owner_id},
        message='An event has been removed.',
        customer_event_id=instance.pk,
    )


@receiver(post_save, sender=EventService)
def publish_event_task_event(sender, instance, created, **kwargs):
    publish_realtime_event(
        'EVENT_TASK_CREATED' if created else 'EVENT_TASK_UPDATED',
        user_ids={instance.event.owner_id},
        message='An event task has been created.' if created else 'An event task has been updated.',
        customer_event_id=instance.event_id,
        task_id=instance.pk,
    )


@receiver(pre_delete, sender=EventService)
def remember_event_task_owner(sender, instance, **kwargs):
    instance._realtime_event_owner_id = (
        Event.objects.filter(pk=instance.event_id)
        .values_list('owner_id', flat=True)
        .first()
    )


@receiver(post_delete, sender=EventService)
def publish_event_task_removal(sender, instance, **kwargs):
    owner_id = getattr(instance, '_realtime_event_owner_id', None)
    if owner_id:
        publish_realtime_event(
            'EVENT_TASK_REMOVED',
            user_ids={owner_id},
            message='An event task has been removed.',
            customer_event_id=instance.event_id,
            task_id=instance.pk,
        )
