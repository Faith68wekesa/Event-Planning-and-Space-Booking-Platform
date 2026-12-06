from decimal import Decimal

from django.db.models import Avg, Count, Q, Sum
from django.db.models.functions import Coalesce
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
    _money_string,
    _page_records,
    _pagination_value,
    _pdf_response,
    _report_window,
    _metric,
)
from .models import Booking, Payment, Review


class IsCustomerReportUser(BasePermission):
    message = 'Customer account access is required.'

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.is_active
            and user.role == 'CUSTOMER'
        )


def _choice(params, name, valid_values):
    value = (params.get(name) or '').strip().upper()
    if not value or value == 'ALL':
        return ''
    allowed = set(valid_values)
    if value not in allowed:
        raise ValidationError({name: f'Choose one of: {", ".join(sorted(allowed))}.'})
    return value


def _filter_window(queryset, field, window):
    return queryset.filter(**{
        f'{field}__gte': window['start_datetime'],
        f'{field}__lt': window['end_datetime'],
    })


def _filter_listing_category(queryset, value, prefix=''):
    value = (value or '').strip()
    if not value:
        return queryset
    fields = (
        f'{prefix}venue__category',
        f'{prefix}vendor__vendor_type',
        f'{prefix}venue__vendor__vendor_type',
    )
    conditions = Q()
    for field in fields:
        conditions |= Q(**{f'{field}__icontains': value})
    return queryset.filter(conditions)


def _booking_listing(booking):
    if booking.venue:
        return booking.venue.title
    if booking.vendor:
        return booking.vendor.business_name
    return 'Listing no longer available'


def _booking_provider(booking):
    if booking.venue:
        if booking.venue.vendor:
            return booking.venue.vendor.business_name
        if booking.venue.owner:
            return booking.venue.owner.business_name
    if booking.vendor:
        return booking.vendor.business_name
    return '—'


def _booking_category(booking):
    if booking.venue:
        return booking.venue.category
    if booking.vendor:
        return booking.vendor.vendor_type
    return 'Uncategorized'


def _booking_queryset(user, window, params):
    queryset = _filter_window(
        Booking.objects.filter(customer_id=user.pk).select_related(
            'customer',
            'venue',
            'venue__vendor',
            'venue__owner',
            'vendor',
        ),
        'created_at',
        window,
    )
    status_filter = _choice(
        params,
        'status',
        [value for value, _ in Booking.STATUS_CHOICES],
    )
    if status_filter:
        queryset = queryset.filter(status=status_filter)
    return _filter_listing_category(queryset, params.get('listing_category'))


def _serialize_booking(booking):
    return {
        'id': booking.id,
        'booking_reference': f'#{booking.id}',
        'listing': _booking_listing(booking),
        'provider': _booking_provider(booking),
        'category': _booking_category(booking),
        'event_date': booking.event_date.isoformat(),
        'booking_date': _local_datetime(booking.created_at),
        'amount': _money_string(booking.total_price),
        'status': booking.get_status_display(),
    }


def _build_bookings(user, window, params):
    queryset = _booking_queryset(user, window, params)
    counts = queryset.aggregate(
        total=Count('id'),
        confirmed=Count('id', filter=Q(status='APPROVED')),
        pending=Count('id', filter=Q(status='PENDING')),
        completed=Count('id', filter=Q(status='COMPLETED')),
        cancelled=Count('id', filter=Q(status='CANCELLED')),
        rejected=Count('id', filter=Q(status='REJECTED')),
    )
    return ReportDefinition(
        title='My Booking Report',
        columns=[
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'listing', 'label': 'Venue or Service'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'category', 'label': 'Category'},
            {'key': 'event_date', 'label': 'Event Date', 'format': 'date'},
            {'key': 'booking_date', 'label': 'Booking Date', 'format': 'datetime'},
            {'key': 'amount', 'label': 'Booking Amount (KES)', 'format': 'currency'},
            {'key': 'status', 'label': 'Status'},
        ],
        summary=[
            _metric('total_bookings', 'Total bookings', counts['total']),
            _metric('confirmed_bookings', 'Confirmed bookings', counts['confirmed']),
            _metric('pending_bookings', 'Pending bookings', counts['pending']),
            _metric('completed_bookings', 'Completed bookings', counts['completed']),
            _metric('cancelled_bookings', 'Cancelled bookings', counts['cancelled']),
            _metric('rejected_bookings', 'Rejected bookings', counts['rejected']),
        ],
        records=queryset.order_by('-created_at', '-id'),
        serialize=_serialize_booking,
    ), None


