import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Layers3,
  MessageSquareText,
  RefreshCw,
  Star,
  Wallet,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { ApiService } from '../../services/api';
import type { Venue } from '../../types';
import type {
  ProviderReportCategory,
  ProviderReportChartEntry,
  ProviderReportPeriod,
  ProviderReportResponse,
} from '../../types/providerReports';
import './provider-reports.css';

type ReportFilters = {
  period: ProviderReportPeriod;
  date: string;
  month: string;
  year: string;
  start_date: string;
  end_date: string;
  listing_id: string;
  listing_category: string;
  status: string;
  payment_status: string;
  payout_status: string;
  rating: string;
  cancellation_type: string;
  listing_type: string;
  approval_status: string;
};

const getNairobiDateParts = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
};

const nairobiDate = getNairobiDateParts();

const INITIAL_FILTERS: ReportFilters = {
  period: 'monthly',
  date: `${nairobiDate.year}-${nairobiDate.month}-${nairobiDate.day}`,
  month: `${nairobiDate.year}-${nairobiDate.month}`,
  year: nairobiDate.year,
  start_date: '',
  end_date: '',
  listing_id: '',
  listing_category: '',
  status: '',
  payment_status: '',
  payout_status: '',
  rating: '',
  cancellation_type: '',
  listing_type: '',
  approval_status: '',
};

const REPORTS: Array<{ key: ProviderReportCategory; label: string; Icon: LucideIcon }> = [
  { key: 'performance', label: 'Overview', Icon: BarChart3 },
  { key: 'listings', label: 'Listings', Icon: Layers3 },
  { key: 'bookings', label: 'Bookings', Icon: CalendarDays },
  { key: 'earnings', label: 'Earnings', Icon: Wallet },
  { key: 'payouts', label: 'Payouts', Icon: CreditCard },
  { key: 'reviews', label: 'Reviews & ratings', Icon: Star },
  { key: 'cancellations', label: 'Cancellations', Icon: XCircle },
  { key: 'availability', label: 'Availability', Icon: Clock3 },
];

const SUMMARY_ICONS: Record<string, LucideIcon> = {
  total_listings: Building2,
  total_venues: Building2,
  total_services: Layers3,
  pending_bookings: Clock3,
  confirmed_bookings: CheckCircle2,
  completed_bookings: CheckCircle2,
  cancelled_bookings: XCircle,
  provider_net_earnings: Wallet,
  average_rating: Star,
  total_reviews: MessageSquareText,
  customer_payments: CreditCard,
  platform_commission: Wallet,
  actual_payouts: CreditCard,
  outstanding_balance: Clock3,
  total_payouts: CreditCard,
  successful_payouts: CheckCircle2,
  pending_payouts: Clock3,
  failed_payouts: XCircle,
  available_dates: CalendarDays,
  unavailable_dates: XCircle,
  booked_dates: CalendarDays,
};

const buildParams = (
  category: ProviderReportCategory,
  filters: ReportFilters,
  page = 1,
): Record<string, string | number> => {
  const params: Record<string, string | number> = {
    category,
    period: filters.period,
    page,
    page_size: 25,
  };
  if (filters.period === 'daily' || filters.period === 'weekly') {
    params.date = filters.date;
  } else if (filters.period === 'monthly') {
    params.month = filters.month;
  } else if (filters.period === 'yearly') {
    params.year = filters.year;
  } else {
    params.start_date = filters.start_date;
    params.end_date = filters.end_date;
  }
  if (filters.listing_id) params.listing_id = filters.listing_id;
  if (filters.listing_category) params.listing_category = filters.listing_category;

  if (category === 'performance' || category === 'bookings') {
    if (filters.status) params.status = filters.status;
  } else if (category === 'listings') {
    if (filters.listing_type) params.listing_type = filters.listing_type;
    if (filters.approval_status) params.approval_status = filters.approval_status;
  } else if (category === 'earnings') {
    if (filters.payment_status) params.payment_status = filters.payment_status;
  } else if (category === 'payouts') {
    if (filters.payout_status) params.payout_status = filters.payout_status;
  } else if (category === 'reviews') {
    if (filters.rating) params.rating = filters.rating;
  } else if (category === 'cancellations' && filters.cancellation_type) {
    params.cancellation_type = filters.cancellation_type;
  }
  return params;
};

