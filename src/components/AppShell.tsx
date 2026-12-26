import React, { useEffect, useRef, useState } from 'react';
import { useCompass } from '../context/CompassContext';
import type { RouteId } from '../types/compass';
import { ImportModal } from './ImportModal';
import { SkuDecisionDrawer } from './SkuDecisionDrawer';

interface NavItem {
  id: RouteId;
  label: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'insights', label: 'Insights', icon: 'bar_chart' },
  { id: 'recommendations', label: 'Recommendations', icon: 'inventory_2' },
  { id: 'advisor', label: 'Stock Advisor', icon: 'forum' },
];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    route,
    navigate,
    sidebarCollapsed,
    setSidebarCollapsed,
    company,
    user,
    lastUploadLabel,
    notifications,
    unreadNotificationCount,
    markAllNotificationsRead,
    toastMessage,
  } = useCompass();

  const [notifOpen, setNotifOpen] = useState(false);
  const [sidebarTooltip, setSidebarTooltip] = useState<{ label: string; top: number; left: number } | null>(null);
  const notifContainerRef = useRef<HTMLDivElement>(null);

  const showSidebarTooltip = (el: HTMLElement, label: string) => {
    if (!sidebarCollapsed) return;
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    const rect = el.getBoundingClientRect();
    setSidebarTooltip({
      label,
      top: rect.top + rect.height / 2,
      left: rect.right + 10,
    });
  };

  const hideSidebarTooltip = () => {
    setSidebarTooltip(null);
  };

  useEffect(() => {
    if (!sidebarCollapsed) {
      setSidebarTooltip(null);
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!notifOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [notifOpen]);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-surface text-ink font-body antialiased">
      {/* Warm Stone Left Navigation Rail (232px -> 68px Collapsible) */}
      <aside
        id="app-sidebar"
        data-collapsed={sidebarCollapsed ? 'true' : undefined}
        className={`w-full ${
          sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-[232px]'
        } shrink-0 bg-rail border-b lg:border-b-0 lg:border-r border-line flex flex-col justify-between min-h-0 lg:sticky lg:top-0 lg:h-screen lg:self-start lg:z-20 transition-[width] duration-200 ease-out`}
      >
        <div
          id="sidebar-top"
          className={`px-3 py-4 ${
            sidebarCollapsed ? 'lg:px-3 lg:py-4' : 'lg:p-5'
          } flex flex-col gap-4 lg:gap-7 lg:flex-1 lg:min-h-0 lg:overflow-y-auto`}
        >
          {/* Brand + Collapse Toggle (stacked with gap when collapsed so logo & toggle never overlap) */}
          <div
            id="sidebar-brand-row"
            className={`flex items-center justify-between px-1 gap-2 ${
              sidebarCollapsed ? 'lg:flex-col lg:justify-center lg:px-0 lg:gap-2.5' : 'lg:flex-row lg:justify-between lg:px-1'
            }`}
          >
            <div className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'lg:justify-center' : ''}`}>
              <button
                id="sidebar-logo-btn"
                type="button"
                aria-label="Compass Home"
                onClick={() => navigate('home')}
                onMouseEnter={(e) => showSidebarTooltip(e.currentTarget, 'Compass')}
                onMouseLeave={hideSidebarTooltip}
                onFocus={(e) => showSidebarTooltip(e.currentTarget, 'Compass')}
                onBlur={hideSidebarTooltip}
                className={`w-7 h-7 ${
                  sidebarCollapsed ? 'lg:w-8 lg:h-8' : ''
                } rounded-md bg-ink text-surface flex items-center justify-center shrink-0 transition-opacity hover:opacity-90 cursor-pointer`}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  explore
                </span>
              </button>
              <div className={`sidebar-label min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <div className="font-display text-label-md text-ink font-semibold truncate">Compass</div>
                <div className="font-body text-label-sm text-ink-muted truncate">{company.name}</div>
              </div>
            </div>
            <button
              id="sidebar-toggle"
              type="button"
              aria-label={sidebarCollapsed ? 'Open sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              onClick={() => {
                hideSidebarTooltip();
                setSidebarCollapsed((prev) => !prev);
              }}
              onMouseEnter={(e) =>
                showSidebarTooltip(e.currentTarget, sidebarCollapsed ? 'Open sidebar' : 'Collapse sidebar')
              }
              onMouseLeave={hideSidebarTooltip}
              onFocus={(e) =>
                showSidebarTooltip(e.currentTarget, sidebarCollapsed ? 'Open sidebar' : 'Collapse sidebar')
              }
              onBlur={hideSidebarTooltip}
              className={`hidden lg:inline-flex items-center justify-center ${
                sidebarCollapsed
                  ? 'w-8 h-8 bg-surface border-line hover:border-line-strong text-ink-muted hover:text-ink'
                  : 'w-7 h-7 border-transparent hover:border-line hover:bg-surface text-ink-muted hover:text-ink'
              } rounded-md border transition-colors shrink-0 cursor-pointer`}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                {sidebarCollapsed ? 'dock_to_left' : 'dock_to_right'}
              </span>
            </button>
          </div>

          {/* Clean Navigation */}
          <nav aria-label="Primary" className="grid grid-cols-4 lg:flex lg:flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={sidebarCollapsed ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(item.id)}
                  onMouseEnter={(e) => showSidebarTooltip(e.currentTarget, item.label)}
                  onMouseLeave={hideSidebarTooltip}
                  onFocus={(e) => showSidebarTooltip(e.currentTarget, item.label)}
                  onBlur={hideSidebarTooltip}
                  className={`sidebar-nav-link flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-2.5 min-w-0 px-1 py-1.5 ${
                    sidebarCollapsed ? 'lg:px-0 lg:justify-center' : 'lg:px-3 lg:justify-start'
                  } lg:py-2 rounded-md font-label text-[10px] leading-[13px] lg:text-label-md transition-colors whitespace-nowrap text-center lg:text-left cursor-pointer ${
                    active
                      ? 'bg-surface border border-line text-ink font-semibold shadow-[0_1px_2px_rgba(20,20,23,0.06)]'
                      : 'text-ink-muted hover:bg-surface-muted hover:text-ink border border-transparent'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined text-[18px] shrink-0 ${active ? 'text-ink' : ''}`}
                    aria-hidden="true"
                  >
                    {item.icon}
                  </span>
                  <span className={`sidebar-label ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Sync Status */}
          <button
            id="sidebar-sync"
            type="button"
            aria-label={`${lastUploadLabel} — Upload new data`}
            onClick={() => navigate('upload')}
            onMouseEnter={(e) => showSidebarTooltip(e.currentTarget, `${lastUploadLabel} · Import data`)}
            onMouseLeave={hideSidebarTooltip}
            onFocus={(e) => showSidebarTooltip(e.currentTarget, `${lastUploadLabel} · Import data`)}
            onBlur={hideSidebarTooltip}
            className={`hidden lg:flex items-center gap-2 ${
              sidebarCollapsed ? 'h-8 w-8 mx-auto px-0 justify-center' : 'px-3 py-2'
            } rounded-md bg-surface-muted border border-line hover:border-line-strong hover:bg-surface transition-colors cursor-pointer text-left`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-ok animate-sync-pulse shrink-0" />
            <span
              className={`sidebar-label font-mono text-mono-sm text-ink-muted truncate ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              {lastUploadLabel}
            </span>
          </button>
        </div>

        {/* Pinned User Footer */}
        <div
          id="sidebar-footer"
          ref={notifContainerRef}
          className={`relative p-4 justify-between ${
            sidebarCollapsed ? 'lg:p-3 lg:justify-center' : 'lg:p-4 lg:justify-between'
          } border-t border-line flex items-center gap-2 ${route === 'profile' ? 'bg-surface-muted' : ''}`}
        >
          <button
            type="button"
            aria-label="Profile & Settings"
            onClick={() => navigate('profile')}
            onMouseEnter={(e) => showSidebarTooltip(e.currentTarget, user.fullName || 'Profile & Settings')}
            onMouseLeave={hideSidebarTooltip}
            onFocus={(e) => showSidebarTooltip(e.currentTarget, user.fullName || 'Profile & Settings')}
            onBlur={hideSidebarTooltip}
            className="flex items-center gap-2.5 min-w-0 hover:opacity-80 transition-opacity text-left cursor-pointer"
          >
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center font-label text-label-sm shrink-0 ${
                route === 'profile' ? 'bg-ink text-surface' : 'bg-surface border border-line text-ink'
              }`}
            >
              {user.initials}
            </div>
            <div className={`sidebar-label min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <div className="font-label text-label-md text-ink truncate">{user.fullName}</div>
              {company.name && (
                <div className="font-body text-label-sm text-ink-muted truncate">{company.name}</div>
              )}
            </div>
          </button>
          <button
            type="button"
            aria-label="Notifications"
            aria-expanded={notifOpen}
            onClick={() => setNotifOpen((prev) => !prev)}
            className={`sidebar-label relative inline-flex items-center justify-center w-8 h-8 rounded-md bg-surface border border-line hover:border-line-strong text-ink-muted hover:text-ink transition-colors shrink-0 cursor-pointer ${
              sidebarCollapsed ? 'lg:hidden' : ''
            }`}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              notifications
            </span>
            {unreadNotificationCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-danger" />
            )}
          </button>

          {/* Notifications Popover */}
          {notifOpen && (
            <div
              role="dialog"
              aria-label="Notifications"
              className="animate-dropdown-in fixed lg:absolute bottom-16 lg:bottom-full left-4 lg:left-3 lg:mb-2 w-80 max-w-[calc(100vw-2rem)] bg-surface border border-line-strong/80 rounded-lg shadow-[0_14px_34px_-10px_rgba(20,20,23,0.16),0_3px_10px_-2px_rgba(20,20,23,0.06)] z-40 p-4 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
                <span className="font-display text-label-md text-ink font-semibold">Alerts &amp; Updates</span>
                <div className="flex items-center gap-2">
                  {unreadNotificationCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllNotificationsRead}
                      className="font-label text-label-sm text-accent hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Close alerts"
                    onClick={() => setNotifOpen(false)}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      close
                    </span>
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
                {notifications.length === 0 ? (
                  <div className="p-4 rounded-md border border-dashed border-line bg-surface-muted text-center flex flex-col gap-1">
                    <span className="font-label text-label-sm text-ink">No alerts right now</span>
                    <span className="font-body text-label-sm text-ink-muted">
                      Alerts appear here after you upload data and run analysis.
                    </span>
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-2.5 rounded-md border ${
                        n.read ? 'bg-surface border-line' : 'bg-surface-muted border-line-strong'
                      } flex flex-col gap-0.5`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-label text-label-sm ${
                            n.severity === 'danger'
                              ? 'text-danger'
                              : n.severity === 'warn'
                                ? 'text-warn'
                                : 'text-accent'
                          }`}
                        >
                          {n.title}
                        </span>
                        <span className="font-mono text-[11px] text-ink-muted">{n.time}</span>
                      </div>
                      <p className="font-body text-label-sm text-ink-muted">{n.detail}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Editorial Workspace */}
      <main
        id="app-main"
        className="flex-1 min-w-0 bg-surface"
      >
        <div
          id="app-container"
          key={route}
          className={`animate-page-enter w-full ${
            sidebarCollapsed ? 'max-w-[1380px]' : 'max-w-[1216px]'
          } mx-auto px-5 sm:px-6 lg:px-8 py-6 lg:py-7 flex flex-col gap-6 transition-[max-width] duration-200 ease-out`}
        >
          {children}
        </div>
      </main>

      {sidebarCollapsed && sidebarTooltip && (
        <div
          role="tooltip"
          className="hidden lg:block fixed z-50 pointer-events-none -translate-y-1/2 px-2.5 py-1 rounded-md bg-ink text-surface font-label text-[12px] leading-tight shadow-sm whitespace-nowrap"
          style={{ top: sidebarTooltip.top, left: sidebarTooltip.left }}
        >
          {sidebarTooltip.label}
        </div>
      )}

      <ImportModal />
      <SkuDecisionDrawer />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="animate-toast-in fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-md bg-ink text-surface font-body text-body-sm shadow-md flex items-center gap-2 border border-line-strong"
        >
          <span className="material-symbols-outlined text-[16px] text-accent-soft" aria-hidden="true">
            check_circle
          </span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
