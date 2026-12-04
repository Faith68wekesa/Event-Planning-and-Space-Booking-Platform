import React, { useState } from 'react';
import type { EventItem } from '../../types';
import { X } from 'lucide-react';

const EVENT_LOCATION_OPTIONS = [
  'Nyeri County, Kenya',
  'Nyeri',
  'Karatina',
  'Othaya',
  'Mukurwe-ini',
  'Chaka',
  'Kiganjo',
  'Mweiga',
  'Endarasha',
  'Naro Moru',
  'Ihururu',
  'Giakanja',
  'Wamagana',
  'Gakindu',
];

const EVENT_TYPE_OPTIONS = [
  'Graduation',
  'Birthday',
  'Wedding',
  'Corporate / Meeting',
  'Anniversary',
  'Conference',
  'Baby Shower',
  'Other',
];

interface EventFormModalProps {
  initialEvent?: EventItem | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (formData: Partial<EventItem>) => Promise<boolean>;
}

export const EventFormModal: React.FC<EventFormModalProps> = ({
  initialEvent,
  isOpen,
  onClose,
  onSubmit,
}) => {
  const isEditing = Boolean(initialEvent && initialEvent.id);

  const [name, setName] = useState(initialEvent?.name || '');
  const initialEventType = initialEvent?.event_type?.trim() || 'Graduation';
  const [eventType, setEventType] = useState(
    EVENT_TYPE_OPTIONS.includes(initialEventType) ? initialEventType : 'Other'
  );
  const [customEventType, setCustomEventType] = useState(
    initialEventType === 'Other'
      ? 'Other'
      : EVENT_TYPE_OPTIONS.includes(initialEventType) ? '' : initialEventType
  );
  const [date, setDate] = useState(initialEvent?.date || '');
  const [startTime, setStartTime] = useState(initialEvent?.start_time || '');
  const [endTime, setEndTime] = useState(initialEvent?.end_time || '');
  const initialLocation = initialEvent?.location?.trim() || '';
  const [locationChoice, setLocationChoice] = useState(
    EVENT_LOCATION_OPTIONS.includes(initialLocation) ? initialLocation : initialLocation ? 'OTHER' : ''
  );
  const [customLocation, setCustomLocation] = useState(
    initialLocation && !EVENT_LOCATION_OPTIONS.includes(initialLocation) ? initialLocation : ''
  );
  const [guestCount, setGuestCount] = useState<number | ''>(
    initialEvent ? initialEvent.expected_guest_count : ''
  );
  const [budget, setBudget] = useState<string>(
    initialEvent ? String(initialEvent.budget) : '50000'
  );
  const [description, setDescription] = useState(initialEvent?.description || '');
  const [status, setStatus] = useState<any>(initialEvent?.status || 'Upcoming');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Event Name is required.');
      return;
    }
    const selectedEventType = eventType === 'Other' ? customEventType.trim() : eventType.trim();
    if (!selectedEventType) {
      setError('Event Type is required.');
      return;
    }
    if (!date) {
      setError('Event Date is required.');
      return;
    }
    const location = locationChoice === 'OTHER' ? customLocation.trim() : locationChoice;
    if (!location) {
      setError('Location is required.');
      return;
    }
    if (guestCount === '' || Number(guestCount) < 0) {
      setError('Enter an expected guest count of zero or more.');
      return;
    }
    if (budget === '' || Number(budget) < 0) {
      setError('Budget cannot be negative.');
      return;
    }

    setSubmitting(true);
    const success = await onSubmit({
      name: name.trim(),
      event_type: selectedEventType,
      date,
      start_time: startTime || null,
      end_time: endTime || null,
      location,
      expected_guest_count: Number(guestCount),
      budget: Number(budget),
      description: description.trim(),
      status,
    });
    setSubmitting(false);

    if (success) {
      onClose();
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(4px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '580px',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          padding: '28px',
          position: 'relative',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <div>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>
              {isEditing ? 'Edit Event' : 'Create New Event'}
            </h2>
            <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '4px 0 0 0' }}>
              {isEditing ? 'Update your event details' : 'Fill in the event details to start planning'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: '#f1f5f9',
              border: 'none',
              borderRadius: '50%',
              width: '36px',
              height: '36px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#64748b',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '12px 16px',
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              borderRadius: '8px',
              fontSize: '0.85rem',
              marginBottom: '18px',
              border: '1px solid #fee2e2',
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Name */}
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
              Event Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. My Graduation Party"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '0.9rem',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Grid row: Type & Status */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Event Type *
              </label>
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  background: '#fff',
                  boxSizing: 'border-box',
                }}
              >
                {EVENT_TYPE_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
              {eventType === 'Other' && (
                <input
                  type="text"
                  required
                  placeholder="Enter event type"
                  value={customEventType}
                  onChange={(e) => setCustomEventType(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                    marginTop: '8px',
                  }}
                />
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  background: '#fff',
                  boxSizing: 'border-box',
                }}
              >
                <option value="Upcoming">Upcoming</option>
                <option value="Planning">Planning</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          {/* Date & Location */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Date *
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Event Location *
              </label>
              <select
                required
                value={locationChoice}
                onChange={(e) => setLocationChoice(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              >
                <option value="">Select a region or locality</option>
                {EVENT_LOCATION_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
                <option value="OTHER">Other region / locality</option>
              </select>
              {locationChoice === 'OTHER' && (
                <input
                  type="text"
                  required
                  placeholder="Enter event region or locality"
                  value={customLocation}
                  onChange={(e) => setCustomLocation(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                    marginTop: '8px',
                  }}
                />
              )}
            </div>
          </div>

          {/* Optional Start and End times */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Start Time (Optional)
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                End Time (Optional)
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          {/* Guests & Budget */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Expected Guests *
              </label>
              <input
                type="number"
                min="0"
                required
                placeholder="Enter expected guests"
                value={guestCount}
                onChange={(e) => setGuestCount(e.target.value === '' ? '' : Number(e.target.value))}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                Budget (KSh) *
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                placeholder="e.g. 60000"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
              Description (Optional)
            </label>
            <textarea
              rows={3}
              placeholder="Add details, notes, or expectations for this event..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '0.9rem',
                outline: 'none',
                boxSizing: 'border-box',
                resize: 'vertical',
              }}
            />
          </div>

          {/* Submit Actions */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              style={{
                padding: '10px 18px',
                borderRadius: '8px',
                background: '#f1f5f9',
                border: 'none',
                color: '#475569',
                fontWeight: 600,
                fontSize: '0.9rem',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: '10px 24px',
                borderRadius: '8px',
                background: '#0d8a73',
                border: 'none',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.9rem',
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.7 : 1,
                boxShadow: '0 4px 6px -1px rgba(13, 138, 115, 0.3)',
              }}
            >
              {submitting ? 'Saving...' : isEditing ? 'Update Event' : 'Create Event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
