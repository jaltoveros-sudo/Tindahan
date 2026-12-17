'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ClipboardCheck,
  Cloud,
  LayoutDashboard,
  Leaf,
  Lock,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Sprout,
  Users,
  Warehouse,
  Wheat,
  WifiOff,
  X,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { LoginScreen } from '@/components/LoginScreen';
import { OwnerDashboard } from '@/components/OwnerDashboard';
import { PanayFeedsPos } from '@/components/PanayFeedsPos';
import { BodegaWarehouse } from '@/components/BodegaWarehouse';
import { PonteVegetablesPos } from '@/components/PonteVegetablesPos';
import { SalesHistory } from '@/components/SalesHistory';
import { DailyClosingView } from '@/components/DailyClosingView';
import { CatalogManager } from '@/components/CatalogManager';
import { StaffRolesPanel, SupabaseSetupPanel } from '@/components/StaffAndSetup';
import { ReceiptModal } from '@/components/ReceiptModal';
import {
  ROLE_META,
  canAccessTab,
  type Sale,
  type UserRole,
  type WorkspaceTab,
} from '@/types/pos';

interface NavEntry {
  id: WorkspaceTab;
  label: string;
  group: 'operations' | 'management';
  icon: React.ComponentType<{ className?: string }>;
  dotClass?: string;
}

const NAV_ITEMS: NavEntry[] = [
  {
    id: 'dashboard',
    label: 'Overview',
    group: 'operations',
    icon: LayoutDashboard,
  },
  {
    id: 'panay',
    label: 'Panay · Feeds POS',
    group: 'operations',
    icon: Wheat,
    dotClass: 'bg-amber-500',
  },
  {
    id: 'bodega',
    label: 'Bodega · Warehouse',
    group: 'operations',
    icon: Warehouse,
    dotClass: 'bg-blue-600',
  },
  {
    id: 'ponte',
    label: 'Ponte · Vegetables',
    group: 'operations',
    icon: Leaf,
    dotClass: 'bg-emerald-600',
  },
  {
    id: 'sales',
    label: 'Sales & Utang',
    group: 'management',
    icon: Receipt,
  },
  {
    id: 'closing',
    label: 'Cash Count / Z-Read',
    group: 'management',
    icon: ClipboardCheck,
  },
  {
    id: 'catalog',
    label: 'Products & Pricing',
    group: 'management',
    icon: Package,
  },
  {
    id: 'staff',
    label: 'Staff & Roles',
    group: 'management',
    icon: Users,
  },
  {
    id: 'setup',
    label: 'Cloud Sync',
    group: 'management',
    icon: Cloud,
  },
];

function getInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'ST';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function AppShell() {
  const {
    mode,
    isOnline,
    offlineQueue,
    syncOfflineQueue,
    loading,
    syncing,
    realtimeConnected,
    user,
    snapshot,
    toasts,
    dismissToast,
    signInDemoRole,
    signInWithSupabase,
    signOut,
    refresh,
  } = usePos();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // Counter Idle Auto-Lock (10 min inactivity or 1-tap manual Lock)
  const [screenLocked, setScreenLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const lastActivityRef = useRef(0);

  useEffect(() => {
    if (!user) {
      setScreenLocked(false);
      return;
    }
    const IDLE_LOCK_MS = 10 * 60_000;
    lastActivityRef.current = Date.now();

    const bumpActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current > 3000) {
        lastActivityRef.current = now;
      }
    };

    const interval = setInterval(() => {
      if (!screenLocked && Date.now() - lastActivityRef.current >= IDLE_LOCK_MS) {
        setScreenLocked(true);
      }
    }, 15_000);

    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });
    window.addEventListener('touchstart', bumpActivity, { passive: true });

    return () => {
      clearInterval(interval);
      window.removeEventListener('pointerdown', bumpActivity);
      window.removeEventListener('keydown', bumpActivity);
      window.removeEventListener('touchstart', bumpActivity);
    };
  }, [user, screenLocked]);

  async function handleUnlockScreen(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (mode === 'demo') {
      setScreenLocked(false);
      lastActivityRef.current = Date.now();
      return;
    }
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await signInWithSupabase(user.email, unlockPassword);
      setUnlockPassword('');
      setScreenLocked(false);
      lastActivityRef.current = Date.now();
    } catch {
      setUnlockError('Incorrect password. Please try again.');
    } finally {
      setUnlockBusy(false);
    }
  }

  useEffect(() => {
    if (!user) return;
    if (!canAccessTab(user.role, activeTab)) {
      setActiveTab(ROLE_META[user.role].defaultTab);
    }
  }, [user, activeTab]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileMenuOpen]);

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F7F8FA]">
        <div className="flex items-center gap-2.5 text-slate-500">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-900 border-t-transparent" />
          <p className="text-xs font-medium">Loading AgriPOS...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const allowedNav = NAV_ITEMS.filter(
    (item) =>
      canAccessTab(user.role, item.id) &&
      !(mode === 'supabase' && item.id === 'setup')
  );
  const opsNav = allowedNav.filter((i) => i.group === 'operations');
  const mgmtNav = allowedNav.filter((i) => i.group === 'management');

  const pendingTransferCount = snapshot.transfers.filter(
    (t) => t.status === 'in_transit'
  ).length;
  const roleMeta = ROLE_META[user.role];
  const activeNavEntry = NAV_ITEMS.find((i) => i.id === activeTab);

  function handleSelectTab(tab: WorkspaceTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function renderNavButton(item: NavEntry) {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleSelectTab(item.id)}
        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition ${
          active
            ? 'bg-slate-100 font-semibold text-slate-950'
            : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon
            className={`h-4 w-4 shrink-0 ${
              active ? 'text-slate-900' : 'text-slate-400'
            }`}
          />
          <span className="truncate">{item.label}</span>
        </span>
        <span className="flex items-center gap-1.5">
          {item.id === 'panay' && pendingTransferCount > 0 ? (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800">
              {pendingTransferCount}
            </span>
          ) : null}
          {item.dotClass ? (
            <span className={`h-1.5 w-1.5 rounded-full ${item.dotClass}`} />
          ) : null}
        </span>
      </button>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between border-r border-slate-200/80 bg-white">
      <div className="p-4">
        {/* Clean Minimal Brand Header */}
        <div className="flex items-center justify-between px-1.5 py-1">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Sprout className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-tight text-slate-950">
                AgriPOS
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                mode === 'supabase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mode === 'supabase'
                    ? realtimeConnected
                      ? 'bg-emerald-500'
                      : 'bg-sky-500'
                    : 'bg-amber-400'
                }`}
              />
              {mode === 'supabase' ? 'Cloud' : 'Demo'}
            </span>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 lg:hidden"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Grouped Navigation */}
        <div className="mt-6 space-y-5">
          {opsNav.length > 0 ? (
            <div>
              <p className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Operations
              </p>
              <nav className="space-y-0.5">{opsNav.map(renderNavButton)}</nav>
            </div>
          ) : null}

          {mgmtNav.length > 0 ? (
            <div>
              <p className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Records &amp; Admin
              </p>
              <nav className="space-y-0.5">{mgmtNav.map(renderNavButton)}</nav>
            </div>
          ) : null}
        </div>
      </div>

      {/* Calm Minimal Footer */}
      <div className="space-y-3 border-t border-slate-100 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {mode === 'demo' ? (
          <div>
            <p className="mb-1.5 px-0.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Switch Role
            </p>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100/80 p-1">
              {(
                [
                  ['owner', 'Owner'],
                  ['panay_cashier', 'Panay'],
                  ['bodega_keeper', 'Bodega'],
                  ['ponte_cashier', 'Ponte'],
                ] as Array<[UserRole, string]>
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => signInDemoRole(r)}
                  className={`rounded-md py-1.5 text-[11px] font-medium transition ${
                    user.role === r
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Staff Profile Strip */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-700">
              {getInitials(user.full_name)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">
                {user.full_name}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {roleMeta.label}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => refresh()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Sync data"
              title="Sync"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setUnlockPassword('');
                setUnlockError(null);
                setScreenLocked(true);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Lock counter screen"
              title="Lock Screen"
            >
              <Lock className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              aria-label="Sign out"
              title="Sign Out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-[#F7F8FA] text-slate-900">
      {/* Desktop Light Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 lg:block">
        <div className="sticky top-0 h-dvh overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div className="h-dvh w-68 max-w-[85vw] overflow-y-auto">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-slate-900/30 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Header */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            aria-label="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                activeNavEntry?.dotClass ?? roleMeta.accentClass
              }`}
            />
            <span className="truncate text-sm font-semibold tracking-tight text-slate-900">
              {activeNavEntry?.label ?? 'AgriPOS'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => refresh()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            aria-label="Sync data"
            title="Sync data"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
        </header>

        <main
          className={`mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-8 sm:py-7 ${
            receiptSale ? 'no-print' : ''
          }`}
        >
          {/* Quiet Offline & Pending Sync Bar */}
          {!isOnline || offlineQueue.length > 0 ? (
            <div className="no-print mb-5 flex flex-col items-start justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2.5">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  {!isOnline ? (
                    <>
                      <strong>Offline</strong> —{' '}
                      {mode === 'supabase'
                        ? 'sales are stored locally and will sync once signal returns.'
                        : 'local demo continues uninterrupted.'}
                    </>
                  ) : (
                    <>
                      <strong>{offlineQueue.length} offline sale(s)</strong>{' '}
                      ready to sync to cloud.
                    </>
                  )}
                </span>
              </div>
              {isOnline && offlineQueue.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void syncOfflineQueue()}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Sync Now ({offlineQueue.length})
                </button>
              ) : null}
            </div>
          ) : null}

          {activeTab === 'dashboard' && canAccessTab(user.role, 'dashboard') ? (
            <OwnerDashboard
              onNavigate={handleSelectTab}
              onViewReceipt={(sale) => setReceiptSale(sale)}
            />
          ) : null}

          {activeTab === 'panay' && canAccessTab(user.role, 'panay') ? (
            <PanayFeedsPos onSaleComplete={(sale) => setReceiptSale(sale)} />
          ) : null}

          {activeTab === 'bodega' && canAccessTab(user.role, 'bodega') ? (
            <BodegaWarehouse />
          ) : null}

          {activeTab === 'ponte' && canAccessTab(user.role, 'ponte') ? (
            <PonteVegetablesPos onSaleComplete={(sale) => setReceiptSale(sale)} />
          ) : null}

          {activeTab === 'sales' && canAccessTab(user.role, 'sales') ? (
            <SalesHistory onViewReceipt={(sale) => setReceiptSale(sale)} />
          ) : null}

          {activeTab === 'closing' && canAccessTab(user.role, 'closing') ? (
            <DailyClosingView />
          ) : null}

          {activeTab === 'catalog' && canAccessTab(user.role, 'catalog') ? (
            <CatalogManager />
          ) : null}

          {activeTab === 'staff' && canAccessTab(user.role, 'staff') ? (
            <StaffRolesPanel />
          ) : null}

          {activeTab === 'setup' && canAccessTab(user.role, 'setup') ? (
            <SupabaseSetupPanel />
          ) : null}
        </main>
      </div>

      <ReceiptModal sale={receiptSale} onClose={() => setReceiptSale(null)} />
      {screenLocked ? (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-md">
          <form
            onSubmit={handleUnlockScreen}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white">
                <Lock className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-base font-semibold text-slate-950">
                Counter Locked
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {user.full_name} · {roleMeta.label}
              </p>
            </div>

            {mode === 'supabase' ? (
              <div className="mt-5 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Re-enter Password to Resume
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={unlockPassword}
                    onChange={(e) => {
                      setUnlockPassword(e.target.value);
                      if (unlockError) setUnlockError(null);
                    }}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:h-10 sm:text-sm"
                  />
                </div>
                {unlockError ? (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    {unlockError}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="mt-4 text-center text-xs text-slate-500">
                Active carts are safely preserved while locked.
              </p>
            )}

            <div className="mt-5 space-y-2">
              <button
                type="submit"
                disabled={unlockBusy}
                className="flex min-h-10 w-full items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {unlockBusy ? 'Verifying...' : 'Unlock Counter'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setScreenLocked(false);
                  void signOut();
                }}
                className="flex min-h-10 w-full items-center justify-center rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Switch User / Sign Out
              </button>
            </div>
          </form>
        </div>
      ) : null}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: Array<{ id: number; kind: 'success' | 'error' | 'info'; text: string }>;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="no-print fixed top-16 right-3 z-50 flex max-w-[calc(100vw-1.5rem)] flex-col gap-2 sm:max-w-sm lg:top-auto lg:right-5 lg:bottom-5">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 shadow-lg"
        >
          <span className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                t.kind === 'error'
                  ? 'bg-rose-500'
                  : t.kind === 'info'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
            />
            <span>{t.text}</span>
          </span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="rounded p-0.5 text-slate-400 hover:text-slate-700"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
