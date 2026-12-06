from rest_framework import serializers
# pyrefly: ignore[missing-import]
from .models import (
    User, VendorProfile, VenueOwnerProfile, Venue, Booking, Review, Message, Event, EventPlannedListing, EventService,
    PortfolioImage, Notification, CustomerReminderPreference, VerificationDocument, UserInteraction, Recommendation, FraudAlert, ProviderAvailabilitySetting,
    Payment,
)
from .location_utils import is_nyeri_county_location


class ProviderAvailabilitySettingSerializer(serializers.ModelSerializer):
    max_guests = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = ProviderAvailabilitySetting
        fields = [
            'id', 'user', 'max_guests', 'working_hours_start',
            'working_hours_end', 'buffer_time_minutes',
            'unavailable_dates', 'day_statuses',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'created_at', 'updated_at']


class UserSerializer(serializers.ModelSerializer):
    is_provider = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'first_name', 'last_name', 'role',
            'phone_number', 'avatar_url', 'bio', 'is_customer', 'is_vendor',
            'is_venue_owner', 'is_provider', 'is_active', 'is_staff', 'is_superuser', 'date_joined'
        ]


class VenueOwnerProfileSerializer(serializers.ModelSerializer):
    user_details = UserSerializer(source='user', read_only=True)

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        is_admin = bool(
            user
            and user.is_authenticated
            and (
                getattr(user, 'role', '') == 'ADMIN'
                or getattr(user, 'is_staff', False)
                or getattr(user, 'is_superuser', False)
            )
        )
        fields['user'].read_only = True
        if not is_admin:
            fields['verification_status'].read_only = True
            fields['is_verified'].read_only = True
        return fields

    class Meta:
        model = VenueOwnerProfile
        fields = [
            'id', 'user', 'user_details', 'business_name', 'business_type',
            'contact_email', 'contact_phone', 'location', 'address',
            'description', 'years_in_business', 'website_url', 'logo_url',
            'verification_status', 'is_verified', 'created_at'
        ]
        read_only_fields = ['user']


class VendorProfileSerializer(serializers.ModelSerializer):
    user_details = UserSerializer(source='user', read_only=True)
    vendor_type_display = serializers.CharField(source='vendor_type', read_only=True)
    starting_price = serializers.DecimalField(max_digits=10, decimal_places=2, required=False)

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        is_admin = bool(
            user
            and user.is_authenticated
            and (
                getattr(user, 'role', '') == 'ADMIN'
                or getattr(user, 'is_staff', False)
                or getattr(user, 'is_superuser', False)
            )
        )
        fields['user'].read_only = True
        if not is_admin:
            fields['verification_status'].read_only = True
            fields['is_verified'].read_only = True
        return fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        try:
            sp = float(data.get('starting_price') or 0)
        except (ValueError, TypeError):
            sp = 0.0

        if sp <= 0:
            from django.db.models import Min
            min_p = instance.venues.filter(price_per_day__gt=0).aggregate(min_p=Min('price_per_day'))['min_p']
            if min_p is not None:
                data['starting_price'] = float(min_p)
            else:
                data['starting_price'] = sp
        else:
            data['starting_price'] = sp

        if not data.get('portfolio_images') or len(data['portfolio_images']) == 0:
            venue_imgs = [v.image_url for v in instance.venues.all() if v.image_url]
            if venue_imgs:
                data['portfolio_images'] = venue_imgs
        if not data.get('logo_url') and data.get('portfolio_images') and len(data['portfolio_images']) > 0:
            data['logo_url'] = data['portfolio_images'][0]

        return data

    class Meta:
        model = VendorProfile
        fields = [
            'id', 'user', 'user_details', 'business_name', 'vendor_type',
            'vendor_type_display', 'description', 'location', 'address',
            'starting_price', 'contact_email', 'contact_phone',
            'years_in_business', 'website_url', 'logo_url',
            'verification_status', 'is_verified', 'portfolio_images',
            'rating', 'review_count', 'created_at'
        ]


