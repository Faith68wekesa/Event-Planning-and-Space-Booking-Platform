import csv
import math
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from io import BytesIO
from typing import Any, Callable, Iterable
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db.models import Avg, CharField, Count, Q, QuerySet, Sum, Value
from django.db.models.functions import Coalesce, TruncDate
from django.http import HttpResponse, StreamingHttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    Booking,
    FraudAlert,
    Payment,
    Review,
    User,
    Venue,
    VendorProfile,
    VenueOwnerProfile,
)
from .permissions import IsPlatformAdmin


REPORT_TIME_ZONE = ZoneInfo('Africa/Nairobi')
PROVIDER_ROLES = ('PROVIDER', 'VENDOR', 'VENUE_OWNER')
RISK_HIGH_MINIMUM = 70
RISK_MEDIUM_MINIMUM = 40


@dataclass
class ReportDefinition:
    title: str
    columns: list[dict[str, str]]
    summary: list[dict[str, Any]]
    records: Any
    serialize: Callable[[Any], dict[str, Any]]
    trends: list[dict[str, Any]] | None = None


def _metric(key: str, label: str, value: Any, value_format: str = 'number') -> dict[str, Any]:
    return {'key': key, 'label': label, 'value': value, 'format': value_format}


def _parse_iso_date(value: str | None, field: str) -> date:
    if not value:
        raise ValidationError({field: 'This date is required.'})
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValidationError({field: 'Enter a valid date in YYYY-MM-DD format.'})


def _report_window(params) -> dict[str, Any]:
    period = (params.get('period') or '').strip().lower()
    if period not in {'daily', 'weekly', 'monthly', 'yearly', 'custom'}:
        raise ValidationError({
            'period': 'Choose daily, weekly, monthly, yearly, or custom.'
        })

    if period == 'daily':
        start = end = _parse_iso_date(params.get('date'), 'date')
        label = f'Daily report for {start.isoformat()}'
    elif period == 'weekly':
        selected = _parse_iso_date(params.get('date') or params.get('week_start'), 'date')
        start = selected - timedelta(days=selected.weekday())
        end = start + timedelta(days=6)
        label = f'Week of {start.isoformat()} to {end.isoformat()} (Monday to Sunday)'
    elif period == 'monthly':
        month_value = params.get('month') or ''
        if not re.fullmatch(r'\d{4}-\d{2}', month_value):
            raise ValidationError({'month': 'Enter the selected month as YYYY-MM.'})
        year, month = (int(part) for part in month_value.split('-'))
        if year < 1 or year > 9998:
            raise ValidationError({'month': 'Enter a year between 0001 and 9998.'})
        if month < 1 or month > 12:
            raise ValidationError({'month': 'Month must be between 01 and 12.'})
        start = date(year, month, 1)
        end = date(year + (month == 12), 1 if month == 12 else month + 1, 1) - timedelta(days=1)
        label = start.strftime('%B %Y')
    elif period == 'yearly':
        year_value = params.get('year') or ''
        if not re.fullmatch(r'\d{4}', year_value):
            raise ValidationError({'year': 'Enter the selected year as YYYY.'})
        year = int(year_value)
        if year < 1 or year > 9998:
            raise ValidationError({'year': 'Enter a year between 0001 and 9998.'})
        start = date(year, 1, 1)
        end = date(year, 12, 31)
        label = str(year)
    else:
        start = _parse_iso_date(params.get('start_date'), 'start_date')
        end = _parse_iso_date(params.get('end_date'), 'end_date')
        if start > end:
            raise ValidationError({'end_date': 'End date cannot be earlier than start date.'})
        label = f'{start.isoformat()} to {end.isoformat()}'

    if end == date.max:
        raise ValidationError({'end_date': 'The selected end date is outside the supported reporting range.'})

    start_datetime = timezone.make_aware(datetime.combine(start, time.min), REPORT_TIME_ZONE)
    end_datetime = timezone.make_aware(
        datetime.combine(end + timedelta(days=1), time.min),
        REPORT_TIME_ZONE,
    )
    return {
        'period': period,
        'start_date': start,
        'end_date': end,
        'start_datetime': start_datetime,
        'end_datetime': end_datetime,
        'label': label,
        'timezone': 'Africa/Nairobi',
    }


def _choice(params, name: str, valid_values: Iterable[str]) -> str:
    value = (params.get(name) or '').strip().upper()
    if not value or value == 'ALL':
        return ''
    allowed = set(valid_values)
    if value not in allowed:
        raise ValidationError({name: f'Choose one of: {", ".join(sorted(allowed))}.'})
    return value


def _optional_date_range(params, start_key: str, end_key: str):
    start_value = params.get(start_key)
    end_value = params.get(end_key)
    start = _parse_iso_date(start_value, start_key) if start_value else None
    end = _parse_iso_date(end_value, end_key) if end_value else None
    if start and end and start > end:
        raise ValidationError({end_key: 'End date cannot be earlier than start date.'})
    return start, end


