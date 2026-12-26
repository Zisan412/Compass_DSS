import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AdvisorConversationItem,
  type AdvisorMessageItem,
  type AdvisorStatusResponse,
  createConversationApi,
  deleteConversationApi,
  getAdvisorStatusApi,
  getConversationDetailApi,
  listConversationsApi,
  sendAdvisorMessageApi,
} from '../api/advisor';
import {
  type LatestAnalyticsResponse,
  type ReorderLatestResponse,
  type RiskLatestResponse,
  type SlowDeadStockItem,
  getDeadStockApi,
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getReorderSummaryApi,
  getSlowMovingApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { useCompass } from '../context/CompassContext';
import { formatCompactINR, formatQuantity } from '../utils/formatters';

const EMPTY_CHAT_QUESTIONS = [
  'What should I order today?',
  'Which items need a recount?',
  'What is not selling?',
  'Which products earn the most?',
];

const FOLLOWUP_CHIPS = [
  { label: 'Reorder list', question: 'What should I order today?' },
  { label: 'Recount items', question: 'Which items need a recount?' },
  { label: 'Not selling', question: 'What is not selling?' },
  { label: 'Top earners', question: 'Which products earn the most?' },
];

type TableAlign = 'left' | 'center' | 'right';

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded-sm bg-rail font-mono text-[12px] text-ink"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function isTableSeparatorRow(line: string): boolean {
  const cleaned = line.trim();
  if (!cleaned.includes('-')) return false;
  const cells = parseTableCells(cleaned);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function parseTableAlignments(separatorLine: string): TableAlign[] {
  return parseTableCells(separatorLine).map((cell) => {
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    return 'left';
  });
}

function alignClass(align: TableAlign | undefined): string {
  if (align === 'right') return 'text-right tabular-nums';
  if (align === 'center') return 'text-center';
  return 'text-left';
}

const AdvisorMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-t border-line my-1" />);
      i += 1;
      continue;
    }

    // Markdown table block
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) {
      const headers = parseTableCells(trimmed);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        if (!isTableSeparatorRow(lines[i])) {
          rows.push(parseTableCells(lines[i]));
        }
        i += 1;
      }

      blocks.push(
        <div key={`tbl-${i}`} className="w-full overflow-x-auto border border-line rounded-md my-1">
          <table className="w-full border-collapse">
            <thead className="bg-surface-muted border-b border-line">
              <tr>
                {headers.map((header, hi) => (
                  <th
                    key={hi}
                    className={`px-3 py-2 font-label text-label-sm text-ink-muted whitespace-nowrap ${alignClass(
                      alignments[hi],
                    )}`}
                  >
                    {renderInlineMarkdown(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-body text-body-sm bg-surface">
              {rows.map((row, ri) => (
                <tr key={ri} className="hover:bg-surface-muted/50">
                  {headers.map((_, ci) => (
                    <td
                      key={ci}
                      className={`px-3 py-2 text-ink align-top ${alignClass(alignments[ci])}`}
                    >
                      {renderInlineMarkdown(row[ci] || '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <h3 key={`h-${i}`} className="font-display text-[15px] font-semibold text-ink pt-1">
          {renderInlineMarkdown(headingMatch[2])}
        </h3>,
      );
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${i}`}
          className="list-disc pl-5 flex flex-col gap-1 font-body text-body-md text-ink leading-relaxed"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className="list-decimal pl-5 flex flex-col gap-1 font-body text-body-md text-ink leading-relaxed"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph block
    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(-{3,}|\*{3,})$/.test(lines[i].trim()) &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="font-body text-body-md text-ink leading-relaxed text-pretty">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="flex flex-col gap-2.5">{blocks}</div>;
};

interface TodayMetric {
  key: string;
  label: string;
  value: string;
  subline: string;
  question: string;
  tone?: 'default' | 'danger' | 'warn';
}

export const AdvisorPage: React.FC = () => {
  const { isAuthenticated, navigate, showToast } = useCompass();

  const [advisorStatus, setAdvisorStatus] = useState<AdvisorStatusResponse | null>(null);
  const [conversations, setConversations] = useState<AdvisorConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AdvisorMessageItem[]>([]);

  const [analyticsLatest, setAnalyticsLatest] = useState<LatestAnalyticsResponse | null>(null);
  const [riskLatest, setRiskLatest] = useState<RiskLatestResponse | null>(null);
  const [reorderLatest, setReorderLatest] = useState<ReorderLatestResponse | null>(null);
  const [stuckItems, setStuckItems] = useState<{
    items: SlowDeadStockItem[];
    isComplete: boolean;
  } | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const threadRef = useRef<HTMLDivElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback(() => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (threadRef.current) {
          threadRef.current.scrollTop = threadRef.current.scrollHeight;
        }
      }, 40);
    });
  }, []);

  useEffect(() => {
    if (!historyOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (historyMenuRef.current && !historyMenuRef.current.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [historyOpen]);

  const loadConversationMessages = useCallback(
    async (convId: number) => {
      try {
        const detail = await getConversationDetailApi(convId);
        setActiveConvId(convId);
        setMessages(detail.messages || []);
        setApiError(null);
        setHistoryOpen(false);
        scrollToBottom();
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Unable to load conversation.');
      }
    },
    [scrollToBottom],
  );

  const loadAdvisorWorkspace = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAdvisorStatus(null);
      setConversations([]);
      setActiveConvId(null);
      setMessages([]);
      setAnalyticsLatest(null);
      setRiskLatest(null);
      setReorderLatest(null);
      setStuckItems(null);
      return;
    }

    setInitializing(true);
    setApiError(null);
    try {
      const [statusRes, convsRes, p5Res, p6Res, p7Res] = await Promise.all([
        getAdvisorStatusApi(),
        listConversationsApi(),
        getLatestAnalyticsApi().catch(() => null),
        getLatestRiskSummaryApi().catch(() => null),
        getReorderSummaryApi().catch(() => null),
      ]);

      setAdvisorStatus(statusRes);
      const convList = convsRes.conversations || [];
      setConversations(convList);
      setAnalyticsLatest(p5Res);
      setRiskLatest(p6Res);
      setReorderLatest(p7Res);

      // Load deduplicated slow/dead stock items in background for exact Stuck stock value
      if (p6Res?.has_risk_analysis && p6Res.analysis_id) {
        const analysisId = p6Res.analysis_id;
        void Promise.allSettled([
          getDeadStockApi({ analysis_id: analysisId, limit: 1000 }),
          getSlowMovingApi({ analysis_id: analysisId, limit: 1000 }),
        ]).then(([deadSettled, slowSettled]) => {
          const merged = new Map<number, SlowDeadStockItem>();
          let isComplete = true;

          if (deadSettled.status === 'fulfilled') {
            const deadRes = deadSettled.value;
            if ((deadRes.total ?? 0) > (deadRes.results?.length ?? 0)) {
              isComplete = false;
            }
            for (const item of deadRes.results || []) {
              if (item.current_stock > 0 && item.status !== 'NO_SALES_INSUFFICIENT_HISTORY') {
                merged.set(item.product_id, item);
              }
            }
          } else {
            isComplete = false;
          }

          if (slowSettled.status === 'fulfilled') {
            const slowRes = slowSettled.value;
            if ((slowRes.total ?? 0) > (slowRes.results?.length ?? 0)) {
              isComplete = false;
            }
            for (const item of slowRes.results || []) {
              if (item.current_stock > 0) {
                merged.set(item.product_id, item);
              }
            }
          } else {
            isComplete = false;
          }

          setStuckItems({
            items: Array.from(merged.values()),
            isComplete,
          });
        });
      } else {
        setStuckItems(null);
      }

      if (convList.length > 0) {
        const latestConv = convList[0];
        const detail = await getConversationDetailApi(latestConv.conversation_id);
        setActiveConvId(latestConv.conversation_id);
        setMessages(detail.messages || []);
        scrollToBottom();
      } else {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      setApiError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the local Stock Advisor service.',
      );
    } finally {
      setInitializing(false);
    }
  }, [isAuthenticated, scrollToBottom]);

  useEffect(() => {
    void loadAdvisorWorkspace();
  }, [loadAdvisorWorkspace]);

  const handleNewConversation = async () => {
    if (!isAuthenticated) return;
    setApiError(null);
    setHistoryOpen(false);
    try {
      const created = await createConversationApi();
      const newConv = created.conversation;
      setConversations((prev) => [newConv, ...prev]);
      setActiveConvId(newConv.conversation_id);
      setMessages([]);
      showToast('Started a new chat.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to start a new chat.');
    }
  };

  const handleDeleteConversation = async (convId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteConversationApi(convId);
      const remaining = conversations.filter((c) => c.conversation_id !== convId);
      setConversations(remaining);
      if (activeConvId === convId) {
        if (remaining.length > 0) {
          await loadConversationMessages(remaining[0].conversation_id);
        } else {
          setActiveConvId(null);
          setMessages([]);
        }
      }
      showToast('Conversation deleted.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isLoading || !isAuthenticated) return;

    setApiError(null);
    setInputValue('');
    setIsLoading(true);

    const tempUserMsg: AdvisorMessageItem = {
      message_id: -Date.now(),
      sender: 'USER',
      message_text: trimmed,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    scrollToBottom();

    try {
      let targetConvId = activeConvId;
      if (!targetConvId) {
        const created = await createConversationApi();
        targetConvId = created.conversation.conversation_id;
        setActiveConvId(targetConvId);
        setConversations((prev) => [created.conversation, ...prev]);
      }

      const res = await sendAdvisorMessageApi(
        targetConvId,
        trimmed,
        analyticsLatest?.analysis_id || advisorStatus?.business.latest_analysis_id,
      );

      setMessages((prev) => [
        ...prev.filter((m) => m.message_id !== tempUserMsg.message_id),
        res.user_message,
        res.assistant_message,
      ]);

      setConversations((prev) => {
        const updated = res.conversation;
        const others = prev.filter((c) => c.conversation_id !== updated.conversation_id);
        return [
          {
            ...updated,
            message_count:
              (prev.find((c) => c.conversation_id === updated.conversation_id)?.message_count || 0) +
              2,
            last_message_preview: res.assistant_message.message_text.slice(0, 120),
          },
          ...others,
        ];
      });
      scrollToBottom();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.message_id !== tempUserMsg.message_id));
      setInputValue(trimmed);
      setApiError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the local Stock Advisor model. Make sure it is running and try again.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(inputValue);
  };

  const todayMetrics = useMemo<TodayMetric[]>(() => {
    const reorder = reorderLatest?.has_reorder_analysis ? reorderLatest.summary ?? null : null;
    const risk = riskLatest?.has_risk_analysis ? riskLatest.summary ?? null : null;
    const summary = analyticsLatest?.has_analysis ? analyticsLatest.summary ?? null : null;

    // 1. To reorder
    const reorderCount = reorder?.products_requiring_reorder ?? null;
    const reorderCost = reorder?.estimated_total_purchase_cost ?? null;
    const reorderSubline = reorder
      ? reorderCost && reorderCost > 0
        ? `Est. ${formatCompactINR(reorderCost, '—')}`
        : reorder.critical_reorder_products > 0
          ? `${reorder.critical_reorder_products.toLocaleString('en-IN')} critical`
          : 'Draft reorder plan'
      : 'No reorder analysis yet';

    // 2. Recount needed
    const recountCount = risk?.negative_stock_products ?? summary?.negative_stock_count ?? null;

    // 3. Stuck stock value (deduplicated slow + dead stock items with positive stock)
    let stuckValue: number | null = null;
    let stuckSubline = 'No risk analysis yet';
    if (stuckItems && stuckItems.items.length > 0 && stuckItems.isComplete) {
      const hasVal = stuckItems.items.some(
        (item) => typeof item.stock_value === 'number' && Number.isFinite(item.stock_value),
      );
      if (hasVal) {
        stuckValue = stuckItems.items.reduce(
          (acc, item) => acc + Math.max(0, item.stock_value ?? 0),
          0,
        );
      }
      stuckSubline = `${stuckItems.items.length.toLocaleString('en-IN')} slow or dead items`;
    } else if (risk) {
      const diag = risk.overlapping_diagnostics;
      stuckValue = diag.dead_stock_value ?? null;
      stuckSubline = `${diag.dead_stock_products.toLocaleString('en-IN')} dead stock items`;
    }

    // 4. Top seller
    const topSeller =
      analyticsLatest?.highlights?.top_selling_by_value?.[0] ??
      analyticsLatest?.highlights?.top_selling_by_qty?.[0] ??
      null;

    return [
      {
        key: 'reorder',
        label: 'To reorder',
        value: reorderCount !== null ? reorderCount.toLocaleString('en-IN') : '—',
        subline: reorderSubline,
        question: 'What should I order today?',
        tone: reorderCount && reorderCount > 0 ? 'warn' : 'default',
      },
      {
        key: 'recount',
        label: 'Recount needed',
        value: recountCount !== null ? recountCount.toLocaleString('en-IN') : '—',
        subline:
          recountCount !== null ? 'Negative stock items' : 'No stock snapshot yet',
        question: 'Which items need a recount?',
        tone: recountCount && recountCount > 0 ? 'danger' : 'default',
      },
      {
        key: 'stuck',
        label: 'Stuck stock value',
        value: stuckValue !== null ? formatCompactINR(stuckValue, '—') : '—',
        subline: stuckSubline,
        question: 'What is not selling?',
        tone: 'default',
      },
      {
        key: 'top-seller',
        label: 'Top seller',
        value: topSeller ? topSeller.product_name : '—',
        subline: topSeller
          ? `${formatCompactINR(topSeller.sales_value, '—')} · ${formatQuantity(
              topSeller.sales_quantity,
              topSeller.unit || 'units',
            )}`
          : 'No sales history yet',
        question: 'Which products earn the most?',
        tone: 'default',
      },
    ];
  }, [analyticsLatest, riskLatest, reorderLatest, stuckItems]);

  const snapshotDate =
    riskLatest?.summary?.snapshot_date || analyticsLatest?.summary?.stock_snapshot_date || null;

  const ollamaOnline = Boolean(advisorStatus?.ollama.ready);
  const modelUnavailable = advisorStatus !== null && !ollamaOnline;

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col gap-6">
        <header className="border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink">Stock Advisor</h1>
        </header>
        <section className="border border-line rounded-lg bg-surface p-10 flex flex-col items-start gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">
              Sign in to use Stock Advisor
            </h2>
            <p className="font-body text-body-md text-ink-muted max-w-md">
              Ask questions about your sales, stock risks, and reorder plan once signed in.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('login')}
            className="btn-tactile px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 cursor-pointer"
          >
            Sign In
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-3rem)] lg:h-[calc(100vh-3.5rem)] flex flex-col min-h-0">
      {/* Fixed Header */}
      <header className="shrink-0 border-b border-line pb-4 flex items-center justify-between gap-3">
        <h1 className="font-display text-page-title text-ink whitespace-nowrap">
          Stock Advisor
        </h1>

        <div className="flex items-center gap-2 shrink-0">
          {conversations.length > 0 && (
            <div ref={historyMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setHistoryOpen((prev) => !prev)}
                aria-expanded={historyOpen}
                aria-haspopup="menu"
                className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink-muted hover:text-ink whitespace-nowrap cursor-pointer"
              >
                History
              </button>

              {historyOpen && (
                <div
                  role="menu"
                  className="animate-dropdown-in absolute right-0 top-full mt-2 w-72 max-h-80 overflow-y-auto rounded-lg border border-line bg-surface p-1.5 shadow-sm z-30 flex flex-col gap-1"
                >
                  {conversations.map((c) => {
                    const isActive = c.conversation_id === activeConvId;
                    return (
                      <div
                        key={c.conversation_id}
                        role="menuitem"
                        tabIndex={0}
                        onClick={() => void loadConversationMessages(c.conversation_id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void loadConversationMessages(c.conversation_id);
                          }
                        }}
                        className={`group px-2.5 py-2 rounded-md flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isActive ? 'bg-rail text-ink' : 'hover:bg-surface-muted text-ink'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-label text-label-sm truncate">
                            {c.title || `Chat #${c.conversation_id}`}
                          </div>
                          <div className="font-mono text-[11px] text-ink-subtle truncate">
                            {c.message_count ?? 0} messages
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete conversation ${c.title || c.conversation_id}`}
                          onClick={(e) => void handleDeleteConversation(c.conversation_id, e)}
                          className="opacity-60 group-hover:opacity-100 text-ink-muted hover:text-danger p-1 rounded cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            delete
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleNewConversation()}
            className="btn-tactile px-3 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-sm whitespace-nowrap cursor-pointer"
          >
            New chat
          </button>
        </div>
      </header>

      {/* Two-Column Body: 70% Chat / 30% Today Panel */}
      <div className="flex-1 min-h-0 pt-5 grid grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] gap-6">
        {/* Left: Chat Column (70%) */}
        <section aria-label="Stock Advisor chat" className="min-w-0 min-h-0 flex flex-col">
          {/* Error Banners (fixed above scroll area) */}
          {modelUnavailable && (
            <div
              role="alert"
              className="shrink-0 mb-4 border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex flex-col gap-1"
            >
              <p className="font-label text-label-sm text-danger">Local model is not running</p>
              <p className="font-body text-body-sm text-ink">
                {advisorStatus.ollama.detail ||
                  'Start the local Ollama server and ensure the configured model is available, then refresh this page.'}
              </p>
              {advisorStatus.ollama.setup_hint && (
                <p className="font-mono text-[12px] text-ink-muted">
                  {advisorStatus.ollama.setup_hint}
                </p>
              )}
            </div>
          )}

          {apiError && (
            <div
              role="alert"
              className="shrink-0 mb-4 border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex flex-col gap-1"
            >
              <p className="font-label text-label-sm text-danger">Could not get a response</p>
              <p className="font-body text-body-sm text-ink">{apiError}</p>
            </div>
          )}

          {/* Only Messages Scroll */}
          <div
            ref={threadRef}
            className="flex-1 min-h-0 overflow-y-auto pr-2 flex flex-col gap-5 pb-4"
          >
            {initializing && messages.length === 0 ? (
              <p className="font-body text-body-sm text-ink-muted">Loading conversation...</p>
            ) : messages.length === 0 && !isLoading ? (
              <div className="my-auto py-8 flex flex-col items-start gap-5 max-w-[640px]">
                <h2 className="font-display text-[22px] leading-[28px] font-semibold text-ink tracking-tight">
                  What do you want to know about your stock?
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                  {EMPTY_CHAT_QUESTIONS.map((question) => (
                    <button
                      key={question}
                      type="button"
                      disabled={isLoading || !ollamaOnline}
                      onClick={() => void sendQuestion(question)}
                      className="btn-tactile text-left px-4 py-3.5 rounded-lg border border-line bg-surface hover:bg-surface-muted hover:border-line-strong font-body text-body-md text-ink transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {question}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => {
                  if (msg.sender === 'USER') {
                    return (
                      <div key={msg.message_id} className="animate-msg-in flex justify-end">
                        <div className="max-w-[82%] px-4 py-2.5 rounded-lg bg-rail text-ink font-body text-body-md leading-relaxed whitespace-pre-wrap">
                          {msg.message_text}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.message_id}
                      className="animate-msg-in w-full border border-line rounded-lg bg-surface px-5 py-4"
                    >
                      <AdvisorMarkdown content={msg.message_text} />
                    </div>
                  );
                })}

                {isLoading && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="animate-msg-in border border-line rounded-lg bg-surface px-5 py-3.5 w-fit flex flex-col gap-0.5"
                  >
                    <span className="font-body text-body-md text-ink-muted animate-pulse">
                      Thinking...
                    </span>
                    <span className="font-body text-label-sm text-ink-subtle">
                      The local model can take a moment to reply.
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Fixed Bottom Chips + Input */}
          <div className="shrink-0 pt-3 border-t border-line bg-surface flex flex-col gap-2.5">
            {messages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {FOLLOWUP_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={isLoading || !ollamaOnline}
                    onClick={() => void sendQuestion(chip.question)}
                    className="btn-tactile px-2.5 py-1 rounded-md border border-line bg-surface-muted hover:bg-rail hover:border-line-strong font-label text-label-sm text-ink-muted hover:text-ink transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={
                  modelUnavailable
                    ? 'Local model is not running'
                    : 'Ask a question about your inventory...'
                }
                aria-label="Ask Stock Advisor"
                maxLength={2000}
                className="flex-1 min-w-0 px-4 py-2.5 rounded-lg border border-line bg-surface font-body text-body-md text-ink placeholder:text-ink-subtle focus:border-ink focus:outline-none"
              />
              <button
                type="submit"
                disabled={isLoading || !inputValue.trim() || !ollamaOnline}
                className="btn-tactile px-4 py-2.5 rounded-lg bg-ink text-surface font-label text-label-md hover:opacity-90 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                Send
              </button>
            </form>
          </div>
        </section>

        {/* Right: Today Panel (30%, hidden on small screens) */}
        <aside
          aria-label="Today summary"
          className="hidden lg:flex flex-col gap-3 min-h-0 overflow-y-auto"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-section-title text-ink">Today</h2>
            {snapshotDate && (
              <span className="font-mono text-[11px] text-ink-subtle whitespace-nowrap">
                {snapshotDate}
              </span>
            )}
          </div>

          <div className="border border-line rounded-lg bg-surface divide-y divide-line overflow-hidden">
            {todayMetrics.map((metric) => (
              <button
                key={metric.key}
                type="button"
                disabled={isLoading || !ollamaOnline}
                onClick={() => void sendQuestion(metric.question)}
                className="w-full text-left px-4 py-4 hover:bg-surface-muted transition-colors flex flex-col gap-1 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                <span className="font-label text-label-sm text-ink-muted">{metric.label}</span>
                <span
                  className={`${
                    metric.key === 'top-seller'
                      ? 'font-display text-[15px] leading-[21px] font-semibold text-ink line-clamp-2'
                      : `font-mono text-[20px] leading-[26px] font-semibold tabular-nums truncate ${
                          metric.tone === 'danger'
                            ? 'text-danger'
                            : metric.tone === 'warn'
                              ? 'text-warn'
                              : 'text-ink'
                        }`
                  }`}
                  title={metric.value}
                >
                  {metric.value}
                </span>
                <span className="font-body text-body-sm text-ink-muted truncate">
                  {metric.subline}
                </span>
              </button>
            ))}
          </div>

          <p className="font-body text-label-sm text-ink-subtle">
            Click any metric to ask Stock Advisor about it.
          </p>
        </aside>
      </div>
    </div>
  );
};
