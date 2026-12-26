import { API_BASE_URL, apiRequest, getStoredTokens } from './client';

export interface AnalyticsSummaryData {
  total_sales_value: number;
  total_sales_quantity: number;
  sales_transactions_count: number;
  sales_start_date: string | null;
  sales_end_date: string | null;
  sales_months_covered: number;
  sales_growth_pct: number | null;
  total_purchase_value: number;
  total_purchase_quantity: number;
  purchase_transactions_count: number;
  purchase_start_date: string | null;
  purchase_end_date: string | null;
  unique_products: number;
  active_products: number;
  inactive_products: number;
  movement_breakdown: {
    FAST_MOVING: number;
    MEDIUM_MOVING: number;
    SLOW_MOVING: number;
    NON_MOVING: number;
  };
  movement_values?: {
    FAST_MOVING: number;
    MEDIUM_MOVING: number;
    SLOW_MOVING: number;
    NON_MOVING: number;
  };
  stock_snapshot_date: string | null;
  stock_products_count: number;
  total_stock_units: number;
  total_stock_value: number;
  positive_stock_value: number;
  positive_stock_count: number;
  zero_stock_count: number;
  negative_stock_count: number;
  missing_stock_info_count: number;
  missing_stock_value_count: number;
}

export interface MonthlyTrendPoint {
  month: string;
  label: string;
  short_label: string;
  sales_value: number;
  sales_quantity: number;
  sales_transactions: number;
  active_products: number;
  purchase_value: number;
  purchase_quantity: number;
  purchase_transactions: number;
  net_spread: number;
}

export interface CategoryBreakdownItem {
  category: string;
  sales_value: number;
  units_sold: number;
  purchase_value: number;
  stock_value: number;
  stock_units: number;
  product_count: number;
  share_pct: number;
}

export interface ProductAnalyticsItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  unit: string | null;
  sales_quantity: number;
  sales_value: number;
  sales_transactions: number;
  sales_months_active: number;
  sales_frequency_pct: number;
  avg_monthly_demand: number;
  avg_active_monthly_demand: number;
  avg_selling_rate: number | null;
  first_sale_date: string | null;
  last_sale_date: string | null;
  purchase_quantity: number;
  purchase_value: number;
  purchase_transactions: number;
  avg_purchase_rate: number | null;
  primary_supplier: string | null;
  current_stock: number | null;
  stock_value: number | null;
  stock_date: string | null;
  stock_flags: string[];
  movement_class: 'FAST_MOVING' | 'MEDIUM_MOVING' | 'SLOW_MOVING' | 'NON_MOVING';
  recent_6m_series: number[];
  forecast_quantity?: number;
  forecast_date?: string;
  selected_model?: string;
  validation_mae?: number | null;
  forecast_status?: 'FORECASTED' | 'INSUFFICIENT_DATA';
}

export interface ModelSummaryItem {
  model_name: string;
  evaluated_products: number;
  selected_products: number;
  avg_mae: number | null;
  avg_rmse: number | null;
  avg_mase: number | null;
}

export interface ForecastingOverview {
  forecast_date: string | null;
  history_months: number;
  products_analyzed: number;
  products_forecasted: number;
  insufficient_data_count: number;
  model_win_counts: Record<string, number>;
  model_summary: ModelSummaryItem[];
  total_predicted_next_period_quantity?: number;
}

export interface DemandForecastItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  forecast_date: string;
  predicted_quantity: number;
  lower_bound: number | null;
  upper_bound: number | null;
  model_name: string;
  status: 'FORECASTED' | 'INSUFFICIENT_DATA';
  historical_total_demand: number;
  avg_monthly_demand: number;
  active_months: number;
  span_months: number;
  validation_mae: number | null;
  validation_rmse: number | null;
  validation_mase: number | null;
  validation_mape: number | null;
  eligible_models: string[];
  limitation: string | null;
  current_stock?: number | null;
  stock_value?: number | null;
  stock_flags?: string[];
  movement_class?: string;
}

