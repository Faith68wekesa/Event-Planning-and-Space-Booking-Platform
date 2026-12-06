export type UserRole = 'CUSTOMER' | 'PROVIDER' | 'VENDOR' | 'VENUE_OWNER' | 'ADMIN';

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  role: UserRole;
  is_customer?: boolean;
  is_vendor?: boolean;
  is_venue_owner?: boolean;
  is_provider?: boolean;
  is_active?: boolean;
  is_staff?: boolean;
  is_superuser?: boolean;
  date_joined?: string;
  phone_number?: string;
  avatar_url?: string;
  bio?: string;
}

export interface AuthResponse {
  user: User;
  roles: {
    is_customer: boolean;
    is_vendor: boolean;
    is_venue_owner: boolean;
    is_provider?: boolean;
    is_admin?: boolean;
  };
  vendor_profile?: Vendor;
  venue_owner_profile?: VenueOwner;
}

export type VerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type VendorType = 
  | 'Catering'
  | 'Photography'
  | 'Videography'
  | 'Event Decoration'
  | 'Entertainment'
  | 'DJ Services'
  | 'MC Services'
  | 'Event Planning'
  | 'Transport'
  | 'Florist'
  | 'Makeup & Beauty'
  | 'Security'
  | 'Equipment Rental'
  | 'Other'
  | string;

export interface Vendor {
  id: number;
  user: number;
  user_details?: User;
  business_name: string;
  vendor_type: VendorType;
  vendor_type_display: string;
  description: string;
  location: string;
  address?: string;
  starting_price: number;
  contact_email?: string;
  contact_phone?: string;
  years_in_business?: number;
  website_url?: string;
  logo_url?: string;
  verification_status?: VerificationStatus;
  is_verified: boolean;
  portfolio_images: string[];
  rating: number;
  review_count: number;
  created_at?: string;
}

export type VenueOwnerBusinessType =
  | 'Hotel'
  | 'Conference Centre'
  | 'Event Hall'
  | 'Wedding Venue'
  | 'Garden'
  | 'Restaurant'
  | 'Outdoor Space'
  | 'Community Centre'
  | 'Beach Venue'
  | 'Resort'
  | 'Private Estate'
  | 'Other'
  | string;

export interface VenueOwner {
  id: number;
  user: number;
  user_details?: User;
  business_name: string;
  business_type?: VenueOwnerBusinessType;
  contact_email?: string;
  contact_phone?: string;
  location?: string;
  address?: string;
  description?: string;
  years_in_business?: number;
  website_url?: string;
  logo_url?: string;
  verification_status?: VerificationStatus;
  is_verified: boolean;
  created_at?: string;
}

export type VenueCategory = 
  | 'WEDDING' 
  | 'CONFERENCE' 
  | 'BIRTHDAY' 
  | 'OUTDOOR' 
  | 'PARTY' 
  | 'EXHIBITION'
  | 'PHOTOGRAPHY'
  | 'CATERING'
  | 'DECORATION'
  | 'ENTERTAINMENT'
  | 'PLANNING'
  | 'SOUND';

export interface Venue {
  id: number;
  listing_type?: 'VENUE' | 'SERVICE';
  vendor?: number;
  vendor_name?: string;
  owner?: number;
  owner_name?: string;
  owner_user_id?: number;
  title: string;
  description: string;
  category: string;
  category_display: string;
  location: string;
  address?: string;
  capacity: number;
  price_per_day: number;
  price_per_hour?: number;
  amenities: string[];
  image_url: string;
  is_verified: boolean;
  provider_account_approved?: boolean;
  approval_status?: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejection_reason?: string;
  cancellation_policy?: 'FLEXIBLE' | 'MODERATE' | 'STRICT';
  verification_status?: VerificationStatus | 'DRAFT' | 'CHANGES_REQUIRED';
  is_available: boolean;
  rating: number;
  review_count: number;
  portfolio?: PortfolioImage[];
  created_at?: string;
  updated_at?: string;
}

export interface EventPlannedListing {
  id: number;
  event: number;
  listing: number;
  listing_details: Venue;
  created_at?: string;
}

export interface PortfolioImage {
  id: number;
  venue: number;
  image_url: string;
  caption?: string;
  display_order: number;
  created_at?: string;
}

export type BookingStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED';

export interface BookingPaymentBreakdown {
  payment_id: number;
  customer_paid: number | string;
  commission_amount: number | string;
  provider_payout_amount: number | string;
  payout_status: 'NOT_STARTED' | 'PENDING' | 'PAID' | 'FAILED';
  payout_reference?: string;
  paid_at?: string | null;
  paid_out_at?: string | null;
  payout_error?: string;
  payout_retryable?: boolean;
  manual_reconciliation_required?: boolean;
}

