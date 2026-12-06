export type ProviderReportCategory =
  | 'performance'
  | 'listings'
  | 'bookings'
  | 'earnings'
  | 'payouts'
  | 'reviews'
  | 'cancellations'
  | 'availability';

export type ProviderReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface ProviderReportSummaryItem {
  key: string;
  label: string;
  value: string | number;
  format: 'number' | 'currency' | 'rating' | 'text';
}

export interface ProviderReportColumn {
  key: string;
  label: string;
  format?: 'date' | 'datetime' | 'currency' | 'rating';
}

export type ProviderReportChartEntry = Record<string, string | number>;

export interface ProviderReportResponse {
  category: ProviderReportCategory;
  title: string;
  period: {
    key: ProviderReportPeriod;
    start_date: string;
    end_date: string;
    label: string;
    timezone: string;
  };
  summary: ProviderReportSummaryItem[];
  columns: ProviderReportColumn[];
  results: Record<string, string | number>[];
  pagination: {
    page: number;
    page_size: number;
    total_records: number;
    total_pages: number;
  };
  charts: Record<string, ProviderReportChartEntry[]>;
  notes: string[];
}
