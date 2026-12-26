import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { type LatestAnalyticsResponse, getLatestAnalyticsApi } from '../api/analytics';
import { type MeResponse, getMeApi, updateMeApi } from '../api/auth';
import { getStoredTokens } from '../api/client';
import { type UploadBatchItem, listBatchesApi } from '../api/ingestion';
import { useCompass } from '../context/CompassContext';
import { formatCompactINR } from '../utils/formatters';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatMonthYear(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function pickLatestBatch(batches: UploadBatchItem[]): UploadBatchItem | null {
  if (batches.length === 0) return null;
  return [...batches].sort((a, b) => {
    const ta = new Date(a.uploaded_at).getTime();
    const tb = new Date(b.uploaded_at).getTime();
    if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
    return b.batch_id - a.batch_id;
  })[0];
}

interface StatCell {
  key: string;
  label: string;
  value: string;
  subline?: string;
}

export const ProfilePage: React.FC = () => {
  const { isAuthenticated, refreshProfile, setImportModalOpen, navigate, logout, showToast } =
    useCompass();

  const [me, setMe] = useState<MeResponse | null>(null);
  const [latestBatch, setLatestBatch] = useState<UploadBatchItem | null>(null);
  const [analytics, setAnalytics] = useState<LatestAnalyticsResponse | null>(null);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Account edit (full_name & email save via PATCH /api/auth/me/)
  const [editingAccount, setEditingAccount] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftEmail, setDraftEmail] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  // Change password (new_password saves via PATCH /api/auth/me/)
  const [changingPassword, setChangingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Business edit (business_name & address save via PATCH /api/auth/me/)
  const [editingBusiness, setEditingBusiness] = useState(false);
  const [draftBusinessName, setDraftBusinessName] = useState('');
  const [draftLocation, setDraftLocation] = useState('');
  const [savingBusiness, setSavingBusiness] = useState(false);
  const [businessError, setBusinessError] = useState<string | null>(null);

  const loadProfileData = useCallback(async () => {
    if (!isAuthenticated || !getStoredTokens()) {
      setMe(null);
      setLatestBatch(null);
      setAnalytics(null);
      setLoadError(null);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const [meRes, batchesSettled, analyticsSettled] = await Promise.all([
        getMeApi(),
        listBatchesApi().then(
          (res) => res.batches || [],
          () => [] as UploadBatchItem[],
        ),
        getLatestAnalyticsApi().catch(() => null),
      ]);

      setMe(meRes);
      setLatestBatch(pickLatestBatch(batchesSettled));
      setAnalytics(analyticsSettled);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load profile details.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadProfileData();
  }, [loadProfileData]);

  const startAccountEdit = () => {
    if (!me) return;
    setDraftName(me.user.full_name || '');
    setDraftEmail(me.user.email || '');
    setAccountError(null);
    setEditingAccount(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAccount) return;
    setAccountError(null);
    setSavingAccount(true);
    try {
      const updated = await updateMeApi({
        full_name: draftName.trim(),
        email: draftEmail.trim(),
      });
      setMe(updated);
      setEditingAccount(false);
      void refreshProfile().catch(() => {});
      showToast('Account details saved.');
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to save account details.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPassword) return;
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await updateMeApi({ new_password: newPassword });
      setNewPassword('');
      setConfirmPassword('');
      setChangingPassword(false);
      showToast('Password updated.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const startBusinessEdit = () => {
    setDraftBusinessName(me?.business?.business_name || '');
    setDraftLocation(me?.business?.address || '');
    setBusinessError(null);
    setEditingBusiness(true);
  };

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBusiness) return;
    setBusinessError(null);
    setSavingBusiness(true);
    try {
      const updated = await updateMeApi({
        business_name: draftBusinessName.trim(),
        address: draftLocation.trim() || null,
      });
      setMe(updated);
      setEditingBusiness(false);
      void refreshProfile().catch(() => {});
      showToast('Business details saved.');
    } catch (err) {
      setBusinessError(err instanceof Error ? err.message : 'Unable to save business details.');
    } finally {
      setSavingBusiness(false);
    }
  };

  const statsCells = useMemo<StatCell[]>(() => {
    const summary = analytics?.has_analysis ? analytics.summary : null;
    if (!summary) return [];

    const cells: StatCell[] = [];

    if (typeof summary.unique_products === 'number' && Number.isFinite(summary.unique_products)) {
      cells.push({
        key: 'products',
        label: 'Products',
        value: summary.unique_products.toLocaleString('en-IN'),
      });
    }

    if (typeof summary.active_products === 'number' && Number.isFinite(summary.active_products)) {
      cells.push({
        key: 'active-skus',
        label: 'Active SKUs',
        value: summary.active_products.toLocaleString('en-IN'),
      });
    }

    if (typeof summary.total_stock_value === 'number' && Number.isFinite(summary.total_stock_value)) {
      cells.push({
        key: 'stock-value',
        label: 'Stock value',
        value: formatCompactINR(summary.total_stock_value, '—'),
      });
    }

    const startLabel = formatMonthYear(summary.sales_start_date);
    const endLabel = formatMonthYear(summary.sales_end_date);
    if (startLabel && endLabel) {
      cells.push({
        key: 'period',
        label: 'Data period',
        value: `${startLabel} – ${endLabel}`,
        subline:
          typeof summary.sales_months_covered === 'number' && summary.sales_months_covered > 0
            ? `${summary.sales_months_covered} months`
            : undefined,
      });
    } else if (typeof summary.sales_months_covered === 'number' && summary.sales_months_covered > 0) {
      cells.push({
        key: 'period',
        label: 'Data period',
        value: `${summary.sales_months_covered} months`,
      });
    }

    return cells;
  }, [analytics]);

  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <div className="w-full max-w-[900px] mx-auto flex flex-col gap-6">
        <header className="border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink">Profile</h1>
        </header>
        <section className="border border-line rounded-lg bg-surface p-8 flex flex-col items-start gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Sign in to view your profile</h2>
            <p className="font-body text-body-md text-ink-muted">
              Sign in to view your account, business details, and uploaded data.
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

  const userName = me?.user.full_name?.trim() || '';
  const userEmail = me?.user.email?.trim() || '';
  const initials = getInitials(userName);

  const businessName = me?.business?.business_name?.trim() || '';
  const businessLocation = me?.business?.address?.trim() || '';

  const stockDate =
    analytics?.summary?.stock_snapshot_date || analytics?.inventory_summary?.snapshot_date || null;
  const formattedStockDate = formatDate(stockDate);
  const formattedUploadDate = formatDate(latestBatch?.uploaded_at);

  const statGridColsClass =
    statsCells.length >= 4
      ? 'lg:grid-cols-4'
      : statsCells.length === 3
        ? 'lg:grid-cols-3'
        : statsCells.length === 2
          ? 'lg:grid-cols-2'
          : 'lg:grid-cols-1';

  return (
    <div className="w-full max-w-[900px] mx-auto flex flex-col gap-6">
      {/* Header Card with warm grey band and overlapping initials circle */}
      <section className="border border-line rounded-lg bg-surface overflow-hidden">
        <div className="h-20 bg-rail border-b border-line" />
        <div className="px-6 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-end gap-4 min-w-0">
            <div
              aria-hidden="true"
              className="-mt-10 w-20 h-20 rounded-full border-4 border-surface bg-ink text-surface flex items-center justify-center font-display text-[24px] font-semibold shrink-0"
            >
              {initials || ''}
            </div>
            <div className="min-w-0 flex flex-col gap-0.5 pb-0.5">
              <h1 className="font-display text-page-title text-ink truncate">
                {userName || (loading ? 'Loading...' : 'Profile')}
              </h1>
              {(businessName || userEmail) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-body text-body-sm text-ink-muted">
                  {businessName && <span className="truncate">{businessName}</span>}
                  {businessName && userEmail && <span aria-hidden="true">·</span>}
                  {userEmail && <span className="font-mono text-[12px] truncate">{userEmail}</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* API Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="border border-danger/25 rounded-lg bg-danger-soft px-4 py-3 flex items-center justify-between gap-3"
        >
          <span className="font-body text-body-sm text-danger">{loadError}</span>
          <button
            type="button"
            onClick={() => void loadProfileData()}
            className="font-label text-label-sm text-danger underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Stats Strip (Home style, only shown for API-provided fields) */}
      {statsCells.length > 0 && (
        <section
          aria-label="Inventory summary"
          className={`bg-surface border border-line rounded-lg grid grid-cols-1 sm:grid-cols-2 ${statGridColsClass} divide-y sm:divide-y-0 sm:divide-x divide-line`}
        >
          {statsCells.map((cell) => (
            <div key={cell.key} className="px-5 py-4 flex flex-col gap-1 min-w-0">
              <span className="font-label text-label-sm text-ink-muted whitespace-nowrap">
                {cell.label}
              </span>
              <span
                className={`${
                  cell.key === 'period'
                    ? 'font-display text-[15px] leading-[22px] font-semibold text-ink tabular-nums'
                    : 'font-mono text-kpi text-ink tabular-nums tracking-tight'
                } truncate`}
                title={cell.value}
              >
                {cell.value}
              </span>
              {cell.subline && (
                <span className="font-body text-body-sm text-ink-muted">{cell.subline}</span>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Two Columns Below: Left (Account + Business), Right (Data) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Left Column */}
        <div className="md:col-span-7 flex flex-col gap-6 min-w-0">
          {/* Account Card */}
          <section className="border border-line rounded-lg bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
              <h2 className="font-display text-section-title text-ink">Account</h2>
              {me && !editingAccount && (
                <button
                  type="button"
                  onClick={startAccountEdit}
                  className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink cursor-pointer"
                >
                  Edit
                </button>
              )}
            </div>

            {editingAccount ? (
              <form
                onSubmit={(e) => void handleSaveAccount(e)}
                className="p-5 flex flex-col gap-4 border-b border-line"
              >
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="pf-name" className="font-label text-label-sm text-ink-muted">
                    Name
                  </label>
                  <input
                    id="pf-name"
                    type="text"
                    required
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="pf-email" className="font-label text-label-sm text-ink-muted">
                    Email
                  </label>
                  <input
                    id="pf-email"
                    type="email"
                    required
                    value={draftEmail}
                    onChange={(e) => setDraftEmail(e.target.value)}
                    className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                </div>

                {accountError && <p className="font-body text-body-sm text-danger">{accountError}</p>}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingAccount(false)}
                    className="btn-tactile px-3.5 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingAccount}
                    className="btn-tactile px-4 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 disabled:opacity-60 font-label text-label-sm cursor-pointer"
                  >
                    {savingAccount ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="divide-y divide-line border-b border-line">
                {userName && (
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2.5 font-label text-label-sm text-ink-muted shrink-0">
                      <span
                        className="material-symbols-outlined text-[17px] text-ink-subtle"
                        aria-hidden="true"
                      >
                        person
                      </span>
                      <span>Name</span>
                    </dt>
                    <dd className="font-body text-body-md text-ink text-right truncate">
                      {userName}
                    </dd>
                  </div>
                )}

                {userEmail && (
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2.5 font-label text-label-sm text-ink-muted shrink-0">
                      <span
                        className="material-symbols-outlined text-[17px] text-ink-subtle"
                        aria-hidden="true"
                      >
                        mail
                      </span>
                      <span>Email</span>
                    </dt>
                    <dd className="font-mono text-mono-sm text-ink text-right truncate">
                      {userEmail}
                    </dd>
                  </div>
                )}

                {!loading && !userName && !userEmail && (
                  <div className="px-5 py-4 font-body text-body-sm text-ink-muted">
                    No account details returned.
                  </div>
                )}
              </dl>
            )}

            {/* Change password clickable row with arrow */}
            {me && !changingPassword && (
              <button
                type="button"
                onClick={() => {
                  setPasswordError(null);
                  setChangingPassword(true);
                }}
                className="w-full px-5 py-3.5 border-b border-line flex items-center justify-between gap-3 hover:bg-surface-muted transition-colors text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5 font-body text-body-md text-ink">
                  <span
                    className="material-symbols-outlined text-[17px] text-ink-subtle"
                    aria-hidden="true"
                  >
                    lock
                  </span>
                  <span>Change password</span>
                </span>
                <span
                  className="material-symbols-outlined text-[18px] text-ink-subtle"
                  aria-hidden="true"
                >
                  chevron_right
                </span>
              </button>
            )}

            {me && changingPassword && (
              <form
                onSubmit={(e) => void handleSavePassword(e)}
                className="px-5 py-4 border-b border-line bg-surface-muted/50 flex flex-col gap-3.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="pf-new-password"
                      className="font-label text-label-sm text-ink-muted"
                    >
                      New password
                    </label>
                    <input
                      id="pf-new-password"
                      type="password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="pf-confirm-password"
                      className="font-label text-label-sm text-ink-muted"
                    >
                      Confirm password
                    </label>
                    <input
                      id="pf-confirm-password"
                      type="password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:outline-none"
                    />
                  </div>
                </div>

                {passwordError && (
                  <p className="font-body text-body-sm text-danger">{passwordError}</p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setChangingPassword(false);
                      setNewPassword('');
                      setConfirmPassword('');
                      setPasswordError(null);
                    }}
                    className="btn-tactile px-3.5 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="btn-tactile px-4 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 disabled:opacity-60 font-label text-label-sm cursor-pointer"
                  >
                    {savingPassword ? 'Updating...' : 'Update password'}
                  </button>
                </div>
              </form>
            )}

            {/* Standalone Log out row at the bottom of Account */}
            <button
              type="button"
              onClick={logout}
              className="w-full px-5 py-3.5 flex items-center gap-2.5 font-label text-label-md text-danger hover:bg-danger-soft transition-colors text-left cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                logout
              </span>
              <span>Log out</span>
            </button>
          </section>

          {/* Business Card */}
          <section className="border border-line rounded-lg bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
              <h2 className="font-display text-section-title text-ink">Business</h2>
              {me && !editingBusiness && (
                <button
                  type="button"
                  onClick={startBusinessEdit}
                  className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink cursor-pointer"
                >
                  Edit
                </button>
              )}
            </div>

            {editingBusiness ? (
              <form onSubmit={(e) => void handleSaveBusiness(e)} className="p-5 flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="biz-name" className="font-label text-label-sm text-ink-muted">
                    Business name
                  </label>
                  <input
                    id="biz-name"
                    type="text"
                    required
                    value={draftBusinessName}
                    onChange={(e) => setDraftBusinessName(e.target.value)}
                    className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="biz-location" className="font-label text-label-sm text-ink-muted">
                    Location
                  </label>
                  <input
                    id="biz-location"
                    type="text"
                    value={draftLocation}
                    onChange={(e) => setDraftLocation(e.target.value)}
                    className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-md text-ink focus:border-ink focus:outline-none"
                  />
                </div>

                {businessError && (
                  <p className="font-body text-body-sm text-danger">{businessError}</p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
                  <button
                    type="button"
                    onClick={() => setEditingBusiness(false)}
                    className="btn-tactile px-3.5 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingBusiness}
                    className="btn-tactile px-4 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 disabled:opacity-60 font-label text-label-sm cursor-pointer"
                  >
                    {savingBusiness ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="divide-y divide-line">
                {businessName && (
                  <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <dt className="inline-flex items-center gap-2.5 font-label text-label-sm text-ink-muted shrink-0">
                      <span
                        className="material-symbols-outlined text-[17px] text-ink-subtle"
                        aria-hidden="true"
                      >
                        storefront
                      </span>
                      <span>Business name</span>
                    </dt>
                    <dd className="font-body text-body-md text-ink text-right truncate">
                      {businessName}
                    </dd>
                  </div>
                )}

                {businessLocation && (
                  <div className="px-5 py-3.5 flex items-start justify-between gap-4">
                    <dt className="inline-flex items-center gap-2.5 font-label text-label-sm text-ink-muted shrink-0">
                      <span
                        className="material-symbols-outlined text-[17px] text-ink-subtle"
                        aria-hidden="true"
                      >
                        location_on
                      </span>
                      <span>Location</span>
                    </dt>
                    <dd className="font-body text-body-md text-ink text-right">
                      {businessLocation}
                    </dd>
                  </div>
                )}

                {!loading && !businessName && !businessLocation && (
                  <div className="px-5 py-4 font-body text-body-sm text-ink-muted">
                    No business details returned.
                  </div>
                )}
              </dl>
            )}
          </section>
        </div>

        {/* Right Column: Data Card */}
        <div className="md:col-span-5 flex flex-col gap-6 min-w-0">
          <section className="border border-line rounded-lg bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="font-display text-section-title text-ink">Data</h2>
            </div>

            <dl className="divide-y divide-line">
              {latestBatch?.file_name && (
                <div className="px-5 py-3.5 flex items-start gap-3">
                  <span
                    className="material-symbols-outlined text-[18px] text-ink-subtle mt-0.5 shrink-0"
                    aria-hidden="true"
                  >
                    description
                  </span>
                  <div className="min-w-0 flex-1">
                    <dt className="font-label text-label-sm text-ink-muted">Last uploaded file</dt>
                    <dd className="font-body text-body-md text-ink truncate">
                      {latestBatch.file_name}
                    </dd>
                    {(latestBatch.dataset_type || formattedUploadDate) && (
                      <div className="font-mono text-[11px] text-ink-subtle">
                        {[latestBatch.dataset_type, formattedUploadDate]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {formattedStockDate && (
                <div className="px-5 py-3.5 flex items-start gap-3">
                  <span
                    className="material-symbols-outlined text-[18px] text-ink-subtle mt-0.5 shrink-0"
                    aria-hidden="true"
                  >
                    calendar_today
                  </span>
                  <div className="min-w-0 flex-1">
                    <dt className="font-label text-label-sm text-ink-muted">Stock date</dt>
                    <dd className="font-mono text-mono-sm text-ink">{formattedStockDate}</dd>
                  </div>
                </div>
              )}

              {!loading && !latestBatch?.file_name && !formattedStockDate && (
                <div className="px-5 py-4 font-body text-body-sm text-ink-muted">
                  No uploaded files or stock snapshot found.
                </div>
              )}
            </dl>

            <div className="px-5 py-4 border-t border-line bg-surface-muted/40">
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="btn-tactile w-full px-4 py-2 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-md cursor-pointer"
              >
                Import Data
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