export interface BookingSimulatedPayment {
  payment_id: number;
  customer_paid: number | string;
  commission_estimate: number | string;
  provider_net_estimate: number | string;
  receipt_number?: string;
  created_at?: string;
}

export interface Booking {
  id: number;
  customer: number;
  customer_name?: string;
  customer_full_name?: string;
  customer_email?: string;
  customer_phone?: string | null;
  venue?: number;
  venue_details?: Venue;
  vendor?: number;
  vendor_details?: Vendor;
  provider_user_id?: number;
  event_title: string;
  event_type: string;
  event_date: string;
  end_date?: string;
  guest_count: number;
  total_price: number;
  status: BookingStatus;
  notes?: string;
  rejection_reason?: string;
  cancelled_at?: string;
  cancelled_by?: 'CUSTOMER' | 'PROVIDER' | 'ADMIN' | 'SYSTEM';
  cancellation_reason?: string;
  payment_breakdown?: BookingPaymentBreakdown | null;
  simulated_payment?: BookingSimulatedPayment | null;
  has_reviewed?: boolean;
  review?: Review;
  created_at?: string;
  updated_at?: string;
}

export interface Message {
  id: number;
  sender: number;
  sender_name: string;
  sender_avatar?: string;
  recipient: number;
  recipient_name: string;
  recipient_avatar?: string;
  booking?: number;
  event_title?: string;
  venue?: number;
  venue_title?: string;
  vendor?: number;
  vendor_name?: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

export interface ConversationThread {
  partner_id: number;
  partner_name: string;
  partner_username: string;
  partner_avatar?: string;
  partner_role?: string;
  last_message: string;
  last_message_at: string;
  unread_count: number;
  booking_id?: number;
  event_title?: string;
  venue_id?: number;
  venue_title?: string;
  vendor_id?: number;
  vendor_name?: string;
}

export interface Review {
  id: number;
  user: number;
  user_name: string;
  booking?: number;
  venue?: number;
  vendor?: number;
  target_name?: string;
  rating: number;
  comment: string;
  created_at: string;
  updated_at?: string;
}

export interface FilterState {
  search: string;
  category: string;
  vendor_type: string;
  location: string;
  max_price: number;
  min_capacity: number;
  verified_only: boolean;
  event_date: string;
}

export interface PlatformStats {
  total_venues: number;
  verified_venues: number;
  total_vendors: number;
  verified_vendors: number;
  total_bookings: number;
  satisfied_clients: number;
  total_users?: number;
  total_customers?: number;
  total_providers?: number;
  pending_verifications?: number;
  pending_bookings?: number;
  approved_bookings?: number;
  completed_bookings?: number;
  cancelled_bookings?: number;
  total_revenue?: number;
  total_commission?: number;
  commission_revenue?: number;
  total_reviews?: number;
  avg_rating?: number;
}

export type EventStatus = 'Upcoming' | 'Planning' | 'Completed' | 'Cancelled';

export interface EventServiceItem {
  id: number | string;
  event: number;
  name: string;
  category?: string;
  notes?: string;
  estimated_cost?: number | string | null;
  is_completed: boolean;
  due_date?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface EventItem {
  id: number;
  owner?: number;
  owner_name?: string;
  name: string;
  event_type: string;
  date: string;
  start_time?: string | null;
  end_time?: string | null;
  location: string;
  expected_guest_count: number;
  budget: number | string;
  description?: string;
  status?: EventStatus;
  image_url?: string | null;
  services?: EventServiceItem[];
  planned_listings?: EventPlannedListing[];
  created_at?: string;
  updated_at?: string;
}

export interface NotificationItem {
  id: number;
  user: number;
  event?: number | null;
  event_name?: string | null;
  task?: number | null;
  task_name?: string | null;
  booking?: number | null;
  source_message?: number | null;
  message_sender_id?: number | null;
  title: string;
  message: string;
  target_tab?: string | null;
  notification_type: 'CHECKLIST_REMINDER' | 'BOOKING_UPDATE' | 'LISTING_AVAILABILITY' | 'MESSAGE' | 'SYSTEM';
  is_read: boolean;
  created_at: string;
}

export interface ReminderPreference {
  id?: number;
  user?: number;
  in_app_enabled: boolean;
  email_enabled: boolean;
  remind_7_days: boolean;
  remind_1_day: boolean;
  remind_due_today: boolean;
  remind_overdue: boolean;
  updated_at?: string;
}

export type DocumentType = 
  | 'BUSINESS_REGISTRATION'
  | 'OPERATING_LICENSE'
  | 'IDENTITY_DOCUMENT'
  | 'TAX_COMPLIANCE'
  | 'HEALTH_SAFETY'
  | 'INSURANCE'
  | 'OTHER';

export type DocumentReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

export interface VerificationDocument {
  id: number;
  user: number;
  user_name?: string;
  listing?: number | null;
  listing_title?: string | null;
  vendor?: number | null;
  venue_owner?: number | null;
  business_name?: string;
  document_type: DocumentType;
  document_type_display: string;
  title: string;
  file?: string;
  file_name: string;
  file_size: number;
  file_extension: string;
  status: DocumentReviewStatus;
  status_display: string;
  is_currently_valid: boolean;
  rejection_reason?: string | null;
  admin_notes?: string | null;
  reviewed_by?: number | null;
  reviewed_at?: string | null;
  expiry_date?: string | null;
  created_at: string;
  updated_at: string;
}

export type InteractionEventType =
  | 'SEARCH'
  | 'LISTING_VIEW'
  | 'LISTING_CLICK'
  | 'CATEGORY_INTEREST'
  | 'RECOMMENDATION_FEEDBACK'
  | 'BOOKING_FORM_OPEN'
  | 'BOOKING_SUBMITTED'
  | 'BOOKING_STATUS_CHANGE';

export interface UserInteractionEvent {
  event_type: InteractionEventType;
  client_event_id?: string;
  session_id?: string;
  listing_type?: 'VENUE' | 'SERVICE' | 'VENDOR';
  venue?: number | null;
  vendor?: number | null;
  category?: string;
  search_query?: string;
  location_filter?: string;
  source?: string;
  metadata?: Record<string, any>;
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  searches: number;
  views: number;
  clicks: number;
  booking_requests: number;
  confirmed_bookings: number;
}

export interface FunnelStage {
  stage: string;
  count: number;
  percentage: number;
}

export interface StatusDistributionItem {
  status: string;
  count: number;
  color: string;
}

export interface PopularCategoryItem {
  category: string;
  views: number;
}

export interface PopularListingItem {
  id: number;
  title: string;
  type: string;
  category: string;
  location: string;
  views: number;
  booking_requests: number;
}

export interface PeakDayItem {
  day: string;
  requests: number;
}

export interface AdminAnalyticsData {
  date_range: {
    start: string;
    end: string;
    label: string;
  };
  summary: {
    total_searches: number;
    total_listing_views: number;
    unique_viewers: number;
    booking_requests: number;
    confirmed_bookings: number;
    completed_bookings: number;
    commission_revenue: number;
    cancelled_bookings: number;
    cancellation_rate: number;
    search_to_booking_rate: number;
    view_to_booking_rate: number;
  };
  funnel: FunnelStage[];
  status_distribution: StatusDistributionItem[];
  popular_categories: PopularCategoryItem[];
  popular_listings: PopularListingItem[];
  peak_days: PeakDayItem[];
  trends: DailyTrendPoint[];
}

export interface VendorServicePerformance {
  id: number;
  title: string;
  category: string;
  views: number;
  requests: number;
  confirmed_bookings: number;
  conversion_rate: number;
}

export interface VendorAnalyticsData {
  vendor_id: number;
  business_name: string;
  date_range: {
    start: string;
    end: string;
    label: string;
  };
  summary: {
    service_views: number;
    service_clicks: number;
    unique_viewers: number;
    booking_requests: number;
    confirmed_bookings: number;
    completed_bookings: number;
    cancelled_bookings: number;
    pending_bookings: number;
    total_customer_paid: number;
    total_commission_deducted: number;
    total_provider_net: number;
    total_provider_received: number;
    pending_payouts: number;
    failed_payouts: number;
    cancellation_rate: number;
    conversion_rate: number;
  };
  service_performance: VendorServicePerformance[];
  peak_days: PeakDayItem[];
  trends: DailyTrendPoint[];
}

export interface VenuePerformance {
  id: number;
  title: string;
  capacity: number;
  views: number;
  requests: number;
  confirmed_bookings: number;
  confirmed_days_occupied: number;
  utilization_rate: number;
  conversion_rate: number;
}

export interface VenueOwnerAnalyticsData {
  owner_id: number;
  business_name: string;
  date_range: {
    start: string;
    end: string;
    label: string;
  };
  summary: {
    venue_views: number;
    venue_clicks: number;
    unique_viewers: number;
    booking_requests: number;
    confirmed_bookings: number;
    completed_bookings: number;
    cancelled_bookings: number;
    pending_bookings: number;
    total_customer_paid: number;
    total_commission_deducted: number;
    total_provider_net: number;
    total_provider_received: number;
    pending_payouts: number;
    failed_payouts: number;
    cancellation_rate: number;
    conversion_rate: number;
  };
  venue_performance: VenuePerformance[];
  peak_days: PeakDayItem[];
  trends: DailyTrendPoint[];
}