def _customer_payments(user, window, params):
    queryset = Payment.objects.filter(
        booking__customer_id=user.pk,
        is_simulated=False,
    ).annotate(
        report_timestamp=Coalesce('paid_at', 'created_at'),
    ).select_related(
        'booking',
        'booking__venue',
        'booking__venue__vendor',
        'booking__venue__owner',
        'booking__vendor',
    ).filter(
        report_timestamp__gte=window['start_datetime'],
        report_timestamp__lt=window['end_datetime'],
    )
    return _filter_listing_category(
        queryset,
        params.get('listing_category'),
        prefix='booking__',
    )


def _serialize_payment(payment):
    is_paid = payment.status == 'SUCCESS'
    booking = payment.booking
    return {
        'id': payment.id,
        'transaction_reference': payment.mpesa_receipt_number or payment.checkout_request_id,
        'booking_reference': f'#{booking.id}',
        'listing': _booking_listing(booking),
        'provider': _booking_provider(booking),
        'payment_date': _local_datetime(payment.paid_at or payment.created_at),
        'transaction_amount': _money_string(payment.amount),
        'amount_paid': _money_string(payment.amount) if is_paid else '',
        'method': 'M-PESA',
        'status': payment.get_status_display(),
        'refund_tracking': 'Not tracked',
    }


def _build_payments(user, window, params):
    queryset = _customer_payments(user, window, params)
    status_filter = _choice(
        params,
        'status',
        [value for value, _ in Payment.STATUS_CHOICES],
    )
    if status_filter:
        queryset = queryset.filter(status=status_filter)

    method_filter = (params.get('payment_method') or '').strip().upper()
    if method_filter and method_filter not in {'M-PESA', 'MPESA'}:
        raise ValidationError({'payment_method': 'M-PESA is the only supported payment method.'})

    successful = queryset.filter(status='SUCCESS')
    summary = queryset.aggregate(
        total=Count('id'),
        pending=Count('id', filter=Q(status='PENDING')),
        successful=Count('id', filter=Q(status='SUCCESS')),
        failed=Count('id', filter=Q(status='FAILED')),
        cancelled=Count('id', filter=Q(status='CANCELLED')),
    )
    paid_total = successful.aggregate(total=Sum('amount'))['total'] or Decimal('0.00')
    records = queryset
    search = (params.get('search') or '').strip()
    if search:
        search_query = (
            Q(mpesa_receipt_number__icontains=search)
            | Q(checkout_request_id__icontains=search)
            | Q(booking__venue__title__icontains=search)
            | Q(booking__vendor__business_name__icontains=search)
            | Q(booking__venue__vendor__business_name__icontains=search)
            | Q(booking__venue__owner__business_name__icontains=search)
            | Q(booking__event_title__icontains=search)
            | Q(status__icontains=search)
        )
        booking_search = search.lstrip('#')
        if booking_search.isdigit():
            search_query |= Q(booking_id=int(booking_search))
        if search.casefold() in {'mpesa', 'm-pesa', 'm pesa'}:
            search_query |= Q(pk__isnull=False)
        records = records.filter(search_query)

    return ReportDefinition(
        title='My Payment Report',
        columns=[
            {'key': 'transaction_reference', 'label': 'Transaction Reference'},
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'listing', 'label': 'Venue or Service'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'payment_date', 'label': 'Payment Date', 'format': 'datetime'},
            {'key': 'transaction_amount', 'label': 'Transaction Amount (KES)', 'format': 'currency'},
            {'key': 'amount_paid', 'label': 'Amount Paid (KES)', 'format': 'currency'},
            {'key': 'method', 'label': 'Payment Method'},
            {'key': 'status', 'label': 'Status'},
            {'key': 'refund_tracking', 'label': 'Refund Tracking'},
        ],
        summary=[
            _metric('total_transactions', 'Total transactions', summary['total']),
            _metric('successful_payments', 'Successful payments', summary['successful']),
            _metric('successful_amount', 'Successfully paid in period', _money_string(paid_total), 'currency'),
            _metric('pending_payments', 'Pending payments', summary['pending']),
            _metric('failed_payments', 'Failed payments', summary['failed']),
            _metric('cancelled_payments', 'Cancelled payments', summary['cancelled']),
            _metric('refund_tracking', 'Refund information', 'Not tracked in payment records', 'text'),
        ],
        records=records.order_by('-report_timestamp', '-id'),
        serialize=_serialize_payment,
    ), None


