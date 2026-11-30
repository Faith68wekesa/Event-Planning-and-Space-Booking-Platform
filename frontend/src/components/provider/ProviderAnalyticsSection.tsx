import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Venue, Vendor, VenueOwner } from '../../types';
import { ApiService } from '../../services/api';
import { HorizontalBarChart } from '../shared/AnalyticsCharts';
import { BarChart3, CalendarCheck, CheckCircle2, Clock, Eye, RefreshCw } from 'lucide-react';

interface ProviderAnalyticsSectionProps {
  vendor?: Vendor | null;
  owner?: VenueOwner | null;
  listings: Venue[];
  refreshVersion?: number;
}

interface ListingPerformance {
  id: number;
  title: string;
  type: 'Venue' | 'Service';
  views: number;
  requests: number;
  confirmed_bookings: number;
}

interface ProviderAnalytics {
  date_range: {
    start: string;
    end: string;
    label: string;
  };
  listings: ListingPerformance[];
}

const DATE_PRESETS = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All' },
];

export const ProviderAnalyticsSection: React.FC<ProviderAnalyticsSectionProps> = ({
  vendor,
  owner,
  listings,
  refreshVersion = 0,
}) => {
  const [data, setData] = useState<ProviderAnalytics | null>(null);
  const [preset, setPreset] = useState('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [partialData, setPartialData] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const requestId = useRef(0);
  const lastRealtimeRefreshVersion = useRef(refreshVersion);

  const listingsById = useMemo(
    () => new Map(listings.map(listing => [listing.id, listing])),
    [listings],
  );

  const fetchAnalytics = useCallback(async (
    selectedPreset: string,
    startDate: string,
    endDate: string,
  ) => {
    const currentRequestId = ++requestId.current;
    const requestedProfiles = Number(Boolean(vendor?.id)) + Number(Boolean(owner?.id));

    if (requestedProfiles === 0) {
      setData(null);
      setError('No business profile is available for analytics.');
      setPartialData(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    setPartialData(false);

    const params = {
      preset: selectedPreset,
      start_date: startDate || undefined,
      end_date: endDate || undefined,
    };

    try {
      const [vendorResult, ownerResult] = await Promise.allSettled([
        vendor?.id ? ApiService.getVendorAnalytics(vendor.id, params) : Promise.resolve(null),
        owner?.id ? ApiService.getVenueOwnerAnalytics(owner.id, params) : Promise.resolve(null),
      ]);

      if (currentRequestId !== requestId.current) return;

      const vendorData = vendorResult.status === 'fulfilled' ? vendorResult.value : null;
      const ownerData = ownerResult.status === 'fulfilled' ? ownerResult.value : null;
      const failedProfiles = [
        vendorResult.status === 'rejected' ? vendorResult.reason : null,
        ownerResult.status === 'rejected' ? ownerResult.reason : null,
      ].filter(Boolean);

      if (!vendorData && !ownerData) {
        setData(null);
        const failure = failedProfiles[0];
        setError(failure instanceof Error
          ? failure.message
          : 'Could not load your business analytics. Please refresh and try again.');
        return;
      }

      const performanceById = new Map<number, ListingPerformance>();
      const mergeListing = (item: {
        id: number;
        title: string;
        views: number;
        requests: number;
        confirmed_bookings: number;
      }, fallbackType: ListingPerformance['type']) => {
        const listing = listingsById.get(item.id);
        const type = listing?.listing_type === 'VENUE'
          ? 'Venue'
          : listing?.listing_type === 'SERVICE'
            ? 'Service'
            : fallbackType;
        const existing = performanceById.get(item.id);

        performanceById.set(item.id, {
          id: item.id,
          title: item.title,
          type,
          views: Math.max(existing?.views || 0, item.views),
          requests: Math.max(existing?.requests || 0, item.requests),
          confirmed_bookings: Math.max(existing?.confirmed_bookings || 0, item.confirmed_bookings),
        });
      };

      vendorData?.service_performance.forEach(item => mergeListing(item, 'Service'));
      ownerData?.venue_performance.forEach(item => mergeListing(item, 'Venue'));

      const dateRange = vendorData?.date_range ?? ownerData?.date_range;
      if (!dateRange) {
        setData(null);
        setError('Could not load your business analytics. Please refresh and try again.');
        return;
      }

      setData({
        date_range: dateRange,
        listings: [...performanceById.values()].sort(
          (a, b) => b.confirmed_bookings - a.confirmed_bookings || b.requests - a.requests,
        ),
      });
      setLastUpdated(new Date());
      setPartialData(failedProfiles.length > 0);
      if (failedProfiles.length > 0) {
        const failure = failedProfiles[0];
        setError(failure instanceof Error
          ? `Some analytics could not be loaded: ${failure.message}`
          : 'Some business-profile analytics could not be loaded.');
      }
    } catch (fetchError) {
      console.error('Failed to load provider analytics:', fetchError);
      if (currentRequestId === requestId.current) {
        setData(null);
        setError(fetchError instanceof Error
          ? fetchError.message
          : 'Could not load your business analytics. Please refresh and try again.');
      }
    } finally {
      if (currentRequestId === requestId.current) setLoading(false);
    }
  }, [vendor?.id, owner?.id, listingsById]);

  useEffect(() => {
    setPreset('30d');
    setCustomStart('');
    setCustomEnd('');
    void fetchAnalytics('30d', '', '');
  }, [fetchAnalytics]);

  useEffect(() => {
    if (refreshVersion === lastRealtimeRefreshVersion.current) return;
    lastRealtimeRefreshVersion.current = refreshVersion;
    void fetchAnalytics(preset, customStart, customEnd);
  }, [refreshVersion]);

  const totalViews = data?.listings.reduce((total, item) => total + item.views, 0) || 0;
  const totalRequests = data?.listings.reduce((total, item) => total + item.requests, 0) || 0;
  const totalConfirmed = data?.listings.reduce((total, item) => total + item.confirmed_bookings, 0) || 0;
  const conversionRate = totalViews > 0
    ? Math.round((totalRequests / totalViews) * 1000) / 10
    : 0;
  const handlePresetChange = (nextPreset: string) => {
    setPreset(nextPreset);
    setCustomStart('');
    setCustomEnd('');
    void fetchAnalytics(nextPreset, '', '');
  };

  const applyCustomRange = () => {
    if (!customStart || !customEnd) {
      setError('Choose both a start date and an end date.');
      return;
    }
    if (customStart > customEnd) {
      setError('The start date must be on or before the end date.');
      return;
    }
    setPreset('custom');
    void fetchAnalytics('custom', customStart, customEnd);
  };

  const chartItems = (metric: 'confirmed_bookings' | 'requests') => {
    const sortedListings = [...(data?.listings || [])].sort((a, b) => b[metric] - a[metric]);
    const comparedListings = sortedListings.length <= 10
      ? sortedListings
      : [...sortedListings.slice(0, 5), ...sortedListings.slice(-5)]
        .sort((a, b) => b[metric] - a[metric]);

    return comparedListings.map(item => ({
      label: `${item.title} (${item.type})`,
      value: item[metric],
    }));
  };

  return (
    <div style={{ display: 'grid', gap: '20px' }}>
      <section style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '16px',
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '16px',
        padding: '20px 24px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ padding: '8px', borderRadius: '10px', background: '#ecfdf5', color: '#0d8a73' }}>
            <BarChart3 size={21} />
          </div>
          <div>
            <h2 style={{ margin: 0, color: '#1e293b', fontSize: '1.2rem', fontWeight: 800 }}>
              Business Analytics
            </h2>
            <p style={{ margin: '3px 0 0', color: '#64748b', fontSize: '0.82rem' }}>
              Compare views, booking requests, and confirmed bookings across your listings.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', background: '#f8fafc', padding: '3px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            {DATE_PRESETS.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => handlePresetChange(option.id)}
                aria-pressed={preset === option.id && !customStart}
                style={{
                  padding: '6px 11px',
                  border: 0,
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  background: preset === option.id && !customStart ? '#0d8a73' : 'transparent',
                  color: preset === option.id && !customStart ? '#ffffff' : '#64748b',
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <input
            type="date"
            aria-label="Analytics start date"
            value={customStart}
            onChange={event => setCustomStart(event.target.value)}
            style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
          />
          <input
            type="date"
            aria-label="Analytics end date"
            value={customEnd}
            onChange={event => setCustomEnd(event.target.value)}
            style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
          />
          <button
            type="button"
            onClick={applyCustomRange}
            style={{ padding: '7px 10px', border: 0, borderRadius: '8px', background: '#334155', color: '#ffffff', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => void fetchAnalytics(preset, customStart, customEnd)}
            disabled={loading}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 11px', border: 0, borderRadius: '8px', background: '#0d8a73', color: '#ffffff', fontSize: '0.78rem', fontWeight: 700, cursor: loading ? 'wait' : 'pointer' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </section>

      {data && (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', width: 'fit-content', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '6px 12px', fontSize: '0.78rem', color: '#166534', fontWeight: 600 }}>
          <Clock size={14} /> Reporting period: <strong>{data.date_range.label} ({data.date_range.start} to {data.date_range.end})</strong>
          {lastUpdated && <span>· Updated {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
        </div>
      )}

      {partialData && (
        <p role="status" style={{ margin: 0, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '10px 12px', fontSize: '0.84rem' }}>
          {error || 'Some business-profile analytics could not be loaded.'} The figures below include the data that was available.
        </p>
      )}

      {error && !partialData && (
        <p role="alert" style={{ margin: 0, color: '#991b1b', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px 14px', fontSize: '0.88rem' }}>
          {error}
        </p>
      )}

      {loading && !data ? (
        <div role="status" className="dashboard-card" style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
          Loading your business analytics...
        </div>
      ) : data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px' }}>
            {[
              { label: 'Listing Views', value: totalViews, icon: <Eye size={17} />, color: '#0d8a73' },
              { label: 'Booking Requests', value: totalRequests, icon: <CalendarCheck size={17} />, color: '#7c3aed' },
              { label: 'Confirmed Bookings', value: totalConfirmed, icon: <CheckCircle2 size={17} />, color: '#16a34a' },
              { label: 'Request Conversion', value: `${conversionRate}%`, icon: <BarChart3 size={17} />, color: '#d97706' },
            ].map(metric => (
              <div key={metric.label} style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#64748b', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase' }}>
                  {metric.label}
                  <span style={{ display: 'inline-flex', padding: '6px', borderRadius: '8px', background: '#f8fafc', color: metric.color }}>{metric.icon}</span>
                </div>
                <div style={{ marginTop: '8px', color: '#0f172a', fontSize: '1.65rem', fontWeight: 800 }}>
                  {typeof metric.value === 'number' ? metric.value.toLocaleString() : metric.value}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: '20px' }}>
            <section className="dashboard-card" style={{ padding: '22px' }}>
              <h3 style={{ margin: '0 0 6px', color: '#1e293b', fontSize: '1rem', fontWeight: 800 }}>
                Confirmed Bookings by Listing
              </h3>
              <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: '0.78rem' }}>
                Highest-booked listings appear first; the least-booked listings are included for comparison.
              </p>
              <HorizontalBarChart
                items={chartItems('confirmed_bookings')}
                color="#0d8a73"
                emptyMessage="Your listings will appear here when available."
              />
            </section>

            <section className="dashboard-card" style={{ padding: '22px' }}>
              <h3 style={{ margin: '0 0 6px', color: '#1e293b', fontSize: '1rem', fontWeight: 800 }}>
                Booking Requests by Listing
              </h3>
              <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: '0.78rem' }}>
                Compare customer demand for venues and services during this period.
              </p>
              <HorizontalBarChart
                items={chartItems('requests')}
                color="#7c3aed"
                emptyMessage="Your listings will appear here when available."
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
};
