import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  type BackendBusiness,
  type BackendUser,
  getMeApi,
  loginApi,
  registerApi,
  updateMeApi,
} from '../api/auth';
import {
  clearStoredTokens,
  getStoredTokens,
  setStoredTokens,
  setUnauthorizedListener,
} from '../api/client';
import {
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getReorderSummaryApi,
} from '../api/analytics';
import { type UploadBatchItem, listBatchesApi } from '../api/ingestion';
import { ImportLoadingOverlay } from '../components/ImportLoadingOverlay';
import {
  INITIAL_ACTIVITIES,
  INITIAL_ADVISOR_MESSAGES,
  INITIAL_COMPANY,
  INITIAL_PREFERENCES,
  INITIAL_SKUS,
  INITIAL_USER,
  formatINR,
} from '../data/compassDemoData';
import { formatCompactINR } from '../utils/formatters';
import type {
  ActivityEvent,
  AdvisorMessage,
  CompanyProfile,
  NotificationItem,
  RouteId,
  SkuItem,
  UserProfile,
  WorkspacePreferences,
} from '../types/compass';

interface StoredState {
  isAuthenticated: boolean;
  isDemoCleared: boolean;
  lastUploadLabel: string;
  skus: SkuItem[];
  activities: ActivityEvent[];
  notifications: NotificationItem[];
  user: UserProfile;
  company: CompanyProfile;
  preferences: WorkspacePreferences;
}

const STORAGE_KEY = 'compass_editorial_state_v1';
const SIDEBAR_MANUAL_KEY = 'compass_sidebar_manual_collapsed';

function readInitialSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(SIDEBAR_MANUAL_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // Ignore storage read errors
  }
  return window.innerWidth < 1440;
}

const ROUTE_TO_HASH: Record<RouteId, string> = {
  home: '#/',
  insights: '#/insights',
  recommendations: '#/recommendations',
  advisor: '#/advisor',
  profile: '#/profile',
  upload: '#/upload',
  login: '#/login',
  signup: '#/signup',
};

function parseRouteFromHash(): RouteId {
  const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0].toLowerCase();
  if (hash === 'insights') return 'insights';
  if (hash === 'recommendations') return 'recommendations';
  if (hash === 'advisor') return 'advisor';
  if (hash === 'profile') return 'profile';
  if (hash === 'upload') return 'upload';
  if (hash === 'login') return 'login';
  if (hash === 'signup') return 'signup';
  return 'home';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function sanitizeStoredNotifications(rawList: unknown): NotificationItem[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.filter((item): item is NotificationItem => {
    if (!item || typeof item !== 'object') return false;
    const n = item as Partial<NotificationItem>;
    const id = String(n.id || '');
    const title = String(n.title || '');
    const detail = String(n.detail || '');
    // Strip any legacy hardcoded demo notifications cached in localStorage
    if (id.startsWith('notif-')) return false;
    if (/BLDC Ceiling Fan|Copper Wire 1\.5mm|Desktop UPS 600VA|October Tally CSV/i.test(`${title} ${detail}`)) {
      return false;
    }
    return Boolean(id && title);
  });
}

function loadInitialState(): StoredState {
  const hasTokens = typeof window !== 'undefined' && Boolean(getStoredTokens());
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      return {
        isAuthenticated: hasTokens ? (parsed.isAuthenticated ?? true) : false,
        isDemoCleared: parsed.isDemoCleared ?? false,
        lastUploadLabel: parsed.lastUploadLabel || 'Oct 2026 · 10m ago',
        skus: Array.isArray(parsed.skus) ? parsed.skus : INITIAL_SKUS,
        activities: Array.isArray(parsed.activities) ? parsed.activities : INITIAL_ACTIVITIES,
        notifications: sanitizeStoredNotifications(parsed.notifications),
        user: parsed.user || INITIAL_USER,
        company: parsed.company || INITIAL_COMPANY,
        preferences: parsed.preferences || INITIAL_PREFERENCES,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    isAuthenticated: hasTokens,
    isDemoCleared: false,
    lastUploadLabel: 'Oct 2026 · 10m ago',
    skus: INITIAL_SKUS,
    activities: INITIAL_ACTIVITIES,
    notifications: [],
    user: INITIAL_USER,
    company: INITIAL_COMPANY,
    preferences: INITIAL_PREFERENCES,
  };
}