def _build_spending(user, window, params):
    queryset = _customer_payments(user, window, params).filter(status='SUCCESS')
    total = queryset.aggregate(
        amount=Sum('amount'),
        count=Count('id'),
    )
    lifetime_payments = Payment.objects.filter(
        booking__customer_id=user.pk,
        is_simulated=False,
        status='SUCCESS',
    )
    lifetime_payments = _filter_listing_category(
        lifetime_payments,
        params.get('listing_category'),
        prefix='booking__',
    )
    lifetime_total = lifetime_payments.aggregate(amount=Sum('amount'))['amount'] or Decimal('0.00')
    month_totals = {}
    year_totals = {}
    category_totals = {}

    for payment in queryset.iterator(chunk_size=1000):
        timestamp = payment.paid_at or payment.created_at
        if timezone.is_naive(timestamp):
            timestamp = timezone.make_aware(timestamp, REPORT_TIME_ZONE)
        local_timestamp = timezone.localtime(timestamp, REPORT_TIME_ZONE)
        month_key = local_timestamp.strftime('%Y-%m')
        year_key = local_timestamp.strftime('%Y')
        month = month_totals.setdefault(month_key, {
            'label': local_timestamp.strftime('%B %Y'),
            'amount': Decimal('0.00'),
            'transactions': 0,
        })
        year = year_totals.setdefault(year_key, {
            'label': year_key,
            'amount': Decimal('0.00'),
            'transactions': 0,
        })
        category_name = _booking_category(payment.booking)
        category = category_totals.setdefault(category_name, {
            'label': category_name,
            'amount': Decimal('0.00'),
            'transactions': 0,
        })
        for bucket in (month, year, category):
            bucket['amount'] += payment.amount
            bucket['transactions'] += 1

    charts = {
        'monthly_spending': [
            {
                **month_totals[key],
                'period': key,
                'amount': _money_string(month_totals[key]['amount']),
            }
            for key in sorted(month_totals)
        ],
        'yearly_spending': [
            {
                **year_totals[key],
                'period': key,
                'amount': _money_string(year_totals[key]['amount']),
            }
            for key in sorted(year_totals)
        ],
        'category_spending': [
            {
                **value,
                'amount': _money_string(value['amount']),
            }
            for value in sorted(category_totals.values(), key=lambda item: (-item['amount'], item['label']))
        ],
    }

    definition = ReportDefinition(
        title='My Spending Report',
        columns=[
            {'key': 'transaction_reference', 'label': 'Transaction Reference'},
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'listing', 'label': 'Venue or Service'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'category', 'label': 'Category'},
            {'key': 'payment_date', 'label': 'Payment Date', 'format': 'datetime'},
            {'key': 'amount', 'label': 'Amount Paid (KES)', 'format': 'currency'},
        ],
        summary=[
            _metric(
                'lifetime_total_paid',
                'Total successfully paid (all time)',
                _money_string(lifetime_total),
                'currency',
            ),
            _metric(
                'total_paid',
                'Successfully paid in selected period',
                _money_string(total['amount']),
                'currency',
            ),
            _metric('successful_transactions', 'Successful transactions', total['count']),
            _metric('refund_tracking', 'Refund information', 'Not tracked in payment records', 'text'),
        ],
        records=queryset.order_by('-report_timestamp', '-id'),
        serialize=lambda payment: {
            'transaction_reference': payment.mpesa_receipt_number or payment.checkout_request_id,
            'booking_reference': f'#{payment.booking_id}',
            'listing': _booking_listing(payment.booking),
            'provider': _booking_provider(payment.booking),
            'category': _booking_category(payment.booking),
            'payment_date': _local_datetime(payment.paid_at or payment.created_at),
            'amount': _money_string(payment.amount),
        },
    )
    return definition, charts


def _build_reviews(user, window, params):
    queryset = _filter_window(
        Review.objects.filter(user_id=user.pk).select_related(
            'booking',
            'venue',
            'venue__vendor',
            'venue__owner',
            'vendor',
        ),
        'created_at',
        window,
    )
    rating_filter = _choice(params, 'rating', ['1', '2', '3', '4', '5'])
    if rating_filter:
        queryset = queryset.filter(rating=int(rating_filter))
    queryset = _filter_listing_category(queryset, params.get('listing_category'))
    summary = queryset.aggregate(
        total=Count('id'),
        average=Avg('rating'),
    )

    def serialize(review):
        listing = review.venue.title if review.venue else (
            review.vendor.business_name if review.vendor else 'Listing no longer available'
        )
        if review.venue and review.venue.vendor:
            provider = review.venue.vendor.business_name
        elif review.venue and review.venue.owner:
            provider = review.venue.owner.business_name
        elif review.vendor:
            provider = review.vendor.business_name
        else:
            provider = '—'
        return {
            'id': review.id,
            'listing': listing,
            'provider': provider,
            'rating': review.rating,
            'comment': review.comment,
            'review_date': _local_datetime(review.created_at),
        }

    return ReportDefinition(
        title='My Reviews and Ratings Report',
        columns=[
            {'key': 'id', 'label': 'Review ID'},
            {'key': 'listing', 'label': 'Venue or Service Reviewed'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'rating', 'label': 'Rating', 'format': 'rating'},
            {'key': 'comment', 'label': 'Review Comment'},
            {'key': 'review_date', 'label': 'Review Date', 'format': 'datetime'},
        ],
        summary=[
            _metric('total_reviews', 'Reviews submitted', summary['total']),
            _metric('average_rating', 'Average rating given', round(summary['average'] or 0, 2), 'rating'),
        ],
        records=queryset.order_by('-created_at', '-id'),
        serialize=serialize,
    ), None


