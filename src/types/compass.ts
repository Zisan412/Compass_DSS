export type RouteId =
  | 'home'
  | 'insights'
  | 'recommendations'
  | 'advisor'
  | 'profile'
  | 'upload'
  | 'login'
  | 'signup';

export type SkuStatus =
  | 'out_of_stock'
  | 'low_stock'
  | 'cost_hike'
  | 'overstock'
  | 'dead_stock'
  | 'in_stock';

export type RecommendationType = 'reorder' | 'hike' | 'overstock';

export interface SkuItem {
  id: string;
  skuCode: string;
  name: string;
  category: string;
  supplier: string;
  leadTimeDays: number;
  currentStock: number;
  demand15d: number;
  daysLeftLabel: string;
  status: SkuStatus;
  recType?: RecommendationType;
  urgentType?: 'stockout' | 'cost_hike';
  recommendedQty: number;
  unitCost: number;
  previousCost?: number;
  costChangePct?: number;
  marginBeforePct?: number;
  marginAfterPct?: number;
  priority: 'High' | 'Medium' | 'Low';
  reason: string;
  estOrderValue: number;
  stockValue: number;
  excessValue: number;
  queuedPo?: boolean;
  costReviewed?: boolean;
  clearancePlanned?: boolean;
}

export interface MonthlyMetric {
  month: string;
  sales: number;
  purchase: number;
  openingStock: number;
  receivedUnits: number;
  issuedUnits: number;
  isForecast?: boolean;
}

export interface CategoryBreakdown {
  name: string;
  sharePct: number;
  salesValue: number;
  unitsSold: number;
  stockValue: number;
  colorHex: string;
}

export interface TopProduct {
  rank: number;
  name: string;
  category: string;
  unitsSold: number;
  revenue: number;
  sparkPoints: string;
  strokeHex: string;
}

export interface ActivityEvent {
  id: string;
  description: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  time: string;
  severity: 'danger' | 'warn' | 'accent';
  read: boolean;
}

export interface UserProfile {
  fullName: string;
  initials: string;
  email: string;
  phone: string;
  role: 'Admin' | 'Manager' | 'Viewer';
}

export interface CompanyProfile {
  name: string;
  tagline: string;
  businessType: string;
  gstNumber: string;
  phone: string;
  address: string;
}

export interface WorkspacePreferences {
  defaultView: 'home' | 'insights' | 'recommendations' | 'advisor';
  dateFormat: 'DD MMM YYYY' | 'DD/MM/YYYY' | 'YYYY-MM-DD';
  timeZone: '(GMT+05:30) India' | '(GMT+00:00) UTC';
  language: 'English' | 'Hindi' | 'Gujarati';
}

export interface AdvisorTableRow {
  product: string;
  currentStock: number;
  demand15d: number;
  daysLeftLabel: string;
  daysTone: 'danger' | 'warn';
}

export interface AdvisorMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: string;
  showChips?: boolean;
  tableRows?: AdvisorTableRow[];
  footerNote?: string;
}
