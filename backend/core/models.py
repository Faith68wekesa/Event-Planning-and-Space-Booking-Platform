from django.db import models
from django.contrib.auth.models import AbstractUser
from django.core.validators import MinValueValidator, MaxValueValidator


class User(AbstractUser):
    ROLE_CHOICES = [
        ('CUSTOMER', 'Customer'),
        ('PROVIDER', 'Business Provider'),
        ('VENDOR', 'Vendor / Service Provider'),
        ('VENUE_OWNER', 'Venue Owner'),
        ('ADMIN', 'Administrator'),
    ]
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='CUSTOMER')
    is_customer = models.BooleanField(default=True)
    is_vendor = models.BooleanField(default=False)
    is_venue_owner = models.BooleanField(default=False)

    @property
    def is_provider(self):
        return self.role in {'PROVIDER', 'VENDOR', 'VENUE_OWNER'}
    phone_number = models.CharField(max_length=20, blank=True, null=True)
    avatar_url = models.URLField(max_length=500, blank=True, null=True)
    bio = models.TextField(blank=True, null=True)

    def __str__(self):
        return f"{self.username} ({self.get_role_display()})"


class VenueOwnerProfile(models.Model):
    VERIFICATION_STATUS_CHOICES = [
        ('PENDING', 'Pending Verification'),
        ('APPROVED', 'Approved'),
        ('REJECTED', 'Rejected'),
    ]
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='venue_owner_profile')
    business_name = models.CharField(max_length=150)
    business_type = models.CharField(max_length=100, default='Event Venue', blank=True)
    contact_email = models.EmailField(blank=True, null=True)
    contact_phone = models.CharField(max_length=20, blank=True, null=True)
    location = models.CharField(max_length=100, blank=True, null=True)
    address = models.CharField(max_length=255, blank=True, null=True)
    description = models.TextField(blank=True, null=True)
    years_in_business = models.IntegerField(null=True, blank=True)
    website_url = models.URLField(max_length=500, blank=True, null=True)
    logo_url = models.URLField(max_length=500, blank=True, null=True)
    verification_status = models.CharField(max_length=20, choices=VERIFICATION_STATUS_CHOICES, default='PENDING')
    is_verified = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.business_name} ({self.user.username})"


class VendorProfile(models.Model):
    VERIFICATION_STATUS_CHOICES = [
        ('PENDING', 'Pending Verification'),
        ('APPROVED', 'Approved'),
        ('REJECTED', 'Rejected'),
    ]
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='vendor_profile')
    business_name = models.CharField(max_length=150)
    vendor_type = models.CharField(max_length=100)
    description = models.TextField()
    location = models.CharField(max_length=100)
    address = models.CharField(max_length=255, blank=True, null=True)
    starting_price = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    contact_email = models.EmailField(blank=True, null=True)
    contact_phone = models.CharField(max_length=20, blank=True, null=True)
    years_in_business = models.IntegerField(null=True, blank=True)
    website_url = models.URLField(max_length=500, blank=True, null=True)
    logo_url = models.URLField(max_length=500, blank=True, null=True)
    verification_status = models.CharField(max_length=20, choices=VERIFICATION_STATUS_CHOICES, default='PENDING')
    is_verified = models.BooleanField(default=False)
    portfolio_images = models.JSONField(default=list, blank=True)
    rating = models.FloatField(default=0.0)
    review_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    def save(self, *args, **kwargs):
        if self.logo_url:
            self.logo_url = Venue.clean_image_url(self.logo_url)
        if self.portfolio_images and isinstance(self.portfolio_images, list):
            self.portfolio_images = [Venue.clean_image_url(img) for img in self.portfolio_images if img]
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.business_name} - {self.vendor_type}"

    def update_rating_stats(self):
        from django.db.models import Avg, Count
        stats = Review.objects.filter(vendor=self).aggregate(avg_rating=Avg('rating'), cnt=Count('id'))
        self.rating = stats['avg_rating'] if stats['avg_rating'] is not None else 0
        self.review_count = stats['cnt']
        self.save(update_fields=['rating', 'review_count'])