export interface InventorySummaryData {
  snapshot_date: string | null;
  total_products_in_catalog: number;
  products_with_stock_record: number;
  products_missing_stock_info: number;
  positive_stock_count: number;
  zero_stock_count: number;
  negative_stock_count: number;
  missing_stock_value_count: number;
  total_stock_units: number;
  total_stock_value: number;
  positive_stock_value: number;
  negative_stock_sample?: ProductAnalyticsItem[];
  zero_stock_sample?: ProductAnalyticsItem[];
  missing_stock_sample?: ProductAnalyticsItem[];
}

export interface LatestAnalyticsResponse {
  has_analysis: boolean;
  detail?: string;
  analysis_id?: number;
  status?: string;
  created_at?: string | null;
  completed_at?: string | null;
  batches?: {
    sales_batch_id: number | null;
    sales_file_name: string | null;
    purchase_batch_id: number | null;
    purchase_file_name: string | null;
    stock_batch_id: number | null;
    stock_file_name: string | null;
  };
  warnings?: string[];
  summary?: AnalyticsSummaryData;
  monthly_trends?: MonthlyTrendPoint[];
  categories?: CategoryBreakdownItem[];
  highlights?: {
    top_selling_by_value: ProductAnalyticsItem[];
    top_selling_by_qty: ProductAnalyticsItem[];
    low_selling_products: ProductAnalyticsItem[];
    zero_sales_products_count: number;
    zero_sales_products_sample: ProductAnalyticsItem[];
  };
  inventory_summary?: InventorySummaryData;
  forecasting_overview?: ForecastingOverview;
}