def _build_cancellations(user, window, params):
    queryset = _filter_window(
        Booking.objects.filter(
            customer_id=user.pk,
            status='CANCELLED',
            cancelled_at__isnull=False,
        ).select_related(
            'venue',
            'venue__vendor',
            'venue__owner',
            'vendor',
        ),
        'cancelled_at',
        window,
    )
    queryset = _filter_listing_category(queryset, params.get('listing_category'))
    summary = queryset.aggregate(
        total=Count('id'),
        original_amount=Sum('total_price'),
    )

    def serialize(booking):
        return {
            'booking_reference': f'#{booking.id}',
            'listing': _booking_listing(booking),
            'provider': _booking_provider(booking),
            'cancellation_date': _local_datetime(booking.cancelled_at),
            'cancellation_reason': booking.cancellation_reason or 'Not recorded',
            'original_amount': _money_string(booking.total_price),
            'refund_tracking': 'Not tracked',
        }

    return ReportDefinition(
        title='My Cancellation Report',
        columns=[
            {'key': 'booking_reference', 'label': 'Booking Reference'},
            {'key': 'listing', 'label': 'Venue or Service'},
            {'key': 'provider', 'label': 'Provider'},
            {'key': 'cancellation_date', 'label': 'Cancellation Date', 'format': 'datetime'},
            {'key': 'cancellation_reason', 'label': 'Cancellation Reason'},
            {'key': 'original_amount', 'label': 'Original Booking Amount (KES)', 'format': 'currency'},
            {'key': 'refund_tracking', 'label': 'Refund Tracking'},
        ],
        summary=[
            _metric('cancelled_bookings', 'Cancelled bookings', summary['total']),
            _metric(
                'original_booking_amount',
                'Original booking amount',
                _money_string(summary['original_amount']),
                'currency',
            ),
            _metric('refund_tracking', 'Refund information', 'Not tracked in payment records', 'text'),
        ],
        records=queryset.order_by('-cancelled_at', '-id'),
        serialize=serialize,
    ), None


CUSTOMER_REPORT_BUILDERS = {
    'bookings': _build_bookings,
    'spending': _build_spending,
    'payments': _build_payments,
    'reviews': _build_reviews,
    'cancellations': _build_cancellations,
}


def _prepare_customer_report(user, params):
    category = (params.get('category') or 'bookings').strip().lower()
    builder = CUSTOMER_REPORT_BUILDERS.get(category)
    if not builder:
        raise ValidationError({
            'category': f'Choose one of: {", ".join(CUSTOMER_REPORT_BUILDERS.keys())}.'
        })
    window = _report_window(params)
    definition, charts = builder(user, window, params)
    return category, window, definition, charts


def _export_definition(definition, charts):
    if not charts:
        return definition
    chart_metrics = []
    for chart_key, title in (
        ('monthly_spending', 'Monthly spending'),
        ('yearly_spending', 'Yearly spending'),
        ('category_spending', 'Spending by category'),
    ):
        for item in charts[chart_key]:
            chart_metrics.append(_metric(
                f'{chart_key}_{item["period"] if "period" in item else item["label"]}',
                f'{title}: {item["label"]}',
                item['amount'],
                'currency',
            ))
    return ReportDefinition(
        title=definition.title,
        columns=definition.columns,
        summary=[*definition.summary, *chart_metrics],
        records=definition.records,
        serialize=definition.serialize,
    )


class CustomerReportsView(APIView):
    permission_classes = [IsAuthenticated, IsCustomerReportUser]

    def get(self, request):
        category, window, definition, charts = _prepare_customer_report(
            request.user,
            request.query_params,
        )
        page = _pagination_value(request.query_params, 'page', 1)
        page_size = _pagination_value(request.query_params, 'page_size', 25, 100)
        total = _count(definition.records)
        total_pages = max(1, (total + page_size - 1) // page_size)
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
        })


class CustomerReportExportView(APIView):
    permission_classes = [IsAuthenticated, IsCustomerReportUser]

    def get(self, request, export_format):
        category, window, definition, charts = _prepare_customer_report(
            request.user,
            request.query_params,
        )
        export_definition = _export_definition(definition, charts)
        if export_format == 'csv':
            return _csv_response(category, window, export_definition)
        if export_format == 'pdf':
            return _pdf_response(category, window, export_definition)
        raise ValidationError({'format': 'Choose csv or pdf.'})
