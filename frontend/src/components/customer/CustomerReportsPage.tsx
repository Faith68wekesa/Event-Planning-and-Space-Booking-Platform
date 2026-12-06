import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageSquareText,
  RefreshCw,
  Search,
  Star,
  Wallet,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { ApiService } from '../../services/api';
import type {
  CustomerReportCategory,
  CustomerReportPeriod,
  CustomerReportResponse,
} from '../../types/customerReports';
import './customer-reports.css';

type ReportFilters = {
  period: CustomerReportPeriod;
  date: string;
  month: string;
  year: string;
  start_date: string;
  end_date: string;
  listing_category: string;
  status: string;
  payment_method: string;
  rating: string;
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
  listing_category: '',
  status: '',
  payment_method: '',
  rating: '',
};

const REPORTS: Array<{ key: CustomerReportCategory; label: string; Icon: LucideIcon }> = [
  { key: 'bookings', label: 'Bookings', Icon: CalendarDays },
  { key: 'spending', label: 'Spending', Icon: BarChart3 },
  { key: 'payments', label: 'Payments', Icon: CreditCard },
  { key: 'reviews', label: 'Reviews & ratings', Icon: Star },
  { key: 'cancellations', label: 'Cancellations', Icon: XCircle },
];

const SUMMARY_ICONS: Record<string, LucideIcon> = {
  total_bookings: CalendarDays,
  confirmed_bookings: CheckCircle2,
  pending_bookings: Clock3,
  completed_bookings: CheckCircle2,
  cancelled_bookings: XCircle,
  rejected_bookings: XCircle,
  lifetime_total_paid: Wallet,
  total_paid: CircleDollarSign,
  successful_transactions: CreditCard,
  total_transactions: CreditCard,
  successful_payments: CheckCircle2,
  successful_amount: CircleDollarSign,
  pending_payments: Clock3,
  failed_payments: XCircle,
  cancelled_payments: XCircle,
  total_reviews: MessageSquareText,
  average_rating: Star,
  original_booking_amount: Wallet,
};

const PAYMENT_MAIN_KEYS = [
  'total_transactions',
  'successful_payments',
  'successful_amount',
  'pending_payments',
];

const PAYMENT_BREAKDOWN_KEYS = [
  'failed_payments',
  'cancelled_payments',
  'refund_tracking',
];

const PAYMENT_CARD_LABELS: Record<string, string> = {
  total_transactions: 'Total transactions',
  successful_payments: 'Successful payments',
  successful_amount: 'Total successfully paid',
  pending_payments: 'Pending payments',
};

const buildParams = (
  filters: ReportFilters,
  page = 1,
  search = '',
): Record<string, string | number> => {
  const params: Record<string, string | number> = {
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
  } else if (filters.period === 'custom') {
    params.start_date = filters.start_date;
    params.end_date = filters.end_date;
  }
  if (filters.listing_category) params.listing_category = filters.listing_category;
  if (filters.status) params.status = filters.status;
  if (filters.payment_method) params.payment_method = filters.payment_method;
  if (filters.rating) params.rating = filters.rating;
  if (search) params.search = search;
  return params;
};

const displayValue = (value: string | number, format?: string): string => {
  if (format === 'currency') return `KES ${value}`;
  if (format === 'rating') return `${value} / 5`;
  return String(value ?? '—');
};

const chartAmount = (value: string): number => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

const statusTone = (status: string): string => {
  const normalized = status.toLowerCase();
  if (normalized.includes('success') || normalized.includes('complete') || normalized.includes('confirm')) {
    return 'success';
  }
  if (normalized.includes('pending')) return 'pending';
  return 'attention';
};