export interface AnalysisRunItem {
  analysis_id: number;
  sales_batch_id: number | null;
  sales_file_name: string | null;
  purchase_batch_id: number | null;
  purchase_file_name: string | null;
  stock_batch_id: number | null;
  stock_file_name: string | null;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface ModelComparisonResponse {
  analysis_id: number;
  product_id: number;
  product_name: string;
  selected_forecast: DemandForecastItem | null;
  allowed_models: string[];
  comparisons: Array<{
    product_id: number;
    model_name: string;
    mae: number | null;
    rmse: number | null;
    mase: number | null;
    mape: number | null;
    note?: string;
    predicted_quantity?: number;
  }>;
}

export function runAnalyticsApi(params?: {
  sales_batch_id?: number | null;
  purchase_batch_id?: number | null;
  stock_batch_id?: number | null;
}): Promise<LatestAnalyticsResponse> {
  return apiRequest<LatestAnalyticsResponse>('/api/analytics/run/', {
    method: 'POST',
    auth: true,
    body: params || {},
  });
}

export function listAnalysisRunsApi(): Promise<{ runs: AnalysisRunItem[] }> {
  return apiRequest<{ runs: AnalysisRunItem[] }>('/api/analytics/runs/', {
    method: 'GET',
    auth: true,
  });
}

export function getLatestAnalyticsApi(analysisId?: number): Promise<LatestAnalyticsResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<LatestAnalyticsResponse>(`/api/analytics/latest/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

export function getProductPerformanceApi(params?: {
  search?: string;
  category?: string;
  movement?: string;
  filter?: string;
  limit?: number;
  analysis_id?: number;
}): Promise<{
  has_analysis: boolean;
  analysis_id?: number;
  total: number;
  products: ProductAnalyticsItem[];
}> {
  const sp = new URLSearchParams();
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.movement) sp.set('movement', params.movement);
  if (params?.filter) sp.set('filter', params.filter);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  const q = sp.toString();
  return apiRequest(`/api/analytics/products/${q ? `?${q}` : ''}`, {
    method: 'GET',
    auth: true,
  });
}

export function getDemandForecastsApi(params?: {
  search?: string;
  model?: string;
  status?: string;
  category?: string;
  limit?: number;
  analysis_id?: number;
}): Promise<{
  has_analysis: boolean;
  analysis_id?: number;
  forecast_date?: string | null;
  history_months?: number;
  products_analyzed?: number;
  products_forecasted?: number;
  insufficient_data_count?: number;
  model_win_counts?: Record<string, number>;
  total: number;
  forecasts: DemandForecastItem[];
}> {
  const sp = new URLSearchParams();
  if (params?.search) sp.set('search', params.search);
  if (params?.model) sp.set('model', params.model);
  if (params?.status) sp.set('status', params.status);
  if (params?.category) sp.set('category', params.category);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  const q = sp.toString();
  return apiRequest(`/api/analytics/forecasts/${q ? `?${q}` : ''}`, {
    method: 'GET',
    auth: true,
  });
}

export function getProductModelComparisonApi(
  productId: number,
  analysisId?: number,
): Promise<ModelComparisonResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<ModelComparisonResponse>(
    `/api/analytics/forecasts/${productId}/comparison/${qs}`,
    {
      method: 'GET',
      auth: true,
    },
  );
}

export interface StockAgeingBucketData {
  key: 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus';
  label: string;
  min_days: number;
  max_days: number | null;
  product_count: number;
  stock_value: number;
  missing_value_count: number;
  never_sold_count: number;
}

export interface StockAgeingResponse {
  has_analysis: boolean;
  has_stock_snapshot: boolean;
  analysis_id: number | null;
  snapshot_date: string | null;
  total_products: number;
  total_stock_value: number;
  total_missing_value: number;
  has_any_value: boolean;
  buckets: StockAgeingBucketData[];
}

export interface ChartProductDrilldownItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string | null;
  unit: string | null;
  current_stock: number | null;
  stock_value: number | null;
  last_sale_date: string | null;
  days_since_last_sale?: number | null;
  is_never_sold?: boolean;
  movement_class?: string | null;
}

export interface ChartProductDrilldownResponse {
  has_analysis: boolean;
  has_stock_snapshot?: boolean;
  analysis_id: number | null;
  snapshot_date: string | null;
  bucket?: string;
  movement?: string;
  label: string;
  group_total_count: number;
  group_total_value: number;
  missing_value_count: number;
  total: number;
  filtered_value: number;
  page: number;
  page_size: number;
  total_pages: number;
  products: ChartProductDrilldownItem[];
}

export function getStockAgeingProductsApi(params: {
  bucket: 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus';
  search?: string;
  page?: number;
  page_size?: number;
  analysis_id?: number;
}): Promise<ChartProductDrilldownResponse> {
  const sp = new URLSearchParams();
  sp.set('bucket', params.bucket);
  if (params.search?.trim()) sp.set('search', params.search.trim());
  sp.set('page', String(params.page ?? 1));
  sp.set('page_size', String(params.page_size ?? 20));
  if (params.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  return apiRequest<ChartProductDrilldownResponse>(`/api/analytics/stock-ageing/products/?${sp.toString()}`, {
    method: 'GET',
    auth: true,
  });
}

export function getMovementProductsApi(params: {
  movement: 'FAST_MOVING' | 'MEDIUM_MOVING' | 'SLOW_MOVING' | 'NON_MOVING';
  search?: string;
  page?: number;
  page_size?: number;
  analysis_id?: number;
}): Promise<ChartProductDrilldownResponse> {
  const sp = new URLSearchParams();
  sp.set('movement', params.movement);
  if (params.search?.trim()) sp.set('search', params.search.trim());
  sp.set('page', String(params.page ?? 1));
  sp.set('page_size', String(params.page_size ?? 20));
  if (params.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  return apiRequest<ChartProductDrilldownResponse>(`/api/analytics/movement/products/?${sp.toString()}`, {
    method: 'GET',
    auth: true,
  });
}

export function getInventorySummaryApi(analysisId?: number): Promise<{
  has_analysis: boolean;
  analysis_id?: number;
  warnings?: string[];
  inventory_summary: InventorySummaryData | null;
}> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest(`/api/analytics/inventory-summary/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

export function getStockAgeingApi(analysisId?: number): Promise<StockAgeingResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<StockAgeingResponse>(`/api/analytics/stock-ageing/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

// --- Phase 6 Inventory Risk Analysis Types & APIs ---

export interface RiskThresholdsData {
  critical_days: number;
  high_days: number;
  medium_days: number;
  excess_horizon_days: number;
  excess_cover_days: number;
  slow_moving_days_without_sale: number;
  dead_stock_lookback_days: number;
  stale_snapshot_gap_days: number;
}

export interface RiskSummaryData {
  total_products_analysed: number;
  snapshot_date: string | null;
  primary_risk_partition: {
    critical_stockout_products: number;
    negative_stock_critical_products: number;
    high_risk_products: number;
    medium_risk_products: number;
    low_risk_products: number;
    insufficient_data_products: number;
    zero_demand_products: number;
    missing_stock_products: number;
  };
  critical_stockout_products: number;
  critical_cover_or_zero_products: number;
  high_risk_products: number;
  medium_risk_products: number;
  low_risk_products: number;
  negative_stock_products: number;
  zero_stock_products: number;
  missing_stock_products: number;
  insufficient_data_products: number;
  zero_demand_products: number;
  overlapping_diagnostics: {
    excess_stock_products: number;
    total_excess_quantity: number;
    total_excess_value: number;
    excess_missing_value_count: number;
    slow_moving_products: number;
    slow_moving_stock_value: number;
    dead_stock_products: number;
    dead_stock_value: number;
    no_sales_insufficient_history_products: number;
  };
  excess_stock_products: number;
  slow_moving_products: number;
  dead_stock_products: number;
}

export type StockoutRiskLevel =
  | 'CRITICAL'
  | 'HIGH'
  | 'MEDIUM'
  | 'LOW'
  | 'INSUFFICIENT_DATA'
  | 'MISSING_STOCK'
  | 'ZERO_DEMAND';

export interface StockoutRiskItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  current_stock: number | null;
  stock_value: number | null;
  predicted_demand: number;
  avg_daily_demand: number | null;
  days_until_stockout: number | null;
  expected_stockout_date: string | null;
  risk_level: StockoutRiskLevel;
  is_negative_stock: boolean;
  is_zero_stock: boolean;
  has_missing_stock: boolean;
  selected_model: string;
  forecast_status: string;
  reason: string;
}

export interface ExcessStockItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  current_stock: number;
  predicted_demand: number;
  monthly_forecast: number;
  excess_quantity: number;
  excess_value: number | null;
  stock_value: number | null;
  stock_cover_days: number;
  horizon_days: number;
  selected_model: string | null;
  reason: string;
}

export interface SlowDeadStockItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  current_stock: number;
  stock_value: number | null;
  last_sale_date: string | null;
  days_without_sale: number | null;
  sales_quantity: number;
  avg_monthly_demand: number;
  sales_frequency_pct: number;
  movement_class: string;
  status: 'SLOW_MOVING' | 'DEAD_STOCK' | 'NO_SALES_INSUFFICIENT_HISTORY';
  reason: string;
}

export interface RiskLatestResponse {
  has_risk_analysis: boolean;
  detail?: string;
  analysis_id?: number;
  detected_at?: string;
  as_of_date?: string;
  batches?: {
    sales_batch_id: number | null;
    sales_file_name: string | null;
    purchase_batch_id: number | null;
    purchase_file_name: string | null;
    stock_batch_id: number | null;
    stock_file_name: string | null;
  };
  warnings?: string[];
  thresholds?: RiskThresholdsData;
  summary?: RiskSummaryData;
  persisted_counts?: {
    stockout_risks: number;
    excess_stock: number;
    slow_dead_stock: number;
  };
}

export interface ProductRiskDetailResponse {
  analysis_id: number;
  as_of_date: string;
  thresholds: RiskThresholdsData;
  warnings: string[];
  product_risk: {
    product_id: number;
    product_code: string | null;
    product_name: string;
    category: string;
    current_stock: number | null;
    stock_value: number | null;
    stock_date: string | null;
    sales_quantity: number | null;
    avg_monthly_demand: number | null;
    last_sale_date: string | null;
    movement_class: string | null;
    stockout_risk: StockoutRiskItem | null;
    excess_stock: ExcessStockItem | null;
    slow_dead_status: SlowDeadStockItem | null;
  };
}

export function runRiskAnalysisApi(params?: {
  analysis_id?: number;
  stock_batch_id?: number;
  critical_days?: number;
  high_days?: number;
  medium_days?: number;
  excess_horizon_days?: number;
  excess_cover_days?: number;
  slow_moving_days_without_sale?: number;
  dead_stock_lookback_days?: number;
}): Promise<RiskLatestResponse> {
  return apiRequest<RiskLatestResponse>('/api/analytics/risks/run/', {
    method: 'POST',
    auth: true,
    body: params || {},
  });
}

export function getLatestRiskSummaryApi(analysisId?: number): Promise<RiskLatestResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<RiskLatestResponse>(`/api/analytics/risks/latest/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

export function getStockoutRisksApi(params?: {
  analysis_id?: number;
  level?: string;
  search?: string;
  category?: string;
  negative_only?: boolean;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  has_risk_analysis: boolean;
  analysis_id?: number;
  as_of_date?: string;
  total: number;
  results: StockoutRiskItem[];
}> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.level) sp.set('level', params.level);
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.negative_only) sp.set('negative_only', 'true');
  if (params?.sort) sp.set('sort', params.sort);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const q = sp.toString();
  return apiRequest(`/api/analytics/risks/stockouts/${q ? `?${q}` : ''}`, { method: 'GET', auth: true });
}

export function getCriticalHighRisksApi(params?: {
  analysis_id?: number;
  search?: string;
  category?: string;
  limit?: number;
}): Promise<{ has_risk_analysis: boolean; analysis_id?: number; total: number; results: StockoutRiskItem[] }> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.limit) sp.set('limit', String(params.limit));
  const q = sp.toString();
  return apiRequest(`/api/analytics/risks/critical-high/${q ? `?${q}` : ''}`, { method: 'GET', auth: true });
}