class VenueSerializer(serializers.ModelSerializer):
    vendor_name = serializers.ReadOnlyField(source='vendor.business_name')
    owner_name = serializers.ReadOnlyField(source='owner.business_name')
    category = serializers.CharField(max_length=100)
    category_display = serializers.SerializerMethodField()
    owner_user_id = serializers.SerializerMethodField()
    provider_account_approved = serializers.SerializerMethodField()
    portfolio = serializers.SerializerMethodField()

    def get_category_display(self, obj):
        return dict(Venue.CATEGORY_CHOICES).get(obj.category, obj.category)

    def get_owner_user_id(self, obj):
        if obj.owner and obj.owner.user_id:
            return obj.owner.user_id
        if obj.vendor and obj.vendor.user_id:
            return obj.vendor.user_id
        return None

    def get_provider_account_approved(self, obj):
        return obj.has_approved_business_account

    def get_portfolio(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        is_admin = bool(
            user
            and user.is_authenticated
            and (
                getattr(user, 'role', '') == 'ADMIN'
                or getattr(user, 'is_staff', False)
                or getattr(user, 'is_superuser', False)
            )
        )
        if not obj.is_publicly_visible and not is_admin:
            owns_listing = bool(
                user
                and user.is_authenticated
                and (
                    (obj.owner and obj.owner.user_id == user.id)
                    or (obj.vendor and obj.vendor.user_id == user.id)
                )
            )
            if not owns_listing:
                return []
        return PortfolioImageSerializer(obj.portfolio.all(), many=True, context=self.context).data

    def validate(self, attrs):
        listing_type = attrs.get(
            'listing_type',
            self.instance.listing_type if self.instance
            else Venue._meta.get_field('listing_type').get_default()
        )
        category = attrs.get('category', self.instance.category if self.instance else None)
        capacity = attrs.get('capacity', self.instance.capacity if self.instance else None)
        location = attrs.get(
            'location',
            self.instance.location if self.instance else None,
        )

        if not is_nyeri_county_location(location):
            raise serializers.ValidationError({
                'location': 'Venues and services must be located in Nyeri County.'
            })

        service_categories = {'PHOTOGRAPHY', 'CATERING', 'DECORATION', 'ENTERTAINMENT', 'PLANNING', 'SOUND'}
        venue_categories = {'WEDDING', 'CONFERENCE', 'BIRTHDAY', 'OUTDOOR', 'PARTY', 'EXHIBITION'}

        if listing_type == 'SERVICE' and category in venue_categories:
            raise serializers.ValidationError({'category': 'Select a valid service category.'})
        if listing_type == 'VENUE' and category in service_categories:
            raise serializers.ValidationError({'category': 'Select a valid venue category.'})
        if capacity is None:
            message = (
                'Venue capacity is required.'
                if listing_type == 'VENUE'
                else 'Maximum guests supported is required.'
            )
            raise serializers.ValidationError({'capacity': message})
        if capacity < 0:
            raise serializers.ValidationError({'capacity': 'Capacity cannot be negative.'})
        if listing_type == 'VENUE' and capacity == 0:
            raise serializers.ValidationError({'capacity': 'Venue capacity must be greater than zero.'})
        if listing_type == 'SERVICE' and capacity == 0:
            raise serializers.ValidationError({'capacity': 'Maximum guests supported must be greater than zero.'})
        return attrs

    def to_internal_value(self, data):
        if hasattr(data, 'copy'):
            data = data.copy()
        elif isinstance(data, dict):
            data = dict(data)
        if isinstance(data, dict) and 'image_url' in data and data['image_url']:
            data['image_url'] = Venue.clean_image_url(data['image_url'])
        return super().to_internal_value(data)

    class Meta:
        model = Venue
        fields = [
            'id', 'vendor', 'vendor_name', 'owner', 'owner_name', 'owner_user_id',
            'provider_account_approved', 'listing_type', 'title', 'description', 'category',
            'category_display', 'location', 'address', 'capacity', 'price_per_day',
            'portfolio',
            'price_per_hour', 'amenities', 'image_url', 'is_verified', 'approval_status', 'rejection_reason',
            'cancellation_policy', 'is_available', 'rating', 'review_count', 'created_at', 'updated_at'
        ]
        read_only_fields = [
            'vendor', 'owner', 'is_verified', 'approval_status', 'rejection_reason',
            'rating', 'review_count', 'created_at', 'updated_at',
        ]


class PortfolioImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = PortfolioImage
        fields = ['id', 'venue', 'image_url', 'caption', 'display_order', 'created_at']
        read_only_fields = ['id', 'created_at']


class ReviewSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    target_name = serializers.SerializerMethodField()

    def get_user_name(self, obj):
        if obj.user.first_name:
            return f"{obj.user.first_name} {obj.user.last_name or ''}".strip()
        return obj.user.username

    def get_target_name(self, obj):
        if obj.venue:
            return obj.venue.title
        if obj.vendor:
            return obj.vendor.business_name
        return "Service"

    class Meta:
        model = Review
        fields = [
            'id', 'user', 'user_name', 'booking', 'venue', 'vendor',
            'target_name', 'rating', 'comment', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'created_at', 'updated_at']

    def validate_rating(self, value):
        if value < 1 or value > 5:
            raise serializers.ValidationError("Rating must be between 1 and 5 stars.")
        return value


class BookingSerializer(serializers.ModelSerializer):
    guest_count = serializers.IntegerField(min_value=1)
    customer_name = serializers.ReadOnlyField(source='customer.username')
    customer_full_name = serializers.SerializerMethodField()
    customer_email = serializers.ReadOnlyField(source='customer.email')
    customer_phone = serializers.ReadOnlyField(source='customer.phone_number')
    venue_details = VenueSerializer(source='venue', read_only=True)
    vendor_details = VendorProfileSerializer(source='vendor', read_only=True)
    provider_user_id = serializers.SerializerMethodField()
    payment_breakdown = serializers.SerializerMethodField()
    simulated_payment = serializers.SerializerMethodField()
    has_reviewed = serializers.SerializerMethodField()
    review = ReviewSerializer(read_only=True)

    def get_customer_full_name(self, obj):
        return ' '.join(
            part for part in (obj.customer.first_name, obj.customer.last_name) if part
        )

    def get_provider_user_id(self, obj):
        if obj.venue:
            if obj.venue.owner and obj.venue.owner.user_id:
                return obj.venue.owner.user_id
            if obj.venue.vendor and obj.venue.vendor.user_id:
                return obj.venue.vendor.user_id
        if obj.vendor and obj.vendor.user_id:
            return obj.vendor.user_id
        return None

    def get_has_reviewed(self, obj):
        return hasattr(obj, 'review') and obj.review is not None

    def get_payment_breakdown(self, obj):
        commissioned_payments = getattr(obj, 'commissioned_payments', None)
        if commissioned_payments is not None:
            payment = commissioned_payments[0] if commissioned_payments else None
        else:
            payment = obj.payments.filter(
                status='SUCCESS',
                is_simulated=False,
                commission_amount__isnull=False,
            ).order_by('-paid_at', '-created_at').first()
        if not payment:
            return None

        return {
            'payment_id': payment.id,
            'customer_paid': payment.amount,
            'commission_amount': payment.commission_amount,
            'provider_payout_amount': payment.provider_payout_amount,
            'payout_status': payment.payout_status,
            'payout_reference': payment.payout_reference,
            'paid_at': payment.paid_at,
            'paid_out_at': payment.paid_out_at,
            'payout_error': payment.payout_error,
            'payout_retryable': payment.payout_retryable,
            'manual_reconciliation_required': payment.manual_reconciliation_required,
        }

    def get_simulated_payment(self, obj):
        simulated_payments = getattr(obj, 'simulated_payments', None)
        if simulated_payments is not None:
            payment = simulated_payments[0] if simulated_payments else None
        else:
            payment = obj.payments.filter(
                status='SUCCESS',
                is_simulated=True,
            ).order_by('-created_at').first()
        if not payment:
            return None

        from core.services.payouts import calculate_payment_split

        commission_estimate, provider_net_estimate = calculate_payment_split(payment.amount)
        return {
            'payment_id': payment.id,
            'customer_paid': payment.amount,
            'commission_estimate': commission_estimate,
            'provider_net_estimate': provider_net_estimate,
            'receipt_number': payment.mpesa_receipt_number,
            'created_at': payment.created_at,
        }

    class Meta:
        model = Booking
        fields = [
            'id', 'customer', 'customer_name', 'customer_full_name', 'customer_email',
            'customer_phone', 'venue', 'venue_details',
            'vendor', 'vendor_details', 'provider_user_id', 'event_title', 'event_type', 'event_date',
            'end_date', 'guest_count', 'total_price', 'status', 'notes',
            'rejection_reason', 'cancelled_at', 'cancelled_by', 'cancellation_reason',
            'payment_breakdown', 'simulated_payment', 'has_reviewed', 'review',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['total_price']

    def validate(self, attrs):
        from core.services.booking_validator import BookingCapacityValidator
        from rest_framework.exceptions import ValidationError
        from decimal import Decimal

        request = self.context.get('request')
        if request and hasattr(request, 'user') and request.user and request.user.is_authenticated:
            attrs['customer'] = request.user

        customer = attrs.get('customer') or (self.instance.customer if self.instance else None)
        event_date = attrs.get('event_date') or (self.instance.event_date if self.instance else None)
        guest_count = attrs.get('guest_count') if 'guest_count' in attrs else (self.instance.guest_count if self.instance else 0)
        event_type = attrs.get('event_type') or (self.instance.event_type if self.instance else None)
        notes = attrs.get('notes') if 'notes' in attrs else (self.instance.notes if self.instance else None)

        is_partial = getattr(self, 'partial', False)
        if 'venue' in attrs:
            final_venue = attrs['venue']
        elif is_partial and self.instance:
            final_venue = self.instance.venue
        else:
            final_venue = None

        if 'vendor' in attrs:
            final_vendor = attrs['vendor']
        elif is_partial and self.instance:
            final_vendor = self.instance.vendor
        else:
            final_vendor = None

        BookingCapacityValidator.validate_listing_eligibility(venue=final_venue, vendor=final_vendor)

        if event_date and guest_count is not None:
            BookingCapacityValidator.validate_booking(
                customer=customer,
                event_date=event_date,
                guest_count=guest_count,
                venue=final_venue,
                vendor=final_vendor,
                event_type=event_type,
                notes=notes,
                exclude_booking_id=self.instance.id if self.instance else None
            )

        if final_venue:
            attrs['total_price'] = Decimal(str(final_venue.price_per_day))
        elif final_vendor:
            attrs['total_price'] = Decimal(str(final_vendor.starting_price))

        return attrs


class MessageSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    sender_avatar = serializers.SerializerMethodField()
    recipient_name = serializers.SerializerMethodField()
    recipient_avatar = serializers.SerializerMethodField()
    venue_title = serializers.ReadOnlyField(source='venue.title')
    vendor_name = serializers.ReadOnlyField(source='vendor.business_name')
    event_title = serializers.ReadOnlyField(source='booking.event_title')

    def get_sender_name(self, obj):
        if obj.sender.first_name:
            return f"{obj.sender.first_name} {obj.sender.last_name or ''}".strip()
        return obj.sender.username

    def get_sender_avatar(self, obj):
        return getattr(obj.sender, 'avatar_url', None)

    def get_recipient_name(self, obj):
        if obj.recipient.first_name:
            return f"{obj.recipient.first_name} {obj.recipient.last_name or ''}".strip()
        return obj.recipient.username

    def get_recipient_avatar(self, obj):
        return getattr(obj.recipient, 'avatar_url', None)

    class Meta:
        model = Message
        fields = [
            'id', 'sender', 'sender_name', 'sender_avatar',
            'recipient', 'recipient_name', 'recipient_avatar',
            'booking', 'event_title', 'venue', 'venue_title', 'vendor', 'vendor_name',
            'content', 'is_read', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']


class EventServiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = EventService
        fields = [
            'id', 'event', 'name', 'category', 'notes',
            'estimated_cost', 'is_completed', 'due_date', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_name(self, value):
        if not value or not str(value).strip():
            raise serializers.ValidationError("Service name is required and cannot be blank.")
        return str(value).strip()


class EventPlannedListingSerializer(serializers.ModelSerializer):
    listing_details = VenueSerializer(source='listing', read_only=True)

    class Meta:
        model = EventPlannedListing
        fields = ['id', 'event', 'listing', 'listing_details', 'created_at']
        read_only_fields = ['id', 'created_at']


class EventSerializer(serializers.ModelSerializer):
    owner_name = serializers.SerializerMethodField()
    services = EventServiceSerializer(many=True, read_only=True)
    planned_listings = EventPlannedListingSerializer(many=True, read_only=True)

    def get_owner_name(self, obj):
        if obj.owner:
            full = f"{obj.owner.first_name} {obj.owner.last_name or ''}".strip()
            return full if full else obj.owner.username
        return ''

    def validate_name(self, value):
        if not value or not str(value).strip():
            raise serializers.ValidationError("Event name is required and cannot be blank.")
        return str(value).strip()

    def validate_event_type(self, value):
        if not value or not str(value).strip():
            raise serializers.ValidationError("Event type is required and cannot be blank.")
        return str(value).strip()

    def validate_location(self, value):
        if not value or not str(value).strip():
            raise serializers.ValidationError("Location is required and cannot be blank.")
        return str(value).strip()

    def validate_expected_guest_count(self, value):
        if value is not None and value < 0:
            raise serializers.ValidationError("Expected guest count cannot be negative.")
        return value or 0

    def validate_budget(self, value):
        if value is not None and value < 0:
            raise serializers.ValidationError("Budget cannot be negative.")
        return value or 0

    def validate(self, attrs):
        start_time = attrs.get('start_time')
        end_time = attrs.get('end_time')
        if start_time and end_time and end_time < start_time:
            raise serializers.ValidationError({"end_time": "End time cannot be earlier than start time."})
        return attrs

    class Meta:
        model = Event
        fields = [
            'id', 'owner', 'owner_name', 'name', 'event_type', 'date',
            'start_time', 'end_time', 'location', 'expected_guest_count',
            'budget', 'description', 'status', 'image_url', 'services',
            'planned_listings', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'owner', 'created_at', 'updated_at']


class NotificationSerializer(serializers.ModelSerializer):
    event_name = serializers.CharField(source='event.name', read_only=True)
    task_name = serializers.CharField(source='task.name', read_only=True)
    message_sender_id = serializers.SerializerMethodField()

    def get_message_sender_id(self, obj):
        return obj.source_message.sender_id if obj.source_message_id else None

    class Meta:
        model = Notification
        fields = [
            'id', 'user', 'event', 'event_name', 'task', 'task_name',
            'booking', 'source_message', 'message_sender_id',
            'title', 'message', 'target_tab', 'notification_type', 'is_read', 'created_at'
        ]
        read_only_fields = [
            'id', 'user', 'event', 'task', 'booking', 'source_message',
            'target_tab', 'created_at',
        ]


class CustomerReminderPreferenceSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomerReminderPreference
        fields = [
            'id', 'user', 'in_app_enabled', 'email_enabled',
            'remind_7_days', 'remind_1_day', 'remind_due_today', 'remind_overdue', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'updated_at']


class VerificationDocumentSerializer(serializers.ModelSerializer):
    document_type_display = serializers.CharField(source='get_document_type_display', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    user_name = serializers.SerializerMethodField()
    business_name = serializers.SerializerMethodField()
    listing_title = serializers.CharField(source='listing.title', read_only=True)
    is_currently_valid = serializers.BooleanField(read_only=True)

    def get_user_name(self, obj):
        if obj.user:
            return f"{obj.user.first_name} {obj.user.last_name or ''}".strip() or obj.user.username
        return ''

    def get_business_name(self, obj):
        if obj.venue_owner and obj.venue_owner.business_name:
            return obj.venue_owner.business_name
        if obj.vendor and obj.vendor.business_name:
            return obj.vendor.business_name
        return ''

    class Meta:
        model = VerificationDocument
        fields = [
            'id', 'user', 'user_name', 'vendor', 'venue_owner', 'listing',
            'listing_title', 'business_name',
            'document_type', 'document_type_display', 'title',
            'file', 'file_name', 'file_size', 'file_extension',
            'status', 'status_display', 'is_currently_valid',
            'rejection_reason', 'admin_notes', 'reviewed_by', 'reviewed_at',
            'expiry_date', 'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'user', 'vendor', 'venue_owner', 'listing',
            'file_name', 'file_size', 'file_extension',
            'status', 'status_display', 'is_currently_valid',
            'rejection_reason', 'admin_notes',
            'reviewed_by', 'reviewed_at',
            'created_at', 'updated_at'
        ]

    def validate_file(self, value):
        if not value:
            raise serializers.ValidationError("A valid file must be uploaded.")
        max_size = 10 * 1024 * 1024
        if value.size > max_size:
            raise serializers.ValidationError(f"File size exceeds 10MB limit. Uploaded file is {round(value.size / (1024 * 1024), 2)}MB.")
        allowed_extensions = ['pdf', 'jpg', 'jpeg', 'png']
        filename = value.name.lower() if hasattr(value, 'name') else ''
        ext = filename.split('.')[-1] if '.' in filename else ''
        if ext not in allowed_extensions:
            raise serializers.ValidationError(f"Unsupported file format '.{ext}'. Allowed formats: PDF, JPG, JPEG, PNG.")
        dangerous = ['exe', 'bat', 'sh', 'py', 'js', 'php', 'html', 'cmd']
        if ext in dangerous:
            raise serializers.ValidationError("Executable or script files are strictly prohibited.")
        return value


class UserInteractionSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserInteraction
        fields = [
            'id', 'event_type', 'user', 'session_id', 'client_event_id', 'listing_type',
            'venue', 'vendor', 'category', 'search_query', 'location_filter',
            'source', 'metadata', 'timestamp'
        ]
        read_only_fields = ['id', 'user', 'client_event_id', 'timestamp']

    def validate_search_query(self, value):
        if value:
            cleaned = value.strip()[:200]
            return cleaned
        return value


class RecommendationSerializer(serializers.ModelSerializer):
    venue_details = VenueSerializer(source='venue', read_only=True)
    vendor_details = VendorProfileSerializer(source='vendor', read_only=True)
    match_percentage = serializers.SerializerMethodField()

    class Meta:
        model = Recommendation
        fields = [
            'id', 'customer', 'venue', 'vendor', 'venue_details', 'vendor_details',
            'recommendation_type', 'match_score', 'match_percentage',
            'is_cold_start', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'customer', 'created_at', 'updated_at']

    def get_match_percentage(self, obj):
        return round((obj.match_score or 0.0) * 100, 1)


class FraudAlertSerializer(serializers.ModelSerializer):
    booking_details = BookingSerializer(source='booking', read_only=True)
    customer_username = serializers.CharField(source='booking.customer.username', read_only=True)
    customer_email = serializers.CharField(source='booking.customer.email', read_only=True)
    reviewed_by_username = serializers.CharField(source='reviewed_by.username', read_only=True, default=None)

    class Meta:
        model = FraudAlert
        fields = [
            'id', 'booking', 'booking_details', 'customer_username', 'customer_email',
            'risk_score', 'is_anomaly', 'detection_method', 'reason',
            'status', 'reviewed_by', 'reviewed_by_username', 'admin_notes',
            'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'booking', 'risk_score', 'is_anomaly', 'detection_method',
            'reason', 'created_at', 'updated_at'
        ]


# ================= NEW — M-PESA =================
class PaymentSerializer(serializers.ModelSerializer):
    """Returns camelCase JSON to match the React frontend's PaymentRecord interface."""
    checkoutRequestId = serializers.CharField(source='checkout_request_id', read_only=True)
    merchantRequestId = serializers.CharField(source='merchant_request_id', read_only=True)
    bookingId = serializers.IntegerField(source='booking_id', read_only=True)
    customerPhone = serializers.CharField(source='customer_phone', read_only=True)
    accountReference = serializers.CharField(source='account_reference', read_only=True)
    isSimulated = serializers.BooleanField(source='is_simulated', read_only=True)
    resultCode = serializers.IntegerField(source='result_code', read_only=True)
    resultDesc = serializers.CharField(source='result_desc', read_only=True)
    mpesaReceiptNumber = serializers.CharField(source='mpesa_receipt_number', read_only=True)
    transactionDate = serializers.CharField(source='transaction_date', read_only=True)
    commissionAmount = serializers.DecimalField(source='commission_amount', max_digits=10, decimal_places=2, read_only=True, allow_null=True)
    providerPayoutAmount = serializers.DecimalField(source='provider_payout_amount', max_digits=10, decimal_places=2, read_only=True, allow_null=True)
    payoutStatus = serializers.CharField(source='payout_status', read_only=True)
    payoutReference = serializers.CharField(source='payout_reference', read_only=True)
    payoutError = serializers.CharField(source='payout_error', read_only=True)
    payoutRetryable = serializers.BooleanField(source='payout_retryable', read_only=True)
    manualReconciliationRequired = serializers.BooleanField(source='manual_reconciliation_required', read_only=True)
    paidAt = serializers.DateTimeField(source='paid_at', read_only=True, allow_null=True)
    paidOutAt = serializers.DateTimeField(source='paid_out_at', read_only=True, allow_null=True)
    createdAt = serializers.DateTimeField(source='created_at', read_only=True)
    updatedAt = serializers.DateTimeField(source='updated_at', read_only=True)

    class Meta:
        model = Payment
        fields = [
            'checkoutRequestId', 'merchantRequestId', 'bookingId',
            'customerPhone', 'amount', 'accountReference', 'status', 'isSimulated',
            'resultCode', 'resultDesc', 'mpesaReceiptNumber', 'transactionDate',
            'commissionAmount', 'providerPayoutAmount', 'payoutStatus',
            'payoutReference', 'payoutError', 'payoutRetryable',
            'manualReconciliationRequired', 'paidAt', 'paidOutAt',
            'createdAt', 'updatedAt',
        ]