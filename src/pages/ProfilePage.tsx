import React, { useCallback, useEffect, useState } from 'react';
import { getLatestAnalyticsApi } from '../api/analytics';
import { type MeResponse, getMeApi, updateMeApi } from '../api/auth';
import { getStoredTokens } from '../api/client';
import { type UploadBatchItem, listBatchesApi } from '../api/ingestion';
import { useCompass } from '../context/CompassContext';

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

function pickLatestBatch(batches: UploadBatchItem[]): UploadBatchItem | null {
  if (batches.length === 0) return null;
  return [...batches].sort((a, b) => {
    const ta = new Date(a.uploaded_at).getTime();
    const tb = new Date(b.uploaded_at).getTime();
    if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
    return b.batch_id - a.batch_id;
  })[0];
}

export const ProfilePage: React.FC = () => {
  const { isAuthenticated, refreshProfile, setImportModalOpen, navigate, logout, showToast } =
    useCompass();

  const [me, setMe] = useState<MeResponse | null>(null);
  const [latestBatch, setLatestBatch] = useState<UploadBatchItem | null>(null);
  const [stockDate, setStockDate] = useState<string | null>(null);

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
      setStockDate(null);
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
      const rawStockDate =
        analyticsSettled?.summary?.stock_snapshot_date ||
        analyticsSettled?.inventory_summary?.snapshot_date ||
        null;
      setStockDate(rawStockDate);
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

  if (!isAuthenticated || !getStoredTokens()) {
    return (
      <div className="w-full max-w-[640px] mx-auto flex flex-col gap-6">
        <header className="border-b border-line pb-4">
          <h1 className="font-display text-page-title text-ink">Profile</h1>
        </header>
        <section className="border border-line rounded-lg bg-surface p-8 flex flex-col items-start gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-section-title text-ink">Sign in to view your profile</h2>
            <p className="font-body text-body-md text-ink-muted">
              Sign in to manage your account, business details, and uploaded data.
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

  const formattedStockDate = formatDate(stockDate);
  const formattedUploadDate = formatDate(latestBatch?.uploaded_at);

  return (
    <div className="w-full max-w-[640px] mx-auto flex flex-col gap-6">
      {/* Top Identity Header */}
      <header className="flex items-center gap-4 border-b border-line pb-5">
        {initials ? (
          <div
            aria-hidden="true"
            className="w-12 h-12 rounded-full bg-ink text-surface flex items-center justify-center font-display text-[17px] font-semibold shrink-0"
          >
            {initials}
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="w-12 h-12 rounded-full bg-rail border border-line shrink-0"
          />
        )}
        <div className="min-w-0 flex flex-col gap-0.5">
          <h1 className="font-display text-page-title text-ink truncate">
            {userName || (loading ? 'Loading...' : 'Profile')}
          </h1>
          {/* Role is omitted because GET /api/auth/me/ does not return a role field */}
        </div>
      </header>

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

      {/* Card 1: Account */}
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
          <form onSubmit={(e) => void handleSaveAccount(e)} className="p-5 flex flex-col gap-4">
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

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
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
          <dl className="divide-y divide-line">
            {userName && (
              <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                <dt className="font-label text-label-sm text-ink-muted shrink-0">Name</dt>
                <dd className="font-body text-body-md text-ink text-right truncate">{userName}</dd>
              </div>
            )}
            {userEmail && (
              <div className="px-5 py-3.5 flex items-center justify-between gap-4">
                <dt className="font-label text-label-sm text-ink-muted shrink-0">Email</dt>
                <dd className="font-mono text-mono-sm text-ink text-right truncate">{userEmail}</dd>
              </div>
            )}
            {!loading && !userName && !userEmail && (
              <div className="px-5 py-4 font-body text-body-sm text-ink-muted">
                No account details returned.
              </div>
            )}
          </dl>
        )}

        {/* Change password (backed by PATCH /api/auth/me/ new_password) */}
        {changingPassword ? (
          <form
            onSubmit={(e) => void handleSavePassword(e)}
            className="px-5 py-4 border-t border-line bg-surface-muted/50 flex flex-col gap-3.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pf-new-password" className="font-label text-label-sm text-ink-muted">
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

            {passwordError && <p className="font-body text-body-sm text-danger">{passwordError}</p>}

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
        ) : (
          <div className="px-5 py-3.5 border-t border-line flex items-center justify-between gap-3">
            {me ? (
              <button
                type="button"
                onClick={() => {
                  setPasswordError(null);
                  setChangingPassword(true);
                }}
                className="btn-tactile font-label text-label-sm text-ink hover:underline cursor-pointer"
              >
                Change password
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              onClick={logout}
              className="btn-tactile px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-danger-soft hover:border-danger/30 font-label text-label-sm text-danger cursor-pointer"
            >
              Log out
            </button>
          </div>
        )}
      </section>

      {/* Card 2: Business */}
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

            {businessError && <p className="font-body text-body-sm text-danger">{businessError}</p>}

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
                <dt className="font-label text-label-sm text-ink-muted shrink-0">Business name</dt>
                <dd className="font-body text-body-md text-ink text-right truncate">
                  {businessName}
                </dd>
              </div>
            )}
            {businessLocation && (
              <div className="px-5 py-3.5 flex items-start justify-between gap-4">
                <dt className="font-label text-label-sm text-ink-muted shrink-0">Location</dt>
                <dd className="font-body text-body-md text-ink text-right">{businessLocation}</dd>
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

      {/* Card 3: Data */}
      <section className="border border-line rounded-lg bg-surface overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-3">
          <h2 className="font-display text-section-title text-ink">Data</h2>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="btn-tactile px-3.5 py-1.5 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-sm whitespace-nowrap cursor-pointer"
          >
            Import Data
          </button>
        </div>

        <dl className="divide-y divide-line">
          {latestBatch?.file_name && (
            <div className="px-5 py-3.5 flex items-center justify-between gap-4">
              <dt className="font-label text-label-sm text-ink-muted shrink-0">
                Last uploaded file
              </dt>
              <dd className="min-w-0 text-right">
                <div className="font-body text-body-md text-ink truncate">
                  {latestBatch.file_name}
                </div>
                {(latestBatch.dataset_type || formattedUploadDate) && (
                  <div className="font-mono text-[11px] text-ink-subtle">
                    {[latestBatch.dataset_type, formattedUploadDate].filter(Boolean).join(' · ')}
                  </div>
                )}
              </dd>
            </div>
          )}
          {formattedStockDate && (
            <div className="px-5 py-3.5 flex items-center justify-between gap-4">
              <dt className="font-label text-label-sm text-ink-muted shrink-0">Stock date</dt>
              <dd className="font-mono text-mono-sm text-ink text-right">{formattedStockDate}</dd>
            </div>
          )}
          {!loading && !latestBatch?.file_name && !formattedStockDate && (
            <div className="px-5 py-4 font-body text-body-sm text-ink-muted">
              No uploaded files or stock snapshot found.
            </div>
          )}
        </dl>
      </section>
    </div>
  );
};