export function getExcessStockApi(params?: {
  analysis_id?: number;
  search?: string;
  category?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<{ has_risk_analysis: boolean; analysis_id?: number; total: number; results: ExcessStockItem[] }> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.sort) sp.set('sort', params.sort);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const q = sp.toString();
  return apiRequest(`/api/analytics/risks/excess/${q ? `?${q}` : ''}`, { method: 'GET', auth: true });
}

export function getSlowMovingApi(params?: {
  analysis_id?: number;
  search?: string;
  category?: string;
  limit?: number;
  offset?: number;
}): Promise<{ has_risk_analysis: boolean; analysis_id?: number; total: number; results: SlowDeadStockItem[] }> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const q = sp.toString();
  return apiRequest(`/api/analytics/risks/slow-moving/${q ? `?${q}` : ''}`, { method: 'GET', auth: true });
}

export function getDeadStockApi(params?: {
  analysis_id?: number;
  search?: string;
  category?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  has_risk_analysis: boolean;
  analysis_id?: number;
  no_sales_insufficient_history_count?: number;
  total: number;
  results: SlowDeadStockItem[];
}> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const q = sp.toString();
  return apiRequest(`/api/analytics/risks/dead-stock/${q ? `?${q}` : ''}`, { method: 'GET', auth: true });
}

