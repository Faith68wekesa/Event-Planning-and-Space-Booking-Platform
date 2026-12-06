import math
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.db.models import Avg, Count, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .admin_reports import (
    REPORT_TIME_ZONE,
    ReportDefinition,
    _count,
    _csv_response,
    _local_datetime,
    _metric,
    _money_string,
    _page_records,
    _pagination_value,
    _pdf_response,
    _report_window,
)
from .models import (
    Booking,
    Payment,
    PayoutAttempt,
    ProviderAvailabilitySetting,
    Review,
    UserInteraction,
    Venue,
    VendorProfile,
)
from .services import payouts as payout_service


REPORT_CATEGORIES = {
    'performance',
    'listings',
    'bookings',
    'earnings',
    'payouts',
    'reviews',
    'cancellations',
    'availability',
}
BOOKING_STATUSES = ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED')
PAYMENT_STATUSES = ('PENDING', 'SUCCESS', 'FAILED', 'CANCELLED')
PAYOUT_STATUSES = ('PENDING', 'PAID', 'FAILED')
LISTING_TYPES = ('VENUE', 'SERVICE')
APPROVAL_STATUSES = ('PENDING', 'APPROVED', 'REJECTED')
CANCELLATION_TYPES = ('CUSTOMER', 'PROVIDER', 'ADMIN', 'SYSTEM')
CATEGORY_LABELS = dict(Venue.CATEGORY_CHOICES)


class IsProviderReportUser(BasePermission):
    message = 'Provider account access is required.'

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.is_active
            and (
                user.role in {'PROVIDER', 'VENDOR', 'VENUE_OWNER'}
                or getattr(user, 'is_provider', False)
                or getattr(user, 'is_vendor', False)
                or getattr(user, 'is_venue_owner', False)
            )
        )


def _choice(params, name, valid_values):
    value = (params.get(name) or '').strip().upper()
    if not value or value == 'ALL':
        return ''
    allowed = set(valid_values)
    if value not in allowed:
        raise ValidationError({name: f'Choose one of: {", ".join(sorted(allowed))}.'})
    return value


def _owned_listings(user):
    return Venue.objects.filter(
        Q(vendor__user_id=user.pk) | Q(owner__user_id=user.pk)
    ).distinct()


def _report_context(user, params):
    listings = _owned_listings(user).select_related('vendor', 'owner').order_by('title', 'id')
    vendor_profiles = VendorProfile.objects.filter(user_id=user.pk)

    listing_value = (params.get('listing_id') or '').strip()
    listing_id = None
    if listing_value and listing_value.upper() != 'ALL':
        try:
            listing_id = int(listing_value)
        except ValueError:
            raise ValidationError({'listing_id': 'Choose one of your listings.'})
        if not listings.filter(pk=listing_id).exists():
            raise ValidationError({'listing_id': 'Choose one of your listings.'})
        listings = listings.filter(pk=listing_id)

    listing_category = (params.get('listing_category') or '').strip()
    if listing_category.upper() == 'ALL':
        listing_category = ''
    if listing_category:
        listings = listings.filter(category=listing_category)
    return {
        'user': user,
        'listings': listings,
        'vendor_profiles': vendor_profiles,
        'listing_id': listing_id,
        'listing_category': listing_category,
    }


def _base_bookings(context):
    owned_listings = context['listings']
    booking_scope = Q(venue__in=owned_listings)
    if context['listing_id'] is None and not context['listing_category']:
        booking_scope |= Q(
            venue__isnull=True,
            vendor__in=context['vendor_profiles'],
        )
    queryset = Booking.objects.filter(booking_scope).distinct()
    if context['listing_id'] is not None:
        queryset = queryset.filter(venue_id=context['listing_id'])
    return queryset.select_related(
        'customer',
        'venue__vendor',
        'venue__owner',
        'vendor',
    )


def _window_bookings(context, window):
    return _base_bookings(context).filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).order_by('-created_at', '-id')


def _window_payments(context, window):
    return Payment.objects.filter(
        booking__in=_base_bookings(context),
        is_simulated=False,
    ).filter(
        Q(paid_at__gte=window['start_datetime'], paid_at__lt=window['end_datetime'])
        | Q(
            paid_at__isnull=True,
            created_at__gte=window['start_datetime'],
            created_at__lt=window['end_datetime'],
        )
    ).select_related(
        'booking__customer',
        'booking__venue__vendor',
        'booking__venue__owner',
        'booking__vendor',
    ).order_by('-paid_at', '-created_at', '-id')


def _window_reviews(context, window):
    queryset = Review.objects.filter(
        Q(venue__in=context['listings'])
        | Q(venue__isnull=True, vendor__in=context['vendor_profiles'])
    )
    if context['listing_id'] is not None:
        queryset = queryset.filter(venue_id=context['listing_id'])
    if context['listing_category']:
        queryset = queryset.filter(venue__category=context['listing_category'])
    return queryset.filter(
        created_at__gte=window['start_datetime'],
        created_at__lt=window['end_datetime'],
    ).select_related(
        'user',
        'venue',
        'vendor',
        'venue__vendor',
        'venue__owner',
    ).distinct().order_by('-created_at', '-id')


