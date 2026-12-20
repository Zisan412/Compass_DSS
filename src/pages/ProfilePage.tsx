import React, { useEffect, useState } from 'react';
import { EditorialSelect } from '../components/EditorialSelect';
import { useCompass } from '../context/CompassContext';
import type { UserProfile, WorkspacePreferences } from '../types/compass';

type SettingsTab = 'account' | 'business' | 'preferences';

const SETTINGS_TABS: { id: SettingsTab; label: string; subtitle: string; icon: string }[] = [
  {
    id: 'account',
    label: 'Account & Security',
    subtitle: 'Personal info & password',
    icon: 'person',
  },
  {
    id: 'business',
    label: 'Business Details',
    subtitle: 'GST, address & data sync',
    icon: 'storefront',
  },
  {
    id: 'preferences',
    label: 'Preferences',
    subtitle: 'Defaults & regional format',
    icon: 'tune',
  },
];

export const ProfilePage: React.FC = () => {
  const {
    user,
    company,
    preferences,
    lastUploadLabel,
    isDemoCleared,
    updateUserProfile,
    updateCompanyProfile,
    changePassword,
    refreshProfile,
    updatePreferences,
    clearDemoData,
    restoreDemoData,
    navigate,
    logout,
    showToast,
  } = useCompass();

  useEffect(() => {
    void refreshProfile().catch(() => {
      // Handled by CompassProvider unauthorized listener when session expires
    });
  }, [refreshProfile]);

  const [activeTab, setActiveTab] = useState<SettingsTab>('account');

  const [editingAccount, setEditingAccount] = useState(false);
  const [accountDraft, setAccountDraft] = useState(user);

  const [changingPassword, setChangingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [editingBusiness, setEditingBusiness] = useState(false);
  const [businessDraft, setBusinessDraft] = useState(company);
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [savingBusiness, setSavingBusiness] = useState(false);
  const [businessError, setBusinessError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const startAccountEdit = () => {
    setAccountDraft(user);
    setAccountError(null);
    setEditingAccount(true);
  };

  const saveAccountEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAccount) return;
    setAccountError(null);
    setSavingAccount(true);
    try {
      await updateUserProfile(accountDraft);
      setEditingAccount(false);
      showToast('Account details saved.');
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Unable to save account details.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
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
      await changePassword(newPassword);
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
    setBusinessDraft(company);
    setBusinessError(null);
    setEditingBusiness(true);
  };

  const saveBusinessEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBusiness) return;
    setBusinessError(null);
    setSavingBusiness(true);
    try {
      await updateCompanyProfile(businessDraft);
      setEditingBusiness(false);
      showToast('Business details saved.');
    } catch (err) {
      setBusinessError(err instanceof Error ? err.message : 'Unable to save business details.');
    } finally {
      setSavingBusiness(false);
    }
  };

  return (
    <>
      {/* Calm Editorial Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-page-title text-ink">Profile &amp; Settings</h1>
          <p className="font-body text-body-md text-ink-muted text-pretty">
            Manage your account, business registration, and workspace defaults in one place.
          </p>
        </div>

        {/* Compact Account Identity Pill (no duplicated form text below) */}
        <div className="inline-flex items-center gap-3 px-3.5 py-2 rounded-lg bg-surface-muted border border-line shrink-0">
          <div className="w-8 h-8 rounded-full bg-ink text-surface flex items-center justify-center font-display text-label-sm font-semibold shrink-0">
            {user.initials}
          </div>
          <div className="min-w-0 leading-tight">
            <div className="font-label text-label-md text-ink font-semibold truncate">{user.fullName}</div>
            <div className="font-body text-[12px] text-ink-muted truncate">
              {company.name} · {user.role}
            </div>
          </div>
        </div>
      </header>

      {/* Clean 2-Column Settings Layout: Navigation (3 cols) + Single Focused Panel (9 cols) */}
      <div className="animate-stagger-1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Navigation */}
        <aside
          aria-label="Settings sections"
          className="lg:col-span-3 border border-line rounded-lg bg-surface p-2 flex flex-col gap-1"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setEditingAccount(false);
                  setEditingBusiness(false);
                  setChangingPassword(false);
                  setPasswordError(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition-all cursor-pointer border ${
                  active
                    ? 'bg-rail text-ink border-line/80 shadow-[0_1px_2px_rgba(20,20,23,0.04)]'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink border-transparent'
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[19px] shrink-0 ${
                    active ? 'text-ink' : 'text-ink-subtle'
                  }`}
                  aria-hidden="true"
                >
                  {tab.icon}
                </span>
                <div className="min-w-0">
                  <div className={`font-label text-label-md leading-snug ${active ? 'font-semibold text-ink' : ''}`}>
                    {tab.label}
                  </div>
                  <div className="font-body text-[11.5px] text-ink-muted truncate">{tab.subtitle}</div>
                </div>
              </button>
            );
          })}

          <div className="h-px bg-line my-1.5" />

          <button
            type="button"
            onClick={logout}
            className="btn-tactile w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-danger hover:bg-danger-soft font-label text-label-md transition-colors text-left cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px] shrink-0" aria-hidden="true">
              logout
            </span>
            <span>Sign Out</span>
          </button>
        </aside>

        {/* Right Focused Content Panel */}
        <div key={activeTab} className="animate-step-in lg:col-span-9 flex flex-col gap-5">
          {/* TAB 1: Account & Security */}
          {activeTab === 'account' && (
            <>
              <section className="editorial-card border border-line rounded-lg bg-surface overflow-hidden">
                <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-section-title text-ink">Account Details</h2>
                    <p className="font-body text-body-sm text-ink-muted">
                      Your name, contact details, and workspace permission level.
                    </p>
                  </div>
                  {!editingAccount && (
                    <button
                      type="button"
                      onClick={startAccountEdit}
                      className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink shrink-0 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                        edit
                      </span>
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {editingAccount ? (
                  <form onSubmit={saveAccountEdit} className="p-6 flex flex-col gap-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-name" className="font-label text-label-sm text-ink-muted">
                          Full Name
                        </label>
                        <input
                          id="pf-name"
                          type="text"
                          required
                          value={accountDraft.fullName}
                          onChange={(e) => setAccountDraft((p) => ({ ...p, fullName: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-email" className="font-label text-label-sm text-ink-muted">
                          Email Address
                        </label>
                        <input
                          id="pf-email"
                          type="email"
                          required
                          value={accountDraft.email}
                          onChange={(e) => setAccountDraft((p) => ({ ...p, email: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-phone" className="font-label text-label-sm text-ink-muted">
                          Phone Number
                        </label>
                        <input
                          id="pf-phone"
                          type="tel"
                          value={accountDraft.phone}
                          onChange={(e) => setAccountDraft((p) => ({ ...p, phone: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-mono text-mono-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-role" className="font-label text-label-sm text-ink-muted">
                          Workspace Role
                        </label>
                        <EditorialSelect
                          id="pf-role"
                          ariaLabel="Workspace Role"
                          size="lg"
                          value={accountDraft.role}
                          onChange={(v) =>
                            setAccountDraft((p) => ({ ...p, role: v as UserProfile['role'] }))
                          }
                          options={[
                            { value: 'Admin', label: 'Admin', hint: 'Full workspace & PO approval' },
                            { value: 'Manager', label: 'Manager', hint: 'Manage stock & purchase orders' },
                            { value: 'Viewer', label: 'Viewer', hint: 'Read-only analytics access' },
                          ]}
                          className="w-full"
                        />
                      </div>
                    </div>

                    {accountError && (
                      <p className="font-body text-label-sm text-danger">{accountError}</p>
                    )}

                    <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-line">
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
                        {savingAccount ? 'Saving…' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <dl className="divide-y divide-line">
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Full Name</dt>
                      <dd className="sm:col-span-2 font-body text-body-md text-ink font-medium">{user.fullName}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Email Address</dt>
                      <dd className="sm:col-span-2 font-mono text-mono-sm text-ink">{user.email}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Phone Number</dt>
                      <dd className="sm:col-span-2 font-mono text-mono-sm text-ink">{user.phone}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Role</dt>
                      <dd className="sm:col-span-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-rail border border-line font-label text-label-sm text-ink">
                          Owner · {user.role}
                        </span>
                      </dd>
                    </div>
                  </dl>
                )}
              </section>

              {/* Password & Security Card */}
              <section className="editorial-card border border-line rounded-lg bg-surface overflow-hidden">
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-md bg-surface-muted border border-line text-ink-muted flex items-center justify-center shrink-0 mt-0.5">
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        lock
                      </span>
                    </div>
                    <div>
                      <h2 className="font-display text-section-title text-ink">Password &amp; Security</h2>
                      <p className="font-body text-body-sm text-ink-muted">
                        Update your sign-in password to keep your inventory ledger secure.
                      </p>
                    </div>
                  </div>
                  {!changingPassword && (
                    <button
                      type="button"
                      onClick={() => {
                        setChangingPassword(true);
                        setPasswordError(null);
                      }}
                      className="btn-tactile px-3.5 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink shrink-0 cursor-pointer"
                    >
                      Change Password
                    </button>
                  )}
                </div>

                {changingPassword && (
                  <form
                    onSubmit={handlePasswordSubmit}
                    className="animate-step-in px-6 pb-5 pt-4 border-t border-line bg-surface-muted/40 flex flex-col gap-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-new-pw" className="font-label text-label-sm text-ink-muted">
                          New Password
                        </label>
                        <input
                          id="pf-new-pw"
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="pf-confirm-pw" className="font-label text-label-sm text-ink-muted">
                          Confirm Password
                        </label>
                        <input
                          id="pf-confirm-pw"
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                    </div>

                    {passwordError && (
                      <p className="font-body text-label-sm text-danger">{passwordError}</p>
                    )}

                    <div className="flex items-center justify-end gap-2.5">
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
                        {savingPassword ? 'Updating…' : 'Update Password'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            </>
          )}

          {/* TAB 2: Business Details */}
          {activeTab === 'business' && (
            <>
              <section className="editorial-card border border-line rounded-lg bg-surface overflow-hidden">
                <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-section-title text-ink">Business Profile</h2>
                    <p className="font-body text-body-sm text-ink-muted">
                      Shown on purchase order exports and inventory reports.
                    </p>
                  </div>
                  {!editingBusiness && (
                    <button
                      type="button"
                      onClick={startBusinessEdit}
                      className="btn-tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line bg-surface hover:bg-surface-muted font-label text-label-sm text-ink shrink-0 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                        edit
                      </span>
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {editingBusiness ? (
                  <form onSubmit={saveBusinessEdit} className="p-6 flex flex-col gap-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="co-name" className="font-label text-label-sm text-ink-muted">
                          Company Name
                        </label>
                        <input
                          id="co-name"
                          type="text"
                          required
                          value={businessDraft.name}
                          onChange={(e) => setBusinessDraft((c) => ({ ...c, name: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="co-type" className="font-label text-label-sm text-ink-muted">
                          Business Category
                        </label>
                        <EditorialSelect
                          id="co-type"
                          ariaLabel="Business Category"
                          size="lg"
                          value={businessDraft.businessType}
                          onChange={(v) => setBusinessDraft((c) => ({ ...c, businessType: v }))}
                          options={[
                            { value: 'Electronics & Appliances', label: 'Electronics & Appliances' },
                            { value: 'Wholesale Distribution', label: 'Wholesale Distribution' },
                            { value: 'General Retail', label: 'General Retail' },
                          ]}
                          className="w-full"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="co-gst" className="font-label text-label-sm text-ink-muted">
                          GST Number
                        </label>
                        <input
                          id="co-gst"
                          type="text"
                          value={businessDraft.gstNumber}
                          onChange={(e) => setBusinessDraft((c) => ({ ...c, gstNumber: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-mono text-mono-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="co-phone" className="font-label text-label-sm text-ink-muted">
                          Business Phone
                        </label>
                        <input
                          id="co-phone"
                          type="tel"
                          value={businessDraft.phone}
                          onChange={(e) => setBusinessDraft((c) => ({ ...c, phone: e.target.value }))}
                          className="px-3 py-2 rounded-md border border-line bg-surface font-mono text-mono-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="co-address" className="font-label text-label-sm text-ink-muted">
                        Registered Address
                      </label>
                      <input
                        id="co-address"
                        type="text"
                        value={businessDraft.address}
                        onChange={(e) => setBusinessDraft((c) => ({ ...c, address: e.target.value }))}
                        className="px-3 py-2 rounded-md border border-line bg-surface font-body text-body-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      />
                    </div>

                    {businessError && (
                      <p className="font-body text-label-sm text-danger">{businessError}</p>
                    )}

                    <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-line">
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
                        {savingBusiness ? 'Saving…' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <dl className="divide-y divide-line">
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Company Name</dt>
                      <dd className="sm:col-span-2 font-body text-body-md text-ink font-medium">{company.name}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Business Category</dt>
                      <dd className="sm:col-span-2 font-body text-body-sm text-ink">{company.businessType}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">GST Number</dt>
                      <dd className="sm:col-span-2 font-mono text-mono-sm text-ink">{company.gstNumber}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-center">
                      <dt className="font-label text-label-sm text-ink-muted">Business Phone</dt>
                      <dd className="sm:col-span-2 font-mono text-mono-sm text-ink">{company.phone}</dd>
                    </div>
                    <div className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 items-start">
                      <dt className="font-label text-label-sm text-ink-muted">Registered Address</dt>
                      <dd className="sm:col-span-2 font-body text-body-sm text-ink">{company.address}</dd>
                    </div>
                  </dl>
                )}
              </section>

              {/* Connected Ledger Sync Row */}
              <section className="editorial-card border border-line rounded-lg bg-surface px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-md bg-accent-soft border border-accent/20 text-accent flex items-center justify-center shrink-0 mt-0.5">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      upload_file
                    </span>
                  </div>
                  <div>
                    <h3 className="font-display text-label-md font-semibold text-ink">Inventory &amp; Tally Data Sync</h3>
                    <p className="font-body text-body-sm text-ink-muted">
                      Last synced: <span className="font-mono text-mono-sm text-ink">{lastUploadLabel}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('upload')}
                  className="btn-tactile inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-sm shrink-0 cursor-pointer"
                >
                  <span>Upload New Data</span>
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    arrow_forward
                  </span>
                </button>
              </section>
            </>
          )}

          {/* TAB 3: Workspace Preferences */}
          {activeTab === 'preferences' && (
            <>
              <section className="editorial-card border border-line rounded-lg bg-surface overflow-hidden">
                <div className="px-6 py-4 border-b border-line">
                  <h2 className="font-display text-section-title text-ink">Workspace Defaults</h2>
                  <p className="font-body text-body-sm text-ink-muted">
                    Changes save automatically and apply immediately across Compass.
                  </p>
                </div>

                <div className="divide-y divide-line">
                  <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <label htmlFor="pref-view" className="font-label text-label-md text-ink font-medium block">
                        Default Landing Page
                      </label>
                      <span className="font-body text-label-sm text-ink-muted">
                        The screen Compass opens first when you sign in.
                      </span>
                    </div>
                    <EditorialSelect
                      id="pref-view"
                      ariaLabel="Default Landing Page"
                      size="lg"
                      align="right"
                      value={preferences.defaultView}
                      onChange={(v) => {
                        updatePreferences({ defaultView: v as WorkspacePreferences['defaultView'] });
                        showToast('Default landing page updated.');
                      }}
                      options={[
                        { value: 'home', label: "Today's Priorities" },
                        { value: 'insights', label: 'Insights' },
                        { value: 'recommendations', label: 'Recommendations' },
                        { value: 'advisor', label: 'Stock Advisor' },
                      ]}
                      className="sm:w-56"
                    />
                  </div>

                  <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <label htmlFor="pref-date" className="font-label text-label-md text-ink font-medium block">
                        Date Format
                      </label>
                      <span className="font-body text-label-sm text-ink-muted">
                        Used in upload previews, forecasts, and PO exports.
                      </span>
                    </div>
                    <EditorialSelect
                      id="pref-date"
                      ariaLabel="Date Format"
                      size="lg"
                      align="right"
                      mono
                      value={preferences.dateFormat}
                      onChange={(v) => {
                        updatePreferences({ dateFormat: v as WorkspacePreferences['dateFormat'] });
                        showToast('Date format updated.');
                      }}
                      options={[
                        { value: 'DD MMM YYYY', label: 'DD MMM YYYY', hint: '18 Oct 2026' },
                        { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY', hint: '18/10/2026' },
                        { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD', hint: '2026-10-18' },
                      ]}
                      className="sm:w-56"
                    />
                  </div>

                  <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <label htmlFor="pref-tz" className="font-label text-label-md text-ink font-medium block">
                        Time Zone
                      </label>
                      <span className="font-body text-label-sm text-ink-muted">
                        Aligns daily stockout alerts and sync timestamps.
                      </span>
                    </div>
                    <EditorialSelect
                      id="pref-tz"
                      ariaLabel="Time Zone"
                      size="lg"
                      align="right"
                      value={preferences.timeZone}
                      onChange={(v) => {
                        updatePreferences({ timeZone: v as WorkspacePreferences['timeZone'] });
                        showToast('Time zone updated.');
                      }}
                      options={[
                        { value: '(GMT+05:30) India', label: '(GMT+05:30) India' },
                        { value: '(GMT+00:00) UTC', label: '(GMT+00:00) UTC' },
                      ]}
                      className="sm:w-56"
                    />
                  </div>

                  <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <label htmlFor="pref-lang" className="font-label text-label-md text-ink font-medium block">
                        Language
                      </label>
                      <span className="font-body text-label-sm text-ink-muted">
                        Display language for navigation and Stock Advisor replies.
                      </span>
                    </div>
                    <EditorialSelect
                      id="pref-lang"
                      ariaLabel="Language"
                      size="lg"
                      align="right"
                      value={preferences.language}
                      onChange={(v) => {
                        updatePreferences({ language: v as WorkspacePreferences['language'] });
                        showToast('Language preference saved.');
                      }}
                      options={[
                        { value: 'English', label: 'English' },
                        { value: 'Hindi', label: 'Hindi' },
                        { value: 'Gujarati', label: 'Gujarati' },
                      ]}
                      className="sm:w-56"
                    />
                  </div>
                </div>
              </section>

              {/* Demo Dataset Control */}
              <section className="editorial-card border border-line rounded-lg bg-surface-muted/60 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="font-display text-label-md font-semibold text-ink">Demo Dataset</h3>
                  <p className="font-body text-body-sm text-ink-muted">
                    {isDemoCleared
                      ? 'Sample inventory is cleared. Restore Oct 2026 demo records anytime.'
                      : 'Clear sample SKUs to start fresh with your own Tally or CSV exports.'}
                  </p>
                </div>
                {isDemoCleared ? (
                  <button
                    type="button"
                    onClick={() => restoreDemoData()}
                    className="btn-tactile px-3.5 py-2 rounded-md bg-ink text-surface hover:opacity-90 font-label text-label-sm shrink-0 cursor-pointer"
                  >
                    Load Demo Data
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={clearDemoData}
                    className="btn-tactile px-3.5 py-2 rounded-md border border-line-strong bg-surface hover:bg-danger-soft hover:text-danger hover:border-danger/30 font-label text-label-sm text-ink shrink-0 cursor-pointer"
                  >
                    Clear Demo Data
                  </button>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </>
  );
};