class ProviderAvailabilitySetting(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='availability_settings')
    max_guests = models.IntegerField(default=0, help_text="Total guest / attendee capacity across events on a day")
    working_hours_start = models.TimeField(default='08:00', help_text="Earliest booking start time")
    working_hours_end = models.TimeField(default='18:00', help_text="Latest booking end time")
    buffer_time_minutes = models.IntegerField(default=30, help_text="Buffer time between events in minutes")
    unavailable_dates = models.JSONField(default=list, blank=True, help_text="List of blocked dates in YYYY-MM-DD format")
    day_statuses = models.JSONField(default=dict, blank=True, help_text="Dictionary of YYYY-MM-DD to status (AVAILABLE, UNAVAILABLE, etc)")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Availability Setting for {self.user.username} (Max {self.max_guests} guests)"


class Venue(models.Model):
    CATEGORY_CHOICES = [
        ('WEDDING', 'Wedding Gardens & Halls'),
        ('CONFERENCE', 'Conference & Corporate Centers'),
        ('BIRTHDAY', 'Birthday & Private Party Venues'),
        ('OUTDOOR', 'Outdoor & Picnic Grounds'),
        ('PARTY', 'Nightlife & Celebration Spaces'),
        ('EXHIBITION', 'Exhibition & Trade Halls'),
        ('PHOTOGRAPHY', 'Photography & Videography'),
        ('CATERING', 'Catering & Bar Service'),
        ('DECORATION', 'Event Decoration & Styling'),
        ('ENTERTAINMENT', 'DJ & Entertainment'),
        ('PLANNING', 'Event Planning & Coordination'),
        ('SOUND', 'Sound & Lighting Equipment'),
    ]
    LISTING_TYPE_CHOICES = [
        ('VENUE', 'Venue'),
        ('SERVICE', 'Service'),
    ]
    APPROVAL_STATUS_CHOICES = [
        ('PENDING', 'Pending Approval'),
        ('APPROVED', 'Approved'),
        ('REJECTED', 'Rejected'),
    ]
    CANCELLATION_POLICY_CHOICES = [
        ('FLEXIBLE', 'Flexible - Full cancellation up to 24 hours before event'),
        ('MODERATE', 'Moderate - Full cancellation up to 3 days before event'),
        ('STRICT', 'Strict - Full cancellation up to 7 days before event'),
    ]
    listing_type = models.CharField(max_length=10, choices=LISTING_TYPE_CHOICES, default='VENUE', db_index=True)
    vendor = models.ForeignKey(VendorProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='venues')
    owner = models.ForeignKey(VenueOwnerProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='venues')
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, default='')
    category = models.CharField(max_length=100)
    location = models.CharField(max_length=100)
    address = models.CharField(max_length=255, blank=True, null=True)
    capacity = models.IntegerField()
    price_per_day = models.DecimalField(max_digits=10, decimal_places=2)
    price_per_hour = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    amenities = models.JSONField(default=list, help_text="List of amenity strings")
    image_url = models.URLField(max_length=500, blank=True, null=True)
    is_verified = models.BooleanField(default=False)
    approval_status = models.CharField(max_length=20, choices=APPROVAL_STATUS_CHOICES, default='PENDING')
    rejection_reason = models.TextField(blank=True, null=True)
    cancellation_policy = models.CharField(max_length=20, choices=CANCELLATION_POLICY_CHOICES, default='FLEXIBLE')
    is_available = models.BooleanField(default=True)
    rating = models.FloatField(default=0.0)
    review_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if self.image_url:
            self.image_url = self.clean_image_url(self.image_url)
        self.is_verified = (self.approval_status == 'APPROVED')
        super().save(*args, **kwargs)
        if self.vendor:
            from django.db.models import Min
            min_p = Venue.objects.filter(vendor=self.vendor, price_per_day__gt=0).aggregate(min_p=Min('price_per_day'))['min_p']
            if min_p is not None and (self.vendor.starting_price <= 0 or self.vendor.starting_price != min_p):
                self.vendor.starting_price = min_p
                self.vendor.save(update_fields=['starting_price'])

    def delete(self, *args, **kwargs):
        vendor = self.vendor
        res = super().delete(*args, **kwargs)
        if vendor:
            from django.db.models import Min
            min_p = Venue.objects.filter(vendor=vendor, price_per_day__gt=0).aggregate(min_p=Min('price_per_day'))['min_p']
            vendor.starting_price = min_p if min_p is not None else 0.00
            vendor.save(update_fields=['starting_price'])
        return res

    @staticmethod
    def clean_image_url(url):
        if not url or not isinstance(url, str):
            return url
        url = url.strip().strip('"\'')
        if 'drive.google.com' in url:
            import re
            m = re.search(r'/d/([a-zA-Z0-9_-]+)', url) or re.search(r'id=([a-zA-Z0-9_-]+)', url)
            if m:
                return f"https://lh3.googleusercontent.com/d/{m.group(1)}"
        if 'google.com/imgres' in url or '/imgres?' in url:
            from urllib.parse import urlparse, parse_qs, unquote
            try:
                parsed = urlparse(url)
                qs = parse_qs(parsed.query)
                if 'imgurl' in qs and qs['imgurl']:
                    return unquote(qs['imgurl'][0])
            except Exception:
                pass
            import re
            m = re.search(r'[?&]imgurl=([^&]+)', url)
            if m:
                from urllib.parse import unquote
                return unquote(m.group(1))
        if 'bing.com/images' in url and 'mediaurl=' in url:
            import re
            m = re.search(r'[?&]mediaurl=([^&]+)', url)
            if m:
                from urllib.parse import unquote
                return unquote(m.group(1))
        return url

    def __str__(self):
        return f"{self.title} ({self.location})"

    def update_rating_stats(self):
        from django.db.models import Avg, Count
        stats = Review.objects.filter(venue=self).aggregate(avg_rating=Avg('rating'), cnt=Count('id'))
        self.rating = stats['avg_rating'] if stats['avg_rating'] is not None else 0
        self.review_count = stats['cnt']
        self.save(update_fields=['rating', 'review_count'])

    @property
    def has_approved_business_account(self):
        return any(
            profile
            and profile.is_verified
            and profile.verification_status == 'APPROVED'
            for profile in (self.owner, self.vendor)
        )

    @property
    def is_publicly_visible(self):
        return (
            self.approval_status == 'APPROVED'
            and self.is_verified
            and self.is_available
            and self.has_approved_business_account
        )


