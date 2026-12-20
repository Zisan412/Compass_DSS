import { apiRequest } from './client';

export type DatasetTypeSlug = 'sales' | 'purchase' | 'stock';

export interface UploadBatchItem {
  batch_id: number;
  dataset_type: 'Sales' | 'Purchase' | 'Stock';
  file_name: string;
  status: string;
  row_count: number;
  uploaded_at: string;
  issues_count: number;
}

export interface ValidationIssueItem {
  issue_id?: number;
  row_number: number | null;
  column_name: string | null;
  issue_type: 'MISSING' | 'DUPLICATE' | 'INVALID';
  message: string;
  severity: 'error' | 'warning';
}

export interface PreviewTableData {
  headers: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
}

export interface IngestionStats {
  original_row_count: number;
  cleaned_row_count: number;
  valid_row_count: number;
  invalid_row_count: number;
  duplicate_count: number;
  missing_value_count: number;
  date_formats_corrected: number;
  product_names_standardized: number;
  unique_products: number;
  empty_rows_removed?: number;
  grand_total_rows_removed?: number;
  non_product_rows_separated?: number;
  group_rows_removed?: number;
  negative_stock_count?: number;
  unique_suppliers?: number;
  total_quantity?: number;
  total_value?: number;
  total_closing_quantity?: number;
  total_stock_value?: number;
  transformation_summary?: Record<string, unknown>;
}

export interface IngestionPreview {
  dataset_type: 'Sales' | 'Purchase' | 'Stock';
  detected_columns: Record<string, string>;
  all_headers: string[];
  raw_preview: PreviewTableData;
  cleaned_preview: PreviewTableData;
  stats: IngestionStats;
  warnings_count: number;
  issues_preview: ValidationIssueItem[];
}

export interface UploadBatchResponse {
  batch: UploadBatchItem;
  preview: IngestionPreview;
}

export interface ProcessBatchSummary {
  batch_id: number;
  dataset_type: 'Sales' | 'Purchase' | 'Stock';
  file_name: string;
  status: string;
  inserted_rows: number;
  skipped_invalid_rows: number;
  products_created: number;
  products_matched: number;
  stats: IngestionStats;
}

export interface ProcessBatchResponse {
  detail: string;
  summary: ProcessBatchSummary;
  batch: UploadBatchItem | null;
}

export function uploadDatasetApi(file: File, datasetType: DatasetTypeSlug): Promise<UploadBatchResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('dataset_type', datasetType);

  return apiRequest<UploadBatchResponse>('/api/ingestion/upload/', {
    method: 'POST',
    auth: true,
    body: formData,
  });
}

export function listBatchesApi(): Promise<{ batches: UploadBatchItem[] }> {
  return apiRequest<{ batches: UploadBatchItem[] }>('/api/ingestion/batches/', {
    method: 'GET',
    auth: true,
  });
}

export function getBatchDetailApi(batchId: number): Promise<{
  batch: UploadBatchItem;
  preview: IngestionPreview | null;
  persisted_records_count: number;
}> {
  return apiRequest(`/api/ingestion/batches/${batchId}/`, {
    method: 'GET',
    auth: true,
  });
}

export function getBatchIssuesApi(
  batchId: number,
  limit = 100,
): Promise<{ batch_id: number; count: number; issues: ValidationIssueItem[] }> {
  return apiRequest(`/api/ingestion/batches/${batchId}/issues/?limit=${limit}`, {
    method: 'GET',
    auth: true,
  });
}

export function processBatchApi(batchId: number): Promise<ProcessBatchResponse> {
  return apiRequest<ProcessBatchResponse>(`/api/ingestion/batches/${batchId}/process/`, {
    method: 'POST',
    auth: true,
  });
}