def _person_name(user) -> str:
    if not user:
        return '—'
    return ' '.join(part for part in (user.first_name, user.last_name) if part) or user.username


def _local_datetime(value: datetime | None) -> str:
    if not value:
        return ''
    if timezone.is_aware(value):
        value = timezone.localtime(value, REPORT_TIME_ZONE)
    return value.strftime('%Y-%m-%d %H:%M:%S EAT')


def _money_string(value) -> str:
    return format(Decimal(str(value or 0)).quantize(Decimal('0.01')), 'f')


def _provider_name(venue=None, vendor=None) -> str:
    if venue:
        if venue.vendor_id and venue.vendor:
            return venue.vendor.business_name
        if venue.owner_id and venue.owner:
            return venue.owner.business_name
    if vendor:
        return vendor.business_name
    return '—'


def _filter_customer(queryset, value: str, relation: str = 'customer') :
    value = (value or '').strip()
    if not value:
        return queryset
    try:
        user_id = int(value)
    except ValueError:
        return queryset.filter(
            Q(**{f'{relation}__username__icontains': value})
            | Q(**{f'{relation}__email__icontains': value})
            | Q(**{f'{relation}__first_name__icontains': value})
            | Q(**{f'{relation}__last_name__icontains': value})
        )
    return queryset.filter(**{f'{relation}_id': user_id})


def _provider_q(value: str, prefix: str = '') -> Q:
    value = value.strip()
    if not value:
        return Q()
    relation = f'{prefix}__' if prefix else ''
    try:
        profile_id = int(value)
    except ValueError:
        return (
            Q(**{f'{relation}venue__vendor__business_name__icontains': value})
            | Q(**{f'{relation}venue__owner__business_name__icontains': value})
            | Q(**{f'{relation}vendor__business_name__icontains': value})
        )
    return (
        Q(**{f'{relation}venue__vendor_id': profile_id})
        | Q(**{f'{relation}venue__owner_id': profile_id})
        | Q(**{f'{relation}vendor_id': profile_id})
        | Q(**{f'{relation}venue__vendor__user_id': profile_id})
        | Q(**{f'{relation}venue__owner__user_id': profile_id})
        | Q(**{f'{relation}vendor__user_id': profile_id})
    )


def _risk_level(score: float) -> str:
    if score >= RISK_HIGH_MINIMUM:
        return 'High'
    if score >= RISK_MEDIUM_MINIMUM:
        return 'Medium'
    return 'Low'


def _build_users(window, params) -> ReportDefinition:
    role = _choice(params, 'role', [value for value, _ in User.ROLE_CHOICES])
    account_status = _choice(params, 'account_status', ['ACTIVE', 'INACTIVE'])
    search = (params.get('search') or '').strip()

    all_users = User.objects.all()
    if role:
        all_users = all_users.filter(role=role)
    if account_status == 'ACTIVE':
        all_users = all_users.filter(is_active=True)
    elif account_status == 'INACTIVE':
        all_users = all_users.filter(is_active=False)
    if search:
        all_users = all_users.filter(
            Q(username__icontains=search)
            | Q(email__icontains=search)
            | Q(first_name__icontains=search)
            | Q(last_name__icontains=search)
        )

    records = all_users.filter(
        date_joined__gte=window['start_datetime'],
        date_joined__lt=window['end_datetime'],
    ).order_by('-date_joined', '-id')
    summary = [
        _metric('total_users', 'Total registered users', all_users.count()),
        _metric('customers', 'Customers', all_users.filter(role='CUSTOMER').count()),
        _metric('providers', 'Providers', all_users.filter(role__in=PROVIDER_ROLES).count()),
        _metric('new_registrations', 'New registrations in period', records.count()),
        _metric('active_users', 'Active registrations in period', records.filter(is_active=True).count()),
        _metric('inactive_users', 'Inactive registrations in period', records.filter(is_active=False).count()),
    ]

    def serialize(user):
        return {
            'id': user.id,
            'name': _person_name(user),
            'email': user.email,
            'role': user.get_role_display(),
            'status': 'Active' if user.is_active else 'Inactive',
            'registered_at': _local_datetime(user.date_joined),
        }

    return ReportDefinition(
        title='User Registration Report',
        columns=[
            {'key': 'id', 'label': 'User ID'},
            {'key': 'name', 'label': 'User Name'},
            {'key': 'email', 'label': 'Email'},
            {'key': 'role', 'label': 'Account Role'},
            {'key': 'status', 'label': 'Account Status'},
            {'key': 'registered_at', 'label': 'Registration Date', 'format': 'datetime'},
        ],
        summary=summary,
        records=records,
        serialize=serialize,
    )


