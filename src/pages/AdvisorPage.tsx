import React, { useRef, useState } from 'react';
import { CompassSpinner } from '../components/ImportLoadingOverlay';
import { useCompass } from '../context/CompassContext';
import type { AdvisorMessage } from '../types/compass';

const PROMPT_CHIPS = [
  'Which products are at risk of stockout?',
  'Suggest reorder quantities',
  'Why did sales increase in June?',
  'How can I reduce slow-moving stock?',
];

const SIDEBAR_SUGGESTED_QUESTIONS = [
  'Which products had a supplier price hike?',
  'Which products should I reorder this week?',
  'Why did sales increase in June?',
  'How can I reduce my slow-moving stock?',
];

export const AdvisorPage: React.FC = () => {
  const {
    skus,
    company,
    advisorMessages,
    setAdvisorMessages,
    resetAdvisorMessages,
    openSkuDrawer,
    setImportModalOpen,
  } = useCompass();

  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const isProductQueued = (productName: string) =>
    skus.some((s) => s.name.toLowerCase() === productName.toLowerCase() && s.queuedPo);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isLoading) return;

    setApiError(null);
    const userMsg: AdvisorMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      meta: 'You',
    };

    setAdvisorMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setIsLoading(true);

    try {
      const response = await fetch('/api/advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          companyName: company.name,
          inventoryContext: skus.map((s) => ({
            name: s.name,
            skuCode: s.skuCode,
            category: s.category,
            supplier: s.supplier,
            currentStock: s.currentStock,
            demand15d: s.demand15d,
            status: s.status,
            recommendedQty: s.recommendedQty,
            unitCost: s.unitCost,
            costChangePct: s.costChangePct,
            estOrderValue: s.estOrderValue,
            excessValue: s.excessValue,
          })),
        }),
      });

      const data = (await response.json()) as { answer?: string; error?: string };

      if (!response.ok || !data.answer) {
        const msg = data.error || `Advisor request failed (${response.status}).`;
        setApiError(msg);
        setIsLoading(false);
        return;
      }

      const replyMsg: AdvisorMessage = {
        id: `adv-${Date.now()}`,
        role: 'assistant',
        content: data.answer,
        meta: 'Compass Advisor · Just now',
      };

      setAdvisorMessages((prev) => [...prev, replyMsg]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach Stock Advisor service.');
    } finally {
      setIsLoading(false);
      window.setTimeout(() => {
        if (threadRef.current) {
          threadRef.current.scrollTop = threadRef.current.scrollHeight;
        }
      }, 50);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(inputValue);
  };

  return (
    <>
      {/* Calm Editorial Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Stock Advisor</h1>
          <p className="font-body text-body-md text-ink-muted text-pretty">
            Ask plain-English questions about your stockouts, supplier price hikes, and reorder plan.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-muted border border-line font-mono text-mono-sm text-ink-muted whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-ok animate-sync-pulse" />
            Oct 2026 Data
          </span>
          <button
            type="button"
            onClick={() => {
              resetAdvisorMessages();
              setApiError(null);
            }}
            className="btn-tactile inline-flex items-center justify-center px-3 py-1.5 rounded-md border border-line hover:border-line-strong bg-surface text-ink-muted hover:text-ink hover:bg-canvas font-label text-label-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Reset Chat</span>
          </button>
        </div>
      </header>

      {/* Asymmetric 2-Column Workspace */}
      <section aria-label="Stock Advisor workspace" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Plain-English Conversation Card */}
        <div className="editorial-card lg:col-span-8 border border-line rounded-lg bg-surface flex flex-col">
          {/* Card Header */}
          <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-rail border border-line text-ink flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  explore
                </span>
              </div>
              <div>
                <h2 className="font-display text-section-title text-ink">Compass Stock Advisor</h2>
                <p className="font-body text-label-sm text-ink-muted">
                  Grounded in {company.name} · Oct 2026 upload
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-accent-soft text-accent font-label text-label-sm">
              {isLoading ? 'Analyzing...' : 'Ready'}
            </span>
          </div>

          {/* Message Thread */}
          <div ref={threadRef} className="p-6 flex flex-col gap-5">
            {advisorMessages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="animate-msg-in flex justify-end">
                    <div className="max-w-[85%] px-4 py-2.5 rounded-lg bg-ink text-surface font-body text-body-md">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  className="animate-msg-in flex flex-col gap-3.5 bg-surface-muted border border-line rounded-lg p-4"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-label text-label-sm text-accent">Compass Advisor</span>
                    <span className="font-mono text-mono-sm text-ink-muted">
                      {msg.meta.replace('Compass Advisor', '').trim()}
                    </span>
                  </div>

                  <p className="font-body text-body-md text-ink text-pretty whitespace-pre-line">{msg.content}</p>

                  {msg.showChips && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {PROMPT_CHIPS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void sendQuestion(prompt)}
                          className="btn-tactile px-3 py-1.5 rounded-md bg-surface border border-line text-ink font-label text-label-sm hover:border-line-strong hover:bg-canvas transition-colors text-left cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.tableRows && msg.tableRows.length > 0 && (
                    <div className="border border-line rounded-md overflow-x-auto bg-surface">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-surface-muted border-b border-line">
                          <tr>
                            <th scope="col" className="pl-3.5 pr-2 py-2.5 font-label text-label-sm text-ink-muted">
                              Product
                            </th>
                            <th
                              scope="col"
                              className="px-2 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                            >
                              Current Stock
                            </th>
                            <th
                              scope="col"
                              className="px-2 py-2.5 font-label text-label-sm text-ink-muted text-right whitespace-nowrap"
                            >
                              15d Demand
                            </th>
                            <th
                              scope="col"
                              className="px-2 py-2.5 font-label text-label-sm text-ink-muted whitespace-nowrap"
                            >
                              Days Left
                            </th>
                            <th scope="col" className="pl-2 pr-3.5 py-2.5 font-label text-label-sm text-ink-muted text-right">
                              Action
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {msg.tableRows.map((r) => {
                            const queued = isProductQueued(r.product);
                            return (
                              <tr key={r.product} className="hover:bg-surface-muted transition-colors">
                                <td className="pl-3.5 pr-2 py-2.5 font-label text-label-md text-ink">{r.product}</td>
                                <td
                                  className={`px-2 py-2.5 font-mono text-mono-sm text-right tabular-nums ${
                                    r.currentStock === 0 ? 'text-danger' : 'text-ink'
                                  }`}
                                >
                                  {r.currentStock}
                                </td>
                                <td className="px-2 py-2.5 font-mono text-mono-sm text-ink text-right tabular-nums">
                                  {r.demand15d}
                                </td>
                                <td className="px-2 py-2.5">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-sm font-label text-label-sm whitespace-nowrap ${
                                      r.daysTone === 'danger'
                                        ? 'bg-danger-soft text-danger'
                                        : 'bg-warn-soft text-warn'
                                    }`}
                                  >
                                    {r.daysLeftLabel}
                                  </span>
                                </td>
                                <td className="pl-2 pr-3.5 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const matched = skus.find(
                                        (s) => s.name.toLowerCase() === r.product.toLowerCase(),
                                      );
                                      if (matched) {
                                        openSkuDrawer(matched.id, matched.recommendedQty);
                                      }
                                    }}
                                    className={`px-2.5 py-1 rounded-md text-surface font-label text-label-sm transition-colors whitespace-nowrap cursor-pointer ${
                                      queued ? 'bg-accent' : 'bg-ink hover:opacity-90'
                                    }`}
                                  >
                                    {queued ? 'Queued ✓' : 'Reorder'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {msg.footerNote && <p className="font-body text-body-sm text-ink-muted">{msg.footerNote}</p>}
                </div>
              );
            })}

            {isLoading && (
              <div className="animate-msg-in flex items-center gap-3 bg-surface-muted border border-line rounded-lg px-4 py-3.5 font-body text-body-sm text-ink-muted">
                <CompassSpinner size={24} />
                <span>Analyzing your Oct 2026 inventory ledger...</span>
              </div>
            )}

            {apiError && (
              <div className="animate-msg-in bg-danger-soft border border-danger/20 rounded-lg p-4 flex flex-col gap-1">
                <span className="font-label text-label-sm text-danger">Unable to fetch advisor response</span>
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
              aria-label="Attach inventory file"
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
              placeholder="Ask anything about your inventory, suppliers, or reorders..."
              aria-label="Ask Stock Advisor"
              className="flex-1 min-w-0 px-3.5 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink placeholder:text-ink-muted focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
            />
            <button
              type="submit"
              disabled={isLoading}
              className="btn-tactile inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <span>Ask</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>
          </form>
        </div>

        {/* Right: Suggested Questions + Key Signals */}
        <aside aria-label="Suggested questions and signals" className="lg:col-span-4 flex flex-col gap-6">
          <div className="editorial-card border border-line rounded-lg bg-surface p-5 flex flex-col gap-3.5">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-display text-section-title text-ink">Suggested Questions</h2>
              <p className="font-body text-body-sm text-ink-muted">Try these to get started.</p>
            </div>

            <div className="flex flex-col gap-2">
              {SIDEBAR_SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendQuestion(q)}
                  className="group w-full text-left px-3.5 py-2.5 rounded-md border border-line bg-surface hover:bg-surface-muted hover:border-line-strong transition-all flex items-center justify-between gap-2 cursor-pointer"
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
              <h2 className="font-display text-section-title text-ink">Key Signals</h2>
              <span className="font-mono text-mono-sm text-ink-muted">Last 30 days</span>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => void sendQuestion('Which products are at risk of stockout?')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors cursor-pointer"
              >
                <span className="font-label text-label-md text-danger">8 products may run out of stock</span>
                <span className="font-body text-body-sm text-ink-muted">
                  Based on current stock and 15-day demand.
                </span>
              </button>
              <button
                type="button"
                onClick={() => void sendQuestion('Why did sales increase in June?')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors cursor-pointer"
              >
                <span className="font-label text-label-md text-ok">Sales expected to rise 18%</span>
                <span className="font-body text-body-sm text-ink-muted">
                  Forecasted for next month from recent trends.
                </span>
              </button>
              <button
                type="button"
                onClick={() => void sendQuestion('How can I reduce slow-moving stock?')}
                className="text-left bg-surface-muted border border-line hover:border-line-strong hover:bg-rail/60 rounded-md p-3.5 flex flex-col gap-1 transition-colors cursor-pointer"
              >
                <span className="font-label text-label-md text-accent">Release ₹ 18,060 in cash</span>
                <span className="font-body text-body-sm text-ink-muted">
                  By clearing excess stock across 3 slow SKUs.
                </span>
              </button>
            </div>
          </div>
        </aside>
      </section>
    </>
  );
};
