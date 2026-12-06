import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  RefreshCw,
  Search,
} from 'lucide-react';
import { ApiService } from '../../services/api';
import type {
  AdminReportCategory,
  AdminReportColumn,
  AdminReportPeriod,
  AdminReportResponse,
} from '../../types/adminReports';
import './admin-reports.css';

const REPORT_CATEGORIES: { key: AdminReportCategory; label: string }[] = [
  { key: 'users', label: 'User Registrations' },
  { key: 'bookings', label: 'Bookings' },
  { key: 'listings', label: 'Listings' },
  { key: 'financial', label: 'Financial' },
  { key: 'providers', label: 'Providers' },
  { key: 'reviews', label: 'Reviews & Ratings' },
  { key: 'fraud', label: 'Fraud & Security' },
];

const REPORT_PERIODS: { key: AdminReportPeriod; label: string }[] = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
  { key: 'custom', label: 'Custom Date Range' },
];

const FILTER_KEYS: Record<AdminReportCategory, string[]> = {
  users: ['role', 'account_status', 'search'],
  bookings: ['status', 'customer', 'provider', 'service_category', 'event_date_start', 'event_date_end'],
  listings: ['listing_type', 'listing_category', 'provider', 'approval_status'],
  financial: ['status', 'customer', 'provider'],
  providers: ['provider_type', 'verification_status', 'search'],
  reviews: ['rating', 'customer', 'provider'],
  fraud: ['risk_level', 'status', 'detection_method'],
};

const REPORT_FILTERS: Record<AdminReportCategory, {
  key: string;
  label: string;
  options?: { value: string; label: string }[];
  type?: 'date' | 'text';
  placeholder?: string;
}[]> = {
  users: [
    { key: 'role', label: 'Account role', options: [
      { value: 'CUSTOMER', label: 'Customer' },
      { value: 'PROVIDER', label: 'Business Provider' },
      { value: 'VENDOR', label: 'Vendor' },
      { value: 'VENUE_OWNER', label: 'Venue Owner' },
      { value: 'ADMIN', label: 'Administrator' },
    ] },
    { key: 'account_status', label: 'Account status', options: [
      { value: 'ACTIVE', label: 'Active' },
      { value: 'INACTIVE', label: 'Inactive' },
    ] },
    { key: 'search', label: 'User search', type: 'text', placeholder: 'Name, email or username' },
  ],
  bookings: [
    { key: 'status', label: 'Booking status', options: [
      { value: 'PENDING', label: 'Pending' },
      { value: 'APPROVED', label: 'Confirmed' },
      { value: 'COMPLETED', label: 'Completed' },
      { value: 'CANCELLED', label: 'Cancelled' },
      { value: 'REJECTED', label: 'Rejected' },
    ] },
    { key: 'customer', label: 'Customer', type: 'text', placeholder: 'Customer name or email' },
    { key: 'provider', label: 'Provider', type: 'text', placeholder: 'Provider name or ID' },
    { key: 'service_category', label: 'Service category', type: 'text', placeholder: 'e.g. Catering' },
    { key: 'event_date_start', label: 'Event date from', type: 'date' },
    { key: 'event_date_end', label: 'Event date to', type: 'date' },
  ],
  listings: [
    { key: 'listing_type', label: 'Listing type', options: [
      { value: 'VENUE', label: 'Venue' },
      { value: 'SERVICE', label: 'Service' },
    ] },
    { key: 'listing_category', label: 'Category', type: 'text', placeholder: 'Listing category' },
    { key: 'provider', label: 'Provider', type: 'text', placeholder: 'Provider name or ID' },
    { key: 'approval_status', label: 'Approval status', options: [
      { value: 'APPROVED', label: 'Approved' },
      { value: 'PENDING', label: 'Pending' },
      { value: 'REJECTED', label: 'Rejected' },
    ] },
  ],
  financial: [
    { key: 'status', label: 'Payment status', options: [
      { value: 'SUCCESS', label: 'Successful' },
      { value: 'PENDING', label: 'Pending' },
      { value: 'FAILED', label: 'Failed' },
      { value: 'CANCELLED', label: 'Cancelled' },
    ] },
    { key: 'customer', label: 'Customer', type: 'text', placeholder: 'Customer name or email' },
    { key: 'provider', label: 'Provider', type: 'text', placeholder: 'Provider name or ID' },
  ],
  providers: [
    { key: 'provider_type', label: 'Provider type', options: [
      { value: 'VENDOR', label: 'Vendor' },
      { value: 'VENUE_OWNER', label: 'Venue Owner' },
    ] },
    { key: 'verification_status', label: 'Verification status', options: [
      { value: 'PENDING', label: 'Pending' },
      { value: 'APPROVED', label: 'Approved' },
      { value: 'REJECTED', label: 'Rejected' },
    ] },
    { key: 'search', label: 'Provider search', type: 'text', placeholder: 'Provider name or email' },
  ],
  reviews: [
    { key: 'rating', label: 'Rating', options: [1, 2, 3, 4, 5].map(value => ({
      value: String(value),
      label: `${value} star${value === 1 ? '' : 's'}`,
    })) },
    { key: 'customer', label: 'Customer', type: 'text', placeholder: 'Customer name or email' },
    { key: 'provider', label: 'Provider', type: 'text', placeholder: 'Provider name or ID' },
  ],
  fraud: [
    { key: 'risk_level', label: 'Risk level', options: [
      { value: 'HIGH', label: 'High' },
      { value: 'MEDIUM', label: 'Medium' },
      { value: 'LOW', label: 'Low' },
    ] },
    { key: 'status', label: 'Investigation status', options: [
      { value: 'PENDING_REVIEW', label: 'Pending review' },
      { value: 'INVESTIGATING', label: 'Investigating' },
      { value: 'RESOLVED', label: 'Resolved' },
      { value: 'DISMISSED', label: 'Dismissed' },
    ] },
    { key: 'detection_method', label: 'Detection method', options: [
      { value: 'RULE_BASED', label: 'Rule-based' },
      { value: 'ISOLATION_FOREST', label: 'Machine learning' },
      { value: 'HYBRID', label: 'Hybrid' },
    ] },
  ],
};