def _build_bookings(window, params) -> ReportDefinition:
    status_filter = _choice(
        params,
        'status',
        [value for value, _ in Booking.STATUS_CHOICES],
    )
    qs = Booking.objects.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).select_related(
        'customer', 'venue', 'venue__vendor', 'venue__owner', 'vendor',
    )
    if status_filter:
        qs = qs.filter(status=status_filter)

    event_start, event_end = _optional_date_range(params, 'event_date_start', 'event_date_end')
    if event_start:
        qs = qs.filter(event_date__gte=event_start)
    if event_end:
        qs = qs.filter(event_date__lte=event_end)
    qs = _filter_customer(qs, params.get('customer', ''))
    provider = (params.get('provider') or '').strip()
    if provider:
        qs = qs.filter(_provider_q(provider))
    category = (params.get('service_category') or '').strip()
    if category:
        qs = qs.filter(
            Q(venue__category__icontains=category)
            | Q(vendor__vendor_type__icontains=category)
        )

    counts = qs.aggregate(
        total=Count('id'),
        pending=Count('id', filter=Q(status='PENDING')),
        confirmed=Count('id', filter=Q(status='APPROVED')),
        completed=Count('id', filter=Q(status='COMPLETED')),
        cancelled=Count('id', filter=Q(status='CANCELLED')),
        rejected=Count('id', filter=Q(status='REJECTED')),
    )

    def serialize(booking):
        return {
            'id': f'#{booking.id}',
            'customer': _person_name(booking.customer),
            'provider': _provider_name(booking.venue, booking.vendor),
            'listing': booking.venue.title if booking.venue else (
                booking.vendor.business_name if booking.vendor else '—'
            ),
            'category': booking.venue.category if booking.venue else (
                booking.vendor.vendor_type if booking.vendor else '—'
            ),
            'booking_date': _local_datetime(booking.created_at),
            'event_date': booking.event_date.isoformat(),
            'amount': _money_string(booking.total_price),
            'status': booking.get_status_display(),
        }

    return ReportDefinition(
        title='Booking Report',
        columns=[
            {'key': 'id', 'label': 'Booking Reference'},
            {'key': 'customer', 'label': 'Customer'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'listing', 'label': 'Service or Venue'},
            {'key': 'category', 'label': 'Category'},
            {'key': 'booking_date', 'label': 'Booking Date', 'format': 'datetime'},
            {'key': 'event_date', 'label': 'Event Date', 'format': 'date'},
            {'key': 'amount', 'label': 'Amount (KES)', 'format': 'currency'},
            {'key': 'status', 'label': 'Status'},
        ],
        summary=[
            _metric('total', 'Total bookings', counts['total']),
            _metric('pending', 'Pending bookings', counts['pending']),
            _metric('confirmed', 'Confirmed bookings', counts['confirmed']),
            _metric('completed', 'Completed bookings', counts['completed']),
            _metric('cancelled', 'Cancelled bookings', counts['cancelled']),
            _metric('rejected', 'Rejected bookings', counts['rejected']),
        ],
        records=qs.order_by('-created_at', '-id'),
        serialize=serialize,
    )


def _listing_provider_filter(qs, value: str):
    value = (value or '').strip()
    if not value:
        return qs
    try:
        profile_id = int(value)
    except ValueError:
        return qs.filter(
            Q(vendor__business_name__icontains=value)
            | Q(owner__business_name__icontains=value)
        )
    return qs.filter(
        Q(vendor_id=profile_id)
        | Q(owner_id=profile_id)
        | Q(vendor__user_id=profile_id)
        | Q(owner__user_id=profile_id)
    )


def _build_listings(window, params) -> ReportDefinition:
    listing_type = _choice(params, 'listing_type', ['VENUE', 'SERVICE'])
    approval_status = _choice(
        params,
        'approval_status',
        [value for value, _ in Venue.APPROVAL_STATUS_CHOICES],
    )
    category = (params.get('listing_category') or '').strip()
    base = Venue.objects.select_related('vendor', 'vendor__user', 'owner', 'owner__user')
    if listing_type:
        base = base.filter(listing_type=listing_type)
    if approval_status:
        base = base.filter(approval_status=approval_status)
    if category:
        base = base.filter(category__icontains=category)
    base = _listing_provider_filter(base, params.get('provider', ''))

    records = base.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).order_by('-created_at', '-id')
    totals = base.aggregate(
        total=Count('id'),
        venues=Count('id', filter=Q(listing_type='VENUE')),
        services=Count('id', filter=Q(listing_type='SERVICE')),
        approved=Count('id', filter=Q(approval_status='APPROVED')),
        pending=Count('id', filter=Q(approval_status='PENDING')),
        rejected=Count('id', filter=Q(approval_status='REJECTED')),
        unavailable=Count('id', filter=Q(is_available=False)),
    )

    def serialize(listing):
        return {
            'id': listing.id,
            'name': listing.title,
            'type': 'Service' if listing.listing_type == 'SERVICE' else 'Venue',
            'category': listing.category,
            'provider': _provider_name(listing, None),
            'created_at': _local_datetime(listing.created_at),
            'approval_status': listing.get_approval_status_display(),
            'availability': 'Available' if listing.is_available else 'Unavailable',
        }

    return ReportDefinition(
        title='Listing Report',
        columns=[
            {'key': 'id', 'label': 'Listing ID'},
            {'key': 'name', 'label': 'Listing Name'},
            {'key': 'type', 'label': 'Listing Type'},
            {'key': 'category', 'label': 'Category'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'created_at', 'label': 'Creation Date', 'format': 'datetime'},
            {'key': 'approval_status', 'label': 'Approval Status'},
            {'key': 'availability', 'label': 'Availability'},
        ],
        summary=[
            _metric('total', 'Total listings', totals['total']),
            _metric('venues', 'Venues', totals['venues']),
            _metric('services', 'Services', totals['services']),
            _metric('approved', 'Approved listings', totals['approved']),
            _metric('pending', 'Pending listings', totals['pending']),
            _metric('rejected', 'Rejected listings', totals['rejected']),
            _metric('unavailable', 'Unavailable listings', totals['unavailable']),
            _metric('new_in_period', 'New listings in period', records.count()),
        ],
        records=records,
        serialize=serialize,
    )


