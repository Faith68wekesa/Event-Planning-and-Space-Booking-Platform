import React, { useState } from 'react';
import type { Venue, Vendor, Booking, User, EventItem } from '../../types';
import { ApiService } from '../../services/api';
import { X, ShieldCheck, MapPin, Star, Users, Clock, ImageOff } from 'lucide-react';
import toast from 'react-hot-toast';

interface BookingModalProps {
  venue?: Venue | null;
  vendor?: Vendor | null;
  currentUser: User;
  initialEventDate?: string;
  initialEvent?: EventItem | null;
  bookingSequence?: { current: number; total: number };
  onClose: () => void;
  onSuccess: (newBooking: Booking) => boolean | void;
}

export const BookingModal: React.FC<BookingModalProps> = ({
  venue,
  vendor,
  currentUser,
  initialEventDate = '',
  initialEvent = null,
  bookingSequence,
  onClose,
  onSuccess,
}) => {
  const defaultPrice = venue ? Number(venue.price_per_day || 0) : (vendor ? Number(vendor.starting_price || 0) : 0);
  const savedEventType = initialEvent?.event_type.toLowerCase() || '';
  const initialBookingEventType = savedEventType.includes('birthday')
    ? 'Birthday Party'
    : savedEventType.includes('wedding')
      ? 'Wedding Reception'
      : savedEventType.includes('corporate')
        ? 'Corporate Event'
        : savedEventType.includes('private dinner')
          ? 'Private Dinner'
          : initialEvent ? 'Other' : 'Birthday Party';
  const targetTitle = venue ? venue.title : (vendor ? vendor.business_name : 'Event Service');
  const isServiceListing = venue?.listing_type === 'SERVICE';
  const targetLocation = venue ? venue.location : 'Nairobi Central';
  const targetRating = venue ? Number(venue.rating || 0) : (vendor ? Number(vendor.rating || 0) : 0);
  const targetReviews = venue ? Number(venue.review_count || 0) : (vendor ? Number(vendor.review_count || 0) : 0);
  const imageUrl = venue?.image_url || vendor?.logo_url || vendor?.portfolio_images?.[0] || '';
  const listingCapacity = venue ? Number(venue.capacity) : undefined;
  const hasListingCapacity = listingCapacity !== undefined && Number.isFinite(listingCapacity) && listingCapacity > 0;
  const today = new Date();
  const minimumEventDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const [eventTitle, setEventTitle] = useState(initialEvent?.name || '');
  const [eventType, setEventType] = useState(initialBookingEventType);
  const [customEventType, setCustomEventType] = useState(
    initialBookingEventType === 'Other' ? initialEvent?.event_type || '' : ''
  );
  const [eventDate, setEventDate] = useState(initialEvent?.date || initialEventDate);
  const [guestCount, setGuestCount] = useState<string>(
    initialEvent?.expected_guest_count ? String(initialEvent.expected_guest_count) : ''
  );
  const [startTime, setStartTime] = useState(initialEvent?.start_time || '15:00');
  const [endTime, setEndTime] = useState(initialEvent?.end_time || '22:00');
  const [notes, setNotes] = useState(initialEvent?.description || '');
  const [submitting, setSubmitting] = useState(false);

  const [contactName, setContactName] = useState(
    [currentUser.first_name, currentUser.last_name].filter(Boolean).join(' ')
  );
  const [contactEmail, setContactEmail] = useState(currentUser.email || '');
  const [contactPhone, setContactPhone] = useState(currentUser.phone_number || '');

  React.useEffect(() => {
    // Track booking form opening event
    ApiService.trackInteraction({
      event_type: 'BOOKING_FORM_OPEN',
      user: currentUser?.id,
      listing_type: venue ? 'VENUE' : (vendor ? 'VENDOR' : undefined),
      venue: venue?.id,
      vendor: vendor?.id,
      category: venue?.category || vendor?.vendor_type,
      source: 'booking_modal',
    });
  }, [venue?.id, vendor?.id, currentUser?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bookingEventType = eventType === 'Other' ? customEventType.trim() : eventType;
    if (!bookingEventType) {
      toast.error('Please enter the event type.');
      return;
    }
    if (venue && !hasListingCapacity) {
      toast.error('This listing has no maximum guest capacity set. Please ask the provider to update it.');
      return;
    }
    if (venue && listingCapacity !== undefined && Number(guestCount) > listingCapacity) {
      toast.error(`This listing supports up to ${listingCapacity} guests.`);
      return;
    }
    setSubmitting(true);

    const selectedDate = new Date(eventDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (selectedDate < today) {
      toast.error('Event date cannot be in the past. Please select a future date.');
      setSubmitting(false);
      return;
    }

    const titleLower = eventTitle.toLowerCase();
    if (titleLower.includes('birthday') && eventType !== 'Birthday Party' && eventType !== 'Other') {
      toast.error('You mentioned "birthday" in the event name, but selected a different event type. Please correct it or choose "Other".');
      setSubmitting(false);
      return;
    }

    if (titleLower.includes('wedding') && eventType !== 'Wedding Reception' && eventType !== 'Other') {
      toast.error('You mentioned "wedding" in the event name, but selected a different event type. Please correct it or choose "Other".');
      setSubmitting(false);
      return;
    }

    try {
      const dateAvailability = venue
        ? await ApiService.getVenueDateAvailability(venue.id, eventDate)
        : vendor
          ? await ApiService.getVendorDateAvailability(vendor.id, eventDate)
          : null;

      if (dateAvailability && !dateAvailability.available) {
        throw new Error(dateAvailability.message);
      }

      const requestedGuests = Number(guestCount) || 0;
      if (dateAvailability && requestedGuests > dateAvailability.remaining_capacity) {
        throw new Error(
          `Only ${dateAvailability.remaining_capacity} guest spaces remain for this date.`
        );
      }

      const combinedNotes = `Start Time: ${startTime}\nEnd Time: ${endTime}\n\n${notes}`;

      const created = await ApiService.createBooking({
        customer: currentUser.id,
        venue: venue?.id,
        vendor: vendor?.id,
        venue_details: venue || undefined,
        vendor_details: vendor || undefined,
        event_title: eventTitle || `Event for ${contactName}`,
        event_type: bookingEventType,
        event_date: eventDate,
        guest_count: Number(guestCount) || 0,
        total_price: Number(defaultPrice),
        notes: combinedNotes,
      });

      toast.success('Booking request sent successfully!');
      const shouldClose = onSuccess(created);
      if (shouldClose !== false) onClose();
    } catch (err: any) {
      toast.error(err.message || 'Error creating booking request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const labelStyle = { display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#1e293b', marginBottom: '6px' };
  const inputStyle = { width: '100%', boxSizing: 'border-box' as const, padding: '10px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', outline: 'none', fontSize: '0.95rem', color: '#334155' };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      background: 'rgba(15, 23, 42, 0.6)',
      backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 1000, padding: '20px',
      overflowY: 'auto'
    }} onClick={onClose}>

      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '650px',
        margin: 'auto',
        position: 'relative',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        display: 'flex',
        flexDirection: 'column'
      }} onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div style={{ padding: '24px 32px', textAlign: 'center', position: 'relative' }}>
          {bookingSequence && (
            <p style={{ color: '#0d8a73', fontSize: '0.8rem', fontWeight: 700, margin: '0 0 6px' }}>
              Booking request {bookingSequence.current} of {bookingSequence.total} · Each listing is requested separately
            </p>
          )}
          <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
            Request to Book This {venue ? (isServiceListing ? 'Service' : 'Venue') : 'Service Provider'}
          </h2>
          <p style={{ color: '#475569', fontSize: '0.9rem', margin: '4px 0 0' }}>
            Provide details about your event to the {venue ? (isServiceListing ? 'service provider' : 'venue') : 'service provider'}.
          </p>
          <button
            onClick={onClose}
            style={{ position: 'absolute', right: '20px', top: '20px', background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
          >
            <X size={24} />
          </button>
        </div>

        <div style={{ padding: '0 32px 32px', overflowY: 'visible' }}>

          {/* Target Card */}
          <div style={{
            display: 'flex',
            gap: '16px',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '12px',
            marginBottom: '16px',
            background: '#fff'
          }}>
            <div
              style={{
                width: '120px',
                height: '90px',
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
              {imageUrl.trim() ? (
                <img
                  src={imageUrl}
                  alt={targetTitle}
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                    const placeholder = e.currentTarget.nextElementSibling;
                    if (placeholder instanceof HTMLElement) {
                      placeholder.style.display = 'flex';
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover'
                  }}
                />
              ) : null}

              <div
                style={{
                  display: imageUrl.trim() ? 'none' : 'flex',
                  position: 'absolute',
                  inset: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'column',
                  gap: '4px',
                  color: '#94a3b8'
                }}
              >
                <ImageOff size={24} />
                <span style={{ fontSize: '0.65rem' }}>No image</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '4px' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0f172a', margin: 0 }}>{targetTitle}</h3>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '0.85rem', color: '#475569' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <MapPin size={14} /> {targetLocation}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Star size={14} color={targetReviews > 0 ? '#f59e0b' : '#94a3b8'} fill={targetReviews > 0 ? '#f59e0b' : 'none'} /> {targetRating.toFixed(1)} ({targetReviews} {targetReviews === 1 ? 'review' : 'reviews'})
                </span>
              </div>

              {venue && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', color: hasListingCapacity ? '#475569' : '#b45309' }}>
                  <Users size={14} /> Maximum guests: {hasListingCapacity ? listingCapacity : 'Not provided'}
                </div>
              )}

              <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.9rem', marginTop: '2px' }}>
                Price: From KSh {defaultPrice.toLocaleString()} {venue ? (isServiceListing ? 'per event' : 'per day') : 'per guest'}
              </div>
            </div>
          </div>

          {/* Guarantee Box */}
          <div style={{
            background: '#e6f7f3',
            border: '1px solid rgba(15, 143, 122, 0.3)',
            borderRadius: '8px',
            padding: '16px',
            marginBottom: '28px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#0F8F7A', marginBottom: '8px' }}>
              <ShieldCheck size={18} /> Verified Provider Guarantee
            </div>
            <p style={{ fontSize: '0.85rem', color: '#334155', margin: '0 0 12px 0', lineHeight: 1.5 }}>
              Your request is sent securely. No payment is required at this stage. The {venue ? 'venue' : 'service provider'} will review your request and confirm availability before any payment is discussed.
            </p>
          </div>

          <form onSubmit={handleSubmit}>
            {/* Event Details Section */}
            <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0f172a', margin: '0 0 16px 0' }}>Event Details</h3>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div>
                <label style={labelStyle}>Event Name</label>
                <input type="text" required placeholder="Mary's Birthday" value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Event Date</label>
                <input
                  type="date"
                  required
                  value={eventDate}
                  min={minimumEventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div>
                <label style={labelStyle}>Event Type</label>
                <select
                  value={eventType}
                  onChange={(e) => {
                    setEventType(e.target.value);
                    if (e.target.value !== 'Other') setCustomEventType('');
                  }}
                  style={{ ...inputStyle, padding: '9px 12px', background: '#fff' }}
                >
                  <option value="Birthday Party">Birthday Party</option>
                  <option value="Wedding Reception">Wedding Reception</option>
                  <option value="Corporate Event">Corporate Event</option>
                  <option value="Private Dinner">Private Dinner</option>
                  <option value="Other">Other</option>
                </select>
                {eventType === 'Other' && (
                  <input
                    type="text"
                    required
                    maxLength={50}
                    placeholder="Type your event type"
                    value={customEventType}
                    onChange={(e) => setCustomEventType(e.target.value)}
                    style={{ ...inputStyle, marginTop: '8px' }}
                  />
                )}
              </div>
              <div>
                <label style={labelStyle}>Expected Guests</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={hasListingCapacity ? listingCapacity : undefined}
                  placeholder={hasListingCapacity ? `Up to ${listingCapacity}` : 'Enter expected guests'}
                  value={guestCount}
                  onChange={(e) => setGuestCount(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div>
                <label style={labelStyle}>Start Time</label>
                <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>End Time</label>
                <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} style={inputStyle} />
              </div>
            </div>

            <div style={{ marginBottom: '32px' }}>
              <label style={labelStyle}>Special Setup Requirements</label>
              <textarea
                rows={4}
                required
                placeholder="Tell the service provider about dietary restrictions, cuisine preferences, special setup requirements (e.g., specific serving style, equipment needs, decoration restrictions), etc."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{ ...inputStyle, resize: 'vertical' }}
              />
            </div>

            {/* Contact Info Section */}
            <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#0f172a', margin: '0 0 16px 0' }}>Your Contact Information</h3>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '16px', marginBottom: '32px' }}>
              <div>
                <label style={labelStyle}>Full Name</label>
                <input
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="Enter your full name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Email</label>
                <input type="email" required value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Phone Number</label>
                <input type="tel" required value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} style={inputStyle} />
              </div>
            </div>

            {/* Cancellation Policy Banner */}
            <div style={{
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              padding: '14px 16px',
              marginBottom: '24px',
              fontSize: '0.85rem',
              color: '#334155'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
                <Clock size={16} color="#0d8a73" />
                <span>Cancellation Policy: {venue?.cancellation_policy === 'STRICT' ? 'Strict (7-Day Notice)' : venue?.cancellation_policy === 'MODERATE' ? 'Moderate (3-Day Notice)' : 'Flexible (24-Hour Notice)'}</span>
              </div>
              <p style={{ margin: 0, lineHeight: 1.4, color: '#475569' }}>
                {venue?.cancellation_policy === 'STRICT'
                  ? 'Confirmed bookings can be cancelled by the customer up to 7 days before the event date. Late cancellations are not permitted.'
                  : venue?.cancellation_policy === 'MODERATE'
                  ? 'Confirmed bookings can be cancelled by the customer up to 3 days before the event date. Late cancellations are not permitted.'
                  : 'Confirmed bookings can be cancelled by the customer up to 24 hours before the event date. Pending requests may be cancelled at any time before host acceptance.'}
              </p>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: '16px', alignItems: 'center', marginTop: '32px' }}>
              <button
                type="button"
                onClick={onClose}
                style={{ padding: '12px 32px', borderRadius: '8px', border: '1px solid #0d8a73', background: 'transparent', color: '#0d8a73', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                style={{ padding: '12px 32px', borderRadius: '8px', border: 'none', background: '#0d8a73', color: '#ffffff', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer', opacity: submitting ? 0.7 : 1 }}
              >
                {submitting ? 'Sending...' : 'Send Booking Request'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