def _booking_listing(booking):
    if booking.venue:
        return booking.venue.title
    if booking.vendor:
        return booking.vendor.business_name
    return 'Listing no longer available'


def _customer_name(user):
    if not user:
        return '—'
    full_name = user.get_full_name().strip()
    return full_name or user.username or user.email or '—'


def _booking_reference(booking):
    return f'#{booking.pk}'


def _booking_category(booking):
    if booking.venue:
        return CATEGORY_LABELS.get(booking.venue.category, booking.venue.category)
    if booking.vendor:
        return booking.vendor.vendor_type or 'Service'
    return '—'


def _payment_split(payment):
    if payment.status != 'SUCCESS':
        return None, None, ''
    commission = payment.commission_amount
    provider_net = payment.provider_payout_amount
    basis = 'Recorded'
    if commission is None or provider_net is None:
        estimated_commission, estimated_net = payout_service.calculate_payment_split(payment.amount)
    else:
        estimated_commission = estimated_net = None
    if commission is None or provider_net is None:
        basis = 'Estimated from platform rate'
    if commission is None:
        commission = estimated_commission
    if provider_net is None:
        provider_net = estimated_net
    return commission, provider_net, basis


def _booking_row(booking):
    return {
        'booking_reference': _booking_reference(booking),
        'customer': _customer_name(booking.customer),
        'listing': _booking_listing(booking),
        'category': _booking_category(booking),
        'event_date': booking.event_date.isoformat() if booking.event_date else '',
        'booking_date': _local_datetime(booking.created_at),
        'amount': _money_string(booking.total_price),
        'status': booking.get_status_display(),
    }


def _payment_row(payment):
    commission, provider_net, basis = _payment_split(payment)
    booking = payment.booking
    return {
        'transaction_reference': payment.mpesa_receipt_number or payment.checkout_request_id,
        'booking_reference': _booking_reference(booking),
        'listing': _booking_listing(booking),
        'payment_date': _local_datetime(payment.paid_at or payment.created_at),
        'customer_payment': _money_string(payment.amount),
        'payment_method': 'M-PESA',
        'payment_status': payment.get_status_display(),
        'platform_commission': _money_string(commission) if commission is not None else '',
        'provider_net_earnings': _money_string(provider_net) if provider_net is not None else '',
        'commission_basis': basis,
    }


def _status_counts(queryset, statuses):
    aggregate = queryset.aggregate(**{
        status.lower(): Count('id', filter=Q(status=status))
        for status in statuses
    })
    return {status: aggregate[status.lower()] for status in statuses}


def _payment_totals(payments):
    successful = [payment for payment in payments if payment.status == 'SUCCESS']
    totals = {
        'successful_count': len(successful),
        'customer_paid': sum((Decimal(str(payment.amount)) for payment in successful), Decimal('0.00')),
        'commission': Decimal('0.00'),
        'provider_net': Decimal('0.00'),
        'estimated_commission': Decimal('0.00'),
        'estimated_net': Decimal('0.00'),
        'paid_out': Decimal('0.00'),
    }
    for payment in successful:
        commission, provider_net, _ = _payment_split(payment)
        if payment.commission_amount is None:
            totals['estimated_commission'] += commission
        else:
            totals['commission'] += commission
        if payment.provider_payout_amount is None:
            totals['estimated_net'] += provider_net
        else:
            totals['provider_net'] += provider_net
        if payment.payout_status == 'PAID' and payment.provider_payout_amount is not None:
            totals['paid_out'] += Decimal(str(payment.provider_payout_amount))
    totals['commission'] += totals['estimated_commission']
    totals['provider_net'] += totals['estimated_net']
    totals['outstanding'] = totals['provider_net'] - totals['paid_out']
    return totals


def _date_key(value, granularity):
    local_date = timezone.localtime(value, REPORT_TIME_ZONE).date()
    if granularity == 'year':
        return str(local_date.year)
    if granularity == 'month':
        return local_date.strftime('%Y-%m')
    return local_date.isoformat()


def _bucket_granularity(window):
    if window['period'] == 'yearly':
        return 'month'
    if window['period'] == 'monthly':
        return 'day'
    if window['period'] in {'daily', 'weekly'}:
        return 'day'
    days = (window['end_date'] - window['start_date']).days + 1
    if days <= 31:
        return 'day'
    return 'month' if days <= 370 else 'year'


def _bucket_keys(window, granularity):
    start = window['start_date']
    end = window['end_date']
    if granularity == 'year':
        return [str(year) for year in range(start.year, end.year + 1)]
    if granularity == 'month':
        keys = []
        current = date(start.year, start.month, 1)
        while current <= end:
            keys.append(current.strftime('%Y-%m'))
            current = date(
                current.year + (current.month == 12),
                1 if current.month == 12 else current.month + 1,
                1,
            )
        return keys
    return [
        (start + timedelta(days=offset)).isoformat()
        for offset in range((end - start).days + 1)
    ]