def _build_financial(window, params) -> ReportDefinition:
    payment_statuses = [value for value, _ in Payment.STATUS_CHOICES]
    status_filter = _choice(params, 'status', payment_statuses)
    qs = Payment.objects.filter(is_simulated=False).annotate(
        report_timestamp=Coalesce('paid_at', 'created_at'),
    ).filter(
        report_timestamp__gte=window['start_datetime'],
        report_timestamp__lt=window['end_datetime'],
    ).select_related(
        'booking', 'booking__customer', 'booking__venue',
        'booking__venue__vendor', 'booking__venue__owner',
        'booking__vendor',
    )
    if status_filter:
        qs = qs.filter(status=status_filter)
    customer = (params.get('customer') or '').strip()
    if customer:
        qs = _filter_customer(qs, customer, relation='booking__customer')
    provider = (params.get('provider') or '').strip()
    if provider:
        qs = qs.filter(_provider_q(provider, prefix='booking'))

    actual_successes = qs.filter(status='SUCCESS', paid_at__isnull=False)
    counts = qs.aggregate(
        total=Count('id'),
        pending=Count('id', filter=Q(status='PENDING')),
        failed=Count('id', filter=Q(status='FAILED')),
        cancelled=Count('id', filter=Q(status='CANCELLED')),
    )
    successful = actual_successes.aggregate(
        count=Count('id'),
        amount=Sum('amount'),
        commission=Sum('commission_amount'),
    )

    def serialize(payment):
        booking = payment.booking
        is_collected = payment.status == 'SUCCESS' and payment.paid_at is not None
        return {
            'transaction_reference': payment.mpesa_receipt_number or payment.checkout_request_id,
            'booking_reference': f'#{booking.id}',
            'customer': _person_name(booking.customer),
            'provider': _provider_name(booking.venue, booking.vendor),
            'transaction_date': _local_datetime(payment.paid_at or payment.created_at),
            'amount': _money_string(payment.amount),
            'method': 'M-PESA',
            'status': payment.get_status_display(),
            'collection_verified': 'Yes' if is_collected else 'No',
            'commission': _money_string(payment.commission_amount) if payment.commission_amount is not None else '',
        }

    return ReportDefinition(
        title='Financial Report',
        columns=[
            {'key': 'transaction_reference', 'label': 'Transaction Reference'},
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'customer', 'label': 'Customer'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'transaction_date', 'label': 'Transaction Date', 'format': 'datetime'},
            {'key': 'amount', 'label': 'Amount (KES)', 'format': 'currency'},
            {'key': 'method', 'label': 'Payment Method'},
            {'key': 'status', 'label': 'Transaction Status'},
            {'key': 'collection_verified', 'label': 'Collected'},
            {'key': 'commission', 'label': 'Recorded Commission (KES)', 'format': 'currency'},
        ],
        summary=[
            _metric('total_transactions', 'Total recorded transactions', counts['total']),
            _metric('successful_payments', 'Successful payments', successful['count']),
            _metric('pending_payments', 'Pending payments', counts['pending']),
            _metric('failed_payments', 'Failed payments', counts['failed']),
            _metric('cancelled_payments', 'Cancelled payments', counts['cancelled']),
            _metric(
                'successful_amount',
                'Successful amount collected',
                _money_string(successful['amount']),
                'currency',
            ),
            _metric(
                'commission_revenue',
                'Recorded platform commission',
                _money_string(successful['commission']),
                'currency',
            ),
            _metric('refund_tracking', 'Refund tracking', 'Not supported by the payment model', 'text'),
        ],
        records=qs.order_by('-report_timestamp', '-id'),
        serialize=serialize,
    )


def _profile_search(queryset, value: str):
    value = (value or '').strip()
    if not value:
        return queryset
    try:
        profile_id = int(value)
    except ValueError:
        return queryset.filter(
            Q(business_name__icontains=value)
            | Q(user__username__icontains=value)
            | Q(user__email__icontains=value)
            | Q(user__first_name__icontains=value)
            | Q(user__last_name__icontains=value)
        )
    return queryset.filter(Q(id=profile_id) | Q(user_id=profile_id))


