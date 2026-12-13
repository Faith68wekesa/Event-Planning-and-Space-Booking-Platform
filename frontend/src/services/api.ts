import type {
  User, Venue, Vendor, VenueOwner, Booking, PortfolioImage, PlatformStats, FilterState, BookingStatus,
  Review, Message, ConversationThread, EventItem, EventServiceItem, EventPlannedListing, NotificationItem,
  ReminderPreference, VerificationDocument, UserInteractionEvent, AdminAnalyticsData,
  VendorAnalyticsData, VenueOwnerAnalyticsData
} from '../types';
import type { AdminReportResponse } from '../types/adminReports';
import type { CustomerReportResponse } from '../types/customerReports';
import type { ProviderReportResponse } from '../types/providerReports';
import { API_BASE_URL } from './apiBase';

const API_BASE = `${API_BASE_URL}/api`;
type BookingQuery = number | {
  customer?: number;
  vendor?: number;
  owner?: number;
  user?: number;
  status?: string;
};

type VerificationDocumentFilters = {
  user?: number | string;
  listing?: number | string;
  vendor?: number | string;
  venue_owner?: number | string;
  status?: string;
  document_type?: string;
};

const getVerificationDocumentsUrl = (filters: VerificationDocumentFilters): string => {
  const q = new URLSearchParams();
  if (filters.user) q.append('user', filters.user.toString());
  if (filters.listing) q.append('listing', filters.listing.toString());
  if (filters.vendor) q.append('vendor', filters.vendor.toString());
  if (filters.venue_owner) q.append('venue_owner', filters.venue_owner.toString());
  if (filters.status && filters.status !== 'ALL') q.append('status', filters.status);
  if (filters.document_type && filters.document_type !== 'ALL') q.append('document_type', filters.document_type);
  return `${API_BASE}/documents/?${q.toString()}`;
};

const getBookingsUrl = (params?: BookingQuery): string => {
  if (typeof params === 'number') {
    return `${API_BASE}/bookings/?customer=${params}`;
  }
  if (!params) {
    return `${API_BASE}/bookings/`;
  }

  const search = new URLSearchParams();
  if (params.customer) search.append('customer', params.customer.toString());
  if (params.vendor) search.append('vendor', params.vendor.toString());
  if (params.owner) search.append('owner', params.owner.toString());
  if (params.user) search.append('user', params.user.toString());
  if (params.status) search.append('status', params.status);
  return `${API_BASE}/bookings/?${search.toString()}`;
};

export function formatApiError(resData: any, fallback: string): string {
  if (!resData) return fallback;
  if (typeof resData === 'string') return resData;
  if (resData.error) return resData.error;
  if (resData.detail) return resData.detail;
  if (resData.message) return resData.message;
  if (typeof resData === 'object') {
    const messages: string[] = [];
    for (const [key, val] of Object.entries(resData)) {
      const fieldName = key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      if (Array.isArray(val)) {
        messages.push(`${fieldName}: ${val.join(', ')}`);
      } else if (typeof val === 'string') {
        messages.push(`${fieldName}: ${val}`);
      }
    }
    if (messages.length > 0) return messages.join('; ');
  }
  return fallback;
}

let currentUserId: number | null = null;
let currentAuthToken: string | null = null;

export const setApiCurrentUserId = (id: number | null) => {
  currentUserId = id;
};

export const setApiAuthToken = (token: string | null) => {
  currentAuthToken = token;
};

export const getApiAuthToken = (): string | null => {
  if (currentAuthToken) return currentAuthToken;

  try {
    const stored = localStorage.getItem('locyfy_auth_token');
    if (stored) {
      currentAuthToken = stored;
      return currentAuthToken;
    }
  } catch {}

  return null;
};

export const getApiCurrentUserId = (): number | null => {
  if (currentUserId) return currentUserId;
  try {
    const stored = localStorage.getItem('locyfy_session_auth');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed?.user?.id) {
        currentUserId = Number(parsed.user.id);
        return currentUserId;
      }
    }
  } catch {}
  return null;
};

const getAuthHeaders = (extraHeaders: Record<string, string> = {}): Record<string, string> => {
  const headers: Record<string, string> = { ...extraHeaders };
  const uid = getApiCurrentUserId();
  const token = getApiAuthToken();

  if (uid) {
    headers['X-User-Id'] = uid.toString();
  }

  if (token) {
    headers['Authorization'] = `Token ${token}`;
  }

  return headers;
};

const getAdminReportAuthHeaders = (): Record<string, string> => {
  const headers = getAuthHeaders();
  delete headers['X-User-Id'];
  return headers;
};

const getCustomerReportAuthHeaders = (): Record<string, string> => {
  const headers = getAuthHeaders();
  delete headers['X-User-Id'];
  return headers;
};

const getProviderReportAuthHeaders = (): Record<string, string> => {
  const headers = getAuthHeaders();
  delete headers['X-User-Id'];
  return headers;
};

const buildAdminReportQuery = (params: Record<string, string | number>): string => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => query.set(key, String(value)));
  return query.toString();
};

const buildCustomerReportQuery = (params: Record<string, string | number>): string => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => query.set(key, String(value)));
  return query.toString();
};

const buildProviderReportQuery = (params: Record<string, string | number>): string => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => query.set(key, String(value)));
  return query.toString();
};

const getInteractionAuthHeaders = (
  extraHeaders: Record<string, string> = {}
): Record<string, string> => {
  const headers: Record<string, string> = { ...extraHeaders };
  const token = getApiAuthToken();
  if (token) {
    headers['Authorization'] = `Token ${token}`;
  }
  return headers;
};

export interface ListingDateAvailability {
  date: string;
  available: boolean;
  status: 'AVAILABLE' | 'UNAVAILABLE' | 'FULL' | 'CAPACITY_NEEDED';
  total_capacity: number;
  booked_guests: number;
  remaining_capacity: number;
  message: string;
}

const fetchDateAvailability = async (
  listingPath: string,
  date: string
): Promise<ListingDateAvailability> => {
  const query = new URLSearchParams({ date });
  const response = await fetch(`${API_BASE}/${listingPath}/availability/?${query.toString()}`);
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(formatApiError(data, 'Could not check availability.'));
  }

  return data as ListingDateAvailability;
};