const nairobiDate = (): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find(item => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const formatMetric = (value: string | number, format: string): string => {
  if (format === 'text') return String(value);
  if (format === 'currency') {
    const amount = Number(value);
    return Number.isFinite(amount)
      ? `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : String(value);
  }
  if (format === 'rating') return `${Number(value).toFixed(2)} / 5`;
  return Number(value).toLocaleString('en-KE');
};

const formatCell = (value: string | number | undefined, column: AdminReportColumn): string => {
  if (value === undefined || value === null || value === '') return '—';
  if (column.format === 'currency') return formatMetric(value, 'currency');
  if (column.format === 'rating') return `${value} / 5`;
  return String(value);
};

export const AdminReportsPage: React.FC = () => {
  const today = useMemo(() => nairobiDate(), []);
  const [category, setCategory] = useState<AdminReportCategory>('users');
  const [period, setPeriod] = useState<AdminReportPeriod>('monthly');
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(today.slice(0, 4));
  const [customStartDate, setCustomStartDate] = useState(today);
  const [customEndDate, setCustomEndDate] = useState(today);
  const [draftFilters, setDraftFilters] = useState<Record<string, string>>({});
  const [appliedFilters, setAppliedFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loadResult, setLoadResult] = useState<{
    key: string;
    report?: AdminReportResponse;
    error?: string;
  } | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState<'csv' | 'pdf' | null>(null);

  const canGenerate = period !== 'custom'
    || Boolean(customStartDate && customEndDate && customStartDate <= customEndDate);

  const requestParams = useMemo(() => {
    const params: Record<string, string | number> = {
      category,
      period,
      page,
      page_size: 25,
    };
    if (period === 'daily' || period === 'weekly') params.date = selectedDate;
    if (period === 'monthly') params.month = selectedMonth;
    if (period === 'yearly') params.year = selectedYear;
    if (period === 'custom') {
      params.start_date = customStartDate;
      params.end_date = customEndDate;
    }
    FILTER_KEYS[category].forEach(key => {
      const value = appliedFilters[key]?.trim();
      if (value) params[key] = value;
    });
    return params;
  }, [
    category,
    period,
    page,
    selectedDate,
    selectedMonth,
    selectedYear,
    customStartDate,
    customEndDate,
    appliedFilters,
  ]);

  const requestKey = useMemo(
    () => JSON.stringify([requestParams, refreshVersion]),
    [requestParams, refreshVersion],
  );
  const currentResult = loadResult?.key === requestKey ? loadResult : null;
  const report = currentResult?.report || null;
  const error = currentResult?.error || downloadError;
  const loading = canGenerate && !currentResult;

  useEffect(() => {
    if (!canGenerate) return;

    let active = true;
    ApiService.getAdminReport(requestParams)
      .then(data => {
        if (active) setLoadResult({ key: requestKey, report: data });
      })
      .catch(reason => {
        if (active) {
          setLoadResult({
            key: requestKey,
            error: reason instanceof Error ? reason.message : 'Failed to load report.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [requestParams, requestKey, canGenerate]);

  const updateDraftFilter = (key: string, value: string) => {
    setDraftFilters(previous => ({ ...previous, [key]: value }));
  };

  const changeCategory = (nextCategory: AdminReportCategory) => {
    setCategory(nextCategory);
    setDraftFilters({});
    setAppliedFilters({});
    setPage(1);
  };

  const generateReport = (event: React.FormEvent) => {
    event.preventDefault();
    setAppliedFilters(Object.fromEntries(
      Object.entries(draftFilters).filter(([key, value]) => FILTER_KEYS[category].includes(key) && value.trim())
    ));
    setPage(1);
    setRefreshVersion(version => version + 1);
  };

  const downloadReport = async (format: 'csv' | 'pdf') => {
    setDownloading(format);
    setDownloadError('');
    try {
      await ApiService.downloadAdminReport(requestParams, format);
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : `Failed to download ${format.toUpperCase()} report.`);
    } finally {
      setDownloading(null);
    }
  };

  const categoryFilters = REPORT_FILTERS[category];

  return (
    <section className="admin-reports-page" aria-labelledby="admin-reports-title">
      <header className="admin-reports-header">
        <div>
          <span className="admin-reports-eyebrow"><FileText size={15} /> ADMIN REPORTS CENTRE</span>
          <h1 id="admin-reports-title">Reports</h1>
          <p>Generate, review and download detailed reports from LOCYFY platform records.</p>
        </div>
        <div className="admin-reports-header-mark" aria-hidden="true"><FileText size={32} /></div>
      </header>

      <nav className="admin-report-categories" aria-label="Report categories" role="tablist">
        {REPORT_CATEGORIES.map(item => (
          <button
            type="button"
            role="tab"
            key={item.key}
            aria-selected={category === item.key}
            className={category === item.key ? 'active' : ''}
            onClick={() => changeCategory(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <form className="admin-report-controls" onSubmit={generateReport}>
        <div className="admin-report-controls-heading">
          <div className="admin-report-section-icon"><CalendarDays size={19} /></div>
          <div>
            <h2>Report period</h2>
            <p>Choose the reporting window. Weeks run Monday to Sunday in Africa/Nairobi time.</p>
          </div>
        </div>

        <div className="admin-report-period-fields">
          <label>
            <span>Period</span>
            <select
              value={period}
              onChange={event => {
                setPeriod(event.target.value as AdminReportPeriod);
                setPage(1);
              }}
            >
              {REPORT_PERIODS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </label>

          {(period === 'daily' || period === 'weekly') && (
            <label>
              <span>{period === 'daily' ? 'Calendar day' : 'Any date in the week'}</span>
              <input type="date" value={selectedDate} onChange={event => setSelectedDate(event.target.value)} />
            </label>
          )}

          {period === 'monthly' && (
            <label>
              <span>Month</span>
              <input type="month" value={selectedMonth} onChange={event => setSelectedMonth(event.target.value)} />
            </label>
          )}

          {period === 'yearly' && (
            <label>
              <span>Year</span>
              <input
                type="number"
                min="1"
                max="9998"
                value={selectedYear}
                onChange={event => setSelectedYear(event.target.value)}
              />
            </label>
          )}

          {period === 'custom' && (
            <>
              <label>
                <span>Start date</span>
                <input type="date" value={customStartDate} onChange={event => setCustomStartDate(event.target.value)} />
              </label>
              <label>
                <span>End date</span>
                <input type="date" value={customEndDate} onChange={event => setCustomEndDate(event.target.value)} />
              </label>
            </>
          )}
        </div>

        <div className="admin-report-filter-heading">
          <Search size={16} /> Filters for {REPORT_CATEGORIES.find(item => item.key === category)?.label}
        </div>
        <div className="admin-report-filter-fields">
          {categoryFilters.map(filter => (
            <label key={filter.key}>
              <span>{filter.label}</span>
              {filter.options ? (
                <select
                  value={draftFilters[filter.key] || ''}
                  onChange={event => updateDraftFilter(filter.key, event.target.value)}
                >
                  <option value="">All</option>
                  {filter.options.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={filter.type || 'text'}
                  placeholder={filter.placeholder}
                  value={draftFilters[filter.key] || ''}
                  onChange={event => updateDraftFilter(filter.key, event.target.value)}
                />
              )}
            </label>
          ))}
        </div>

        {!canGenerate && (
          <p className="admin-report-validation" role="alert">End date must be on or after the start date.</p>
        )}

        <div className="admin-report-control-actions">
          <span>All reporting dates use Africa/Nairobi timezone.</span>
          <button type="submit" className="admin-report-generate" disabled={!canGenerate || loading}>
            <RefreshCw size={16} className={loading ? 'spinning' : ''} />
            Generate Report
          </button>
        </div>
      </form>

      {error && (
        <div className="admin-report-error" role="alert">
          <AlertCircle size={18} /> {error}
        </div>
      )}

      {!report && loading && (
        <section className="admin-report-results" aria-live="polite">
          <div className="admin-report-state"><RefreshCw size={19} className="spinning" /> Loading report data…</div>
        </section>
      )}

      {report && (
        <>
          <section className="admin-report-results" aria-live="polite">
            <div className="admin-report-results-heading">
              <div>
                <h2>{report.title}</h2>
                <p>{report.period.label} <span>·</span> {report.period.timezone}</p>
              </div>
              <div className="admin-report-downloads">
                <button type="button" onClick={() => void downloadReport('csv')} disabled={Boolean(downloading)}>
                  <Download size={16} /> {downloading === 'csv' ? 'Preparing CSV…' : 'Download CSV'}
                </button>
                <button type="button" onClick={() => void downloadReport('pdf')} disabled={Boolean(downloading)}>
                  <Download size={16} /> {downloading === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
                </button>
              </div>
            </div>

            <div className="admin-report-summary-grid">
              {report.summary.map(metric => (
                <article className="admin-report-summary-card" key={metric.key}>
                  <span>{metric.label}</span>
                  <strong>{formatMetric(metric.value, metric.format)}</strong>
                </article>
              ))}
            </div>

            {report.trends && report.trends.length > 0 && (
              <section className="admin-report-trends">
                <h3>Provider registrations by date</h3>
                <div className="admin-report-trend-list">
                  {report.trends.map(item => (
                    <div key={item.date}><span>{item.date}</span><strong>{item.registrations.toLocaleString()}</strong></div>
                  ))}
                </div>
              </section>
            )}

            <div className="admin-report-table-heading">
              <h3>Detailed records</h3>
              <span>{report.pagination.total_records.toLocaleString()} records</span>
            </div>
            {loading ? (
              <div className="admin-report-state"><RefreshCw size={19} className="spinning" /> Loading report data…</div>
            ) : report.results.length === 0 ? (
              <div className="admin-report-state">
                <FileText size={24} />
                <span>No records found for the selected reporting period.</span>
              </div>
            ) : (
              <>
                <div className="admin-report-table-scroll">
                  <table className="admin-report-table">
                    <thead>
                      <tr>{report.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr>
                    </thead>
                    <tbody>
                      {report.results.map((row, rowIndex) => (
                        <tr key={`${String(row.id || row.transaction_reference || row.booking_reference || rowIndex)}-${rowIndex}`}>
                          {report.columns.map(column => (
                            <td key={column.key} className={column.format === 'currency' ? 'currency-cell' : ''}>
                              {formatCell(row[column.key], column)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="admin-report-pagination">
                  <span>
                    Page {report.pagination.page} of {report.pagination.total_pages}
                    {' · '}{report.pagination.total_records.toLocaleString()} records
                  </span>
                  <div>
                    <button
                      type="button"
                      aria-label="Previous page"
                      onClick={() => setPage(current => Math.max(1, current - 1))}
                      disabled={page <= 1 || loading}
                    >
                      <ChevronLeft size={17} /> Previous
                    </button>
                    <button
                      type="button"
                      aria-label="Next page"
                      onClick={() => setPage(current => current + 1)}
                      disabled={page >= report.pagination.total_pages || loading}
                    >
                      Next <ChevronRight size={17} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </section>
  );
};
