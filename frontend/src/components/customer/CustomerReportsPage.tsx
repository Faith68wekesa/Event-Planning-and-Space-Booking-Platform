import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';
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

const REPORTS: Array<{ key: CustomerReportCategory; label: string }> = [
  { key: 'bookings', label: 'Bookings' },
  { key: 'spending', label: 'Spending' },
  { key: 'payments', label: 'Payments' },
  { key: 'reviews', label: 'Reviews & ratings' },
  { key: 'cancellations', label: 'Cancellations' },
];

const buildParams = (filters: ReportFilters, page = 1): Record<string, string | number> => {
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

export function CustomerReportsPage() {
  const [category, setCategory] = useState<CustomerReportCategory>('bookings');
  const [draftFilters, setDraftFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [filters, setFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<CustomerReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<'csv' | 'pdf' | null>(null);
  const [error, setError] = useState('');

  const params = useMemo(() => buildParams(filters, page), [filters, page]);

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
    setDraftFilters(current => ({ ...current, status: '', payment_method: '', rating: '' }));
    setFilters(current => ({ ...current, status: '', payment_method: '', rating: '' }));
  };

  const downloadReport = async (format: 'csv' | 'pdf') => {
    setDownloading(format);
    setError('');
    try {
      await ApiService.downloadCustomerReport({ ...buildParams(filters, 1), category }, format);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : `Could not download the ${format.toUpperCase()} report.`);
    } finally {
      setDownloading(null);
    }
  };

  const charts = report?.charts;
  const maxSpending = Math.max(
    1,
    ...(charts?.monthly_spending || []).map(item => chartAmount(item.amount)),
    ...(charts?.yearly_spending || []).map(item => chartAmount(item.amount)),
    ...(charts?.category_spending || []).map(item => chartAmount(item.amount)),
  );

  return (
    <section className="customer-reports">
      <header className="customer-reports__header">
        <div>
          <p className="customer-reports__eyebrow">CUSTOMER DASHBOARD</p>
          <h1>My Reports</h1>
          <p>Review your bookings, spending, payments, reviews and cancellations.</p>
        </div>
        <button className="customer-reports__refresh" type="button" onClick={() => void loadReport()} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'customer-reports__spin' : ''} />
          Refresh
        </button>
      </header>

      <nav className="customer-reports__tabs" aria-label="Report category">
        {REPORTS.map(item => (
          <button
            type="button"
            key={item.key}
            className={category === item.key ? 'is-active' : ''}
            onClick={() => changeCategory(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <form className="customer-reports__filters" onSubmit={applyFilters}>
        <label>
          Reporting period
          <select
            value={draftFilters.period}
            onChange={event => setDraft('period', event.target.value)}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly (Monday–Sunday)</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
            <option value="custom">Custom date range</option>
          </select>
        </label>
        {draftFilters.period === 'custom' && (
          <>
            <label>
              From
              <input
                type="date"
                required
                value={draftFilters.start_date}
                onChange={event => setDraft('start_date', event.target.value)}
              />
            </label>
            <label>
              To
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
          <label>
            Date
            <input
              type="date"
              required
              value={draftFilters.date}
              onChange={event => setDraft('date', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'weekly' && (
          <label>
            Choose a date in the week
            <input
              type="date"
              required
              value={draftFilters.date}
              onChange={event => setDraft('date', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'monthly' && (
          <label>
            Month
            <input
              type="month"
              required
              value={draftFilters.month}
              onChange={event => setDraft('month', event.target.value)}
            />
          </label>
        )}
        {draftFilters.period === 'yearly' && (
          <label>
            Year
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
        <label>
          Listing category
          <input
            type="text"
            value={draftFilters.listing_category}
            onChange={event => setDraft('listing_category', event.target.value)}
            placeholder="e.g. Venue, Catering"
          />
        </label>
        {(category === 'bookings' || category === 'payments') && (
          <label>
            Status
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
          <label>
            Payment method
            <select value={draftFilters.payment_method} onChange={event => setDraft('payment_method', event.target.value)}>
              <option value="">All methods</option>
              <option value="M-PESA">M-PESA</option>
            </select>
          </label>
        )}
        {category === 'reviews' && (
          <label>
            Rating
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

      {report?.summary && (
        <div className="customer-reports__summary">
          {report.summary.map(item => (
            <article key={item.key} className={`customer-reports__metric ${item.format === 'text' ? 'is-note' : ''}`}>
              <span>{item.label}</span>
              <strong>{displayValue(item.value, item.format)}</strong>
            </article>
          ))}
        </div>
      )}

      {category === 'spending' && charts && (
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
          <p className="customer-reports__refund-note">
            Refunds are not tracked in the current payment records, so totals include successful payments only.
          </p>
        </div>
      )}

      <section className="customer-reports__table-card">
        <div className="customer-reports__table-heading">
          <div>
            <h2>{report?.title || 'Report details'}</h2>
            <p>{report?.pagination.total_records ?? 0} records</p>
          </div>
          <div className="customer-reports__downloads">
            <button type="button" onClick={() => void downloadReport('csv')} disabled={loading || downloading !== null}>
              <FileSpreadsheet size={16} />
              {downloading === 'csv' ? 'Preparing…' : 'Download CSV'}
            </button>
            <button type="button" onClick={() => void downloadReport('pdf')} disabled={loading || downloading !== null}>
              <FileText size={16} />
              {downloading === 'pdf' ? 'Preparing…' : 'Download PDF'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="customer-reports__loading"><RefreshCw size={18} className="customer-reports__spin" /> Loading report…</div>
        ) : report && report.results.length > 0 ? (
          <div className="customer-reports__table-wrap">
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
          </div>
        ) : !error ? (
          <div className="customer-reports__empty">
            <strong>No records found</strong>
            <span>Try a broader reporting period or clear one or more filters.</span>
          </div>
        ) : null}

        {report && report.pagination.total_pages > 1 && (
          <footer className="customer-reports__pagination">
            <span>
              Page {report.pagination.page} of {report.pagination.total_pages}
              {' · '}{report.pagination.total_records} total
            </span>
            <div>
              <button
                type="button"
                onClick={() => setPage(current => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                aria-label="Previous page"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() => setPage(current => Math.min(report.pagination.total_pages, current + 1))}
                disabled={page >= report.pagination.total_pages || loading}
                aria-label="Next page"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </footer>
        )}
      </section>
    </section>
  );
}
