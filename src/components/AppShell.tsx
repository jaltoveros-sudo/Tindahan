'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ClipboardCheck,
  Cloud,
  HelpCircle,
  Home,
  Leaf,
  Lock,
  LogOut,
  MoreHorizontal,
  Package,
  Receipt,
  RefreshCw,
  Sprout,
  Type,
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
import { OfflineQueueModal } from '@/components/OfflineQueueModal';
import { QuickHelpModal } from '@/components/QuickHelpModal';
import {
  clearOfflinePin,
  hasOfflinePin,
  saveOfflinePin,
  verifyOfflinePin,
} from '@/lib/offline-queue';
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
  shortLabel: string;
  group: 'operations' | 'management';
  icon: React.ComponentType<{ className?: string }>;
  dotClass?: string;
}

const NAV_ITEMS: NavEntry[] = [
  {
    id: 'dashboard',
    label: 'Home',
    shortLabel: 'Home',
    group: 'operations',
    icon: Home,
  },
  {
    id: 'panay',
    label: 'Panay Feeds',
    shortLabel: 'Panay',
    group: 'operations',
    icon: Wheat,
    dotClass: 'bg-amber-500',
  },
  {
    id: 'bodega',
    label: 'Bodega Stock',
    shortLabel: 'Bodega',
    group: 'operations',
    icon: Warehouse,
    dotClass: 'bg-blue-600',
  },
  {
    id: 'ponte',
    label: 'Ponte Veggies',
    shortLabel: 'Ponte',
    group: 'operations',
    icon: Leaf,
    dotClass: 'bg-emerald-600',
  },
  {
    id: 'sales',
    label: 'Sales & Utang',
    shortLabel: 'Sales',
    group: 'management',
    icon: Receipt,
  },
  {
    id: 'closing',
    label: 'Daily Cash Count',
    shortLabel: 'Cash',
    group: 'management',
    icon: ClipboardCheck,
  },
  {
    id: 'catalog',
    label: 'Products & Prices',
    shortLabel: 'Prices',
    group: 'management',
    icon: Package,
  },
  {
    id: 'staff',
    label: 'Staff Accounts',
    shortLabel: 'Staff',
    group: 'management',
    icon: Users,
  },
  {
    id: 'setup',
    label: 'Cloud Sync',
    shortLabel: 'Sync',
    group: 'management',
    icon: Cloud,
  },
];

