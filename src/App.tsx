import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookOpenText,
  Building2,
  CalendarCheck2,
  CloudOff,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Lock,
  Menu,
  Mic,
  PaintRoller,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuthDialog } from './components/AuthDialog';
import {
  apiRequest,
  loadOfflineDrafts,
  loadOfflineSnapshot,
  saveOfflineDrafts,
  saveOfflineSnapshot,
} from './lib/api';
import { unlockAudioPlayback } from './lib/speech';
import {
  computeDashboardMetrics,
  computeNotifications,
  getTodayIST,
} from './shared/finance';
import { NAV_LABELS, ROLE_LABELS, pick } from './shared/i18n';
import type {
  ERPStatePayload,
  Language,
  NavModule,
  OfflineAttendanceDraft,
  PublicUser,
} from './shared/types';
import { AttendanceView } from './views/AttendanceView';
import { BillingView } from './views/BillingView';
import { DashboardView } from './views/DashboardView';
import { ExpensesView } from './views/ExpensesView';
import { JarvisView } from './views/JarvisView';
import { KhataView } from './views/KhataView';
import { PaymentsView } from './views/PaymentsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { SitesView } from './views/SitesView';
import { WorkView } from './views/WorkView';
import { WorkersView } from './views/WorkersView';

const NAV_ITEMS: Array<{
  id: NavModule;
  icon: React.ComponentType<{ className?: string }>;
  hideForSupervisor?: boolean;
}> = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'jarvis', icon: Mic },
  { id: 'sites', icon: Building2 },
  { id: 'workers', icon: Users },
  { id: 'attendance', icon: CalendarCheck2 },
  { id: 'khata', icon: BookOpenText },
  { id: 'payments', icon: Wallet },
  { id: 'expenses', icon: Receipt },
  { id: 'work', icon: PaintRoller },
  { id: 'billing', icon: IndianRupee, hideForSupervisor: true },
  { id: 'reports', icon: FileBarChart2 },
  { id: 'settings', icon: Settings },
];

interface SyncConflict {
  draftId: string;
  workerName: string;
  date: string;
  serverStatus: string;
  draftStatus: string;
  serverUpdatedAt: string;
}

