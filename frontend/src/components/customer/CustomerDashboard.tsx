import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Booking, Venue, Review, Message, ConversationThread, EventItem, NotificationItem, ReminderPreference } from '../../types';
import './customer-dashboard.css';
import {
  Calendar,
  Clock,
  CheckCircle2,
  X,
  User as UserIcon,
  Search,
  Bell,
  MessageSquare,
  Settings,
  ChevronRight,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  MapPin,
  Star,
  Building2,
  Camera,
  CalendarX,
  Inbox,
  LogOut,
  RotateCw,
  Send,
  CalendarDays,
  AlertTriangle,
  ImageOff,
  Pencil,
  Trash2,
  Smartphone, // <-- Added for M-Pesa
  ThumbsUp,
  ThumbsDown,
  BarChart3,
} from 'lucide-react';
import { ApiService } from '../../services/api';
import toast from 'react-hot-toast';
import { MyEventsView } from './MyEventsView';
import { MpesaPaymentModal } from '../booking/MpesaPaymentModal'; // <-- Added M-Pesa Modal
import { getPaymentByBooking, type PaymentRecord } from '../../services/mpesa'; // <-- Added Payment API
import { VenueGrid } from '../marketplace/VenueGrid';
import { realtimeClient } from '../../services/realtime';
import { cleanImageUrl } from '../../utils/imageUtils';
import { CustomerReportsPage } from './CustomerReportsPage';

interface CustomerDashboardProps {
  bookings: Booking[];
  onBookingsChanged?: (bookings: Booking[]) => void;
  currentUser: any;
  onCancelBooking: (id: number) => void;
  handleSelectVenueWithTracking: (venue: Venue, source?: string) => void;
  onBookVenue: (venue: Venue) => void;
  onNavigateToMarketplace?: () => void;
  onLogout?: () => void;
  venues?: Venue[];
  services?: Venue[];
  initialTab?: 'dashboard' | 'events' | 'services' | 'venues' | 'bookings' | 'reviews' | 'reports' | 'messages' | 'profile' | 'settings';
  initialChatPartnerId?: number | null;
}

