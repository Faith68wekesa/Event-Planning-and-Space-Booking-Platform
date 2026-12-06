export type CustomerReportCategory =
  | 'bookings'
  | 'spending'
  | 'payments'
  | 'reviews'
  | 'cancellations';

export type CustomerReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface CustomerReportSummaryItem {
  key: string;
  label: string;
  value: string | number;
  format: 'number' | 'currency' | 'rating' | 'text';
}

export interface CustomerReportColumn {
  key: string;
  label: string;
  format?: 'date' | 'datetime' | 'currency' | 'rating';
}

export interface CustomerReportChartEntry {
  period?: string;
  label: string;
  amount: string;
  transactions: number;
}

export interface CustomerReportResponse {
  category: CustomerReportCategory;
  title: string;
  period: {
    key: CustomerReportPeriod;
    start_date: string;
    end_date: string;
    label: string;
    timezone: string;
  };
  summary: CustomerReportSummaryItem[];
  columns: CustomerReportColumn[];
  results: Record<string, string | number>[];
  pagination: {
    page: number;
    page_size: number;
    total_records: number;
    total_pages: number;
  };
  charts?: {
    monthly_spending: CustomerReportChartEntry[];
    yearly_spending: CustomerReportChartEntry[];
    category_spending: CustomerReportChartEntry[];
  } | null;
}
