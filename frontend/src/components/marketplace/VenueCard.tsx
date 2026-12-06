import React from 'react';
import type { Venue } from '../../types';
import type { ListingDateAvailability } from '../../services/api';
import { ShieldCheck, MapPin, Users, Star, ArrowRight, CheckCircle2, ImageOff } from 'lucide-react';
import { cleanImageUrl } from '../../utils/imageUtils';

interface VenueCardProps {
  venue: Venue;
  availabilityDate: string;
  dateAvailability?: ListingDateAvailability;
  availabilityLoading: boolean;
  onSelect: (venue: Venue) => void;
  onBook: (venue: Venue) => void;
}

export const VenueCard: React.FC<VenueCardProps> = ({
  venue,
  availabilityDate,
  dateAvailability,
  availabilityLoading,
  onSelect,
  onBook,
}) => {
  const isService = venue.listing_type === 'SERVICE';
  const dateStatus = availabilityDate ? dateAvailability?.status : undefined;
  const dateUnavailable = ['FULL', 'UNAVAILABLE', 'CAPACITY_NEEDED'].includes(dateStatus || '');
  const capacityLabel = !availabilityDate
    ? Number(venue.capacity) > 0 ? `Max ${venue.capacity} guests` : 'Guest limit not set'
    : availabilityLoading
      ? 'Checking selected date...'
      : dateAvailability?.status === 'AVAILABLE'
        ? `${dateAvailability.remaining_capacity} guests remaining on ${availabilityDate}`
        : dateAvailability?.status === 'FULL'
          ? 'Fully booked on selected date'
          : dateAvailability?.status === 'UNAVAILABLE'
            ? 'Unavailable on selected date'
            : dateAvailability?.status === 'CAPACITY_NEEDED'
              ? 'Capacity not set'
              : 'Date availability unavailable';

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      height: '100%',
      background: '#ffffff',
      borderRadius: '16px',
      border: '1px solid #e2e8f0',
      boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)'
    }}>
      <div style={{
        position: 'relative',
        height: '220px',
        overflow: 'hidden',
        background: '#f1f5f9',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        {cleanImageUrl(venue.image_url) ? (
          <img
            src={cleanImageUrl(venue.image_url)}
            alt={venue.title}
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '8px',
            color: '#94a3b8'
          }}>
            <ImageOff size={32} />
            <span style={{ fontSize: '0.8rem' }}>No image available</span>
          </div>
        )}
        <div style={{
          position: 'absolute',
          top: '12px',
          left: '12px',
          display: 'flex',
          gap: '8px'
        }}>
          {venue.approval_status === 'APPROVED' || venue.is_verified ? (
            <span className="badge-verified">
              <ShieldCheck size={14} /> {isService ? 'Verified Service' : 'Verified Venue'}
            </span>
          ) : (
            <span className="badge-unverified" style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }}>
              Pending Verification
            </span>
          )}
        </div>

        <div style={{
          position: 'absolute',
          bottom: '12px',
          right: '12px',
          background: '#ffffff',
          boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
          padding: '4px 10px',
          borderRadius: '8px',
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          fontSize: '0.82rem',
          fontWeight: 700,
          color: (venue.review_count || 0) > 0 ? '#d97706' : '#64748b'
        }}>
          <Star size={14} fill="#fbbf24" stroke="#d97706" /> {Number(venue.rating || 0).toFixed(1)} ({Number(venue.review_count || 0)})
        </div>
      </div>

      <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', flexGrow: 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '8px' }}>
          <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#1e293b', lineHeight: 1.3 }}>
            {venue.title}
          </h3>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '14px', flexWrap: 'wrap' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <MapPin size={14} color="#0d8a73" />
            {isService ? `Location: ${venue.location}` : venue.location}
          </span>
          <span style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            background: dateUnavailable ? '#fef2f2' : '#ecfdf5',
            color: dateUnavailable ? '#b91c1c' : '#059669',
            padding: '2px 8px',
            borderRadius: '6px',
            fontWeight: 700,
            fontSize: '0.78rem'
          }}>
            <Users size={13} color={dateUnavailable ? '#b91c1c' : '#059669'} /> {capacityLabel}
          </span>
        </div>

        <p style={{
          fontSize: '0.88rem',
          color: 'var(--text-muted)',
          lineHeight: 1.5,
          marginBottom: '16px',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden'
        }}>
          {venue.description}
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '20px' }}>
          {venue.amenities.slice(0, 3).map((amt, idx) => (
            <span key={idx} style={{
              background: '#f1f5f9',
              border: '1px solid #e2e8f0',
              color: '#475569',
              fontSize: '0.75rem',
              padding: '3px 8px',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px'
            }}>
              <CheckCircle2 size={12} color="#0d8a73" /> {amt}
            </span>
          ))}
          {venue.amenities.length > 3 && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', alignSelf: 'center' }}>
              +{venue.amenities.length - 3} more
            </span>
          )}
        </div>

        <div style={{ marginTop: 'auto', paddingTop: '12px', borderTop: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block' }}>{isService ? 'Starting Rate / Event' : 'Rate / Day'}</span>
            <span style={{ fontSize: '1.25rem', fontWeight: 800, color: '#059669' }}>
              {isService && Number(venue.price_per_day) <= 0
                ? 'Quote on request'
                : `KES ${venue.price_per_day.toLocaleString()}`}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              className="btn-secondary"
              onClick={() => onSelect(venue)}
              style={{ padding: '8px 12px', fontSize: '0.82rem' }}
            >
              Details
            </button>

            {venue.approval_status === 'APPROVED' && venue.is_available && Number(venue.capacity) > 0 && !dateUnavailable ? (
              <button
                className="btn-primary"
                onClick={() => onBook(venue)}
                style={{ padding: '8px 14px', fontSize: '0.82rem' }}
              >
                {isService ? 'Book Service' : 'Book Venue'} <ArrowRight size={14} />
              </button>
            ) : (
              <button
                disabled
                style={{
                  padding: '8px 14px',
                  fontSize: '0.82rem',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#e2e8f0',
                  color: '#94a3b8',
                  fontWeight: 600,
                  cursor: 'not-allowed'
                }}
                title={
                  dateStatus === 'FULL'
                    ? 'Fully booked on the selected date'
                    : dateStatus === 'UNAVAILABLE'
                      ? 'Unavailable on the selected date'
                      : venue.approval_status !== 'APPROVED'
                    ? 'Pending Admin Approval'
                    : !venue.is_available
                      ? 'Currently Unavailable'
                      : 'Provider must set a guest limit before this listing can be booked'
                }
              >
                {dateStatus === 'FULL'
                  ? 'Fully Booked'
                  : dateStatus === 'UNAVAILABLE'
                    ? 'Unavailable'
                    : venue.approval_status !== 'APPROVED'
                  ? 'Pending Approval'
                  : !venue.is_available
                    ? 'Unavailable'
                    : 'Capacity Needed'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default VenueCard;