def _bucket_label(key, granularity):
    if granularity == 'year':
        return key
    if granularity == 'month':
        return datetime.strptime(key, '%Y-%m').strftime('%b %Y')
    return key


def _timeline(payments, bookings, window):
    granularity = _bucket_granularity(window)
    keys = _bucket_keys(window, granularity)
    booking_counts = defaultdict(int)
    daily_earnings = defaultdict(lambda: Decimal('0.00'))
    for created_at in bookings.values_list('created_at', flat=True).iterator(chunk_size=1000):
        booking_counts[_date_key(created_at, granularity)] += 1

    monthly_earnings = defaultdict(lambda: Decimal('0.00'))
    yearly_earnings = defaultdict(lambda: Decimal('0.00'))
    for payment in payments:
        if payment.status != 'SUCCESS':
            continue
        timestamp = payment.paid_at or payment.created_at
        month_key = _date_key(timestamp, 'month')
        year_key = _date_key(timestamp, 'year')
        _, provider_net, _ = _payment_split(payment)
        monthly_earnings[month_key] += provider_net
        yearly_earnings[year_key] += provider_net
        daily_earnings[_date_key(timestamp, 'day')] += provider_net

    booking_series = [
        {'period': _bucket_label(key, granularity), 'bookings': booking_counts[key]}
        for key in keys
    ]
    earnings_series = [
        {
            'period': _bucket_label(key, granularity),
            'provider_net': _money_string(
                yearly_earnings[key] if granularity == 'year'
                else monthly_earnings[key] if granularity == 'month'
                else daily_earnings[key]
            ),
        }
        for key in keys
    ]
    monthly_series = [
        {'period': _bucket_label(key, 'month'), 'provider_net': _money_string(monthly_earnings[key])}
        for key in _bucket_keys(window, 'month')
    ]
    yearly_series = [
        {'period': key, 'provider_net': _money_string(yearly_earnings[key])}
        for key in _bucket_keys(window, 'year')
    ]
    return booking_series, earnings_series, monthly_series, yearly_series


def _performance_report(context, window, params):
    bookings = _window_bookings(context, window)
    booking_status = _choice(params, 'status', BOOKING_STATUSES)
    if booking_status:
        bookings = bookings.filter(status=booking_status)
    payment_queryset = _window_payments(context, window)
    if booking_status:
        payment_queryset = payment_queryset.filter(booking__status=booking_status)
    payments = list(payment_queryset)
    payment_totals = _payment_totals(payments)
    counts = _status_counts(bookings, BOOKING_STATUSES)
    reviews = _window_reviews(context, window)
    ratings = reviews.aggregate(avg=Avg('rating'), count=Count('id'))
    booking_series, earnings_series, monthly_series, yearly_series = _timeline(
        payments,
        bookings,
        window,
    )
    listings = list(context['listings'])
    listing_booking_counts = defaultdict(int)
    for row in bookings.filter(venue__isnull=False).values('venue_id').annotate(count=Count('id')):
        listing_booking_counts[row['venue_id']] = row['count']
    listing_earnings = defaultdict(lambda: Decimal('0.00'))
    for payment in payments:
        if payment.status == 'SUCCESS' and payment.booking.venue_id:
            _, provider_net, _ = _payment_split(payment)
            listing_earnings[payment.booking.venue_id] += provider_net
    top_performing_listings = [
        {
            'listing': listing.title,
            'category': CATEGORY_LABELS.get(listing.category, listing.category),
            'listing_type': listing.get_listing_type_display(),
            'booking_count': listing_booking_counts[listing.pk],
            'provider_net_earnings': _money_string(listing_earnings[listing.pk]),
        }
        for listing in listings
        if listing_booking_counts[listing.pk] or listing_earnings[listing.pk]
    ]
    top_performing_listings.sort(
        key=lambda item: (item['booking_count'], Decimal(item['provider_net_earnings'])),
        reverse=True,
    )
    recent_bookings = [
        _booking_row(booking)
        for booking in bookings.order_by('-created_at', '-id')[:5]
    ]
    return ReportDefinition(
        title='Business Performance Report',
        summary=[
            _metric('total_listings', 'Current listings', len(listings)),
            _metric('total_venues', 'Venue listings', sum(item.listing_type == 'VENUE' for item in listings)),
            _metric('total_services', 'Service listings', sum(item.listing_type == 'SERVICE' for item in listings)),
            _metric('pending_bookings', 'Pending booking requests', counts['PENDING']),
            _metric('confirmed_bookings', 'Confirmed bookings', counts['APPROVED']),
            _metric('completed_bookings', 'Completed bookings', counts['COMPLETED']),
            _metric('cancelled_bookings', 'Cancelled bookings', counts['CANCELLED']),
            _metric('provider_net_earnings', 'Provider net earnings', _money_string(payment_totals['provider_net']), 'currency'),
            _metric('average_rating', 'Average customer rating', round(float(ratings['avg'] or 0), 2)),
            _metric('total_reviews', 'Reviews received', ratings['count']),
        ],
        columns=[
            {'key': 'metric', 'label': 'Performance Metric'},
            {'key': 'value', 'label': 'Value'},
        ],
        records=[
            {'metric': 'Successful customer payments', 'value': _money_string(payment_totals['customer_paid'])},
            {'metric': 'Platform commission', 'value': _money_string(payment_totals['commission'])},
            {'metric': 'Provider net earnings', 'value': _money_string(payment_totals['provider_net'])},
            {'metric': 'Paid out to provider', 'value': _money_string(payment_totals['paid_out'])},
        ],
        serialize=lambda record: record,
    ), {
        'booking_performance': booking_series,
        'booking_status_breakdown': [
            {'label': label, 'status': status, 'bookings': counts[status]}
            for status, label in (
                ('PENDING', 'Pending'),
                ('APPROVED', 'Confirmed'),
                ('COMPLETED', 'Completed'),
                ('CANCELLED', 'Cancelled'),
            )
        ],
        'earnings_performance': earnings_series,
        'monthly_earnings': monthly_series,
        'yearly_earnings': yearly_series,
        'recent_booking_activity': recent_bookings,
        'top_performing_listings': top_performing_listings[:5],
    }


