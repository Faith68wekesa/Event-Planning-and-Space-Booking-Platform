export type AdminReportCategory =
  | 'users'
  | 'bookings'
  | 'listings'
  | 'financial'
  | 'providers'
  | 'reviews'
  | 'fraud';

export type AdminReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface AdminReportSummaryItem {
  key: string;
  label: string;
  value: string | number;
  format: 'number' | 'currency' | 'rating' | 'text';
}

export interface AdminReportColumn {
  key: string;
  label: string;
  format?: 'date' | 'datetime' | 'currency' | 'rating';
}

export interface AdminReportResponse {
  category: AdminReportCategory;
  title: string;
  period: {
    key: AdminReportPeriod;
    start_date: string;
    end_date: string;
    label: string;
    timezone: string;
  };
  summary: AdminReportSummaryItem[];
  columns: AdminReportColumn[];
  results: Record<string, string | number>[];
  pagination: {
    page: number;
    page_size: number;
    total_records: number;
    total_pages: number;
  };
  trends?: { date: string; registrations: number }[] | null;
}