function mergeBackendUser(prev: UserProfile, remote: BackendUser): UserProfile {
  return {
    ...prev,
    fullName: remote.full_name || prev.fullName,
    initials: getInitials(remote.full_name || prev.fullName),
    email: remote.email || prev.email,
  };
}

function mergeBackendBusiness(prev: CompanyProfile, remote: BackendBusiness | null): CompanyProfile {
  if (!remote) return prev;
  return {
    ...prev,
    name: remote.business_name || prev.name,
    businessType: remote.business_type ?? prev.businessType,
    phone: remote.contact_number ?? prev.phone,
    address: remote.address ?? prev.address,
  };
}

interface CompassContextValue {
  route: RouteId;
  navigate: (to: RouteId, query?: string) => void;
  consumePendingScrollY: (expectedRoute: RouteId) => number | null;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  isAuthenticated: boolean;
  isDemoCleared: boolean;
  lastUploadLabel: string;
  uploadBatches: UploadBatchItem[];
  refreshUploadBatches: () => Promise<void>;
  recordBatchImported: (uploadLabel: string, activityDescription: string) => void;
  skus: SkuItem[];
  activities: ActivityEvent[];
  notifications: NotificationItem[];
  unreadNotificationCount: number;
  user: UserProfile;
  company: CompanyProfile;
  preferences: WorkspacePreferences;
  advisorMessages: AdvisorMessage[];
  setAdvisorMessages: React.Dispatch<React.SetStateAction<AdvisorMessage[]>>;
  resetAdvisorMessages: () => void;
  importModalOpen: boolean;
  setImportModalOpen: (open: boolean) => void;
  drawerSkuId: string | null;
  drawerInitialQty: number | null;
  openSkuDrawer: (skuId: string, initialQty?: number) => void;
  closeSkuDrawer: () => void;
  confirmSkuAction: (skuId: string, options: { orderQty: number; markCostReviewed?: boolean }) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  toggleQueuePo: (skuId: string) => void;
  toggleQueueByProductName: (productName: string) => void;
  batchQueuePos: (skuIds: string[]) => void;
  markCostReviewed: (skuId: string) => void;
  markClearancePlanned: (skuId?: string) => void;
  clearDemoData: () => void;
  restoreDemoData: (options?: { skipLoader?: boolean }) => void;
  importCsvText: (fileName: string, csvText: string) => { count: number; error?: string };
  markAllNotificationsRead: () => void;
  updateUserProfile: (patch: Partial<UserProfile>) => Promise<void>;
  updateCompanyProfile: (patch: Partial<CompanyProfile>) => Promise<void>;
  changePassword: (newPassword: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  updatePreferences: (patch: Partial<WorkspacePreferences>) => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (payload: { fullName: string; businessName: string; email: string; password: string }) => Promise<void>;
  logout: () => void;
}

const CompassContext = createContext<CompassContextValue | null>(null);

export const CompassProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<StoredState>(() => loadInitialState());
  const [route, setRoute] = useState<RouteId>(() => {
    if (typeof window === 'undefined') return 'home';
    const initial = loadInitialState();
    const hasTokens = Boolean(getStoredTokens());
    const authed = initial.isAuthenticated && hasTokens;
    if (!window.location.hash) {
      return authed ? initial.preferences.defaultView : 'login';
    }
    const parsedRoute = parseRouteFromHash();
    if (!authed && parsedRoute !== 'login' && parsedRoute !== 'signup') {
      return 'login';
    }
    return parsedRoute;
  });
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(readInitialSidebarCollapsed);