class PortfolioImage(models.Model):
    venue = models.ForeignKey(Venue, on_delete=models.CASCADE, related_name='portfolio')
    image_url = models.URLField(max_length=500)
    caption = models.CharField(max_length=240, blank=True, default='')
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['display_order', 'id']

    def __str__(self):
        return f"Portfolio image for {self.venue.title}"


class Booking(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending Approval'),
        ('APPROVED', 'Confirmed'),
        ('REJECTED', 'Rejected'),
        ('CANCELLED', 'Cancelled'),
        ('COMPLETED', 'Completed'),
    ]
    CANCELLATION_PARTY_CHOICES = [
        ('CUSTOMER', 'Customer'),
        ('PROVIDER', 'Provider'),
        ('ADMIN', 'Administrator'),
        ('SYSTEM', 'System'),
    ]
    customer = models.ForeignKey(User, on_delete=models.CASCADE, related_name='bookings')
    client_submission_id = models.UUIDField(null=True, blank=True, unique=True)
    venue = models.ForeignKey(Venue, on_delete=models.SET_NULL, null=True, blank=True, related_name='bookings')
    vendor = models.ForeignKey(VendorProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='bookings')
    event_title = models.CharField(max_length=200, default='Special Event')
    event_type = models.CharField(max_length=50)
    event_date = models.DateField()
    end_date = models.DateField(null=True, blank=True)
    guest_count = models.IntegerField()
    total_price = models.DecimalField(max_digits=10, decimal_places=2)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    notes = models.TextField(blank=True, null=True)
    rejection_reason = models.TextField(blank=True, null=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.CharField(max_length=20, choices=CANCELLATION_PARTY_CHOICES, null=True, blank=True)
    cancellation_reason = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        target = self.venue.title if self.venue else (self.vendor.business_name if self.vendor else 'Booking')
        return f"Booking #{self.id} for {target} by {self.customer.username} ({self.status})"


class Review(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='reviews')
    booking = models.OneToOneField(Booking, on_delete=models.CASCADE, null=True, blank=True, related_name='review')
    venue = models.ForeignKey(Venue, on_delete=models.CASCADE, null=True, blank=True, related_name='reviews')
    vendor = models.ForeignKey(VendorProfile, on_delete=models.CASCADE, null=True, blank=True, related_name='reviews')
    rating = models.IntegerField(validators=[MinValueValidator(1), MaxValueValidator(5)])
    comment = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        constraints = [models.UniqueConstraint(fields=['user', 'booking'], name='unique_user_booking_review')]

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.venue:
            self.venue.update_rating_stats()
        if self.vendor:
            self.vendor.update_rating_stats()

    def delete(self, *args, **kwargs):
        venue = self.venue
        vendor = self.vendor
        super().delete(*args, **kwargs)
        if venue:
            venue.update_rating_stats()
        if vendor:
            vendor.update_rating_stats()

    def __str__(self):
        return f"Review ({self.rating}/5) by {self.user.username}"


class EmailOTP(models.Model):
    email = models.EmailField(unique=True)
    otp_code = models.CharField(max_length=6)
    created_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.email


class Message(models.Model):
    sender = models.ForeignKey(User, on_delete=models.CASCADE, related_name='sent_messages')
    recipient = models.ForeignKey(User, on_delete=models.CASCADE, related_name='received_messages')
    booking = models.ForeignKey(Booking, on_delete=models.SET_NULL, null=True, blank=True, related_name='messages')
    venue = models.ForeignKey(Venue, on_delete=models.SET_NULL, null=True, blank=True, related_name='messages')
    vendor = models.ForeignKey(VendorProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='messages')
    content = models.TextField()
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f"Msg from {self.sender.username} to {self.recipient.username} ({self.created_at})"


class Event(models.Model):
    STATUS_CHOICES = [
        ('Upcoming', 'Upcoming'),
        ('Planning', 'Planning'),
        ('Completed', 'Completed'),
        ('Cancelled', 'Cancelled'),
    ]
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name='events')
    name = models.CharField(max_length=200)
    event_type = models.CharField(max_length=100)
    date = models.DateField()
    start_time = models.TimeField(blank=True, null=True)
    end_time = models.TimeField(blank=True, null=True)
    location = models.CharField(max_length=255)
    expected_guest_count = models.PositiveIntegerField(default=0, validators=[MinValueValidator(0)])
    budget = models.DecimalField(max_digits=12, decimal_places=2, default=0.00, validators=[MinValueValidator(0)])
    description = models.TextField(blank=True, default='')
    status = models.CharField(max_length=50, choices=STATUS_CHOICES, default='Upcoming')
    image_url = models.URLField(max_length=500, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.name} ({self.event_type}) - {self.owner.username}"


