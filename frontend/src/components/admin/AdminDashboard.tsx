import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Venue, Vendor, VenueOwner, VerificationStatus, User, Booking, Review, PlatformStats, VerificationDocument, AdminAnalyticsData, NotificationItem } from '../../types';
import {
  ShieldCheck, Building2, UserCheck,
  X, Clock, MapPin, ExternalLink,
  Users, Star, Trash2, Edit3, RefreshCw,
  Search, CheckCircle2, ArrowUpRight, DollarSign,
  UserX, Shield, AlertCircle, ShieldAlert, Lock, ArrowLeft, FileText, AlertTriangle, Menu,
  Download, BarChart3, ImageOff, Images, ChevronLeft, ChevronRight, ChevronDown, LogOut, User as UserIcon
} from 'lucide-react';
import { ApiService } from '../../services/api';
import { toast } from 'react-hot-toast';
import { AdminSidebar } from './AdminSidebar';
import { AdminReportsPage } from './AdminReportsPage';
import { NotificationBell } from '../shared/NotificationBell';
import type { AdminMenuItemId } from './AdminSidebar';
import { showListingDeletedToast } from '../shared/ListingDeletedToast';
import { TrendLineChart, HorizontalBarChart, StatusDistributionChart, ConversionFunnelChart, PeakDaysBarChart } from '../shared/AnalyticsCharts';
import './admin-sidebar.css';
import { cleanImageUrl } from '../../utils/imageUtils';
import { parseServiceDescription, splitServiceList } from '../../utils/serviceDescription';
import { realtimeClient, type RealtimeEvent } from '../../services/realtime';

interface AdminDashboardProps {
  venues: Venue[];
  vendors: Vendor[];
  onToggleVerifyVenue?: (id: number) => void;
  onToggleVerifyVendor: (id: number) => void;
  onRefreshVendors?: () => void;
  currentUser?: User | null;
  onNavigateHome?: () => void;
  homeRequest?: number;
  searchQuery?: string;
  onSearchChange?: (search: string) => void;
  onLoginClick?: () => void;
  onLogout?: () => void;
  onDataChange?: () => void;
}

interface UnifiedAccount {
  id: number;
  business_name: string;
  account_type: 'Vendor' | 'Venue Owner';
  category_or_type: string;
  location: string;
  address?: string;
  description?: string;
  email?: string;
  phone?: string;
  years_in_business?: number;
  website_url?: string;
  logo_url?: string;
  verification_status: VerificationStatus;
  is_verified: boolean;
  created_at?: string;
  rawItem: Vendor | VenueOwner;
}

type AdminTab = 'overview' | 'users' | 'commissions' | 'venues' | 'verifications' | 'reviews' | 'analytics' | 'reports' | 'settings' | 'profile';
type AdminReadSection = 'users' | 'venues';

const getAdminReadStorageKey = (adminId: number, section: AdminReadSection) =>
  `locyfy_admin_read_${adminId}_${section}`;

const loadAdminReadIds = (storageKey: string): Set<number> | null => {
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === null) return null;

    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed) || !parsed.every(
      (id): id is number => typeof id === 'number' && Number.isSafeInteger(id)
    )) {
      throw new Error(`Invalid admin read-state data for ${storageKey}.`);
    }

    return new Set(parsed);
  } catch (error) {
    console.error('Failed to load admin read-state:', error);
    return null;
  }
};

const saveAdminReadIds = (storageKey: string, ids: Set<number>) => {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...ids]));
  } catch (error) {
    console.error('Failed to save admin read-state:', error);
  }
};

const LEGACY_SERVICE_CATEGORIES = new Set([
  'PHOTOGRAPHY',
  'CATERING',
  'DECORATION',
  'ENTERTAINMENT',
  'PLANNING',
  'SOUND',
]);

// Roles an admin may assign from the dashboard (ADMIN is intentionally excluded)
const ASSIGNABLE_ROLES = ['CUSTOMER', 'PROVIDER'];

const normalizeAdminSearch = (value: string | number | null | undefined) =>
  String(value ?? '').trim().toLowerCase();

const matchesAdminSearch = (query: string, ...values: Array<string | number | null | undefined>) =>
  !query || values.some(value => normalizeAdminSearch(value).includes(query));

