from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from .location_utils import nyeri_county_location_filter
from .models import Venue, VerificationDocument


def get_valid_approved_document_queryset():
    return VerificationDocument.objects.filter(status='APPROVED').filter(
        Q(expiry_date__isnull=True) | Q(expiry_date__gte=timezone.localdate())
    )


def get_public_catalog_queryset(queryset=None, include_unavailable=False):
    queryset = queryset if queryset is not None else Venue.objects.all()

    valid_documents = get_valid_approved_document_queryset()
    business_documents = valid_documents.filter(
        Q(vendor_id=OuterRef('vendor_id'), vendor_id__isnull=False)
        | Q(venue_owner_id=OuterRef('owner_id'), venue_owner_id__isnull=False)
    )
    listing_documents = valid_documents.filter(
        listing_id=OuterRef('pk')
    ).filter(
        Q(vendor_id=OuterRef('vendor_id'), vendor_id__isnull=False)
        | Q(venue_owner_id=OuterRef('owner_id'), venue_owner_id__isnull=False)
    )

    public_queryset = queryset.filter(
        approval_status='APPROVED',
        is_verified=True,
    ).filter(
        Q(
            owner__is_verified=True,
            owner__verification_status='APPROVED',
            owner__user__is_active=True,
        )
        | Q(
            vendor__is_verified=True,
            vendor__verification_status='APPROVED',
            vendor__user__is_active=True,
        )
    ).filter(
        nyeri_county_location_filter()
    ).annotate(
        _has_valid_business_document=Exists(business_documents),
        _has_valid_listing_document=Exists(listing_documents),
    ).filter(
        _has_valid_business_document=True,
        _has_valid_listing_document=True,
    )
    if not include_unavailable:
        public_queryset = public_queryset.filter(is_available=True)
    return public_queryset