export function getProductRiskDetailApi(
  productId: number,
  analysisId?: number,
): Promise<ProductRiskDetailResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<ProductRiskDetailResponse>(`/api/analytics/risks/products/${productId}/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

// --- Phase 7 Reorder Point, Quantity & Draft PO Recommendations Types & APIs ---

export interface ReorderConfigData {
  lead_time_days: number;
  review_period_days: number;
  service_level: number;
  z_score: number;
  min_daily_active_days_for_sigma: number;
  min_history_span_days_for_sigma: number;
  fallback_safety_fraction: number;
  stale_snapshot_gap_days: number;
}

export interface ReorderSummaryData {
  total_products_evaluated: number;
  products_requiring_reorder: number;
  critical_reorder_products: number;
  high_priority_reorder_products: number;
  medium_priority_reorder_products: number;
  sufficient_stock_products: number;
  insufficient_information_products: number;
  priority_partition: {
    CRITICAL: number;
    HIGH: number;
    MEDIUM: number;
    LOW: number;
    INSUFFICIENT_DATA: number;
  };
  total_recommended_quantity: number;
  estimated_total_purchase_cost: number;
  priced_reorder_items_count: number;
  unpriced_reorder_items_count: number;
  items_with_supplier_count: number;
  items_without_supplier_count: number;
  reconciliation_required_count: number;
  estimated_safety_stock_count: number;
}

export interface SupplierOptionItem {
  supplier_name: string;
  transactions_count: number;
  total_quantity: number;
  total_value: number;
  last_purchase_date: string | null;
  latest_rate: number | null;
}

export type ReorderPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT_DATA';

export interface ReorderRecommendationItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  unit: string | null;
  current_stock: number | null;
  predicted_demand: number;
  forecast_date: string | null;
  forecast_horizon_days: number;
  forecast_horizon_label: string;
  selected_model: string;
  forecast_status: string;
  phase6_risk_level: string | null;
  lead_time_days: number;
  lead_time_source: string;
  review_period_days: number;
  service_level: number;
  z_score: number;
  forecast_daily_demand: number | null;
  daily_demand_std: number | null;
  lead_time_demand: number | null;
  review_period_demand: number | null;
  safety_stock: number | null;
  safety_stock_method: string;
  safety_stock_verified: boolean;
  reorder_point: number | null;
  target_stock: number | null;
  raw_order_quantity: number;
  suggested_quantity: number;
  rounding_rule: string;
  suggested_supplier: string | null;
  supplier_display: string;
  supplier_source: string;
  supplier_options: SupplierOptionItem[];
  estimated_unit_rate: number | null;
  rate_source: string;
  rate_date: string | null;
  estimated_cost: number | null;
  needs_reorder: boolean;
  reconciliation_required: boolean;
  priority: ReorderPriority;
  status: string;
  reason: string;
}

export interface SupplierDraftOrderItem {
  product_id: number;
  product_code: string | null;
  product_name: string;
  category: string;
  unit: string | null;
  current_stock: number | null;
  reorder_point: number | null;
  safety_stock: number | null;
  suggested_quantity: number;
  estimated_unit_rate: number | null;
  estimated_cost: number | null;
  priority: ReorderPriority;
  reconciliation_required: boolean;
}

export interface SupplierDraftOrderGroup {
  supplier_name: string;
  has_known_supplier: boolean;
  is_draft_only: boolean;
  status: string;
  item_count: number;
  total_recommended_quantity: number;
  priced_items_count: number;
  unpriced_items_count: number;
  estimated_total_cost: number | null;
  critical_count: number;
  high_count: number;
  items: SupplierDraftOrderItem[];
}

export interface ReorderLatestResponse {
  has_reorder_analysis: boolean;
  is_draft_only?: boolean;
  detail?: string;
  analysis_id?: number;
  calculated_at?: string;
  snapshot_date?: string | null;
  batches?: {
    sales_batch_id: number | null;
    sales_file_name: string | null;
    purchase_batch_id: number | null;
    purchase_file_name: string | null;
    stock_batch_id: number | null;
    stock_file_name: string | null;
  };
  warnings?: string[];
  config?: ReorderConfigData;
  assumptions?: {
    lead_time_source: string;
    lead_time_note: string;
    safety_stock_formula: string;
    reorder_point_formula: string;
    order_quantity_formula: string;
    draft_po_notice: string;
  };
  summary?: ReorderSummaryData;
  persisted_count?: number;
  total?: number;
  results?: ReorderRecommendationItem[];
}

export interface ProductReorderDetailResponse {
  is_draft_only: boolean;
  analysis_id: number;
  snapshot_date: string | null;
  config: ReorderConfigData;
  assumptions: ReorderLatestResponse['assumptions'];
  warnings: string[];
  recommendation: ReorderRecommendationItem;
}

export function runReorderAnalysisApi(params?: {
  analysis_id?: number;
  stock_batch_id?: number;
  lead_time_days?: number;
  review_period_days?: number;
  service_level?: number;
}): Promise<ReorderLatestResponse> {
  return apiRequest<ReorderLatestResponse>('/api/analytics/reorder/run/', {
    method: 'POST',
    auth: true,
    body: params || {},
  });
}

export function getLatestReorderRecommendationsApi(params?: {
  analysis_id?: number;
  priority?: string;
  needs_reorder?: boolean;
  supplier?: string;
  search?: string;
  category?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<ReorderLatestResponse> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.priority) sp.set('priority', params.priority);
  if (params?.needs_reorder !== undefined) sp.set('needs_reorder', String(params.needs_reorder));
  if (params?.supplier) sp.set('supplier', params.supplier);
  if (params?.search) sp.set('search', params.search);
  if (params?.category) sp.set('category', params.category);
  if (params?.sort) sp.set('sort', params.sort);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const q = sp.toString();
  return apiRequest<ReorderLatestResponse>(`/api/analytics/reorder/latest/${q ? `?${q}` : ''}`, {
    method: 'GET',
    auth: true,
  });
}

export function getReorderSummaryApi(analysisId?: number): Promise<ReorderLatestResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<ReorderLatestResponse>(`/api/analytics/reorder/summary/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

export function getReorderSuppliersApi(params?: {
  analysis_id?: number;
  search?: string;
  known_only?: boolean;
  limit?: number;
}): Promise<{
  has_reorder_analysis: boolean;
  is_draft_only?: boolean;
  analysis_id?: number;
  snapshot_date?: string | null;
  summary?: ReorderSummaryData;
  total: number;
  suppliers: SupplierDraftOrderGroup[];
}> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.search) sp.set('search', params.search);
  if (params?.known_only) sp.set('known_only', 'true');
  if (params?.limit) sp.set('limit', String(params.limit));
  const q = sp.toString();
  return apiRequest(`/api/analytics/reorder/suppliers/${q ? `?${q}` : ''}`, {
    method: 'GET',
    auth: true,
  });
}

export function getProductReorderDetailApi(
  productId: number,
  analysisId?: number,
): Promise<ProductReorderDetailResponse> {
  const qs = analysisId ? `?analysis_id=${analysisId}` : '';
  return apiRequest<ProductReorderDetailResponse>(`/api/analytics/reorder/products/${productId}/${qs}`, {
    method: 'GET',
    auth: true,
  });
}

export async function downloadReorderCsvApi(params?: {
  analysis_id?: number;
  priority?: string;
  supplier?: string;
  include_all?: boolean;
}): Promise<void> {
  const sp = new URLSearchParams();
  if (params?.analysis_id) sp.set('analysis_id', String(params.analysis_id));
  if (params?.priority) sp.set('priority', params.priority);
  if (params?.supplier) sp.set('supplier', params.supplier);
  if (params?.include_all) sp.set('include_all', 'true');
  const q = sp.toString();

  const tokens = getStoredTokens();
  const res = await fetch(`${API_BASE_URL}/api/analytics/reorder/export/${q ? `?${q}` : ''}`, {
    method: 'GET',
    headers: tokens?.access ? { Authorization: `Bearer ${tokens.access}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Failed to export CSV (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `compass_draft_reorder_run_${params?.analysis_id || 'latest'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