def _provider_trends(vendor_qs, owner_qs, window) -> list[dict[str, Any]]:
    counts_by_day: dict[str, int] = {}
    for queryset in (vendor_qs, owner_qs):
        days = queryset.filter(
            created_at__gte=window['start_datetime'],
            created_at__lt=window['end_datetime'],
        ).annotate(
            report_day=TruncDate('created_at', tzinfo=REPORT_TIME_ZONE),
        ).values('report_day').annotate(total=Count('id')).order_by('report_day')
        for item in days:
            day = item['report_day'].isoformat()
            counts_by_day[day] = counts_by_day.get(day, 0) + item['total']
    return [{'date': day, 'registrations': count} for day, count in sorted(counts_by_day.items())]


def _build_providers(window, params) -> ReportDefinition:
    profile_type = _choice(params, 'provider_type', ['VENDOR', 'VENUE_OWNER'])
    verification = _choice(
        params,
        'verification_status',
        [value for value, _ in VendorProfile.VERIFICATION_STATUS_CHOICES],
    )
    search = (params.get('search') or '').strip()

    vendors_all = VendorProfile.objects.select_related('user').annotate(
        listing_count=Count('venues', distinct=True),
        direct_booking_count=Count('bookings', distinct=True),
        listing_booking_count=Count('venues__bookings', distinct=True),
    )
    owners_all = VenueOwnerProfile.objects.select_related('user').annotate(
        listing_count=Count('venues', distinct=True),
        listing_booking_count=Count('venues__bookings', distinct=True),
    )
    if profile_type == 'VENDOR':
        owners_all = owners_all.none()
    elif profile_type == 'VENUE_OWNER':
        vendors_all = vendors_all.none()
    if verification:
        vendors_all = vendors_all.filter(verification_status=verification)
        owners_all = owners_all.filter(verification_status=verification)
    vendors_all = _profile_search(vendors_all, search)
    owners_all = _profile_search(owners_all, search)

    vendors_period = vendors_all.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    )
    owners_period = owners_all.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    )
    summary = [
        _metric('total_providers', 'Total providers', vendors_all.count() + owners_all.count()),
        _metric(
            'verified_providers',
            'Verified providers',
            vendors_all.filter(is_verified=True).count() + owners_all.filter(is_verified=True).count(),
        ),
        _metric(
            'unverified_providers',
            'Unverified providers',
            vendors_all.filter(is_verified=False).count() + owners_all.filter(is_verified=False).count(),
        ),
        _metric(
            'pending_verification',
            'Pending verification',
            vendors_all.filter(verification_status='PENDING').count()
            + owners_all.filter(verification_status='PENDING').count(),
        ),
        _metric(
            'approved_verification',
            'Approved verification',
            vendors_all.filter(verification_status='APPROVED').count()
            + owners_all.filter(verification_status='APPROVED').count(),
        ),
        _metric(
            'rejected_verification',
            'Rejected verification',
            vendors_all.filter(verification_status='REJECTED').count()
            + owners_all.filter(verification_status='REJECTED').count(),
        ),
        _metric(
            'new_registrations',
            'New provider registrations in period',
            vendors_period.count() + owners_period.count(),
        ),
    ]

    trend_rows = _provider_trends(vendors_all, owners_all, window)
    profiles = []
    for profile in vendors_period:
        profiles.append((
            profile.created_at,
            profile.id,
            'Vendor',
            {
                'id': profile.id,
                'name': profile.business_name,
                'type': 'Vendor',
                'registered_at': _local_datetime(profile.created_at),
                'verification_status': profile.get_verification_status_display(),
                'listings': profile.listing_count,
                'bookings': profile.direct_booking_count + profile.listing_booking_count,
            },
        ))
    for profile in owners_period:
        profiles.append((
            profile.created_at,
            profile.id,
            'Venue Owner',
            {
                'id': profile.id,
                'name': profile.business_name,
                'type': 'Venue Owner',
                'registered_at': _local_datetime(profile.created_at),
                'verification_status': profile.get_verification_status_display(),
                'listings': profile.listing_count,
                'bookings': profile.listing_booking_count,
            },
        ))
    profiles.sort(key=lambda item: (item[0], item[1], item[2]), reverse=True)

    return ReportDefinition(
        title='Provider Report',
        columns=[
            {'key': 'id', 'label': 'Provider ID'},
            {'key': 'name', 'label': 'Provider Name'},
            {'key': 'type', 'label': 'Provider Type'},
            {'key': 'registered_at', 'label': 'Registration Date', 'format': 'datetime'},
            {'key': 'verification_status', 'label': 'Verification Status'},
            {'key': 'listings', 'label': 'Listings'},
            {'key': 'bookings', 'label': 'Bookings'},
        ],
        summary=summary,
        records=[item[3] for item in profiles],
        serialize=lambda row: row,
        trends=trend_rows,
    )


