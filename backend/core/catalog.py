from django.db.models import Q

from .location_utils import nyeri_county_location_filter
from .models import Venue


def get_public_catalog_queryset(queryset=None, include_unavailable=False):
    queryset = queryset if queryset is not None else Venue.objects.all()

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
    )
    if not include_unavailable:
        public_queryset = public_queryset.filter(is_available=True)
    return public_queryset