class EventPlannedListing(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name='planned_listings')
    listing = models.ForeignKey(Venue, on_delete=models.CASCADE, related_name='event_plans')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']
        constraints = [
            models.UniqueConstraint(fields=['event', 'listing'], name='unique_event_planned_listing')
        ]

    def __str__(self):
        return f"{self.listing.title} planned for {self.event.name}"


class EventService(models.Model):
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name='services')
    name = models.CharField(max_length=200)
    category = models.CharField(max_length=100, blank=True, default='Photography')
    notes = models.TextField(blank=True, default='')
    estimated_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(0)])
    is_completed = models.BooleanField(default=False)
    due_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f"{self.name} - {self.event.name}"


class Notification(models.Model):
    NOTIFICATION_TYPES = [
        ('CHECKLIST_REMINDER', 'Checklist Reminder'),
        ('BOOKING_UPDATE', 'Booking Update'),
        ('LISTING_AVAILABILITY', 'Listing Availability'),
        ('MESSAGE', 'Message'),
        ('SYSTEM', 'System Alert'),
    ]
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='notifications')
    event = models.ForeignKey(Event, on_delete=models.CASCADE, null=True, blank=True, related_name='notifications')
    task = models.ForeignKey(EventService, on_delete=models.CASCADE, null=True, blank=True, related_name='notifications')
    booking = models.ForeignKey(Booking, on_delete=models.SET_NULL, null=True, blank=True, related_name='notifications')
    source_message = models.ForeignKey(Message, on_delete=models.SET_NULL, null=True, blank=True, related_name='notifications')
    title = models.CharField(max_length=200)
    message = models.TextField()
    target_tab = models.CharField(max_length=32, blank=True, default='')
    notification_type = models.CharField(max_length=50, choices=NOTIFICATION_TYPES, default='CHECKLIST_REMINDER')
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.user.username} - {self.title} ({'Read' if self.is_read else 'Unread'})"