export function CustomerReportsPage() {
  const [category, setCategory] = useState<CustomerReportCategory>('bookings');
  const [draftFilters, setDraftFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [filters, setFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<CustomerReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'csv' | 'pdf' | null>(null);
  const [error, setError] = useState('');
  const [transactionSearchDraft, setTransactionSearchDraft] = useState('');
  const [transactionSearch, setTransactionSearch] = useState('');
  const [selectedTransaction, setSelectedTransaction] = useState<Record<string, string | number> | null>(null);

  const params = useMemo(
    () => buildParams(filters, page, category === 'payments' ? transactionSearch : ''),
    [category, filters, page, transactionSearch],
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await ApiService.getCustomerReport({ ...params, category });
      setReport(result);
    } catch (loadError) {
      setReport(null);
      setError(loadError instanceof Error ? loadError.message : 'Could not load this report.');
    } finally {
      setLoading(false);
    }
  }, [category, params]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    if (category !== 'payments') return undefined;
    const timer = window.setTimeout(() => {
      const nextSearch = transactionSearchDraft.trim();
      if (nextSearch !== transactionSearch) {
        setPage(1);
        setTransactionSearch(nextSearch);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [category, transactionSearch, transactionSearchDraft]);

  const setDraft = (key: keyof ReportFilters, value: string) => {
    setDraftFilters(current => ({ ...current, [key]: value }));
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draftFilters });
  };

  const changeCategory = (nextCategory: CustomerReportCategory) => {
    setCategory(nextCategory);
    setPage(1);
    setTransactionSearchDraft('');
    setTransactionSearch('');
    setSelectedTransaction(null);
    setDraftFilters(current => ({ ...current, status: '', payment_method: '', rating: '' }));
    setFilters(current => ({ ...current, status: '', payment_method: '', rating: '' }));
  };

  const downloadReport = async (format: 'csv' | 'pdf') => {
    setDownloading(format);
    setError('');
    try {
      await ApiService.downloadCustomerReport({
        ...buildParams(filters, 1, category === 'payments' ? transactionSearchDraft.trim() : ''),
        category,
      }, format);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : `Could not download the ${format.toUpperCase()} report.`);
    } finally {
      setDownloading(null);
    }
  };

  const charts = report?.charts;
  const summaryItems = report?.summary || [];
  const mainSummaryItems = category === 'payments'
    ? summaryItems.filter(item => PAYMENT_MAIN_KEYS.includes(item.key))
    : summaryItems.filter(item => item.format !== 'text');
  const paymentBreakdown = category === 'payments'
    ? summaryItems.filter(item => PAYMENT_BREAKDOWN_KEYS.includes(item.key))
    : [];
  const summaryNotes = category === 'payments'
    ? []
    : summaryItems.filter(item => item.format === 'text');
  const maxSpending = Math.max(
    1,
    ...(charts?.monthly_spending || []).map(item => chartAmount(item.amount)),
    ...(charts?.yearly_spending || []).map(item => chartAmount(item.amount)),
    ...(charts?.category_spending || []).map(item => chartAmount(item.amount)),
  );

  return (
    <section className="customer-reports">
      <header className="customer-reports__header">
        <div className="customer-reports__title-block">
          <span className="customer-reports__eyebrow">CUSTOMER DASHBOARD</span>
          <h1>My Reports</h1>
          <p>Understand your bookings and spending with clear, up-to-date reports.</p>
        </div>
        <button
          className="customer-reports__refresh"
          type="button"
          onClick={() => void loadReport()}
          disabled={loading}
          aria-label="Refresh report"
        >
          <RefreshCw size={16} className={loading ? 'customer-reports__spin' : ''} />
          <span>Refresh</span>
        </button>
      </header>

      <nav className="customer-reports__tabs" aria-label="Report category">
        {REPORTS.map(({ key, label, Icon }) => (
          <button
            type="button"
            key={key}
            className={category === key ? 'is-active' : ''}
            onClick={() => changeCategory(key)}
            aria-current={category === key ? 'page' : undefined}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <form className="customer-reports__filters" onSubmit={applyFilters}>
        <label className="customer-reports__field">
          <span>Period</span>
          <select value={draftFilters.period} onChange={event => setDraft('period', event.target.value)}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly (Monday–Sunday)</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
            <option value="custom">Custom range</option>
          </select>
        </label>

        {draftFilters.period === 'custom' && (
          <>
            <label className="customer-reports__field">
              <span>From</span>
              <input
                type="date"
                required
                value={draftFilters.start_date}
                onChange={event => setDraft('start_date', event.target.value)}
              />
            </label>
            <label className="customer-reports__field">
              <span>To</span>
              <input
                type="date"
                required
                value={draftFilters.end_date}
                min={draftFilters.start_date || undefined}
                onChange={event => setDraft('end_date', event.target.value)}
              />
            </label>
          </>
        )}
        {draftFilters.period === 'daily' && (
          <label className="customer-reports__field">
            <span>Date</span>
            <input
              type="date"
              required
              value={draftFilters.date}
              onChange={event => setDraft('date', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'weekly' && (
          <label className="customer-reports__field">
            <span>Date in week</span>
            <input
              type="date"
              required
              value={draftFilters.date}
              onChange={event => setDraft('date', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'monthly' && (
          <label className="customer-reports__field">
            <span>Month</span>
            <input
              type="month"
              required
              value={draftFilters.month}
              onChange={event => setDraft('month', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'yearly' && (
          <label className="customer-reports__field">
            <span>Year</span>
            <input
              type="number"
              required
              min="1"
              max="9998"
              value={draftFilters.year}
              onChange={event => setDraft('year', event.target.value)}
            />
          </label>
        )}

        <label className="customer-reports__field customer-reports__field--category">
          <span>Listing category</span>
          <input
            type="text"
            value={draftFilters.listing_category}
            onChange={event => setDraft('listing_category', event.target.value)}
            placeholder="e.g. Venue, Catering"
          />
        </label>
        {(category === 'bookings' || category === 'payments') && (
          <label className="customer-reports__field">
            <span>Status</span>
            <select value={draftFilters.status} onChange={event => setDraft('status', event.target.value)}>
              <option value="">All statuses</option>
              {category === 'bookings' ? (
                <>
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Confirmed</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="CANCELLED">Cancelled</option>
                  <option value="REJECTED">Rejected</option>
                </>
              ) : (
                <>
                  <option value="SUCCESS">Successful</option>
                  <option value="PENDING">Pending</option>
                  <option value="FAILED">Failed</option>
                  <option value="CANCELLED">Cancelled</option>
                </>
              )}
            </select>
          </label>
        )}
        {category === 'payments' && (
          <label className="customer-reports__field">
            <span>Payment method</span>
            <select value={draftFilters.payment_method} onChange={event => setDraft('payment_method', event.target.value)}>
              <option value="">All methods</option>
              <option value="M-PESA">M-PESA</option>
            </select>
          </label>
        )}
        {category === 'reviews' && (
          <label className="customer-reports__field">
            <span>Rating</span>
            <select value={draftFilters.rating} onChange={event => setDraft('rating', event.target.value)}>
              <option value="">All ratings</option>
              {[5, 4, 3, 2, 1].map(rating => <option value={rating} key={rating}>{rating} stars</option>)}
            </select>
          </label>
        )}
        <button className="customer-reports__apply" type="submit">
          <BarChart3 size={16} />
          Apply filters
        </button>
      </form>

      {error && <div className="customer-reports__error" role="alert">{error}</div>}

      <div className="customer-reports__period">
        <span>{report?.period.label || 'Selected reporting period'}</span>
        <span>{report?.period.timezone || 'Africa/Nairobi'} time</span>
      </div>

      {loading && !report ? (
        <div className="customer-reports__loading">
          <RefreshCw size={17} className="customer-reports__spin" />
          Loading your report…
        </div>
      ) : report && (
        <>
          {mainSummaryItems.length > 0 && (
            <div className={`customer-reports__summary customer-reports__summary--${mainSummaryItems.length}`}>
              {mainSummaryItems.map(item => {
                const MetricIcon = SUMMARY_ICONS[item.key] || BarChart3;
                return (
                  <article className="customer-reports__metric" key={item.key}>
                    <span className="customer-reports__metric-icon">
                      <MetricIcon size={18} aria-hidden="true" />
                    </span>
                    <span className="customer-reports__metric-label">
                      {category === 'payments' ? PAYMENT_CARD_LABELS[item.key] : item.label}
                    </span>
                    <strong>{displayValue(item.value, item.format)}</strong>
                    {category === 'payments' && item.key === 'successful_amount' && (
                      <small>For the selected period</small>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {category !== 'spending' && summaryNotes.length > 0 && (
            <div className="customer-reports__notice">
              {summaryNotes.map(item => (
                <p key={item.key}><strong>{item.label}:</strong> {item.value}</p>
              ))}
            </div>
          )}

          {category === 'payments' && paymentBreakdown.length > 0 && (
            <section className="customer-reports__breakdown" aria-labelledby="payment-breakdown-title">
              <div className="customer-reports__section-heading">
                <div>
                  <span className="customer-reports__section-kicker">TRANSACTION OVERVIEW</span>
                  <h2 id="payment-breakdown-title">Payment status breakdown</h2>
                </div>
                <span className="customer-reports__section-caption">Additional statuses for this period</span>
              </div>
              <div className={`customer-reports__summary customer-reports__summary--${paymentBreakdown.length}`}>
                {paymentBreakdown.map(item => {
                  const MetricIcon = SUMMARY_ICONS[item.key] || BarChart3;
                  return (
                    <article
                      className={`customer-reports__metric ${item.format === 'text' ? 'customer-reports__metric--note' : ''}`}
                      key={item.key}
                    >
                      <span className="customer-reports__metric-icon customer-reports__metric-icon--muted">
                        <MetricIcon size={18} aria-hidden="true" />
                      </span>
                      <span className="customer-reports__metric-label">{item.label}</span>
                      <strong>{displayValue(item.value, item.format)}</strong>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {category === 'spending' && charts && (
            <details className="customer-reports__spending-disclosure">
              <summary>
                <span className="customer-reports__spending-icon"><BarChart3 size={18} /></span>
                <span className="customer-reports__spending-title">
                  <strong>Spending breakdown</strong>
                  <small>Monthly, yearly and category insights</small>
                </span>
                <span className="customer-reports__spending-action">
                  <span className="customer-reports__disclosure-closed">Show</span>
                  <span className="customer-reports__disclosure-open">Hide</span>
                  <ChevronDown size={17} />
                </span>
              </summary>
              <div className="customer-reports__spending-content">
                <div className="customer-reports__charts">
                  {[
                    ['Monthly spending', charts.monthly_spending],
                    ['Yearly spending', charts.yearly_spending],
                    ['Spending by category', charts.category_spending],
                  ].map(([title, chartData]) => (
                    <section className="customer-reports__chart" key={title as string}>
                      <h2>{title as string}</h2>
                      {Array.isArray(chartData) && chartData.length > 0 ? (
                        <div className="customer-reports__bars">
                          {chartData.map(item => (
                            <div className="customer-reports__bar-row" key={`${item.period || item.label}-${item.label}`}>
                              <span title={item.label}>{item.label}</span>
                              <div className="customer-reports__bar-track">
                                <div
                                  className="customer-reports__bar-fill"
                                  style={{ width: `${Math.max(2, chartAmount(item.amount) / maxSpending * 100)}%` }}
                                />
                              </div>
                              <strong>KES {item.amount}</strong>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="customer-reports__chart-empty">No spending records for this period.</p>
                      )}
                    </section>
                  ))}
                </div>
                {summaryNotes.length > 0 && (
                  <div className="customer-reports__notice">
                    {summaryNotes.map(item => (
                      <p key={item.key}><strong>{item.label}:</strong> {item.value}</p>
                    ))}
                  </div>
                )}
              </div>
            </details>
          )}
        </>
      )}

      <section className="customer-reports__table-card">
        <div className="customer-reports__table-heading">
          <div className="customer-reports__table-title">
            <span className="customer-reports__section-kicker">
              {category === 'payments' ? 'PAYMENTS' : 'REPORT DETAILS'}
            </span>
            <h2>{category === 'payments' ? 'Transaction history' : report?.title || 'Report details'}</h2>
            <p>
              {report?.pagination.total_records ?? 0} records
              {category === 'payments' && transactionSearch ? ' matching your search' : ''}
            </p>
          </div>
          <div className="customer-reports__table-actions">
            {category === 'payments' && (
              <label className="customer-reports__search">
                <Search size={16} aria-hidden="true" />
                <span className="sr-only">Search transactions</span>
                <input
                  type="search"
                  value={transactionSearchDraft}
                  onChange={event => setTransactionSearchDraft(event.target.value)}
                  placeholder="Search reference, booking or status"
                />
              </label>
            )}
            <div className="customer-reports__downloads">
              <button type="button" onClick={() => void downloadReport('csv')} disabled={loading || downloading !== null}>
                <FileSpreadsheet size={16} />
                {downloading === 'csv' ? 'Preparing…' : 'CSV'}
              </button>
              <button type="button" onClick={() => void downloadReport('pdf')} disabled={loading || downloading !== null}>
                <FileText size={16} />
                {downloading === 'pdf' ? 'Preparing…' : 'PDF'}
              </button>
            </div>
          </div>
        </div>

        {loading && report ? (
          <div className="customer-reports__loading customer-reports__loading--inline">
            <RefreshCw size={17} className="customer-reports__spin" />
            Updating results…
          </div>
        ) : report && report.results.length > 0 ? (
          <div className="customer-reports__table-wrap">
            {category === 'payments' ? (
              <table className="customer-reports__payment-table">
                <thead>
                  <tr>
                    <th>Transaction</th>
                    <th>Booking</th>
                    <th>Payment date</th>
                    <th>Amount</th>
                    <th>Method</th>
                    <th>Status</th>
                    <th><span className="sr-only">Details</span></th>
                  </tr>
                </thead>
                <tbody>
                  {report.results.map((row, rowIndex) => {
                    const status = String(row.status ?? 'Unknown');
                    return (
                      <tr key={String(row.id ?? row.transaction_reference ?? rowIndex)}>
                        <td>
                          <strong className="customer-reports__transaction-ref">{row.transaction_reference || '—'}</strong>
                        </td>
                        <td>
                          <strong>{row.booking_reference || '—'}</strong>
                          <span className="customer-reports__cell-secondary">{row.listing || 'Listing unavailable'}</span>
                        </td>
                        <td>{row.payment_date || '—'}</td>
                        <td>
                          <strong>KES {row.transaction_amount || '0.00'}</strong>
                          <span className="customer-reports__cell-secondary">
                            {row.amount_paid ? `Paid KES ${row.amount_paid}` : 'Not paid'}
                          </span>
                        </td>
                        <td>{row.method || '—'}</td>
                        <td><span className={`customer-reports__status customer-reports__status--${statusTone(status)}`}>{status}</span></td>
                        <td>
                          <button
                            className="customer-reports__details-button"
                            type="button"
                            onClick={() => setSelectedTransaction(row)}
                            aria-label={`View details for transaction ${row.transaction_reference || ''}`}
                          >
                            <Eye size={15} />
                            Details
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table>
                <thead>
                  <tr>{report.columns.map(column => <th key={column.key}>{column.label}</th>)}</tr>
                </thead>
                <tbody>
                  {report.results.map((row, rowIndex) => (
                    <tr key={String(row.id ?? row.booking_reference ?? row.transaction_reference ?? rowIndex)}>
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
            )}
          </div>
        ) : !error ? (
          <div className="customer-reports__empty">
            <strong>
              {category === 'payments' && transactionSearch ? 'No matching transactions' : 'No records found'}
            </strong>
            <span>
              {category === 'payments' && transactionSearch
                ? 'Try another reference, booking number or status.'
                : 'Try a broader reporting period or clear one or more filters.'}
            </span>
          </div>
        ) : null}

        {report && report.pagination.total_pages > 1 && (
          <footer className="customer-reports__pagination">
            <span>
              Showing page {report.pagination.page} of {report.pagination.total_pages}
              {' · '}{report.pagination.total_records} total
            </span>
            <div>
              <button
                type="button"
                onClick={() => setPage(current => Math.max(1, current - 1))}
                disabled={report.pagination.page <= 1 || loading}
                aria-label="Previous page"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() => setPage(current => Math.min(report.pagination.total_pages, current + 1))}
                disabled={report.pagination.page >= report.pagination.total_pages || loading}
                aria-label="Next page"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </footer>
        )}
      </section>

      {selectedTransaction && (
        <div
          className="customer-reports__modal-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setSelectedTransaction(null);
          }}
        >
          <section
            className="customer-reports__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-report-transaction-title"
          >
            <header>
              <div>
                <span className="customer-reports__section-kicker">TRANSACTION DETAILS</span>
                <h2 id="customer-report-transaction-title">Payment information</h2>
              </div>
              <button type="button" onClick={() => setSelectedTransaction(null)} aria-label="Close transaction details">
                <X size={19} />
              </button>
            </header>
            <dl className="customer-reports__detail-grid">
              {[
                ['Transaction reference', selectedTransaction.transaction_reference],
                ['Booking', selectedTransaction.booking_reference],
                ['Listing', selectedTransaction.listing],
                ['Provider', selectedTransaction.provider],
                ['Payment date', selectedTransaction.payment_date],
                ['Transaction amount', `KES ${selectedTransaction.transaction_amount ?? '0.00'}`],
                ['Amount paid', selectedTransaction.amount_paid ? `KES ${selectedTransaction.amount_paid}` : 'Not paid'],
                ['Payment method', selectedTransaction.method],
                ['Status', selectedTransaction.status],
                ['Refund tracking', selectedTransaction.refund_tracking],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || '—'}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      )}
    </section>
  );
}
