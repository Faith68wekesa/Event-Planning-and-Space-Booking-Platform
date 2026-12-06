from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    UserViewSet, VendorProfileViewSet, VenueOwnerProfileViewSet, VenueViewSet, PortfolioImageViewSet,
    BookingViewSet, ReviewViewSet, MessageViewSet, EventViewSet, EventServiceViewSet, EventPlannedListingViewSet, platform_stats,
    VendorDashboardView, VendorBookingsView,
    VenueOwnerDashboardView, VenueOwnerBookingsView,
    send_otp, verify_otp, reset_password,
    upload_profile_picture, upload_listing_image,
    register_user, login_user, request_role,
    realtime_ticket,
    NotificationViewSet, CustomerReminderPreferenceView,
    refresh_all_ratings, VerificationDocumentViewSet,
    track_user_interaction, admin_analytics, export_admin_analytics_csv,
    vendor_analytics, export_vendor_analytics_csv,
    venue_owner_analytics, export_venue_owner_analytics_csv,
    venue_recommendations, service_recommendations, vendor_recommendations, ProviderAvailabilitySettingView,
    # --- NEW: M-Pesa views ---
    mpesa_stk_push, mpesa_callback, mpesa_status, mpesa_status_by_booking,
    mpesa_b2c_result, mpesa_b2c_timeout, mpesa_retry_payout,
    mpesa_simulate_payment,
)
from .admin_reports import AdminReportExportView, AdminReportsView
from .customer_reports import CustomerReportExportView, CustomerReportsView
from .provider_reports import ProviderReportExportView, ProviderReportsView

router = DefaultRouter()
router.register(r'users', UserViewSet, basename='user')
router.register(r'vendors', VendorProfileViewSet, basename='vendor')
router.register(r'venue-owners', VenueOwnerProfileViewSet, basename='venue-owner')
router.register(r'venues', VenueViewSet, basename='venue')
router.register(r'portfolio-images', PortfolioImageViewSet, basename='portfolio-image')
router.register(r'bookings', BookingViewSet, basename='booking')
router.register(r'reviews', ReviewViewSet, basename='review')
router.register(r'messages', MessageViewSet, basename='message')
router.register(r'events', EventViewSet, basename='event')
router.register(r'event-services', EventServiceViewSet, basename='event-service')
router.register(r'event-planned-listings', EventPlannedListingViewSet, basename='event-planned-listing')
router.register(r'notifications', NotificationViewSet, basename='notification')
router.register(r'documents', VerificationDocumentViewSet, basename='verification-document')

urlpatterns = [
    path('provider/availability/', ProviderAvailabilitySettingView.as_view(), name='provider-availability'),

    path('auth/register/', register_user, name='register-user'),
    path('auth/login/', login_user, name='login-user'),
    path('auth/realtime-ticket/', realtime_ticket, name='realtime-ticket'),
    path('auth/request-role/', request_role, name='request-role'),
    path('vendors/<int:vendor_id>/dashboard/', VendorDashboardView.as_view(), name='vendor-dashboard'),
    path('vendors/<int:vendor_id>/bookings/', VendorBookingsView.as_view(), name='vendor-bookings'),
    path('venue-owners/<int:owner_id>/dashboard/', VenueOwnerDashboardView.as_view(), name='venue-owner-dashboard'),
    path('venue-owners/<int:owner_id>/bookings/', VenueOwnerBookingsView.as_view(), name='venue-owner-bookings'),
    
    # Analytics & Tracking endpoints
    path('analytics/track/', track_user_interaction, name='track-user-interaction'),
    path('analytics/admin/', admin_analytics, name='admin-analytics'),
    path('analytics/admin/export-csv/', export_admin_analytics_csv, name='admin-analytics-export-csv'),
    path('analytics/vendor/<int:vendor_id>/', vendor_analytics, name='vendor-analytics'),
    path('analytics/vendor/<int:vendor_id>/export-csv/', export_vendor_analytics_csv, name='vendor-analytics-export-csv'),
    path('analytics/venue-owner/<int:owner_id>/', venue_owner_analytics, name='venue-owner-analytics'),
    path('analytics/venue-owner/<int:owner_id>/export-csv/', export_venue_owner_analytics_csv, name='venue-owner-analytics-export-csv'),
    path('admin/reports/', AdminReportsView.as_view(), name='admin-reports'),
    path('admin/reports/export/<str:export_format>/', AdminReportExportView.as_view(), name='admin-reports-export'),
    path('customer/reports/', CustomerReportsView.as_view(), name='customer-reports'),
    path('customer/reports/export/<str:export_format>/', CustomerReportExportView.as_view(), name='customer-reports-export'),
    path('provider/reports/', ProviderReportsView.as_view(), name='provider-reports'),
    path('provider/reports/export/<str:export_format>/', ProviderReportExportView.as_view(), name='provider-reports-export'),

    # --- NEW: M-Pesa Daraja endpoints ---
    path('mpesa/simulate/', mpesa_simulate_payment, name='mpesa-simulate'),
    path('mpesa/stkpush/', mpesa_stk_push, name='mpesa-stkpush'),
    path('mpesa/callback/', mpesa_callback, name='mpesa-callback'),
    path('mpesa/b2c/result/', mpesa_b2c_result, name='mpesa-b2c-result'),
    path('mpesa/b2c/timeout/', mpesa_b2c_timeout, name='mpesa-b2c-timeout'),
    path('mpesa/admin/payments/<int:payment_id>/retry-payout/', mpesa_retry_payout, name='mpesa-retry-payout'),
    path('mpesa/status/<str:checkout_request_id>/', mpesa_status, name='mpesa-status'),
    path('mpesa/status-by-booking/<int:booking_id>/', mpesa_status_by_booking, name='mpesa-status-by-booking'),

    path('', include(router.urls)),
    path('stats/', platform_stats, name='platform-stats'),
    path('recommendations/venues/', venue_recommendations, name='venue-recommendations'),
    path('recommendations/services/', service_recommendations, name='service-recommendations'),
    path('recommendations/vendors/', vendor_recommendations, name='vendor-recommendations'),
    path('admin/refresh-ratings/', refresh_all_ratings, name='refresh-all-ratings'),
    path('otp/send/', send_otp, name='send-otp'),
    path('otp/verify/', verify_otp, name='verify-otp'),
    path('otp/reset-password/', reset_password, name='reset-password'),
    path('users/<int:user_id>/upload-avatar/', upload_profile_picture, name='upload-avatar'),
    path('upload-image/', upload_listing_image, name='upload-image'),
    path('reminder-preferences/', CustomerReminderPreferenceView.as_view(), name='reminder-preferences'),
]