export const CustomerDashboard: React.FC<CustomerDashboardProps> = ({
  bookings = [],
  onBookingsChanged,
  currentUser,
  onCancelBooking: _onCancelBooking,
  handleSelectVenueWithTracking,
  onBookVenue,
  onNavigateToMarketplace,
  onLogout,
  venues = [],
  services = [],
  initialTab = 'dashboard',
  initialChatPartnerId = null,
}) => {
  const currentUserAvatarUrl = cleanImageUrl(currentUser?.avatar_url || currentUser?.profile_picture);
  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'events' | 'services' | 'venues' | 'bookings' | 'reviews' | 'reports' | 'messages' | 'profile' | 'settings'
  >(initialTab);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  useEffect(() => {
    setIsMobileSidebarOpen(false);
  }, [activeTab]);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const [events, setEvents] = useState<EventItem[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  type RecommendedVenue = Venue & {
    match_score: number;
    is_cold_start: boolean;
    recommendation_type: string;
  };
  type RecommendedService = Venue & {
    match_score: number;
    is_cold_start: boolean;
    recommendation_type: string;
  };
  type RecommendationFeedbackValue = 'RELEVANT' | 'NOT_RELEVANT';

  const [recommendedVenues, setRecommendedVenues] = useState<RecommendedVenue[]>([]);
  const [recommendedServices, setRecommendedServices] = useState<RecommendedService[]>([]);
  const [recommendationFeedback, setRecommendationFeedback] = useState<
    Record<string, RecommendationFeedbackValue>
  >({});
  const [savingRecommendationFeedback, setSavingRecommendationFeedback] = useState<
    Record<string, boolean>
  >({});
  const [isLoadingRecommendations, setIsLoadingRecommendations] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [lastSearchQuery, setLastSearchQuery] = useState('');
  const [recommendationResultsQuery, setRecommendationResultsQuery] = useState('');
  const nyeriLocationOptions = [
    'Nyeri County, Kenya', 'Nyeri', 'Karatina', 'Othaya', 'Mukurwe-ini',
    'Chaka', 'Kiganjo', 'Mweiga', 'Endarasha', 'Naro Moru', 'Ihururu',
    'Giakanja', 'Wamagana', 'Gakindu',
  ];
  const venueEventTypes = [
    'Graduation', 'Birthday', 'Wedding', 'Corporate / Meeting',
    'Anniversary', 'Conference', 'Baby Shower', 'Other',
  ];
  const [venueFilterDraft, setVenueFilterDraft] = useState({
    location: 'ALL',
    category: 'ALL',
    min_budget: '',
    max_budget: '',
    guest_count: '',
    event_type: '',
    price_basis: 'daily',
  });
  const [venueFilters, setVenueFilters] = useState({ ...venueFilterDraft });
  const [serviceFilterDraft, setServiceFilterDraft] = useState({
    location: 'ALL',
    category: 'ALL',
    min_budget: '',
    max_budget: '',
    guest_count: '',
    event_type: '',
  });
  const [serviceFilters, setServiceFilters] = useState({ ...serviceFilterDraft });
  const recommendationRequestId = useRef(0);
  const initialRecommendationsUserId = useRef<string | null>(null);
  const normalizeRecommendationText = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const normalizedRecommendationQuery = normalizeRecommendationText(recommendationResultsQuery);
  const queryTerms = normalizedRecommendationQuery.split(' ').filter(Boolean);
  const getSearchMatchScore = (listing: Venue) => {
    if (queryTerms.length === 0) return 0;

    const titleAndCategory = normalizeRecommendationText(
      `${listing.title} ${listing.category} ${listing.category_display || ''}`
    );
    const searchableText = normalizeRecommendationText(
      `${titleAndCategory} ${listing.description || ''}`
    );
    if (` ${titleAndCategory} `.includes(` ${normalizedRecommendationQuery} `)) return 2;
    if (` ${searchableText} `.includes(` ${normalizedRecommendationQuery} `)) return 1;

    const searchableTerms = new Set(searchableText.split(' '));
    return queryTerms.filter((term) => searchableTerms.has(term)).length / queryTerms.length;
  };
  const recommendedVenuesForDisplay = [...recommendedVenues].sort((first, second) =>
    getSearchMatchScore(second) - getSearchMatchScore(first)
    || second.match_score - first.match_score
  );
  const recommendedServicesForDisplay = [...recommendedServices].sort((first, second) =>
    getSearchMatchScore(second) - getSearchMatchScore(first)
    || second.match_score - first.match_score
  );
  const venueSearchRelevance = recommendedVenuesForDisplay.length > 0
    ? getSearchMatchScore(recommendedVenuesForDisplay[0])
    : -1;
  const serviceSearchRelevance = recommendedServicesForDisplay.length > 0
    ? getSearchMatchScore(recommendedServicesForDisplay[0])
    : -1;
  const matchesRecommendationQuery = (terms: string[]) =>
    terms.some((term) => ` ${normalizedRecommendationQuery} `.includes(` ${term} `));
  const searchedForServices = matchesRecommendationQuery([
    'service', 'services', 'vendor', 'vendors', 'provider', 'providers',
    'photography', 'photographer', 'photographers', 'catering', 'decoration',
    'decorator', 'decorators', 'entertainment', 'dj', 'planning', 'planner',
    'planners', 'sound', 'beauty', 'funeral', 'transport', 'florist',
    'videography', 'videographer', 'equipment rental', 'rentals',
  ]) && recommendedServices.length > 0;
  const searchedForVenues = matchesRecommendationQuery([
    'venue', 'venues', 'event space', 'event spaces', 'event hall', 'event halls',
    'hall', 'halls',
  ]) && recommendedVenues.length > 0;
  const showServicesFirst = Boolean(recommendationResultsQuery)
    && (
      searchedForServices !== searchedForVenues
        ? searchedForServices
        : recommendedServices.length > 0
          && (
            recommendedVenues.length === 0
            || serviceSearchRelevance > venueSearchRelevance
            || (
              serviceSearchRelevance === venueSearchRelevance
              && recommendedServicesForDisplay[0].match_score
                > (recommendedVenuesForDisplay[0]?.match_score ?? 0)
            )
          )
    );

  const fetchRecommendations = useCallback(async (query: string) => {
    if (!currentUser?.id) return;

    const requestId = ++recommendationRequestId.current;
    setIsLoadingRecommendations(true);
    setRecommendationsError(null);

    try {
      const [venueResult, serviceResult] = await Promise.allSettled([
        ApiService.getVenueRecommendations(query, venueFilters),
        ApiService.getServiceRecommendations(query, serviceFilters),
      ]);
      if (requestId !== recommendationRequestId.current) return;

      let failed = false;

      if (venueResult.status === 'fulfilled') {
        setRecommendedVenues(venueResult.value.filter(
          (venue) => venue.listing_type === 'VENUE' && Number(venue.capacity) > 0
        ));
      } else {
        console.error('Error fetching venue recommendations:', venueResult.reason);
        failed = true;
      }

      if (serviceResult.status === 'fulfilled') {
        setRecommendedServices(serviceResult.value);
      } else {
        console.error('Error fetching service listings:', serviceResult.reason);
        failed = true;
      }

      if (failed) {
        setRecommendationsError(
          'Some recommendations could not be loaded. Please try again.'
        );
      } else {
        setRecommendationResultsQuery(query.trim());
      }
    } catch (error) {
      if (requestId !== recommendationRequestId.current) return;
      console.error('Error fetching recommendations:', error);
      setRecommendedVenues([]);
      setRecommendedServices([]);
      setRecommendationsError('Failed to load recommendations. Please try again.');
    } finally {
      if (requestId === recommendationRequestId.current) {
        setIsLoadingRecommendations(false);
      }
    }
  }, [currentUser?.id, venueFilters, serviceFilters]);

  useEffect(() => {
    if (!currentUser?.id) return;

    const userId = String(currentUser.id);
    if (initialRecommendationsUserId.current === userId) return;
    initialRecommendationsUserId.current = userId;
    setLastSearchQuery('');
    setRecommendationResultsQuery('');
    setHasSearched(true);
    void fetchRecommendations('');
  }, [currentUser?.id, fetchRecommendations]);

  useEffect(() => {
    if (!currentUser?.id || !hasSearched) return;
    void fetchRecommendations(lastSearchQuery);
  }, [venueFilters, serviceFilters]);

  const submitRecommendationFeedback = async (
    listing: RecommendedVenue | RecommendedService,
    listingType: 'VENUE' | 'SERVICE',
    feedback: RecommendationFeedbackValue,
  ) => {
    const key = `${listingType}:${listing.id}`;
    setSavingRecommendationFeedback((current) => ({ ...current, [key]: true }));

    try {
      const saved = await ApiService.trackInteraction({
        event_type: 'RECOMMENDATION_FEEDBACK',
        venue: listing.id,
        category: listing.category,
        search_query: lastSearchQuery,
        source: 'CUSTOMER_RECOMMENDATION',
        metadata: { feedback },
      });

      if (!saved) {
        toast.error('Could not save your recommendation feedback. Please try again.');
        return;
      }

      setRecommendationFeedback((current) => ({ ...current, [key]: feedback }));
      toast.success('Thanks, your feedback will help improve recommendations.');
    } finally {
      setSavingRecommendationFeedback((current) => ({ ...current, [key]: false }));
    }
  };

  const renderRecommendationFeedback = (
    listing: RecommendedVenue | RecommendedService,
    listingType: 'VENUE' | 'SERVICE',
  ) => {
    const key = `${listingType}:${listing.id}`;
    const selectedFeedback = recommendationFeedback[key];
    const isSaving = Boolean(savingRecommendationFeedback[key]);

    return (
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        marginTop: '10px',
      }}>
        <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
          Was this recommendation relevant?
        </span>
        <div role="group" aria-label="Recommendation relevance feedback" style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            title="Relevant"
            aria-label="Mark recommendation relevant"
            aria-pressed={selectedFeedback === 'RELEVANT'}
            disabled={isSaving}
            onClick={() => void submitRecommendationFeedback(listing, listingType, 'RELEVANT')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 8px',
              borderRadius: '7px',
              border: `1px solid ${selectedFeedback === 'RELEVANT' ? '#86efac' : '#cbd5e1'}`,
              background: selectedFeedback === 'RELEVANT' ? '#dcfce7' : '#ffffff',
              color: selectedFeedback === 'RELEVANT' ? '#15803d' : '#64748b',
              cursor: isSaving ? 'wait' : 'pointer',
            }}
          >
            <ThumbsUp size={14} /> Relevant
          </button>
          <button
            type="button"
            title="Not relevant"
            aria-label="Mark recommendation not relevant"
            aria-pressed={selectedFeedback === 'NOT_RELEVANT'}
            disabled={isSaving}
            onClick={() => void submitRecommendationFeedback(listing, listingType, 'NOT_RELEVANT')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '6px 8px',
              borderRadius: '7px',
              border: `1px solid ${selectedFeedback === 'NOT_RELEVANT' ? '#fca5a5' : '#cbd5e1'}`,
              background: selectedFeedback === 'NOT_RELEVANT' ? '#fee2e2' : '#ffffff',
              color: selectedFeedback === 'NOT_RELEVANT' ? '#b91c1c' : '#64748b',
              cursor: isSaving ? 'wait' : 'pointer',
            }}
          >
            <ThumbsDown size={14} /> Not relevant
          </button>
        </div>
      </div>
    );
  };

  const handleSearch = async () => {
    const query = searchQuery.trim();

    if (!query) {
      toast.error('Please enter something to search for.');
      return;
    }

    if (!currentUser?.id) {
      toast.error('Please log in to search.');
      return;
    }

    try {
      void ApiService.trackInteraction({
        event_type: 'SEARCH',
        search_query: query,
        source: 'CUSTOMER_DASHBOARD',
      }).then((tracked) => {
        if (!tracked) {
          console.warn('Search activity could not be recorded; continuing with recommendations.');
        }
      });

      setLastSearchQuery(query);
      setRecommendationResultsQuery('');
      setHasSearched(true);
      setActiveTab('dashboard');
      await fetchRecommendations(query);
    } catch (error) {
      console.error('Error processing customer search:', error);
      toast.error('Search failed. Please try again.');
    }
  };

  const applyVenueFilters = () => {
    setVenueFilters({ ...venueFilterDraft });
  };

  const resetVenueFilters = () => {
    const reset = {
      location: 'ALL',
      category: 'ALL',
      min_budget: '',
      max_budget: '',
      guest_count: '',
      event_type: '',
      price_basis: 'daily',
    };
    setVenueFilterDraft(reset);
    setVenueFilters(reset);
  };

  const applyServiceFilters = () => {
    setServiceFilters({ ...serviceFilterDraft });
  };

  const resetServiceFilters = () => {
    const reset = {
      location: 'ALL',
      category: 'ALL',
      min_budget: '',
      max_budget: '',
      guest_count: '',
      event_type: '',
    };
    setServiceFilterDraft(reset);
    setServiceFilters(reset);
  };

  const fetchEvents = useCallback(async () => {
    if (!currentUser?.id) return;
    setIsLoadingEvents(true);
    setEventsError(null);
    try {
      const data = await ApiService.getEvents(currentUser.id);
      setEvents(data);
    } catch (e: any) {
      console.error('Error fetching events:', e);
      setEventsError(e.message || 'Failed to load events. Please try again.');
    } finally {
      setIsLoadingEvents(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleCreateEvent = async (formData: Partial<EventItem>): Promise<boolean> => {
    if (!currentUser?.id) {
      toast.error('You must be logged in to create an event.');
      return false;
    }
    const res = await ApiService.createEvent({ ...formData, owner: currentUser.id });
    if (res.success && res.data) {
      toast.success('Event created successfully!');
      setEvents((prev) => [res.data!, ...prev]);
      return true;
    } else {
      toast.error(res.error || 'Failed to create event.');
      return false;
    }
  };

  const handleUpdateEvent = async (id: number, formData: Partial<EventItem>): Promise<boolean> => {
    const res = await ApiService.updateEvent(id, formData);
    if (res.success && res.data) {
      toast.success('Event updated successfully!');
      setEvents((prev) => prev.map((ev) => (ev.id === id ? res.data! : ev)));
      return true;
    } else {
      toast.error(res.error || 'Failed to update event.');
      return false;
    }
  };

  const handleDeleteEvent = async (id: number): Promise<boolean> => {
    const ok = await ApiService.deleteEvent(id);
    if (ok) {
      toast.success('Event deleted successfully.');
      setEvents((prev) => prev.filter((ev) => ev.id !== id));
      return true;
    } else {
      toast.error('Failed to delete event.');
      return false;
    }
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationTarget, setNotificationTarget] = useState<{
    notificationId: number;
    eventId: number;
    taskId?: number;
  } | null>(null);
  const [reminderPrefs, setReminderPrefs] = useState<ReminderPreference>({
    in_app_enabled: true,
    email_enabled: false,
    remind_7_days: true,
    remind_1_day: true,
    remind_due_today: true,
    remind_overdue: true,
  });
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [selectedBookingDetails, setSelectedBookingDetails] = useState<any | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [bookingFilterStatus, setBookingFilterStatus] = useState<string>('ALL');

  // Customer Cancellation Modal state
  const [cancellingBooking, setCancellingBooking] = useState<any | null>(null);
  const [cancellationReason, setCancellationReason] = useState<string>('');
  const [isSubmittingCancel, setIsSubmittingCancel] = useState<boolean>(false);

  useEffect(() => {
    if (!showAccountMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountMenuRef.current?.contains(event.target)) {
        setShowAccountMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAccountMenu(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showAccountMenu]);

  // M-Pesa Payment State
  const [paymentBooking, setPaymentBooking] = useState<any | null>(null);
  const [payments, setPayments] = useState<Record<number, PaymentRecord | null>>({});

  // Sync notifications from backend
  const syncNotifications = useCallback(async () => {
    if (!currentUser?.id) return;
    try {
      const items = await ApiService.getNotifications(currentUser.id);
      if (Array.isArray(items)) {
        setNotifications(items);
      }
    } catch (e) {
      console.error('Failed to sync notifications:', e);
    }
  }, [currentUser?.id]);

  const handleNotificationClick = async (notification: NotificationItem) => {
    if (!notification.is_read) {
      const markedRead = currentUser?.id
        ? await ApiService.markNotificationRead(notification.id, currentUser.id)
        : false;
      if (markedRead) {
        setNotifications(prev => prev.map(item => (
          item.id === notification.id ? { ...item, is_read: true } : item
        )));
      } else {
        toast.error('Could not mark this notification as read.');
      }
    }

    setShowNotifications(false);
    if (!notification.event && !notification.booking && !notification.source_message) return;

    if (notification.event) {
      setNotificationTarget({
        notificationId: notification.id,
        eventId: notification.event,
        taskId: notification.task ?? undefined,
      });
      setActiveTab('events');
      toast(notification.task ? 'Opening checklist task...' : 'Opening event...', { icon: '📋' });
      return;
    }

    if (notification.message_sender_id) {
      const relatedBooking = localBookings.find(item => item.id === notification.booking) ?? null;
      setActiveThreadBooking(relatedBooking);
      setSelectedPartnerId(notification.message_sender_id);
      setActiveTab('messages');
      toast('Opening conversation...', { icon: '💬' });
      return;
    }

    if (notification.booking) {
      const bookingDetails = upcomingDisplayList.find(item => item.id === notification.booking);
      setActiveTab('bookings');
      if (bookingDetails) {
        setSelectedBookingDetails(bookingDetails);
        toast('Opening booking details...', { icon: '📋' });
      } else {
        toast.error('This booking is no longer available in your dashboard.');
      }
    }
  };

  const clearNotificationTarget = useCallback((notificationId: number) => {
    setNotificationTarget(current => (
      current?.notificationId === notificationId ? null : current
    ));
  }, []);

  // Sync reminder preferences
  const syncReminderPreferences = useCallback(async () => {
    if (!currentUser?.id) return;
    try {
      const prefs = await ApiService.getReminderPreferences(currentUser.id);
      if (prefs) {
        setReminderPrefs(prefs);
      }
    } catch (e) {
      console.error('Failed to fetch reminder prefs:', e);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    syncNotifications();
    syncReminderPreferences();
    return realtimeClient.subscribe((event) => {
      if (
        event.type === 'NOTIFICATION_CREATED' ||
        event.type === 'NOTIFICATION_UPDATED' ||
        event.type === 'NOTIFICATIONS_READ'
      ) {
        void syncNotifications();
      }
    });
  }, [syncNotifications, syncReminderPreferences]);

  // Live Customer Bookings State (Auto-sync with backend changes)
  const [localBookings, setLocalBookings] = useState<Booking[]>(bookings);
  const [isRefreshingBookings, setIsRefreshingBookings] = useState(false);

  useEffect(() => {
    setLocalBookings(bookings);
  }, [bookings]);

  const syncBookings = useCallback(async (showIndicator = false) => {
    if (!currentUser?.id) return;
    if (showIndicator) setIsRefreshingBookings(true);
    try {
      const fresh = await ApiService.getBookingsStrict(currentUser.id);
      if (Array.isArray(fresh)) {
        setLocalBookings(fresh);
        onBookingsChanged?.(fresh);
      }
    } catch (e) {
      console.error('Error fetching fresh bookings:', e);
    } finally {
      if (showIndicator) setIsRefreshingBookings(false);
    }
  }, [currentUser?.id, onBookingsChanged]);

  // Fetch M-Pesa payments for active bookings
  const syncPayments = useCallback(async () => {
    if (!currentUser?.id || localBookings.length === 0) return;
    const results: Record<number, PaymentRecord | null> = {};
    for (const b of localBookings) {
      if (b.status === 'APPROVED' || (b.status as any) === 'CONFIRMED') {
        const p = await getPaymentByBooking(b.id);
        results[b.id] = p;
      }
    }
    setPayments(results);
  }, [currentUser?.id, localBookings]);

  useEffect(() => {
    syncPayments();
  }, [syncPayments]);

  const handleConfirmCancellation = async () => {
    if (!cancellingBooking) return;
    setIsSubmittingCancel(true);
    try {
      const res = await ApiService.updateBookingStatus(cancellingBooking.id, 'CANCELLED', {
        reason: cancellationReason.trim() || 'Cancelled by customer'
      });
      if (res.success) {
        toast.success('Booking cancelled successfully.');
        setCancellingBooking(null);
        setCancellationReason('');
        setSelectedBookingDetails(null);
        syncBookings(true);
      } else {
        toast.error(res.error || 'Failed to cancel booking.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Error processing cancellation.');
    } finally {
      setIsSubmittingCancel(false);
    }
  };

  // Refetch when switching tabs or when window regains focus
  useEffect(() => {
    syncBookings();
  }, [syncBookings, activeTab]);

  useEffect(() => {
    const handleFocus = () => syncBookings();
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [syncBookings]);

  useEffect(() => realtimeClient.subscribe((event) => {
    if (event.type === 'CONNECTION_RESTORED') {
      void syncBookings();
      void syncNotifications();
      void fetchEvents();
    } else if (
      event.type === 'BOOKING_STATUS_UPDATED' ||
      event.type === 'NEW_BOOKING' ||
      event.type === 'BOOKING_REMOVED'
    ) {
      void syncBookings();
    } else if (
      event.type === 'CUSTOMER_EVENT_CREATED' ||
      event.type === 'CUSTOMER_EVENT_UPDATED' ||
      event.type === 'CUSTOMER_EVENT_REMOVED' ||
      event.type === 'EVENT_TASK_CREATED' ||
      event.type === 'EVENT_TASK_UPDATED' ||
      event.type === 'EVENT_TASK_REMOVED'
    ) {
      void fetchEvents();
    }
  }), [
    activeTab,
    fetchEvents,
    syncBookings,
    syncNotifications,
  ]);

  // Customer Reviews State
  const [reviewModalBooking, setReviewModalBooking] = useState<Booking | null>(null);
  const [editingReview, setEditingReview] = useState<Review | null>(null);
  const [ratingScore, setRatingScore] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState<boolean>(false);
  const [deletingReviewId, setDeletingReviewId] = useState<number | null>(null);
  const [myReviews, setMyReviews] = useState<Review[]>([]);
  const [loadingMyReviews, setLoadingMyReviews] = useState<boolean>(false);

  const fetchMyReviews = async () => {
    if (!currentUser?.id) {
      setMyReviews([]);
      return;
    }

    try {
      setLoadingMyReviews(true);
      const data = await ApiService.getReviews({ user: currentUser.id });
      setMyReviews(data);
    } catch (e) {
      console.error('Error fetching my reviews:', e);
    } finally {
      setLoadingMyReviews(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'reviews') {
      fetchMyReviews();
    }
  }, [activeTab, currentUser?.id]);

  const closeReviewModal = () => {
    setReviewModalBooking(null);
    setEditingReview(null);
    setRatingScore(0);
    setHoverRating(0);
    setReviewComment('');
  };

  const handleSubmitReview = async () => {
    if (ratingScore < 1 || ratingScore > 5) {
      toast.error('Please select a star rating between 1 and 5.');
      return;
    }
    if (!editingReview && !reviewModalBooking) return;

    try {
      setSubmittingReview(true);
      if (editingReview) {
        const result = await ApiService.updateReview(editingReview.id, {
          rating: ratingScore,
          comment: reviewComment.trim(),
        });
        if (!result.success) throw new Error(result.error || 'Failed to update review.');
        toast.success('Your review has been updated.');
      } else if (reviewModalBooking) {
        const result = await ApiService.submitReview({
          booking: reviewModalBooking.id,
          venue: reviewModalBooking.venue,
          vendor: reviewModalBooking.vendor,
          rating: ratingScore,
          comment: reviewComment.trim(),
        });
        if (!result.success) throw new Error(result.error || 'Failed to submit review.');
        toast.success('Thank you! Your verified review has been submitted.');
        reviewModalBooking.has_reviewed = true;
        syncBookings();
      }

      closeReviewModal();
      await fetchMyReviews();
    } catch (err: any) {
      const errDetail = err.response?.data?.error || err.response?.data?.detail || err.message || 'Failed to save review.';
      toast.error(errDetail);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteReview = async (review: Review) => {
    if (!window.confirm('Delete this review? This will remove your rating and comment.')) return;

    try {
      setDeletingReviewId(review.id);
      const deleted = await ApiService.deleteReview(review.id);
      if (!deleted) throw new Error('Failed to delete review.');

      setMyReviews(previous => previous.filter(item => item.id !== review.id));
      setLocalBookings(previous => previous.map(booking => (
        booking.id === review.booking ? { ...booking, has_reviewed: false } : booking
      )));
      await syncBookings();
      toast.success('Your review has been deleted.');
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete review.');
    } finally {
      setDeletingReviewId(null);
    }
  };

  // Customer Direct Messaging State
  const [conversations, setConversations] = useState<ConversationThread[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState<number | null>(initialChatPartnerId || null);
  const [activeThreadBooking, setActiveThreadBooking] = useState<Booking | null>(null);
  const [threadMessages, setThreadMessages] = useState<Message[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [sendingDraft, setSendingDraft] = useState(false);

  const fetchConversations = useCallback(async () => {
    if (!currentUser?.id) return;
    try {
      setLoadingConversations(true);
      const convs = await ApiService.getConversations(currentUser.id);
      setConversations(convs);
      if (convs.length > 0 && !selectedPartnerId) {
        setSelectedPartnerId(convs[0].partner_id);
      }
    } catch (e) {
      console.error("Failed to load conversations", e);
    } finally {
      setLoadingConversations(false);
    }
  }, [currentUser?.id, selectedPartnerId]);

  const fetchThreadMessages = useCallback(async (partnerId: number) => {
    if (!currentUser?.id) return;
    try {
      setLoadingMessages(true);
      const msgs = await ApiService.getMessages({ user: currentUser.id, partner: partnerId });
      setThreadMessages(msgs);
      await ApiService.markThreadRead(currentUser.id, partnerId);
    } catch (e) {
      console.error("Failed to load thread messages", e);
    } finally {
      setLoadingMessages(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (initialChatPartnerId) {
      setSelectedPartnerId(initialChatPartnerId);
      fetchThreadMessages(initialChatPartnerId);
    }
  }, [initialChatPartnerId, fetchThreadMessages]);

  useEffect(() => {
    if (activeTab === 'messages') {
      fetchConversations();
    }
  }, [activeTab, fetchConversations]);

  useEffect(() => {
    if (activeTab === 'messages' && selectedPartnerId) {
      fetchThreadMessages(selectedPartnerId);
    }
  }, [activeTab, selectedPartnerId, fetchThreadMessages]);

  useEffect(() => realtimeClient.subscribe((event) => {
    if (event.type === 'CONNECTION_RESTORED') {
      void fetchConversations();
      if (activeTab === 'messages' && selectedPartnerId) {
        void fetchThreadMessages(selectedPartnerId);
      }
      return;
    }
    if (event.type !== 'NEW_MESSAGE') return;
    void fetchConversations();
    if (activeTab === 'messages' && event.sender_id === selectedPartnerId && selectedPartnerId) {
      void fetchThreadMessages(selectedPartnerId);
    }
  }), [activeTab, fetchConversations, fetchThreadMessages, selectedPartnerId]);

  const handleSendMessage = async () => {
    if (!messageDraft.trim() || !currentUser?.id || !selectedPartnerId) return;
    const content = messageDraft.trim();
    setMessageDraft('');
    setSendingDraft(true);
    try {
      const sent = await ApiService.sendMessage({
        sender: currentUser.id,
        recipient: selectedPartnerId,
        content,
        booking: activeThreadBooking?.id,
        venue: activeThreadBooking?.venue,
        vendor: activeThreadBooking?.vendor,
      });
      if (sent) {
        setThreadMessages(prev => [...prev, sent]);
        fetchConversations();
      } else {
        toast.error("Failed to send message.");
      }
    } catch {
      toast.error("Error sending message.");
    } finally {
      setSendingDraft(false);
    }
  };

  const handleStartChatWithBooking = (booking: Booking) => {
    const providerId = booking.provider_user_id ||
      (booking.venue_details?.owner_user_id) ||
      (booking.vendor_details?.user);
    if (!providerId) {
      toast.error("Provider contact details unavailable.");
      return;
    }
    setActiveThreadBooking(booking);
    setSelectedPartnerId(providerId);
    setActiveTab('messages');
    fetchThreadMessages(providerId);
  };

  // Greeting dynamic calculation
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const displayName = currentUser?.first_name
    ? currentUser.first_name
    : (currentUser?.username ? currentUser.username.charAt(0).toUpperCase() + currentUser.username.slice(1) : 'Guest');

  // Pure real counts from database / fresh state
  const totalBookingsCount = localBookings.length;
  const pendingCount = localBookings.filter((b) => b.status === 'PENDING').length;
  const confirmedCount = localBookings.filter((b) => b.status === 'APPROVED' || (b.status as any) === 'CONFIRMED').length;
  const completedCount = localBookings.filter((b) => b.status === 'COMPLETED').length;

  // Real upcoming bookings
  const upcomingDisplayList = localBookings.map((b) => {
    const title = b.venue_details?.title
      ? `${b.venue_details.title} (Venue)`
      : b.vendor_details?.business_name
        ? `${b.vendor_details.business_name} (Vendor)`
        : `${b.event_title} (${b.event_type})`;
    const location = b.venue_details?.location || b.vendor_details?.location || 'Not specified';
    const img = b.venue_details?.image_url || '';

    const displayStatus = (b.status === 'APPROVED' || (b.status as any) === 'CONFIRMED')
      ? 'Confirmed'
      : b.status === 'PENDING'
        ? 'Pending'
        : b.status === 'COMPLETED'
          ? 'Completed'
          : b.status === 'REJECTED'
            ? 'Declined'
            : 'Cancelled';

    const payment = payments[b.id];
    const isPaid = payment?.status === 'SUCCESS';

    return {
      id: b.id,
      title,
      category: b.venue ? 'Venue' : 'Vendor',
      date: `${b.event_date}`,
      location,
      status: displayStatus,
      price: `KES ${Number(b.total_price || 0).toLocaleString()}`,
      image: img,
      contact: b.venue_details?.address || 'Locyfy Host',
      notes: b.notes || `${b.guest_count} Attendees expected`,
      rawBooking: b,
      isPaid,
      isSimulated: payment?.isSimulated ?? false,
      paymentReceipt: payment?.mpesaReceiptNumber
    };
  });

  // Dynamically generated recent activity from real bookings
  const dynamicRecentActivity = localBookings.slice(0, 5).map((b) => {
    const targetName = b.venue_details?.title || b.vendor_details?.business_name || b.event_title;
    const isApproved = b.status === 'APPROVED' || (b.status as any) === 'CONFIRMED';
    const isPending = b.status === 'PENDING';
    const isCompleted = b.status === 'COMPLETED';

    const text = isApproved
      ? `Your booking at ${targetName} has been confirmed.`
      : isPending
        ? `Your booking request for ${targetName} is pending review.`
        : isCompleted
          ? `Your event at ${targetName} is marked completed.`
          : `Your booking for ${targetName} status is ${b.status.toLowerCase()}.`;

    const time = b.created_at ? new Date(b.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : b.event_date;

    return {
      id: b.id,
      type: isApproved ? 'confirmed' : isPending ? 'pending' : 'completed',
      text,
      time,
    };
  });

  const handleProfilePictureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0 && currentUser) {
      const file = e.target.files[0];
      setIsUploading(true);
      const newUrl = await ApiService.uploadProfilePicture(currentUser.id, file);
      if (newUrl) {
        currentUser.profile_picture = newUrl;
        currentUser.avatar_url = newUrl;
        toast.success('Profile picture updated successfully!');
      } else {
        toast.error('Failed to upload profile picture.');
      }
      setIsUploading(false);
    }
  };

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  // Real featured venues from database
  const featuredVenuesList = venues.slice(0, 3).map((v) => ({
    id: v.id,
    name: v.title,
    location: v.location || 'Nyeri County, Kenya',
    rating: Number(v.rating || 0).toFixed(1),
    reviews: v.review_count || 0,
    image: v.image_url || '',
  }));

  return (
    <div className={`customer-dashboard-layout ${isSidebarCollapsed ? 'customer-sidebar-collapsed' : ''}`}>
      {/* 1. LEFT SIDEBAR (Dark Teal #08332d) */}
      {isMobileSidebarOpen && (
        <div
          className="customer-sidebar-backdrop"
          onClick={() => setIsMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`customer-sidebar ${isMobileSidebarOpen ? 'open' : ''}`}>
        <div className="customer-sidebar-header">
          <button
            type="button"
            className="customer-sidebar-logo"
            onClick={() => setActiveTab('dashboard')}
            title="Go to Customer Dashboard"
            aria-label="Go to Customer Dashboard"
          >
            <div className="customer-logo-icon">
              <Calendar size={22} color="#5eead4" />
            </div>
            <div>
              <div className="customer-brand-title">Locyfy</div>
              <div className="customer-brand-tagline">Customer Dashboard</div>
            </div>
          </button>
          <button
            type="button"
            className="customer-sidebar-collapse-btn"
            onClick={() => setIsSidebarCollapsed((collapsed) => !collapsed)}
            aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {isSidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <button
            type="button"
            className="customer-sidebar-close-btn"
            onClick={() => setIsMobileSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X size={20} />
          </button>
        </div>


        {/* Sidebar Nav Items */}
        <nav
          className="customer-sidebar-nav"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('button')) setIsMobileSidebarOpen(false);
          }}
        >
          <button
            className={`customer-nav-item ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
            aria-label="Dashboard"
            title="Dashboard"
          >
            <div className="customer-nav-item-left">
              <Calendar size={18} />
              <span>Dashboard</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'events' ? 'active' : ''}`}
            onClick={() => setActiveTab('events')}
            aria-label="My Events"
            title="My Events"
          >
            <div className="customer-nav-item-left">
              <CalendarDays size={18} />
              <span>My Events</span>
            </div>
            {events.length > 0 && (
              <span className={`customer-nav-badge ${activeTab === 'events' ? 'active-badge' : ''}`}>
                {events.length}
              </span>
            )}
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'services' ? 'active' : ''}`}
            onClick={() => setActiveTab('services')}
            aria-label="Browse Services"
            title="Browse Services"
          >
            <div className="customer-nav-item-left">
              <Search size={18} />
              <span>Browse Services</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'venues' ? 'active' : ''}`}
            onClick={() => setActiveTab('venues')}
            aria-label="Browse Venues"
            title="Browse Venues"
          >
            <div className="customer-nav-item-left">
              <Building2 size={18} />
              <span>Browse Venues</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'bookings' ? 'active' : ''}`}
            onClick={() => setActiveTab('bookings')}
            aria-label="My Bookings"
            title="My Bookings"
          >
            <div className="customer-nav-item-left">
              <Calendar size={18} />
              <span>My Bookings</span>
            </div>
            {totalBookingsCount > 0 && (
              <span className={`customer-nav-badge ${activeTab === 'bookings' ? 'active-badge' : ''}`}>
                {totalBookingsCount}
              </span>
            )}
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'reviews' ? 'active' : ''}`}
            onClick={() => setActiveTab('reviews')}
            aria-label="My Reviews"
            title="My Reviews"
          >
            <div className="customer-nav-item-left">
              <Star size={18} />
              <span>My Reviews</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => setActiveTab('reports')}
            aria-label="My Reports"
            title="My Reports"
          >
            <div className="customer-nav-item-left">
              <BarChart3 size={18} />
              <span>My Reports</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'messages' ? 'active' : ''}`}
            onClick={() => setActiveTab('messages')}
            aria-label="Messages"
            title="Messages"
          >
            <div className="customer-nav-item-left">
              <MessageSquare size={18} />
              <span>Messages</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'profile' ? 'active' : ''}`}
            onClick={() => setActiveTab('profile')}
            aria-label="My Profile"
            title="My Profile"
          >
            <div className="customer-nav-item-left">
              <UserIcon size={18} />
              <span>My Profile</span>
            </div>
          </button>

          <button
            className={`customer-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
            aria-label="Settings"
            title="Settings"
          >
            <div className="customer-nav-item-left">
              <Settings size={18} />
              <span>Settings</span>
            </div>
          </button>
        </nav>

        {onLogout && (
          <div className="customer-sidebar-footer">
            <button
              type="button"
              className="customer-nav-item customer-sidebar-logout"
              onClick={onLogout}
              aria-label="Log out"
              title="Log out"
            >
              <div className="customer-nav-item-left">
                <LogOut size={18} />
                <span>Log out</span>
              </div>
            </button>
          </div>
        )}

      </aside>

      {/* 2. MAIN DASHBOARD AREA */}
      <main className="customer-main-area">
        {/* Top Header */}
        <header className="customer-topbar">
          <button
            type="button"
            className="customer-mobile-menu-btn"
            onClick={() => {
              setIsSidebarCollapsed(false);
              setIsMobileSidebarOpen(true);
            }}
            aria-label="Open navigation"
          >
            <Menu size={20} />
          </button>
          <div className="customer-search-box">
            <input
              type="text"
              placeholder="Search for venues, services, or events..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleSearch();
                }
              }}
            />
            <button
              type="button"
              className="dashboard-search-submit"
              onClick={handleSearch}
              aria-label="Search venues, services, or events"
              title="Search"
            >
              <Search size={18} />
            </button>
          </div>

          <div className="customer-topbar-actions">
            {(() => {
              const unreadNotifsCount = notifications.filter(n => !n.is_read).length;
              return (
                <div style={{ position: 'relative' }}>
                  <button
                    className="customer-notif-btn"
                    onClick={() => setShowNotifications(!showNotifications)}
                    title="Notifications"
                    aria-label={`Notifications${unreadNotifsCount ? ` (${unreadNotifsCount} unread)` : ''}`}
                    aria-expanded={showNotifications}
                  >
                    <Bell size={20} />
                    {unreadNotifsCount > 0 && <span className="customer-notif-badge">{unreadNotifsCount}</span>}
                  </button>

                  {/* Notification Popover */}
                  {showNotifications && (
                    <div
                      className="customer-notifications-popover"
                      style={{
                        position: 'absolute',
                        top: '52px',
                        right: 0,
                        width: '360px',
                        maxHeight: '440px',
                        background: '#ffffff',
                        borderRadius: '16px',
                        boxShadow: '0 20px 40px rgba(0, 0, 0, 0.18)',
                        border: '1px solid #e2e8f0',
                        zIndex: 100,
                        padding: '16px',
                        display: 'flex',
                        flexDirection: 'column',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', borderBottom: '1px solid #f1f5f9', paddingBottom: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <h4 style={{ fontSize: '0.98rem', fontWeight: 800, margin: 0, color: '#0f172a' }}>Notifications</h4>
                          {unreadNotifsCount > 0 && (
                            <span style={{ fontSize: '0.72rem', background: '#fee2e2', color: '#ef4444', padding: '2px 8px', borderRadius: '12px', fontWeight: 700 }}>
                              {unreadNotifsCount} new
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          {unreadNotifsCount > 0 && (
                            <span
                              style={{ fontSize: '0.75rem', color: '#0d8a73', fontWeight: 600, cursor: 'pointer' }}
                              onClick={async () => {
                                if (currentUser?.id) {
                                  await ApiService.markAllNotificationsRead(currentUser.id);
                                  setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
                                  toast.success('All notifications marked as read');
                                }
                              }}
                            >
                              Mark all read
                            </span>
                          )}
                          <span
                            style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, cursor: 'pointer' }}
                            onClick={() => setShowNotifications(false)}
                          >
                            Close
                          </span>
                        </div>
                      </div>

                      <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '340px' }}>
                        {notifications.length > 0 ? (
                          notifications.map((n) => (
                            <div
                              key={n.id}
                              role="button"
                              tabIndex={0}
                              aria-label={
                                n.message_sender_id
                                  ? `Open conversation: ${n.message}`
                                  : n.booking
                                    ? `Open booking: ${n.message}`
                                    : n.event
                                      ? `Open activity: ${n.message}`
                                        : `Open notification: ${n.message}`
                              }
                              onClick={() => void handleNotificationClick(n)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  void handleNotificationClick(n);
                                }
                              }}
                              style={{
                                padding: '10px 12px',
                                background: n.is_read ? '#f8fafc' : '#f0fdf4',
                                border: n.is_read ? '1px solid #e2e8f0' : '1px solid #bbf7d0',
                                borderRadius: '10px',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                                <div style={{ marginTop: '2px' }}>
                                  {n.notification_type === 'MESSAGE' ? (
                                    <MessageSquare size={16} color="#0d8a73" />
                                  ) : n.message.includes('overdue') ? (
                                    <AlertTriangle size={16} color="#ef4444" />
                                  ) : n.message.includes('today') || n.message.includes('tomorrow') ? (
                                    <Clock size={16} color="#f59e0b" />
                                  ) : (
                                    <CalendarDays size={16} color="#0d8a73" />
                                  )}
                                </div>
                                <div style={{ flex: 1 }}>
                                  <p style={{ margin: 0, fontSize: '0.84rem', fontWeight: n.is_read ? 500 : 700, color: '#1e293b', lineHeight: 1.35 }}>
                                    {n.message}
                                  </p>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                                    <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                                      {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                    {(n.event || n.booking || n.source_message) && (
                                      <span style={{ fontSize: '0.72rem', color: '#0d8a73', fontWeight: 600 }}>
                                        {n.message_sender_id ? 'View Message →' : n.booking ? 'View Booking →' : 'View Activity →'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))
                        ) : dynamicRecentActivity.length > 0 ? (
                          dynamicRecentActivity.slice(0, 3).map((act) => (
                            <div key={act.id} style={{ fontSize: '0.82rem', padding: '8px', background: '#f8fafc', borderRadius: '8px' }}>
                              <span style={{ color: '#1e293b', display: 'block', fontWeight: 600 }}>{act.text}</span>
                              <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>{act.time}</span>
                            </div>
                          ))
                        ) : (
                          <div style={{ padding: '24px 0', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
                            No new notifications
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Profile Dropdown (Shifted to top right as requested) */}
            <div ref={accountMenuRef} style={{ position: 'relative' }}>
              <button
                onClick={() => setShowAccountMenu(!showAccountMenu)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: '#0d8a73',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '7px 14px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.88rem',
                  boxShadow: '0 2px 6px rgba(13, 138, 115, 0.25)',
                  transition: 'all 0.2s',
                }}
              >
                <div
                  style={{
                    width: '26px',
                    height: '26px',
                    borderRadius: '50%',
                    background: 'rgba(255, 255, 255, 0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  {currentUserAvatarUrl ? (
                    <img
                      src={currentUserAvatarUrl}
                      alt="Profile"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <UserIcon size={16} color="#ffffff" />
                  )}
                </div>
                <ChevronDown size={15} />
              </button>

              {showAccountMenu && (
                <div
                  style={{
                    position: 'absolute',
                    top: '46px',
                    right: 0,
                    width: '220px',
                    background: '#ffffff',
                    borderRadius: '14px',
                    boxShadow: '0 12px 30px rgba(0, 0, 0, 0.15)',
                    border: '1px solid #e2e8f0',
                    zIndex: 60,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    padding: '6px 0',
                  }}
                >
                  <button
                    onClick={() => {
                      setShowAccountMenu(false);
                      setActiveTab('profile');
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 18px',
                      background: 'none',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      cursor: 'pointer',
                      fontSize: '0.9rem',
                      color: '#1e293b',
                      fontWeight: 600,
                    }}
                  >
                    <UserIcon size={18} color="#0d8a73" /> My Profile
                  </button>

                  <button
                    onClick={() => {
                      setShowAccountMenu(false);
                      setActiveTab('dashboard');
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 18px',
                      background: activeTab === 'dashboard' ? '#f0fdf9' : 'none',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      cursor: 'pointer',
                      fontSize: '0.9rem',
                      color: activeTab === 'dashboard' ? '#0d8a73' : '#1e293b',
                      fontWeight: 600,
                    }}
                  >
                    <Calendar size={18} color="#0d8a73" /> Customer Dashboard
                  </button>



                  <div style={{ borderTop: '1px solid #f1f5f9', margin: '4px 0' }} />

                  <button
                    onClick={() => {
                      setShowAccountMenu(false);
                      if (onLogout) onLogout();
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 18px',
                      background: 'none',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      cursor: 'pointer',
                      fontSize: '0.9rem',
                      color: '#ef4444',
                      fontWeight: 600,
                    }}
                  >
                    <LogOut size={18} color="#ef4444" /> Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Dashboard Main View */}
        {activeTab === 'dashboard' && (
          <div className="customer-content-container">
            {/* Greeting Header */}
            <div className="customer-greeting-row">
              <div>
                <h1 className="customer-greeting-title">{greeting}, {displayName}!</h1>
                <p className="customer-greeting-subtitle">Plan your next event or manage your bookings.</p>
              </div>
              <div className="customer-date-badge">{formattedDate}</div>
            </div>

            {/* 4 Metric Cards */}
            <div className="customer-stats-grid">
              {/* Total Bookings */}
              <div
                className="customer-stat-card"
                onClick={() => {
                  setBookingFilterStatus('ALL');
                  setActiveTab('bookings');
                }}
              >
                <div className="customer-stat-header">
                  <div className="customer-stat-icon-wrap" style={{ background: '#d1fae5' }}>
                    <Calendar size={22} color="#059669" />
                  </div>
                  <div className="customer-stat-label">Total Bookings</div>
                </div>
                <div className="customer-stat-value">{totalBookingsCount}</div>
                <div className="customer-stat-footer">
                  <span>All time</span>
                  <ChevronRight size={16} />
                </div>
              </div>

              {/* Pending */}
              <div
                className="customer-stat-card"
                onClick={() => {
                  setBookingFilterStatus('PENDING');
                  setActiveTab('bookings');
                }}
              >
                <div className="customer-stat-header">
                  <div className="customer-stat-icon-wrap" style={{ background: '#dbeafe' }}>
                    <Clock size={22} color="#2563eb" />
                  </div>
                  <div className="customer-stat-label">Pending</div>
                </div>
                <div className="customer-stat-value">{pendingCount}</div>
                <div className="customer-stat-footer">
                  <span>Requires your attention</span>
                  <ChevronRight size={16} />
                </div>
              </div>

              {/* Confirmed */}
              <div
                className="customer-stat-card"
                onClick={() => {
                  setBookingFilterStatus('CONFIRMED');
                  setActiveTab('bookings');
                }}
              >
                <div className="customer-stat-header">
                  <div className="customer-stat-icon-wrap" style={{ background: '#dcfce7' }}>
                    <CheckCircle2 size={22} color="#16a34a" />
                  </div>
                  <div className="customer-stat-label">Confirmed</div>
                </div>
                <div className="customer-stat-value">{confirmedCount}</div>
                <div className="customer-stat-footer">
                  <span>Confirmed bookings</span>
                  <ChevronRight size={16} />
                </div>
              </div>

              {/* Completed */}
              <div
                className="customer-stat-card"
                onClick={() => {
                  setBookingFilterStatus('COMPLETED');
                  setActiveTab('bookings');
                }}
              >
                <div className="customer-stat-header">
                  <div className="customer-stat-icon-wrap" style={{ background: '#f3e8ff' }}>
                    <CheckCircle2 size={22} color="#9333ea" />
                  </div>
                  <div className="customer-stat-label">Completed</div>
                </div>
                <div className="customer-stat-value">{completedCount}</div>
                <div className="customer-stat-footer">
                  <span>Past bookings</span>
                  <ChevronRight size={16} />
                </div>
              </div>
            </div>

            {/* Recommended for You */}
            <section
              style={{
                background: '#ffffff',
                borderRadius: '16px',
                padding: '24px',
                marginBottom: '24px',
                border: '1px solid #e2e8f0',
              }}
            >
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                marginBottom: '20px',
              }}>
                <div>
                  <h2 style={{
                    fontSize: '1.3rem',
                    fontWeight: 700,
                    color: '#14213D',
                    margin: 0,
                  }}>
                    Recommended for You
                  </h2>
                  <p style={{
                    color: '#64748b',
                    fontSize: '0.88rem',
                    margin: '6px 0 0',
                  }}>
                    Discover event spaces and individual service listings selected for your preferences.
                  </p>
                </div>

              </div>

              {!hasSearched ? (
                <div style={{
                  textAlign: 'center',
                  padding: '35px 15px',
                  color: '#64748b',
                }}>
                  <Search size={35} color="#94a3b8" />
                  <p style={{ fontWeight: 600, color: '#334155' }}>
                    Discover recommendations tailored to your interests
                  </p>
                  <p style={{ fontSize: '0.88rem' }}>
                    Search for an event, venue, or service to see recommendations selected for you.
                  </p>
                </div>
              ) : isLoadingRecommendations ? (
                <div style={{
                  textAlign: 'center',
                  padding: '35px 15px',
                  color: '#64748b',
                }}>
                  <RotateCw size={25} style={{ marginBottom: '10px' }} />
                  <p>Finding recommendations for you...</p>
                </div>
              ) : recommendationsError ? (
                <div style={{
                  textAlign: 'center',
                  padding: '25px',
                  color: '#b45309',
                  background: '#fffbeb',
                  borderRadius: '10px',
                }}>
                  <AlertTriangle size={24} />
                  <p>{recommendationsError}</p>
                  <button
                    onClick={() => fetchRecommendations(lastSearchQuery)}
                    style={{
                      padding: '9px 18px',
                      border: 'none',
                      borderRadius: '8px',
                      background: '#0F8F7A',
                      color: '#ffffff',
                      cursor: 'pointer',
                      fontWeight: 600,
                    }}
                  >
                    Try Again
                  </button>
                </div>
              ) : recommendedVenues.length === 0 && recommendedServices.length === 0 ? (
                <div style={{
                  textAlign: 'center',
                  padding: '30px 15px',
                  color: '#64748b',
                }}>
                  <Building2 size={35} color="#94a3b8" />
                  <p style={{ fontWeight: 600, color: '#334155' }}>
                    No recommendations available yet
                  </p>
                  <p style={{ fontSize: '0.88rem' }}>
                    Check back later as more approved venues and service listings become available.
                  </p>
                </div>
              ) : (
                <>
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '12px',
                    marginBottom: '20px',
                  }}>
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                      <h4 style={{ margin: '0 0 10px', color: '#14213D' }}>Venue filters</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                        <select value={venueFilterDraft.location} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, location: e.target.value })}>
                          <option value="ALL">All Nyeri locations</option>
                          {nyeriLocationOptions.map((location) => <option key={location} value={location}>{location}</option>)}
                        </select>
                        <select value={venueFilterDraft.category} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, category: e.target.value })}>
                          <option value="ALL">All venue categories</option>
                          <option value="WEDDING">Wedding</option>
                          <option value="CONFERENCE">Conference</option>
                          <option value="BIRTHDAY">Birthday</option>
                          <option value="OUTDOOR">Outdoor</option>
                          <option value="PARTY">Party</option>
                          <option value="EXHIBITION">Exhibition</option>
                          {venueFilterDraft.category !== 'ALL' && !['WEDDING','CONFERENCE','BIRTHDAY','OUTDOOR','PARTY','EXHIBITION'].includes(venueFilterDraft.category) && <option value={venueFilterDraft.category}>{venueFilterDraft.category}</option>}
                          <option value="football hosting">Football hosting</option>
                        </select>
                        <input type="number" min="0" placeholder="Min daily/hourly budget" value={venueFilterDraft.min_budget} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, min_budget: e.target.value })} />
                        <input type="number" min="0" placeholder="Max daily/hourly budget" value={venueFilterDraft.max_budget} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, max_budget: e.target.value })} />
                        <input type="number" min="1" placeholder="Expected guests" value={venueFilterDraft.guest_count} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, guest_count: e.target.value })} />
                        <select value={venueFilterDraft.event_type} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, event_type: e.target.value })}>
                          <option value="">Any event type</option>
                          {venueEventTypes.map((eventType) => <option key={eventType} value={eventType}>{eventType}</option>)}
                        </select>
                        <select value={venueFilterDraft.price_basis} onChange={(e) => setVenueFilterDraft({ ...venueFilterDraft, price_basis: e.target.value })}>
                          <option value="daily">Daily price</option>
                          <option value="hourly">Hourly price</option>
                        </select>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button type="button" onClick={applyVenueFilters} style={{ flex: 1, border: 0, borderRadius: '7px', background: '#0F8F7A', color: '#fff', padding: '8px' }}>Apply</button>
                          <button type="button" onClick={resetVenueFilters} style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: '7px', background: '#fff', color: '#475569', padding: '8px' }}>Reset</button>
                        </div>
                      </div>
                    </div>
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                      <h4 style={{ margin: '0 0 10px', color: '#14213D' }}>Service filters</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                        <select value={serviceFilterDraft.location} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, location: e.target.value })}>
                          <option value="ALL">All Nyeri locations</option>
                          {nyeriLocationOptions.map((location) => <option key={location} value={location}>{location}</option>)}
                        </select>
                        <select value={serviceFilterDraft.category} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, category: e.target.value })}>
                          <option value="ALL">All service categories</option>
                          <option value="PHOTOGRAPHY">Photography</option>
                          <option value="CATERING">Catering</option>
                          <option value="DECORATION">Decoration</option>
                          <option value="ENTERTAINMENT">Entertainment</option>
                          <option value="PLANNING">Planning</option>
                          <option value="SOUND">Sound</option>
                          <option value="Beauty">Beauty</option>
                          <option value="Funeral Services">Funeral Services</option>
                        </select>
                        <input type="number" min="0" placeholder="Min starting price" value={serviceFilterDraft.min_budget} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, min_budget: e.target.value })} />
                        <input type="number" min="0" placeholder="Max starting price" value={serviceFilterDraft.max_budget} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, max_budget: e.target.value })} />
                        <input type="number" min="1" placeholder="Supported guests" value={serviceFilterDraft.guest_count} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, guest_count: e.target.value })} />
                        <select value={serviceFilterDraft.event_type} onChange={(e) => setServiceFilterDraft({ ...serviceFilterDraft, event_type: e.target.value })}>
                          <option value="">Any event type</option>
                          {venueEventTypes.map((eventType) => <option key={eventType} value={eventType}>{eventType}</option>)}
                        </select>
                        <div />
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button type="button" onClick={applyServiceFilters} style={{ flex: 1, border: 0, borderRadius: '7px', background: '#0F8F7A', color: '#fff', padding: '8px' }}>Apply</button>
                          <button type="button" onClick={resetServiceFilters} style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: '7px', background: '#fff', color: '#475569', padding: '8px' }}>Reset</button>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
                  <div style={{ order: showServicesFirst ? 2 : 1 }}>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '14px',
                    }}>
                      <h3 style={{
                        fontSize: '1.05rem',
                        fontWeight: 700,
                        color: '#14213D',
                        margin: 0,
                      }}>
                        Event Spaces
                      </h3>
                      <button
                        onClick={() => setActiveTab('venues')}
                        style={{
                          border: 'none',
                          background: 'none',
                          color: '#0F8F7A',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        View all
                      </button>
                    </div>

                    {recommendedVenues.length === 0 ? (
                      <p style={{ color: '#64748b', fontSize: '0.88rem' }}>
                        No matching event spaces available at the moment.
                      </p>
                    ) : (
                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: '16px',
                      }}>
                        {recommendedVenuesForDisplay.slice(0, 3).map((venue) => (
                          <div
                            key={venue.id}
                            style={{
                              border: '1px solid #e2e8f0',
                              borderRadius: '12px',
                              overflow: 'hidden',
                              background: '#ffffff',
                            }}
                          >
                            {venue.image_url ? (
                              <img
                                src={venue.image_url}
                                alt={venue.title}
                                style={{
                                  display: 'block',
                                  width: '100%',
                                  height: 'auto',
                                  background: '#f1f5f9',
                                }}
                              />
                            ) : (
                              <div style={{
                                height: '145px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                background: '#f1f5f9',
                              }}>
                                <Building2 size={40} color="#94a3b8" />
                              </div>
                            )}

                            <div style={{ padding: '14px' }}>
                              <div style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: '8px',
                                alignItems: 'center',
                                marginBottom: '8px',
                              }}>
                                {recommendationResultsQuery && (
                                  <span
                                    title={venue.is_cold_start
                                      ? 'No preference-specific score is available; this is a general recommendation.'
                                      : 'Calculated similarity to your event preferences, not a probability.'}
                                    style={{
                                      fontSize: '0.75rem',
                                      fontWeight: 700,
                                      color: '#0F8F7A',
                                      background: '#e6f5f1',
                                      padding: '5px 8px',
                                      borderRadius: '20px',
                                    }}
                                  >
                                    {venue.is_cold_start
                                      ? 'General recommendation'
                                      : `Match Score: ${Math.round(venue.match_score * 100)}%`}
                                  </span>
                                )}
                                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                                  <Star size={13} fill="#f59e0b" color="#f59e0b" /> {Number(venue.rating || 0).toFixed(1)}
                                </span>
                              </div>

                              <h4 style={{
                                fontSize: '1rem',
                                fontWeight: 700,
                                color: '#14213D',
                                margin: '0 0 8px',
                              }}>
                                {venue.title}
                              </h4>

                              <p style={{
                                fontSize: '0.83rem',
                                color: '#64748b',
                                margin: '0 0 8px',
                              }}>
                                <MapPin size={13} style={{ verticalAlign: 'middle' }} /> {venue.location}
                              </p>

                              <p style={{
                                fontWeight: 700,
                                color: '#0F8F7A',
                                margin: '0 0 12px',
                              }}>
                                KES {Number(venue.price_per_day || 0).toLocaleString()} / day
                              </p>

                              <button
                                onClick={() => handleSelectVenueWithTracking(venue, 'recommendation')}
                                style={{
                                  width: '100%',
                                  padding: '9px',
                                  border: 'none',
                                  borderRadius: '8px',
                                  background: '#0F8F7A',
                                  color: '#ffffff',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                View Venue Details
                              </button>
                              {renderRecommendationFeedback(venue, 'VENUE')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div style={{ order: showServicesFirst ? 1 : 2 }}>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '14px',
                    }}>
                      <h3 style={{
                        fontSize: '1.05rem',
                        fontWeight: 700,
                        color: '#14213D',
                        margin: 0,
                      }}>
                        Service Listings
                      </h3>
                      <button
                        onClick={() => setActiveTab('services')}
                        style={{
                          border: 'none',
                          background: 'none',
                          color: '#0F8F7A',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        View all
                      </button>
                    </div>

                    {recommendedServices.length === 0 ? (
                      <p style={{ color: '#64748b', fontSize: '0.88rem' }}>
                        No matching service listings available at the moment.
                      </p>
                    ) : (
                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: '16px',
                      }}>
                        {recommendedServicesForDisplay.slice(0, 3).map((service) => {
                          const serviceImageUrl = cleanImageUrl(service.image_url);

                          return (
                            <div
                              key={service.id}
                              style={{
                                border: '1px solid #e2e8f0',
                                borderRadius: '12px',
                                overflow: 'hidden',
                                background: '#ffffff',
                              }}
                            >
                              {serviceImageUrl ? (
                                <img
                                  src={serviceImageUrl}
                                  alt={service.title}
                                  style={{
                                    display: 'block',
                                    width: '100%',
                                    height: 'auto',
                                    background: '#f1f5f9',
                                  }}
                                />
                              ) : (
                                <div style={{
                                  height: '145px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  background: '#f1f5f9',
                                }}>
                                  <ImageOff size={36} color="#94a3b8" />
                                </div>
                              )}
                              <div style={{ padding: '14px' }}>
                                {recommendationResultsQuery && (
                                  <span
                                    title={service.is_cold_start
                                      ? 'No preference-specific score is available; this is a general recommendation.'
                                      : 'Calculated similarity to your search or service history, not a probability.'}
                                    style={{
                                      display: 'inline-block',
                                      fontSize: '0.75rem',
                                      fontWeight: 700,
                                      color: '#0F8F7A',
                                      background: '#e6f5f1',
                                      padding: '5px 8px',
                                      borderRadius: '20px',
                                      marginBottom: '8px',
                                    }}
                                  >
                                    {service.is_cold_start
                                      ? 'General recommendation'
                                      : `Match Score: ${Math.round(service.match_score * 100)}%`}
                                  </span>
                                )}
                                <h4 style={{
                                  fontSize: '1rem',
                                  fontWeight: 700,
                                  color: '#14213D',
                                  margin: '0 0 7px',
                                }}>
                                  {service.title}
                                </h4>

                                <p style={{
                                  fontSize: '0.83rem',
                                  color: '#64748b',
                                  margin: '0 0 7px',
                                }}>
                                  {service.category_display || service.category}
                                </p>

                                <p style={{
                                  fontSize: '0.83rem',
                                  color: '#64748b',
                                  margin: '0 0 10px',
                                }}>
                                  <MapPin size={13} style={{ verticalAlign: 'middle' }} /> Location: {service.location}
                                </p>

                                <p style={{
                                  fontWeight: 700,
                                  color: '#0F8F7A',
                                  margin: '0 0 12px',
                                }}>
                                  {Number(service.price_per_day) > 0
                                    ? `Starting at KES ${Number(service.price_per_day).toLocaleString()}`
                                    : 'Quote on request'}
                                </p>

                                <button
                                  onClick={() => handleSelectVenueWithTracking(service, 'recommendation')}
                                  style={{
                                    width: '100%',
                                    padding: '9px',
                                    border: 'none',
                                    borderRadius: '8px',
                                    background: '#0F8F7A',
                                    color: '#ffffff',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  View Service Details
                                </button>
                                {renderRecommendationFeedback(service, 'SERVICE')}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  </div>
                </>
              )}
            </section>

            {/* 2-Column Content Layout */}
            <div className="customer-columns-grid">
              {/* Left Column (Upcoming Bookings + Recent Activity) */}
              <div>
                {/* Upcoming Bookings Box */}
                <div className="customer-card-box">
                  <div className="customer-card-box-header">
                    <h2 className="customer-card-title">Upcoming Bookings</h2>
                    {upcomingDisplayList.length > 0 && (
                      <button className="customer-card-link" onClick={() => setActiveTab('bookings')}>
                        View all
                      </button>
                    )}
                  </div>

                  <div>
                    {upcomingDisplayList.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '36px 16px', color: '#64748b' }}>
                        <CalendarX size={44} color="#94a3b8" style={{ marginBottom: '12px' }} />
                        <h4 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e293b', margin: '0 0 6px 0' }}>
                          No upcoming bookings
                        </h4>
                        <p style={{ fontSize: '0.86rem', margin: '0 0 16px 0', maxWidth: '360px', marginLeft: 'auto', marginRight: 'auto' }}>
                          Discover event spaces and service listings for your next event.
                        </p>
                        <button
                          className="customer-promo-btn"
                          style={{ padding: '8px 18px', fontSize: '0.85rem' }}
                          onClick={() => setActiveTab('venues')}
                        >
                          Explore Venues
                        </button>
                      </div>
                    ) : (
                      upcomingDisplayList.slice(0, 3).map((item) => (
                        <div key={item.id} className="customer-booking-row">
                          <div className="customer-booking-main">
                            <div
                              style={{
                                width: '80px',
                                height: '80px',
                                flexShrink: 0,
                                position: 'relative',
                                overflow: 'hidden',
                                borderRadius: '8px',
                                background: '#f1f5f9',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              {item.image?.trim() ? (
                                <img
                                  src={item.image}
                                  alt={item.title}
                                  className="customer-booking-thumb"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                    const placeholder = e.currentTarget.nextElementSibling;
                                    if (placeholder instanceof HTMLElement) {
                                      placeholder.style.display = 'flex';
                                    }
                                  }}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                />
                              ) : null}

                              <div
                                style={{
                                  display: item.image?.trim() ? 'none' : 'flex',
                                  position: 'absolute',
                                  inset: 0,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  color: '#94a3b8'
                                }}
                              >
                                <ImageOff size={24} />
                              </div>
                            </div>
                            <div className="customer-booking-info">
                              <h3 className="customer-booking-name">{item.title}</h3>
                              <div className="customer-booking-subtext">
                                <Calendar size={13} />
                                <span>{item.date}</span>
                              </div>
                              <div className="customer-booking-location">
                                <MapPin size={13} />
                                <span>{item.location}</span>
                              </div>
                            </div>
                          </div>

                          <div className="customer-booking-actions" style={{ flexWrap: 'wrap', gap: '8px' }}>
                            <span
                              className={
                                item.status === 'Confirmed'
                                  ? 'badge-confirmed'
                                  : item.status === 'Pending'
                                    ? 'badge-pending'
                                    : item.status === 'Completed'
                                      ? 'badge-completed'
                                      : 'badge-inprogress'
                              }
                            >
                              {item.status}
                            </span>

                            {/* M-Pesa integration in Dashboard View */}
                            {item.status === 'Confirmed' && !item.isPaid && (
                              <button
                                onClick={() => setPaymentBooking(item.rawBooking)}
                                className="customer-btn-details"
                                style={{ background: '#059669', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}
                              >
                                <Smartphone size={13} /> Pay
                              </button>
                            )}
                            {item.isPaid && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 8px', background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 700 }}>
                                <CheckCircle2 size={12} /> Paid
                              </span>
                            )}

                            <button
                              className="customer-btn-details"
                              onClick={() => setSelectedBookingDetails(item)}
                            >
                              View Details
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Recent Activity Box */}
                <div className="customer-card-box">
                  <div className="customer-card-box-header">
                    <h2 className="customer-card-title">Recent Activity</h2>
                    {dynamicRecentActivity.length > 0 && (
                      <button
                        className="customer-card-link"
                        onClick={() => setActiveTab('bookings')}
                      >
                        View all
                      </button>
                    )}
                  </div>

                  <div>
                    {dynamicRecentActivity.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '28px 16px', color: '#94a3b8', fontSize: '0.88rem' }}>
                        <Inbox size={36} color="#cbd5e1" style={{ marginBottom: '8px' }} />
                        <p style={{ margin: 0 }}>No recent activity recorded yet.</p>
                      </div>
                    ) : (
                      dynamicRecentActivity.map((act) => (
                        <div
                          key={act.id}
                          className="customer-activity-item"
                          onClick={() => setActiveTab('bookings')}
                        >
                          <div className="customer-activity-left">
                            <div
                              className="customer-activity-icon"
                              style={{
                                background:
                                  act.type === 'confirmed'
                                    ? '#dcfce7'
                                    : act.type === 'pending'
                                      ? '#fef3c7'
                                      : '#f3e8ff',
                                color:
                                  act.type === 'confirmed'
                                    ? '#15803d'
                                    : act.type === 'pending'
                                      ? '#b45309'
                                      : '#7e22ce',
                              }}
                            >
                              {act.type === 'confirmed' && <CheckCircle2 size={18} />}
                              {act.type === 'pending' && <Clock size={18} />}
                              {act.type === 'completed' && <CheckCircle2 size={18} />}
                            </div>
                            <div>
                              <p className="customer-activity-text">{act.text}</p>
                              <p className="customer-activity-time">{act.time}</p>
                            </div>
                          </div>
                          <ChevronRight size={16} color="#94a3b8" />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column (Banner + Quick Actions + Featured Venues) */}
              <div>
                {/* Banner Promo Box */}
                <div className="customer-promo-card">
                  <div style={{ flex: 1 }}>
                    <h2 className="customer-promo-title">Ready for your next event?</h2>
                    <p className="customer-promo-text">
                      Discover amazing venues and book service listings for your event.
                    </p>
                    <button
                      className="customer-promo-btn"
                      onClick={() => setActiveTab('venues')}
                    >
                      <span>Browse Venues & Services</span>
                      <ChevronRight size={16} />
                    </button>
                  </div>
                  <img
                    src="https://images.unsplash.com/photo-1519167758481-83f550bb49b3?auto=format&fit=crop&w=400&q=80"
                    alt="Ready for next event"
                    className="customer-promo-img"
                  />
                </div>

                {/* Quick Actions Box */}
                <div className="customer-card-box">
                  <h2 className="customer-card-title" style={{ marginBottom: '16px' }}>
                    Quick Actions
                  </h2>

                  <div>
                    {/* Browse Services */}
                    <button
                      className="customer-quick-action"
                      onClick={() => setActiveTab('services')}
                    >
                      <div className="customer-action-left">
                        <div className="customer-action-icon" style={{ background: '#d1fae5', color: '#059669' }}>
                          <Search size={20} />
                        </div>
                        <div>
                          <div className="customer-action-title">Browse Services</div>
                          <div className="customer-action-sub">Find event services (catering, photography, etc.)</div>
                        </div>
                      </div>
                      <ChevronRight size={16} color="#94a3b8" />
                    </button>

                    {/* Browse Venues */}
                    <button
                      className="customer-quick-action"
                      onClick={() => setActiveTab('venues')}
                    >
                      <div className="customer-action-left">
                        <div className="customer-action-icon" style={{ background: '#dbeafe', color: '#2563eb' }}>
                          <MapPin size={20} />
                        </div>
                        <div>
                          <div className="customer-action-title">Browse Venues</div>
                          <div className="customer-action-sub">Explore beautiful event spaces</div>
                        </div>
                      </div>
                      <ChevronRight size={16} color="#94a3b8" />
                    </button>

                    {/* View My Bookings */}
                    <button
                      className="customer-quick-action"
                      onClick={() => setActiveTab('bookings')}
                    >
                      <div className="customer-action-left">
                        <div className="customer-action-icon" style={{ background: '#cffafe', color: '#0891b2' }}>
                          <Calendar size={20} />
                        </div>
                        <div>
                          <div className="customer-action-title">View My Bookings</div>
                          <div className="customer-action-sub">Check your booking requests and history</div>
                        </div>
                      </div>
                      <ChevronRight size={16} color="#94a3b8" />
                    </button>

                    {/* Send a Message */}
                    <button
                      className="customer-quick-action"
                      onClick={() => setActiveTab('messages')}
                    >
                      <div className="customer-action-left">
                        <div className="customer-action-icon" style={{ background: '#f3e8ff', color: '#9333ea' }}>
                          <MessageSquare size={20} />
                        </div>
                        <div>
                          <div className="customer-action-title">Send a Message</div>
                          <div className="customer-action-sub">Chat with vendors and venue owners</div>
                        </div>
                      </div>
                      <ChevronRight size={16} color="#94a3b8" />
                    </button>
                  </div>
                </div>

                {/* Featured Venues Box */}
                <div className="customer-card-box">
                  <div className="customer-card-box-header">
                    <h2 className="customer-card-title">Featured Venues</h2>
                    <button
                      className="customer-card-link"
                      onClick={() => setActiveTab('venues')}
                    >
                      View all
                    </button>
                  </div>

                  {featuredVenuesList.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '20px 0', color: '#94a3b8', fontSize: '0.85rem' }}>
                      No verified venues currently listed.
                    </div>
                  ) : (
                    <div className="customer-featured-row">
                      {featuredVenuesList.map((ven) => (
                        <div
                          key={ven.id}
                          className="customer-featured-card"
                          onClick={() => setActiveTab('venues')}
                        >
                          <div
                            style={{
                              height: '120px',
                              position: 'relative',
                              overflow: 'hidden',
                              background: '#f1f5f9',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >
                            {ven.image?.trim() ? (
                              <img
                                src={ven.image}
                                alt={ven.name}
                                className="customer-featured-img"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                  const placeholder = e.currentTarget.nextElementSibling;
                                  if (placeholder instanceof HTMLElement) {
                                    placeholder.style.display = 'flex';
                                  }
                                }}
                              />
                            ) : null}

                            <div
                              style={{
                                display: ven.image?.trim() ? 'none' : 'flex',
                                position: 'absolute',
                                inset: 0,
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#94a3b8'
                              }}
                            >
                              <ImageOff size={26} />
                            </div>
                          </div>
                          <div className="customer-featured-body">
                            <div className="customer-featured-name">{ven.name}</div>
                            <div className="customer-featured-loc">
                              <MapPin size={10} />
                              <span>{ven.location}</span>
                            </div>
                            <div className="customer-featured-rating">
                              <Star size={11} fill="#f59e0b" color="#f59e0b" />
                              <span>
                                {ven.rating} ({ven.reviews})
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'venues' && (
          <div className="customer-content-container">
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', margin: '0 0 8px' }}>
              Available Event Venues ({venues.length})
            </h2>
            <p style={{ color: '#64748b', margin: 0 }}>
              Explore venues for your next event.
            </p>
            <VenueGrid
              venues={venues}
              onSelectVenue={(venue) => handleSelectVenueWithTracking(venue, 'catalog_grid')}
              onBookVenue={onBookVenue}
            />
          </div>
        )}

        {activeTab === 'services' && (
          <div className="customer-content-container">
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', margin: '0 0 8px' }}>
              Available Service Listings ({services.length})
            </h2>
            <p style={{ color: '#64748b', margin: 0 }}>
              Browse individual services and packages offered for your event.
            </p>
            <VenueGrid
              venues={services}
              onSelectVenue={(service) => handleSelectVenueWithTracking(service, 'catalog_grid')}
              onBookVenue={onBookVenue}
              emptyMessage="No Service Listings Found"
            />
          </div>
        )}

        {/* My Events View */}
        {activeTab === 'events' && (
          <MyEventsView
            events={events}
            isLoading={isLoadingEvents}
            error={eventsError}
            onRetry={fetchEvents}
            currentUser={currentUser}
            onCreateEvent={handleCreateEvent}
            onUpdateEvent={handleUpdateEvent}
            onDeleteEvent={handleDeleteEvent}
            notificationTarget={notificationTarget}
            onNotificationTargetHandled={clearNotificationTarget}
            onNavigateTab={(tab) => {
              if (tab === 'landing') onNavigateToMarketplace?.();
              else if (tab === 'vendors') setActiveTab('services');
              else if (tab === 'venues') setActiveTab('venues');
              else if (tab === 'bookings') setActiveTab('bookings');
              else if (tab === 'dashboard') setActiveTab('dashboard');
            }}
          />
        )}

        {/* Full Bookings Management View */}
        {activeTab === 'bookings' && (
          <div className="customer-content-container">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
              <div>
                <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', margin: '0 0 4px 0' }}>
                  My Bookings
                </h2>
                <p style={{ color: '#64748b', fontSize: '0.92rem' }}>
                  Manage, track, or cancel your venue reservations and vendor bookings.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => syncBookings(true)}
                  disabled={isRefreshingBookings}
                  style={{
                    padding: '9px 16px',
                    borderRadius: '8px',
                    background: '#f8fafc',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                    fontWeight: 600,
                    fontSize: '0.85rem',
                    cursor: isRefreshingBookings ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                  title="Check for live provider approvals and updates"
                >
                  <RotateCw size={15} className={isRefreshingBookings ? 'spin-animation' : ''} style={{ animation: isRefreshingBookings ? 'spin 1s linear infinite' : 'none' }} />
                  {isRefreshingBookings ? 'Checking...' : 'Refresh Status'}
                </button>
                <button
                  className="customer-promo-btn"
                  onClick={() => setActiveTab('venues')}
                >
                  + Book New Venue / Vendor
                </button>
              </div>
            </div>

            {/* Filter Tabs */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
              {['ALL', 'CONFIRMED', 'PENDING', 'COMPLETED', 'CANCELLED'].map((st) => (
                <button
                  key={st}
                  onClick={() => setBookingFilterStatus(st)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    fontSize: '0.84rem',
                    fontWeight: 700,
                    border: '1px solid',
                    cursor: 'pointer',
                    background: bookingFilterStatus === st ? '#0d8a73' : '#ffffff',
                    color: bookingFilterStatus === st ? '#ffffff' : '#475569',
                    borderColor: bookingFilterStatus === st ? '#0d8a73' : '#cbd5e1',
                    transition: 'all 0.2s',
                  }}
                >
                  {st === 'ALL' ? 'All Bookings' : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}
            </div>

            {/* Bookings List */}
            <div className="customer-card-box" style={{ padding: '8px 16px' }}>
              {upcomingDisplayList.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 16px', color: '#64748b' }}>
                  <CalendarX size={44} color="#94a3b8" style={{ marginBottom: '12px' }} />
                  <h4 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e293b', margin: '0 0 6px 0' }}>
                    No bookings found
                  </h4>
                  <p style={{ fontSize: '0.86rem', margin: '0 0 16px 0' }}>
                    You currently have no bookings under this status.
                  </p>
                  <button
                    className="customer-promo-btn"
                    onClick={() => setActiveTab('venues')}
                  >
                    Find Spaces & Services
                  </button>
                </div>
              ) : (
                upcomingDisplayList
                  .filter((item) => {
                    if (bookingFilterStatus === 'ALL') return true;
                    if (bookingFilterStatus === 'CONFIRMED') return item.status === 'Confirmed';
                    if (bookingFilterStatus === 'PENDING') return item.status === 'Pending';
                    if (bookingFilterStatus === 'COMPLETED') return item.status === 'Completed';
                    if (bookingFilterStatus === 'CANCELLED') return item.status === 'Cancelled';
                    return true;
                  })
                  .map((b) => (
                    <div
                      key={b.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '16px 0',
                        borderBottom: '1px solid #f1f5f9',
                        flexWrap: 'wrap',
                        gap: '16px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                        <img
                          src={b.image}
                          alt={b.title}
                          style={{ width: '80px', height: '60px', borderRadius: '10px', objectFit: 'cover' }}
                        />
                        <div>
                          <h4 style={{ margin: '0 0 4px 0', fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>
                            {b.title}
                          </h4>
                          <div style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                            <span>📅 {b.date}</span>
                            <span>📍 {b.location}</span>
                            <span style={{ fontWeight: 700, color: '#059669' }}>{b.price}</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <span
                          className={
                            b.status === 'Confirmed'
                              ? 'badge-confirmed'
                              : b.status === 'Pending'
                                ? 'badge-pending'
                                : b.status === 'Completed'
                                  ? 'badge-completed'
                                  : 'badge-cancelled'
                          }
                        >
                          {b.status}
                        </span>

                        {/* M-Pesa Pay Button in Bookings Tab */}
                        {b.status === 'Confirmed' && !b.isPaid && (
                          <button
                            className="customer-btn-details"
                            onClick={() => setPaymentBooking(b.rawBooking)}
                            style={{ background: '#059669', color: '#ffffff', border: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}
                          >
                            <Smartphone size={13} /> Pay KES {Number(b.rawBooking.total_price).toLocaleString()}
                          </button>
                        )}

                        {b.isPaid && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '6px 12px', background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700 }}>
                            <CheckCircle2 size={14} /> Paid
                          </span>
                        )}

                        <button
                          className="customer-btn-details"
                          onClick={() => setSelectedBookingDetails(b)}
                        >
                          Details
                        </button>

                        {b.status === 'Completed' && (
                          b.rawBooking?.has_reviewed ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '6px 12px',
                                background: 'rgba(245, 158, 11, 0.12)',
                                color: '#b45309',
                                border: '1px solid rgba(245, 158, 11, 0.25)',
                                borderRadius: '8px',
                                fontSize: '0.8rem',
                                fontWeight: 700,
                              }}
                            >
                              <Star size={13} fill="#f59e0b" stroke="#f59e0b" /> Reviewed
                            </span>
                          ) : (
                            <button
                              style={{
                                background: '#0d8a73',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: '8px',
                                padding: '6px 14px',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 2px 5px rgba(13, 138, 115, 0.25)',
                                transition: 'all 0.2s ease',
                              }}
                              onClick={() => {
                                setReviewModalBooking(b.rawBooking);
                                setRatingScore(0);
                                setHoverRating(0);
                                setReviewComment('');
                              }}
                            >
                              <Star size={14} fill="#ffffff" stroke="#ffffff" /> Leave a Review
                            </button>
                          )
                        )}
                        <button
                          style={{
                            background: '#f0fdf4',
                            color: '#0d8a73',
                            border: '1px solid rgba(13, 138, 115, 0.25)',
                            borderRadius: '8px',
                            padding: '6px 12px',
                            fontSize: '0.8rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                          onClick={() => handleStartChatWithBooking(b.rawBooking)}
                        >
                          <MessageSquare size={13} /> Chat Host
                        </button>
                        {(b.status === 'Pending' || b.status === 'Confirmed') && (
                          <button
                            style={{
                              background: '#fee2e2',
                              color: '#b91c1c',
                              border: '1px solid rgba(185, 28, 28, 0.2)',
                              borderRadius: '8px',
                              padding: '6px 12px',
                              fontSize: '0.8rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                            onClick={() => {
                              setCancellingBooking(b.rawBooking || b);
                              setCancellationReason('');
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}

        {/* My Reviews View (Phase 7) */}
        {activeTab === 'reviews' && (
          <div className="customer-content-container">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div>
                <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', margin: '0 0 4px 0' }}>
                  My Reviews & Ratings
                </h2>
                <p style={{ color: '#64748b', fontSize: '0.92rem' }}>
                  Track your reviews and feedback shared with venues and event services.
                </p>
              </div>
            </div>

            <div className="customer-card-box" style={{ padding: '20px' }}>
              {loadingMyReviews ? (
                <div style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
                  Loading your submitted reviews...
                </div>
              ) : myReviews.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 16px', color: '#64748b' }}>
                  <Star size={44} color="#94a3b8" style={{ marginBottom: '12px' }} />
                  <h4 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e293b', margin: '0 0 6px 0' }}>
                    No reviews submitted yet
                  </h4>
                  <p style={{ fontSize: '0.86rem', margin: '0 0 16px 0', maxWidth: '400px', marginLeft: 'auto', marginRight: 'auto' }}>
                    Once you complete a booking, you can share your feedback and help the community evaluate spaces and vendors!
                  </p>
                  <button
                    className="customer-promo-btn"
                    onClick={() => setActiveTab('bookings')}
                  >
                    View My Bookings
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {myReviews.map((rev) => (
                    <div
                      key={rev.id}
                      style={{
                        padding: '16px',
                        borderRadius: '12px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                        <div>
                          <h4 style={{ margin: '0 0 4px 0', fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>
                            {rev.target_name || (rev.venue ? 'Venue' : 'Vendor Service')}
                          </h4>
                          <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                            Reviewed on {new Date(rev.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '2px', color: '#f59e0b' }}>
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              size={16}
                              fill={s <= rev.rating ? '#f59e0b' : 'transparent'}
                              stroke={s <= rev.rating ? '#f59e0b' : '#cbd5e1'}
                            />
                          ))}
                        </div>
                      </div>
                      {rev.comment ? (
                        <p style={{ margin: '8px 0 0 0', fontSize: '0.9rem', color: '#334155', fontStyle: 'italic', lineHeight: 1.5 }}>
                          "{rev.comment}"
                        </p>
                      ) : (
                        <span style={{ fontSize: '0.82rem', color: '#94a3b8' }}>No written comment provided.</span>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewModalBooking(null);
                            setEditingReview(rev);
                            setRatingScore(rev.rating);
                            setHoverRating(0);
                            setReviewComment(rev.comment || '');
                          }}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 10px', border: '1px solid #cbd5e1', borderRadius: '7px', background: '#fff', color: '#334155', fontWeight: 600, cursor: 'pointer' }}
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteReview(rev)}
                          disabled={deletingReviewId === rev.id}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 10px', border: '1px solid #fecaca', borderRadius: '7px', background: '#fff', color: '#b91c1c', fontWeight: 600, cursor: deletingReviewId === rev.id ? 'wait' : 'pointer', opacity: deletingReviewId === rev.id ? 0.65 : 1 }}
                        >
                          <Trash2 size={14} /> {deletingReviewId === rev.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'reports' && <CustomerReportsPage />}

        {/* Messages View */}
        {activeTab === 'messages' && (() => {
          // Combine API conversations with any booking hosts
          const bookingContacts = localBookings
            .filter(b => b.provider_user_id || b.venue_details?.owner_user_id || b.vendor_details?.user)
            .map(b => {
              const pid = b.provider_user_id || b.venue_details?.owner_user_id || b.vendor_details?.user!;
              const name = b.venue_details?.title
                ? `${b.venue_details.title} (${b.venue_details.owner_name || 'Host'})`
                : b.vendor_details?.business_name || 'Provider';
              return {
                partner_id: pid,
                partner_name: name,
                partner_username: b.venue_details?.owner_name || b.vendor_details?.business_name || 'Host',
                partner_role: b.venue ? 'VENUE_OWNER' : 'VENDOR',
                last_message: b.notes ? `Booking: ${b.notes}` : `Booking #${b.id} for ${b.event_title}`,
                last_message_at: b.created_at || '',
                unread_count: 0,
                booking_id: b.id,
                event_title: b.event_title,
                venue_title: b.venue_details?.title,
                vendor_name: b.vendor_details?.business_name,
              };
            });

          const contactMap = new Map<number, any>();
          conversations.forEach(c => contactMap.set(c.partner_id, c));
          bookingContacts.forEach(bc => {
            if (!contactMap.has(bc.partner_id)) {
              contactMap.set(bc.partner_id, bc);
            }
          });
          const allThreads = Array.from(contactMap.values());
          const activeThread = allThreads.find(t => t.partner_id === selectedPartnerId) || allThreads[0];
          const activePartnerId = activeThread?.partner_id;

          return (
            <div className="customer-content-container">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div>
                  <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', margin: '0 0 4px 0' }}>
                    Messages
                  </h2>
                  <p style={{ color: '#64748b', fontSize: '0.92rem', margin: 0 }}>
                    Direct communication with your venue managers and event service providers.
                  </p>
                </div>
              </div>

              {allThreads.length === 0 ? (
                <div className="customer-card-box" style={{ textAlign: 'center', padding: '56px 24px' }}>
                  <Inbox size={48} color="#94a3b8" style={{ marginBottom: '14px' }} />
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#1e293b', marginBottom: '6px' }}>
                    No conversations yet
                  </h3>
                  <p style={{ color: '#64748b', fontSize: '0.88rem', maxWidth: '440px', margin: '0 auto 20px' }}>
                    You can start a chat directly from any booking card under "My Bookings" or reach out to hosts while exploring spaces.
                  </p>
                  <button
                    className="customer-promo-btn"
                    onClick={() => setActiveTab('venues')}
                  >
                    Browse Venues & Services
                  </button>
                </div>
              ) : (
                <div
                  className="customer-card-box customer-message-layout"
                  style={{
                    padding: 0,
                    display: 'grid',
                    gridTemplateColumns: '320px 1fr',
                    minHeight: '560px',
                    height: 'calc(100vh - 280px)',
                    overflow: 'hidden',
                  }}
                >
                  {/* Left Column: Conversations List */}
                  <div
                    style={{
                      borderRight: '1px solid #e2e8f0',
                      background: '#f8fafc',
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        padding: '16px 20px',
                        borderBottom: '1px solid #e2e8f0',
                        fontWeight: 700,
                        color: '#0f172a',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <span>Conversations ({allThreads.length})</span>
                      {loadingConversations && (
                        <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Refreshing...</span>
                      )}
                    </div>

                    <div style={{ flex: 1, overflowY: 'auto' }}>
                      {allThreads.map((thread) => {
                        const isSelected = activePartnerId === thread.partner_id;
                        const initial = (thread.partner_name || 'H').charAt(0).toUpperCase();

                        return (
                          <div
                            key={thread.partner_id}
                            onClick={() => {
                              setSelectedPartnerId(thread.partner_id);
                              fetchThreadMessages(thread.partner_id);
                            }}
                            style={{
                              padding: '14px 18px',
                              borderBottom: '1px solid #f1f5f9',
                              background: isSelected ? '#ffffff' : 'transparent',
                              cursor: 'pointer',
                              borderLeft: isSelected ? '4px solid #0d8a73' : '4px solid transparent',
                              transition: 'all 0.15s ease',
                              display: 'flex',
                              gap: '12px',
                              alignItems: 'flex-start',
                            }}
                          >
                            <div
                              style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '50%',
                                background: '#ccfbf1',
                                color: '#0d8a73',
                                fontWeight: 700,
                                fontSize: '0.95rem',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {initial}
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '2px' }}>
                                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {thread.partner_name}
                                </span>
                                {thread.last_message_at && (
                                  <span style={{ fontSize: '0.72rem', color: '#94a3b8', flexShrink: 0, marginLeft: '6px' }}>
                                    {new Date(thread.last_message_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '0.78rem', color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {thread.last_message || 'Click to start conversation'}
                              </div>
                              {thread.unread_count > 0 && (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    marginTop: '4px',
                                    background: '#ef4444',
                                    color: '#fff',
                                    borderRadius: '9999px',
                                    fontSize: '0.68rem',
                                    fontWeight: 700,
                                    padding: '1px 7px',
                                  }}
                                >
                                  {thread.unread_count} new
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right Column: Chat Messages & Input */}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      background: '#ffffff',
                      height: '100%',
                      overflow: 'hidden',
                    }}
                  >
                    {/* Header */}
                    <div
                      style={{
                        padding: '16px 24px',
                        borderBottom: '1px solid #e2e8f0',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div
                          style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '50%',
                            background: '#0d8a73',
                            color: '#ffffff',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {(activeThread?.partner_name || 'H').charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#0f172a' }}>
                            {activeThread?.partner_name || 'Host / Provider'}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                            {activeThread?.event_title ? `Event: ${activeThread.event_title}` : 'Verified Event Host'}
                          </div>
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '0.75rem',
                          background: '#ecfdf5',
                          color: '#065f46',
                          padding: '4px 10px',
                          borderRadius: '9999px',
                          fontWeight: 600,
                        }}
                      >
                        Active Chat
                      </span>
                    </div>

                    {/* Official In-Platform Policy Banner */}
                    <div style={{ background: '#f0fdf4', borderBottom: '1px solid #bbf7d0', padding: '8px 24px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.76rem', color: '#166534', fontWeight: 600 }}>
                      <CheckCircle2 size={14} color="#16a34a" /> In-Platform Official Communication: All inquiries & chats must stay strictly inside Locyfy. Off-platform communications are prohibited.
                    </div>

                    {/* Messages Scroll Area */}
                    <div
                      style={{
                        flex: 1,
                        padding: '24px',
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                        background: '#fafafa',
                      }}
                    >
                      {loadingMessages && threadMessages.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#94a3b8', padding: '24px' }}>
                          Loading messages...
                        </div>
                      ) : threadMessages.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#94a3b8', margin: 'auto', padding: '24px' }}>
                          <MessageSquare size={36} color="#cbd5e1" style={{ marginBottom: '10px' }} />
                          <p style={{ margin: 0, fontSize: '0.9rem', color: '#64748b' }}>
                            No messages in this thread yet. Send a greeting to start coordinating!
                          </p>
                        </div>
                      ) : (
                        threadMessages.map((msg) => {
                          const isMe = currentUser?.id && msg.sender === currentUser.id;
                          return (
                            <div
                              key={msg.id}
                              style={{
                                alignSelf: isMe ? 'flex-end' : 'flex-start',
                                maxWidth: '72%',
                                background: isMe ? '#0d8a73' : '#ffffff',
                                color: isMe ? '#ffffff' : '#1e293b',
                                padding: '12px 16px',
                                borderRadius: isMe ? '16px 16px 2px 16px' : '16px 16px 16px 2px',
                                fontSize: '0.9rem',
                                lineHeight: 1.5,
                                border: isMe ? 'none' : '1px solid #e2e8f0',
                                boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
                              }}
                            >
                              {!isMe && (
                                <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#0d8a73', marginBottom: '3px' }}>
                                  {msg.sender_name || 'Host'}
                                </div>
                              )}
                              <div style={{ wordBreak: 'break-word' }}>{msg.content}</div>
                              <div
                                style={{
                                  fontSize: '0.7rem',
                                  color: isMe ? '#a7f3d0' : '#94a3b8',
                                  marginTop: '4px',
                                  textAlign: 'right',
                                }}
                              >
                                {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Input Field */}
                    <div
                      style={{
                        padding: '16px 24px',
                        borderTop: '1px solid #e2e8f0',
                        display: 'flex',
                        gap: '12px',
                        alignItems: 'center',
                        background: '#ffffff',
                      }}
                    >
                      <input
                        type="text"
                        placeholder={`Message ${activeThread?.partner_name || 'host'}...`}
                        value={messageDraft}
                        onChange={(e) => setMessageDraft(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '12px 18px',
                          borderRadius: '9999px',
                          border: '1.5px solid #cbd5e1',
                          fontSize: '0.9rem',
                          outline: 'none',
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && messageDraft.trim() && !sendingDraft) {
                            handleSendMessage();
                          }
                        }}
                      />
                      <button
                        onClick={handleSendMessage}
                        disabled={sendingDraft || !messageDraft.trim()}
                        style={{
                          background: '#0d8a73',
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: '9999px',
                          padding: '12px 20px',
                          fontWeight: 700,
                          fontSize: '0.9rem',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          opacity: sendingDraft ? 0.7 : 1,
                        }}
                      >
                        <Send size={15} /> {sendingDraft ? 'Sending...' : 'Send'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Profile View */}
        {activeTab === 'profile' && (
          <div className="customer-content-container">
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', marginBottom: '6px' }}>
              My Profile
            </h2>
            <p style={{ color: '#64748b', marginBottom: '24px' }}>
              Manage your personal information, contact credentials, and avatar.
            </p>

            <div className="customer-card-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: '24px', marginBottom: '32px' }}>
                <div style={{ width: '84px', height: '84px', borderRadius: '50%', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', border: '3px solid #0d8a73' }}>
                  {currentUserAvatarUrl ? (
                    <img
                      src={currentUserAvatarUrl}
                      alt="Profile"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <UserIcon size={38} color="#94a3b8" />
                  )}
                </div>
                <div>
                  <label
                    style={{
                      padding: '10px 18px',
                      background: '#0d8a73',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '8px',
                      fontWeight: 600,
                      cursor: isUploading ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '0.88rem',
                      opacity: isUploading ? 0.7 : 1,
                    }}
                  >
                    <Camera size={16} />
                    {isUploading ? 'Uploading...' : 'Upload Profile Picture'}
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handleProfilePictureUpload}
                      disabled={isUploading}
                    />
                  </label>
                  <p style={{ fontSize: '0.78rem', color: '#94a3b8', margin: '6px 0 0 0' }}>
                    PNG, JPG or WEBP up to 5MB.
                  </p>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px' }}>
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>Full Name</span>
                  <strong style={{ color: '#0f172a', fontSize: '0.95rem' }}>
                    {currentUser?.first_name ? `${currentUser.first_name} ${currentUser.last_name || ''}` : displayName}
                  </strong>
                </div>

                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>Username</span>
                  <strong style={{ color: '#0f172a', fontSize: '0.95rem' }}>{currentUser?.username || 'Not logged in'}</strong>
                </div>

                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>Email Address</span>
                  <strong style={{ color: '#0f172a', fontSize: '0.95rem' }}>{currentUser?.email || 'Not provided'}</strong>
                </div>

                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>Phone Number</span>
                  <strong style={{ color: '#0f172a', fontSize: '0.95rem' }}>{currentUser?.phone_number || 'Not provided'}</strong>
                </div>

                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ color: '#64748b', display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>Account Role</span>
                  <strong style={{ color: '#0d8a73', fontSize: '0.95rem' }}>{currentUser?.role || 'CUSTOMER'}</strong>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Settings View */}
        {activeTab === 'settings' && (
          <div className="customer-content-container">
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#0f172a', marginBottom: '6px' }}>
              Settings & Preferences
            </h2>
            <p style={{ color: '#64748b', marginBottom: '24px' }}>
              Configure your notifications, security, and account preferences.
            </p>

            <div className="customer-card-box">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                      Email Notifications
                    </h4>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
                      Receive email updates whenever a booking status changes or you get a vendor message.
                    </p>
                  </div>
                  <input type="checkbox" defaultChecked style={{ width: '20px', height: '20px', accentColor: '#0d8a73' }} />
                </div>

                <div style={{ borderTop: '1px solid #f1f5f9' }} />

                {/* Module 7: Automated Checklist Reminder Preferences */}
                <div>
                  <div style={{ marginBottom: '14px' }}>
                    <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
                      Checklist Reminder Preferences
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
                      Configure how and when LOCYFY alerts you about upcoming and overdue checklist milestones.
                    </p>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', background: '#f8fafc', padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                    {/* In-app toggle */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>In-App Reminders</strong>
                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Display milestone notifications under the topbar bell icon.</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={reminderPrefs.in_app_enabled}
                        onChange={async (e) => {
                          const updated = { ...reminderPrefs, in_app_enabled: e.target.checked };
                          setReminderPrefs(updated);
                          if (currentUser?.id) {
                            await ApiService.updateReminderPreferences(currentUser.id, { in_app_enabled: e.target.checked });
                            toast.success(`In-app reminders turned ${e.target.checked ? 'ON' : 'OFF'}`);
                          }
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#0d8a73' }}
                      />
                    </div>

                    {/* 7 Days */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>7-Day Advance Reminder</strong>
                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Notify me 7 days before a task deadline to plan ahead.</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={reminderPrefs.remind_7_days}
                        onChange={async (e) => {
                          const updated = { ...reminderPrefs, remind_7_days: e.target.checked };
                          setReminderPrefs(updated);
                          if (currentUser?.id) {
                            await ApiService.updateReminderPreferences(currentUser.id, { remind_7_days: e.target.checked });
                            toast.success('7-day reminders updated');
                          }
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#0d8a73' }}
                      />
                    </div>

                    {/* 1 Day */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>1-Day Advance Reminder</strong>
                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Remind me when a task is due tomorrow.</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={reminderPrefs.remind_1_day}
                        onChange={async (e) => {
                          const updated = { ...reminderPrefs, remind_1_day: e.target.checked };
                          setReminderPrefs(updated);
                          if (currentUser?.id) {
                            await ApiService.updateReminderPreferences(currentUser.id, { remind_1_day: e.target.checked });
                            toast.success('1-day reminders updated');
                          }
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#0d8a73' }}
                      />
                    </div>

                    {/* Deadline Day */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>Deadline Day Reminder</strong>
                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Alert me when a task is due today.</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={reminderPrefs.remind_due_today}
                        onChange={async (e) => {
                          const updated = { ...reminderPrefs, remind_due_today: e.target.checked };
                          setReminderPrefs(updated);
                          if (currentUser?.id) {
                            await ApiService.updateReminderPreferences(currentUser.id, { remind_due_today: e.target.checked });
                            toast.success('Deadline day reminders updated');
                          }
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#0d8a73' }}
                      />
                    </div>

                    {/* Overdue */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>Overdue Reminder</strong>
                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Send a single alert when an incomplete task passes its deadline.</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={reminderPrefs.remind_overdue}
                        onChange={async (e) => {
                          const updated = { ...reminderPrefs, remind_overdue: e.target.checked };
                          setReminderPrefs(updated);
                          if (currentUser?.id) {
                            await ApiService.updateReminderPreferences(currentUser.id, { remind_overdue: e.target.checked });
                            toast.success('Overdue reminders updated');
                          }
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#0d8a73' }}
                      />
                    </div>
                  </div>
                </div>

              </div>
            </div>
          </div>
        )}
      </main>

      {/* Booking Details Modal */}
      {selectedBookingDetails && (
        <div className="customer-modal-backdrop" onClick={() => setSelectedBookingDetails(null)}>
          <div className="customer-modal-content" onClick={(e) => e.stopPropagation()}>
            <div style={{ position: 'relative' }}>
              <img
                src={selectedBookingDetails.image}
                alt={selectedBookingDetails.title}
                style={{ width: '100%', height: '200px', objectFit: 'cover' }}
              />
              <button
                onClick={() => setSelectedBookingDetails(null)}
                style={{
                  position: 'absolute',
                  top: '16px',
                  right: '16px',
                  background: 'rgba(0,0,0,0.6)',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '50%',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                <div>
                  <h3 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0 0 4px 0', color: '#0f172a' }}>
                    {selectedBookingDetails.title}
                  </h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.85rem' }}>
                    <MapPin size={14} />
                    <span>{selectedBookingDetails.location}</span>
                  </div>
                </div>
                <span
                  className={
                    selectedBookingDetails.status === 'Confirmed'
                      ? 'badge-confirmed'
                      : selectedBookingDetails.status === 'Pending'
                        ? 'badge-pending'
                        : 'badge-inprogress'
                  }
                >
                  {selectedBookingDetails.status}
                </span>
              </div>

              <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', fontSize: '0.85rem' }}>
                  <div>
                    <span style={{ color: '#64748b', display: 'block' }}>Event Schedule</span>
                    <strong style={{ color: '#0f172a' }}>{selectedBookingDetails.date}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b', display: 'block' }}>Total Amount</span>
                    <strong style={{ color: '#059669', fontSize: '1rem' }}>{selectedBookingDetails.price}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b', display: 'block' }}>Target Category</span>
                    <strong style={{ color: '#0f172a' }}>{selectedBookingDetails.category}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#64748b', display: 'block' }}>Direct Contact</span>
                    <strong style={{ color: '#0f172a' }}>{selectedBookingDetails.contact}</strong>
                  </div>
                </div>

                {selectedBookingDetails.notes && (
                  <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e2e8f0', fontSize: '0.84rem' }}>
                    <span style={{ color: '#64748b', display: 'block' }}>Notes & Instructions</span>
                    <span style={{ color: '#334155' }}>{selectedBookingDetails.notes}</span>
                  </div>
                )}

                {selectedBookingDetails.rawBooking?.cancellation_reason && (
                  <div style={{ marginTop: '12px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', fontSize: '0.84rem' }}>
                    <span style={{ color: '#991b1b', fontWeight: 700, display: 'block' }}>Cancellation Reason</span>
                    <span style={{ color: '#b91c1c' }}>{selectedBookingDetails.rawBooking.cancellation_reason}</span>
                    {selectedBookingDetails.rawBooking.cancelled_by && (
                      <span style={{ display: 'block', fontSize: '0.75rem', color: '#7f1d1d', marginTop: '2px' }}>
                        Cancelled by: {selectedBookingDetails.rawBooking.cancelled_by}
                      </span>
                    )}
                  </div>
                )}

                {/* M-Pesa in Detail Modal */}
                {selectedBookingDetails.status === 'Confirmed' && !selectedBookingDetails.isPaid && (
                  <div style={{ marginTop: '16px' }}>
                    <button
                      className="customer-promo-btn"
                      onClick={() => {
                        setSelectedBookingDetails(null);
                        setPaymentBooking(selectedBookingDetails.rawBooking);
                      }}
                      style={{ width: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px', background: '#059669' }}
                    >
                      <Smartphone size={16} /> Pay KES {Number(selectedBookingDetails.rawBooking.total_price).toLocaleString()} via M-Pesa
                    </button>
                  </div>
                )}
                {selectedBookingDetails.isPaid && (
                  <div style={{ marginTop: '16px', padding: '12px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '8px', color: '#059669', fontWeight: 700 }}>
                    <CheckCircle2 size={18} />
                    {selectedBookingDetails.isSimulated
                      ? `Test payment recorded (Receipt: ${selectedBookingDetails.paymentReceipt})`
                      : `Paid via M-Pesa (Receipt: ${selectedBookingDetails.paymentReceipt})`}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  className="customer-btn-details"
                  onClick={() => setSelectedBookingDetails(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* M-Pesa Payment Modal */}
      {paymentBooking && (
        <MpesaPaymentModal
          isOpen={!!paymentBooking}
          booking={paymentBooking}
          onClose={() => setPaymentBooking(null)}
          onSuccess={(payment) => {
            setPayments(prev => ({ ...prev, [paymentBooking.id]: payment }));
            syncBookings(); // Refresh bookings from server
            setPaymentBooking(null);
          }}
        />
      )}

      {/* Cancellation Modal */}
      {cancellingBooking && (
        <div className="customer-modal-backdrop" onClick={() => setCancellingBooking(null)}>
          <div className="customer-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '450px', padding: '24px' }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#0f172a', marginBottom: '8px' }}>
              Cancel Booking
            </h3>
            <p style={{ fontSize: '0.88rem', color: '#64748b', marginBottom: '16px' }}>
              Are you sure you want to cancel your booking for <strong>{cancellingBooking.event_title}</strong>? This action cannot be undone.
            </p>
            <div style={{ marginBottom: '20px' }}>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Reason for Cancellation (Optional)
              </label>
              <textarea
                value={cancellationReason}
                onChange={(e) => setCancellationReason(e.target.value)}
                placeholder="Let the provider know why you are cancelling..."
                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.88rem', minHeight: '80px', resize: 'vertical' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setCancellingBooking(null)}
                style={{ padding: '8px 16px', borderRadius: '8px', background: '#f1f5f9', color: '#334155', border: 'none', fontWeight: 600, cursor: 'pointer' }}
              >
                Keep Booking
              </button>
              <button
                onClick={handleConfirmCancellation}
                disabled={isSubmittingCancel}
                style={{ padding: '8px 16px', borderRadius: '8px', background: '#ef4444', color: '#fff', border: 'none', fontWeight: 600, cursor: isSubmittingCancel ? 'not-allowed' : 'pointer' }}
              >
                {isSubmittingCancel ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {(reviewModalBooking || editingReview) && (
        <div className="customer-modal-backdrop" onClick={closeReviewModal}>
          <div className="customer-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '450px', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                {editingReview ? 'Edit Your Review' : 'Leave a Review'}
              </h3>
              <button onClick={closeReviewModal} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                <X size={20} />
              </button>
            </div>
            <p style={{ fontSize: '0.88rem', color: '#64748b', marginBottom: '16px' }}>
              How was your experience with <strong>{editingReview?.target_name || reviewModalBooking?.venue_details?.title || reviewModalBooking?.vendor_details?.business_name || 'this provider'}</strong>?
            </p>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginBottom: '20px' }}>
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  onClick={() => setRatingScore(star)}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  <Star
                    size={32}
                    fill={(hoverRating || ratingScore) >= star ? '#f59e0b' : 'transparent'}
                    stroke={(hoverRating || ratingScore) >= star ? '#f59e0b' : '#cbd5e1'}
                  />
                </button>
              ))}
            </div>
            <textarea
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="Share details of your experience..."
              style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.88rem', minHeight: '100px', resize: 'vertical', marginBottom: '20px' }}
            />
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button
                onClick={closeReviewModal}
                style={{ padding: '8px 16px', borderRadius: '8px', background: '#f1f5f9', color: '#334155', border: 'none', fontWeight: 600, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                onClick={handleSubmitReview}
                disabled={submittingReview || ratingScore === 0}
                style={{ padding: '8px 16px', borderRadius: '8px', background: '#0d8a73', color: '#fff', border: 'none', fontWeight: 600, cursor: (submittingReview || ratingScore === 0) ? 'not-allowed' : 'pointer', opacity: (submittingReview || ratingScore === 0) ? 0.7 : 1 }}
              >
                {submittingReview ? (editingReview ? 'Saving...' : 'Submitting...') : (editingReview ? 'Save Changes' : 'Submit Review')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};