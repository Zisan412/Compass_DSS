import React, { useState } from 'react';
import { AuthLivePreview } from '../components/AuthLivePreview';
import { useCompass } from '../context/CompassContext';

export const SignupPage: React.FC = () => {
  const { signUp, navigate } = useCompass();
  const [fullName, setFullName] = useState('Zisan Shaikh');
  const [businessName, setBusinessName] = useState('ABC Electronics');
  const [email, setEmail] = useState('zisan.shaikh@example.com');
  const [password, setPassword] = useState('Compass@2026');
  const [showPassword, setShowPassword] = useState(false);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasMinLen = password.length >= 8;
  const hasAlnum = /[A-Za-z]/.test(password) && /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorNote(null);
    setIsSubmitting(true);
    try {
      await signUp({ fullName, businessName, email, password });
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen lg:h-dvh lg:overflow-hidden grid grid-cols-1 lg:grid-cols-12 bg-surface text-ink font-body antialiased">
      {/* Left Editorial Hero & Live Product Showcase */}
      <section
        aria-label="Compass onboarding overview"
        className="relative lg:col-span-6 bg-rail border-b lg:border-b-0 lg:border-r border-line px-8 py-8 lg:px-12 xl:px-14 lg:py-9 flex flex-col justify-between gap-6 overflow-hidden"
      >
        {/* Subtle Architectural Dot Grid + Soft Warm Teal Ambient Wash */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45"
          style={{
            backgroundImage: 'radial-gradient(#CFCBC3 1px, transparent 1px)',
            backgroundSize: '22px 22px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 88% 12%, rgba(15, 118, 110, 0.09) 0%, rgba(242, 240, 236, 0) 54%)',
          }}
        />

        {/* Top Brand Lockup */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-ink text-surface flex items-center justify-center shrink-0 shadow-[0_2px_6px_rgba(20,20,23,0.18)]">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                explore
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="font-display text-[15.5px] text-ink font-bold tracking-[-0.02em]">Compass</span>
              <span className="w-px h-3.5 bg-line-strong" aria-hidden="true" />
              <span className="font-body text-label-sm text-ink-muted">Inventory Intelligence</span>
            </div>
          </div>
        </div>

        {/* Commanding Editorial Copy + Proof Strip */}
        <div className="relative z-10 max-w-[540px] flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            <div className="inline-flex items-center gap-2 self-start px-2.5 py-1 rounded-md bg-surface/90 border border-line font-mono text-[11.5px] text-ink-muted">
              <span className="w-1.5 h-1.5 rounded-full bg-accent animate-sync-pulse" />
              <span>Smarter Inventory · Stronger Margins</span>
            </div>

            <h1 className="font-display text-[34px] xl:text-[42px] leading-[1.08] tracking-[-0.03em] font-bold text-ink text-balance">
              Turn your ledger into
              <br />
              <span className="text-accent">smarter stock decisions.</span>
            </h1>

            <p className="font-body text-[15px] leading-[1.55] text-ink-muted text-pretty max-w-[465px]">
              Go from raw Tally or CSV files to 60-day demand forecasts, supplier hike alerts, and exact reorder quantities
              in minutes.
            </p>
          </div>

          {/* High-Impact Customer Proof Strip */}
          <div className="grid grid-cols-3 border-y border-line-strong/70 divide-x divide-line-strong/70 py-3">
            <div className="pr-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-ink tracking-tight tabular-nums">
                2 min
              </span>
              <span className="font-body text-[12px] text-ink-muted">No-code CSV import</span>
            </div>
            <div className="px-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-ink tracking-tight tabular-nums">
                60-day
              </span>
              <span className="font-body text-[12px] text-ink-muted">Demand outlook</span>
            </div>
            <div className="pl-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-accent tracking-tight tabular-nums">
                100%
              </span>
              <span className="font-body text-[12px] text-ink-muted">Private business data</span>
            </div>
          </div>
        </div>

        {/* Framed Live Product Preview Loop */}
        <div className="relative z-10">
          <AuthLivePreview mode="signup" />
        </div>
      </section>

      {/* Right Sign-Up Form Column (Compact & Scroll-Locked on Desktop) */}
      <main className="lg:col-span-6 bg-surface px-8 py-7 lg:px-14 lg:py-8 flex flex-col justify-center">
        <div className="animate-page-enter w-full max-w-[400px] mx-auto flex flex-col gap-4">
          <header className="flex flex-col gap-0.5">
            <h2 className="font-display text-page-title text-ink">Create your account</h2>
            <p className="font-body text-body-sm text-ink-muted">Get started with Compass in a few steps.</p>
          </header>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="su-name" className="font-label text-label-sm text-ink">
                Full name
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[17px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  person
                </span>
                <input
                  id="su-name"
                  type="text"
                  placeholder="Enter your full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="su-business" className="font-label text-label-sm text-ink">
                Business name
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[17px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  storefront
                </span>
                <input
                  id="su-business"
                  type="text"
                  placeholder="Your shop or company name"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="su-email" className="font-label text-label-sm text-ink">
                Email address
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[17px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  mail
                </span>
                <input
                  id="su-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full pl-9 pr-3 py-2 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="su-password" className="font-label text-label-sm text-ink">
                Password
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[17px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  lock
                </span>
                <input
                  id="su-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full pl-9 pr-9 py-2 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  aria-label="Toggle password visibility"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            {/* Compact Live Password Strength Checklist */}
            <div className="bg-surface-muted border border-line rounded-md px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              <div
                className={`inline-flex items-center gap-1.5 font-body text-[12px] ${hasMinLen ? 'text-ok' : 'text-ink-muted'}`}
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                  {hasMinLen ? 'check_circle' : 'radio_button_unchecked'}
                </span>
                <span>8+ chars</span>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 font-body text-[12px] ${hasAlnum ? 'text-ok' : 'text-ink-muted'}`}
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                  {hasAlnum ? 'check_circle' : 'radio_button_unchecked'}
                </span>
                <span>Letter &amp; number</span>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 font-body text-[12px] ${hasSpecial ? 'text-ok' : 'text-ink-muted'}`}
              >
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                  {hasSpecial ? 'check_circle' : 'radio_button_unchecked'}
                </span>
                <span>Special char</span>
              </div>
            </div>

            {errorNote && (
              <div className="animate-step-in px-3 py-2 rounded-md bg-danger-soft border border-danger/20 font-body text-body-sm text-danger">
                {errorNote}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="btn-tactile w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 transition-opacity mt-0.5 cursor-pointer"
            >
              <span>{isSubmitting ? 'Creating account…' : 'Create account'}</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>

            <p className="font-body text-body-sm text-ink-muted text-center pt-1">
              Already have an account?
              <button
                type="button"
                onClick={() => navigate('login')}
                className="font-label text-ink hover:text-accent underline underline-offset-4 ml-1 cursor-pointer"
              >
                Sign in
              </button>
            </p>
          </form>

          <div className="text-center font-mono text-[11.5px] text-ink-muted pt-1">
            No credit card required · 14-day Pro trial
          </div>
        </div>
      </main>
    </div>
  );
};
