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
  getLatestAnalyticsApi,
  getLatestRiskSummaryApi,
  getReorderSummaryApi,
} from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { CompassSpinner } from '../components/ImportLoadingOverlay';
import { useCompass } from '../context/CompassContext';
import { formatCompactINR } from '../utils/formatters';

const STARTER_PROMPTS = [
  'Summarize my inventory and major risks.',
  'Which products should I reorder immediately?',
  'Explain my top reorder recommendations and suppliers.',
  'Which products have excess or dead stock?',
  'Explain my demand forecasting results and MAE.',
];

const SIDEBAR_SUGGESTED_QUESTIONS = [
  'How is my business performing overall?',
  'Which products are at critical stockout risk?',
  'Which products have the highest sales?',
  'What is causing the negative stock issue?',
  'What should I pay attention to first?',
];

function renderInlineMarkdown(text: string): React.ReactNode {
  // Support **bold** and `code` cleanly without unsafe HTML injection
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
        <code key={idx} className="px-1 py-0.5 rounded-sm bg-rail font-mono text-[12px] text-ink">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function isTableSeparatorRow(line: string): boolean {
  const cleaned = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(cleaned);
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

const AdvisorMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) {
      const headers = parseTableCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableCells(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="border border-line rounded-md overflow-x-auto bg-surface my-1">
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-muted border-b border-line">
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-label text-label-sm text-ink-muted whitespace-nowrap">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-body text-body-sm">
              {rows.map((r, ri) => (
                <tr key={ri} className="hover:bg-surface-muted/40">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-2 text-ink align-top">
                      {renderInlineMarkdown(r[ci] || '')}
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
        <ul key={`ul-${i}`} className="list-disc pl-5 flex flex-col gap-1 font-body text-body-md text-ink">
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMarkdown(it)}</li>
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
        <ol key={`ol-${i}`} className="list-decimal pl-5 flex flex-col gap-1 font-body text-body-md text-ink">
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineMarkdown(it)}</li>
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
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="font-body text-body-md text-ink text-pretty leading-relaxed">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="flex flex-col gap-2.5">{blocks}</div>;
};

export const AdvisorPage: React.FC = () => {
  const { isAuthenticated, company, navigate, setImportModalOpen, showToast } = useCompass();

  const [advisorStatus, setAdvisorStatus] = useState<AdvisorStatusResponse | null>(null);
  const [conversations, setConversations] = useState<AdvisorConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AdvisorMessageItem[]>([]);
  const [lastMeta, setLastMeta] = useState<{
    model?: string;
    duration_ms?: number | null;
    snapshot_date?: string | null;
    dataset_origin?: string | null;
  } | null>(null);

  const [analyticsLatest, setAnalyticsLatest] = useState<LatestAnalyticsResponse | null>(null);
  const [riskLatest, setRiskLatest] = useState<RiskLatestResponse | null>(null);
  const [reorderLatest, setReorderLatest] = useState<ReorderLatestResponse | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback(() => {
    window.setTimeout(() => {
      if (threadRef.current) {
        threadRef.current.scrollTop = threadRef.current.scrollHeight;
      }
    }, 60);
  }, []);

  const loadConversationMessages = useCallback(
    async (convId: number) => {
      const detail = await getConversationDetailApi(convId);
      setActiveConvId(convId);
      setMessages(detail.messages || []);
      setApiError(null);
      scrollToBottom();
    },
    [scrollToBottom],
  );

  const loadAdvisorWorkspace = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setAdvisorStatus(null);
      setConversations([]);
      setActiveConvId(null);
      setMessages([]);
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

      if (convList.length > 0) {
        const latestConv = convList[0];
        const detail = await getConversationDetailApi(latestConv.conversation_id);
        setActiveConvId(latestConv.conversation_id);
        setMessages(detail.messages || []);
      } else {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to initialize COMPASS AI Business Advisor.');
    } finally {
      setInitializing(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadAdvisorWorkspace();
  }, [loadAdvisorWorkspace]);

  const handleNewConversation = async () => {
    if (!isAuthenticated) return;
    setApiError(null);
    try {
      const created = await createConversationApi();
      const newConv = created.conversation;
      setConversations((prev) => [newConv, ...prev]);
      setActiveConvId(newConv.conversation_id);
      setMessages([]);
      setLastMeta(null);
      showToast('Started a new Qwen Business Advisor session.');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to create conversation.');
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

    // Optimistic local user bubble while Qwen generates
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
      setLastMeta({
        model: res.meta.model,
        duration_ms: res.meta.duration_ms,
        snapshot_date: res.meta.snapshot_date,
        dataset_origin: res.meta.dataset_origin,
      });

      setConversations((prev) => {
        const updated = res.conversation;
        const others = prev.filter((c) => c.conversation_id !== updated.conversation_id);
        return [
          {
            ...updated,
            message_count: (prev.find((c) => c.conversation_id === updated.conversation_id)?.message_count || 0) + 2,
            last_message_preview: res.assistant_message.message_text.slice(0, 120),
          },
          ...others,
        ];
      });
      scrollToBottom();
    } catch (err) {
      // Remove optimistic unsaved message so retry doesn't duplicate unanswered turns
      setMessages((prev) => prev.filter((m) => m.message_id !== tempUserMsg.message_id));
      setInputValue(trimmed);
      setApiError(
        err instanceof Error
          ? err.message
          : 'Unable to reach Qwen Business Advisor via local Ollama.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(inputValue);
  };

  const signals = useMemo(() => {
    const p5Sum = analyticsLatest?.summary;
    const p6Sum = riskLatest?.summary;
    const p7Sum = reorderLatest?.summary;

    return {
      criticalCount: p6Sum?.critical_stockout_products ?? null,
      negativeCount: p6Sum?.negative_stock_products ?? null,
      reorderCount: p7Sum?.products_requiring_reorder ?? null,
      reorderCost: p7Sum?.estimated_total_purchase_cost ?? null,
      excessDeadCapital:
        p6Sum
          ? p6Sum.overlapping_diagnostics.total_excess_value + p6Sum.overlapping_diagnostics.dead_stock_value
          : null,
      excessDeadCount: p6Sum ? p6Sum.excess_stock_products + p6Sum.dead_stock_products : null,
      snapshotDate: p6Sum?.snapshot_date || p5Sum?.stock_snapshot_date || null,
    };
  }, [analyticsLatest, riskLatest, reorderLatest]);

  const ollamaOnline = Boolean(advisorStatus?.ollama.ready);
  const businessName = advisorStatus?.business.business_name || company.name;

  if (!isAuthenticated) {
    return (
      <>
        <header className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">AI Business Advisor</h1>
          <p className="font-body text-body-md text-ink-muted">
            Local Qwen3:4B inventory and business intelligence assistant grounded in your PostgreSQL ledger.
          </p>
        </header>
        <section className="border border-line rounded-lg p-12 bg-surface-muted flex flex-col items-center justify-center text-center gap-4">
          <div className="w-11 h-11 rounded-md bg-surface border border-line flex items-center justify-center text-accent">
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">lock</span>
          </div>
          <div className="max-w-md flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Sign in to access Qwen Business Advisor</h2>
            <p className="font-body text-body-sm text-ink-muted">
              Conversations are business-isolated in Neon PostgreSQL and served through the authenticated Django + local Ollama backend.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('login')}
            className="btn-tactile px-5 py-2 rounded-md bg-ink text-surface font-label text-label-md cursor-pointer"
          >
            Sign In
          </button>
        </section>
      </>
    );
  }

  return (
    <>
      {/* Calm Editorial Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-page-title text-ink">AI Business Advisor</h1>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-sm font-mono text-[11px] border ${
                advisorStatus
                  ? ollamaOnline
                    ? 'bg-accent-soft text-accent border-accent/25'
                    : 'bg-danger-soft text-danger border-danger/25'
                  : 'bg-surface-muted text-ink-muted border-line'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${ollamaOnline ? 'bg-ok animate-sync-pulse' : 'bg-danger'}`} />
              {advisorStatus
                ? ollamaOnline
                  ? `Local ${advisorStatus.ollama.model} Ready`
                  : `${advisorStatus.ollama.model} Unavailable`
                : 'Checking Ollama...'}
            </span>
          </div>
          <p className="font-body text-body-md text-ink-muted text-pretty">
            Ask natural-language questions about sales, demand forecasts, stockout risks, and draft reorders powered locally by Qwen3:4B.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-muted border border-line font-mono text-mono-sm text-ink-muted whitespace-nowrap">
            {signals.snapshotDate
              ? `Snapshot ${signals.snapshotDate}`
              : advisorStatus?.business.has_analysis
                ? `Analysis #${advisorStatus.business.latest_analysis_id}`
                : 'No completed analysis yet'}
          </span>
          <button
            type="button"
            onClick={() => void handleNewConversation()}
            className="btn-tactile inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
            <span>New Chat</span>
          </button>
        </div>
      </header>

      {/* Ollama / Service Unavailability Banner */}
      {advisorStatus && !ollamaOnline && (
        <div className="border border-danger/30 rounded-lg bg-danger-soft px-4 py-3 flex flex-col gap-1 font-body text-body-sm text-ink">
          <div className="font-label text-danger">{advisorStatus.ollama.detail}</div>
          {advisorStatus.ollama.setup_hint && (
            <div className="font-mono text-[12px] text-ink-muted">{advisorStatus.ollama.setup_hint}</div>
          )}
        </div>
      )}

      {/* Asymmetric 2-Column Workspace */}
      <section aria-label="AI Business Advisor workspace" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Grounded Conversation Card */}
        <div className="editorial-card lg:col-span-8 border border-line rounded-lg bg-surface flex flex-col">
          {/* Card Header */}
          <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-rail border border-line text-ink flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  explore
                </span>
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-section-title text-ink truncate">
                  {conversations.find((c) => c.conversation_id === activeConvId)?.title || 'Compass Qwen Advisor'}
                </h2>
                <p className="font-body text-label-sm text-ink-muted truncate">
                  Grounded in {businessName}
                  {analyticsLatest?.analysis_id ? ` · Analysis #${analyticsLatest.analysis_id}` : ''}
                  {lastMeta?.dataset_origin ? ` · ${lastMeta.dataset_origin}` : ''}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-accent-soft text-accent font-label text-label-sm shrink-0">
              {isLoading ? 'Qwen Thinking…' : initializing ? 'Loading…' : ollamaOnline ? 'Local Qwen3:4B' : 'Offline'}
            </span>
          </div>

          {/* Message Thread */}
          <div ref={threadRef} className="p-6 flex flex-col gap-5 max-h-[600px] overflow-y-auto">
            {messages.length === 0 && !isLoading && (
              <div className="animate-msg-in flex flex-col gap-4 bg-surface-muted border border-line rounded-lg p-5">
                <div className="flex items-center gap-2">
                  <span className="font-label text-label-sm text-accent">Compass Advisor</span>
                  <span className="font-mono text-mono-sm text-ink-muted">· {advisorStatus?.ollama.model || 'qwen3:4b'}</span>
                </div>
                <p className="font-body text-body-md text-ink leading-relaxed">
                  {advisorStatus?.business.has_analysis
                    ? `Ask me anything about ${businessName} — I answer strictly using your processed PostgreSQL sales, purchases, stock snapshot (${signals.snapshotDate || 'latest'}), Phase 5 demand forecasts, Phase 6 risk analysis, and Phase 7 reorder plan.`
                    : `Welcome to ${businessName}'s AI Advisor. Process your Sales, Purchase, and Stock files and run Analytics first so I can explain your real numbers, or ask what setup steps are needed.`}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={isLoading || !ollamaOnline}
                      onClick={() => void sendQuestion(prompt)}
                      className="btn-tactile px-3 py-1.5 rounded-md bg-surface border border-line text-ink font-label text-label-sm hover:border-line-strong hover:bg-canvas transition-colors text-left disabled:opacity-50 cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => {
              if (msg.sender === 'USER') {
                return (
                  <div key={msg.message_id} className="animate-msg-in flex justify-end">
                    <div className="max-w-[85%] px-4 py-2.5 rounded-lg bg-ink text-surface font-body text-body-md whitespace-pre-wrap">
                      {msg.message_text}
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.message_id}
                  className="animate-msg-in flex flex-col gap-3 bg-surface-muted border border-line rounded-lg p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-label text-label-sm text-accent">Compass Advisor</span>
                      <span className="font-mono text-[11px] text-ink-muted">· {advisorStatus?.ollama.model || 'qwen3:4b'}</span>
                    </div>
                    <span className="font-mono text-[11px] text-ink-subtle">Read-Only Grounded</span>
                  </div>

                  <AdvisorMarkdown content={msg.message_text} />
                </div>
              );
            })}

            {isLoading && (
              <div className="animate-msg-in flex items-center gap-3 bg-surface-muted border border-line rounded-lg px-4 py-3.5 font-body text-body-sm text-ink-muted">
                <CompassSpinner size={24} />
                <span>Retrieving business context &amp; querying local Qwen3:4B…</span>
              </div>
            )}

            {apiError && (
              <div className="animate-msg-in bg-danger-soft border border-danger/20 rounded-lg p-4 flex flex-col gap-1">
                <span className="font-label text-label-sm text-danger">Unable to get advisor response</span>
                <p className="font-body text-body-sm text-ink">{apiError}</p>
              </div>
            )}
          </div>

          {/* Composer Bar */}
          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-line bg-surface-muted rounded-b-lg flex items-center gap-2.5"
          >
            <button
              type="button"
              aria-label="Import inventory file"
              onClick={() => setImportModalOpen(true)}
              className="btn-tactile inline-flex items-center justify-center w-9 h-9 rounded-md border border-line bg-surface text-ink-muted hover:text-ink shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                attach_file
              </span>
            </button>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={
                ollamaOnline
                  ? 'Ask about products, forecasts, MAE, risks, or reorder quantities...'
                  : 'Local Ollama/qwen3:4b unavailable — check status banner above'
              }
              aria-label="Ask AI Business Advisor"
              maxLength={2000}
              className="flex-1 min-w-0 px-3.5 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink placeholder:text-ink-muted focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
            />
            <button
              type="submit"
              disabled={isLoading || !inputValue.trim() || !ollamaOnline}
              className="btn-tactile inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <span>Ask</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>
          </form>
        </div>

        {/* Right: Suggested Questions, Key Business Signals & Conversation History */}
        <aside aria-label="Advisor sidebar" className="lg:col-span-4 flex flex-col gap-6">
          <div className="editorial-card border border-line rounded-lg bg-surface p-5 flex flex-col gap-3.5">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-display text-section-title text-ink">Suggested Questions</h2>
              <p className="font-body text-body-sm text-ink-muted">Live prompts grounded in your PostgreSQL metrics.</p>
            </div>

            <div className="flex flex-col gap-2">
              {SIDEBAR_SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={isLoading || !ollamaOnline}
                  onClick={() => void sendQuestion(q)}
                  className="group w-full text-left px-3.5 py-2.5 rounded-md border border-line bg-surface hover:bg-surface-muted hover:border-line-strong transition-all flex items-center justify-between gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <span className="font-label text-label-sm text-ink">{q}</span>
                  <span
                    className="material-symbols-outlined text-[16px] text-ink-muted group-hover:text-ink group-hover:translate-x-0.5 transition-all shrink-0"
                    aria-hidden="true"
                  >
                    chevron_right
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="editorial-card border border-line rounded-lg bg-surface p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-section-title text-ink">Live Key Signals</h2>
              <span className="font-mono text-mono-sm text-ink-muted">
                {signals.snapshotDate || 'Snapshot N/A'}
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={isLoading || !ollamaOnline}
                onClick={() => void sendQuestion('Which products are at critical stockout risk and why?')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <span className="font-label text-label-md text-danger">
                  {signals.criticalCount !== null
                    ? `${signals.criticalCount} critical stockout SKUs`
                    : 'Check stockout risk signals'}
                </span>
                <span className="font-body text-body-sm text-ink-muted">
                  {signals.negativeCount !== null
                    ? `Includes ${signals.negativeCount} negative stock reconciliation alerts.`
                    : 'Click to ask Qwen about critical inventory risks.'}
                </span>
              </button>

              <button
                type="button"
                disabled={isLoading || !ollamaOnline}
                onClick={() => void sendQuestion('Explain my top reorder recommendations and estimated purchase cost.')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <span className="font-label text-label-md text-ink">
                  {signals.reorderCount !== null
                    ? `${signals.reorderCount} SKUs need reorder (${formatCompactINR(signals.reorderCost || 0)})`
                    : 'Review draft reorder plan'}
                </span>
                <span className="font-body text-body-sm text-ink-muted">
                  Ask Qwen to prioritize urgent orders and suppliers.
                </span>
              </button>

              <button
                type="button"
                disabled={isLoading || !ollamaOnline}
                onClick={() => void sendQuestion('Which products have excess or dead stock and how much capital is tied up?')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <span className="font-label text-label-md text-accent">
                  {signals.excessDeadCapital !== null
                    ? `${formatCompactINR(signals.excessDeadCapital)} excess & dead stock`
                    : 'Check excess & dead stock capital'}
                </span>
                <span className="font-body text-body-sm text-ink-muted">
                  {signals.excessDeadCount !== null
                    ? `Across ${signals.excessDeadCount} overstocked or stagnant products.`
                    : 'Identify capital locked in slow inventory.'}
                </span>
              </button>
            </div>
          </div>

          <div className="editorial-card border border-line rounded-lg bg-surface p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-section-title text-ink">Conversation History</h2>
              <span className="font-mono text-[11px] text-ink-muted">{conversations.length} saved</span>
            </div>
            {conversations.length === 0 ? (
              <p className="font-body text-body-sm text-ink-muted">
                Your persisted Qwen conversations appear here.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-[220px] overflow-y-auto">
                {conversations.map((c) => {
                  const isActive = c.conversation_id === activeConvId;
                  return (
                    <div
                      key={c.conversation_id}
                      onClick={() => void loadConversationMessages(c.conversation_id)}
                      className={`group px-3 py-2 rounded-md border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-surface-muted border-ink/40'
                          : 'bg-surface border-line hover:bg-surface-muted'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-label text-label-sm text-ink truncate">
                          {c.title || `Session #${c.conversation_id}`}
                        </div>
                        <div className="font-mono text-[11px] text-ink-subtle truncate">
                          {c.message_count ?? 0} messages
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete conversation ${c.title || c.conversation_id}`}
                        onClick={(e) => void handleDeleteConversation(c.conversation_id, e)}
                        className="opacity-60 group-hover:opacity-100 text-ink-muted hover:text-danger p-1 rounded cursor-pointer"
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
        </aside>
      </section>
    </>
  );
};