export function App() {
  // Bearer token held strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<ERPStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [focusedSiteId, setFocusedSiteId] = useState<string | null>(null);
  const [dashSiteFilter, setDashSiteFilter] = useState('ALL');
  const [dashMonthFilter, setDashMonthFilter] = useState(getTodayIST().slice(0, 7));
  const [lang, setLang] = useState<Language>('en');
  const [jarvisInitialPrompt, setJarvisInitialPrompt] = useState<string | null>(null);

  const [authModal, setAuthModal] = useState<{ open: boolean; reason?: string }>({ open: false });
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineAttendanceDraft[]>(() =>
    loadOfflineDrafts()
  );
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [toast, setToast] = useState<{ id: number; msg: string; tone: 'success' | 'error' | 'info' } | null>(
    null
  );

  const showToast = useCallback((msg: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now();
    setToast({ id, msg, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3600);
  }, []);

  const fetchState = useCallback(
    async (overrideToken?: string | null) => {
      const activeTok = overrideToken !== undefined ? overrideToken : token;
      try {
        const data = await apiRequest<ERPStatePayload>('/api/erp/state', { token: activeTok });
        setState(data);
        setLoadError(null);
        setIsOffline(false);
        if (!data.auth.requiresLoginForRead) {
          saveOfflineSnapshot(data);
        }
      } catch (err: unknown) {
        const cached = loadOfflineSnapshot();
        if (cached) {
          setState(cached);
          setIsOffline(true);
          setLoadError(null);
        } else {
          setLoadError(err instanceof Error ? err.message : 'Unable to reach ERP server.');
        }
      } finally {
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      void fetchState();
    };
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [fetchState]);

  const currentUser: PublicUser | null = state?.auth.user ?? null;
  const role = currentUser?.role ?? 'owner'; // Used for view hints; server strictly enforces auth & RBAC on every mutation
  const isSupervisor = currentUser?.role === 'supervisor';
  const isReadOnly = currentUser?.role === 'readonly';

  const perms = useMemo(
    () => ({
      manageSites: !isReadOnly && (role === 'owner' || role === 'admin'),
      manageWorkers: !isReadOnly && (role === 'owner' || role === 'admin'),
      markAttendance: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'supervisor'),
      recordAdvance: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'supervisor' || role === 'accountant'),
      recordPayment: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'accountant'),
      manageExpenses: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'supervisor' || role === 'accountant'),
      manageWork: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'supervisor'),
      manageBilling: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'accountant'),
      closeMonth: !isReadOnly && (role === 'owner' || role === 'admin' || role === 'accountant'),
      deleteRecords: !isReadOnly && role === 'owner',
    }),
    [role, isReadOnly]
  );

  const metrics = useMemo(() => {
    if (!state) return null;
    return computeDashboardMetrics({
      sites: state.sites,
      workers: state.workers,
      attendance: state.attendance,
      transactions: state.workerTransactions,
      expenses: state.expenses,
      workEntries: state.workEntries,
      bills: state.bills,
      todayIST: state.todayIST,
      monthFilter: dashMonthFilter,
      siteFilterId: dashSiteFilter,
    });
  }, [state, dashMonthFilter, dashSiteFilter]);

  const notifications = useMemo(() => {
    if (!state || state.auth.requiresLoginForRead) return [];
    return computeNotifications({
      sites: state.sites,
      workers: state.workers,
      attendance: state.attendance,
      transactions: state.workerTransactions,
      bills: state.bills,
      highAdvanceThreshold: state.company.reminderConfig.highAdvanceThreshold,
      salaryClosingDay: state.company.reminderConfig.salaryClosingDay,
      todayIST: state.todayIST,
    });
  }, [state]);

  function handleNavigate(mod: NavModule, siteId?: string) {
    if (mod === 'billing' && isSupervisor) return;
    setActiveModule(mod);
    setFocusedSiteId(siteId ?? null);
    setMobileMoreOpen(false);
    setNotifOpen(false);
  }

  function handleQueueOfflineDraft(draft: Omit<OfflineAttendanceDraft, 'id' | 'queuedAt'>) {
    setOfflineDrafts((prev) => {
      const filtered = prev.filter(
        (d) => !(d.workerId === draft.workerId && d.siteId === draft.siteId && d.date === draft.date)
      );
      const next: OfflineAttendanceDraft[] = [
        ...filtered,
        { ...draft, id: `drf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, queuedAt: new Date().toISOString() },
      ];
      saveOfflineDrafts(next);
      return next;
    });
  }

  async function handleSyncOfflineDrafts(forceIds?: string[]) {
    if (offlineDrafts.length === 0) return;
    if (!token) {
      setAuthModal({
        open: true,
        reason: pick(lang, 'Sign in to sync queued offline attendance drafts.', 'ऑफलाइन हाजिरी सिंक करने के लिए लॉगिन करें।'),
      });
      return;
    }
    const forceSet = new Set(forceIds ?? []);
    try {
      const res = await apiRequest<{ synced: string[]; conflicts: SyncConflict[] }>(
        '/api/erp/attendance/sync-offline',
        {
          method: 'POST',
          token,
          body: {
            drafts: offlineDrafts.map((d) => ({
              ...d,
              forceOverwrite: forceSet.has(d.id),
            })),
          },
        }
      );
      const syncedSet = new Set(res.synced);
      const remaining = offlineDrafts.filter((d) => !syncedSet.has(d.id));
      setOfflineDrafts(remaining);
      saveOfflineDrafts(remaining);
      setSyncConflicts(res.conflicts);
      if (res.synced.length > 0) {
        showToast(
          pick(lang, `Synced ${res.synced.length} attendance draft(s).`, `${res.synced.length} हाजिरी ड्राफ्ट सिंक हुए।`),
          'success'
        );
      }
      if (res.conflicts.length > 0) {
        showToast(
          pick(lang, `${res.conflicts.length} conflict(s) require confirmation.`, `${res.conflicts.length} बदलावों की पुष्टि आवश्यक है।`),
          'info'
        );
      }
      await fetchState();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Sync failed', 'error');
    }
  }

  async function handleLogout() {
    if (token) {
      try {
        await apiRequest('/api/auth/logout', { method: 'POST', token });
      } catch {
        // Ignore network errors on logout
      }
    }
    setToken(null);
    await fetchState(null);
    showToast(pick(lang, 'Signed out.', 'लॉगआउट हो गया।'), 'info');
  }

  function handleAuthSuccess(newToken: string, user: PublicUser) {
    setToken(newToken);
    setAuthModal({ open: false });
    showToast(
      pick(lang, `Signed in as ${user.name} (${user.role}).`, `${user.name} लॉगिन हो गए।`),
      'success'
    );
    void fetchState(newToken);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#081426] flex items-center justify-center p-6">
        <div className="space-y-3 text-center">
          <div className="w-14 h-14 mx-auto rounded-full border-2 border-[#D4AF57]/30 border-t-[#D4AF57] animate-spin" />
          <p className="font-display text-sm tracking-wide text-[#D4AF57]">SAI DURGA AI – JARVIS</p>
        </div>
      </div>
    );
  }

  if (loadError || !state || !metrics) {
    return (
      <div className="min-h-screen bg-[#081426] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#11243B] border border-white/10 rounded-xl p-6 text-center space-y-4">
          <h1 className="font-display text-lg font-semibold text-white">Connection Error</h1>
          <p className="text-sm text-[#9BB0C9]">{loadError ?? 'Unable to load workspace.'}</p>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="px-4 py-2 rounded-lg bg-[#D4AF57] text-[#081426] font-semibold text-sm cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Once Owner has claimed password (or ADMIN_PASSCODE is configured), enforce authenticated read screen
  if (state.auth.requiresLoginForRead && !currentUser) {
    return (
      <div className="min-h-screen bg-[#081426] flex flex-col items-center justify-center p-6">
        <div className="mb-6 flex flex-col items-center text-center space-y-3">
          <img
            src={state.company.logoUrl}
            alt="Sai Durga Home Painting emblem"
            className="w-16 h-16 rounded-xl object-cover border border-[#D4AF57]/40"
          />
          <div>
            <h1 className="font-display text-2xl font-semibold text-white">SAI DURGA AI – JARVIS</h1>
            <p className="text-xs text-[#9BB0C9] mt-1">{state.company.name} · {state.company.city}</p>
          </div>
        </div>
        <AuthDialog
          open={true}
          canClose={false}
          ownerClaimed={state.auth.ownerClaimed}
          envPasscodeConfigured={state.auth.envPasscodeConfigured}
          lang={lang}
          onClose={() => {}}
          onSuccess={handleAuthSuccess}
        />
      </div>
    );
  }

  const visibleNav = NAV_ITEMS.filter((n) => !(isSupervisor && n.hideForSupervisor));

  return (
    <div className="min-h-screen bg-[#081426] text-[#F5F7FA] flex">
      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0B1A2F] border-r border-white/[0.08] no-print z-30">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-white/[0.08]">
          <img
            src={state.company.logoUrl}
            alt="Sai Durga emblem"
            className="w-9 h-9 rounded-lg object-cover border border-[#D4AF57]/40 shrink-0 bg-[#081426]"
          />
          <span className="font-display text-base font-semibold tracking-tight text-white whitespace-nowrap truncate">
            SAI DURGA AI
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Primary navigation">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#D4AF57]/14 text-[#D4AF57] font-medium'
                    : 'text-[#9BB0C9] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{NAV_LABELS[item.id][lang]}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.08] space-y-2.5">
          {/* Bilingual Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#081426] border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                lang === 'en' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLang('hi')}
              className={`py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                lang === 'hi' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              हिंदी
            </button>
          </div>

          {/* Account / Claim Owner Control */}
          {currentUser ? (
            <button
              type="button"
              onClick={() => handleNavigate('settings')}
              className="w-full px-3 py-2 rounded-lg bg-[#11243B] hover:bg-[#193250] border border-white/[0.08] flex items-center gap-2.5 text-left cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#D4AF57] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-white truncate">{currentUser.name}</p>
                <p className="text-[11px] text-[#9BB0C9] truncate">
                  {ROLE_LABELS[currentUser.role][lang]}
                </p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModal({ open: true })}
              className="w-full px-3 py-2 rounded-lg border border-[#D4AF57]/45 hover:bg-[#D4AF57]/12 text-[#D4AF57] text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              {state.auth.ownerClaimed || state.auth.envPasscodeConfigured
                ? pick(lang, 'Sign In', 'लॉगिन करें')
                : pick(lang, 'Set Owner Password', 'ओनर पासवर्ड सेट करें')}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Clean Single-Row Top Header Bar */}
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-6 lg:px-8 bg-[#081426]/95 backdrop-blur border-b border-white/[0.08] flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-2.5 min-w-0 text-sm">
            <img
              src={state.company.logoUrl}
              alt=""
              className="w-7 h-7 rounded-md object-cover border border-[#D4AF57]/40 lg:hidden shrink-0"
            />
            <span className="text-[#6C839E] hidden sm:inline whitespace-nowrap">
              {state.company.name}
            </span>
            <span className="text-[#6C839E] hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="font-display font-medium text-white truncate">
              {NAV_LABELS[activeModule][lang]}
            </span>
            {isOffline && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-300 ml-2 whitespace-nowrap">
                <CloudOff className="w-3.5 h-3.5" />
                Offline
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Functional Notifications Panel Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen(!notifOpen)}
                aria-label="Open notifications"
                className="relative p-2 rounded-lg text-[#9BB0C9] hover:text-white hover:bg-white/[0.05] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {notifications.length > 0 && (
                  <span className="absolute top-1 right-1 text-[10px] font-mono font-bold text-[#D4AF57]">
                    {notifications.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-[#11243B] border border-white/12 rounded-xl shadow-2xl overflow-hidden z-40">
                  <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                    <span className="font-display text-sm font-semibold text-white">
                      {pick(lang, `Alerts & Reminders (${notifications.length})`, `रिमाइंडर (${notifications.length})`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[#9BB0C9] hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]">
                    {notifications.length === 0 ? (
                      <p className="p-5 text-xs text-[#9BB0C9] text-center">
                        {pick(lang, 'All attendance and bills are up to date.', 'सभी हाजिरी और बिल अपडेट हैं।')}
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNavigate(n.module, n.siteId)}
                          className="w-full text-left px-4 py-3 hover:bg-white/[0.03] space-y-0.5 cursor-pointer"
                        >
                          <p
                            className={`text-xs font-semibold ${
                              n.severity === 'danger'
                                ? 'text-red-400'
                                : n.severity === 'warning'
                                  ? 'text-amber-400'
                                  : 'text-[#D4AF57]'
                            }`}
                          >
                            {lang === 'hi' ? n.titleHi : n.titleEn}
                          </p>
                          <p className="text-xs text-[#9BB0C9]">
                            {lang === 'hi' ? n.messageHi : n.messageEn}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                unlockAudioPlayback();
                handleNavigate('jarvis');
              }}
              className="px-3.5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Mic className="w-3.5 h-3.5" />
              {pick(lang, 'Ask JARVIS', 'जार्विस AI')}
            </button>
          </div>
        </header>

        {/* Active Module Content */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {activeModule === 'dashboard' && (
            <DashboardView
              metrics={metrics}
              companyName={state.company.name}
              city={state.company.city}
              lang={lang}
              selectedSiteId={dashSiteFilter}
              selectedMonth={dashMonthFilter}
              sites={state.sites}
              onSelectSite={setDashSiteFilter}
              onSelectMonth={setDashMonthFilter}
              onNavigate={handleNavigate}
              onQuickJarvisPrompt={(prompt) => {
                unlockAudioPlayback();
                setJarvisInitialPrompt(prompt);
                setActiveModule('jarvis');
              }}
              isSupervisor={isSupervisor}
            />
          )}

          {activeModule === 'jarvis' && (
            <JarvisView
              lang={lang}
              token={token}
              voiceRepliesEnabled={state.company.reminderConfig.enableVoiceReplies}
              initialPrompt={jarvisInitialPrompt}
              onConsumeInitialPrompt={() => setJarvisInitialPrompt(null)}
              aiCommandLogs={state.aiCommandLogs}
              notifications={notifications}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'sites' && (
            <SitesView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              attendance={state.attendance}
              transactions={state.workerTransactions}
              expenses={state.expenses}
              workEntries={state.workEntries}
              bills={state.bills}
              focusedSiteId={focusedSiteId}
              onFocusSite={setFocusedSiteId}
              canManageSites={perms.manageSites}
              canDelete={perms.deleteRecords}
              isSupervisor={isSupervisor}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'workers' && (
            <WorkersView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              assignments={state.workerAssignments}
              attendance={state.attendance}
              transactions={state.workerTransactions}
              canManageWorkers={perms.manageWorkers}
              canDelete={perms.deleteRecords}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'attendance' && (
            <AttendanceView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              attendance={state.attendance}
              isOffline={isOffline}
              offlineDrafts={offlineDrafts}
              onQueueOfflineDraft={handleQueueOfflineDraft}
              onSyncOfflineDrafts={handleSyncOfflineDrafts}
              canMarkAttendance={perms.markAttendance}
              canDelete={perms.deleteRecords}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'khata' && (
            <KhataView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              attendance={state.attendance}
              transactions={state.workerTransactions}
              monthlyClosings={state.monthlyClosings}
              canRecordAdvance={perms.recordAdvance}
              canRecordPayment={perms.recordPayment}
              canCloseMonth={perms.closeMonth}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'payments' && (
            <PaymentsView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              transactions={state.workerTransactions}
              canRecordAdvance={perms.recordAdvance}
              canRecordPayment={perms.recordPayment}
              canDelete={perms.deleteRecords}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'expenses' && (
            <ExpensesView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              expenses={state.expenses}
              canManageExpenses={perms.manageExpenses}
              canDelete={perms.deleteRecords}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'work' && (
            <WorkView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              workEntries={state.workEntries}
              canManageWork={perms.manageWork}
              canDelete={perms.deleteRecords}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'billing' && (
            <BillingView
              lang={lang}
              token={token}
              company={state.company}
              sites={state.sites}
              bills={state.bills}
              clientPayments={state.clientPayments}
              canManageBilling={perms.manageBilling}
              canDelete={perms.deleteRecords}
              isSupervisor={isSupervisor}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}

          {activeModule === 'reports' && (
            <ReportsView
              lang={lang}
              company={state.company}
              sites={state.sites}
              workers={state.workers}
              attendance={state.attendance}
              transactions={state.workerTransactions}
              expenses={state.expenses}
              workEntries={state.workEntries}
              bills={state.bills}
              clientPayments={state.clientPayments}
              isSupervisor={isSupervisor}
            />
          )}

          {activeModule === 'settings' && (
            <SettingsView
              lang={lang}
              onChangeLang={setLang}
              token={token}
              currentUser={currentUser}
              company={state.company}
              sites={state.sites}
              users={state.users}
              auditLogs={state.auditLogs}
              onRequireAuth={(reason) => setAuthModal({ open: true, reason })}
              onLogout={handleLogout}
              onRefreshState={() => fetchState()}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* One-Handed Mobile Bottom Navigation (height 58px, <= 15% cap) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-[58px] bg-[#0B1A2F]/95 backdrop-blur border-t border-white/[0.08] grid grid-cols-5 items-center no-print"
      >
        <button
          type="button"
          onClick={() => handleNavigate('dashboard')}
          className={`flex flex-col items-center justify-center h-full text-[11px] gap-0.5 cursor-pointer ${
            activeModule === 'dashboard' ? 'text-[#D4AF57]' : 'text-[#9BB0C9]'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>{pick(lang, 'Home', 'होम')}</span>
        </button>

        <button
          type="button"
          onClick={() => handleNavigate('attendance')}
          className={`flex flex-col items-center justify-center h-full text-[11px] gap-0.5 cursor-pointer ${
            activeModule === 'attendance' ? 'text-[#D4AF57]' : 'text-[#9BB0C9]'
          }`}
        >
          <CalendarCheck2 className="w-4 h-4" />
          <span>{pick(lang, 'Attend.', 'हाजिरी')}</span>
        </button>

        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => handleNavigate('jarvis')}
            aria-label="JARVIS Voice Assistant"
            className="w-12 h-12 -mt-4 rounded-full bg-[#D4AF57] text-[#081426] flex items-center justify-center shadow-[0_6px_22px_rgba(212,175,87,0.42)] border-2 border-[#081426] cursor-pointer"
          >
            <Mic className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => handleNavigate('khata')}
          className={`flex flex-col items-center justify-center h-full text-[11px] gap-0.5 cursor-pointer ${
            activeModule === 'khata' ? 'text-[#D4AF57]' : 'text-[#9BB0C9]'
          }`}
        >
          <BookOpenText className="w-4 h-4" />
          <span>{pick(lang, 'Khata', 'खाता')}</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className="flex flex-col items-center justify-center h-full text-[11px] gap-0.5 text-[#9BB0C9] cursor-pointer"
        >
          <Menu className="w-4 h-4" />
          <span>{pick(lang, 'More', 'अन्य')}</span>
        </button>
      </nav>

      {/* Mobile More Modules Sheet */}
      {mobileMoreOpen && (
        <div
          onClick={() => setMobileMoreOpen(false)}
          className="lg:hidden fixed inset-0 z-50 bg-[#050D1A]/80 backdrop-blur-xs flex items-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-[#11243B] border-t border-white/12 rounded-t-2xl p-5 space-y-4 max-h-[82vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <span className="font-display font-semibold text-white">
                {pick(lang, 'All ERP Modules', 'सभी मॉड्यूल')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
                  className="px-2.5 py-1 rounded bg-[#081426] text-xs text-[#D4AF57] border border-white/10 cursor-pointer"
                >
                  {lang === 'en' ? 'हिंदी' : 'EN'}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  className="p-1.5 text-[#9BB0C9]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 text-center text-xs min-h-[72px] cursor-pointer ${
                      active
                        ? 'bg-[#D4AF57]/15 border-[#D4AF57]/50 text-[#D4AF57]'
                        : 'bg-[#081426] border-white/8 text-[#9BB0C9]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="leading-tight">{NAV_LABELS[item.id][lang]}</span>
                  </button>
                );
              })}
            </div>
            {!currentUser && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setAuthModal({ open: true });
                }}
                className="w-full py-2.5 rounded-lg bg-[#D4AF57] text-[#081426] font-semibold text-xs cursor-pointer"
              >
                {state.auth.ownerClaimed ? 'Sign In' : 'Set Owner Password'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Offline Sync Conflict Confirmation Modal (Module 16) */}
      {syncConflicts.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-amber-500/40 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-amber-300">
              {pick(lang, 'Offline Sync Conflicts Detected', 'ऑफलाइन सिंक कन्फ्लिक्ट')}
            </h3>
            <p className="text-xs text-[#9BB0C9]">
              {pick(
                lang,
                'Server records changed while offline. Confirm whether to overwrite with your drafted attendance or keep server values.',
                'ऑफलाइन रहने के दौरान सर्वर पर हाजिरी बदल गई। क्या आप अपने ड्राफ्ट से अपडेट करना चाहते हैं?'
              )}
            </p>
            <div className="divide-y divide-white/8 text-xs">
              {syncConflicts.map((c) => (
                <div key={c.draftId} className="py-2 flex justify-between">
                  <span className="text-white">
                    {c.workerName} ({c.date})
                  </span>
                  <span className="font-mono text-amber-300">
                    Server: {c.serverStatus} → Draft: {c.draftStatus}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const conflictIds = new Set(syncConflicts.map((c) => c.draftId));
                  const next = offlineDrafts.filter((d) => !conflictIds.has(d.id));
                  setOfflineDrafts(next);
                  saveOfflineDrafts(next);
                  setSyncConflicts([]);
                  showToast('Kept server records.', 'info');
                }}
                className="px-3.5 py-2 rounded-lg border border-white/15 text-xs text-[#9BB0C9] cursor-pointer"
              >
                Keep Server
              </button>
              <button
                type="button"
                onClick={() => void handleSyncOfflineDrafts(syncConflicts.map((c) => c.draftId))}
                className="px-4 py-2 rounded-lg bg-[#D4AF57] text-[#081426] font-semibold text-xs cursor-pointer"
              >
                Overwrite & Log Audit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auth Modal */}
      <AuthDialog
        open={authModal.open}
        canClose={true}
        ownerClaimed={state.auth.ownerClaimed}
        envPasscodeConfigured={state.auth.envPasscodeConfigured}
        lang={lang}
        reason={authModal.reason}
        onClose={() => setAuthModal({ open: false })}
        onSuccess={handleAuthSuccess}
      />

      {/* Quiet Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 px-4 py-2.5 rounded-lg border text-xs font-medium shadow-xl max-w-sm ${
            toast.tone === 'success'
              ? 'bg-[#0C1C33] border-emerald-500/45 text-emerald-300'
              : toast.tone === 'error'
                ? 'bg-[#0C1C33] border-red-500/45 text-red-300'
                : 'bg-[#0C1C33] border-[#D4AF57]/45 text-[#E2C26B]'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}

export default App;
