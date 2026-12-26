import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { type LatestAnalyticsResponse, getLatestAnalyticsApi } from '../api/analytics';
import { getStoredTokens } from '../api/client';
import { useCompass } from '../context/CompassContext';

const STARTER_QUESTIONS = [
  'What should I order today?',
  'Which stock is stuck?',
  'Which items need a recount?',
  'Top sellers?',
];

export const AdvisorPage: React.FC = () => {
  const { isAuthenticated, navigate, showToast } = useCompass();

  const [advisorStatus, setAdvisorStatus] = useState<AdvisorStatusResponse | null>(null);
  const [conversations, setConversations] = useState<AdvisorConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AdvisorMessageItem[]>([]);
  const [analyticsLatest, setAnalyticsLatest] = useState<LatestAnalyticsResponse | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const endOfMessagesRef = useRef<HTMLDivElement | null>(null);
  const historyMenuRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback(() => {
    window.setTimeout(() => {
      endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);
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
      return;
    }

    setInitializing(true);
    setApiError(null);
    try {
      const [statusRes, convsRes, p5Res] = await Promise.all([
        getAdvisorStatusApi(),
        listConversationsApi(),
        getLatestAnalyticsApi().catch(() => null),
      ]);
      setAdvisorStatus(statusRes);
      const convList = convsRes.conversations || [];
      setConversations(convList);
      setAnalyticsLatest(p5Res);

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
      setApiError(
        err instanceof Error
          ? err.message
          : 'Unable to connect to the local Stock Advisor service.',
      );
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

  const ollamaOnline = Boolean(advisorStatus?.ollama.ready);
  const modelUnavailable = advisorStatus !== null && !ollamaOnline;

  if (!isAuthenticated) {
    return (
      <div className="w-full max-w-[760px] mx-auto flex flex-col gap-8">
        <header className="border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink">Stock Advisor</h1>
        </header>
        <section className="py-12 flex flex-col items-start gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Sign in to use Stock Advisor</h2>
            <p className="font-body text-body-md text-ink-muted">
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
    <div className="w-full max-w-[760px] mx-auto flex flex-col min-h-[calc(100vh-3rem)] lg:min-h-[calc(100vh-3.5rem)]">
      {/* Minimal Header */}
      <header className="border-b border-line pb-4 flex items-center justify-between gap-3">
        <h1 className="font-display text-page-title text-ink">Stock Advisor</h1>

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
            className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink whitespace-nowrap cursor-pointer"
          >
            New chat
          </button>
        </div>
      </header>

      {/* Local Model Not Running Banner */}
      {modelUnavailable && (
        <div
          role="alert"
          className="mt-5 border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex flex-col gap-1"
        >
          <p className="font-label text-label-sm text-danger">
            Local model is not running
          </p>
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

      {/* Request / Init Error Banner */}
      {apiError && (
        <div
          role="alert"
          className="mt-4 border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex flex-col gap-1"
        >
          <p className="font-label text-label-sm text-danger">
            Could not get a response
          </p>
          <p className="font-body text-body-sm text-ink">{apiError}</p>
        </div>
      )}

      {/* Chat Thread */}
      <section aria-label="Conversation" className="flex-1 flex flex-col gap-6 py-8">
        {initializing && messages.length === 0 ? (
          <p className="font-body text-body-sm text-ink-muted">Loading conversation…</p>
        ) : messages.length === 0 && !isLoading ? (
          <div className="my-auto py-8 flex flex-col items-center text-center gap-6">
            <h2 className="font-display text-section-title text-ink">
              Ask about your stock
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-[560px]">
              {STARTER_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  disabled={isLoading || !ollamaOnline}
                  onClick={() => void sendQuestion(question)}
                  className="btn-tactile text-left px-4 py-3 rounded-lg border border-line bg-surface hover:bg-surface-muted hover:border-line-strong font-body text-body-md text-ink transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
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
                  className="animate-msg-in max-w-[700px] font-body text-body-md text-ink leading-relaxed whitespace-pre-wrap"
                >
                  {msg.message_text}
                </div>
              );
            })}

            {isLoading && (
              <div
                role="status"
                aria-live="polite"
                className="animate-msg-in flex flex-col gap-0.5"
              >
                <span className="font-body text-body-md text-ink-muted animate-pulse">
                  Thinking...
                </span>
                <span className="font-body text-label-sm text-ink-subtle">
                  The local model can take a moment to reply.
                </span>
              </div>
            )}

            <div ref={endOfMessagesRef} />
          </div>
        )}
      </section>

      {/* Bottom Fixed Input Bar aligned to the 760px column */}
      <div className="sticky bottom-0 z-20 mt-auto -mb-6 lg:-mb-7 pt-3 pb-5 lg:pb-6 bg-surface border-t border-line">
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
    </div>
  );
};