const LARGE_TEXT_KEY = 'agripos_large_text_v1';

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
    connectionState,
    offlineQueue,
    syncOfflineQueue,
    loading,
    syncing,
    realtimeConnected,
    user,
    snapshot,
    toasts,
    dismissToast,
    pushToast,
    signInDemoRole,
    signInWithSupabase,
    signOut,
    refresh,
  } = usePos();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [largeText, setLargeText] = useState(false);

  // Hydrate Easy-Read Large Text preference
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LARGE_TEXT_KEY) === '1';
      setLargeText(saved);
      document.documentElement.classList.toggle('agripos-large-text', saved);
    } catch {
      // ignore
    }
  }, []);

  function toggleLargeText() {
    setLargeText((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('agripos-large-text', next);
      try {
        window.localStorage.setItem(LARGE_TEXT_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Counter Idle Auto-Lock + Offline-Safe 4-Digit Counter PIN
  const [screenLocked, setScreenLocked] = useState(false);
  const [pinConfigured, setPinConfigured] = useState(false);
  const [unlockMode, setUnlockMode] = useState<'pin' | 'password'>('pin');
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [setupPinModalOpen, setSetupPinModalOpen] = useState(false);
  const [newPinDraft, setNewPinDraft] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const lastActivityRef = useRef(0);

  useEffect(() => {
    if (!user) {
      setPinConfigured(false);
      return;
    }
    const configured = hasOfflinePin(user.id);
    setPinConfigured(configured);
    setUnlockMode(configured ? 'pin' : 'password');
  }, [user]);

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
      if (screenLocked) return;
      // Offline safety: never auto-lock out a cashier while offline unless they set an Offline PIN!
      if (mode === 'supabase' && !isOnline && !hasOfflinePin(user.id)) {
        return;
      }
      if (Date.now() - lastActivityRef.current >= IDLE_LOCK_MS) {
        const hasPin = hasOfflinePin(user.id);
        setPinConfigured(hasPin);
        setUnlockMode(hasPin ? 'pin' : 'password');
        setUnlockPin('');
        setUnlockPassword('');
        setUnlockError(null);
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
  }, [user, screenLocked, mode, isOnline]);

  function openManualLock() {
    if (!user) return;
    setMobileMenuOpen(false);
    const hasPin = hasOfflinePin(user.id);
    setPinConfigured(hasPin);
    if (mode === 'supabase' && !isOnline && !hasPin) {
      // Prompt cashier to set a quick 4-digit Offline PIN so they don't get locked out offline
      setNewPinDraft('');
      setSetupPinModalOpen(true);
      return;
    }
    setUnlockMode(hasPin ? 'pin' : 'password');
    setUnlockPin('');
    setUnlockPassword('');
    setUnlockError(null);
    setScreenLocked(true);
  }

  async function handleSaveOfflinePin(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    try {
      await saveOfflinePin(user.id, newPinDraft);
      setPinConfigured(true);
      setUnlockMode('pin');
      setSetupPinModalOpen(false);
      setNewPinDraft('');
      pushToast('success', '4-digit Offline Counter PIN saved on this device.');
      setUnlockPin('');
      setUnlockError(null);
      setScreenLocked(true);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Invalid PIN');
    }
  }

  async function handleUnlockScreen(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (mode === 'demo') {
      setScreenLocked(false);
      lastActivityRef.current = Date.now();
      return;
    }

    if (unlockMode === 'pin' && pinConfigured) {
      setUnlockBusy(true);
      setUnlockError(null);
      try {
        const ok = await verifyOfflinePin(user.id, unlockPin);
        if (!ok) {
          setUnlockError('Incorrect Counter PIN. Try again.');
        } else {
          setUnlockPin('');
          setScreenLocked(false);
          lastActivityRef.current = Date.now();
        }
      } finally {
        setUnlockBusy(false);
      }
      return;
    }

    if (!isOnline) {
      setUnlockError(
        'Internet is offline. Unlock with your 4-digit Offline PIN or reconnect.'
      );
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
    <div className="flex min-h-full flex-col justify-between border-r border-slate-200/80 bg-white">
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
            <button
              type="button"
              onClick={() => setQueueModalOpen(true)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition hover:opacity-90 ${
                mode !== 'supabase'
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : connectionState === 'offline'
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : connectionState === 'reconnecting'
                      ? 'border-sky-200 bg-sky-50 text-sky-700'
                      : offlineQueue.length > 0
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
              title="Inspect Cloud Sync & Offline Queue"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mode !== 'supabase'
                    ? 'bg-amber-400'
                    : connectionState === 'offline'
                      ? 'bg-amber-500'
                      : connectionState === 'reconnecting'
                        ? 'animate-pulse bg-sky-500'
                        : realtimeConnected
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                }`}
              />
              {mode !== 'supabase'
                ? 'Demo'
                : connectionState === 'offline'
                  ? offlineQueue.length > 0
                    ? `Offline (${offlineQueue.length})`
                    : 'Offline'
                  : connectionState === 'reconnecting'
                    ? 'Syncing'
                    : offlineQueue.length > 0
                      ? `Pending (${offlineQueue.length})`
                      : 'Online'}
            </button>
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
                Store Branches
              </p>
              <nav className="space-y-0.5">{opsNav.map(renderNavButton)}</nav>
            </div>
          ) : null}

          {mgmtNav.length > 0 ? (
            <div>
              <p className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                Daily Records
              </p>
              <nav className="space-y-0.5">{mgmtNav.map(renderNavButton)}</nav>
            </div>
          ) : null}

          {/* Quick Easy-Read & Help Controls */}
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={toggleLargeText}
              className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition ${
                largeText
                  ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
              title="Toggle larger easy-to-read text"
            >
              <Type className="h-3.5 w-3.5" />
              {largeText ? 'Text: Big' : 'Text: A+'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setHelpOpen(true);
              }}
              className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Guide
            </button>
          </div>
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
              onClick={openManualLock}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Lock counter screen"
              title={pinConfigured ? 'Lock Screen (Offline PIN Ready)' : 'Lock Screen'}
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
          <div className="h-dvh w-72 max-w-[85vw] overflow-y-auto overscroll-contain bg-white shadow-2xl">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-slate-900/35 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col pt-[calc(3.5rem+env(safe-area-inset-top))] lg:pt-0">
        {/* Fixed Mobile Top Bar (Brand + Live Status — Zero Duplicate Page Title) */}
        <header className="no-print fixed top-0 right-0 left-0 z-40 flex h-[calc(3.5rem+env(safe-area-inset-top))] transform-gpu items-center justify-between gap-2 border-b border-slate-200/90 bg-white px-4 pt-[env(safe-area-inset-top)] select-none lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Sprout className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-950">
              AgriPOS
            </span>
            <button
              type="button"
              onClick={() => setQueueModalOpen(true)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                mode !== 'supabase'
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : connectionState === 'offline'
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : connectionState === 'reconnecting'
                      ? 'border-sky-200 bg-sky-50 text-sky-700'
                      : offlineQueue.length > 0
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
              aria-label="Inspect connection and saved offline items"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mode !== 'supabase'
                    ? 'bg-amber-400'
                    : connectionState === 'offline'
                      ? 'bg-amber-500'
                      : connectionState === 'reconnecting'
                        ? 'animate-pulse bg-sky-500'
                        : realtimeConnected
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                }`}
              />
              {mode !== 'supabase'
                ? 'Demo'
                : connectionState === 'offline'
                  ? offlineQueue.length > 0
                    ? `Offline (${offlineQueue.length})`
                    : 'Offline'
                  : connectionState === 'reconnecting'
                    ? 'Syncing'
                    : offlineQueue.length > 0
                      ? `Pending (${offlineQueue.length})`
                      : 'Online'}
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label="Open quick guide"
              title="How to use"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => refresh()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label="Sync data"
              title="Refresh data"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        <main
          className={`mx-auto w-full max-w-[1360px] flex-1 px-4 pt-5 pb-24 sm:px-8 sm:pt-7 lg:pb-8 ${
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
                      <strong>Offline Mode</strong> —{' '}
                      {mode === 'supabase'
                        ? `sales, repacks & Utang payments save durably on-device${
                            offlineQueue.length > 0
                              ? ` (${offlineQueue.length} queued)`
                              : ''
                          }.`
                        : 'local demo continues uninterrupted.'}
                    </>
                  ) : (
                    <>
                      <strong>{offlineQueue.length} queued record(s)</strong>{' '}
                      {offlineQueue.some((q) => q.status === 'conflict')
                        ? 'include stock conflicts needing review.'
                        : 'ready to sync to cloud.'}
                    </>
                  )}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQueueModalOpen(true)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                >
                  Inspect Queue ({offlineQueue.length})
                </button>
                {isOnline && offlineQueue.length > 0 ? (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void syncOfflineQueue(true)}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {syncing ? 'Syncing...' : 'Sync Now'}
                  </button>
                ) : null}
              </div>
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

        {/* Thumb-Friendly Fixed Mobile & Portrait Tablet Bottom Navigation */}
        <nav
          aria-label="Quick branch navigation"
          className="no-print fixed right-0 bottom-0 left-0 z-40 flex h-[calc(4rem+env(safe-area-inset-bottom))] transform-gpu items-stretch border-t border-slate-200/90 bg-white pb-[env(safe-area-inset-bottom)] select-none lg:hidden"
        >
          {allowedNav.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`relative flex flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition ${
                  active ? 'font-semibold text-slate-950' : 'text-slate-500'
                }`}
              >
                {active ? (
                  <span className="absolute top-0 h-0.5 w-8 rounded-full bg-emerald-600" />
                ) : null}
                <span className="relative">
                  <Icon
                    className={`h-5 w-5 ${
                      active ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  />
                  {item.id === 'panay' && pendingTransferCount > 0 ? (
                    <span className="absolute -top-1.5 -right-2.5 rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white">
                      {pendingTransferCount}
                    </span>
                  ) : null}
                </span>
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative flex flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition ${
              allowedNav.slice(4).some((i) => i.id === activeTab)
                ? 'font-semibold text-emerald-700'
                : 'text-slate-500'
            }`}
            aria-label="Open more menu"
          >
            {allowedNav.slice(4).some((i) => i.id === activeTab) ? (
              <span className="absolute top-0 h-0.5 w-8 rounded-full bg-emerald-600" />
            ) : null}
            <MoreHorizontal className="h-5 w-5" />
            <span>More</span>
          </button>
        </nav>
      </div>

      <ReceiptModal sale={receiptSale} onClose={() => setReceiptSale(null)} />
      <QuickHelpModal
        open={helpOpen}
        role={user.role}
        onClose={() => setHelpOpen(false)}
      />
      <OfflineQueueModal
        open={queueModalOpen}
        onClose={() => setQueueModalOpen(false)}
        onViewReceipt={(sale) => setReceiptSale(sale)}
        pinConfigured={pinConfigured}
        onOpenPinSetup={() => {
          setQueueModalOpen(false);
          setNewPinDraft('');
          setSetupPinModalOpen(true);
        }}
        onClearPin={() => {
          if (!user) return;
          clearOfflinePin(user.id);
          setPinConfigured(false);
          setUnlockMode('password');
          pushToast('info', 'Offline Counter PIN removed from this device.');
        }}
      />

      {/* Quick 4-Digit Offline PIN Setup Modal */}
      {setupPinModalOpen ? (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveOfflinePin}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-950">
                  Set 4-Digit Offline PIN
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Lets you lock &amp; unlock this counter instantly even when internet is down.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSetupPinModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Choose 4 to 6 Digits
              </label>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]{4,6}"
                maxLength={6}
                required
                value={newPinDraft}
                onChange={(e) =>
                  setNewPinDraft(e.target.value.replace(/\D/g, '').slice(0, 6))
                }
                placeholder="e.g. 2468"
                className="h-11 w-full rounded-lg border border-slate-200 px-3 text-center text-lg font-semibold tracking-[0.35em] text-slate-900 outline-none focus:border-slate-900"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSetupPinModalOpen(false)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={newPinDraft.length < 4}
                className="min-h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                Save PIN &amp; Lock
              </button>
            </div>
          </form>
        </div>
      ) : null}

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
                {pinConfigured && isOnline ? (
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setUnlockMode('pin');
                        setUnlockError(null);
                      }}
                      className={`min-h-8 rounded-md font-medium transition ${
                        unlockMode === 'pin'
                          ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Offline PIN
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUnlockMode('password');
                        setUnlockError(null);
                      }}
                      className={`min-h-8 rounded-md font-medium transition ${
                        unlockMode === 'password'
                          ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Password
                    </button>
                  </div>
                ) : null}

                {unlockMode === 'pin' && pinConfigured ? (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Enter Counter PIN (Works Offline)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={unlockPin}
                      onChange={(e) => {
                        setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (unlockError) setUnlockError(null);
                      }}
                      placeholder="••••"
                      className="h-11 w-full rounded-lg border border-slate-200 px-3 text-center text-lg font-semibold tracking-[0.35em] text-slate-900 outline-none focus:border-slate-900"
                    />
                  </div>
                ) : (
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
                )}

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
              {pinConfigured && mode === 'supabase' && isOnline && unlockMode === 'pin' ? (
                <button
                  type="button"
                  onClick={() => {
                    setUnlockMode('password');
                    setUnlockError(null);
                  }}
                  className="flex min-h-8 w-full items-center justify-center text-[11px] font-medium text-slate-400 hover:text-slate-600"
                >
                  Forgot PIN? Use Account Password
                </button>
              ) : null}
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