def _build_reviews(window, params) -> ReportDefinition:
    rating_value = (params.get('rating') or '').strip()
    rating = None
    if rating_value and rating_value != 'ALL':
        if not rating_value.isdigit() or int(rating_value) not in range(1, 6):
            raise ValidationError({'rating': 'Rating must be a value from 1 to 5.'})
        rating = int(rating_value)

    qs = Review.objects.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).select_related(
        'user', 'venue', 'venue__vendor', 'venue__owner',
        'vendor', 'vendor__user',
    )
    if rating:
        qs = qs.filter(rating=rating)
    qs = _filter_customer(qs, params.get('customer', ''), relation='user')
    provider = (params.get('provider') or '').strip()
    if provider:
        qs = qs.filter(_provider_q(provider, prefix=''))
    metrics = qs.aggregate(
        total=Count('id'),
        average=Avg('rating'),
        **{
            f'rating_{stars}': Count('id', filter=Q(rating=stars))
            for stars in range(1, 6)
        },
    )

    def serialize(review):
        return {
            'id': review.id,
            'customer': _person_name(review.user),
            'listing': review.venue.title if review.venue else (
                review.vendor.business_name if review.vendor else '—'
            ),
            'provider': _provider_name(review.venue, review.vendor),
            'rating': review.rating,
            'review_date': _local_datetime(review.created_at),
            'content': review.comment,
        }

    return ReportDefinition(
        title='Reviews and Ratings Report',
        columns=[
            {'key': 'id', 'label': 'Review ID'},
            {'key': 'customer', 'label': 'Customer'},
            {'key': 'listing', 'label': 'Reviewed Service or Venue'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'rating', 'label': 'Rating'},
            {'key': 'review_date', 'label': 'Review Date', 'format': 'datetime'},
            {'key': 'content', 'label': 'Review Content'},
        ],
        summary=[
            _metric('total_reviews', 'Total reviews', metrics['total']),
            _metric('average_rating', 'Average rating', round(metrics['average'] or 0, 2), 'rating'),
            *[
                _metric(f'rating_{stars}', f'{stars}-star reviews', metrics[f'rating_{stars}'])
                for stars in range(5, 0, -1)
            ],
        ],
        records=qs.order_by('-created_at', '-id'),
        serialize=serialize,
    )


def _build_fraud(window, params) -> ReportDefinition:
    risk_level = _choice(params, 'risk_level', ['HIGH', 'MEDIUM', 'LOW'])
    alert_status = _choice(
        params,
        'status',
        [value for value, _ in FraudAlert.STATUS_CHOICES],
    )
    method = _choice(
        params,
        'detection_method',
        [value for value, _ in FraudAlert.DETECTION_METHOD_CHOICES],
    )
    qs = FraudAlert.objects.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).select_related(
        'booking', 'booking__customer', 'booking__venue',
        'booking__venue__vendor', 'booking__venue__owner', 'booking__vendor',
    )
    if risk_level == 'HIGH':
        qs = qs.filter(risk_score__gte=RISK_HIGH_MINIMUM)
    elif risk_level == 'MEDIUM':
        qs = qs.filter(risk_score__gte=RISK_MEDIUM_MINIMUM, risk_score__lt=RISK_HIGH_MINIMUM)
    elif risk_level == 'LOW':
        qs = qs.filter(risk_score__lt=RISK_MEDIUM_MINIMUM)
    if alert_status:
        qs = qs.filter(status=alert_status)
    if method:
        qs = qs.filter(detection_method=method)

    metrics = qs.aggregate(
        total=Count('id'),
        high=Count('id', filter=Q(risk_score__gte=RISK_HIGH_MINIMUM)),
        medium=Count(
            'id',
            filter=Q(risk_score__gte=RISK_MEDIUM_MINIMUM, risk_score__lt=RISK_HIGH_MINIMUM),
        ),
        low=Count('id', filter=Q(risk_score__lt=RISK_MEDIUM_MINIMUM)),
        rule_based=Count('id', filter=Q(detection_method='RULE_BASED')),
        isolation_forest=Count('id', filter=Q(detection_method='ISOLATION_FOREST')),
        hybrid=Count('id', filter=Q(detection_method='HYBRID')),
        resolved=Count('id', filter=Q(status='RESOLVED')),
        unresolved=Count('id', filter=Q(status__in=['PENDING_REVIEW', 'INVESTIGATING'])),
        dismissed=Count('id', filter=Q(status='DISMISSED')),
    )

    def serialize(alert):
        return {
            'id': alert.id,
            'booking_reference': f'#{alert.booking_id}',
            'risk_score': round(alert.risk_score, 2),
            'risk_level': _risk_level(alert.risk_score),
            'detection_method': alert.get_detection_method_display(),
            'alert_date': _local_datetime(alert.created_at),
            'status': alert.get_status_display(),
        }

    return ReportDefinition(
        title='Fraud and Security Report',
        columns=[
            {'key': 'id', 'label': 'Alert ID'},
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'risk_score', 'label': 'Risk Score'},
            {'key': 'risk_level', 'label': 'Risk Level'},
            {'key': 'detection_method', 'label': 'Detection Method'},
            {'key': 'alert_date', 'label': 'Alert Date', 'format': 'datetime'},
            {'key': 'status', 'label': 'Investigation Status'},
        ],
        summary=[
            _metric('total_alerts', 'Total fraud alerts', metrics['total']),
            _metric('high_risk', 'High-risk alerts', metrics['high']),
            _metric('medium_risk', 'Medium-risk alerts', metrics['medium']),
            _metric('low_risk', 'Low-risk alerts', metrics['low']),
            _metric('rule_based', 'Rule-based detections', metrics['rule_based']),
            _metric('isolation_forest', 'Machine-learning detections', metrics['isolation_forest']),
            _metric('hybrid', 'Hybrid detections', metrics['hybrid']),
            _metric('resolved', 'Resolved alerts', metrics['resolved']),
            _metric('unresolved', 'Unresolved alerts', metrics['unresolved']),
            _metric('dismissed', 'Dismissed alerts', metrics['dismissed']),
        ],
        records=qs.order_by('-created_at', '-id'),
        serialize=serialize,
    )