def _listing_report(context, window, params):
    listings = context['listings']
    listing_type = _choice(params, 'listing_type', LISTING_TYPES)
    approval_status = _choice(params, 'approval_status', APPROVAL_STATUSES)
    if listing_type:
        listings = listings.filter(listing_type=listing_type)
    if approval_status:
        listings = listings.filter(approval_status=approval_status)

    bookings = _window_bookings(context, window).filter(venue__isnull=False)
    booking_counts = defaultdict(lambda: defaultdict(int))
    for row in bookings.values('venue_id', 'status').annotate(count=Count('id')):
        booking_counts[row['venue_id']][row['status']] = row['count']

    payments = list(
        _window_payments(context, window).filter(booking__venue__isnull=False)
    )
    payment_totals = defaultdict(lambda: Decimal('0.00'))
    for payment in payments:
        if payment.status == 'SUCCESS':
            _, provider_net, _ = _payment_split(payment)
            payment_totals[payment.booking.venue_id] += provider_net

    reviews = _window_reviews(context, window).filter(venue__isnull=False)
    review_stats = {
        row['venue_id']: row
        for row in reviews.values('venue_id').annotate(
            count=Count('id'),
            average=Avg('rating'),
        )
    }
    views = defaultdict(int)
    for row in UserInteraction.objects.filter(
        event_type='LISTING_VIEW',
        venue_id__in=listings.values('id'),
        timestamp__gte=window['start_datetime'],
        timestamp__lt=window['end_datetime'],
    ).values('venue_id').annotate(count=Count('id')):
        views[row['venue_id']] = row['count']

    rows = []
    for listing in listings:
        counts = booking_counts[listing.pk]
        rating = review_stats.get(listing.pk, {})
        rows.append({
            'listing': listing.title,
            'category': CATEGORY_LABELS.get(listing.category, listing.category),
            'listing_type': listing.get_listing_type_display(),
            'approval_status': listing.get_approval_status_display(),
            'availability_status': 'Available' if listing.is_available else 'Unavailable',
            'total_bookings': sum(counts.values()),
            'confirmed_bookings': counts['APPROVED'],
            'completed_bookings': counts['COMPLETED'],
            'cancelled_bookings': counts['CANCELLED'],
            'views': views[listing.pk],
            'provider_net_earnings': _money_string(payment_totals[listing.pk]),
            'average_rating': round(float(rating.get('average') or 0), 2),
            'review_count': rating.get('count', 0),
        })

    summary = [
        _metric('total_listings', 'Listings', len(rows)),
        _metric('venues', 'Venue listings', sum(row['listing_type'] == 'Venue' for row in rows)),
        _metric('services', 'Service listings', sum(row['listing_type'] == 'Service' for row in rows)),
        _metric('total_bookings', 'Bookings received', sum(row['total_bookings'] for row in rows)),
        _metric('total_views', 'Listing views', sum(row['views'] for row in rows)),
        _metric(
            'provider_net_earnings',
            'Provider net earnings',
            _money_string(sum((Decimal(row['provider_net_earnings']) for row in rows), Decimal('0.00'))),
            'currency',
        ),
    ]
    columns = [
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'category', 'label': 'Category'},
        {'key': 'listing_type', 'label': 'Type'},
        {'key': 'approval_status', 'label': 'Approval'},
        {'key': 'availability_status', 'label': 'Availability'},
        {'key': 'total_bookings', 'label': 'Total Bookings'},
        {'key': 'confirmed_bookings', 'label': 'Confirmed'},
        {'key': 'completed_bookings', 'label': 'Completed'},
        {'key': 'cancelled_bookings', 'label': 'Cancelled'},
        {'key': 'views', 'label': 'Views'},
        {'key': 'provider_net_earnings', 'label': 'Provider Net (KES)', 'format': 'currency'},
        {'key': 'average_rating', 'label': 'Average Rating'},
        {'key': 'review_count', 'label': 'Reviews'},
    ]
    return ReportDefinition(
        title='Listing Performance Report',
        columns=columns,
        summary=summary,
        records=rows,
        serialize=lambda record: record,
    ), {'listing_performance': rows}