  const setSidebarCollapsed = useCallback<React.Dispatch<React.SetStateAction<boolean>>>((action) => {
    setSidebarCollapsedState((prev) => {
      const next = typeof action === 'function' ? action(prev) : action;
      try {
        window.localStorage.setItem(SIDEBAR_MANUAL_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onResize = () => {
      try {
        const saved = window.localStorage.getItem(SIDEBAR_MANUAL_KEY);
        if (saved === 'true' || saved === 'false') return;
      } catch {
        // Ignore storage read errors
      }
      setSidebarCollapsedState(window.innerWidth < 1440);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [advisorMessages, setAdvisorMessages] = useState<AdvisorMessage[]>(() =>
    INITIAL_ADVISOR_MESSAGES.map((m) =>
      m.id === 'adv-welcome'
        ? {
            ...m,
            content: `Hello ${state.user.fullName.split(' ')[0] || 'there'}. I can explain what changed in your Oct 2026 upload, which items need reordering first, and where supplier costs went up. What would you like to check?`,
          }
        : m,
    ),
  );
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [drawerSkuId, setDrawerSkuId] = useState<string | null>(null);
  const [drawerInitialQty, setDrawerInitialQty] = useState<number | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [uploadBatches, setUploadBatches] = useState<UploadBatchItem[]>([]);

  const openSkuDrawer = useCallback((skuId: string, initialQty?: number) => {
    setDrawerSkuId(skuId);
    setDrawerInitialQty(typeof initialQty === 'number' ? initialQty : null);
  }, []);

  const closeSkuDrawer = useCallback(() => {
    setDrawerSkuId(null);
    setDrawerInitialQty(null);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage write errors
    }
  }, [state]);

  useEffect(() => {
    if (!state.isAuthenticated && route !== 'login' && route !== 'signup') {
      setRoute('login');
      if (window.location.hash !== ROUTE_TO_HASH.login) {
        window.location.hash = ROUTE_TO_HASH.login;
      }
    }
  }, [state.isAuthenticated, route]);

  const scrollPositionsRef = useRef<Record<string, number>>({});
  const currentHashRef = useRef<string>(typeof window !== 'undefined' ? window.location.hash || '#/' : '#/');
  const isProgrammaticNavRef = useRef(false);
  const pendingRestoreRef = useRef<{ route: RouteId; hash: string; y: number } | null>(null);
  const restoreLockUntilRef = useRef<number>(0);

  const consumePendingScrollY = useCallback((expectedRoute: RouteId): number | null => {
    const pending = pendingRestoreRef.current;
    if (!pending || pending.route !== expectedRoute) return null;
    pendingRestoreRef.current = null;
    restoreLockUntilRef.current = Date.now() + 250;
    return pending.y;
  }, []);

  useEffect(() => {
    const onScroll = () => {
      if (Date.now() < restoreLockUntilRef.current) return;
      const hashKey = currentHashRef.current || window.location.hash || '#/';
      scrollPositionsRef.current[hashKey] = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const nextHash = window.location.hash || '#/';
      const next = parseRouteFromHash();
      const wasProgrammatic = isProgrammaticNavRef.current;
      isProgrammaticNavRef.current = false;

      if (!state.isAuthenticated && next !== 'login' && next !== 'signup') {
        currentHashRef.current = ROUTE_TO_HASH.login;
        pendingRestoreRef.current = null;
        setRoute('login');
        window.location.hash = ROUTE_TO_HASH.login;
        return;
      }

      if (!wasProgrammatic) {
        const savedY = scrollPositionsRef.current[nextHash];
        if (typeof savedY === 'number' && Number.isFinite(savedY)) {
          pendingRestoreRef.current = { route: next, hash: nextHash, y: savedY };
          restoreLockUntilRef.current = Date.now() + 450;
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
          });
        } else {
          pendingRestoreRef.current = null;
        }
      }

      currentHashRef.current = nextHash;
      setRoute(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [state.isAuthenticated]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const navigate = useCallback((to: RouteId, query?: string) => {
    const prevHash = window.location.hash || '#/';
    scrollPositionsRef.current[prevHash] = window.scrollY;
    pendingRestoreRef.current = null;

    setRoute(to);
    const baseHash = ROUTE_TO_HASH[to];
    const cleanQuery = query ? query.replace(/^\?/, '') : '';
    const targetHash = cleanQuery ? `${baseHash}?${cleanQuery}` : baseHash;
    const hasDeepTarget =
      cleanQuery.includes('section=') || cleanQuery.includes('product=');

    currentHashRef.current = targetHash;
    if (window.location.hash !== targetHash) {
      isProgrammaticNavRef.current = true;
      window.location.hash = targetHash;
    }
    if (!hasDeepTarget) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, []);

  const addActivity = useCallback((description: string) => {
    setState((prev) => ({
      ...prev,
      activities: [{ id: `act-${Date.now()}`, description, timestamp: 'Just now' }, ...prev.activities].slice(0, 8),
    }));
  }, []);

  const toggleQueuePo = useCallback(
    (skuId: string) => {
      setState((prev) => {
        const target = prev.skus.find((s) => s.id === skuId);
        const nextQueued = !target?.queuedPo;
        const skus = prev.skus.map((s) => (s.id === skuId ? { ...s, queuedPo: nextQueued } : s));
        const actText = target
          ? nextQueued
            ? `Queued PO for ${target.name} (${target.recommendedQty} units)`
            : `Removed PO draft for ${target.name}`
          : 'Updated PO queue';
        return {
          ...prev,
          skus,
          activities: [{ id: `act-${Date.now()}`, description: actText, timestamp: 'Just now' }, ...prev.activities].slice(0, 8),
        };
      });
    },
    [],
  );

  const confirmSkuAction = useCallback(
    (skuId: string, { orderQty, markCostReviewed: shouldReview }: { orderQty: number; markCostReviewed?: boolean }) => {
      setState((prev) => {
        const target = prev.skus.find((s) => s.id === skuId);
        const skus = prev.skus.map((s) =>
          s.id === skuId
            ? {
                ...s,
                queuedPo: true,
                recommendedQty: orderQty,
                estOrderValue: orderQty * s.unitCost,
                costReviewed: shouldReview ? true : s.costReviewed,
              }
            : s,
        );
        const actText = target
          ? shouldReview
            ? `Reviewed cost hike & queued PO for ${target.name} (${orderQty} units)`
            : `Confirmed reorder PO for ${target.name} (${orderQty} units)`
          : 'Confirmed reorder PO';
        return {
          ...prev,
          skus,
          activities: [{ id: `act-${Date.now()}`, description: actText, timestamp: 'Just now' }, ...prev.activities].slice(0, 8),
        };
      });
    },
    [],
  );

  const toggleQueueByProductName = useCallback(
    (productName: string) => {
      const found = state.skus.find((s) => s.name.toLowerCase() === productName.toLowerCase());
      if (found) {
        toggleQueuePo(found.id);
      }
    },
    [state.skus, toggleQueuePo],
  );

  const batchQueuePos = useCallback((skuIds: string[]) => {
    if (skuIds.length === 0) return;
    setState((prev) => {
      const selected = prev.skus.filter((s) => skuIds.includes(s.id));
      const allAlreadyQueued = selected.every((s) => s.queuedPo);
      const nextVal = !allAlreadyQueued;
      const skus = prev.skus.map((s) => (skuIds.includes(s.id) ? { ...s, queuedPo: nextVal } : s));
      const totalVal = selected.reduce((acc, s) => acc + s.estOrderValue, 0);
      const actText = nextVal
        ? `Generated ${selected.length} PO drafts (${formatINR(totalVal)})`
        : `Cleared ${selected.length} queued PO drafts`;
      return {
        ...prev,
        skus,
        activities: [{ id: `act-${Date.now()}`, description: actText, timestamp: 'Just now' }, ...prev.activities].slice(0, 8),
      };
    });
  }, []);

  const markCostReviewed = useCallback((skuId: string) => {
    setState((prev) => {
      const target = prev.skus.find((s) => s.id === skuId);
      const nextVal = !target?.costReviewed;
      return {
        ...prev,
        skus: prev.skus.map((s) => (s.id === skuId ? { ...s, costReviewed: nextVal } : s)),
        activities: target
          ? [
              {
                id: `act-${Date.now()}`,
                description: `${nextVal ? 'Reviewed' : 'Reopened'} supplier cost hike for ${target.name}`,
                timestamp: 'Just now',
              },
              ...prev.activities,
            ].slice(0, 8)
          : prev.activities,
      };
    });
  }, []);

  const markClearancePlanned = useCallback((skuId?: string) => {
    setState((prev) => {
      const target = skuId ? prev.skus.find((s) => s.id === skuId) : null;
      const skus = prev.skus.map((s) => {
        if (skuId && s.id === skuId) return { ...s, clearancePlanned: !s.clearancePlanned };
        if (!skuId && (s.status === 'overstock' || s.status === 'dead_stock')) {
          return { ...s, clearancePlanned: true };
        }
        return s;
      });
      const actText = target
        ? `Prepared clearance discount plan for ${target.name}`
        : 'Created clearance plan for 3 slow-moving SKUs (₹ 18,060)';
      return {
        ...prev,
        skus,
        activities: [{ id: `act-${Date.now()}`, description: actText, timestamp: 'Just now' }, ...prev.activities].slice(0, 8),
      };
    });
  }, []);

  const clearDemoData = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isDemoCleared: true,
      skus: [],
      activities: [],
      lastUploadLabel: 'No upload yet',
    }));
    showToast('Demo inventory cleared. Upload a Tally/CSV file or restore sample data.');
  }, [showToast]);

  const commitRestoreDemoData = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isDemoCleared: false,
      skus: INITIAL_SKUS,
      activities: INITIAL_ACTIVITIES,
      notifications: [],
      lastUploadLabel: 'Oct 2026 · 10m ago',
    }));
    showToast('Sample Oct 2026 inventory loaded.');
  }, [showToast]);

  const restoreDemoData = useCallback(
    (options?: { skipLoader?: boolean }) => {
      if (options?.skipLoader) {
        commitRestoreDemoData();
        return;
      }
      setDemoLoading(true);
    },
    [commitRestoreDemoData],
  );

  const handleDemoLoaderComplete = useCallback(() => {
    setDemoLoading(false);
    commitRestoreDemoData();
  }, [commitRestoreDemoData]);

  const importCsvText = useCallback((fileName: string, csvText: string): { count: number; error?: string } => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      return { count: 0, error: 'CSV must include a header row and at least one SKU row.' };
    }
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idx = (keys: string[]) => headers.findIndex((h) => keys.includes(h));

    const nameIdx = idx(['name', 'product', 'item', 'sku_name', 'item_name']);
    const skuIdx = idx(['sku_code', 'sku', 'code']);
    const catIdx = idx(['category', 'group']);
    const supIdx = idx(['supplier', 'vendor']);
    const leadIdx = idx(['lead_time_days', 'lead_time']);
    const stockIdx = idx(['current_stock', 'stock', 'qty', 'quantity']);
    const demandIdx = idx(['demand_15d', 'demand', 'sales_15d']);
    const costIdx = idx(['unit_cost', 'cost', 'rate', 'price']);
    const recIdx = idx(['recommended_qty', 'reorder_qty', 'rec_qty']);
    const statusIdx = idx(['status']);

    if (nameIdx === -1) {
      return { count: 0, error: 'Could not find a "name" or "product" column in your CSV.' };
    }

    const parsedSkus: SkuItem[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      const name = cols[nameIdx];
      if (!name) continue;
      const skuCode = (skuIdx >= 0 ? cols[skuIdx] : '') || `SKU-${100 + i}`;
      const category = (catIdx >= 0 ? cols[catIdx] : '') || 'General Electronics';
      const supplier = (supIdx >= 0 ? cols[supIdx] : '') || 'Primary Supplier';
      const leadTimeDays = Math.max(1, Number(leadIdx >= 0 ? cols[leadIdx] : 3) || 3);
      const currentStock = Math.max(0, Number(stockIdx >= 0 ? cols[stockIdx] : 0) || 0);
      const demand15d = Math.max(1, Number(demandIdx >= 0 ? cols[demandIdx] : 15) || 15);
      const unitCost = Math.max(1, Number(costIdx >= 0 ? cols[costIdx] : 500) || 500);
      const rawStatus = (statusIdx >= 0 ? cols[statusIdx]?.toLowerCase() : '') || '';

      let status: SkuItem['status'] = 'in_stock';
      if (rawStatus === 'out_of_stock' || currentStock === 0) status = 'out_of_stock';
      else if (rawStatus === 'cost_hike') status = 'cost_hike';
      else if (rawStatus === 'dead_stock') status = 'dead_stock';
      else if (rawStatus === 'overstock' || currentStock > demand15d * 3) status = 'overstock';
      else if (rawStatus === 'low_stock' || currentStock < demand15d * 0.4) status = 'low_stock';

      const recommendedQty =
        recIdx >= 0 && cols[recIdx] !== ''
          ? Math.max(0, Number(cols[recIdx]) || 0)
          : status === 'out_of_stock' || status === 'low_stock' || status === 'cost_hike'
            ? Math.max(10, Math.round(demand15d * 1.5 - currentStock))
            : 0;

      const daysLeft = currentStock === 0 ? 0 : Math.max(1, Math.round((currentStock / demand15d) * 15));
      const daysLeftLabel = currentStock === 0 ? 'Out of stock' : daysLeft >= 60 ? `${daysLeft} days` : `${daysLeft} days`;

      const recType: SkuItem['recType'] =
        status === 'cost_hike'
          ? 'hike'
          : status === 'overstock' || status === 'dead_stock'
            ? 'overstock'
            : recommendedQty > 0
              ? 'reorder'
              : undefined;

      const urgentType: SkuItem['urgentType'] =
        status === 'cost_hike'
          ? 'cost_hike'
          : status === 'out_of_stock' || status === 'low_stock'
            ? 'stockout'
            : undefined;

      parsedSkus.push({
        id: `csv-${i}-${skuCode.toLowerCase()}`,
        skuCode,
        name,
        category,
        supplier,
        leadTimeDays,
        currentStock,
        demand15d,
        daysLeftLabel,
        status,
        recType,
        urgentType,
        recommendedQty,
        unitCost,
        previousCost: status === 'cost_hike' ? Math.round(unitCost * 0.9) : undefined,
        costChangePct: status === 'cost_hike' ? 11.1 : undefined,
        marginBeforePct: status === 'cost_hike' ? 18 : undefined,
        marginAfterPct: status === 'cost_hike' ? 12 : undefined,
        priority: status === 'out_of_stock' || status === 'low_stock' ? 'High' : status === 'cost_hike' ? 'Medium' : 'Low',
        reason:
          status === 'out_of_stock'
            ? 'Out of stock — lost sales risk'
            : status === 'low_stock'
              ? `Stock will run out in ${daysLeft} days`
              : status === 'cost_hike'
                ? 'Supplier cost +11.1% hike'
                : status === 'overstock'
                  ? `Overstock · ${daysLeft} days cover`
                  : status === 'dead_stock'
                    ? 'Dead stock · 60+ days no movement'
                    : 'Healthy stock cover',
        estOrderValue: recommendedQty * unitCost,
        stockValue: currentStock * unitCost,
        excessValue: status === 'overstock' || status === 'dead_stock' ? Math.round(currentStock * unitCost * 0.65) : 0,
      });
    }

    if (parsedSkus.length === 0) {
      return { count: 0, error: 'No valid product rows found in CSV.' };
    }

    setState((prev) => ({
      ...prev,
      isDemoCleared: false,
      skus: parsedSkus,
      lastUploadLabel: `${fileName.slice(0, 14)} · Just now`,
      activities: [
        { id: `act-${Date.now()}`, description: `Imported ${parsedSkus.length} SKUs from ${fileName}`, timestamp: 'Just now' },
        ...prev.activities,
      ].slice(0, 8),
    }));

    return { count: parsedSkus.length };
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }, []);

  const refreshUploadBatches = useCallback(async () => {
    const tokens = getStoredTokens();
    if (!tokens) {
      setUploadBatches([]);
      return;
    }
    try {
      const data = await listBatchesApi();
      setUploadBatches(data.batches);
      const latestProcessed = data.batches.find((b) => b.status === 'PROCESSED');
      const nextLabel = latestProcessed
        ? `${latestProcessed.file_name.slice(0, 14)} · ${latestProcessed.dataset_type}`
        : data.batches.length > 0
          ? `${data.batches[0].file_name.slice(0, 14)} · PENDING`
          : 'No uploads yet';

      // Build real notifications from backend analysis & batch state (no demo data)
      const realAlerts: NotificationItem[] = [];
      try {
        const latest = await getLatestAnalyticsApi();
        if (latest.has_analysis && latest.analysis_id) {
          const aid = latest.analysis_id;
          const [riskRes, reorderRes] = await Promise.allSettled([
            getLatestRiskSummaryApi(aid),
            getReorderSummaryApi(aid),
          ]);
          const riskSum = riskRes.status === 'fulfilled' && riskRes.value.has_risk_analysis ? riskRes.value.summary : null;
          const reoSum = reorderRes.status === 'fulfilled' && reorderRes.value.has_reorder_analysis ? reorderRes.value.summary : null;

          if (reoSum && reoSum.products_requiring_reorder > 0) {
            const crit = reoSum.critical_reorder_products || 0;
            const high = reoSum.high_priority_reorder_products || 0;
            const costStr = formatCompactINR(reoSum.estimated_total_purchase_cost, '₹0');
            realAlerts.push({
              id: `real-reorder-${aid}`,
              title: `${reoSum.products_requiring_reorder.toLocaleString('en-IN')} items to reorder`,
              detail: `${crit.toLocaleString('en-IN')} critical and ${high.toLocaleString('en-IN')} high priority · est. ${costStr}.`,
              time: `Run #${aid}`,
              severity: crit > 0 ? 'danger' : 'warn',
              read: false,
            });
          }

          const negCount = riskSum?.negative_stock_products ?? latest.summary?.negative_stock_count ?? 0;
          if (negCount > 0) {
            const snap = riskSum?.snapshot_date || latest.summary?.stock_snapshot_date || '';
            realAlerts.push({
              id: `real-check-stock-${aid}`,
              title: `${negCount.toLocaleString('en-IN')} items need stock check`,
              detail: snap
                ? `Negative stock balance recorded on ${snap} — check count before ordering.`
                : 'Negative stock balance recorded — check count before ordering.',
              time: `Run #${aid}`,
              severity: 'warn',
              read: false,
            });
          }
        }
      } catch {
        // Non-fatal if analytics summary is unavailable
      }

      if (latestProcessed) {
        realAlerts.push({
          id: `real-batch-${latestProcessed.batch_id}`,
          title: `${latestProcessed.dataset_type} ledger synced`,
          detail: `${latestProcessed.file_name} (${latestProcessed.row_count.toLocaleString('en-IN')} rows).`,
          time: latestProcessed.uploaded_at
            ? new Date(latestProcessed.uploaded_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
            : 'Synced',
          severity: 'accent',
          read: false,
        });
      }

      setState((prev) => {
        const readIds = new Set(prev.notifications.filter((n) => n.read).map((n) => n.id));
        return {
          ...prev,
          lastUploadLabel: nextLabel,
          notifications: realAlerts.map((n) => ({ ...n, read: readIds.has(n.id) })),
        };
      });
    } catch {
      // Non-fatal if batches cannot be fetched immediately
    }
  }, []);

  const recordBatchImported = useCallback((uploadLabel: string, activityDescription: string) => {
    setState((prev) => ({
      ...prev,
      lastUploadLabel: uploadLabel,
      activities: [
        { id: `act-${Date.now()}`, description: activityDescription, timestamp: 'Just now' },
        ...prev.activities,
      ].slice(0, 8),
    }));
  }, []);

  const refreshProfile = useCallback(async () => {
    const tokens = getStoredTokens();
    if (!tokens) return;
    const data = await getMeApi();
    setState((prev) => ({
      ...prev,
      isAuthenticated: true,
      user: mergeBackendUser(prev.user, data.user),
      company: mergeBackendBusiness(prev.company, data.business),
    }));
    await refreshUploadBatches();
  }, [refreshUploadBatches]);

  useEffect(() => {
    setUnauthorizedListener(() => {
      setState((prev) => ({
        ...prev,
        isAuthenticated: false,
      }));
      navigate('login');
    });
    return () => setUnauthorizedListener(null);
  }, [navigate]);

  useEffect(() => {
    if (getStoredTokens()) {
      void refreshProfile().catch(() => {
        // Handled by unauthorized listener if tokens are invalid/expired
      });
    }
  }, [refreshProfile]);

  const updateUserProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      const apiPayload: { full_name?: string; email?: string } = {};
      if (patch.fullName !== undefined) apiPayload.full_name = patch.fullName;
      if (patch.email !== undefined) apiPayload.email = patch.email;

      if (Object.keys(apiPayload).length > 0 && getStoredTokens()) {
        const res = await updateMeApi(apiPayload);
        setState((prev) => ({
          ...prev,
          user: mergeBackendUser({ ...prev.user, ...patch }, res.user),
          company: mergeBackendBusiness(prev.company, res.business),
        }));
      } else {
        setState((prev) => {
          const nextName = patch.fullName ?? prev.user.fullName;
          return {
            ...prev,
            user: {
              ...prev.user,
              ...patch,
              initials: getInitials(nextName),
            },
          };
        });
      }
      addActivity('Updated personal profile details');
    },
    [addActivity],
  );

  const updateCompanyProfile = useCallback(
    async (patch: Partial<CompanyProfile>) => {
      const apiPayload: {
        business_name?: string;
        business_type?: string | null;
        contact_number?: string | null;
        address?: string | null;
      } = {};
      if (patch.name !== undefined) apiPayload.business_name = patch.name;
      if (patch.businessType !== undefined) apiPayload.business_type = patch.businessType;
      if (patch.phone !== undefined) apiPayload.contact_number = patch.phone;
      if (patch.address !== undefined) apiPayload.address = patch.address;

      if (Object.keys(apiPayload).length > 0 && getStoredTokens()) {
        const res = await updateMeApi(apiPayload);
        setState((prev) => ({
          ...prev,
          user: mergeBackendUser(prev.user, res.user),
          company: mergeBackendBusiness({ ...prev.company, ...patch }, res.business),
        }));
      } else {
        setState((prev) => ({
          ...prev,
          company: {
            ...prev.company,
            ...patch,
          },
        }));
      }
      addActivity('Updated company business details');
    },
    [addActivity],
  );

  const changePassword = useCallback(
    async (newPassword: string) => {
      if (getStoredTokens()) {
        await updateMeApi({ new_password: newPassword });
      }
      addActivity('Updated account password');
    },
    [addActivity],
  );

  const updatePreferences = useCallback((patch: Partial<WorkspacePreferences>) => {
    setState((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        ...patch,
      },
    }));
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const data = await loginApi({ email: email.trim(), password });
      setStoredTokens({ access: data.access, refresh: data.refresh });
      setState((prev) => ({
        ...prev,
        isAuthenticated: true,
        user: mergeBackendUser(prev.user, data.user),
        company: mergeBackendBusiness(prev.company, data.business),
      }));
      void refreshUploadBatches();
      navigate(state.preferences.defaultView || 'home');
    },
    [navigate, refreshUploadBatches, state.preferences.defaultView],
  );

  const signUp = useCallback(
    async ({
      fullName,
      businessName,
      email,
      password,
    }: {
      fullName: string;
      businessName: string;
      email: string;
      password: string;
    }) => {
      const cleanName = fullName.trim();
      const cleanBusiness = businessName.trim();
      const data = await registerApi({
        full_name: cleanName,
        business_name: cleanBusiness,
        email: email.trim(),
        password,
      });
      setStoredTokens({ access: data.access, refresh: data.refresh });
      setState((prev) => ({
        ...prev,
        isAuthenticated: true,
        user: mergeBackendUser(prev.user, data.user),
        company: mergeBackendBusiness(prev.company, data.business),
      }));
      void refreshUploadBatches();
      navigate(state.preferences.defaultView || 'home');
    },
    [navigate, refreshUploadBatches, state.preferences.defaultView],
  );

  const logout = useCallback(() => {
    clearStoredTokens();
    setUploadBatches([]);
    setState((prev) => ({
      ...prev,
      isAuthenticated: false,
      lastUploadLabel: 'Signed out',
      notifications: [],
      user: INITIAL_USER,
      company: INITIAL_COMPANY,
    }));
    navigate('login');
  }, [navigate]);

  const resetAdvisorMessages = useCallback(() => {
    setAdvisorMessages([
      {
        id: 'adv-welcome',
        role: 'assistant',
        content: `Hello ${state.user.fullName.split(' ')[0] || 'there'}. I can explain what changed in your Oct 2026 upload, which items need reordering first, and where supplier costs went up. What would you like to check?`,
        meta: 'Compass Advisor · Oct 2026',
        showChips: true,
      },
    ]);
  }, [state.user.fullName]);

  const unreadNotificationCount = useMemo(
    () => state.notifications.filter((n) => !n.read).length,
    [state.notifications],
  );

  const value: CompassContextValue = {
    route,
    navigate,
    consumePendingScrollY,
    sidebarCollapsed,
    setSidebarCollapsed,
    isAuthenticated: state.isAuthenticated,
    isDemoCleared: state.isDemoCleared,
    lastUploadLabel: state.lastUploadLabel,
    uploadBatches,
    refreshUploadBatches,
    recordBatchImported,
    skus: state.skus,
    activities: state.activities,
    notifications: state.notifications,
    unreadNotificationCount,
    user: state.user,
    company: state.company,
    preferences: state.preferences,
    advisorMessages,
    setAdvisorMessages,
    resetAdvisorMessages,
    importModalOpen,
    setImportModalOpen: (open: boolean) => {
      if (open) {
        navigate('upload');
      } else {
        setImportModalOpen(false);
      }
    },
    drawerSkuId,
    drawerInitialQty,
    openSkuDrawer,
    closeSkuDrawer,
    confirmSkuAction,
    toastMessage,
    showToast,
    toggleQueuePo,
    toggleQueueByProductName,
    batchQueuePos,
    markCostReviewed,
    markClearancePlanned,
    clearDemoData,
    restoreDemoData,
    importCsvText,
    markAllNotificationsRead,
    updateUserProfile,
    updateCompanyProfile,
    changePassword,
    refreshProfile,
    updatePreferences,
    signIn,
    signUp,
    logout,
  };

  return (
    <CompassContext.Provider value={value}>
      {children}
      <ImportLoadingOverlay
        open={demoLoading}
        title="Loading demo data…"
        fileName="Oct 2026 · Sample Inventory"
        durationMs={3500}
        onComplete={handleDemoLoaderComplete}
      />
    </CompassContext.Provider>
  );
};

export function useCompass(): CompassContextValue {
  const ctx = useContext(CompassContext);
  if (!ctx) throw new Error('useCompass must be used within CompassProvider');
  return ctx;
}