class ChecklistReminderLog(models.Model):
    REMINDER_TYPES = [
        ('7_DAYS', '7 Days Before Deadline'),
        ('1_DAY', '1 Day Before Deadline'),
        ('DUE_TODAY', 'Due Today'),
        ('OVERDUE', 'Task Overdue'),
    ]
    CHANNELS = [
        ('IN_APP', 'In-App Notification'),
        ('EMAIL', 'Email'),
    ]
    task = models.ForeignKey(EventService, on_delete=models.CASCADE, related_name='reminder_logs')
    reminder_type = models.CharField(max_length=20, choices=REMINDER_TYPES)
    channel = models.CharField(max_length=20, choices=CHANNELS, default='IN_APP')
    sent_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['task', 'reminder_type', 'channel'], name='unique_task_reminder_per_channel')]
        ordering = ['-sent_at']

    def __str__(self):
        return f"{self.task.name} - {self.reminder_type} via {self.channel}"


class CustomerReminderPreference(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='reminder_preferences')
    in_app_enabled = models.BooleanField(default=True)
    email_enabled = models.BooleanField(default=False)
    remind_7_days = models.BooleanField(default=True)
    remind_1_day = models.BooleanField(default=True)
    remind_due_today = models.BooleanField(default=True)
    remind_overdue = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Preferences for {self.user.username}"


import os
from django.conf import settings
from core.storage import PrivateDocumentStorage

private_doc_storage = PrivateDocumentStorage()


def verification_doc_upload_path(instance, filename):
    import uuid
    import os
    ext = filename.split('.')[-1].lower() if '.' in filename else 'pdf'
    safe_name = f"{uuid.uuid4().hex}.{ext}"
    return os.path.join(f"user_{instance.user_id}", safe_name)


class VerificationDocument(models.Model):
    DOCUMENT_TYPE_CHOICES = [
        ('BUSINESS_REGISTRATION', 'Business Registration / Certificate of Incorporation'),
        ('OPERATING_LICENSE', 'Operating Permit / County Business License'),
        ('IDENTITY_DOCUMENT', 'National ID / Passport (Director / Owner)'),
        ('TAX_COMPLIANCE', 'KRA Tax Compliance Certificate / Pin Certificate'),
        ('HEALTH_SAFETY', 'Health & Safety / Fire Inspection Clearance'),
        ('INSURANCE', 'Public Liability Insurance Policy'),
        ('OTHER', 'Other Supporting Verification Document'),
    ]
    STATUS_CHOICES = [
        ('PENDING', 'Pending Review'),
        ('APPROVED', 'Approved'),
        ('REJECTED', 'Rejected'),
        ('EXPIRED', 'Expired'),
    ]
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='verification_documents')
    vendor = models.ForeignKey(VendorProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='verification_documents')
    venue_owner = models.ForeignKey(VenueOwnerProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='verification_documents')
    listing = models.ForeignKey(Venue, on_delete=models.SET_NULL, null=True, blank=True, related_name='verification_documents')
    document_type = models.CharField(max_length=50, choices=DOCUMENT_TYPE_CHOICES)
    title = models.CharField(max_length=200, blank=True, default='')
    file = models.FileField(upload_to=verification_doc_upload_path, storage=private_doc_storage)
    file_name = models.CharField(max_length=255, blank=True)
    file_size = models.IntegerField(default=0, help_text="File size in bytes")
    file_extension = models.CharField(max_length=10, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    rejection_reason = models.TextField(blank=True, null=True)
    admin_notes = models.TextField(blank=True, null=True)
    reviewed_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='reviewed_verification_documents')
    reviewed_at = models.DateTimeField(null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.get_document_type_display()} - {self.user.username} ({self.status})"

    @property
    def is_currently_valid(self):
        if self.status != 'APPROVED':
            return False
        if self.expiry_date:
            import datetime
            if self.expiry_date < datetime.date.today():
                return False
        return True