def _booking_report(context, window, params):
    queryset = _window_bookings(context, window)
    status_filter = _choice(params, 'status', BOOKING_STATUSES)
    if status_filter:
        queryset = queryset.filter(status=status_filter)
    queryset = queryset.order_by('-created_at', '-id')
    counts = _status_counts(queryset, BOOKING_STATUSES)
    total = sum(counts.values())
    columns = [
        {'key': 'booking_reference', 'label': 'Booking Reference'},
        {'key': 'customer', 'label': 'Customer'},
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'category', 'label': 'Category'},
        {'key': 'event_date', 'label': 'Event Date'},
        {'key': 'booking_date', 'label': 'Booking Date'},
        {'key': 'amount', 'label': 'Booking Amount (KES)', 'format': 'currency'},
        {'key': 'status', 'label': 'Status'},
    ]
    return ReportDefinition(
        title='Booking Report',
        columns=columns,
        summary=[
            _metric('total_bookings', 'Total bookings', total),
            _metric('pending_bookings', 'Pending bookings', counts['PENDING']),
            _metric('confirmed_bookings', 'Confirmed bookings', counts['APPROVED']),
            _metric('completed_bookings', 'Completed bookings', counts['COMPLETED']),
            _metric('cancelled_bookings', 'Cancelled bookings', counts['CANCELLED']),
        ],
        records=queryset,
        serialize=_booking_row,
    ), {}


def _earnings_report(context, window, params):
    payments = _window_payments(context, window)
    payment_status = _choice(params, 'payment_status', PAYMENT_STATUSES)
    if payment_status:
        payments = payments.filter(status=payment_status)
    payment_rows = list(payments)
    totals = _payment_totals(payment_rows)
    statuses = {status: sum(payment.status == status for payment in payment_rows) for status in PAYMENT_STATUSES}
    pending_amount = sum(
        (Decimal(str(payment.amount)) for payment in payment_rows if payment.status == 'PENDING'),
        Decimal('0.00'),
    )
    failed_amount = sum(
        (Decimal(str(payment.amount)) for payment in payment_rows if payment.status == 'FAILED'),
        Decimal('0.00'),
    )
    listing_earnings = defaultdict(lambda: Decimal('0.00'))
    for payment in payment_rows:
        if payment.status == 'SUCCESS' and payment.booking.venue_id:
            _, provider_net, _ = _payment_split(payment)
            listing_earnings[payment.booking.venue.title] += provider_net
    booking_series, earnings_series, monthly_series, yearly_series = _timeline(
        payment_rows,
        _window_bookings(context, window),
        window,
    )
    columns = [
        {'key': 'transaction_reference', 'label': 'Transaction Reference'},
        {'key': 'booking_reference', 'label': 'Booking Reference'},
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'payment_date', 'label': 'Payment Date'},
        {'key': 'customer_payment', 'label': 'Customer Payment (KES)', 'format': 'currency'},
        {'key': 'payment_method', 'label': 'Method'},
        {'key': 'payment_status', 'label': 'Status'},
        {'key': 'platform_commission', 'label': 'Platform Commission (KES)', 'format': 'currency'},
        {'key': 'provider_net_earnings', 'label': 'Provider Net (KES)', 'format': 'currency'},
        {'key': 'commission_basis', 'label': 'Split Basis'},
    ]
    summary = [
        _metric('customer_payments', 'Successful customer payments', _money_string(totals['customer_paid']), 'currency'),
        _metric('platform_commission', 'Platform commission', _money_string(totals['commission']), 'currency'),
        _metric('provider_net_earnings', 'Provider net earnings', _money_string(totals['provider_net']), 'currency'),
        _metric('actual_payouts', 'Actually paid out', _money_string(totals['paid_out']), 'currency'),
        _metric('outstanding_balance', 'Outstanding provider balance', _money_string(totals['outstanding']), 'currency'),
        _metric('pending_payments', 'Pending payments', statuses['PENDING']),
        _metric('pending_payment_amount', 'Pending payment amount', _money_string(pending_amount), 'currency'),
        _metric('failed_payments', 'Failed payments', statuses['FAILED']),
        _metric('failed_payment_amount', 'Failed payment amount', _money_string(failed_amount), 'currency'),
        _metric('refund_tracking', 'Refund information', 'Not tracked in payment records', 'text'),
    ]
    return ReportDefinition(
        title='Earnings and Commission Report',
        columns=columns,
        summary=summary,
        records=payment_rows,
        serialize=_payment_row,
    ), {
        'booking_performance': booking_series,
        'earnings_performance': earnings_series,
        'monthly_earnings': monthly_series,
        'yearly_earnings': yearly_series,
        'earnings_by_listing': [
            {'listing': name, 'provider_net': _money_string(amount)}
            for name, amount in sorted(listing_earnings.items())
        ],
    }


