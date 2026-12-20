import React, { useState } from 'react';
import { AuthLivePreview } from '../components/AuthLivePreview';
import { useCompass } from '../context/CompassContext';

export const LoginPage: React.FC = () => {
  const { signIn, navigate } = useCompass();
  const [email, setEmail] = useState('zisan.shaikh@example.com');
  const [password, setPassword] = useState('Compass@2026');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [infoNote, setInfoNote] = useState<string | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorNote(null);
    setInfoNote(null);
    setIsSubmitting(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'Unable to sign in. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen lg:h-dvh lg:overflow-hidden grid grid-cols-1 lg:grid-cols-12 bg-surface text-ink font-body antialiased">
      {/* Left Editorial Hero & Live Product Showcase */}
      <section
        aria-label="Compass overview"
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
              <span>Demand Forecasting · Stockout &amp; Cost Alerts</span>
            </div>

            <h1 className="font-display text-[34px] xl:text-[42px] leading-[1.08] tracking-[-0.03em] font-bold text-ink text-balance">
              Stop guessing stock.
              <br />
              Order what <span className="text-accent">actually sells.</span>
            </h1>

            <p className="font-body text-[15px] leading-[1.55] text-ink-muted text-pretty max-w-[465px]">
              Turn your Tally or CSV exports into instant stockout warnings, supplier cost-hike alerts, and ready-to-send
              purchase orders.
            </p>
          </div>

          {/* High-Impact Customer Proof Strip */}
          <div className="grid grid-cols-3 border-y border-line-strong/70 divide-x divide-line-strong/70 py-3">
            <div className="pr-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-ink tracking-tight tabular-nums">
                38%
              </span>
              <span className="font-body text-[12px] text-ink-muted">Fewer stockouts</span>
            </div>
            <div className="px-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-ink tracking-tight tabular-nums">
                2 min
              </span>
              <span className="font-body text-[12px] text-ink-muted">CSV / Tally setup</span>
            </div>
            <div className="pl-4 flex flex-col gap-0.5">
              <span className="font-mono text-[20px] xl:text-[22px] font-semibold text-accent tracking-tight tabular-nums">
                1-click
              </span>
              <span className="font-body text-[12px] text-ink-muted">Supplier PO export</span>
            </div>
          </div>
        </div>

        {/* Framed Live Product Preview Loop */}
        <div className="relative z-10">
          <AuthLivePreview mode="login" />
        </div>
      </section>

      {/* Right Sign-In Form Column (Still & Scroll-Locked on Desktop) */}
      <main className="lg:col-span-6 bg-surface px-8 py-8 lg:px-14 lg:py-10 flex flex-col justify-center">
        <div className="animate-page-enter w-full max-w-[400px] mx-auto flex flex-col gap-5">
          <header className="flex flex-col gap-1">
            <h2 className="font-display text-page-title text-ink">Welcome back</h2>
            <p className="font-body text-body-md text-ink-muted">Sign in to continue to Compass.</p>
          </header>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="login-email" className="font-label text-label-md text-ink">
                Email address
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[18px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  mail
                </span>
                <input
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full pl-10 pr-3 py-2.5 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-md text-ink placeholder:text-ink-subtle focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="login-password" className="font-label text-label-md text-ink">
                Password
              </label>
              <div className="relative">
                <span
                  className="material-symbols-outlined text-[18px] text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  lock
                </span>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full pl-10 pr-10 py-2.5 rounded-md border border-line hover:border-line-strong bg-surface font-body text-body-md text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  aria-label="Toggle password visibility"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded-sm border-line-strong text-ink focus:ring-ink"
                />
                <span className="font-body text-body-sm text-ink-muted">Remember me</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setInfoNote(`Password reset instructions have been prepared for ${email || 'your account'}.`)
                }
                className="font-label text-label-sm text-ink-muted hover:text-ink underline underline-offset-4 cursor-pointer"
              >
                Forgot password?
              </button>
            </div>

            {errorNote && (
              <div className="animate-step-in px-3 py-2 rounded-md bg-danger-soft border border-danger/20 font-body text-body-sm text-danger">
                {errorNote}
              </div>
            )}

            {infoNote && (
              <div className="animate-step-in px-3 py-2 rounded-md bg-surface-muted border border-line font-body text-body-sm text-ink">
                {infoNote}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="btn-tactile w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-ink text-surface font-label text-label-md hover:opacity-90 disabled:opacity-60 transition-opacity mt-1 cursor-pointer"
            >
              <span>{isSubmitting ? 'Signing in…' : 'Sign in'}</span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                arrow_forward
              </span>
            </button>

            <p className="font-body text-body-sm text-ink-muted text-center pt-1">
              New to Compass?
              <button
                type="button"
                onClick={() => navigate('signup')}
                className="font-label text-ink hover:text-accent underline underline-offset-4 ml-1 cursor-pointer"
              >
                Create an account
              </button>
            </p>
          </form>

          <p className="font-body text-label-sm text-ink-muted text-center text-pretty">
            By signing in, you agree to our{' '}
            <button
              type="button"
              onClick={() => setInfoNote('Compass Terms of Service: Standard B2B inventory workspace terms apply.')}
              className="text-ink underline underline-offset-2 cursor-pointer"
            >
              Terms of Service
            </button>{' '}
            and{' '}
            <button
              type="button"
              onClick={() => setInfoNote('Compass Privacy Policy: Your Tally and CSV records remain private.')}
              className="text-ink underline underline-offset-2 cursor-pointer"
            >
              Privacy Policy
            </button>
            .
          </p>
        </div>
      </main>
    </div>
  );
};