class UserInteraction(models.Model):
    EVENT_TYPE_CHOICES = [
        ('SEARCH', 'Search Performed'),
        ('LISTING_VIEW', 'Listing Viewed'),
        ('LISTING_CLICK', 'Listing Clicked'),
        ('CATEGORY_INTEREST', 'Category Interest'),
        ('RECOMMENDATION_FEEDBACK', 'Recommendation Feedback'),
        ('BOOKING_FORM_OPEN', 'Booking Form Opened'),
        ('BOOKING_SUBMITTED', 'Booking Request Submitted'),
        ('BOOKING_STATUS_CHANGE', 'Booking Status Changed'),
    ]
    LISTING_TYPE_CHOICES = [
        ('VENUE', 'Venue / Space'),
        ('SERVICE', 'Service Listing'),
        ('VENDOR', 'Vendor / Service'),
    ]
    event_type = models.CharField(max_length=30, choices=EVENT_TYPE_CHOICES, db_index=True)
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name='interactions')
    session_id = models.CharField(max_length=64, blank=True, null=True, db_index=True)
    client_event_id = models.UUIDField(null=True, blank=True, unique=True)
    listing_type = models.CharField(max_length=20, choices=LISTING_TYPE_CHOICES, null=True, blank=True)
    venue = models.ForeignKey(Venue, on_delete=models.CASCADE, null=True, blank=True, related_name='interactions')
    vendor = models.ForeignKey(VendorProfile, on_delete=models.CASCADE, null=True, blank=True, related_name='interactions')
    category = models.CharField(max_length=100, blank=True, null=True, db_index=True)
    search_query = models.CharField(max_length=255, blank=True, null=True)
    location_filter = models.CharField(max_length=100, blank=True, null=True)
    source = models.CharField(max_length=100, blank=True, null=True)
    metadata = models.JSONField(default=dict, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['event_type', 'timestamp']),
            models.Index(fields=['venue', 'timestamp']),
            models.Index(fields=['vendor', 'timestamp']),
            models.Index(fields=['session_id', 'timestamp']),
            models.Index(fields=['category', 'timestamp']),
        ]

    def __str__(self):
        actor = self.user.username if self.user else f"Anon ({self.session_id[:8] if self.session_id else 'n/a'})"
        return f"{self.event_type} by {actor} at {self.timestamp}"


class Recommendation(models.Model):
    RECOMMENDATION_TYPE_CHOICES = [
        ('VENUE', 'Venue'),
        ('SERVICE', 'Service'),
        ('VENDOR', 'Vendor'),
    ]
    customer = models.ForeignKey(User, on_delete=models.CASCADE, related_name='recommendations')
    venue = models.ForeignKey(Venue, null=True, blank=True, on_delete=models.CASCADE, related_name='recommendations')
    vendor = models.ForeignKey(VendorProfile, null=True, blank=True, on_delete=models.CASCADE, related_name='recommendations')
    recommendation_type = models.CharField(max_length=10, choices=RECOMMENDATION_TYPE_CHOICES, db_index=True)
    match_score = models.FloatField(default=0.0)
    is_cold_start = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-match_score', '-updated_at']
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(venue__isnull=False, vendor__isnull=True, recommendation_type__in=['VENUE', 'SERVICE']) |
                    models.Q(venue__isnull=True, vendor__isnull=False, recommendation_type='VENDOR')
                ),
                name='recommendation_target_valid'
            ),
            models.UniqueConstraint(fields=['customer', 'venue'], name='unique_customer_venue_rec'),
            models.UniqueConstraint(fields=['customer', 'vendor'], name='unique_customer_vendor_rec'),
        ]
        indexes = [
            models.Index(fields=['customer', 'recommendation_type', '-match_score']),
            models.Index(fields=['customer', '-updated_at']),
        ]

    def __str__(self):
        target = self.venue.title if self.venue else (self.vendor.business_name if self.vendor else 'Unknown')
        mode = "ColdStart" if self.is_cold_start else "ML"
        return f"[{mode}] {self.customer.username} -> {target} ({self.match_score:.2f})"