const isServiceListing = (listing: Venue): boolean => {
  if (listing.listing_type) {
    return listing.listing_type === 'SERVICE';
  }

  return Boolean(
    listing.vendor ||
    listing.vendor_name ||
    listing.capacity === 0 ||
    LEGACY_SERVICE_CATEGORIES.has(listing.category)
  );
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  venues: propVenues,
  vendors: propVendors,
  onToggleVerifyVenue: _onToggleVerifyVenue,
  onToggleVerifyVendor: _onToggleVerifyVendor,
  currentUser,
  onNavigateHome,
  homeRequest,
  searchQuery = '',
  onSearchChange,
  onLoginClick,
  onLogout,
  onDataChange,
}) => {
  const isAdmin = Boolean(currentUser && (
    currentUser.role === 'ADMIN' ||
    currentUser.is_staff ||
    currentUser.is_superuser
  ));

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? 'Good morning' : currentHour < 18 ? 'Good afternoon' : 'Good evening';
  const adminFirstName = currentUser?.first_name || currentUser?.username?.split('@')[0]?.split(/[._-]/)[0] || 'Admin';
  const adminFullName = [currentUser?.first_name, currentUser?.last_name].filter(Boolean).join(' ') || currentUser?.username?.split('@')[0] || 'Administrator';
  const currentUserAvatarUrl = cleanImageUrl(currentUser?.avatar_url);

  useEffect(() => {
    if (homeRequest) setActiveTab('overview');
  }, [homeRequest]);

  useEffect(() => {
    const closeAccountMenu = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setShowAccountMenu(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAccountMenu(false);
    };
    document.addEventListener('mousedown', closeAccountMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeAccountMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  const [loading, setLoading] = useState(false);
  const [refreshingRatings, setRefreshingRatings] = useState(false);

  // Data states
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [readUserIds, setReadUserIds] = useState<Set<number>>(() => new Set());
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [venues, setVenues] = useState<Venue[]>(propVenues);
  const [readVenueIds, setReadVenueIds] = useState<Set<number>>(() => new Set());
  const [vendors, setVendors] = useState<Vendor[]>(propVendors);
  const [venueOwners, setVenueOwners] = useState<VenueOwner[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [hasLoadedAdminData, setHasLoadedAdminData] = useState(false);
  const initializedReadStateForAdmin = useRef<number | null>(null);

  // Filter & Search states
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('ALL');
  const [userProviderTypeFilter, setUserProviderTypeFilter] = useState<'ALL' | 'VENUE' | 'VENDOR'>('ALL');

  const [commissionSearch, setCommissionSearch] = useState('');

  const [venueSearch, setVenueSearch] = useState('');
  const [venueTypeFilter, setVenueTypeFilter] = useState<'ALL' | 'VENUE' | 'VENDOR'>('ALL');
  const [venueCategoryFilter, setVenueCategoryFilter] = useState<string>('ALL');
  const [venueApprovalFilter, setVenueApprovalFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [inspectVenueModal, setInspectVenueModal] = useState<Venue | null>(null);
  const [inspectPortfolioIndex, setInspectPortfolioIndex] = useState<number | null>(null);
  const [rejectVenueModal, setRejectVenueModal] = useState<Venue | null>(null);
  const [venueRejectReason, setVenueRejectReason] = useState<string>('');
  const inspectPortfolioImages = (inspectVenueModal?.portfolio || [])
    .map(image => ({ ...image, safeUrl: cleanImageUrl(image.image_url) }))
    .filter(image => Boolean(image.safeUrl));
  const inspectedListingIsService = inspectVenueModal ? isServiceListing(inspectVenueModal) : false;
  const inspectServiceDetails = inspectedListingIsService && inspectVenueModal
    ? parseServiceDescription(inspectVenueModal.description || '')
    : null;
  const inspectServiceInclusions = inspectServiceDetails
    ? splitServiceList(inspectServiceDetails.inclusions)
    : [];
  const inspectServiceEquipment = inspectServiceDetails
    ? splitServiceList(inspectServiceDetails.equipment)
    : [];
  const inspectServiceMaxGuests = inspectServiceDetails?.maxGuests || (
    Number(inspectVenueModal?.capacity) > 0 ? `${inspectVenueModal?.capacity} Guests` : 'Not specified'
  );
  const inspectServiceFacts = inspectServiceDetails ? [
    { label: 'Service Coverage', value: inspectServiceDetails.coverage || inspectVenueModal?.location || 'Not specified' },
    {
      label: 'Max Guests / Customers',
      value: /guest/i.test(inspectServiceMaxGuests) || inspectServiceMaxGuests === 'Not specified'
        ? inspectServiceMaxGuests
        : `${inspectServiceMaxGuests} Guests`,
    },
    { label: 'Availability', value: inspectServiceDetails.availability || 'Not specified' },
    ...(inspectServiceDetails.eventTypes ? [{ label: 'Event Types', value: inspectServiceDetails.eventTypes }] : []),
    ...(inspectServiceDetails.duration ? [{ label: 'Duration', value: inspectServiceDetails.duration }] : []),
    ...(inspectServiceDetails.pricing ? [{ label: 'Legacy Pricing Basis', value: inspectServiceDetails.pricing }] : []),
  ] : [];

  useEffect(() => {
    if (inspectPortfolioIndex === null || inspectPortfolioImages.length === 0) return;
    const handleGalleryKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInspectPortfolioIndex(null);
      if (event.key === 'ArrowRight') {
        setInspectPortfolioIndex(index => index === null ? null : (index + 1) % inspectPortfolioImages.length);
      }
      if (event.key === 'ArrowLeft') {
        setInspectPortfolioIndex(index => index === null ? null : (index + inspectPortfolioImages.length - 1) % inspectPortfolioImages.length);
      }
    };
    window.addEventListener('keydown', handleGalleryKeys);
    return () => window.removeEventListener('keydown', handleGalleryKeys);
  }, [inspectPortfolioIndex, inspectPortfolioImages.length]);

  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewRatingFilter, setReviewRatingFilter] = useState<string>('ALL');

  const [verificationStatusFilter, setVerificationStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');

  // Verification Documents State
  const [verificationDocuments, setVerificationDocuments] = useState<VerificationDocument[]>([]);
  const [docSearch, setDocSearch] = useState('');
  const [docTypeFilter, setDocTypeFilter] = useState<string>('ALL');
  const [docStatusFilter, setDocStatusFilter] = useState<string>('ALL');
  const [rejectingDocModal, setRejectingDocModal] = useState<VerificationDocument | null>(null);
  const [docRejectionReason, setDocRejectionReason] = useState<string>('');
  const [docAdminNotes, setDocAdminNotes] = useState<string>('');
  const [submittingDocReview, setSubmittingDocReview] = useState(false);

  // Modals
  const [selectedAccount, setSelectedAccount] = useState<UnifiedAccount | null>(null);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [newRoleSelection, setNewRoleSelection] = useState<string>('CUSTOMER');
  const [deleteConfirm, setDeleteConfirm] = useState<{
    type: 'user' | 'venue' | 'review';
    id: number;
    title: string;
  } | null>(null);

  // Analytics Dashboard State
  const [analyticsData, setAnalyticsData] = useState<AdminAnalyticsData | null>(null);
  const [analyticsPreset, setAnalyticsPreset] = useState<string>('30d');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [analyticsLoading, setAnalyticsLoading] = useState<boolean>(false);

  const fetchAnalyticsData = async (preset: string = analyticsPreset, sDate: string = customStartDate, eDate: string = customEndDate) => {
    setAnalyticsLoading(true);
    try {
      const data = await ApiService.getAdminAnalytics({
        preset,
        start_date: sDate || undefined,
        end_date: eDate || undefined,
      });
      setAnalyticsData(data);
    } catch (e) {
      console.error('Failed to load admin analytics', e);
    } finally {
      setAnalyticsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'analytics' && isAdmin) {
      fetchAnalyticsData(analyticsPreset, customStartDate, customEndDate);
    }
  }, [activeTab, analyticsPreset]);

  // Initial load
  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    let loadSucceeded = false;
    try {
      const [fetchedStats, fetchedUsers, fetchedBookings, fetchedReviews, fetchedOwners, fetchedVendors, fetchedVenues, fetchedDocs] = await Promise.all([
        ApiService.getStats(),
        ApiService.getUsers(undefined, currentUser?.id),
        ApiService.getBookings(),
        ApiService.getReviews(),
        ApiService.getVenueOwners(),
        ApiService.getVendors({ all_status: true }),
        ApiService.getVenues({ all_status: true }),
        ApiService.getVerificationDocuments()
      ]);

      loadSucceeded = true;
      if (currentUser?.id && initializedReadStateForAdmin.current !== currentUser.id) {
        const userReadKey = getAdminReadStorageKey(currentUser.id, 'users');
        const venueReadKey = getAdminReadStorageKey(currentUser.id, 'venues');
        const storedUserIds = loadAdminReadIds(userReadKey);
        const storedVenueIds = loadAdminReadIds(venueReadKey);
        const initialReadUserIds = storedUserIds ?? new Set((fetchedUsers ?? []).map(user => user.id));
        const initialReadVenueIds = storedVenueIds ?? new Set((fetchedVenues ?? []).map(venue => venue.id));

        setReadUserIds(initialReadUserIds);
        setReadVenueIds(initialReadVenueIds);
        if (storedUserIds === null) saveAdminReadIds(userReadKey, initialReadUserIds);
        if (storedVenueIds === null) saveAdminReadIds(venueReadKey, initialReadVenueIds);
        initializedReadStateForAdmin.current = currentUser.id;
      }

      if (fetchedStats) setStats(fetchedStats);
      if (fetchedUsers) setUsers(fetchedUsers);
      if (fetchedBookings) setBookings(fetchedBookings);
      if (fetchedReviews) setReviews(fetchedReviews);
      if (fetchedOwners) setVenueOwners(fetchedOwners);
      if (fetchedVendors) setVendors(fetchedVendors);
      if (fetchedVenues) setVenues(fetchedVenues);
      if (fetchedDocs) setVerificationDocuments(fetchedDocs);
    } catch (err) {
      console.error('Failed to load admin data:', err);
      toast.error('Failed to load some dashboard data.');
    } finally {
      if (loadSucceeded) setHasLoadedAdminData(true);
      setLoading(false);
    }
  }, [currentUser?.id, isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadAdminData();
    }
  }, [isAdmin, loadAdminData]);

  useEffect(() => {
    if (!hasLoadedAdminData || !currentUser?.id || initializedReadStateForAdmin.current !== currentUser.id) return;

    if (activeTab === 'users') {
      const unreadIds = users.filter(user => !readUserIds.has(user.id)).map(user => user.id);
      if (unreadIds.length === 0) return;

      const updatedReadIds = new Set([...readUserIds, ...unreadIds]);
      setReadUserIds(updatedReadIds);
      saveAdminReadIds(getAdminReadStorageKey(currentUser.id, 'users'), updatedReadIds);
    } else if (activeTab === 'venues') {
      const unreadIds = venues.filter(venue => !readVenueIds.has(venue.id)).map(venue => venue.id);
      if (unreadIds.length === 0) return;

      const updatedReadIds = new Set([...readVenueIds, ...unreadIds]);
      setReadVenueIds(updatedReadIds);
      saveAdminReadIds(getAdminReadStorageKey(currentUser.id, 'venues'), updatedReadIds);
    }
  }, [
    activeTab,
    currentUser?.id,
    hasLoadedAdminData,
    readUserIds,
    readVenueIds,
    users,
    venues,
  ]);

  useEffect(() => realtimeClient.subscribe((event: RealtimeEvent) => {
    if (!isAdmin) return;

    const syncAdminEvent = async () => {
      try {
        if (event.type === 'CONNECTION_RESTORED') {
          await loadAdminData();
          return;
        }

        if (event.type === 'USER_CREATED' || event.type === 'USER_STATUS_UPDATED') {
          if (typeof event.user_id === 'number') {
            const user = await ApiService.getUserById(event.user_id);
            setUsers((current) => [
              user,
              ...current.filter((item) => item.id !== user.id),
            ]);
          }
          return;
        }

        if (event.type === 'USER_REMOVED' && typeof event.user_id === 'number') {
          setUsers((current) => current.filter((item) => item.id !== event.user_id));
          return;
        }

        if (
          event.type === 'NEW_BOOKING' ||
          event.type === 'BOOKING_STATUS_UPDATED' ||
          event.type === 'PAYMENT_STATUS_UPDATED'
        ) {
          if (event.booking_id) {
            const booking = await ApiService.getBookingById(event.booking_id);
            setBookings((current) => [
              booking,
              ...current.filter((item) => item.id !== booking.id),
            ]);
          }
          setStats(await ApiService.getStats());
          if (activeTab === 'analytics') void fetchAnalyticsData();
          return;
        }

        if (event.type === 'BOOKING_REMOVED' && event.booking_id) {
          setBookings((current) => current.filter((item) => item.id !== event.booking_id));
          setStats(await ApiService.getStats());
          return;
        }

        if (
          ['LISTING_CREATED', 'LISTING_UPDATED', 'LISTING_APPROVED', 'LISTING_REJECTED', 'LISTING_STATUS_UPDATED'].includes(event.type) &&
          event.listing_id
        ) {
          const listing = await ApiService.getVenueById(event.listing_id);
          setVenues((current) => [
            listing,
            ...current.filter((item) => item.id !== listing.id),
          ]);
          setStats(await ApiService.getStats());
          if (activeTab === 'analytics') void fetchAnalyticsData();
          return;
        }

        if (event.type === 'LISTING_REMOVED' && event.listing_id) {
          setVenues((current) => current.filter((item) => item.id !== event.listing_id));
          setStats(await ApiService.getStats());
          return;
        }

        if (event.type === 'NEW_REVIEW' || event.type === 'REVIEW_UPDATED') {
          if (event.review_id) {
            const review = await ApiService.getReviewById(event.review_id);
            setReviews((current) => [
              review,
              ...current.filter((item) => item.id !== review.id),
            ]);
          }
          setStats(await ApiService.getStats());
          if (activeTab === 'analytics') void fetchAnalyticsData();
          return;
        }

        if (event.type === 'REVIEW_REMOVED' && event.review_id) {
          setReviews((current) => current.filter((item) => item.id !== event.review_id));
          setStats(await ApiService.getStats());
          return;
        }

        if (event.type === 'NOTIFICATION_CREATED' && event.target_tab === 'verifications') {
          setVerificationDocuments(await ApiService.getVerificationDocuments());
        }
      } catch (error) {
        console.error(`Could not apply realtime admin update (${event.type}):`, error);
      }
    };

    void syncAdminEvent();
  }), [
    activeTab,
    analyticsPreset,
    customEndDate,
    customStartDate,
    isAdmin,
    loadAdminData,
  ]);

  const handleOpenNotification = (notification: NotificationItem) => {
    const adminTabs: AdminTab[] = [
      'overview', 'users', 'venues', 'verifications',
      'reviews', 'analytics', 'reports', 'commissions', 'settings', 'profile',
    ];
    if (notification.target_tab && adminTabs.includes(notification.target_tab as AdminTab)) {
      setActiveTab(notification.target_tab as AdminTab);
    } else {
      setActiveTab('overview');
    }
    void loadAdminData();
  };

  useEffect(() => {
    if (propVendors && propVendors.length > 0) setVendors(propVendors);
  }, [propVendors]);

  // Handle Refresh Ratings
  const handleRefreshRatings = async () => {
    setRefreshingRatings(true);
    const toastId = toast.loading('Recalculating review averages across platform...');
    try {
      const res = await ApiService.refreshAllRatings(currentUser?.id);
      if (res.success) {
        toast.success('Ratings & review statistics refreshed successfully!', { id: toastId });
        const [v, ven, s, r] = await Promise.all([
          ApiService.getVenues(),
          ApiService.getVendors(),
          ApiService.getStats(),
          ApiService.getReviews()
        ]);
        setVenues(v);
        setVendors(ven);
        setStats(s);
        setReviews(r);
      } else {
        toast.error(res.error || 'Failed to recalculate ratings.', { id: toastId });
      }
    } catch (e: any) {
      toast.error(e?.message || 'Error occurred while recalculating ratings.', { id: toastId });
    } finally {
      setRefreshingRatings(false);
    }
  };

  // User Management Handlers
  const handleToggleUserActive = async (user: User) => {
    const toastId = toast.loading(`${user.is_active !== false ? 'Deactivating' : 'Activating'} ${user.username}...`);
    try {
      const updated = await ApiService.toggleUserActive(user.id);
      if (updated) {
        setUsers(prev => prev.map(u => u.id === user.id ? updated : u));
        toast.success(`User ${updated.username} is now ${updated.is_active ? 'active' : 'deactivated'}.`, { id: toastId });
      } else {
        toast.error('Failed to update user status.', { id: toastId });
      }
    } catch {
      toast.error('Error updating user status.', { id: toastId });
    }
  };

  const handleSaveUserRole = async () => {
    if (!editingUser) return;

    if (editingUser.role === 'ADMIN' || !ASSIGNABLE_ROLES.includes(newRoleSelection)) {
      toast.error('Administrator roles cannot be assigned or changed from here.');
      return;
    }

    const toastId = toast.loading(`Updating role for ${editingUser.username}...`);
    try {
      const updated = await ApiService.updateUserRole(editingUser.id, newRoleSelection);
      if (updated) {
        setUsers(prev => prev.map(u => u.id === editingUser.id ? updated : u));
        toast.success(`Role updated to ${updated.role} successfully!`, { id: toastId });
        setEditingUser(null);
      } else {
        toast.error('Failed to update role.', { id: toastId });
      }
    } catch {
      toast.error('Error updating role.', { id: toastId });
    }
  };

  const handleDeleteUser = async (id: number) => {
    const toastId = toast.loading('Deleting user account...');
    try {
      const ok = await ApiService.deleteUser(id);
      if (ok) {
        setUsers(prev => prev.filter(u => u.id !== id));
        toast.success('User deleted successfully.', { id: toastId });
      } else {
        toast.error('Failed to delete user.', { id: toastId });
      }
    } catch {
      toast.error('Error deleting user.', { id: toastId });
    } finally {
      setDeleteConfirm(null);
    }
  };

  // Venue Moderation Handlers
  const handleToggleVenueAvailability = async (venueId: number) => {
    try {
      const ok = await ApiService.toggleVenueAvailability(venueId);
      if (ok) {
        setVenues(prev => prev.map(v => v.id === venueId ? { ...v, is_available: !v.is_available } : v));
        toast.success('Venue availability updated.');
        onDataChange?.();
      } else {
        toast.error('Failed to update availability.');
      }
    } catch {
      toast.error('Error updating availability.');
    }
  };

  const handleDeleteVenue = async (id: number, title: string) => {
    const toastId = toast.loading('Deleting venue listing...');
    try {
      const ok = await ApiService.deleteVenue(id);
      if (ok) {
        setVenues(prev => prev.filter(v => v.id !== id));
        showListingDeletedToast(title, toastId);
        const updatedStats = await ApiService.getStats();
        if (updatedStats) setStats(updatedStats);
        onDataChange?.();
      } else {
        toast.error('Failed to delete venue.', { id: toastId });
      }
    } catch {
      toast.error('Error deleting venue.', { id: toastId });
    } finally {
      setDeleteConfirm(null);
    }
  };

  // Review Handlers
  const handleDeleteReview = async (id: number) => {
    const toastId = toast.loading('Deleting review...');
    try {
      const ok = await ApiService.deleteReview(id);
      if (ok) {
        setReviews(prev => prev.filter(r => r.id !== id));
        toast.success('Review removed and ratings updated.', { id: toastId });
        // Re-fetch venue and vendor lists to get updated ratings
        const [v, ven, s] = await Promise.all([
          ApiService.getVenues(),
          ApiService.getVendors(),
          ApiService.getStats()
        ]);
        setVenues(v);
        setVendors(ven);
        if (s) setStats(s);
      } else {
        setReviews(prev => prev.filter(r => r.id !== id));
        toast.success('Review removed from listing.', { id: toastId });
      }
    } catch {
      setReviews(prev => prev.filter(r => r.id !== id));
      toast.success('Review removed from listing.', { id: toastId });
    } finally {
      setDeleteConfirm(null);
    }
  };

  // Verification Queue Handlers
  const getListingDocuments = (listing: Venue) =>
    verificationDocuments.filter(document => document.listing === listing.id);

  const hasApprovedListingDocument = (listing: Venue) =>
    getListingDocuments(listing).some(document => document.status === 'APPROVED' && document.is_currently_valid);

  const openRejectVerificationDocument = (document: VerificationDocument) => {
    setRejectingDocModal(document);
    setDocRejectionReason('');
    setDocAdminNotes('');
  };

  const handlePreviewVerificationDocument = async (document: VerificationDocument) => {
    const previewWindow = window.open('about:blank', '_blank');
    if (!previewWindow) {
      toast.error('Allow pop-ups to preview verification documents.');
      return;
    }
    previewWindow.opener = null;
    previewWindow.document.title = 'Loading verification document...';
    previewWindow.document.body.textContent = 'Loading verification document...';

    try {
      const file = await ApiService.getVerificationDocumentFile(document.id);
      const fileUrl = URL.createObjectURL(file);
      previewWindow.location.href = fileUrl;
      const cleanup = window.setInterval(() => {
        if (previewWindow.closed) {
          URL.revokeObjectURL(fileUrl);
          window.clearInterval(cleanup);
        }
      }, 1000);
    } catch (error) {
      previewWindow.close();
      toast.error(error instanceof Error ? error.message : 'Failed to load verification document.');
    }
  };

  const handleApproveVerificationDocument = async (document: VerificationDocument) => {
    const result = await ApiService.approveVerificationDocument(
      document.id,
      'Approved by Administrator'
    );
    if (!result.success || !result.data) {
      toast.error(result.error || 'Failed to approve document.');
      return;
    }

    const approvedDocument = result.data;
    setVerificationDocuments(previous => previous.map(item =>
      item.id === document.id ? approvedDocument : item
    ));
    toast.success(`Document '${document.title || document.document_type_display}' approved.`);
    void loadAdminData();
    onDataChange?.();
  };

  const handleApproveAccount = async (account: UnifiedAccount) => {
    const toastId = toast.loading(`Approving ${account.business_name}...`);
    try {
      if (account.account_type === 'Vendor') {
        const approvedVendor = await ApiService.setVendorVerificationStatus(account.id, 'APPROVED');
        setVendors(prev => prev.map(v => v.id === account.id ? approvedVendor : v));
      } else {
        const approvedOwner = await ApiService.setVenueOwnerVerificationStatus(account.id, 'APPROVED');
        setVenueOwners(prev => prev.map(o => o.id === account.id ? approvedOwner : o));
      }

      // Refresh linked listings without approving them; listing review remains a separate step.
      ApiService.getVenues({ all_status: true }).then(freshVenues => {
        if (freshVenues && freshVenues.length > 0) setVenues(freshVenues);
      });

      if (selectedAccount && selectedAccount.id === account.id) {
        setSelectedAccount(prev => prev ? { ...prev, verification_status: 'APPROVED', is_verified: true } : null);
      }
      toast.success(`${account.business_name} approved with verified badge!`, { id: toastId });
      const updatedStats = await ApiService.getStats();
      if (updatedStats) setStats(updatedStats);
      onDataChange?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to approve account.', { id: toastId });
    }
  };

  const handleRejectAccount = async (account: UnifiedAccount) => {
    const toastId = toast.loading(`Rejecting ${account.business_name}...`);
    try {
      if (account.account_type === 'Vendor') {
        const res = await ApiService.setVendorVerificationStatus(account.id, 'REJECTED');
        if (res) {
          setVendors(prev => prev.map(v => v.id === account.id ? { ...v, verification_status: 'REJECTED', is_verified: false } : v));
        } else {
          setVendors(prev => prev.map(v => v.id === account.id ? { ...v, verification_status: 'REJECTED', is_verified: false } : v));
        }
      } else {
        const res = await ApiService.setVenueOwnerVerificationStatus(account.id, 'REJECTED');
        if (res) {
          setVenueOwners(prev => prev.map(o => o.id === account.id ? { ...o, verification_status: 'REJECTED', is_verified: false } : o));
        } else {
          setVenueOwners(prev => prev.map(o => o.id === account.id ? { ...o, verification_status: 'REJECTED', is_verified: false } : o));
        }
      }

      // Interconnect: sync all venues and services linked to this rejected provider
      setVenues(prev => prev.map(v => {
        const vOwnerId = typeof v.owner === 'object' ? (v.owner as any)?.id : v.owner;
        const vVendorId = typeof v.vendor === 'object' ? (v.vendor as any)?.id : v.vendor;
        if ((account.account_type === 'Vendor' && vVendorId === account.id) ||
          (account.account_type === 'Venue Owner' && vOwnerId === account.id)) {
          return { ...v, is_verified: false };
        }
        return v;
      }));

      if (selectedAccount && selectedAccount.id === account.id) {
        setSelectedAccount(prev => prev ? { ...prev, verification_status: 'REJECTED', is_verified: false } : null);
      }
      toast.success(`${account.business_name} application marked as rejected.`, { id: toastId });
      const updatedStats = await ApiService.getStats();
      if (updatedStats) setStats(updatedStats);
      onDataChange?.();
    } catch {
      toast.error('Failed to reject account.', { id: toastId });
    }
  };

  // Normalize Unified Accounts for Verification
  const unifiedAccounts: UnifiedAccount[] = [
    ...vendors.map(v => ({
      id: v.id,
      business_name: v.business_name,
      account_type: 'Vendor' as const,
      category_or_type: v.vendor_type_display || v.vendor_type,
      location: v.location,
      address: v.address,
      description: v.description,
      email: v.contact_email,
      phone: v.contact_phone,
      years_in_business: v.years_in_business,
      website_url: v.website_url,
      logo_url: v.logo_url,
      verification_status: (v.verification_status || (v.is_verified ? 'APPROVED' : 'PENDING')) as VerificationStatus,
      is_verified: v.is_verified,
      created_at: v.created_at,
      rawItem: v,
    })),
    ...venueOwners.map(o => ({
      id: o.id,
      business_name: o.business_name,
      account_type: 'Venue Owner' as const,
      category_or_type: o.business_type || 'Event Venue',
      location: o.location || '',
      address: o.address,
      description: o.description,
      email: o.contact_email,
      phone: o.contact_phone,
      years_in_business: o.years_in_business,
      website_url: o.website_url,
      logo_url: o.logo_url,
      verification_status: (o.verification_status || (o.is_verified ? 'APPROVED' : 'PENDING')) as VerificationStatus,
      is_verified: o.is_verified,
      created_at: o.created_at,
      rawItem: o,
    })),
  ];

  const filteredAccounts = unifiedAccounts.filter(acc => {
    if (verificationStatusFilter !== 'ALL' && acc.verification_status !== verificationStatusFilter) return false;
    return true;
  });

  const pendingVerificationCount = unifiedAccounts.filter(a => a.verification_status === 'PENDING').length;
  const pendingDocumentCount = verificationDocuments.filter(document => document.status === 'PENDING').length;
  const documentQuery = normalizeAdminSearch(docSearch);
  const filteredVerificationDocuments = verificationDocuments.filter(doc => {
    if (docStatusFilter !== 'ALL' && doc.status !== docStatusFilter) return false;
    if (docTypeFilter !== 'ALL' && doc.document_type !== docTypeFilter) return false;
    if (!matchesAdminSearch(
      documentQuery,
      doc.id,
      doc.user_name,
      doc.business_name,
      doc.title,
      doc.document_type,
      doc.document_type_display,
      doc.listing_title,
    )) return false;
    return true;
  });

  // Filtered lists
  const listingTypesByUserId = new Map<number, { venue: boolean; service: boolean }>();
  venues.forEach(listing => {
    if (listing.owner_user_id == null) return;

    const userId = Number(listing.owner_user_id);
    const listingTypes = listingTypesByUserId.get(userId) || { venue: false, service: false };
    if (isServiceListing(listing)) {
      listingTypes.service = true;
    } else {
      listingTypes.venue = true;
    }
    listingTypesByUserId.set(userId, listingTypes);
  });

  const hasVenueOwnerProfile = (user: User) =>
    venueOwners.some(owner => Number(owner.user) === user.id);
  const hasVendorProfile = (user: User) =>
    vendors.some(vendor => Number(vendor.user) === user.id);

  const isVenueOwnerUser = (user: User) => Boolean(
    listingTypesByUserId.has(user.id)
      ? listingTypesByUserId.get(user.id)?.venue
      : user.role === 'VENUE_OWNER' ||
      (user.is_venue_owner && !user.is_vendor) ||
      (hasVenueOwnerProfile(user) && !hasVendorProfile(user))
  );
  const isVendorUser = (user: User) => Boolean(
    listingTypesByUserId.has(user.id)
      ? listingTypesByUserId.get(user.id)?.service
      : user.role === 'VENDOR' ||
      (user.is_vendor && !user.is_venue_owner) ||
      (hasVendorProfile(user) && !hasVenueOwnerProfile(user))
  );
  const isBusinessUser = (user: User) =>
    user.is_provider === true ||
    ['PROVIDER', 'VENDOR', 'VENUE_OWNER'].includes(user.role) ||
    user.is_vendor === true ||
    user.is_venue_owner === true ||
    hasVendorProfile(user) ||
    hasVenueOwnerProfile(user);
  const hasApprovedBusinessProfile = (user: User) =>
    vendors.some(vendor =>
      Number(vendor.user) === user.id &&
      vendor.is_verified &&
      vendor.verification_status === 'APPROVED'
    ) ||
    venueOwners.some(owner =>
      Number(owner.user) === user.id &&
      owner.is_verified &&
      owner.verification_status === 'APPROVED'
    );
  const isUserActiveInAdminList = (user: User) =>
    user.is_active !== false &&
    (!isBusinessUser(user) || hasApprovedBusinessProfile(user));

  const userQuery = normalizeAdminSearch(userSearch);
  const filteredUsers = users.filter(u => {
    if (userRoleFilter !== 'ALL' && u.role !== userRoleFilter) return false;
    if (userProviderTypeFilter === 'VENUE' && !isVenueOwnerUser(u)) return false;
    if (userProviderTypeFilter === 'VENDOR' && !isVendorUser(u)) return false;
    if (!matchesAdminSearch(
      userQuery,
      u.id,
      `${u.first_name || ''} ${u.last_name || ''}`,
      u.first_name,
      u.last_name,
      u.email,
      u.username,
    )) return false;
    return true;
  });

  const commissionQuery = normalizeAdminSearch(commissionSearch);
  const filteredCommissionBookings = bookings.filter(booking => {
    return matchesAdminSearch(commissionQuery,
      booking.id.toString(),
      booking.event_title,
      booking.customer_name,
      booking.customer_email,
      booking.venue_details?.title,
      booking.vendor_details?.business_name,
    );
  });
  const recordedCommissionTotal = bookings.reduce(
    (total, booking) => total + Number(booking.payment_breakdown?.commission_amount || 0),
    0,
  );
  const estimatedCommissionTotal = bookings.reduce(
    (total, booking) => total + (
      booking.payment_breakdown ? 0 : Number(booking.simulated_payment?.commission_estimate || 0)
    ),
    0,
  );

  const usersById = new Map(users.map(user => [user.id, user]));

  const venueQuery = normalizeAdminSearch(venueSearch);
  const filteredVenues = venues.filter(v => {
    const isVendorListing = isServiceListing(v);
    if (venueTypeFilter === 'VENUE' && isVendorListing) return false;
    if (venueTypeFilter === 'VENDOR' && !isVendorListing) return false;
    if (venueCategoryFilter !== 'ALL' && v.category !== venueCategoryFilter) return false;
    const status = v.approval_status || (v.is_verified ? 'APPROVED' : 'PENDING');
    if (venueApprovalFilter !== 'ALL' && status !== venueApprovalFilter) return false;
    if (!matchesAdminSearch(
      venueQuery,
      v.id,
      v.title,
      v.location,
      v.owner_name,
      v.vendor_name,
      v.category_display,
    )) return false;
    return true;
  });

  const reviewQuery = normalizeAdminSearch(reviewSearch);
  const filteredReviews = reviews.filter(r => {
    if (reviewRatingFilter !== 'ALL' && r.rating !== parseInt(reviewRatingFilter)) return false;
    if (!matchesAdminSearch(reviewQuery, r.id, r.user_name, r.comment, r.target_name, r.rating)) return false;
    return true;
  });

  if (!isAdmin) {
    return (
      <div style={{
        minHeight: '80vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 24px',
        background: '#f8fafc',
      }}>
        <div style={{
          maxWidth: '540px',
          width: '100%',
          background: '#ffffff',
          borderRadius: '24px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.05), 0 8px 10px -6px rgba(0, 0, 0, 0.02)',
          padding: '48px 36px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}>
          <div style={{
            width: '76px',
            height: '76px',
            borderRadius: '22px',
            background: '#fee2e2',
            color: '#dc2626',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '22px',
            boxShadow: '0 8px 16px rgba(220, 38, 38, 0.12)',
          }}>
            <ShieldAlert size={40} />
          </div>

          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 14px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '999px',
            color: '#b91c1c',
            fontSize: '0.78rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            marginBottom: '14px',
          }}>
            <Lock size={13} /> Administrator Authorization Required
          </div>

          <h2 style={{ fontSize: '1.65rem', fontWeight: 800, color: '#0f172a', margin: '0 0 12px', letterSpacing: '-0.5px' }}>
            Restricted Admin Portal
          </h2>

          <p style={{ color: '#64748b', fontSize: '0.94rem', lineHeight: 1.6, margin: '0 0 28px' }}>
            {currentUser ? (
              <>
                You are currently signed in as <strong style={{ color: '#0f172a' }}>{currentUser.email}</strong> (Role: <span style={{ color: '#0d8a73', fontWeight: 700 }}>{currentUser.role}</span>). Only platform administrators have permission to access the Administrator Dashboard.
              </>
            ) : (
              <>
                Only platform administrators can access this section. Please sign in with your verified administrator credentials to view management and operations tools.
              </>
            )}
          </p>

          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', justifyContent: 'center', width: '100%' }}>
            {onNavigateHome && (
              <button
                onClick={onNavigateHome}
                style={{
                  padding: '12px 22px',
                  borderRadius: '12px',
                  background: '#ffffff',
                  border: '1px solid #cbd5e1',
                  color: '#475569',
                  fontWeight: 600,
                  fontSize: '0.92rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'all 0.15s ease',
                }}
              >
                <ArrowLeft size={16} /> Return to Home
              </button>
            )}

            <button
              onClick={() => {
                if (onLoginClick) onLoginClick();
              }}
              style={{
                padding: '12px 24px',
                borderRadius: '12px',
                background: '#0d8a73',
                border: 'none',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.92rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 10px rgba(13, 138, 115, 0.25)',
                transition: 'all 0.15s ease',
              }}
            >
              <ShieldCheck size={18} /> {currentUser ? 'Switch to Admin Account' : 'Log In as Administrator'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-dashboard-wrapper">
      {/* 1. Left Fixed Sidebar */}
      <AdminSidebar
        activeItem={activeTab as AdminMenuItemId}
        onSelectItem={(item) => setActiveTab(item as AdminTab)}
        onLogout={onLogout}
        isMobileOpen={isMobileSidebarOpen}
        onToggleMobile={() => setIsMobileSidebarOpen(prev => !prev)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapsed={() => setIsSidebarCollapsed(prev => !prev)}
        badgeCounts={{
          users: users.filter(user => !readUserIds.has(user.id)).length,
          venues: venues.filter(venue => !readVenueIds.has(venue.id)).length,
          verifications: pendingVerificationCount,
        }}
      />

      {/* 2. Main Viewport (Scrolls independently) */}
      <div
        className="admin-main-viewport"
        onClick={() => {
          if (isMobileSidebarOpen) setIsMobileSidebarOpen(false);
        }}
      >
        <header className="admin-topbar">
          <button
            className="admin-mobile-toggle-btn"
            onClick={() => {
              setIsSidebarCollapsed(false);
              setIsMobileSidebarOpen(true);
            }}
            aria-label="Open sidebar menu"
          >
            <Menu size={20} />
          </button>
          <div className="admin-topbar-search">
            <input
              type="search"
              aria-label="Search venues, services, or listings"
              placeholder="Search your venues, services, or listings..."
              value={searchQuery}
              onChange={(event) => onSearchChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  setVenueSearch(searchQuery.trim());
                  setActiveTab('venues');
                  onDataChange?.();
                }
              }}
            />
            <button
              type="button"
              className="dashboard-search-submit"
              onClick={() => {
                setVenueSearch(searchQuery.trim());
                setActiveTab('venues');
                onDataChange?.();
              }}
              aria-label="Search venues and services"
              title="Search listings"
            >
              <Search size={18} />
            </button>
          </div>
          <div className="admin-topbar-actions">
            <NotificationBell
              userId={currentUser?.id}
              onOpenNotification={handleOpenNotification}
            />
            <div className="admin-account-menu-wrap" ref={accountMenuRef}>
              <button
                type="button"
                className="admin-profile-btn"
                onClick={() => setShowAccountMenu((showing) => !showing)}
                aria-label="Open account menu"
                aria-expanded={showAccountMenu}
                title="Account menu"
              >
                <span className="admin-profile-avatar">
                  {currentUserAvatarUrl ? <img src={currentUserAvatarUrl} alt="" /> : <UserIcon size={17} />}
                </span>
                <ChevronDown size={15} />
              </button>
              {showAccountMenu && (
                <div className="admin-account-menu">
                  <div className="admin-account-menu-heading">
                    <strong>{currentUser?.first_name || currentUser?.username || 'Administrator'}</strong>
                    <span>{currentUser?.email || 'admin@locyfy.com'}</span>
                  </div>
                  <button type="button" className="admin-account-logout" onClick={onLogout}>
                    <LogOut size={16} /> Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="admin-dashboard-container">
          {loading && (
            <div style={{ textAlign: 'center', padding: '12px 20px', background: '#f0fdfa', border: '1px solid #ccfbf1', borderRadius: '10px', color: '#0d8a73', fontWeight: 600, fontSize: '0.88rem', marginBottom: '20px' }}>
              Refreshing platform data and user accounts...
            </div>
          )}

          {/* TAB 1: OVERVIEW & ANALYTICS */}
          {activeTab === 'overview' && (
            <div>
              <div className="admin-dashboard-welcome">
                <div className="admin-dashboard-welcome-content">
                  <h1>{greeting}, {adminFirstName}</h1>
                  <p>Here’s what’s happening across your platform today.</p>
                </div>
                <div className="admin-dashboard-welcome-image" aria-hidden="true" />
              </div>

              {/* Metrics Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '18px',
                marginBottom: '32px',
              }}>
                {/* Total Revenue */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Platform Commission</span>
                    <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#ecfdf5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <DollarSign size={20} />
                    </div>
                  </div>
                  <div style={{ fontSize: '1.85rem', fontWeight: 800, color: '#1e293b', marginTop: '12px' }}>
                    KES {(stats?.total_commission ?? stats?.commission_revenue ?? stats?.total_revenue ?? 0).toLocaleString()}
                  </div>
                </div>

                {/* Total Users */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Users</span>
                    <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#f5f3ff', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Users size={20} />
                    </div>
                  </div>
                  <div style={{ fontSize: '1.85rem', fontWeight: 800, color: '#1e293b', marginTop: '12px' }}>
                    {stats?.total_users ?? users.length}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', marginTop: '6px', fontSize: '0.75rem', color: '#64748b' }}>
                    <span><strong>{stats?.total_customers ?? users.filter(u => u.role === 'CUSTOMER' && !u.is_staff).length}</strong> Clients</span> •
                    <span><strong>{stats?.total_providers ?? users.filter(u => (u.role === 'PROVIDER' || u.is_vendor || u.is_venue_owner) && !u.is_staff).length}</strong> Providers</span>
                  </div>
                </div>

                {/* Pending Verifications */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Pending Review</span>
                    <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#fef3c7', color: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Clock size={20} />
                    </div>
                  </div>
                  <div style={{ fontSize: '1.85rem', fontWeight: 800, color: '#d97706', marginTop: '12px' }}>
                    {pendingVerificationCount}
                  </div>
                  <button
                    onClick={() => setActiveTab('verifications')}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      marginTop: '6px',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: '#0d8a73',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    Review Applications <ArrowUpRight size={14} />
                  </button>
                </div>

              </div>

              {/* Pending Provider Verifications */}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '24px' }}>
                {/* Pending Provider Verifications Box */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
                    <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Businesses Awaiting Review</h3>
                    <button
                      onClick={() => setActiveTab('verifications')}
                      style={{ background: 'none', border: 'none', color: '#0d8a73', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
                    >
                      Go to Queue ({pendingVerificationCount}) →
                    </button>
                  </div>

                  {pendingVerificationCount === 0 ? (
                    <div style={{ textAlign: 'center', padding: '36px 0', color: '#059669' }}>
                      <CheckCircle2 size={36} style={{ margin: '0 auto 8px' }} />
                      <p style={{ margin: 0, fontWeight: 700, fontSize: '0.95rem' }}>All Caught Up!</p>
                      <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '0.82rem' }}>No pending businesses awaiting approval.</p>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {unifiedAccounts.filter(a => a.verification_status === 'PENDING').slice(0, 5).map(acc => (
                        <div
                          key={`${acc.account_type}-${acc.id}`}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '12px',
                            border: '1px solid #fef3c7',
                            background: '#fffbeb',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.9rem' }}>
                              {acc.business_name}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: '#78350f', marginTop: '2px' }}>
                              Provider • {acc.category_or_type} • {acc.location}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              onClick={() => setSelectedAccount(acc)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                background: '#0d8a73',
                                color: '#ffffff',
                                border: 'none',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              Inspect
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: USERS MANAGEMENT */}
          {activeTab === 'users' && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              {/* Header & Filters */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
                <div>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Registered User Accounts</h2>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>View, activate, deactivate, or modify access levels for platform accounts.</p>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* Type Filter Buttons */}
                  <div style={{ display: 'flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px', gap: '2px' }}>
                    <button
                      type="button"
                      onClick={() => setUserProviderTypeFilter('ALL')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: userProviderTypeFilter === 'ALL' ? '#0d9488' : 'transparent',
                        color: userProviderTypeFilter === 'ALL' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      All ({users.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserProviderTypeFilter('VENUE')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: userProviderTypeFilter === 'VENUE' ? '#0d9488' : 'transparent',
                        color: userProviderTypeFilter === 'VENUE' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      Venues & Spaces ({users.filter(isVenueOwnerUser).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserProviderTypeFilter('VENDOR')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: userProviderTypeFilter === 'VENDOR' ? '#0d9488' : 'transparent',
                        color: userProviderTypeFilter === 'VENDOR' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      Vendor Services ({users.filter(isVendorUser).length})
                    </button>
                  </div>

                  <div className="admin-dashboard-search-field">
                    <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="search"
                      aria-label="Search users"
                      placeholder="Search name, username, email..."
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      style={{
                        padding: '8px 14px 8px 36px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.85rem',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <select
                    value={userRoleFilter}
                    onChange={(e) => setUserRoleFilter(e.target.value)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      background: '#fff',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    <option value="ALL">All Roles</option>
                    <option value="CUSTOMER">Customers</option>
                    <option value="PROVIDER">Business Providers</option>
                    <option value="ADMIN">Administrators</option>
                  </select>
                </div>
              </div>

              {/* Users Table */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', color: '#64748b' }}>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>User / Email</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Assigned Role</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Joined Date</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Status</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ padding: '36px', textAlign: 'center', color: '#94a3b8' }}>
                          No users match your filter criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map(u => (
                        <tr key={u.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '14px 16px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#ccfbf1', color: '#0d8a73', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.9rem' }}>
                                {u.username[0]?.toUpperCase() || 'U'}
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, color: '#1e293b' }}>
                                  {u.first_name ? `${u.first_name} ${u.last_name || ''}` : u.username}
                                </div>
                                <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{u.email || u.username}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '14px 16px' }}>
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              background: u.role === 'ADMIN' ? '#f5f3ff' : u.role === 'PROVIDER' ? '#ecfdf5' : '#eff6ff',
                              color: u.role === 'ADMIN' ? '#7c3aed' : u.role === 'PROVIDER' ? '#059669' : '#2563eb',
                            }}>
                              {u.role === 'ADMIN' && <Shield size={12} />}
                              {u.role}
                            </span>
                          </td>
                          <td style={{ padding: '14px 16px', color: '#64748b', fontSize: '0.82rem' }}>
                            {u.date_joined ? new Date(u.date_joined).toLocaleDateString() : 'N/A'}
                          </td>
                          <td style={{ padding: '14px 16px' }}>
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              background: isUserActiveInAdminList(u) ? '#ecfdf5' : '#fee2e2',
                              color: isUserActiveInAdminList(u) ? '#059669' : '#dc2626',
                            }}>
                              {isUserActiveInAdminList(u) ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '8px' }}>
                              <button
                                onClick={() => {
                                  setEditingUser(u);
                                  setNewRoleSelection(u.role || 'CUSTOMER');
                                }}
                                disabled={u.role === 'ADMIN'}
                                title={u.role === 'ADMIN' ? 'Administrator roles cannot be changed here' : 'Edit Role'}
                                style={{
                                  padding: '6px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  background: '#fff',
                                  color: '#334155',
                                  cursor: u.role === 'ADMIN' ? 'not-allowed' : 'pointer',
                                  opacity: u.role === 'ADMIN' ? 0.45 : 1,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontSize: '0.75rem',
                                  fontWeight: 600,
                                }}
                              >
                                <Edit3 size={13} /> Edit Role
                              </button>

                              <button
                                onClick={() => handleToggleUserActive(u)}
                                title={u.is_active !== false ? 'Deactivate Account' : 'Activate Account'}
                                style={{
                                  padding: '6px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  background: u.is_active !== false ? '#fff1f2' : '#ecfdf5',
                                  color: u.is_active !== false ? '#e11d48' : '#059669',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontSize: '0.75rem',
                                  fontWeight: 600,
                                }}
                              >
                                {u.is_active !== false ? <UserX size={13} /> : <UserCheck size={13} />}
                                {u.is_active !== false ? 'Deactivate' : 'Activate'}
                              </button>

                              <button
                                onClick={() => setDeleteConfirm({ type: 'user', id: u.id, title: u.username })}
                                title="Delete User"
                                style={{
                                  padding: '6px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #fecdd3',
                                  background: '#fff',
                                  color: '#ef4444',
                                  cursor: 'pointer',
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'commissions' && (
            <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '22px' }}>
                <div>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Booking Commissions</h2>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>
                    Read-only commission records by listing. Booking approvals and changes remain with the customer and provider.
                  </p>
                </div>
                <div className="admin-dashboard-search-field">
                  <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="search"
                    placeholder="Search booking or listing..."
                    value={commissionSearch}
                    onChange={(event) => setCommissionSearch(event.target.value)}
                    aria-label="Search booking commissions"
                    style={{ padding: '8px 14px 8px 36px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', outline: 'none' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '22px' }}>
                <div style={{ padding: '18px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '12px' }}>
                  <div style={{ color: '#166534', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase' }}>Recorded Commission</div>
                  <div style={{ color: '#15803d', fontSize: '1.6rem', fontWeight: 800, marginTop: '6px' }}>KES {recordedCommissionTotal.toLocaleString()}</div>
                  <div style={{ color: '#64748b', fontSize: '0.75rem', marginTop: '4px' }}>From recorded payment breakdowns</div>
                </div>
                <div style={{ padding: '18px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px' }}>
                  <div style={{ color: '#92400e', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase' }}>Simulated Estimates</div>
                  <div style={{ color: '#b45309', fontSize: '1.6rem', fontWeight: 800, marginTop: '6px' }}>KES {estimatedCommissionTotal.toLocaleString()}</div>
                  <div style={{ color: '#64748b', fontSize: '0.75rem', marginTop: '4px' }}>Shown separately; not counted as collected</div>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', color: '#64748b' }}>
                      <th style={{ padding: '12px 14px', fontWeight: 700 }}>Booking</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700 }}>Booked Listing</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700 }}>Customer</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700 }}>Event Date</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700 }}>Booking Status</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, textAlign: 'right' }}>Customer Paid</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, textAlign: 'right' }}>Commission</th>
                      <th style={{ padding: '12px 14px', fontWeight: 700, textAlign: 'right' }}>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCommissionBookings.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '36px', textAlign: 'center', color: '#94a3b8' }}>
                          {bookings.length === 0 ? 'No booking records are available.' : 'No bookings match your search.'}
                        </td>
                      </tr>
                    ) : filteredCommissionBookings.map((booking) => {
                      const recordedPayment = booking.payment_breakdown;
                      const simulatedPayment = recordedPayment ? null : booking.simulated_payment;
                      const listingName = booking.venue_details?.title
                        || booking.vendor_details?.business_name
                        || (booking.venue ? `Venue #${booking.venue}` : booking.vendor ? `Provider #${booking.vendor}` : 'Listing unavailable');

                      return (
                        <tr key={booking.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '14px', color: '#1e293b' }}>
                            <strong>#{booking.id}</strong>
                            <div style={{ color: '#64748b', fontSize: '0.78rem' }}>{booking.event_title}</div>
                          </td>
                          <td style={{ padding: '14px', color: '#334155' }}>{listingName}</td>
                          <td style={{ padding: '14px', color: '#334155' }}>{booking.customer_name || booking.customer_full_name || '—'}</td>
                          <td style={{ padding: '14px', color: '#64748b' }}>{booking.event_date || '—'}</td>
                          <td style={{ padding: '14px', color: '#64748b' }}>{booking.status}</td>
                          <td style={{ padding: '14px', textAlign: 'right', color: '#334155' }}>
                            {recordedPayment ? `KES ${Number(recordedPayment.customer_paid).toLocaleString()}` : '—'}
                          </td>
                          <td style={{ padding: '14px', textAlign: 'right', fontWeight: 700, color: recordedPayment ? '#15803d' : simulatedPayment ? '#b45309' : '#64748b' }}>
                            {recordedPayment
                              ? `KES ${Number(recordedPayment.commission_amount).toLocaleString()}`
                              : simulatedPayment
                                ? `KES ${Number(simulatedPayment.commission_estimate).toLocaleString()} (est.)`
                                : 'No payment record'}
                          </td>
                          <td style={{ padding: '14px', textAlign: 'right' }}>
                            <button
                              type="button"
                              onClick={() => setSelectedBooking(booking)}
                              style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', color: '#334155', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600 }}
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB 4: VENUES & SPACES MODERATION */}
          {activeTab === 'venues' && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
                <div>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Provider Listings & Catalog</h2>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Moderate all provider spaces and vendor service offerings, verify listings, and control live customer visibility.</p>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* Type Filter Buttons */}
                  <div style={{ display: 'flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px', gap: '2px' }}>
                    <button
                      type="button"
                      onClick={() => setVenueTypeFilter('ALL')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: venueTypeFilter === 'ALL' ? '#0d9488' : 'transparent',
                        color: venueTypeFilter === 'ALL' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      All ({venues.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVenueTypeFilter('VENUE')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: venueTypeFilter === 'VENUE' ? '#0d9488' : 'transparent',
                        color: venueTypeFilter === 'VENUE' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      Venues & Spaces ({venues.filter(v => !isServiceListing(v)).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVenueTypeFilter('VENDOR')}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: venueTypeFilter === 'VENDOR' ? '#0d9488' : 'transparent',
                        color: venueTypeFilter === 'VENDOR' ? '#ffffff' : '#64748b',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      Vendor Services ({venues.filter(isServiceListing).length})
                    </button>
                  </div>
                  <div className="admin-dashboard-search-field">
                    <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="search"
                      aria-label="Search provider listings"
                      placeholder="Search listing, provider, location..."
                      value={venueSearch}
                      onChange={(e) => setVenueSearch(e.target.value)}
                      style={{
                        padding: '8px 14px 8px 36px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.85rem',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <select
                    value={venueCategoryFilter}
                    onChange={(e) => setVenueCategoryFilter(e.target.value)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      background: '#fff',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    <option value="ALL">All Categories</option>
                    <option value="WEDDING">Wedding Gardens & Halls</option>
                    <option value="CONFERENCE">Corporate & Conference</option>
                    <option value="BIRTHDAY">Private Parties & Birthdays</option>
                    <option value="OUTDOOR">Outdoor & Picnic</option>
                  </select>

                  <select
                    value={venueApprovalFilter}
                    onChange={(e) => setVenueApprovalFilter(e.target.value as any)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      background: '#fff',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    <option value="ALL">All Approval Statuses</option>
                    <option value="PENDING">Pending Approval</option>
                    <option value="APPROVED">Approved & Live</option>
                    <option value="REJECTED">Rejected Listings</option>
                  </select>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', color: '#64748b' }}>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Listing / Offering</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Category & Location</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Capacity & Rate</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Approval Status</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Live Visibility</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: 'right' }}>Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredVenues.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: '#94a3b8' }}>
                          No provider listings or services match your criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredVenues.map(v => {
                        const status = v.approval_status || (v.is_verified ? 'APPROVED' : 'PENDING');
                        const provider = v.owner_user_id == null ? undefined : usersById.get(v.owner_user_id);
                        const providerIsActive = provider?.is_active === true;
                        const providerAccountApproved = v.provider_account_approved === true;
                        const isPlatformActive = status === 'APPROVED'
                          && v.is_verified
                          && v.is_available !== false
                          && providerIsActive
                          && providerAccountApproved;
                        return (
                          <tr key={v.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '14px 16px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <div
                                  style={{
                                    width: '48px',
                                    height: '48px',
                                    borderRadius: '10px',
                                    overflow: 'hidden',
                                    background: '#f1f5f9',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0
                                  }}
                                >
                                  {cleanImageUrl(v.image_url) ? (
                                    <>
                                      <img
                                        src={cleanImageUrl(v.image_url)}
                                        alt={v.title}
                                        onError={(e) => {
                                          e.currentTarget.style.display = 'none';
                                          const placeholder = e.currentTarget.nextElementSibling;
                                          if (placeholder instanceof HTMLElement) placeholder.style.display = 'flex';
                                        }}
                                        style={{
                                          width: '100%',
                                          height: '100%',
                                          objectFit: 'cover'
                                        }}
                                      />
                                      <div style={{ display: 'none', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
                                        <ImageOff size={20} color="#94a3b8" />
                                      </div>
                                    </>
                                  ) : (
                                    <ImageOff size={20} color="#94a3b8" />
                                  )}
                                </div>
                                <div>
                                  <div style={{ fontWeight: 700, color: '#1e293b' }}>{v.title}</div>
                                  <div style={{ fontSize: '0.78rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                                    <span>ID #{v.id}</span>
                                    <span>•</span>
                                    <span style={{
                                      background: (v.vendor || v.vendor_name || v.capacity === 0 || ['PHOTOGRAPHY', 'CATERING', 'DECORATION', 'ENTERTAINMENT', 'PLANNING', 'SOUND'].includes(v.category)) ? '#f0fdf4' : '#eff6ff',
                                      color: (v.vendor || v.vendor_name || v.capacity === 0 || ['PHOTOGRAPHY', 'CATERING', 'DECORATION', 'ENTERTAINMENT', 'PLANNING', 'SOUND'].includes(v.category)) ? '#166534' : '#1e40af',
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      fontWeight: 600,
                                      fontSize: '0.72rem'
                                    }}>
                                      {(v.vendor || v.vendor_name || v.capacity === 0 || ['PHOTOGRAPHY', 'CATERING', 'DECORATION', 'ENTERTAINMENT', 'PLANNING', 'SOUND'].includes(v.category)) ? 'Vendor Service' : 'Venue Space'}
                                    </span>
                                    <span>•</span>
                                    <span>{v.owner_name || v.vendor_name || (v.owner ? 'Venue Owner #' + v.owner : 'Vendor Provider')}</span>
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <div style={{ color: '#1e293b', fontWeight: 600 }}>{v.category_display || v.category}</div>
                              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{v.location}</div>
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <div style={{ fontWeight: 700, color: '#0d8a73' }}>
                                {isServiceListing(v) && Number(v.price_per_day) <= 0
                                  ? 'Quote on request'
                                  : `KES ${Number(v.price_per_day).toLocaleString()}${isServiceListing(v) ? '' : '/day'}`}
                              </div>
                              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{v.capacity > 0 ? `Up to ${v.capacity} guests` : 'Service / Package'}</div>
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                background: status === 'APPROVED' ? '#ecfdf5' : status === 'REJECTED' ? '#fee2e2' : '#fef3c7',
                                color: status === 'APPROVED' ? '#059669' : status === 'REJECTED' ? '#dc2626' : '#b45309',
                              }}>
                                {status === 'APPROVED' ? <CheckCircle2 size={12} /> : status === 'REJECTED' ? <X size={12} /> : <Clock size={12} />}
                                {status}
                              </span>
                              {status === 'REJECTED' && v.rejection_reason && (
                                <div style={{ fontSize: '0.72rem', color: '#dc2626', marginTop: '2px', maxWidth: '200px' }}>
                                  Reason: {v.rejection_reason}
                                </div>
                              )}
                              {!providerAccountApproved && (
                                <div style={{ fontSize: '0.72rem', color: '#b45309', marginTop: '3px', maxWidth: '200px' }}>
                                  Business account pending approval
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <button
                                onClick={() => handleToggleVenueAvailability(v.id)}
                                disabled={!providerIsActive || !providerAccountApproved || status !== 'APPROVED' || !v.is_verified}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '999px',
                                  border: 'none',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  cursor: providerIsActive && providerAccountApproved && status === 'APPROVED' && v.is_verified ? 'pointer' : 'default',
                                  background: isPlatformActive ? '#ecfdf5' : '#fee2e2',
                                  color: isPlatformActive ? '#059669' : '#dc2626',
                                }}
                              >
                                {isPlatformActive ? 'Active' : 'Inactive'}
                              </button>
                            </td>
                            <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                                <button
                                  onClick={() => {
                                    setInspectPortfolioIndex(null);
                                    setInspectVenueModal(v);
                                  }}
                                  style={{
                                    padding: '6px 10px',
                                    borderRadius: '6px',
                                    border: '1px solid #cbd5e1',
                                    background: '#fff',
                                    color: '#475569',
                                    fontSize: '0.78rem',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  Inspect
                                </button>

                                {status !== 'APPROVED' && (
                                  <button
                                    onClick={async () => {
                                      const res = await ApiService.approveVenue(v.id);
                                      if (res.success) {
                                        setVenues(prev => prev.map(item => item.id === v.id ? { ...item, approval_status: 'APPROVED', is_verified: true, rejection_reason: undefined } : item));
                                        toast.success(`Venue '${v.title}' has been approved and is now live.`);
                                        onDataChange?.();
                                      } else {
                                        toast.error(res.error || 'Failed to approve listing.');
                                      }
                                    }}
                                    disabled={!providerAccountApproved || !hasApprovedListingDocument(v)}
                                    title={!providerAccountApproved
                                      ? 'Approve the linked business account first.'
                                      : !hasApprovedListingDocument(v)
                                        ? 'Approve at least one valid document attached to this listing first.'
                                        : undefined}
                                    style={{
                                      padding: '6px 10px',
                                      borderRadius: '6px',
                                      border: 'none',
                                      background: providerAccountApproved && hasApprovedListingDocument(v) ? '#059669' : '#94a3b8',
                                      color: '#fff',
                                      fontSize: '0.78rem',
                                      fontWeight: 700,
                                      cursor: providerAccountApproved && hasApprovedListingDocument(v) ? 'pointer' : 'not-allowed',
                                    }}
                                  >
                                    Approve
                                  </button>
                                )}

                                {status !== 'REJECTED' && (
                                  <button
                                    onClick={() => {
                                      setRejectVenueModal(v);
                                      setVenueRejectReason('');
                                    }}
                                    style={{
                                      padding: '6px 10px',
                                      borderRadius: '6px',
                                      border: 'none',
                                      background: '#ef4444',
                                      color: '#fff',
                                      fontSize: '0.78rem',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    Reject
                                  </button>
                                )}

                                <button
                                  onClick={() => setDeleteConfirm({ type: 'venue', id: v.id, title: v.title })}
                                  title="Delete Venue"
                                  style={{
                                    padding: '6px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid #fecdd3',
                                    background: '#fff',
                                    color: '#ef4444',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: PROVIDER VERIFICATION QUEUE */}
          {activeTab === 'verifications' && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
                <div>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Provider Verification Queue</h2>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Review business profiles and supporting documents separately. Listings remain hidden until the profile, listing, and required valid documents are approved.</p>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    value={verificationStatusFilter}
                    onChange={(e) => setVerificationStatusFilter(e.target.value as any)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      background: '#fff',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PENDING">Pending Review</option>
                    <option value="APPROVED">Approved</option>
                    <option value="REJECTED">Rejected</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: '16px' }}>
                {filteredAccounts.length === 0 ? (
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '16px', border: '1px solid #e2e8f0', borderRadius: '10px', background: '#f8fafc' }}>
                    <div>
                      <strong style={{ color: '#334155', fontSize: '0.9rem' }}>
                        {unifiedAccounts.length === 0
                          ? 'No provider business profiles are available yet.'
                          : verificationStatusFilter === 'PENDING' && pendingVerificationCount === 0
                            ? 'No provider profiles are awaiting review right now.'
                            : 'No provider accounts match this status.'}
                      </strong>
                      <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '0.82rem' }}>
                        {pendingDocumentCount > 0
                          ? `${pendingDocumentCount} submitted ${pendingDocumentCount === 1 ? 'document is' : 'documents are'} waiting for review below.`
                          : 'Business profile and document reviews are managed separately.'}
                      </p>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {unifiedAccounts.length > 0 && verificationStatusFilter !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setVerificationStatusFilter('ALL')}
                          style={{ padding: '7px 10px', border: '1px solid #cbd5e1', borderRadius: '7px', background: '#fff', color: '#334155', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                        >
                          View all profiles
                        </button>
                      )}
                      {pendingDocumentCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setDocStatusFilter('PENDING');
                            document.getElementById('verification-documents-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          style={{ padding: '7px 10px', border: 'none', borderRadius: '7px', background: '#0d8a73', color: '#fff', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Review {pendingDocumentCount} pending {pendingDocumentCount === 1 ? 'document' : 'documents'}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  filteredAccounts.map(account => (
                    <div
                      key={`${account.account_type}-${account.id}`}
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: '14px',
                        padding: '20px',
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            {account.logo_url ? (
                              <img src={account.logo_url} alt="Logo" style={{ width: '40px', height: '40px', borderRadius: '8px', objectFit: 'cover' }} />
                            ) : (
                              <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                                <Building2 size={20} />
                              </div>
                            )}
                            <div>
                              <h4 style={{ margin: 0, fontWeight: 700, color: '#1e293b', fontSize: '1rem' }}>
                                {account.business_name}
                              </h4>
                              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                Provider • {account.category_or_type}
                              </span>
                            </div>
                          </div>

                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '999px',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            background: account.verification_status === 'APPROVED' ? '#ecfdf5' : account.verification_status === 'REJECTED' ? '#fee2e2' : '#fef3c7',
                            color: account.verification_status === 'APPROVED' ? '#059669' : account.verification_status === 'REJECTED' ? '#dc2626' : '#b45309',
                          }}>
                            {account.verification_status}
                          </span>
                        </div>

                        <div style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', flexDirection: 'column', gap: '4px', margin: '12px 0' }}>
                          {account.location && <div><MapPin size={12} style={{ display: 'inline', marginRight: '4px' }} />{account.location}</div>}
                          {account.email && <div>Email: {account.email}</div>}
                          {account.years_in_business !== undefined && <div>Experience: {account.years_in_business} years</div>}
                        </div>
                      </div>

                      <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <button
                          onClick={() => setSelectedAccount(account)}
                          style={{
                            padding: '6px 14px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                            background: '#fff',
                            color: '#475569',
                            fontWeight: 600,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                          }}
                        >
                          Inspect Profile
                        </button>

                        <div style={{ display: 'flex', gap: '6px' }}>
                          {account.verification_status !== 'APPROVED' && (
                            <button
                              onClick={() => handleApproveAccount(account)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: 'none',
                                background: '#059669',
                                color: '#fff',
                                fontWeight: 700,
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                              }}
                            >
                              Approve
                            </button>
                          )}

                          {account.verification_status !== 'REJECTED' && (
                            <button
                              onClick={() => handleRejectAccount(account)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: 'none',
                                background: '#ef4444',
                                color: '#fff',
                                fontWeight: 700,
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                              }}
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* VERIFICATION DOCUMENTS REVIEW SUB-SECTION */}
              <div id="verification-documents-review" style={{ marginTop: '24px', paddingTop: '20px', borderTop: '2px solid #e2e8f0', scrollMarginTop: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <FileText size={22} color="#0d8a73" />
                      <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>
                        Submitted Verification Documents & Permits ({verificationDocuments.length})
                      </h3>
                    </div>
                    <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '0.85rem' }}>
                      {pendingDocumentCount > 0
                        ? `${pendingDocumentCount} pending review. `
                        : 'No documents are pending review. '}
                      Review documents attached to each listing. At least one valid document must be approved before an administrator approves that listing.
                    </p>
                  </div>

                  {/* Document Filters */}
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div className="admin-dashboard-search-field">
                      <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                      <input
                        type="search"
                        aria-label="Search verification documents"
                        placeholder="Search provider, business, document..."
                        value={docSearch}
                        onChange={(e) => setDocSearch(e.target.value)}
                        style={{
                          padding: '7px 12px 7px 32px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '0.83rem',
                          outline: 'none',
                        }}
                      />
                    </div>

                    <select
                      value={docTypeFilter}
                      onChange={(e) => setDocTypeFilter(e.target.value)}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.83rem',
                        outline: 'none',
                        background: '#fff',
                        fontWeight: 600,
                        color: '#334155',
                      }}
                    >
                      <option value="ALL">All Document Types</option>
                      <option value="BUSINESS_REGISTRATION">Business Registration</option>
                      <option value="OPERATING_LICENSE">Operating License / Permit</option>
                      <option value="IDENTITY_DOCUMENT">National ID / Passport</option>
                      <option value="TAX_COMPLIANCE">Tax Compliance</option>
                      <option value="HEALTH_SAFETY">Health & Safety</option>
                      <option value="INSURANCE">Insurance</option>
                      <option value="OTHER">Other Documents</option>
                    </select>

                    <select
                      value={docStatusFilter}
                      onChange={(e) => setDocStatusFilter(e.target.value)}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.83rem',
                        outline: 'none',
                        background: '#fff',
                        fontWeight: 600,
                        color: '#334155',
                      }}
                    >
                      <option value="ALL">All Review Statuses</option>
                      <option value="PENDING">Pending Review</option>
                      <option value="APPROVED">Approved & Valid</option>
                      <option value="REJECTED">Rejected</option>
                      <option value="EXPIRED">Expired</option>
                    </select>
                  </div>
                </div>

                {/* Documents Table */}
                <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>Provider / Business</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>Document Type & Title</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>File Details</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>Submitted Date</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>Expiry Date</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700 }}>Status</th>
                        <th style={{ padding: '12px 16px', color: '#64748b', fontWeight: 700, textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredVerificationDocuments.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ padding: '24px 16px', textAlign: 'center', color: '#64748b' }}>
                            <div>
                              {verificationDocuments.length === 0
                                ? 'No verification documents have been submitted yet.'
                                : 'No documents match the selected search and filters.'}
                            </div>
                            {verificationDocuments.length > 0 && (docSearch || docTypeFilter !== 'ALL' || docStatusFilter !== 'ALL') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDocSearch('');
                                  setDocTypeFilter('ALL');
                                  setDocStatusFilter('ALL');
                                }}
                                style={{ marginTop: '8px', padding: '5px 9px', border: '1px solid #cbd5e1', borderRadius: '6px', background: '#fff', color: '#334155', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                              >
                                Clear document filters
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredVerificationDocuments.map(doc => {
                          const isPending = doc.status === 'PENDING';
                          const isApproved = doc.status === 'APPROVED' && doc.is_currently_valid;
                          const isExpired = doc.status === 'EXPIRED' || (doc.status === 'APPROVED' && !doc.is_currently_valid);
                          const isRejected = doc.status === 'REJECTED';

                          return (
                            <tr key={doc.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                              <td style={{ padding: '12px 16px' }}>
                                <div style={{ fontWeight: 700, color: '#1e293b' }}>
                                  {doc.business_name || doc.user_name || `User #${doc.user}`}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                  {doc.listing_title ? `Listing: ${doc.listing_title}` : doc.venue_owner ? 'Venue Owner' : doc.vendor ? 'Vendor' : 'Provider'}
                                </div>
                              </td>
                              <td style={{ padding: '12px 16px' }}>
                                <div style={{ fontWeight: 600, color: '#0f172a' }}>{doc.title || doc.document_type_display}</div>
                                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{doc.document_type_display}</div>
                              </td>
                              <td style={{ padding: '12px 16px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ textTransform: 'uppercase', fontSize: '0.72rem', background: '#e2e8f0', color: '#334155', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
                                    {doc.file_extension || 'FILE'}
                                  </span>
                                  <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                                    {doc.file_size ? `${(doc.file_size / (1024 * 1024)).toFixed(1)} MB` : ''}
                                  </span>
                                </div>
                              </td>
                              <td style={{ padding: '12px 16px', color: '#64748b', fontSize: '0.82rem' }}>
                                {new Date(doc.created_at).toLocaleDateString()}
                              </td>
                              <td style={{ padding: '12px 16px', fontSize: '0.82rem' }}>
                                {doc.expiry_date ? (
                                  <span style={{ color: isExpired ? '#dc2626' : '#64748b', fontWeight: isExpired ? 700 : 500 }}>
                                    {new Date(doc.expiry_date).toLocaleDateString()} {isExpired && '(Expired)'}
                                  </span>
                                ) : (
                                  <span style={{ color: '#94a3b8' }}>None</span>
                                )}
                              </td>
                              <td style={{ padding: '12px 16px' }}>
                                <span style={{
                                  padding: '3px 8px',
                                  borderRadius: '999px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  background: isApproved ? '#ecfdf5' : isPending ? '#fef3c7' : '#fee2e2',
                                  color: isApproved ? '#059669' : isPending ? '#b45309' : '#dc2626',
                                }}>
                                  {isExpired ? 'Expired' : doc.status_display}
                                </span>
                                {isRejected && doc.rejection_reason && (
                                  <div style={{ fontSize: '0.72rem', color: '#dc2626', marginTop: '3px', maxWidth: '200px' }}>
                                    Reason: {doc.rejection_reason}
                                  </div>
                                )}
                              </td>
                              <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                                  <button
                                    type="button"
                                    onClick={() => void handlePreviewVerificationDocument(doc)}
                                    style={{
                                      padding: '6px 10px',
                                      borderRadius: '6px',
                                      border: '1px solid #cbd5e1',
                                      background: '#fff',
                                      color: '#334155',
                                      fontWeight: 600,
                                      fontSize: '0.76rem',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <ExternalLink size={12} /> Preview
                                  </button>

                                  {doc.status !== 'APPROVED' && (
                                    <button
                                      onClick={() => void handleApproveVerificationDocument(doc)}
                                      style={{
                                        padding: '6px 10px',
                                        borderRadius: '6px',
                                        border: 'none',
                                        background: '#059669',
                                        color: '#fff',
                                        fontWeight: 700,
                                        fontSize: '0.76rem',
                                        cursor: 'pointer',
                                      }}
                                    >
                                      Approve
                                    </button>
                                  )}

                                  {doc.status !== 'REJECTED' && (
                                    <button
                                      onClick={() => openRejectVerificationDocument(doc)}
                                      style={{
                                        padding: '6px 10px',
                                        borderRadius: '6px',
                                        border: 'none',
                                        background: '#ef4444',
                                        color: '#fff',
                                        fontWeight: 700,
                                        fontSize: '0.76rem',
                                        cursor: 'pointer',
                                      }}
                                    >
                                      Reject
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: REVIEWS & RATINGS MODERATION */}
          {activeTab === 'reviews' && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
                <div>
                  <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Customer Reviews Moderation</h2>
                  <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Review submitted customer ratings and remove inappropriate, fraudulent, or abusive comments.</p>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <div className="admin-dashboard-search-field">
                    <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="search"
                      aria-label="Search customer reviews"
                      placeholder="Search reviewer, listing, comment..."
                      value={reviewSearch}
                      onChange={(e) => setReviewSearch(e.target.value)}
                      style={{
                        padding: '8px 14px 8px 36px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.85rem',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <select
                    value={reviewRatingFilter}
                    onChange={(e) => setReviewRatingFilter(e.target.value)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      background: '#fff',
                      fontWeight: 600,
                      color: '#334155',
                    }}
                  >
                    <option value="ALL">All Stars</option>
                    <option value="5">5 Stars</option>
                    <option value="4">4 Stars</option>
                    <option value="3">3 Stars</option>
                    <option value="2">2 Stars</option>
                    <option value="1">1 Star</option>
                  </select>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', color: '#64748b' }}>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Reviewer</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Target Service / Space</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Rating</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Comment</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700 }}>Date</th>
                      <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReviews.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: '#94a3b8' }}>
                          No reviews found matching the search criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredReviews.map(r => (
                        <tr key={r.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '14px 16px', fontWeight: 700, color: '#1e293b' }}>
                            {r.user_name}
                          </td>
                          <td style={{ padding: '14px 16px', color: '#0d8a73', fontWeight: 600 }}>
                            {r.target_name || (r.venue ? `Venue #${r.venue}` : `Vendor #${r.vendor}`)}
                          </td>
                          <td style={{ padding: '14px 16px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '2px', color: '#f59e0b' }}>
                              {[...Array(5)].map((_, i) => (
                                <Star
                                  key={i}
                                  size={14}
                                  fill={i < r.rating ? '#f59e0b' : 'none'}
                                  color={i < r.rating ? '#f59e0b' : '#cbd5e1'}
                                />
                              ))}
                            </div>
                          </td>
                          <td style={{ padding: '14px 16px', color: '#334155', maxWidth: '350px' }}>
                            <p style={{ margin: 0, lineHeight: 1.4, fontSize: '0.84rem' }}>
                              {r.comment || <em style={{ color: '#94a3b8' }}>No comment provided</em>}
                            </p>
                          </td>
                          <td style={{ padding: '14px 16px', color: '#64748b', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                            {r.created_at ? new Date(r.created_at).toLocaleDateString() : 'N/A'}
                          </td>
                          <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                            <button
                              onClick={() => setDeleteConfirm({ type: 'review', id: r.id, title: `Review by ${r.user_name}` })}
                              title="Delete Inappropriate Review"
                              style={{
                                padding: '6px 8px',
                                borderRadius: '6px',
                                border: '1px solid #fecdd3',
                                background: '#fff',
                                color: '#ef4444',
                                cursor: 'pointer',
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 7: PLATFORM ANALYTICS & REPORTS */}
          {activeTab === 'analytics' && (
            <div className="admin-analytics-panel" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              {/* Header & Controls */}
              <div className="admin-analytics-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '24px', borderBottom: '1px solid #f1f5f9', paddingBottom: '20px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ padding: '8px', borderRadius: '10px', background: '#ecfdf5', color: '#0d8a73' }}>
                      <BarChart3 size={22} />
                    </div>
                    <div>
                      <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Platform Analytics & Interaction Intelligence</h2>
                      <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '0.85rem' }}>
                        Audited event metrics, viewer tracking, conversion funnel, and demand trends computed from recorded customer interactions.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="admin-analytics-controls" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  {/* Date Preset Selector */}
                  <div style={{ display: 'flex', background: '#f8fafc', padding: '3px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    {[
                      { id: '7d', label: '7D' },
                      { id: '30d', label: '30D' },
                      { id: '90d', label: '90D' },
                      { id: 'all', label: 'All' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setAnalyticsPreset(p.id);
                          setCustomStartDate('');
                          setCustomEndDate('');
                          fetchAnalyticsData(p.id, '', '');
                        }}
                        style={{
                          padding: '6px 14px',
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          borderRadius: '8px',
                          border: 'none',
                          cursor: 'pointer',
                          background: analyticsPreset === p.id && !customStartDate ? '#0d8a73' : 'transparent',
                          color: analyticsPreset === p.id && !customStartDate ? '#ffffff' : '#64748b',
                          transition: 'all 0.2s',
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {/* Custom Date Range Picker */}
                  <div className="admin-analytics-date-range" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.8rem',
                        color: '#334155',
                        outline: 'none',
                      }}
                      title="Start Date"
                    />
                    <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>to</span>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.8rem',
                        color: '#334155',
                        outline: 'none',
                      }}
                      title="End Date"
                    />
                    <button
                      onClick={() => {
                        if (customStartDate && customEndDate) {
                          setAnalyticsPreset('custom');
                          fetchAnalyticsData('custom', customStartDate, customEndDate);
                        } else {
                          toast.error('Please select both start and end dates.');
                        }
                      }}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: '#334155',
                        color: '#ffffff',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Apply
                    </button>
                  </div>

                  {/* CSV Export Button */}
                  <a
                    href={ApiService.getAdminAnalyticsExportUrl({
                      preset: analyticsPreset,
                      start_date: customStartDate || undefined,
                      end_date: customEndDate || undefined,
                    })}
                    download
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: '#f8fafc',
                      color: '#0d8a73',
                      border: '1px solid #cbd5e1',
                      padding: '7px 14px',
                      borderRadius: '10px',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      textDecoration: 'none',
                      cursor: 'pointer',
                    }}
                  >
                    <Download size={15} /> Export CSV
                  </a>

                  <button
                    onClick={() => fetchAnalyticsData(analyticsPreset, customStartDate, customEndDate)}
                    disabled={analyticsLoading}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: '#0d8a73',
                      color: '#ffffff',
                      border: 'none',
                      padding: '8px 14px',
                      borderRadius: '10px',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      cursor: analyticsLoading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <RefreshCw size={14} className={analyticsLoading ? 'spin' : ''} />
                    Refresh
                  </button>
                </div>
              </div>

              {/* Active Period Badge */}
              {analyticsData && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '6px 12px', fontSize: '0.78rem', color: '#166534', fontWeight: 600, marginBottom: '20px' }}>
                  <Clock size={14} /> Showing verified analytics for: <strong>{analyticsData.date_range.label} ({analyticsData.date_range.start} to {analyticsData.date_range.end})</strong>
                </div>
              )}

              {/* SUMMARY METRIC CARDS */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '28px' }}>
                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Searches</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0f172a', marginTop: '6px' }}>
                    {analyticsData?.summary.total_searches?.toLocaleString() || 0}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Customer query events</div>
                </div>

                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Listing Views</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0d8a73', marginTop: '6px' }}>
                    {analyticsData?.summary.total_listing_views?.toLocaleString() || 0}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Space & service profile views</div>
                </div>

                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Unique Viewers</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#2563eb', marginTop: '6px' }}>
                    {analyticsData?.summary.unique_viewers?.toLocaleString() || 0}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Users & distinct visitor sessions</div>
                </div>

                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Booking Requests</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#7c3aed', marginTop: '6px' }}>
                    {analyticsData?.summary.booking_requests?.toLocaleString() || 0}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Reservations created in period</div>
                </div>

                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Confirmed Bookings</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#059669', marginTop: '6px' }}>
                    {analyticsData?.summary.confirmed_bookings?.toLocaleString() || 0}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Approved or completed</div>
                </div>

                <div style={{ padding: '18px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>Platform Commission</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#15803d', marginTop: '6px' }}>
                    KES {(analyticsData?.summary.commission_revenue || 0).toLocaleString()}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Commission on successful real collections</div>
                </div>

                <div style={{ padding: '18px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Search-to-Booking Rate</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#ea580c', marginTop: '6px' }}>
                    {analyticsData?.summary.search_to_booking_rate || 0}%
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '4px' }}>Conversion across search cohort</div>
                </div>
              </div>

              {/* CHARTS ROW 1: TRENDS OVER TIME */}
              <div className="admin-analytics-chart-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', gap: '24px', marginBottom: '28px' }}>
                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Searches & Listing Views Over Time</h3>
                  </div>
                  {analyticsData && (
                    <TrendLineChart
                      data={analyticsData.trends}
                      series={[
                        { key: 'views', label: 'Listing Views', color: '#0d8a73' },
                        { key: 'searches', label: 'Searches', color: '#2563eb' },
                      ]}
                    />
                  )}
                </div>

                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Booking Requests & Confirmations Over Time</h3>
                  </div>
                  {analyticsData && (
                    <TrendLineChart
                      data={analyticsData.trends}
                      series={[
                        { key: 'booking_requests', label: 'Requests Received', color: '#7c3aed' },
                        { key: 'confirmed_bookings', label: 'Confirmed', color: '#059669' },
                      ]}
                    />
                  )}
                </div>
              </div>

              {/* CHARTS ROW 2: FUNNEL & STATUS DISTRIBUTION */}
              <div className="admin-analytics-chart-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: '24px', marginBottom: '28px' }}>
                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <div>
                      <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Booking Conversion Funnel</h3>
                      <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: '#64748b' }}>Customer drop-off across search, discovery, and submission</p>
                    </div>
                  </div>
                  {analyticsData && <ConversionFunnelChart stages={analyticsData.funnel} />}
                </div>

                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <div>
                      <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Booking Status Distribution</h3>
                      <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: '#64748b' }}>Cancellation rate: {analyticsData?.summary.cancellation_rate || 0}%</p>
                    </div>
                  </div>
                  {analyticsData && <StatusDistributionChart items={analyticsData.status_distribution} />}

                  {/* Peak Days Bar */}
                  <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid #f1f5f9' }}>
                    <h4 style={{ fontSize: '0.88rem', fontWeight: 700, color: '#334155', margin: '0 0 4px' }}>Peak Booking Request Days</h4>
                    <p style={{ margin: '0 0 10px', fontSize: '0.75rem', color: '#64748b' }}>Distribution of booking creation by day of the week</p>
                    {analyticsData && <PeakDaysBarChart peakDays={analyticsData.peak_days} />}
                  </div>
                </div>
              </div>

              {/* CHARTS ROW 3: POPULAR CATEGORIES & POPULAR LISTINGS TABLES */}
              <div className="admin-analytics-chart-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: '24px' }}>
                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: '0 0 16px' }}>Most Popular Event Categories</h3>
                  {analyticsData && (
                    <HorizontalBarChart
                      items={analyticsData.popular_categories.map((c) => ({
                        label: c.category,
                        value: c.views,
                        secondaryLabel: 'views',
                      }))}
                      color="#0d8a73"
                      emptyMessage="No category engagement recorded yet."
                    />
                  )}
                </div>

                <div style={{ padding: '22px', border: '1px solid #e2e8f0', borderRadius: '14px', background: '#ffffff' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 800, color: '#1e293b', margin: '0 0 16px' }}>Most Viewed Listings</h3>
                  {analyticsData && analyticsData.popular_listings.length > 0 ? (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead>
                          <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#64748b' }}>
                            <th style={{ padding: '8px 10px' }}>Listing</th>
                            <th style={{ padding: '8px 10px' }}>Type</th>
                            <th style={{ padding: '8px 10px' }}>Views</th>
                            <th style={{ padding: '8px 10px' }}>Requests</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analyticsData.popular_listings.map((l) => (
                            <tr key={`${l.type}-${l.id}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                              <td style={{ padding: '8px 10px', fontWeight: 700, color: '#1e293b' }}>{l.title}</td>
                              <td style={{ padding: '8px 10px', color: '#64748b' }}>{l.type}</td>
                              <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0d8a73' }}>{l.views.toLocaleString()}</td>
                              <td style={{ padding: '8px 10px', fontWeight: 700, color: '#7c3aed' }}>{l.booking_requests}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div style={{ color: '#94a3b8', fontSize: '0.88rem' }}>Analytics will appear as customers interact with your listings.</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'reports' && <AdminReportsPage />}

          {/* TAB 8: PLATFORM SETTINGS */}
          {activeTab === 'settings' && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
              <div style={{ marginBottom: '24px' }}>
                <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e293b', margin: '0 0 4px' }}>Platform Settings & Configuration</h2>
                <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Manage security settings, operational defaults, and administrative controls.</p>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                    <div>
                      <h4 style={{ margin: '0 0 4px', fontSize: '1rem', fontWeight: 700, color: '#1e293b' }}>Administrator Account Session</h4>
                      <p style={{ margin: 0, color: '#64748b', fontSize: '0.84rem' }}>
                        Signed in as <strong>{currentUser?.email || 'admin@locyfy.com'}</strong> with platform {currentUser?.role || 'ADMIN'} privileges.
                      </p>
                    </div>
                    {onLogout && (
                      <button
                        onClick={onLogout}
                        style={{
                          padding: '8px 16px',
                          borderRadius: '8px',
                          background: '#fee2e2',
                          color: '#dc2626',
                          border: '1px solid #fecaca',
                          fontWeight: 700,
                          fontSize: '0.82rem',
                          cursor: 'pointer',
                        }}
                      >
                        End Session
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#ffffff' }}>
                  <h4 style={{ margin: '0 0 12px', fontSize: '1rem', fontWeight: 700, color: '#1e293b' }}>System Operations & Data Caching</h4>
                  <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: '0.84rem' }}>
                    Trigger background sync, recalculate composite provider ratings, or refresh booking inventory counts.
                  </p>
                  <button
                    onClick={async () => {
                      await handleRefreshRatings();
                      loadAdminData();
                      onDataChange?.();
                    }}
                    disabled={loading || refreshingRatings}
                    style={{
                      padding: '10px 20px',
                      borderRadius: '10px',
                      background: '#0d8a73',
                      color: '#ffffff',
                      border: 'none',
                      fontWeight: 700,
                      fontSize: '0.88rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <RefreshCw size={16} className={refreshingRatings ? 'spin' : ''} />
                    Force System Refresh
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'profile' && (
            <section className="admin-profile-screen">
              <header className="admin-profile-page-header">
                <div>
                  <h2>My Profile</h2>
                  <p>Administrator account details and contact information.</p>
                </div>
              </header>

              <div className="admin-profile-page-content">
                <div className="admin-profile-identity">
                  <div className="admin-profile-page-avatar">
                    {currentUserAvatarUrl ? (
                      <img src={currentUserAvatarUrl} alt={adminFullName} />
                    ) : (
                      <UserIcon size={34} />
                    )}
                  </div>
                  <div className="admin-profile-identity-copy">
                    <span className="admin-profile-role-chip"><ShieldCheck size={14} /> Platform Administrator</span>
                    <h3>{adminFullName}</h3>
                    <p>{currentUser?.email || 'Email not provided'}</p>
                  </div>
                </div>

                <section className="admin-profile-information">
                  <h3>Account Information</h3>
                  <dl>
                    <div><dt>User ID</dt><dd>{currentUser?.id ?? 'Not available'}</dd></div>
                    <div><dt>First name</dt><dd>{currentUser?.first_name || 'Not provided'}</dd></div>
                    <div><dt>Last name</dt><dd>{currentUser?.last_name || 'Not provided'}</dd></div>
                    <div><dt>Username</dt><dd>{currentUser?.username || 'Not provided'}</dd></div>
                    <div><dt>Email address</dt><dd>{currentUser?.email || 'Not provided'}</dd></div>
                    <div><dt>Phone number</dt><dd>{currentUser?.phone_number || 'Not provided'}</dd></div>
                    <div><dt>Account role</dt><dd>{currentUser?.role || 'ADMIN'}</dd></div>
                    <div><dt>Account status</dt><dd>{currentUser?.is_active === undefined ? 'Not available' : currentUser.is_active ? 'Active' : 'Inactive'}</dd></div>
                    <div><dt>Staff access</dt><dd>{currentUser?.is_staff ? 'Enabled' : 'Not enabled'}</dd></div>
                    <div><dt>Superuser access</dt><dd>{currentUser?.is_superuser ? 'Enabled' : 'Not enabled'}</dd></div>
                    <div><dt>Member since</dt><dd>{currentUser?.date_joined ? new Date(currentUser.date_joined).toLocaleDateString() : 'Not available'}</dd></div>
                  </dl>
                </section>

                {currentUser?.bio && (
                  <section className="admin-profile-bio">
                    <h3>About</h3>
                    <p>{currentUser.bio}</p>
                  </section>
                )}
              </div>
            </section>
          )}

          {/* MODAL 1: Account Verification Review Modal */}
          {selectedAccount && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              padding: '20px',
            }}>
              <div style={{
                background: '#fff',
                borderRadius: '16px',
                maxWidth: '560px',
                width: '100%',
                maxHeight: '90vh',
                overflowY: 'auto',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                display: 'flex',
                flexDirection: 'column',
              }}>
                <div style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderTopLeftRadius: '16px', borderTopRightRadius: '16px' }}>
                  <div>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: '#0d8a73' }}>
                      Provider Verification Details
                    </span>
                    <h3 style={{ margin: '2px 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>
                      {selectedAccount.business_name}
                    </h3>
                  </div>
                  <button
                    onClick={() => setSelectedAccount(null)}
                    style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: '4px' }}
                  >
                    <X size={20} />
                  </button>
                </div>

                <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '0.9rem' }}>
                  {selectedAccount.logo_url && (
                    <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                      <img
                        src={selectedAccount.logo_url}
                        alt="Logo"
                        style={{ maxHeight: '80px', maxWidth: '200px', borderRadius: '8px', objectFit: 'contain' }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Type / Category</span>
                      <strong style={{ color: '#1e293b' }}>{selectedAccount.category_or_type}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Location</span>
                      <strong style={{ color: '#1e293b' }}>{selectedAccount.location}</strong>
                    </div>
                  </div>

                  {selectedAccount.address && (
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Physical Address</span>
                      <span style={{ color: '#334155' }}>{selectedAccount.address}</span>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    {selectedAccount.email && (
                      <div>
                        <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Email Address</span>
                        <a href={`mailto:${selectedAccount.email}`} style={{ color: '#0d8a73', textDecoration: 'none', fontWeight: 600 }}>
                          {selectedAccount.email}
                        </a>
                      </div>
                    )}
                    {selectedAccount.phone && (
                      <div>
                        <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Phone Number</span>
                        <a href={`tel:${selectedAccount.phone}`} style={{ color: '#0d8a73', textDecoration: 'none', fontWeight: 600 }}>
                          {selectedAccount.phone}
                        </a>
                      </div>
                    )}
                  </div>

                  {selectedAccount.years_in_business !== undefined && (
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Experience</span>
                      <span style={{ color: '#334155', fontWeight: 600 }}>{selectedAccount.years_in_business} years in business</span>
                    </div>
                  )}

                  {selectedAccount.website_url && (
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Website / Portfolio</span>
                      <a
                        href={selectedAccount.website_url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#2563eb', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}
                      >
                        {selectedAccount.website_url} <ExternalLink size={13} />
                      </a>
                    </div>
                  )}

                  {selectedAccount.description && (
                    <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block', marginBottom: '4px' }}>Business Description</span>
                      <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.85rem' }}>
                        {selectedAccount.description}
                      </p>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', borderRadius: '8px', background: selectedAccount.verification_status === 'APPROVED' ? '#ecfdf5' : selectedAccount.verification_status === 'REJECTED' ? '#fef2f2' : '#fef3c7' }}>
                    <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>Current Status:</span>
                    <span style={{ fontWeight: 800, fontSize: '0.85rem', color: selectedAccount.verification_status === 'APPROVED' ? '#059669' : selectedAccount.verification_status === 'REJECTED' ? '#dc2626' : '#b45309' }}>
                      {selectedAccount.verification_status}
                    </span>
                  </div>
                </div>

                <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px', background: '#f8fafc', borderBottomLeftRadius: '16px', borderBottomRightRadius: '16px' }}>
                  <button
                    onClick={() => setSelectedAccount(null)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Close
                  </button>
                  <button
                    onClick={() => handleRejectAccount(selectedAccount)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Reject Application
                  </button>
                  <button
                    onClick={() => handleApproveAccount(selectedAccount)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Approve & Verify
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL 2: Booking Details Modal */}
          {selectedBooking && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              padding: '20px',
            }}>
              <div style={{
                background: '#fff',
                borderRadius: '16px',
                maxWidth: '560px',
                width: '100%',
                maxHeight: '90vh',
                overflowY: 'auto',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
              }}>
                <div style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderTopLeftRadius: '16px', borderTopRightRadius: '16px' }}>
                  <div>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: '#0d8a73' }}>
                      Booking #{selectedBooking.id} Information
                    </span>
                    <h3 style={{ margin: '2px 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>
                      {selectedBooking.event_title}
                    </h3>
                  </div>
                  <button onClick={() => setSelectedBooking(null)} style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: '4px' }}>
                    <X size={20} />
                  </button>
                </div>

                <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '0.9rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Customer</span>
                      <strong style={{ color: '#1e293b' }}>{selectedBooking.customer_name}</strong>
                      {selectedBooking.customer_email && <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{selectedBooking.customer_email}</div>}
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Reserved Item</span>
                      <strong style={{ color: '#1e293b' }}>
                        {selectedBooking.venue_details?.title || selectedBooking.vendor_details?.business_name || 'Service Item'}
                      </strong>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Event Date</span>
                      <strong style={{ color: '#1e293b' }}>{selectedBooking.event_date}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Guest Count</span>
                      <strong style={{ color: '#1e293b' }}>{selectedBooking.guest_count} Attendees</strong>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Total Price</span>
                      <strong style={{ color: '#0d8a73', fontSize: '1.1rem' }}>KES {Number(selectedBooking.total_price).toLocaleString()}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block' }}>Current Status</span>
                      <span style={{
                        display: 'inline-block',
                        padding: '3px 8px',
                        borderRadius: '999px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        background: selectedBooking.status === 'APPROVED' ? '#ecfdf5' : selectedBooking.status === 'PENDING' ? '#fef3c7' : selectedBooking.status === 'COMPLETED' ? '#eff6ff' : '#fee2e2',
                        color: selectedBooking.status === 'APPROVED' ? '#059669' : selectedBooking.status === 'PENDING' ? '#b45309' : selectedBooking.status === 'COMPLETED' ? '#2563eb' : '#dc2626',
                      }}>
                        {selectedBooking.status}
                      </span>
                    </div>
                  </div>

                  {selectedBooking.payment_breakdown && (
                    <div style={{ background: '#f0f9ff', padding: '12px 14px', borderRadius: '8px', border: '1px solid #bae6fd' }}>
                      <strong style={{ color: '#0f172a', display: 'block', marginBottom: '8px' }}>Payment and payout</strong>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.82rem' }}>
                        <span>Customer paid</span>
                        <strong>KES {Number(selectedBooking.payment_breakdown.customer_paid).toLocaleString()}</strong>
                        <span>Platform commission</span>
                        <strong>KES {Number(selectedBooking.payment_breakdown.commission_amount).toLocaleString()}</strong>
                        <span>Provider net payout</span>
                        <strong>KES {Number(selectedBooking.payment_breakdown.provider_payout_amount).toLocaleString()}</strong>
                        <span>Payout status</span>
                        <strong>{selectedBooking.payment_breakdown.payout_status}</strong>
                      </div>
                      {selectedBooking.payment_breakdown.payout_reference && (
                        <div style={{ marginTop: '8px', fontSize: '0.78rem', color: '#475569' }}>
                          Payout reference: {selectedBooking.payment_breakdown.payout_reference}
                        </div>
                      )}
                      {selectedBooking.payment_breakdown.payout_error && (
                        <div style={{ marginTop: '8px', fontSize: '0.78rem', color: '#991b1b' }}>
                          {selectedBooking.payment_breakdown.payout_error}
                        </div>
                      )}
                      {selectedBooking.payment_breakdown.manual_reconciliation_required && (
                        <div style={{ marginTop: '8px', fontSize: '0.78rem', fontWeight: 700, color: '#9a3412' }}>
                          Manual reconciliation required; no automatic refund or reversal is performed.
                        </div>
                      )}
                    </div>
                  )}

                  {selectedBooking.notes && (
                    <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block', marginBottom: '4px' }}>Client Notes</span>
                      <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.85rem' }}>
                        {selectedBooking.notes}
                      </p>
                    </div>
                  )}
                </div>

                <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '8px', background: '#f8fafc', borderBottomLeftRadius: '16px', borderBottomRightRadius: '16px' }}>
                  <button
                    onClick={() => setSelectedBooking(null)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL 3: Edit User Role Modal */}
          {editingUser && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              padding: '20px',
            }}>
              <div style={{ background: '#fff', borderRadius: '16px', maxWidth: '440px', width: '100%', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                <h3 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 800, color: '#1e293b' }}>
                  Modify User Role
                </h3>
                <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: '#64748b' }}>
                  Change the permission tier for <strong>{editingUser.username}</strong>.
                </p>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
                    Select Role
                  </label>
                  <select
                    value={newRoleSelection}
                    onChange={(e) => setNewRoleSelection(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      outline: 'none',
                    }}
                  >
                    <option value="CUSTOMER">Customer (Book spaces & services)</option>
                    <option value="PROVIDER">Business Provider (List venues & services)</option>
                  </select>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    onClick={() => setEditingUser(null)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveUserRole}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#0d8a73', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Save Role
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL 4: Delete Confirmation Dialog */}
          {deleteConfirm && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1200,
              padding: '20px',
            }}>
              <div style={{ background: '#fff', borderRadius: '16px', maxWidth: '420px', width: '100%', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                <div style={{ width: '44px', height: '44px', borderRadius: '50%', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                  <AlertCircle size={24} />
                </div>
                <h3 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 800, color: '#1e293b' }}>
                  Confirm Deletion
                </h3>
                <p style={{ margin: '0 0 20px', fontSize: '0.85rem', color: '#64748b', lineHeight: 1.5 }}>
                  Are you sure you want to permanently delete <strong>{deleteConfirm.title}</strong>? This action cannot be undone.
                </p>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    onClick={() => setDeleteConfirm(null)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      if (deleteConfirm.type === 'user') handleDeleteUser(deleteConfirm.id);
                      else if (deleteConfirm.type === 'venue') handleDeleteVenue(deleteConfirm.id, deleteConfirm.title);
                      else if (deleteConfirm.type === 'review') handleDeleteReview(deleteConfirm.id);
                    }}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Delete Permanently
                  </button>
                </div>
              </div>
            </div>
          )}
          {/* MODAL 5: Inspect Venue Listing Modal */}
          {inspectVenueModal && (
            <>
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              padding: '20px',
            }}>
              <div style={{
                background: '#fff',
                borderRadius: '16px',
                maxWidth: '760px',
                width: '100%',
                maxHeight: '90vh',
                overflowY: 'auto',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                display: 'flex',
                flexDirection: 'column',
              }}>
                <div style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', borderTopLeftRadius: '16px', borderTopRightRadius: '16px' }}>
                  <div>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: '#0d8a73' }}>
                      Listing Inspection #{inspectVenueModal.id}
                    </span>
                    <h3 style={{ margin: '2px 0 0', fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>
                      {inspectVenueModal.title}
                    </h3>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ display: 'block', fontSize: '0.7rem', color: '#64748b' }}>
                        {inspectedListingIsService ? 'Service Rate' : 'Daily Rental Rate'}
                      </span>
                      <strong style={{ color: '#0d8a73', fontSize: '1rem' }}>
                        {inspectedListingIsService && Number(inspectVenueModal.price_per_day) <= 0
                          ? 'Quote on request'
                          : `KES ${Number(inspectVenueModal.price_per_day).toLocaleString()}`}
                      </strong>
                    </div>
                    <button onClick={() => { setInspectPortfolioIndex(null); setInspectVenueModal(null); }} style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: '4px' }}>
                      <X size={20} />
                    </button>
                  </div>
                </div>

                <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '0.9rem' }}>
                  <div
                    style={{
                      height: '200px',
                      width: '100%',
                      borderRadius: '10px',
                      overflow: 'hidden',
                      background: '#f1f5f9',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '8px'
                    }}
                  >
                    {cleanImageUrl(inspectVenueModal.image_url) ? (
                      <img
                        src={cleanImageUrl(inspectVenueModal.image_url)}
                        alt={inspectVenueModal.title}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                          const placeholder = e.currentTarget.nextElementSibling;
                          if (placeholder instanceof HTMLElement) placeholder.style.display = 'flex';
                        }}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : null}
                    <div
                      style={{
                        display: cleanImageUrl(inspectVenueModal.image_url) ? 'none' : 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '8px',
                        color: '#94a3b8'
                      }}
                    >
                      <ImageOff size={32} />
                      <span style={{ fontSize: '0.8rem' }}>No image available</span>
                    </div>
                  </div>

                  <section aria-label="Listing portfolio">
                    <h4 style={{ margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '8px', color: '#1e293b', fontSize: '0.95rem' }}>
                      <Images size={18} color="#0d8a73" /> Portfolio
                    </h4>
                    {inspectPortfolioImages.length === 0 ? (
                      <div style={{ padding: '16px', textAlign: 'center', color: '#64748b', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '10px', fontSize: '0.85rem' }}>
                        No portfolio images are available for this listing.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(115px, 1fr))', gap: '10px' }}>
                        {inspectPortfolioImages.map((image, index) => (
                          <button
                            key={image.id}
                            type="button"
                            onClick={() => setInspectPortfolioIndex(index)}
                            aria-label={`View portfolio image ${index + 1}${image.caption ? `: ${image.caption}` : ''}`}
                            style={{ height: '100px', position: 'relative', padding: 0, overflow: 'hidden', border: '1px solid #e2e8f0', borderRadius: '9px', background: '#f1f5f9', cursor: 'zoom-in' }}
                          >
                            <img
                              src={image.safeUrl}
                              alt={image.caption || `${inspectVenueModal.title} portfolio image ${index + 1}`}
                              onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                            {image.caption && (
                              <span style={{ position: 'absolute', inset: 'auto 0 0', padding: '16px 7px 6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', color: '#fff', fontSize: '0.7rem', fontWeight: 600, background: 'linear-gradient(transparent, rgba(15,23,42,.78))' }}>
                                {image.caption}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </section>

                  {inspectedListingIsService && inspectServiceDetails ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '9px' }}>
                        {[
                          { label: 'Category', value: inspectVenueModal.category_display || inspectVenueModal.category },
                          { label: 'Location', value: inspectVenueModal.location },
                        ].map((fact) => (
                          <div key={fact.label} style={{ minWidth: 0, padding: '10px', borderRadius: '9px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                            <span style={{ display: 'block', marginBottom: '5px', color: '#64748b', fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                              {fact.label}
                            </span>
                            <strong style={{ color: '#1e293b', fontSize: '0.82rem', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                              {fact.value}
                            </strong>
                          </div>
                        ))}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: '9px' }}>
                        {inspectServiceFacts.map((fact) => (
                          <div key={fact.label} style={{ minWidth: 0, padding: '10px', borderRadius: '9px', border: '1px solid #dbe7e5', background: '#f8fcfb' }}>
                            <span style={{ display: 'block', marginBottom: '5px', color: '#64748b', fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                              {fact.label}
                            </span>
                            <strong style={{ color: '#1e293b', fontSize: '0.82rem', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                              {fact.value}
                            </strong>
                          </div>
                        ))}
                      </div>

                      {inspectVenueModal.cancellation_policy && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#475569', fontSize: '0.83rem' }}>
                          <strong>Cancellation policy:</strong> {inspectVenueModal.cancellation_policy}
                        </div>
                      )}

                      {inspectServiceDetails.about && (
                        <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '9px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 5px', color: '#1e293b', fontSize: '0.88rem' }}>About this Service</h4>
                          <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.84rem' }}>{inspectServiceDetails.about}</p>
                        </div>
                      )}

                      {inspectServiceDetails.pricingDetails && (
                        <div style={{ background: '#effbf8', padding: '12px 14px', borderRadius: '9px', border: '1px solid #c8ece5' }}>
                          <h4 style={{ margin: '0 0 5px', color: '#14213d', fontSize: '0.88rem' }}>Flexible Pricing Details</h4>
                          <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.84rem', whiteSpace: 'pre-wrap' }}>
                            {inspectServiceDetails.pricingDetails}
                          </p>
                        </div>
                      )}

                      {inspectServiceDetails.additionalInformation && (
                        <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '9px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 5px', color: '#1e293b', fontSize: '0.88rem' }}>Additional Information / Special Notes</h4>
                          <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.84rem', whiteSpace: 'pre-wrap' }}>
                            {inspectServiceDetails.additionalInformation}
                          </p>
                        </div>
                      )}

                      {inspectServiceInclusions.length > 0 && (
                        <div style={{ background: '#fff', padding: '12px 14px', borderRadius: '9px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 8px', color: '#1e293b', fontSize: '0.88rem' }}>What’s Included</h4>
                          <ul style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px 14px', listStyle: 'none', padding: 0, margin: 0 }}>
                            {inspectServiceInclusions.map((item, index) => (
                              <li key={`${item}-${index}`} style={{ display: 'flex', alignItems: 'flex-start', gap: '7px', color: '#334155', fontSize: '0.82rem', lineHeight: 1.4 }}>
                                <CheckCircle2 size={15} color="#0d8a73" style={{ flex: '0 0 auto', marginTop: '1px' }} /> {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {inspectServiceEquipment.length > 0 && (
                        <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '9px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 8px', color: '#1e293b', fontSize: '0.88rem' }}>Equipment &amp; Capabilities</h4>
                          <ul style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px 14px', listStyle: 'none', padding: 0, margin: 0 }}>
                            {inspectServiceEquipment.map((item, index) => (
                              <li key={`${item}-${index}`} style={{ display: 'flex', alignItems: 'flex-start', gap: '7px', color: '#334155', fontSize: '0.82rem', lineHeight: 1.4 }}>
                                <CheckCircle2 size={15} color="#0d8a73" style={{ flex: '0 0 auto', marginTop: '1px' }} /> {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: '10px' }}>
                        {[
                          { label: 'Category', value: inspectVenueModal.category_display || inspectVenueModal.category },
                          { label: 'Location', value: inspectVenueModal.location },
                          { label: 'Guest Capacity', value: `${inspectVenueModal.capacity} Attendees` },
                          { label: 'Availability', value: inspectVenueModal.is_available ? 'Available' : 'Unavailable' },
                          { label: 'Cancellation Policy', value: inspectVenueModal.cancellation_policy || 'Not specified' },
                        ].map((fact) => (
                          <div key={fact.label} style={{ minWidth: 0, padding: '10px', borderRadius: '9px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                            <span style={{ display: 'block', marginBottom: '5px', color: '#64748b', fontSize: '0.67rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                              {fact.label}
                            </span>
                            <strong style={{ color: '#1e293b', fontSize: '0.82rem', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                              {fact.value}
                            </strong>
                          </div>
                        ))}
                      </div>
                      {inspectVenueModal.description && (
                        <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '9px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 5px', color: '#1e293b', fontSize: '0.88rem' }}>Listing Description</h4>
                          <p style={{ margin: 0, color: '#334155', lineHeight: 1.5, fontSize: '0.84rem' }}>
                            {inspectVenueModal.description}
                          </p>
                        </div>
                      )}
                    </>
                  )}

                  <section style={{ padding: '14px', border: '1px solid #e2e8f0', borderRadius: '10px', background: '#fff' }}>
                    <h4 style={{ margin: '0 0 6px', color: '#1e293b', fontSize: '0.95rem' }}>Listing verification documents</h4>
                    <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: '0.8rem' }}>
                      At least one valid document attached to this listing must be approved before the listing can be approved.
                    </p>
                    {getListingDocuments(inspectVenueModal).length === 0 ? (
                      <p style={{ margin: 0, color: '#b45309', fontSize: '0.82rem' }}>No verification documents have been submitted for this listing.</p>
                    ) : (
                      <div style={{ display: 'grid', gap: '9px' }}>
                        {getListingDocuments(inspectVenueModal).map(document => (
                          <article key={document.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '10px', background: '#f8fafc', borderRadius: '8px' }}>
                            <div style={{ minWidth: 0 }}>
                              <strong style={{ display: 'block', color: '#1e293b', fontSize: '0.82rem' }}>
                                {document.title || document.document_type_display}
                              </strong>
                              <span style={{ display: 'block', color: '#64748b', fontSize: '0.75rem', marginTop: '3px' }}>
                                {document.document_type_display} · {document.is_currently_valid ? document.status_display : document.status === 'APPROVED' ? 'Expired' : document.status_display}
                              </span>
                              {document.rejection_reason && (
                                <span style={{ display: 'block', color: '#b91c1c', fontSize: '0.75rem', marginTop: '4px' }}>
                                  Feedback: {document.rejection_reason}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', flexShrink: 0, gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => void handlePreviewVerificationDocument(document)}
                                style={{ padding: '5px 8px', border: '1px solid #cbd5e1', borderRadius: '6px', color: '#334155', background: '#fff', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}
                              >
                                Preview
                              </button>
                              {document.status !== 'APPROVED' && (
                                <button
                                  onClick={() => void handleApproveVerificationDocument(document)}
                                  style={{ padding: '5px 8px', border: 'none', borderRadius: '6px', color: '#fff', background: '#059669', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  Approve
                                </button>
                              )}
                              {document.status !== 'REJECTED' && (
                                <button
                                  onClick={() => openRejectVerificationDocument(document)}
                                  style={{ padding: '5px 8px', border: 'none', borderRadius: '6px', color: '#fff', background: '#ef4444', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                    <p style={{ margin: '10px 0 0', color: hasApprovedListingDocument(inspectVenueModal) ? '#047857' : '#b45309', fontSize: '0.8rem', fontWeight: 700 }}>
                      {hasApprovedListingDocument(inspectVenueModal)
                        ? 'Document requirement met. Listing approval remains a separate action.'
                        : 'Listing approval is blocked until at least one valid document is approved.'}
                    </p>
                  </section>

                  {inspectVenueModal.rejection_reason && (
                    <div style={{ background: '#fee2e2', padding: '12px 14px', borderRadius: '8px', border: '1px solid #fecaca' }}>
                      <span style={{ fontSize: '0.75rem', color: '#991b1b', fontWeight: 700, display: 'block', marginBottom: '4px' }}>Previous Rejection Reason</span>
                      <p style={{ margin: 0, color: '#b91c1c', fontSize: '0.85rem' }}>
                        {inspectVenueModal.rejection_reason}
                      </p>
                    </div>
                  )}
                </div>

                <div style={{ padding: '16px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px', background: '#f8fafc', borderBottomLeftRadius: '16px', borderBottomRightRadius: '16px' }}>
                  <button
                    onClick={() => { setInspectPortfolioIndex(null); setInspectVenueModal(null); }}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Close
                  </button>
                  {inspectVenueModal.approval_status !== 'APPROVED' && (
                    <button
                      onClick={async () => {
                        const res = await ApiService.approveVenue(inspectVenueModal.id);
                        if (res.success) {
                          setVenues(prev => prev.map(item => item.id === inspectVenueModal.id ? { ...item, approval_status: 'APPROVED', is_verified: true, rejection_reason: undefined } : item));
                          toast.success(`Venue '${inspectVenueModal.title}' approved!`);
                          setInspectPortfolioIndex(null);
                          setInspectVenueModal(null);
                          onDataChange?.();
                        } else {
                          toast.error(res.error || 'Failed to approve listing.');
                        }
                      }}
                      disabled={inspectVenueModal.provider_account_approved !== true || !hasApprovedListingDocument(inspectVenueModal)}
                      title={inspectVenueModal.provider_account_approved !== true
                        ? 'Approve the linked business account first.'
                        : !hasApprovedListingDocument(inspectVenueModal)
                          ? 'Approve at least one valid document attached to this listing first.'
                          : undefined}
                      style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        border: 'none',
                        background: inspectVenueModal.provider_account_approved === true && hasApprovedListingDocument(inspectVenueModal) ? '#059669' : '#94a3b8',
                        color: '#fff',
                        fontWeight: 700,
                        cursor: inspectVenueModal.provider_account_approved === true && hasApprovedListingDocument(inspectVenueModal) ? 'pointer' : 'not-allowed',
                      }}
                    >
                      Approve Listing
                    </button>
                  )}
                  {inspectVenueModal.approval_status !== 'REJECTED' && (
                    <button
                      onClick={() => {
                        const target = inspectVenueModal;
                        setInspectPortfolioIndex(null);
                        setInspectVenueModal(null);
                        setRejectVenueModal(target);
                        setVenueRejectReason('');
                      }}
                      style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                    >
                      Reject Listing
                    </button>
                  )}
                </div>
              </div>
            </div>
            {inspectPortfolioIndex !== null && inspectPortfolioImages[inspectPortfolioIndex] && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Portfolio image preview"
                onClick={() => setInspectPortfolioIndex(null)}
                style={{ position: 'fixed', inset: 0, zIndex: 1300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', background: 'rgba(2, 6, 23, 0.92)' }}
              >
                <button
                  type="button"
                  onClick={() => setInspectPortfolioIndex(null)}
                  aria-label="Close portfolio preview"
                  style={{ position: 'absolute', top: '18px', right: '22px', width: '42px', height: '42px', border: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', background: 'rgba(255,255,255,.14)', cursor: 'pointer' }}
                >
                  <X size={22} />
                </button>
                {inspectPortfolioImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setInspectPortfolioIndex(index => index === null ? null : (index + inspectPortfolioImages.length - 1) % inspectPortfolioImages.length);
                    }}
                    aria-label="Previous portfolio image"
                    style={{ position: 'absolute', left: '18px', width: '44px', height: '44px', border: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', background: 'rgba(255,255,255,.14)', cursor: 'pointer' }}
                  >
                    <ChevronLeft size={24} />
                  </button>
                )}
                <figure onClick={(event) => event.stopPropagation()} style={{ maxWidth: 'min(1000px, 88vw)', maxHeight: '90vh', margin: 0, textAlign: 'center' }}>
                  <img
                    src={inspectPortfolioImages[inspectPortfolioIndex].safeUrl}
                    alt={inspectPortfolioImages[inspectPortfolioIndex].caption || `${inspectVenueModal.title} portfolio image ${inspectPortfolioIndex + 1}`}
                    style={{ display: 'block', maxWidth: '100%', maxHeight: '78vh', margin: '0 auto', objectFit: 'contain', borderRadius: '10px' }}
                  />
                  {(inspectPortfolioImages[inspectPortfolioIndex].caption || inspectPortfolioImages.length > 1) && (
                    <figcaption style={{ marginTop: '12px', color: '#e2e8f0', fontSize: '0.9rem' }}>
                      {inspectPortfolioImages[inspectPortfolioIndex].caption}
                      {inspectPortfolioImages.length > 1 && ` · ${inspectPortfolioIndex + 1} of ${inspectPortfolioImages.length}`}
                    </figcaption>
                  )}
                </figure>
                {inspectPortfolioImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setInspectPortfolioIndex(index => index === null ? null : (index + 1) % inspectPortfolioImages.length);
                    }}
                    aria-label="Next portfolio image"
                    style={{ position: 'absolute', right: '18px', width: '44px', height: '44px', border: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', background: 'rgba(255,255,255,.14)', cursor: 'pointer' }}
                  >
                    <ChevronRight size={24} />
                  </button>
                )}
              </div>
            )}
            </>
          )}

          {/* MODAL 6: Reject Venue with Reason Modal */}
          {rejectVenueModal && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1200,
              padding: '20px',
            }}>
              <div style={{ background: '#fff', borderRadius: '16px', maxWidth: '480px', width: '100%', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                <div style={{ width: '44px', height: '44px', borderRadius: '50%', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                  <AlertCircle size={24} />
                </div>
                <h3 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 800, color: '#1e293b' }}>
                  Reject Listing: {rejectVenueModal.title}
                </h3>
                <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: '#64748b' }}>
                  Please provide a specific reason explaining what requirements were not met so the host can address them.
                </p>

                <textarea
                  rows={4}
                  placeholder="e.g. Inadequate pricing clarity, incorrect location details, or poor image quality..."
                  value={venueRejectReason}
                  onChange={(e) => setVenueRejectReason(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '12px',
                    borderRadius: '8px',
                    border: '1.5px solid #cbd5e1',
                    fontSize: '0.88rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                    marginBottom: '20px',
                    resize: 'vertical',
                  }}
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    onClick={() => setRejectVenueModal(null)}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={async () => {
                      const res = await ApiService.rejectVenue(rejectVenueModal.id, venueRejectReason.trim() || 'Listing does not satisfy verification standards.');
                      if (res.success) {
                        setVenues(prev => prev.map(item => item.id === rejectVenueModal.id ? { ...item, approval_status: 'REJECTED', is_verified: false, rejection_reason: venueRejectReason.trim() } : item));
                        toast.success(`Listing '${rejectVenueModal.title}' has been rejected.`);
                        setRejectVenueModal(null);
                        onDataChange?.();
                      } else {
                        toast.error(res.error || 'Failed to reject listing.');
                      }
                    }}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Confirm Rejection
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* MODAL: REJECT VERIFICATION DOCUMENT */}
          {rejectingDocModal && (
            <div style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1200,
              padding: '20px',
            }}>
              <div style={{ background: '#fff', borderRadius: '16px', maxWidth: '500px', width: '100%', padding: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                <div style={{ width: '44px', height: '44px', borderRadius: '50%', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                  <AlertTriangle size={24} />
                </div>
                <h3 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 800, color: '#1e293b' }}>
                  Reject Document: {rejectingDocModal.title || rejectingDocModal.document_type_display}
                </h3>
                <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: '#64748b' }}>
                  Provide a clear reason for the document rejection. The provider will see this explanation and will be allowed to resubmit a valid replacement.
                </p>

                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Rejection Reason (Visible to Provider) *
                  </label>
                  <textarea
                    rows={3}
                    placeholder="e.g., The permit has expired, official seal is unreadable, or company registration name doesn't match..."
                    value={docRejectionReason}
                    onChange={(e) => setDocRejectionReason(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1.5px solid #cbd5e1',
                      fontSize: '0.88rem',
                      outline: 'none',
                      boxSizing: 'border-box',
                      fontFamily: 'inherit',
                      resize: 'vertical',
                    }}
                  />
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Internal Admin Notes (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Internal audit notes..."
                    value={docAdminNotes}
                    onChange={(e) => setDocAdminNotes(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.85rem',
                      outline: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    onClick={() => setRejectingDocModal(null)}
                    disabled={submittingDocReview}
                    style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={submittingDocReview}
                    onClick={async () => {
                      const reason = docRejectionReason.trim() || 'Document does not satisfy LOCYFY verification requirements.';
                      setSubmittingDocReview(true);
                      try {
                        const res = await ApiService.rejectVerificationDocument(rejectingDocModal.id, reason, docAdminNotes);
                        if (res.success) {
                          setVerificationDocuments(prev => prev.map(d => d.id === rejectingDocModal.id ? res.data || { ...d, status: 'REJECTED', rejection_reason: reason } : d));
                          toast.success(`Document marked as rejected.`);
                          setRejectingDocModal(null);
                          loadAdminData();
                          onDataChange?.();
                        } else {
                          toast.error(res.error || 'Failed to reject document.');
                        }
                      } catch (e: any) {
                        toast.error(e?.message || 'Error rejecting document.');
                      } finally {
                        setSubmittingDocReview(false);
                      }
                    }}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#ef4444',
                      color: '#fff',
                      fontWeight: 700,
                      cursor: submittingDocReview ? 'not-allowed' : 'pointer',
                      opacity: submittingDocReview ? 0.7 : 1,
                    }}
                  >
                    {submittingDocReview ? 'Submitting...' : 'Confirm Rejection'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};