export interface ProviderAvailabilitySetting {
  id: number;
  user: number;
  max_guests: number;
  working_hours_start: string;
  working_hours_end: string;
  buffer_time_minutes: number;
  unavailable_dates: string[];
  day_statuses: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export const ApiService = {
  async getRealtimeTicket(): Promise<string> {
    const response = await fetch(`${API_BASE}/auth/realtime-ticket/`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || typeof data?.ticket !== 'string') {
      throw new Error(formatApiError(data, 'Could not authenticate the realtime connection.'));
    }
    return data.ticket;
  },

  async getVenues(filters: Partial<FilterState> & { owner?: number; vendor?: number; user?: number; all_status?: boolean } = {}): Promise<Venue[]> {
    try {
      const params = new URLSearchParams();
      if (filters.search) params.append('search', filters.search);
      if (filters.category && filters.category !== 'ALL') params.append('category', filters.category);
      if (filters.location && filters.location !== 'ALL') params.append('location', filters.location);
      if (filters.max_price) params.append('max_price', filters.max_price.toString());
      if (filters.min_capacity) params.append('min_capacity', filters.min_capacity.toString());
      if (filters.verified_only) params.append('verified', 'true');
      if (filters.owner) params.append('owner', filters.owner.toString());
      if (filters.vendor) params.append('vendor', filters.vendor.toString());
      if (filters.user) params.append('user', filters.user.toString());
      if (filters.all_status) params.append('all_status', 'true');

      const res = await fetch(`${API_BASE}/venues/?${params.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error("Failed to fetch venues", e);
    }
    return [];
  },

  async getProviderVenues(): Promise<Venue[]> {
    const res = await fetch(`${API_BASE}/venues/my-listings/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch provider listings (${res.status}).`);
    }

    const data: unknown = await res.json();
    if (Array.isArray(data)) {
      return data;
    }
    if (
      data &&
      typeof data === 'object' &&
      'results' in data &&
      Array.isArray(data.results)
    ) {
      return data.results;
    }
    throw new Error('Unexpected response while loading provider listings.');
  },

  async getVendors(filters: Partial<FilterState> & { user?: number; all_status?: boolean } = {}): Promise<Vendor[]> {
    try {
      const q = new URLSearchParams();
      if (filters.search) q.append('search', filters.search);
      if (filters.vendor_type && filters.vendor_type !== 'ALL') q.append('vendor_type', filters.vendor_type);
      if (filters.location && filters.location !== 'ALL') q.append('location', filters.location);
      if (filters.verified_only) q.append('verified', 'true');
      if (filters.user) q.append('user', filters.user.toString());
      if (filters.all_status) q.append('all_status', 'true');

      const res = await fetch(`${API_BASE}/vendors/?${q.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        return data.results || data;
      }
    } catch (e) {
      console.error("Failed to fetch vendors", e);
    }
    return [];
  },

  async registerUser(data: any): Promise<any> {
    try {
      const res = await fetch(`${API_BASE}/auth/register/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const resData = await res.json();
      if (res.ok) {
        if (resData.token) {
          currentAuthToken = resData.token;

          try {
            localStorage.setItem('locyfy_auth_token', resData.token);
          } catch (e) {
            console.error('Failed to save authentication token:', e);
          }
        }

        return resData;
      }
      return { error: resData.error || resData.detail || 'Registration failed' };
    } catch (e: any) {
      console.error('Failed to register:', e);
      return { error: e.message || 'Network error during registration' };
    }
  },

  async loginUser(credentials: any): Promise<any> {
    try {
      const res = await fetch(`${API_BASE}/auth/login/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });

      const resData = await res.json();

      if (res.ok) {
        if (resData.token) {
          currentAuthToken = resData.token;

          try {
            localStorage.setItem('locyfy_auth_token', resData.token);
          } catch (e) {
            console.error('Failed to save authentication token:', e);
          }
        }

        return resData;
      }

      return { error: resData.error || resData.detail || 'Invalid credentials' };
    } catch (e: any) {
      console.error('Failed to login:', e);
      return { error: e.message || 'Network error during login' };
    }
  },

  async requestRole(userId: number, role: 'CUSTOMER' | 'PROVIDER' | 'VENDOR' | 'VENUE_OWNER'): Promise<any> {
    try {
      const res = await fetch(`${API_BASE}/auth/request-role/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ user_id: userId, role }),
      });

      const resData = await res.json();

      if (res.ok) {
        return resData;
      }

      return { error: resData.error || resData.detail || 'Failed to select role' };
    } catch (e: any) {
      console.error('Failed to request role:', e);
      return { error: e.message || 'Network error during role selection' };
    }
  },

  async sendOTP(
    email: string,
    purpose: 'registration' | 'password_reset' = 'registration',
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/otp/send/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, purpose }),
      });
      const data = await res.json();
      return res.ok
        ? { success: true }
        : { success: false, error: data.error || 'Failed to send verification code.' };
    } catch (e) {
      console.error('Failed to send OTP:', e);
      return { success: false, error: 'Network error while sending verification code.' };
    }
  },

  async verifyOTP(email: string, otp: string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/otp/verify/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp }),
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to verify OTP:', e);
      return false;
    }
  },

  async resetPassword(email: string, otp: string, newPassword: string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/otp/reset-password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp, new_password: newPassword }),
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to reset password:', e);
      return false;
    }
  },

  async getBookings(params?: BookingQuery): Promise<Booking[]> {
    try {
      const res = await fetch(getBookingsUrl(params), { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error("Failed to fetch bookings", e);
    }
    return [];
  },

  async getBookingsStrict(params?: BookingQuery): Promise<Booking[]> {
    const response = await fetch(getBookingsUrl(params), {
      headers: getAuthHeaders(),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(formatApiError(data, `Could not load bookings (${response.status}).`));
    }
    if (Array.isArray(data)) {
      return data as Booking[];
    }
    if (data && typeof data === 'object' && 'results' in data && Array.isArray(data.results)) {
      return data.results as Booking[];
    }
    throw new Error('Unexpected bookings response.');
  },

  async getBookingById(id: number): Promise<Booking> {
    const response = await fetch(`${API_BASE}/bookings/${id}/`, {
      headers: getAuthHeaders(),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new Error(formatApiError(data, `Could not load booking ${id}.`));
    }
    return data as Booking;
  },

  async getUserById(id: number): Promise<User> {
    const response = await fetch(`${API_BASE}/users/${id}/`, {
      headers: getAuthHeaders(),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new Error(formatApiError(data, `Could not load user ${id}.`));
    }
    return data as User;
  },

  async getVenueById(id: number): Promise<Venue> {
    const response = await fetch(`${API_BASE}/venues/${id}/`, {
      headers: getAuthHeaders(),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new Error(formatApiError(data, `Could not load listing ${id}.`));
    }
    return data as Venue;
  },

  async getVenueDateAvailability(venueId: number, date: string): Promise<ListingDateAvailability> {
    return fetchDateAvailability(`venues/${venueId}`, date);
  },

  async getVenueDateAvailabilityBulk(venueIds: number[], date: string): Promise<Record<number, ListingDateAvailability>> {
    if (venueIds.length === 0) return {};

    const query = new URLSearchParams({
      date,
      ids: venueIds.join(','),
    });
    const response = await fetch(`${API_BASE}/venues/availability-bulk/?${query.toString()}`);
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(formatApiError(data, 'Could not load listing availability.'));
    }

    return data as Record<number, ListingDateAvailability>;
  },

  async getVendorDateAvailability(vendorId: number, date: string): Promise<ListingDateAvailability> {
    return fetchDateAvailability(`vendors/${vendorId}`, date);
  },

  async createBooking(bookingData: Partial<Booking>, clientSubmissionId?: string): Promise<Booking> {
    const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
    if (clientSubmissionId) {
      headers['Idempotency-Key'] = clientSubmissionId;
    }
    const res = await fetch(`${API_BASE}/bookings/`, {
      method: 'POST',
      headers,
      body: JSON.stringify(bookingData),
    });
    if (res.ok) {
      return await res.json();
    }
    const errText = await res.text();
    let parsedErr = errText;
    try {
      parsedErr = formatApiError(JSON.parse(errText), 'Failed to create booking.');
    } catch {
      parsedErr = errText || 'Failed to create booking.';
    }
    throw new Error(parsedErr);
  },

  async updateBookingStatus(id: number, status: BookingStatus, extra: { reason?: string } = {}): Promise<{ success: boolean; data?: any; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/bookings/${id}/update_status/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ status, ...extra }),
      });
      const data = await res.json();
      if (res.ok) return { success: true, data };
      return { success: false, error: data.error || formatApiError(data, 'Failed to update status.') };
    } catch (e: any) {
      console.error("Failed to update status", e);
      return { success: false, error: e.message || 'Network error occurred.' };
    }
  },

  async retryProviderPayout(paymentId: number): Promise<Booking> {
    const res = await fetch(`${API_BASE}/mpesa/admin/payments/${paymentId}/retry-payout/`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    });
    const data = await res.json();
    if (!res.ok || !data.success || !data.booking) {
      throw new Error(formatApiError(data, 'Failed to retry provider payout.'));
    }
    return data.booking as Booking;
  },

  async approveVenue(id: number): Promise<{ success: boolean; data?: Venue; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/venues/${id}/approve/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json();
      if (res.ok) return { success: true, data };
      return { success: false, error: data.error || 'Failed to approve listing.' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Network error occurred.' };
    }
  },

  async rejectVenue(id: number, reason: string): Promise<{ success: boolean; data?: Venue; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/venues/${id}/reject/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ reason }),
      });
      const data = await res.json();
      if (res.ok) return { success: true, data };
      return { success: false, error: data.error || 'Failed to reject listing.' };
    } catch (e: any) {
      return { success: false, error: e.message || 'Network error occurred.' };
    }
  },

  async toggleVerifyVenue(id: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/venues/${id}/toggle_verify/`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      if (res.ok) return true;
    } catch (e) {
      console.error("Failed to toggle verify venue", e);
    }
    return false;
  },

  async toggleVerifyVendor(id: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/vendors/${id}/toggle_verify/`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      if (res.ok) return true;
    } catch (e) {
      console.error("Failed to toggle verify vendor", e);
    }
    return false;
  },

  async setVendorVerificationStatus(id: number, status: 'APPROVED' | 'REJECTED' | 'PENDING'): Promise<Vendor> {
    const res = await fetch(`${API_BASE}/vendors/${id}/set_verification/`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ verification_status: status, admin_user_id: currentUserId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatApiError(data, 'Failed to set vendor verification status.'));
    }
    return data as Vendor;
  },

  async updateVendor(id: number, vendorData: Partial<Vendor>): Promise<Vendor> {
    try {
      const res = await fetch(`${API_BASE}/vendors/${id}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(vendorData),
      });
      const data = await res.json();
      if (res.ok) return data;
      throw new Error(formatApiError(data, 'Failed to update vendor profile'));
    } catch (e) {
      console.error("Failed to update vendor", e);
      throw e;
    }
  },

  async getVenueOwners(params?: { user?: number; search?: string }): Promise<VenueOwner[]> {
    try {
      const sp = new URLSearchParams();
      if (params?.user) sp.append('user', params.user.toString());
      if (params?.search) sp.append('search', params.search);
      const res = await fetch(`${API_BASE}/venue-owners/?${sp.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error("Failed to fetch venue owners", e);
    }
    return [];
  },

  async toggleVerifyVenueOwner(id: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/venue-owners/${id}/toggle_verify/`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      if (res.ok) return true;
    } catch (e) {
      console.error("Failed to toggle verify venue owner", e);
    }
    return false;
  },

  async setVenueOwnerVerificationStatus(id: number, status: 'APPROVED' | 'REJECTED' | 'PENDING'): Promise<VenueOwner> {
    const res = await fetch(`${API_BASE}/venue-owners/${id}/set_verification/`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ verification_status: status, admin_user_id: currentUserId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatApiError(data, 'Failed to set venue-owner verification status.'));
    }
    return data as VenueOwner;
  },

  async updateVenueOwner(id: number, ownerData: Partial<VenueOwner>): Promise<VenueOwner> {
    try {
      const res = await fetch(`${API_BASE}/venue-owners/${id}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(ownerData),
      });
      const data = await res.json();
      if (res.ok) return data;
      throw new Error(formatApiError(data, 'Failed to update venue owner profile'));
    } catch (e) {
      console.error("Failed to update venue owner", e);
      throw e;
    }
  },

  async addVenue(venueData: Partial<Venue>): Promise<Venue> {
    try {
      const res = await fetch(`${API_BASE}/venues/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(venueData),
      });
      if (res.ok) return await res.json();
      
      let errorData: any;
      try {
        errorData = await res.json();
      } catch {
        errorData = await res.text();
      }
      const message = formatApiError(errorData, "Failed to create listing.");
      throw new Error(message);
    } catch (e: any) {
      console.error("Failed to add venue:", e);
      throw e;
    }
  },

  async getVendorDashboard(vendorId: number): Promise<{
    total_revenue: number;
    total_customer_paid: number;
    total_commission_deducted: number;
    total_provider_net: number;
    total_provider_received: number;
    pending_payouts: number;
    failed_payouts: number;
    pending_bookings: number;
    upcoming_bookings: number;
    total_venues: number;
    venues: Venue[];
  }> {
    const res = await fetch(`${API_BASE}/vendors/${vendorId}/dashboard/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error("Failed to fetch dashboard");
    return await res.json();
  },

  async getVendorBookings(vendorId: number): Promise<Booking[]> {
    const res = await fetch(`${API_BASE}/vendors/${vendorId}/bookings/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error("Failed to fetch vendor bookings");
    return await res.json();
  },



  async getVenueOwnerDashboard(ownerId: number): Promise<{
    total_revenue: number;
    total_customer_paid: number;
    total_commission_deducted: number;
    total_provider_net: number;
    total_provider_received: number;
    pending_payouts: number;
    failed_payouts: number;
    pending_bookings: number;
    upcoming_bookings: number;
    total_venues: number;
    verified_venues: number;
    venues: Venue[];
  }> {
    const res = await fetch(`${API_BASE}/venue-owners/${ownerId}/dashboard/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error("Failed to fetch venue owner dashboard");
    return await res.json();
  },

  async getVenueOwnerBookings(ownerId: number): Promise<Booking[]> {
    const res = await fetch(`${API_BASE}/venue-owners/${ownerId}/bookings/`, {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error("Failed to fetch venue owner bookings");
    return await res.json();
  },

  async updateVenue(id: number, venueData: Partial<Venue>): Promise<Venue> {
    try {
      const res = await fetch(`${API_BASE}/venues/${id}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(venueData),
      });
      if (res.ok) return await res.json();
      throw new Error(await res.text());
    } catch (e) {
      console.error("Failed to update venue", e);
      throw e;
    }
  },

  async createPortfolioImage(imageData: Pick<PortfolioImage, 'venue' | 'image_url' | 'caption' | 'display_order'>): Promise<PortfolioImage> {
    const res = await fetch(`${API_BASE}/portfolio-images/`, {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(imageData),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(formatApiError(data, 'Failed to save portfolio image.'));
    return data;
  },

  async updatePortfolioImage(id: number, imageData: Partial<Pick<PortfolioImage, 'caption' | 'display_order'>>): Promise<PortfolioImage> {
    const res = await fetch(`${API_BASE}/portfolio-images/${id}/`, {
      method: 'PATCH',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(imageData),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(formatApiError(data, 'Failed to update portfolio image.'));
    return data;
  },

  async deletePortfolioImage(id: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/portfolio-images/${id}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204;
    } catch (e) {
      console.error('Failed to delete portfolio image:', e);
      return false;
    }
  },

  async deleteVenue(id: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/venues/${id}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204;
    } catch (e) {
      console.error("Failed to delete venue", e);
      return false;
    }
  },

  async getStats(): Promise<PlatformStats> {
    try {
      const res = await fetch(`${API_BASE}/stats/`);
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error("Failed to fetch stats", e);
    }
    return {
      total_venues: 0,
      verified_venues: 0,
      total_vendors: 0,
      verified_vendors: 0,
      total_bookings: 0,
      satisfied_clients: 0,
    };
  },

  
  async uploadImage(file: File): Promise<string | null> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`${API_BASE}/upload-image/`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: formData,
      });

      const data = await res.json();

      if (res.ok) {
        return data.url;
      }

      console.error('Failed to upload image:', data);
    } catch (e) {
      console.error('Failed to upload image:', e);
    }

    return null;
  },
  async uploadProfilePicture(userId: number, file: File): Promise<string | null> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`${API_BASE}/users/${userId}/upload-avatar/`, {
        method: 'POST',
        body: formData,
      });
      if (res.ok) {
        const data = await res.json();
        return data.profile_picture;
      }
      const errorData = await res.json();
      console.error('Failed to upload profile picture:', errorData);
    } catch (e) {
      console.error('Error uploading profile picture:', e);
    }
    return null;
  },

  async getReviews(params?: { venue?: number; vendor?: number; user?: number; booking?: number }): Promise<Review[]> {
    try {
      const sp = new URLSearchParams();
      if (params?.venue) sp.append('venue', params.venue.toString());
      if (params?.vendor) sp.append('vendor', params.vendor.toString());
      if (params?.user) sp.append('user', params.user.toString());
      if (params?.booking) sp.append('booking', params.booking.toString());
      const res = await fetch(`${API_BASE}/reviews/?${sp.toString()}`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error('Failed to fetch reviews:', e);
    }
    return [];
  },

  async getReviewById(id: number): Promise<Review> {
    const response = await fetch(`${API_BASE}/reviews/${id}/`);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new Error(formatApiError(data, `Could not load review ${id}.`));
    }
    return data as Review;
  },

  async submitReview(reviewData: { booking: number; rating: number; comment?: string; user?: number; venue?: number; vendor?: number }): Promise<{ success: boolean; data?: Review; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/reviews/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reviewData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: data.error || 'Failed to submit review' };
    } catch (e: any) {
      console.error('Error submitting review:', e);
      return { success: false, error: e.message || 'Network error' };
    }
  },

  async updateReview(id: number, reviewData: { rating: number; comment: string }): Promise<{ success: boolean; data?: Review; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/reviews/${id}/`, {
        method: 'PATCH',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(reviewData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: data.error || data.detail || 'Failed to update review' };
    } catch (e: any) {
      console.error('Error updating review:', e);
      return { success: false, error: e.message || 'Network error' };
    }
  },

  async getReviewSummary(params?: { venue?: number; vendor?: number }): Promise<{ average_rating: number; review_count: number; rating_breakdown: Record<string, number> } | null> {
    try {
      const sp = new URLSearchParams();
      if (params?.venue) sp.append('venue', params.venue.toString());
      if (params?.vendor) sp.append('vendor', params.vendor.toString());
      const res = await fetch(`${API_BASE}/reviews/summary/?${sp.toString()}`);
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to fetch review summary:', e);
    }
    return null;
  },

  async deleteReview(id: number): Promise<boolean> {
    try {
      const uid = getApiCurrentUserId();
      const queryParam = uid ? `?admin_user_id=${uid}` : '';
      const res = await fetch(`${API_BASE}/reviews/${id}/${queryParam}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204 || res.status === 404;
    } catch (e) {
      console.error('Failed to delete review:', e);
      return false;
    }
  },

  async getUsers(params?: { search?: string; role?: string }, adminUserId?: number): Promise<User[]> {
    try {
      const sp = new URLSearchParams();
      if (params?.search) sp.append('search', params.search);
      if (params?.role && params.role !== 'ALL') sp.append('role', params.role);
      const uid = adminUserId || currentUserId;
      if (uid) sp.append('admin_user_id', uid.toString());
      const res = await fetch(`${API_BASE}/users/?${sp.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error('Failed to fetch users:', e);
    }
    return [];
  },

  async toggleUserActive(userId: number): Promise<User | null> {
    try {
      const res = await fetch(`${API_BASE}/users/${userId}/toggle_active/`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to toggle user active status:', e);
    }
    return null;
  },

  async updateUserRole(userId: number, role: string): Promise<User | null> {
    try {
      const res = await fetch(`${API_BASE}/users/${userId}/update_role/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ role, admin_user_id: currentUserId }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to update user role:', e);
    }
    return null;
  },

  async deleteUser(userId: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/users/${userId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204 || res.status === 404;
    } catch (e) {
      console.error('Failed to delete user:', e);
      return false;
    }
  },

  async deleteBooking(bookingId: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/bookings/${bookingId}/`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204 || res.status === 404;
    } catch (e) {
      console.error('Failed to delete booking:', e);
      return false;
    }
  },

  async toggleVenueAvailability(venueId: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/venues/${venueId}/toggle_availability/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ user_id: currentUserId, admin_user_id: currentUserId }),
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to toggle venue availability:', e);
      return false;
    }
  },

  async refreshAllRatings(userId?: number): Promise<{ success: boolean; error?: string; data?: any }> {
    try {
      const activeId = userId ?? currentUserId;
      const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
      if (activeId) {
        headers['X-User-Id'] = activeId.toString();
        headers['X-Admin-Id'] = activeId.toString();
      }
      const res = await fetch(`${API_BASE}/admin/refresh-ratings/`, {
        method: 'POST',
        headers,
        body: JSON.stringify(activeId ? { user_id: activeId, admin_user_id: activeId } : {}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to recalculate ratings.') };
    } catch (e: any) {
      console.error('Failed to refresh ratings:', e);
      return { success: false, error: e?.message || 'Network error while recalculating ratings.' };
    }
  },

  async getConversations(userId: number): Promise<ConversationThread[]> {
    try {
      const res = await fetch(`${API_BASE}/messages/conversations/?user=${userId}`);
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to fetch conversations:', e);
    }
    return [];
  },

  async getMessages(params: { user?: number; partner?: number; booking?: number; venue?: number; vendor?: number }): Promise<Message[]> {
    try {
      const sp = new URLSearchParams();
      if (params.user) sp.append('user', params.user.toString());
      if (params.partner) sp.append('partner', params.partner.toString());
      if (params.booking) sp.append('booking', params.booking.toString());
      if (params.venue) sp.append('venue', params.venue.toString());
      if (params.vendor) sp.append('vendor', params.vendor.toString());
      const res = await fetch(`${API_BASE}/messages/?${sp.toString()}`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error('Failed to fetch messages:', e);
    }
    return [];
  },

  async sendMessage(msgData: { sender: number; recipient?: number; content: string; booking?: number; venue?: number; vendor?: number }): Promise<Message | null> {
    try {
      const res = await fetch(`${API_BASE}/messages/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msgData),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to send message:', e);
    }
    return null;
  },

  async markThreadRead(userId: number, partnerId: number): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/messages/mark_read/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: userId, partner: partnerId }),
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to mark thread read:', e);
    }
    return false;
  },

  async getEvents(userId?: number): Promise<EventItem[]> {
    const url = userId ? `${API_BASE}/events/?user=${userId}` : `${API_BASE}/events/`;
    const res = await fetch(url, { headers: getAuthHeaders() });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatApiError(data, `Failed to fetch events (${res.status}).`));
    }
    return Array.isArray(data) ? data : data?.results || [];
  },

  async createEvent(eventData: Partial<EventItem> & { owner?: number }): Promise<{ success: boolean; data?: EventItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/events/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to create event.') };
    } catch (e: any) {
      console.error('Failed to create event:', e);
      return { success: false, error: e?.message || 'Network error creating event.' };
    }
  },

  async updateEvent(id: number, eventData: Partial<EventItem>): Promise<{ success: boolean; data?: EventItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/events/${id}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to update event.') };
    } catch (e: any) {
      console.error('Failed to update event:', e);
      return { success: false, error: e?.message || 'Network error updating event.' };
    }
  },

  async deleteEvent(id: number): Promise<boolean> {
    try {
      const uid = getApiCurrentUserId();
      const queryParam = uid ? `?user_id=${uid}` : '';
      const res = await fetch(`${API_BASE}/events/${id}/${queryParam}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204;
    } catch (e) {
      console.error('Failed to delete event:', e);
      return false;
    }
  },

  async addEventPlanListing(eventId: number, listingId: number): Promise<{ success: boolean; data?: EventPlannedListing; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/event-planned-listings/`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ event: eventId, listing: listingId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to add listing to your event plan.') };
    } catch (error) {
      console.error('Failed to add listing to event plan:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Network error adding listing to your event plan.' };
    }
  },

  async removeEventPlanListing(id: number): Promise<{ success: boolean; error?: string }> {
    try {
      const userId = getApiCurrentUserId();
      const query = userId ? `?user=${userId}` : '';
      const res = await fetch(`${API_BASE}/event-planned-listings/${id}/${query}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok || res.status === 204) {
        return { success: true };
      }
      const data = await res.json().catch(() => null);
      return { success: false, error: formatApiError(data, `Failed to remove planned listing (${res.status}).`) };
    } catch (error) {
      console.error('Failed to remove planned listing:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Network error removing planned listing.' };
    }
  },

  async getEventServices(eventId: number): Promise<EventServiceItem[]> {
    try {
      const res = await fetch(`${API_BASE}/event-services/?event=${eventId}`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error('Failed to fetch event services:', e);
    }
    return [];
  },

  async createEventService(serviceData: Partial<EventServiceItem> & { event: number }): Promise<{ success: boolean; data?: EventServiceItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/event-services/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serviceData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to add event service.') };
    } catch (e: any) {
      console.error('Failed to add event service:', e);
      return { success: false, error: e?.message || 'Network error adding event service.' };
    }
  },

  async updateEventService(id: number | string, serviceData: Partial<EventServiceItem>): Promise<{ success: boolean; data?: EventServiceItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/event-services/${id}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serviceData),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to update event service.') };
    } catch (e: any) {
      console.error('Failed to update event service:', e);
      return { success: false, error: e?.message || 'Network error updating event service.' };
    }
  },

  async deleteEventService(id: number | string): Promise<boolean> {
    try {
      const uid = getApiCurrentUserId();
      const queryParam = uid ? `?user_id=${uid}` : '';
      const res = await fetch(`${API_BASE}/event-services/${id}/${queryParam}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      return res.ok || res.status === 204;
    } catch (e) {
      console.error('Failed to delete event service:', e);
      return false;
    }
  },

  async getNotifications(userId: number | string): Promise<NotificationItem[]> {
    try {
      const res = await fetch(`${API_BASE}/notifications/?user_id=${userId}`);
      if (!res.ok) throw new Error(`Failed to fetch notifications (${res.status}).`);

      const data: unknown = await res.json();
      if (Array.isArray(data)) return data as NotificationItem[];
      if (data && typeof data === 'object' && 'results' in data && Array.isArray(data.results)) {
        return data.results as NotificationItem[];
      }
      throw new Error('Unexpected notifications response.');
    } catch (e) {
      console.error('Failed to fetch notifications:', e);
      throw e;
    }
  },

  async markNotificationRead(id: number, userId: number | string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/notifications/${id}/mark_read/?user_id=${userId}`, {
        method: 'POST',
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to mark notification read:', e);
      return false;
    }
  },

  async markAllNotificationsRead(userId: number | string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/notifications/mark_all_read/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId }),
      });
      return res.ok;
    } catch (e) {
      console.error('Failed to mark all notifications read:', e);
      return false;
    }
  },

  async getReminderPreferences(userId: number | string): Promise<ReminderPreference> {
    try {
      const res = await fetch(`${API_BASE}/reminder-preferences/?user_id=${userId}`);
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to fetch reminder preferences:', e);
    }
    return {
      in_app_enabled: true,
      email_enabled: false,
      remind_7_days: true,
      remind_1_day: true,
      remind_due_today: true,
      remind_overdue: true,
    };
  },

  async updateReminderPreferences(userId: number | string, prefs: Partial<ReminderPreference>): Promise<{ success: boolean; data?: ReminderPreference; error?: string }> {
    try {
      const res = await fetch(`${API_BASE}/reminder-preferences/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, ...prefs }),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to update reminder preferences.') };
    } catch (e: any) {
      console.error('Failed to update reminder preferences:', e);
      return { success: false, error: e?.message || 'Network error updating reminder preferences.' };
    }
  },

  // Document & License Verification API
  async getVerificationDocuments(filters: VerificationDocumentFilters = {}): Promise<VerificationDocument[]> {
    try {
      const res = await fetch(getVerificationDocumentsUrl(filters), {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : data.results || [];
      }
    } catch (e) {
      console.error('Failed to fetch verification documents', e);
    }
    return [];
  },

  async getVerificationDocumentsStrict(filters: VerificationDocumentFilters = {}): Promise<VerificationDocument[]> {
    const response = await fetch(getVerificationDocumentsUrl(filters), {
      headers: getAuthHeaders(),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(formatApiError(data, `Could not load verification documents (${response.status}).`));
    }
    if (Array.isArray(data)) {
      return data as VerificationDocument[];
    }
    if (data && typeof data === 'object' && 'results' in data && Array.isArray(data.results)) {
      return data.results as VerificationDocument[];
    }
    throw new Error('Unexpected verification documents response.');
  },

  async uploadVerificationDocument(formData: FormData, userId?: number | string): Promise<{ success: boolean; data?: VerificationDocument; error?: string }> {
    try {
      const headers = getAuthHeaders();
      const uid = userId || currentUserId;
      if (uid) {
        headers['X-User-Id'] = uid.toString();
      }

      const res = await fetch(`${API_BASE}/documents/`, {
        method: 'POST',
        headers,
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to upload verification document.') };
    } catch (e: any) {
      console.error('Failed to upload verification document', e);
      return { success: false, error: e?.message || 'Network error during document upload.' };
    }
  },

  async approveVerificationDocument(documentId: number, adminNotes?: string): Promise<{ success: boolean; data?: VerificationDocument; error?: string }> {
    try {
      const headers = getAuthHeaders({ 'Content-Type': 'application/json' });

      const res = await fetch(`${API_BASE}/documents/${documentId}/approve/`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ admin_notes: adminNotes || '' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to approve document.') };
    } catch (e: any) {
      console.error('Failed to approve verification document', e);
      return { success: false, error: e?.message || 'Network error approving document.' };
    }
  },

  async rejectVerificationDocument(documentId: number, reason: string, adminNotes?: string): Promise<{ success: boolean; data?: VerificationDocument; error?: string }> {
    try {
      const headers = getAuthHeaders({ 'Content-Type': 'application/json' });

      const res = await fetch(`${API_BASE}/documents/${documentId}/reject/`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason, admin_notes: adminNotes || '' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        return { success: true, data };
      }
      return { success: false, error: formatApiError(data, 'Failed to reject document.') };
    } catch (e: any) {
      console.error('Failed to reject verification document', e);
      return { success: false, error: e?.message || 'Network error rejecting document.' };
    }
  },

  async deleteVerificationDocument(documentId: number, userId?: number | string): Promise<{ success: boolean; error?: string }> {
    try {
      const headers: Record<string, string> = {};
      const uid = userId || currentUserId;
      if (uid) {
        headers['X-User-Id'] = uid.toString();
      }

      const res = await fetch(`${API_BASE}/documents/${documentId}/`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok || res.status === 204) {
        return { success: true };
      }
      const data = await res.json().catch(() => ({}));
      return { success: false, error: formatApiError(data, 'Failed to delete document.') };
    } catch (e: any) {
      console.error('Failed to delete verification document', e);
      return { success: false, error: e?.message || 'Network error deleting document.' };
    }
  },

  async getVerificationDocumentFile(documentId: number): Promise<Blob> {
    const response = await fetch(`${API_BASE}/documents/${documentId}/download/`, {
      headers: getAuthHeaders(),
      cache: 'no-store',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(formatApiError(data, `Could not load verification document (${response.status}).`));
    }
    return response.blob();
  },

  // ==========================================
  // USER INTERACTION TRACKING & ANALYTICS APIs
  // ==========================================

  getOrCreateSessionId(): string {
    const KEY = 'locyfy_session_id';
    let sid = localStorage.getItem(KEY);
    if (!sid) {
      sid = 'locy_' + Math.random().toString(36).substring(2, 15) + '_' + Date.now().toString(36);
      localStorage.setItem(KEY, sid);
    }
    return sid;
  },

  async trackInteraction(event: UserInteractionEvent): Promise<boolean> {
    try {
      const sessionId = this.getOrCreateSessionId();
      const clientEventId = event.client_event_id || crypto.randomUUID();
      const payload: UserInteractionEvent = {
        event_type: event.event_type,
        client_event_id: clientEventId,
        session_id: event.session_id || sessionId,
        listing_type: event.listing_type,
        venue: event.venue,
        vendor: event.vendor,
        category: event.category,
        search_query: event.search_query,
        location_filter: event.location_filter,
        source: event.source,
        metadata: event.metadata,
      };

      const res = await fetch(`${API_BASE}/analytics/track/`, {
        method: 'POST',
        headers: getInteractionAuthHeaders({
          'Content-Type': 'application/json',
          'X-Session-Id': sessionId,
          'Idempotency-Key': clientEventId,
        }),
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch (err) {
      // Analytics tracking failures must never break the customer UX
      console.warn('Locyfy Analytics Tracking Notice:', err);
      return false;
    }
  },

  async getAdminAnalytics(params: { preset?: string; start_date?: string; end_date?: string } = {}): Promise<AdminAnalyticsData | null> {
    try {
      const q = new URLSearchParams();
      if (params.preset) q.append('preset', params.preset);
      if (params.start_date) q.append('start_date', params.start_date);
      if (params.end_date) q.append('end_date', params.end_date);

      const res = await fetch(`${API_BASE}/analytics/admin/?${q.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.error('Failed to fetch admin analytics', e);
    }
    return null;
  },

  async getAdminReport(params: Record<string, string | number>): Promise<AdminReportResponse> {
    const query = buildAdminReportQuery(params);
    const response = await fetch(`${API_BASE}/admin/reports/?${query}`, {
      headers: getAdminReportAuthHeaders(),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(formatApiError(data, `Failed to load report (${response.status}).`));
    }
    return data as AdminReportResponse;
  },

  async getCustomerReport(params: Record<string, string | number>): Promise<CustomerReportResponse> {
    const query = buildCustomerReportQuery(params);
    const response = await fetch(`${API_BASE}/customer/reports/?${query}`, {
      headers: getCustomerReportAuthHeaders(),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const requestUrl = new URL(response.url);
      throw new Error(formatApiError(
        data,
        `Failed to load report from ${requestUrl.origin}${requestUrl.pathname} (${response.status}).`,
      ));
    }
    return data as CustomerReportResponse;
  },

  async downloadCustomerReport(
    params: Record<string, string | number>,
    format: 'csv' | 'pdf',
  ): Promise<void> {
    const query = buildCustomerReportQuery(params);
    const response = await fetch(`${API_BASE}/customer/reports/export/${format}/?${query}`, {
      headers: getCustomerReportAuthHeaders(),
      cache: 'no-store',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const requestUrl = new URL(response.url);
      throw new Error(formatApiError(
        data,
        `Failed to download ${format.toUpperCase()} report from ${requestUrl.origin}${requestUrl.pathname} (${response.status}).`,
      ));
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const contentDisposition = response.headers.get('Content-Disposition') || '';
    const filename = /filename="?([^";]+)"?/i.exec(contentDisposition)?.[1]
      || `locyfy-customer-report.${format}`;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  async getProviderReport(params: Record<string, string | number>): Promise<ProviderReportResponse> {
    const query = buildProviderReportQuery(params);
    const response = await fetch(`${API_BASE}/provider/reports/?${query}`, {
      headers: getProviderReportAuthHeaders(),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(formatApiError(data, `Failed to load provider report (${response.status}).`));
    }
    return data as ProviderReportResponse;
  },

  async downloadProviderReport(
    params: Record<string, string | number>,
    format: 'csv' | 'pdf',
  ): Promise<void> {
    const query = buildProviderReportQuery(params);
    const response = await fetch(`${API_BASE}/provider/reports/export/${format}/?${query}`, {
      headers: getProviderReportAuthHeaders(),
      cache: 'no-store',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(formatApiError(data, `Failed to download provider ${format.toUpperCase()} report (${response.status}).`));
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const contentDisposition = response.headers.get('Content-Disposition') || '';
    const filename = /filename="?([^";]+)"?/i.exec(contentDisposition)?.[1]
      || `locyfy-provider-report.${format}`;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  async downloadAdminReport(
    params: Record<string, string | number>,
    format: 'csv' | 'pdf',
  ): Promise<void> {
    const query = buildAdminReportQuery(params);
    const response = await fetch(`${API_BASE}/admin/reports/export/${format}/?${query}`, {
      headers: getAdminReportAuthHeaders(),
      cache: 'no-store',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(formatApiError(data, `Failed to download ${format.toUpperCase()} report (${response.status}).`));
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const contentDisposition = response.headers.get('Content-Disposition') || '';
    const filename = /filename="?([^";]+)"?/i.exec(contentDisposition)?.[1]
      || `locyfy-report.${format}`;
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  },

  getAdminAnalyticsExportUrl(params: { preset?: string; start_date?: string; end_date?: string } = {}): string {
    const q = new URLSearchParams();
    if (params.preset) q.append('preset', params.preset);
    if (params.start_date) q.append('start_date', params.start_date);
    if (params.end_date) q.append('end_date', params.end_date);
    if (currentUserId) q.append('admin_user_id', currentUserId.toString());
    return `${API_BASE}/analytics/admin/export-csv/?${q.toString()}`;
  },

  async getVendorAnalytics(vendorId: number, params: { preset?: string; start_date?: string; end_date?: string } = {}): Promise<VendorAnalyticsData> {
    const q = new URLSearchParams();
    if (params.preset) q.append('preset', params.preset);
    if (params.start_date) q.append('start_date', params.start_date);
    if (params.end_date) q.append('end_date', params.end_date);

    const res = await fetch(`${API_BASE}/analytics/vendor/${vendorId}/?${q.toString()}`, {
      headers: getAuthHeaders(),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatApiError(data, `Failed to fetch vendor analytics (${res.status}).`));
    }
    return data as VendorAnalyticsData;
  },

  getVendorAnalyticsExportUrl(vendorId: number, params: { preset?: string; start_date?: string; end_date?: string } = {}): string {
    const q = new URLSearchParams();
    if (params.preset) q.append('preset', params.preset);
    if (params.start_date) q.append('start_date', params.start_date);
    if (params.end_date) q.append('end_date', params.end_date);
    if (currentUserId) q.append('user_id', currentUserId.toString());
    return `${API_BASE}/analytics/vendor/${vendorId}/export-csv/?${q.toString()}`;
  },

  async getVenueOwnerAnalytics(ownerId: number, params: { preset?: string; start_date?: string; end_date?: string } = {}): Promise<VenueOwnerAnalyticsData> {
    const q = new URLSearchParams();
    if (params.preset) q.append('preset', params.preset);
    if (params.start_date) q.append('start_date', params.start_date);
    if (params.end_date) q.append('end_date', params.end_date);

    const res = await fetch(`${API_BASE}/analytics/venue-owner/${ownerId}/?${q.toString()}`, {
      headers: getAuthHeaders(),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(formatApiError(data, `Failed to fetch venue-owner analytics (${res.status}).`));
    }
    return data as VenueOwnerAnalyticsData;
  },

  getVenueOwnerAnalyticsExportUrl(ownerId: number, params: { preset?: string; start_date?: string; end_date?: string } = {}): string {
    const q = new URLSearchParams();
    if (params.preset) q.append('preset', params.preset);
    if (params.start_date) q.append('start_date', params.start_date);
    if (params.end_date) q.append('end_date', params.end_date);
    if (currentUserId) q.append('user_id', currentUserId.toString());
    return `${API_BASE}/analytics/venue-owner/${ownerId}/export-csv/?${q.toString()}`;
  },

  async getVenueRecommendations(query: string, filters: Record<string, string | number | undefined> = {}): Promise<(Venue & {
    match_score: number;
    is_cold_start: boolean;
    recommendation_type: string;
  })[]> {
    const params = new URLSearchParams({ query });
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 'ALL') {
        params.append(key, String(value));
      }
    });
    const res = await fetch(`${API_BASE}/recommendations/venues/?${params.toString()}`, {
      headers: getAuthHeaders(),
    });

    if (!res.ok) {
      throw new Error('Failed to fetch venue recommendations');
    }

    const data = await res.json();
    return data.results || [];
  },

  async getServiceRecommendations(query: string, filters: Record<string, string | number | undefined> = {}): Promise<(Venue & {
    match_score: number;
    is_cold_start: boolean;
    recommendation_type: string;
  })[]> {
    const params = new URLSearchParams({ query });
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 'ALL') {
        params.append(key, String(value));
      }
    });
    const res = await fetch(`${API_BASE}/recommendations/services/?${params.toString()}`, {
      headers: getAuthHeaders(),
    });

    if (!res.ok) {
      throw new Error('Failed to fetch service recommendations');
    }

    const data = await res.json();
    return data.results || [];
  },

  async getVendorRecommendations(query: string): Promise<(Vendor & {
    match_score: number;
    is_cold_start: boolean;
    recommendation_type: string;
  })[]> {
    const params = new URLSearchParams({ query });
    const res = await fetch(`${API_BASE}/recommendations/vendors/?${params.toString()}`, {
      headers: getAuthHeaders(),
    });

    if (!res.ok) {
      throw new Error('Failed to fetch vendor recommendations');
    }

    const data = await res.json();
    return data.results || [];
  },

  async getProviderAvailability(): Promise<ProviderAvailabilitySetting> {
    const res = await fetch(`${API_BASE}/provider/availability/`, {
      headers: getAuthHeaders(),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      throw new Error(
        formatApiError(data, 'Failed to load availability settings.')
      );
    }

    return data as ProviderAvailabilitySetting;
  },

  async updateProviderAvailability(
    settings: Partial<Pick<
      ProviderAvailabilitySetting,
      | 'max_guests'
      | 'working_hours_start'
      | 'working_hours_end'
      | 'buffer_time_minutes'
      | 'unavailable_dates'
      | 'day_statuses'
    >>
  ): Promise<ProviderAvailabilitySetting> {
    const res = await fetch(`${API_BASE}/provider/availability/`, {
      method: 'PUT',
      headers: getAuthHeaders({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(settings),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      throw new Error(
        formatApiError(data, 'Failed to save availability settings.')
      );
    }

    return data as ProviderAvailabilitySetting;
  },
};