class FraudAlert(models.Model):
    STATUS_CHOICES = [
        ('PENDING_REVIEW', 'Pending Review'),
        ('INVESTIGATING', 'Investigating'),
        ('RESOLVED', 'Resolved'),
        ('DISMISSED', 'Dismissed'),
    ]
    DETECTION_METHOD_CHOICES = [
        ('RULE_BASED', 'Rule-Based Heuristic (Cold-Start Fallback)'),
        ('ISOLATION_FOREST', 'Scikit-learn IsolationForest ML Model'),
        ('HYBRID', 'Combined Rule-Based and Isolation Forest Detection'),
    ]
    booking = models.OneToOneField(Booking, on_delete=models.CASCADE, related_name='fraud_alert')
    risk_score = models.FloatField(default=0.0)
    is_anomaly = models.BooleanField(default=False)
    detection_method = models.CharField(max_length=20, choices=DETECTION_METHOD_CHOICES, default='RULE_BASED')
    reason = models.TextField(help_text="Detailed diagnostic explanation of risk indicators")
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING_REVIEW', db_index=True)
    reviewed_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name='reviewed_fraud_alerts')
    admin_notes = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['status', '-created_at']),
            models.Index(fields=['-risk_score', '-created_at']),
        ]

    def __str__(self):
        return f"FraudAlert #{self.id} for Booking #{self.booking_id} (Risk: {self.risk_score:.1f}, Status: {self.status})"


# ================= NEW — M-PESA PAYMENT =================
class Payment(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('SUCCESS', 'Success'),
        ('FAILED', 'Failed'),
        ('CANCELLED', 'Cancelled'),
    ]
    PAYOUT_STATUS_CHOICES = [
        ('NOT_STARTED', 'Not started'),
        ('PENDING', 'Pending'),
        ('PAID', 'Paid'),
        ('FAILED', 'Failed'),
    ]

    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name='payments')
    checkout_request_id = models.CharField(max_length=100, unique=True, db_index=True)
    merchant_request_id = models.CharField(max_length=100, blank=True)
    customer_phone = models.CharField(max_length=20)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    commission_amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    provider_payout_amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    payout_status = models.CharField(max_length=20, choices=PAYOUT_STATUS_CHOICES, default='NOT_STARTED', db_index=True)
    payout_reference = models.CharField(max_length=100, blank=True)
    payout_phone = models.CharField(max_length=20, blank=True)
    payout_conversation_id = models.CharField(max_length=100, blank=True)
    payout_originator_conversation_id = models.CharField(max_length=100, blank=True)
    payout_error = models.TextField(blank=True)
    payout_retryable = models.BooleanField(default=False)
    manual_reconciliation_required = models.BooleanField(default=False)
    payout_attempted_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    paid_out_at = models.DateTimeField(null=True, blank=True)
    account_reference = models.CharField(max_length=50, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    is_simulated = models.BooleanField(default=False)
    result_code = models.IntegerField(null=True, blank=True)
    result_desc = models.TextField(blank=True)
    mpesa_receipt_number = models.CharField(max_length=50, blank=True)
    transaction_date = models.CharField(max_length=20, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['booking', '-created_at']),
            models.Index(fields=['status', '-created_at']),
        ]

    def __str__(self):
        return f"Payment {self.checkout_request_id} — {self.status}"


class PayoutAttempt(models.Model):
    STATUS_CHOICES = [
        ('PENDING', 'Pending'),
        ('PAID', 'Paid'),
        ('FAILED', 'Failed'),
    ]

    payment = models.ForeignKey(Payment, on_delete=models.CASCADE, related_name='payout_attempts')
    attempt_number = models.PositiveIntegerField()
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    phone = models.CharField(max_length=20)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING')
    conversation_id = models.CharField(max_length=100, blank=True)
    originator_conversation_id = models.CharField(max_length=100, blank=True)
    transaction_id = models.CharField(max_length=100, blank=True)
    result_code = models.IntegerField(null=True, blank=True)
    result_desc = models.TextField(blank=True)
    requested_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    timeout_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-attempt_number']
        constraints = [
            models.UniqueConstraint(fields=['payment', 'attempt_number'], name='unique_payment_payout_attempt')
        ]
        indexes = [
            models.Index(fields=['conversation_id']),
            models.Index(fields=['originator_conversation_id']),
        ]