def _latest_attempt(payment):
    attempts = list(payment.payout_attempts.all())
    return attempts[0] if attempts else None


def _payout_row(payment):
    attempt = _latest_attempt(payment)
    payout_date = (
        payment.paid_out_at
        or payment.payout_attempted_at
        or (attempt.completed_at if attempt and attempt.completed_at else None)
        or (attempt.requested_at if attempt else None)
    )
    return {
        'payout_reference': payment.payout_reference or (attempt.transaction_id if attempt else ''),
        'transaction_reference': payment.mpesa_receipt_number or payment.checkout_request_id,
        'booking_reference': _booking_reference(payment.booking),
        'listing': _booking_listing(payment.booking),
        'payout_date': _local_datetime(payout_date),
        'amount': _money_string(payment.provider_payout_amount),
        'destination': payment.payout_phone or (attempt.phone if attempt else ''),
        'status': payment.get_payout_status_display(),
    }


def _payout_report(context, window, params):
    queryset = Payment.objects.filter(
        booking__in=_base_bookings(context),
        status='SUCCESS',
        is_simulated=False,
        payout_status__in=PAYOUT_STATUSES,
    )
    payout_status = _choice(params, 'payout_status', PAYOUT_STATUSES)
    if payout_status:
        queryset = queryset.filter(payout_status=payout_status)

    attempt_in_window = PayoutAttempt.objects.filter(
        payment_id__in=queryset.values('id'),
    ).filter(
        Q(requested_at__gte=window['start_datetime'], requested_at__lt=window['end_datetime'])
        | Q(completed_at__gte=window['start_datetime'], completed_at__lt=window['end_datetime'])
    ).values('payment_id')
    queryset = queryset.filter(
        Q(paid_out_at__gte=window['start_datetime'], paid_out_at__lt=window['end_datetime'])
        | Q(
            paid_out_at__isnull=True,
            payout_attempted_at__gte=window['start_datetime'],
            payout_attempted_at__lt=window['end_datetime'],
        )
        | Q(pk__in=attempt_in_window)
    ).select_related(
        'booking__customer',
        'booking__venue__vendor',
        'booking__venue__owner',
        'booking__vendor',
    ).prefetch_related('payout_attempts').order_by('-paid_out_at', '-payout_attempted_at', '-id')
    rows = list(queryset)
    counts = {status: sum(payment.payout_status == status for payment in rows) for status in PAYOUT_STATUSES}
    amounts = {
        status: sum(
            (
                Decimal(str(payment.provider_payout_amount or 0))
                for payment in rows
                if payment.payout_status == status
            ),
            Decimal('0.00'),
        )
        for status in PAYOUT_STATUSES
    }
    columns = [
        {'key': 'payout_reference', 'label': 'Payout Reference'},
        {'key': 'transaction_reference', 'label': 'Related Transaction'},
        {'key': 'booking_reference', 'label': 'Booking Reference'},
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'payout_date', 'label': 'Payout Date'},
        {'key': 'amount', 'label': 'Payout Amount (KES)', 'format': 'currency'},
        {'key': 'destination', 'label': 'Destination'},
        {'key': 'status', 'label': 'Status'},
    ]
    return ReportDefinition(
        title='Provider Payout Report',
        columns=columns,
        summary=[
            _metric('total_payouts', 'Payout records', len(rows)),
            _metric('successful_payouts', 'Successful payouts', counts['PAID']),
            _metric('pending_payouts', 'Pending payouts', counts['PENDING']),
            _metric('failed_payouts', 'Failed payouts', counts['FAILED']),
            _metric('total_paid_out', 'Total actually paid out', _money_string(amounts['PAID']), 'currency'),
            _metric('pending_amount', 'Pending payout amount', _money_string(amounts['PENDING']), 'currency'),
            _metric('failed_amount', 'Failed payout amount', _money_string(amounts['FAILED']), 'currency'),
        ],
        records=rows,
        serialize=_payout_row,
    ), {}


def _review_row(review):
    return {
        'listing': review.venue.title if review.venue else review.vendor.business_name if review.vendor else 'Listing no longer available',
        'category': CATEGORY_LABELS.get(review.venue.category, review.venue.category) if review.venue else (review.vendor.vendor_type if review.vendor else '—'),
        'customer': _customer_name(review.user),
        'rating': review.rating,
        'comment': review.comment,
        'review_date': _local_datetime(review.created_at),
    }