REPORT_BUILDERS = {
    'users': _build_users,
    'bookings': _build_bookings,
    'listings': _build_listings,
    'financial': _build_financial,
    'providers': _build_providers,
    'reviews': _build_reviews,
    'fraud': _build_fraud,
}


def _prepare_report(params) -> tuple[str, dict[str, Any], ReportDefinition]:
    category = (params.get('category') or 'users').strip().lower()
    builder = REPORT_BUILDERS.get(category)
    if not builder:
        raise ValidationError({
            'category': f'Choose one of: {", ".join(REPORT_BUILDERS.keys())}.'
        })
    window = _report_window(params)
    return category, window, builder(window, params)


def _pagination_value(params, key: str, default: int, maximum: int | None = None) -> int:
    value = params.get(key)
    if value is None:
        return default
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        raise ValidationError({key: 'Enter a whole number.'})
    if parsed < 1 or (maximum is not None and parsed > maximum):
        limit = f'between 1 and {maximum}' if maximum else 'at least 1'
        raise ValidationError({key: f'Enter a value {limit}.'})
    return parsed


def _count(records) -> int:
    return records.count() if isinstance(records, QuerySet) else len(records)


def _page_records(definition: ReportDefinition, page: int, page_size: int):
    start = (page - 1) * page_size
    selected = definition.records[start:start + page_size]
    return [definition.serialize(record) for record in selected]


class AdminReportsView(APIView):
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        category, window, definition = _prepare_report(request.query_params)
        page = _pagination_value(request.query_params, 'page', 1)
        page_size = _pagination_value(request.query_params, 'page_size', 25, 100)
        total = _count(definition.records)
        total_pages = max(1, math.ceil(total / page_size))
        return Response({
            'category': category,
            'title': definition.title,
            'period': {
                'key': window['period'],
                'start_date': window['start_date'].isoformat(),
                'end_date': window['end_date'].isoformat(),
                'label': window['label'],
                'timezone': window['timezone'],
            },
            'summary': definition.summary,
            'columns': definition.columns,
            'results': _page_records(definition, page, page_size),
            'pagination': {
                'page': page,
                'page_size': page_size,
                'total_records': total,
                'total_pages': total_pages,
            },
            'trends': definition.trends,
        })


class _CsvEcho:
    def write(self, value):
        return value


def _export_value(value, column) -> str:
    if value is None:
        return ''
    if column.get('format') == 'currency' and value != '':
        return f'KES {Decimal(str(value)):,.2f}'
    text = str(value)
    if text.lstrip().startswith(('=', '+', '-', '@', '\t', '\r')):
        return f"'{text}"
    return text


def _iter_records(records):
    if isinstance(records, QuerySet):
        return records.iterator(chunk_size=1000)
    return iter(records)