const displayValue = (value: string | number, format?: string): string => {
  if (format === 'currency') return `KES ${value}`;
  if (format === 'rating') return `${value} / 5`;
  return String(value ?? '—');
};

const numericValue = (value: string | number | undefined): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function ReportChart({
  title,
  rows,
  valueKey,
  valueLabel,
  currency = false,
}: {
  title: string;
  rows: ProviderReportChartEntry[];
  valueKey: string;
  valueLabel: string;
  currency?: boolean;
}) {
  const max = Math.max(1, ...rows.map(row => numericValue(row[valueKey])));
  return (
    <article className="provider-reports__chart-card">
      <h3>{title}</h3>
      {rows.length ? (
        <div className="provider-reports__bars" role="img" aria-label={`${title} chart`}>
          {rows.map((row, index) => {
            const value = numericValue(row[valueKey]);
            const label = String(row.period ?? row.listing ?? row.rating ?? index + 1);
            return (
              <div className="provider-reports__bar-item" key={`${label}-${index}`} title={`${label}: ${currency ? `KES ${value.toFixed(2)}` : value}`}>
                <span className="provider-reports__bar-value">
                  {currency ? `KES ${value.toLocaleString('en-KE', { maximumFractionDigits: 0 })}` : value}
                </span>
                <span className="provider-reports__bar-track">
                  <span
                    className="provider-reports__bar-fill"
                    style={{ height: `${Math.max(3, (value / max) * 100)}%` }}
                  />
                </span>
                <span className="provider-reports__bar-label">{label}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="provider-reports__chart-empty">No data for this period.</p>
      )}
      <span className="provider-reports__sr-only">{valueLabel}</span>
    </article>
  );
}

export function ProviderReportsPage({ listings }: { listings: Venue[] }) {
  const [category, setCategory] = useState<ProviderReportCategory>('performance');
  const [draftFilters, setDraftFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [filters, setFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<ProviderReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'csv' | 'pdf' | null>(null);
  const [error, setError] = useState('');

  const params = useMemo(
    () => buildParams(category, filters, page),
    [category, filters, page],
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setReport(await ApiService.getProviderReport(params));
    } catch (loadError) {
      setReport(null);
      setError(loadError instanceof Error ? loadError.message : 'Could not load this report.');
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const setDraft = (key: keyof ReportFilters, value: string) => {
    setDraftFilters(current => ({ ...current, [key]: value }));
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draftFilters });
  };

  const changeCategory = (nextCategory: ProviderReportCategory) => {
    setCategory(nextCategory);
    setPage(1);
    setDraftFilters(current => ({
      ...current,
      status: '',
      payment_status: '',
      payout_status: '',
      rating: '',
      cancellation_type: '',
      listing_type: '',
      approval_status: '',
    }));
    setFilters(current => ({
      ...current,
      status: '',
      payment_status: '',
      payout_status: '',
      rating: '',
      cancellation_type: '',
      listing_type: '',
      approval_status: '',
    }));
  };

  const downloadReport = async (format: 'csv' | 'pdf') => {
    setDownloading(format);
    setError('');
    try {
      await ApiService.downloadProviderReport(buildParams(category, filters), format);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : `Could not download the ${format.toUpperCase()} report.`);
    } finally {
      setDownloading(null);
    }
  };

  const categories = useMemo(() => {
    const categoryMap = new Map<string, string>();
    listings.forEach(listing => {
      if (listing.category) {
        categoryMap.set(listing.category, listing.category_display || listing.category);
      }
    });
    return [...categoryMap.entries()].sort((first, second) => first[1].localeCompare(second[1]));
  }, [listings]);

  const specialStatusFilter = () => {
    if (category === 'performance' || category === 'bookings') {
      return (
        <label>
          Booking status
          <select value={draftFilters.status} onChange={event => setDraft('status', event.target.value)}>
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Confirmed</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </label>
      );
    }
    if (category === 'listings') {
      return (
        <>
          <label>
            Listing type
            <select value={draftFilters.listing_type} onChange={event => setDraft('listing_type', event.target.value)}>
              <option value="">All types</option>
              <option value="VENUE">Venue</option>
              <option value="SERVICE">Service</option>
            </select>
          </label>
          <label>
            Approval status
            <select value={draftFilters.approval_status} onChange={event => setDraft('approval_status', event.target.value)}>
              <option value="">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </label>
        </>
      );
    }
    if (category === 'earnings') {
      return (
        <label>
          Payment status
          <select value={draftFilters.payment_status} onChange={event => setDraft('payment_status', event.target.value)}>
            <option value="">All statuses</option>
            <option value="SUCCESS">Successful</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </label>
      );
    }
    if (category === 'payouts') {
      return (
        <label>
          Payout status
          <select value={draftFilters.payout_status} onChange={event => setDraft('payout_status', event.target.value)}>
            <option value="">All statuses</option>
            <option value="PAID">Successful</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
          </select>
        </label>
      );
    }
    if (category === 'reviews') {
      return (
        <label>
          Rating
          <select value={draftFilters.rating} onChange={event => setDraft('rating', event.target.value)}>
            <option value="">All ratings</option>
            {[5, 4, 3, 2, 1].map(rating => <option key={rating} value={rating}>{rating} stars</option>)}
          </select>
        </label>
      );
    }
    if (category === 'cancellations') {
      return (
        <label>
          Cancelled by
          <select value={draftFilters.cancellation_type} onChange={event => setDraft('cancellation_type', event.target.value)}>
            <option value="">All cancellation types</option>
            <option value="CUSTOMER">Customer</option>
            <option value="PROVIDER">Provider</option>
            <option value="ADMIN">Administrator</option>
            <option value="SYSTEM">System</option>
          </select>
        </label>
      );
    }
    return null;
  };

  const summaryItems = report?.summary || [];
  const paymentBreakdownKeys = ['pending_payments', 'pending_payment_amount', 'failed_payments', 'failed_payment_amount'];
  const cardItems = summaryItems.filter(item => (
    item.format !== 'text'
    && !(category === 'earnings' && paymentBreakdownKeys.includes(item.key))
  ));
  const noteItems = summaryItems.filter(item => item.format === 'text');
  const chartData = report?.charts || {};

  return (
    <section className="provider-reports">
      <header className="provider-reports__header">
        <div>
          <span className="provider-reports__eyebrow">BUSINESS REPORTING</span>
          <h2>Performance at a glance</h2>
          <p>Track bookings, earnings, payouts and customer feedback from your real business records.</p>
        </div>
        <button
          className="provider-reports__refresh"
          type="button"
          onClick={() => void loadReport()}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? 'provider-reports__spin' : ''} />
          Refresh
        </button>
      </header>

      <nav className="provider-reports__tabs" aria-label="Provider report categories">
        {REPORTS.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            className={category === key ? 'is-active' : ''}
            onClick={() => changeCategory(key)}
            aria-current={category === key ? 'page' : undefined}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </nav>

      <form className="provider-reports__filters" onSubmit={applyFilters}>
        <label>
          Reporting period
          <select
            value={draftFilters.period}
            onChange={event => setDraft('period', event.target.value as ProviderReportPeriod)}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly (Mon–Sun)</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
            <option value="custom">Custom range</option>
          </select>
        </label>

        {(draftFilters.period === 'daily' || draftFilters.period === 'weekly') && (
          <label>
            {draftFilters.period === 'weekly' ? 'Choose a week' : 'Date'}
            <input
              type="date"
              value={draftFilters.date}
              onChange={event => setDraft('date', event.target.value)}
              required
            />
          </label>
        )}
        {draftFilters.period === 'monthly' && (
          <label>
            Month
            <input
              type="month"
              value={draftFilters.month}
              onChange={event => setDraft('month', event.target.value)}
              required
            />
          </label>
        )}
        {draftFilters.period === 'yearly' && (
          <label>
            Year
            <input
              type="number"
              min="1"
              max="9998"
              value={draftFilters.year}
              onChange={event => setDraft('year', event.target.value)}
              required
            />
          </label>
        )}
        {draftFilters.period === 'custom' && (
          <>
            <label>
              Start date
              <input
                type="date"
                value={draftFilters.start_date}
                onChange={event => setDraft('start_date', event.target.value)}
                required
              />
            </label>
            <label>
              End date
              <input
                type="date"
                value={draftFilters.end_date}
                onChange={event => setDraft('end_date', event.target.value)}
                required
              />
            </label>
          </>
        )}

        <label>
          Listing
          <select value={draftFilters.listing_id} onChange={event => setDraft('listing_id', event.target.value)}>
            <option value="">All listings</option>
            {listings.map(listing => (
              <option key={listing.id} value={listing.id}>{listing.title}</option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select value={draftFilters.listing_category} onChange={event => setDraft('listing_category', event.target.value)}>
            <option value="">All categories</option>
            {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {specialStatusFilter()}
        <button className="provider-reports__apply" type="submit">Apply filters</button>
      </form>

      {error && <div className="provider-reports__error" role="alert">{error}</div>}

      {loading && !report ? (
        <div className="provider-reports__loading"><RefreshCw size={18} className="provider-reports__spin" /> Loading report…</div>
      ) : report ? (
        <>
          <div className="provider-reports__period-row">
            <div>
              <h3>{report.title}</h3>
              <p>{report.period.label} · {report.period.timezone}</p>
            </div>
            <div className="provider-reports__downloads">
              <button type="button" onClick={() => void downloadReport('csv')} disabled={downloading !== null}>
                <FileSpreadsheet size={16} />
                {downloading === 'csv' ? 'Preparing…' : 'Download CSV'}
              </button>
              <button type="button" onClick={() => void downloadReport('pdf')} disabled={downloading !== null}>
                <FileText size={16} />
                {downloading === 'pdf' ? 'Preparing…' : 'Download PDF'}
              </button>
            </div>
          </div>

          <div className="provider-reports__summary-grid">
            {cardItems.map((item, index) => {
              const Icon = SUMMARY_ICONS[item.key] || BarChart3;
              return (
                <article className="provider-reports__summary-card" key={item.key}>
                  <span className={`provider-reports__summary-icon provider-reports__summary-icon--${index % 4}`}>
                    <Icon size={18} />
                  </span>
                  <span className="provider-reports__summary-label">{item.label}</span>
                  <strong>{displayValue(item.value, item.format)}</strong>
                </article>
              );
            })}
          </div>

          {category === 'earnings' && (
            <section className="provider-reports__breakdown">
              <div>
                <span className="provider-reports__section-kicker">PAYMENT STATUS BREAKDOWN</span>
                <h3>Payments not counted as earnings</h3>
              </div>
              <div className="provider-reports__breakdown-items">
                {summaryItems
                  .filter(item => ['pending_payments', 'pending_payment_amount', 'failed_payments', 'failed_payment_amount'].includes(item.key))
                  .map(item => (
                    <div key={item.key}><span>{item.label}</span><strong>{displayValue(item.value, item.format)}</strong></div>
                  ))}
              </div>
            </section>
          )}

          {category === 'performance' && (
            <div className="provider-reports__charts">
              <ReportChart title="Booking performance" rows={chartData.booking_performance || []} valueKey="bookings" valueLabel="Bookings" />
              <ReportChart title="Provider net earnings" rows={chartData.earnings_performance || []} valueKey="provider_net" valueLabel="KES" currency />
            </div>
          )}
          {category === 'earnings' && (
            <div className="provider-reports__charts">
              <ReportChart title="Net earnings by month in selected period" rows={chartData.monthly_earnings || []} valueKey="provider_net" valueLabel="KES" currency />
              <ReportChart title="Net earnings by year in selected period" rows={chartData.yearly_earnings || []} valueKey="provider_net" valueLabel="KES" currency />
              <ReportChart title="Net earnings by listing" rows={chartData.earnings_by_listing || []} valueKey="provider_net" valueLabel="KES" currency />
            </div>
          )}
          {category === 'listings' && (
            <div className="provider-reports__charts">
              <ReportChart title="Listing views" rows={chartData.listing_performance || []} valueKey="views" valueLabel="Recorded listing views" />
              <ReportChart title="Bookings by listing" rows={chartData.listing_performance || []} valueKey="total_bookings" valueLabel="Bookings" />
            </div>
          )}
          {category === 'reviews' && (
            <div className="provider-reports__charts provider-reports__charts--single">
              <ReportChart title="Rating distribution" rows={chartData.rating_distribution || []} valueKey="reviews" valueLabel="Reviews" />
            </div>
          )}

          {noteItems.length > 0 && (
            <aside className="provider-reports__notes">
              {noteItems.map(item => <p key={item.key}><strong>{item.label}:</strong> {item.value}</p>)}
            </aside>
          )}
          {report.notes.map(note => <p className="provider-reports__note" key={note}>{note}</p>)}

          <section className="provider-reports__table-card">
            <div className="provider-reports__table-heading">
              <div>
                <span className="provider-reports__section-kicker">REPORT DETAILS</span>
                <h3>{category === 'payouts' ? 'Payout history' : report.title}</h3>
                <p>{report.pagination.total_records} records · page {report.pagination.page} of {report.pagination.total_pages}</p>
              </div>
              <div className="provider-reports__table-downloads">
                <button type="button" onClick={() => void downloadReport('csv')} disabled={downloading !== null}>
                  <FileSpreadsheet size={15} /> CSV
                </button>
                <button type="button" onClick={() => void downloadReport('pdf')} disabled={downloading !== null}>
                  <FileText size={15} /> PDF
                </button>
              </div>
            </div>

            {loading ? (
              <div className="provider-reports__loading provider-reports__loading--inline">
                <RefreshCw size={16} className="provider-reports__spin" /> Updating results…
              </div>
            ) : report.results.length ? (
              <div className="provider-reports__table-wrap">
                <table>
                  <thead><tr>{report.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead>
                  <tbody>
                    {report.results.map((row, rowIndex) => (
                      <tr key={String(row.id ?? row.booking_reference ?? row.transaction_reference ?? row.payout_reference ?? row.date ?? rowIndex)}>
                        {report.columns.map(column => (
                          <td key={column.key}>
                            {column.format === 'currency'
                              ? `KES ${row[column.key] ?? '0.00'}`
                              : column.format === 'rating'
                                ? `${row[column.key] ?? '—'} / 5`
                                : String(row[column.key] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="provider-reports__empty">
                <BarChart3 size={22} />
                <strong>No records found</strong>
                <span>Try a broader reporting period or clear one of the filters.</span>
              </div>
            )}

            <div className="provider-reports__pagination">
              <button
                type="button"
                onClick={() => setPage(current => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
              >
                <ChevronLeft size={16} /> Previous
              </button>
              <span>Page {report.pagination.page} of {report.pagination.total_pages}</span>
              <button
                type="button"
                onClick={() => setPage(current => Math.min(report.pagination.total_pages, current + 1))}
                disabled={page >= report.pagination.total_pages || loading}
              >
                Next <ChevronRight size={16} />
              </button>
            </div>
          </section>
        </>
      ) : !error ? (
        <div className="provider-reports__empty">
          <BarChart3 size={22} />
          <strong>No report data</strong>
          <span>Reports will appear here when you have business activity.</span>
        </div>
      ) : null}
    </section>
  );
}