def _review_report(context, window, params):
    queryset = _window_reviews(context, window)
    rating_value = (params.get('rating') or '').strip()
    rating = None
    if rating_value and rating_value.upper() != 'ALL':
        try:
            rating = int(rating_value)
        except ValueError:
            raise ValidationError({'rating': 'Choose a rating from 1 to 5.'})
        if rating < 1 or rating > 5:
            raise ValidationError({'rating': 'Choose a rating from 1 to 5.'})
        queryset = queryset.filter(rating=rating)
    stats = queryset.aggregate(count=Count('id'), average=Avg('rating'))
    distribution = {
        str(star): queryset.filter(rating=star).count()
        for star in range(1, 6)
    }
    columns = [
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'category', 'label': 'Category'},
        {'key': 'customer', 'label': 'Customer'},
        {'key': 'rating', 'label': 'Rating'},
        {'key': 'comment', 'label': 'Comment'},
        {'key': 'review_date', 'label': 'Review Date'},
    ]
    return ReportDefinition(
        title='Reviews and Ratings Report',
        columns=columns,
        summary=[
            _metric('total_reviews', 'Reviews received', stats['count']),
            _metric('average_rating', 'Average rating', round(float(stats['average'] or 0), 2)),
            *[_metric(f'{star}_star_reviews', f'{star}-star reviews', distribution[str(star)]) for star in range(5, 0, -1)],
        ],
        records=queryset,
        serialize=_review_row,
    ), {'rating_distribution': [
        {'rating': star, 'reviews': distribution[str(star)]}
        for star in range(1, 6)
    ]}


def _cancellation_row(booking):
    return {
        'booking_reference': _booking_reference(booking),
        'listing': _booking_listing(booking),
        'customer': _customer_name(booking.customer),
        'cancellation_date': _local_datetime(booking.cancelled_at),
        'cancellation_type': booking.get_cancelled_by_display() if booking.cancelled_by else 'Not recorded',
        'cancellation_reason': booking.cancellation_reason or 'Not recorded',
        'original_amount': _money_string(booking.total_price),
        'refund_amount': 'Not tracked',
        'refund_status': 'Not tracked',
    }


def _cancellation_report(context, window, params):
    cancellation_type = _choice(params, 'cancellation_type', CANCELLATION_TYPES)
    queryset = _base_bookings(context).filter(
        status='CANCELLED',
        cancelled_at__gte=window['start_datetime'],
        cancelled_at__lt=window['end_datetime'],
    )
    if cancellation_type:
        queryset = queryset.filter(cancelled_by=cancellation_type)
    queryset = queryset.order_by('-cancelled_at', '-id')
    parties = {party: queryset.filter(cancelled_by=party).count() for party in CANCELLATION_TYPES}
    columns = [
        {'key': 'booking_reference', 'label': 'Booking Reference'},
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'customer', 'label': 'Customer'},
        {'key': 'cancellation_date', 'label': 'Cancellation Date'},
        {'key': 'cancellation_type', 'label': 'Cancelled By'},
        {'key': 'cancellation_reason', 'label': 'Cancellation Reason'},
        {'key': 'original_amount', 'label': 'Original Amount (KES)', 'format': 'currency'},
        {'key': 'refund_amount', 'label': 'Refund Amount'},
        {'key': 'refund_status', 'label': 'Refund Status'},
    ]
    return ReportDefinition(
        title='Cancellation Report',
        columns=columns,
        summary=[
            _metric('cancelled_bookings', 'Cancelled bookings', _count(queryset)),
            _metric('customer_cancellations', 'Customer cancellations', parties['CUSTOMER']),
            _metric('provider_cancellations', 'Provider cancellations', parties['PROVIDER']),
            _metric('admin_cancellations', 'Administrator cancellations', parties['ADMIN']),
            _metric('system_cancellations', 'System cancellations', parties['SYSTEM']),
            _metric('refund_tracking', 'Refund information', 'Not tracked in payment records', 'text'),
        ],
        records=queryset,
        serialize=_cancellation_row,
    ), {}


def _valid_date_keys(value):
    if not isinstance(value, list):
        return set()
    keys = set()
    for item in value:
        if not isinstance(item, str):
            continue
        try:
            date.fromisoformat(item)
        except ValueError:
            continue
        keys.add(item)
    return keys


class _AvailabilityRows:
    def __init__(self, start_date, end_date, bookings_by_date, unavailable_dates, settings):
        self.start_date = start_date
        self.end_date = end_date
        self.bookings_by_date = bookings_by_date
        self.unavailable_dates = unavailable_dates
        self.settings = settings

    def __len__(self):
        return (self.end_date - self.start_date).days + 1

    def __iter__(self):
        for offset in range(len(self)):
            yield self._row(offset)

    def __getitem__(self, index):
        if isinstance(index, slice):
            return [self._row(offset) for offset in range(*index.indices(len(self)))]
        if index < 0:
            index += len(self)
        if index < 0 or index >= len(self):
            raise IndexError(index)
        return self._row(index)

    def _row(self, offset):
        day = self.start_date + timedelta(days=offset)
        key = day.isoformat()
        bookings = self.bookings_by_date.get(key, [])
        if any(booking.status in {'APPROVED', 'COMPLETED'} for booking in bookings):
            status = 'Booked'
        elif any(booking.status == 'PENDING' for booking in bookings):
            status = 'Pending booking'
        elif key in self.unavailable_dates:
            status = 'Unavailable'
        else:
            status = 'Available'
        return {
            'date': key,
            'availability_status': status,
            'listing': ', '.join(sorted({_booking_listing(booking) for booking in bookings})),
            'booking_references': ', '.join(_booking_reference(booking) for booking in bookings),
            'booking_status': ', '.join(booking.get_status_display() for booking in bookings),
            'working_hours': (
                f'{self.settings.working_hours_start.strftime("%H:%M")}–'
                f'{self.settings.working_hours_end.strftime("%H:%M")}'
                if self.settings else 'Not configured'
            ),
            'max_guests': self.settings.max_guests if self.settings else '',
        }