def _csv_response(category, window, definition):
    filename = f'locyfy_{category}_{window["period"]}_{window["start_date"]}_to_{window["end_date"]}.csv'
    writer = csv.writer(_CsvEcho())

    def generate():
        yield writer.writerow(['LOCYFY - ' + definition.title])
        yield writer.writerow(['Reporting period', window['label']])
        yield writer.writerow(['Timezone', window['timezone']])
        yield writer.writerow(['Generated at', _local_datetime(timezone.now())])
        yield writer.writerow([])
        yield writer.writerow(['Summary'])
        yield writer.writerow(['Metric', 'Value'])
        for metric in definition.summary:
            yield writer.writerow([
                metric['label'],
                _export_value(metric['value'], metric),
            ])
        if definition.trends:
            yield writer.writerow([])
            yield writer.writerow(['Provider registrations by date'])
            yield writer.writerow(['Date', 'Registrations'])
            for trend in definition.trends:
                yield writer.writerow([trend['date'], trend['registrations']])
        yield writer.writerow([])
        yield writer.writerow([column['label'] for column in definition.columns])
        for record in _iter_records(definition.records):
            row = definition.serialize(record)
            yield writer.writerow([
                _export_value(row.get(column['key'], ''), column)
                for column in definition.columns
            ])

    response = StreamingHttpResponse(generate(), content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


def _pdf_response(category, window, definition):
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        LongTable,
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    buffer = BytesIO()
    page_size = landscape(A4)
    document = SimpleDocTemplate(
        buffer,
        pagesize=page_size,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title=definition.title,
        author='LOCYFY',
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'LocyfyReportTitle',
        parent=styles['Title'],
        textColor=colors.HexColor('#14213D'),
        alignment=TA_LEFT,
        fontSize=17,
        leading=21,
        spaceAfter=5,
    )
    small_style = ParagraphStyle(
        'LocyfyReportMeta',
        parent=styles['Normal'],
        textColor=colors.HexColor('#475569'),
        fontSize=8,
        leading=11,
    )
    cell_style = ParagraphStyle(
        'LocyfyReportCell',
        parent=styles['Normal'],
        fontSize=7,
        leading=9,
        wordWrap='CJK',
    )
    header_style = ParagraphStyle(
        'LocyfyReportHeader',
        parent=cell_style,
        textColor=colors.white,
        fontName='Helvetica-Bold',
    )

    story = [
        Paragraph('LOCYFY', ParagraphStyle(
            'LocyfyBrand',
            parent=styles['Normal'],
            textColor=colors.HexColor('#0F8F7A'),
            fontName='Helvetica-Bold',
            fontSize=9,
            leading=12,
        )),
        Paragraph(escape(definition.title), title_style),
        Paragraph(f'Report period: {escape(window["label"])}', small_style),
        Paragraph(
            f'Timezone: {escape(window["timezone"])} | Generated: '
            f'{escape(_local_datetime(timezone.now()))}',
            small_style,
        ),
        Spacer(1, 8),
        Paragraph('Summary', styles['Heading2']),
    ]
    summary_table = Table(
        [
            [
                Paragraph(escape(metric['label']), cell_style),
                Paragraph(escape(_export_value(metric['value'], metric)), cell_style),
            ]
            for metric in definition.summary
        ],
        colWidths=[60 * mm, 90 * mm],
        hAlign='LEFT',
    )
    summary_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#effbf8')),
        ('TEXTCOLOR', (0, 0), (-1, -1), colors.HexColor('#14213D')),
        ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#dbe5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]))
    story.extend([summary_table, Spacer(1, 12)])

    if definition.trends:
        story.append(Paragraph('Provider registrations by date', styles['Heading2']))
        trend_table = Table(
            [['Date', 'Registrations']] + [
                [trend['date'], str(trend['registrations'])]
                for trend in definition.trends
            ],
            colWidths=[60 * mm, 40 * mm],
            hAlign='LEFT',
        )
        trend_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#14213D')),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
            ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#dbe5e1')),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('FONTSIZE', (0, 0), (-1, -1), 8),
            ('ALIGN', (1, 1), (1, -1), 'RIGHT'),
        ]))
        story.extend([trend_table, Spacer(1, 12)])

    story.append(Paragraph('Detailed Records', styles['Heading2']))
    table_data = [[
        Paragraph(escape(column['label']), header_style)
        for column in definition.columns
    ]]
    for record in _iter_records(definition.records):
        row = definition.serialize(record)
        table_data.append([
            Paragraph(
                escape(_export_value(row.get(column['key'], ''), column)).replace('\n', '<br/>'),
                cell_style,
            )
            for column in definition.columns
        ])

    available_width = page_size[0] - document.leftMargin - document.rightMargin
    col_width = available_width / max(1, len(definition.columns))
    detail_table = LongTable(
        table_data,
        colWidths=[col_width] * len(definition.columns),
        repeatRows=1,
        hAlign='LEFT',
    )
    detail_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#14213D')),
        ('GRID', (0, 0), (-1, -1), 0.3, colors.HexColor('#d8e0ea')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f8fafc')]),
        ('LEFTPADDING', (0, 0), (-1, -1), 4),
        ('RIGHTPADDING', (0, 0), (-1, -1), 4),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]))
    story.append(detail_table)

    def draw_page(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor('#dbe5e1'))
        canvas.line(doc.leftMargin, 10 * mm, page_size[0] - doc.rightMargin, 10 * mm)
        canvas.setFont('Helvetica', 8)
        canvas.setFillColor(colors.HexColor('#64748b'))
        canvas.drawString(doc.leftMargin, 6 * mm, f'LOCYFY - {definition.title}')
        canvas.drawRightString(page_size[0] - doc.rightMargin, 6 * mm, f'Page {doc.page}')
        canvas.restoreState()

    document.build(story, onFirstPage=draw_page, onLaterPages=draw_page)
    buffer.seek(0)
    filename = f'locyfy_{category}_{window["period"]}_{window["start_date"]}_to_{window["end_date"]}.pdf'
    response = HttpResponse(buffer.getvalue(), content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


class AdminReportExportView(APIView):
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request, export_format: str):
        export_format = export_format.lower()
        if export_format not in {'csv', 'pdf'}:
            raise ValidationError({'format': 'Choose csv or pdf.'})
        category, window, definition = _prepare_report(request.query_params)
        if export_format == 'csv':
            return _csv_response(category, window, definition)
        return _pdf_response(category, window, definition)