def _availability_report(context, window, params):
    settings = ProviderAvailabilitySetting.objects.filter(user=context['user']).first()
    unavailable_dates = set()
    if settings:
        unavailable_dates = _valid_date_keys(settings.unavailable_dates)
        day_statuses = settings.day_statuses if isinstance(settings.day_statuses, dict) else {}
        unavailable_dates.update(
            key for key, value in day_statuses.items()
            if value == 'UNAVAILABLE'
        )

    booking_queryset = _base_bookings(context).filter(
        event_date__gte=window['start_date'],
        event_date__lte=window['end_date'],
        status__in=('PENDING', 'APPROVED', 'COMPLETED'),
    ).order_by('event_date', 'id')
    bookings_by_date = defaultdict(list)
    for booking in booking_queryset:
        bookings_by_date[booking.event_date.isoformat()].append(booking)

    rows = _AvailabilityRows(
        window['start_date'],
        window['end_date'],
        bookings_by_date,
        unavailable_dates,
        settings,
    )
    booked_dates = {
        key for key, bookings in bookings_by_date.items()
        if any(booking.status in {'APPROVED', 'COMPLETED'} for booking in bookings)
    }
    pending_dates = {
        key for key, bookings in bookings_by_date.items()
        if key not in booked_dates and any(booking.status == 'PENDING' for booking in bookings)
    }
    start_key = window['start_date'].isoformat()
    end_key = window['end_date'].isoformat()
    blocked_dates = {
        key for key in unavailable_dates
        if start_key <= key <= end_key and key not in booked_dates and key not in pending_dates
    }
    available_dates = len(rows) - len(booked_dates) - len(pending_dates) - len(blocked_dates)
    columns = [
        {'key': 'date', 'label': 'Date'},
        {'key': 'availability_status', 'label': 'Availability'},
        {'key': 'listing', 'label': 'Listing'},
        {'key': 'booking_references', 'label': 'Booking Reference'},
        {'key': 'booking_status', 'label': 'Booking Status'},
        {'key': 'working_hours', 'label': 'Working Hours'},
        {'key': 'max_guests', 'label': 'Maximum Guests'},
    ]
    return ReportDefinition(
        title='Availability Report',
        columns=columns,
        summary=[
            _metric('available_dates', 'Available dates', available_dates),
            _metric('unavailable_dates', 'Unavailable dates', len(blocked_dates)),
            _metric('booked_dates', 'Booked dates', len(booked_dates)),
            _metric('pending_dates', 'Dates with pending bookings', len(pending_dates)),
            _metric('upcoming_bookings', 'Scheduled bookings in period', booking_queryset.count()),
        ],
        records=rows,
        serialize=lambda record: record,
    ), {}


def _prepare_report(user, params):
    category = (params.get('category') or 'performance').strip().lower()
    if category == 'overview':
        category = 'performance'
    if category not in REPORT_CATEGORIES:
        raise ValidationError({'category': f'Choose one of: {", ".join(sorted(REPORT_CATEGORIES))}.'})
    window = _report_window(params)
    context = _report_context(user, params)
    builders = {
        'performance': _performance_report,
        'listings': _listing_report,
        'bookings': _booking_report,
        'earnings': _earnings_report,
        'payouts': _payout_report,
        'reviews': _review_report,
        'cancellations': _cancellation_report,
        'availability': _availability_report,
    }
    definition, charts = builders[category](context, window, params)
    notes = []
    if category in {'earnings', 'cancellations'}:
        notes.append('Refund amounts and refund statuses are not stored in the current payment records.')
    if category in {'earnings', 'performance'}:
        notes.append('Legacy successful payments without a recorded split use the existing platform commission rate estimate.')
    if category == 'availability':
        notes.append('Availability uses the provider-wide saved calendar; the current model does not store separate listing schedules.')
    if category == 'listings':
        notes.append('Listing views are included only from recorded LISTING_VIEW interactions.')
    return category, window, definition, charts, notes


class ProviderReportsView(APIView):
    permission_classes = [IsAuthenticated, IsProviderReportUser]

    def get(self, request):
        category, window, definition, charts, notes = _prepare_report(request.user, request.query_params)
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
            'charts': charts,
            'notes': notes,
        })


class ProviderReportExportView(APIView):
    permission_classes = [IsAuthenticated, IsProviderReportUser]

    def get(self, request, export_format):
        if export_format not in {'csv', 'pdf'}:
            raise ValidationError({'export_format': 'Choose csv or pdf.'})
        category, window, definition, _, _ = _prepare_report(request.user, request.query_params)
        if export_format == 'csv':
            return _csv_response(category, window, definition)
        return _pdf_response(category, window, definition)
