'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getSupabaseConfig } from '@/lib/supabase/config';
import { createClient } from '@/lib/supabase/client';
import { DEMO_STAFF, createDemoSeedSnapshot } from '@/lib/demo-seed';
import {
  demoAdjustPonteStock,
  demoCancelFeedTransfer,
  demoCompletePosSale,
  demoCreateProduct,
  demoDispatchFeedTransfer,
  demoOpenFeedSack,
  demoReceiveBodegaStock,
  demoReceiveFeedTransfer,
  demoRecordBodegaAudit,
  demoRecordCreditPayment,
  demoSaveShiftClosing,
  demoSettleCreditSale,
  demoUpdatePontePrice,
  demoUpdateProductPricing,
  demoUpdateStaffRole,
  demoVoidPosSale,
  fetchSupabaseSnapshot,
  generateClientTxId,
  loadDemoSnapshot,
  resetDemoSnapshot,
  saveDemoSnapshot,
  supabaseAdjustPonteStock,
  supabaseCancelFeedTransfer,
  supabaseCompletePosSale,
  supabaseCreateProduct,
  supabaseDispatchFeedTransfer,
  supabaseOpenFeedSack,
  supabaseReceiveBodegaStock,
  supabaseReceiveFeedTransfer,
  supabaseRecordBodegaAudit,
  supabaseRecordCreditPayment,
  supabaseSaveShiftClosing,
  supabaseSettleCreditSale,
  supabaseUpdatePontePrice,
  supabaseUpdateProductPricing,
  supabaseUpdateStaffRole,
  supabaseVoidPosSale,
} from '@/lib/pos-service';
import {
  acquireSyncLease,
  broadcastOfflineSyncUpdate,
  cacheCloudSnapshot,
  clearCachedUserProfile,
  exportOfflineQueueBackup,
  isConnectivityError,
  loadCachedCloudSnapshotDurable,
  loadCachedCloudSnapshotSync,
  loadCachedUserProfile,
  loadOfflineQueueDurable,
  loadOfflineQueueSync,
  probeCloudHealth,
  releaseSyncLease,
  saveCachedUserProfile,
  saveOfflineQueueDurable,
  subscribeOfflineSyncBroadcast,
  withNetworkTimeout,
} from '@/lib/offline-queue';
import { formatPeso, round2 } from '@/lib/format';
import type {
  BodegaAuditInput,
  CheckoutInput,
  ConnectionState,
  NewProductInput,
  OfflineAction,
  PaymentMethod,
  PosSnapshot,
  Product,
  Sale,
  SaveShiftClosingInput,
  StaffProfile,
  UserRole,
} from '@/types/pos';

export interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface PosContextValue {
  mode: 'supabase' | 'demo';
  isOnline: boolean;
  connectionState: ConnectionState;
  lastSyncedAt: string | null;
  offlineQueue: OfflineAction[];
  syncOfflineQueue: (includeConflicts?: boolean) => Promise<void>;
  retryOfflineItem: (actionId: string) => Promise<void>;
  discardOfflineItem: (actionId: string) => Promise<void>;
  exportOfflineBackup: () => void;
  loading: boolean;
  syncing: boolean;
  realtimeConnected: boolean;
  user: StaffProfile | null;
  snapshot: PosSnapshot;
  toasts: ToastMessage[];
  dismissToast: (id: number) => void;
  pushToast: (kind: ToastMessage['kind'], text: string) => void;

  // Auth actions
  signInDemoRole: (role: UserRole) => void;
  signInWithSupabase: (email: string, password: string) => Promise<void>;
  signUpWithSupabase: (email: string, password: string, fullName: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  resetDemoData: () => void;

  // Business actions
  receiveBodegaStock: (
    productId: number,
    sacksQty: number,
    supplierName: string,
    notes: string
  ) => Promise<void>;
  dispatchFeedTransfer: (
    productId: number,
    sacksQty: number,
    instantReceive: boolean,
    notes: string
  ) => Promise<void>;
  receiveFeedTransfer: (transferId: number) => Promise<void>;
  cancelFeedTransfer: (transferId: number, reason: string) => Promise<void>;
  recordBodegaAudit: (input: BodegaAuditInput) => Promise<void>;
  openFeedSack: (
    productId: number,
    sacksToOpen: number,
    notes: string
  ) => Promise<void>;
  adjustPonteStock: (
    productId: number,
    movementType: 'supplier_in' | 'spoilage' | 'adjustment',
    qtyDelta: number,
    notes: string
  ) => Promise<void>;
  updatePontePrice: (
    productId: number,
    newPrice: number,
    reason?: string
  ) => Promise<void>;
  completePosSale: (input: CheckoutInput) => Promise<Sale | null>;
  voidPosSale: (saleId: number, reason: string) => Promise<void>;
  settleCreditSale: (
    saleId: number,
    method: Exclude<PaymentMethod, 'credit'>
  ) => Promise<void>;
  recordCreditPayment: (
    saleId: number,
    amount: number,
    method: Exclude<PaymentMethod, 'credit'>,
    notes?: string
  ) => Promise<void>;
  saveShiftClosing: (input: SaveShiftClosingInput) => Promise<void>;
  createProduct: (input: NewProductInput) => Promise<void>;
  updateProductPricing: (
    productId: number,
    updates: Partial<
      Pick<
        Product,
        | 'sack_price'
        | 'half_sack_price'
        | 'kilo_price'
        | 'cost_per_sack'
        | 'unit_price'
        | 'cost_per_unit'
        | 'low_stock_threshold'
        | 'is_active'
      >
    >
  ) => Promise<void>;
  updateStaffRole: (
    staffId: string,
    role: UserRole,
    isActive: boolean
  ) => Promise<void>;
}

const PosContext = createContext<PosContextValue | null>(null);

const DEMO_ROLE_STORAGE_KEY = 'agripos_demo_active_role_v1';
const CLOUD_MUTATION_TIMEOUT_MS = 6500;
const CLOUD_READ_TIMEOUT_MS = 8000;

async function replaySingleOfflineAction(action: OfflineAction): Promise<void> {
  const payload = action.payload;
  switch (payload.kind) {
    case 'pos_sale':
      await withNetworkTimeout(
        supabaseCompletePosSale(payload.input),
        CLOUD_READ_TIMEOUT_MS
      );
      return;
    case 'open_sack':
      await withNetworkTimeout(
        supabaseOpenFeedSack(
          payload.product_id,
          payload.sacks_to_open,
          payload.notes
        ),
        CLOUD_READ_TIMEOUT_MS
      );
      return;
    case 'ponte_stock':
      await withNetworkTimeout(
        supabaseAdjustPonteStock(
          payload.product_id,
          payload.movement_type,
          payload.qty_delta,
          payload.notes
        ),
        CLOUD_READ_TIMEOUT_MS
      );
      return;
    case 'credit_payment':
      await withNetworkTimeout(
        supabaseRecordCreditPayment(
          payload.sale_id,
          payload.amount,
          payload.payment_method,
          payload.notes
        ),
        CLOUD_READ_TIMEOUT_MS
      );
      return;
  }
}

export function PosProvider({ children }: { children: React.ReactNode }) {
  const { url: supabaseUrl, key: supabaseKey, isConfigured } = getSupabaseConfig();
  const mode: 'supabase' | 'demo' = isConfigured ? 'supabase' : 'demo';

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>('online');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineAction[]>([]);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [user, setUser] = useState<StaffProfile | null>(null);
  const [snapshot, setSnapshot] = useState<PosSnapshot>(() =>
    createDemoSeedSnapshot()
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const isOwnerRef = useRef(false);
  isOwnerRef.current = user?.role === 'owner';
  const tabIdRef = useRef<string>(generateClientTxId());
  const syncInFlightRef = useRef(false);

  const isOnline = connectionState !== 'offline';

  const pushToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const persistQueue = useCallback(
    async (nextQueue: OfflineAction[]) => {
      setOfflineQueue(nextQueue);
      const res = await saveOfflineQueueDurable(nextQueue);
      if (!res.ok && res.warning) {
        pushToast('error', res.warning);
      }
      broadcastOfflineSyncUpdate();
    },
    [pushToast]
  );

  const refreshSupabase = useCallback(
    async (ownerOverride?: boolean, silent = false) => {
      if (mode !== 'supabase') return;
      setSyncing(true);
      try {
        const next = await withNetworkTimeout(
          fetchSupabaseSnapshot(ownerOverride ?? isOwnerRef.current),
          CLOUD_READ_TIMEOUT_MS
        );
        setSnapshot(next);
        cacheCloudSnapshot(next);
        setConnectionState('online');
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isConnectivityError(err)) {
          setConnectionState('offline');
          const cached =
            (await loadCachedCloudSnapshotDurable()) ??
            loadCachedCloudSnapshotSync();
          if (cached) {
            setSnapshot(cached);
          }
          if (!silent) {
            pushToast(
              'info',
              'Cloud unreachable — using cached counter data. Sales will queue locally.'
            );
          }
        } else if (!silent) {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Failed to sync with Supabase'
          );
        }
      } finally {
        setSyncing(false);
      }
    },
    [mode, pushToast]
  );

  const runFifoSync = useCallback(
    async (opts?: { includeConflicts?: boolean; onlyActionId?: string; silent?: boolean }) => {
      if (mode !== 'supabase') return;
      if (syncInFlightRef.current) return;

      const currentQueue = await loadOfflineQueueDurable();
      if (currentQueue.length === 0) {
        setOfflineQueue([]);
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnectionState('offline');
        if (!opts?.silent) {
          pushToast('info', 'Still offline — queued items stay safely stored on device.');
        }
        return;
      }

      const tabId = tabIdRef.current;
      if (!acquireSyncLease(tabId)) {
        return;
      }

      syncInFlightRef.current = true;
      setSyncing(true);
      setConnectionState('reconnecting');

      const remaining: OfflineAction[] = [];
      let syncedCount = 0;
      let conflictCount = 0;
      let hitNetworkFailure = false;

      try {
        for (let i = 0; i < currentQueue.length; i++) {
          const item = currentQueue[i];

          if (hitNetworkFailure) {
            remaining.push(item);
            continue;
          }

          if (opts?.onlyActionId && item.id !== opts.onlyActionId) {
            remaining.push(item);
            continue;
          }

          if (!opts?.onlyActionId && !opts?.includeConflicts && item.status === 'conflict') {
            remaining.push(item);
            continue;
          }

          try {
            await replaySingleOfflineAction(item);
            syncedCount += 1;
          } catch (err) {
            if (isConnectivityError(err)) {
              hitNetworkFailure = true;
              setConnectionState('offline');
              remaining.push({
                ...item,
                attempts: item.attempts + 1,
                last_error: 'Waiting for stable internet connection',
              });
            } else {
              conflictCount += 1;
              remaining.push({
                ...item,
                status: 'conflict',
                attempts: item.attempts + 1,
                last_error:
                  err instanceof Error ? err.message : 'Cloud rejected transaction',
              });
            }
          }
        }

        await persistQueue(remaining);

        if (!hitNetworkFailure) {
          setConnectionState('online');
        }

        if (syncedCount > 0) {
          await refreshSupabase(undefined, true);
          pushToast(
            'success',
            `Synced ${syncedCount} offline transaction(s) to Supabase Cloud.`
          );
        }
        if (conflictCount > 0) {
          pushToast(
            'error',
            `${conflictCount} queued item(s) need attention — tap Pending Sync to resolve.`
          );
        } else if (hitNetworkFailure && !opts?.silent) {
          pushToast(
            'info',
            'Internet unstable — pending transactions remain safely stored on device.'
          );
        }
      } finally {
        releaseSyncLease(tabId);
        syncInFlightRef.current = false;
        setSyncing(false);
      }
    },
    [mode, persistQueue, refreshSupabase, pushToast]
  );

  const syncOfflineQueue = useCallback(
    async (includeConflicts = true) => {
      await runFifoSync({ includeConflicts, silent: false });
    },
    [runFifoSync]
  );

  const retryOfflineItem = useCallback(
    async (actionId: string) => {
      await runFifoSync({ includeConflicts: true, onlyActionId: actionId, silent: false });
    },
    [runFifoSync]
  );

  const discardOfflineItem = useCallback(
    async (actionId: string) => {
      const current = await loadOfflineQueueDurable();
      const next = current.filter((item) => item.id !== actionId);
      await persistQueue(next);
      pushToast('info', 'Removed item from local offline queue.');
    },
    [persistQueue, pushToast]
  );

  const exportOfflineBackup = useCallback(() => {
    exportOfflineQueueBackup(offlineQueue);
    pushToast('success', 'Downloaded offline queue backup JSON.');
  }, [offlineQueue, pushToast]);

  // Hydrate durable queue from IndexedDB + listen to browser online/offline & sibling tabs
  useEffect(() => {
    const initialOnline =
      typeof navigator === 'undefined' ? true : navigator.onLine;
    setConnectionState(initialOnline ? 'online' : 'offline');
    setOfflineQueue(loadOfflineQueueSync());

    void loadOfflineQueueDurable().then((q) => {
      if (q.length > 0) setOfflineQueue(q);
    });

    const handleOnline = () => {
      setConnectionState('reconnecting');
      pushToast('info', 'Signal restored — syncing pending counter records...');
      if (mode === 'supabase') {
        void runFifoSync({ includeConflicts: false, silent: true }).then(() =>
          refreshSupabase(undefined, true)
        );
      } else {
        setConnectionState('online');
      }
    };

    const handleOffline = () => {
      setConnectionState('offline');
      pushToast(
        'info',
        mode === 'supabase'
          ? 'Offline mode — counter sales, repacks & Utang payments save locally.'
          : 'Offline detected — Local Demo Mode continues uninterrupted.'
      );
    };

    const unsubBroadcast = subscribeOfflineSyncBroadcast(() => {
      void loadOfflineQueueDurable().then((q) => setOfflineQueue(q));
      if (mode === 'supabase' && isOnline) {
        void refreshSupabase(undefined, true);
      }
    });

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubBroadcast();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [mode, isOnline, pushToast, runFifoSync, refreshSupabase]);

  // Zombie Wi-Fi background recovery probe: detects real internet restoration
  // even when the store router stayed up and browser never fired `online`.
  useEffect(() => {
    if (mode !== 'supabase' || !user) return;
    const hasPending = offlineQueue.some((item) => item.status === 'pending');
    if (connectionState === 'online' && !hasPending) return;

    const timer = setInterval(async () => {
      const healthy = await probeCloudHealth(supabaseUrl, supabaseKey, 3500);
      if (healthy) {
        setConnectionState('online');
        if (hasPending) {
          await runFifoSync({ includeConflicts: false, silent: true });
        } else {
          await refreshSupabase(undefined, true);
        }
      }
    }, 20_000);

    return () => clearInterval(timer);
  }, [
    mode,
    user,
    connectionState,
    offlineQueue,
    supabaseUrl,
    supabaseKey,
    runFifoSync,
    refreshSupabase,
  ]);

  // Initial load: Demo or Supabase Auth (with True Offline Session Restore!)
  useEffect(() => {
    if (mode === 'demo') {
      const loaded = loadDemoSnapshot();
      setSnapshot(loaded);
      try {
        const savedRole = window.localStorage.getItem(
          DEMO_ROLE_STORAGE_KEY
        ) as UserRole | null;
        if (savedRole) {
          const found = loaded.staff.find((s) => s.role === savedRole);
          setUser(found ?? DEMO_STAFF[0]);
        } else {
          setUser(null);
        }
      } catch {
        setUser(null);
      }
      setLoading(false);
      return;
    }

    let active = true;
    const supabase = createClient();

    async function restoreOfflineCounterSession(): Promise<boolean> {
      const cachedProfile = loadCachedUserProfile();
      if (!cachedProfile || !cachedProfile.is_active) return false;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      // Keep counter running if local session token or cached staff profile is valid on this device
      if (!session && !cachedProfile) return false;

      if (!active) return true;
      isOwnerRef.current = cachedProfile.role === 'owner';
      setUser(cachedProfile);
      setConnectionState('offline');
      const cachedSnap =
        (await loadCachedCloudSnapshotDurable()) ?? loadCachedCloudSnapshotSync();
      if (cachedSnap && active) {
        setSnapshot(cachedSnap);
      }
      pushToast(
        'info',
        `Offline mode — resumed ${cachedProfile.full_name} from local counter cache.`
      );
      return true;
    }

    async function loadSessionAndProfile() {
      try {
        // Fast-path: if browser already knows it's offline, boot immediately from cache without waiting!
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const restored = await restoreOfflineCounterSession();
          if (!restored && active) {
            setUser(null);
          }
          if (active) setLoading(false);
          return;
        }

        const authRes = (await withNetworkTimeout(
          supabase.auth.getUser(),
          5000
        )) as {
          data: { user: { id: string; email?: string } | null };
          error: Error | null;
        };
        const authUser = authRes.data?.user ?? null;
        const authErr = authRes.error ?? null;

        if (!active) return;

        if (authErr && isConnectivityError(authErr)) {
          const restored = await restoreOfflineCounterSession();
          if (!restored && active) setUser(null);
          if (active) setLoading(false);
          return;
        }

        if (!authUser) {
          clearCachedUserProfile();
          setUser(null);
          setLoading(false);
          return;
        }

        const { data: profile, error } = await withNetworkTimeout(
          Promise.resolve(
            supabase.from('profiles').select('*').eq('id', authUser.id).single()
          ),
          5000
        );

        if (!active) return;

        if (error && isConnectivityError(error)) {
          const restored = await restoreOfflineCounterSession();
          if (!restored && active) setUser(null);
          if (active) setLoading(false);
          return;
        }

        if (error || !profile) {
          pushToast(
            'error',
            'Profile not found. Make sure 001_initial_schema.sql has been applied.'
          );
          setUser(null);
          setLoading(false);
          return;
        }

        if (!profile.is_active) {
          await supabase.auth.signOut();
          clearCachedUserProfile();
          pushToast(
            'error',
            'Account is inactive or awaiting Owner activation.'
          );
          setUser(null);
          setLoading(false);
          return;
        }

        const staffRole = profile.role as UserRole;
        isOwnerRef.current = staffRole === 'owner';

        const verifiedUser: StaffProfile = {
          id: String(profile.id),
          email: String(profile.email),
          full_name: String(profile.full_name),
          role: staffRole,
          branch_code: profile.branch_code ?? null,
          is_active: Boolean(profile.is_active),
        };
        setUser(verifiedUser);
        saveCachedUserProfile(verifiedUser);

        try {
          const next = await withNetworkTimeout(
            fetchSupabaseSnapshot(staffRole === 'owner'),
            CLOUD_READ_TIMEOUT_MS
          );
          if (active) {
            setSnapshot(next);
            cacheCloudSnapshot(next);
            setConnectionState('online');
            setLastSyncedAt(new Date().toISOString());
          }
        } catch (snapErr) {
          if (isConnectivityError(snapErr)) {
            setConnectionState('offline');
            const cached =
              (await loadCachedCloudSnapshotDurable()) ??
              loadCachedCloudSnapshotSync();
            if (cached && active) setSnapshot(cached);
          } else if (active) {
            pushToast(
              'error',
              snapErr instanceof Error ? snapErr.message : 'Failed to load data'
            );
          }
        }
      } catch (err) {
        if (isConnectivityError(err)) {
          const restored = await restoreOfflineCounterSession();
          if (!restored && active) setUser(null);
        } else if (active) {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Failed to connect to Supabase'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSessionAndProfile();

    const {
      data: { subscription: authSub },
    } = supabase.auth.onAuthStateChange((event: string) => {
      if (event === 'SIGNED_OUT') {
        clearCachedUserProfile();
        setUser(null);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        void loadSessionAndProfile();
      }
    });

    return () => {
      active = false;
      authSub.unsubscribe();
    };
  }, [mode, pushToast]);

  // Realtime subscription when signed in on Supabase mode (debounced)
  useEffect(() => {
    if (mode !== 'supabase' || !user || connectionState === 'offline') {
      setRealtimeConnected(false);
      return;
    }

    const supabase = createClient();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshSupabase(undefined, true);
      }, 350);
    };

    const channel = supabase
      .channel('agripos-live-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'inventory_balances' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stock_transfers' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sales' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'credit_payments' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_closings' },
        scheduleRefresh
      )
      .subscribe((status: string) => {
        setRealtimeConnected(status === 'SUBSCRIBED');
      });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
      setRealtimeConnected(false);
    };
  }, [mode, user, connectionState, refreshSupabase]);

  const signInDemoRole = useCallback(
    (role: UserRole) => {
      const found =
        snapshot.staff.find((s) => s.role === role) ??
        DEMO_STAFF.find((s) => s.role === role) ??
        DEMO_STAFF[0];
      setUser(found);
      try {
        window.localStorage.setItem(DEMO_ROLE_STORAGE_KEY, found.role);
      } catch {
        // ignore
      }
      pushToast('info', `Signed in as ${found.full_name}`);
    },
    [snapshot.staff, pushToast]
  );

  const signInWithSupabase = useCallback(
    async (email: string, password: string) => {
      const supabase = createClient();
      const signInRes = (await withNetworkTimeout(
        supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        }),
        8000
      )) as { error: { message: string } | null };
      if (signInRes.error) throw new Error(signInRes.error.message);
      setConnectionState('online');
      pushToast('success', 'Signed in to AgriPOS Cloud');
    },
    [pushToast]
  );

  const signUpWithSupabase = useCallback(
    async (email: string, password: string, fullName: string) => {
      const supabase = createClient();
      const { error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: fullName.trim() },
        },
      });
      if (error) throw new Error(error.message);
      pushToast(
        'success',
        'Account created! Awaiting Owner activation.'
      );
    },
    [pushToast]
  );

  const signOut = useCallback(async () => {
    clearCachedUserProfile();
    if (mode === 'supabase') {
      const supabase = createClient();
      try {
        await withNetworkTimeout(supabase.auth.signOut(), 3500);
      } catch {
        // Still clear local state even if signing out offline
      }
    } else {
      try {
        window.localStorage.removeItem(DEMO_ROLE_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    setUser(null);
    pushToast('info', 'Signed out');
  }, [mode, pushToast]);

  const refresh = useCallback(async () => {
    if (mode === 'supabase') {
      await refreshSupabase(undefined, false);
    } else {
      setSnapshot(loadDemoSnapshot());
    }
  }, [mode, refreshSupabase]);

  const resetDemoData = useCallback(() => {
    if (mode !== 'demo') return;
    const fresh = resetDemoSnapshot();
    setSnapshot(fresh);
    pushToast('info', 'Demo data reset to fresh sample stock & sales');
  }, [mode, pushToast]);

  const commitDemo = useCallback(
    (updater: (prev: PosSnapshot) => PosSnapshot) => {
      setSnapshot((prev) => {
        const next = updater(prev);
        saveDemoSnapshot(next);
        return next;
      });
    },
    []
  );

  const receiveBodegaStock = useCallback(
    async (
      productId: number,
      sacksQty: number,
      supplierName: string,
      notes: string
    ) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseReceiveBodegaStock(productId, sacksQty, supplierName, notes),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoReceiveBodegaStock(prev, user, productId, sacksQty, supplierName, notes)
        );
      }
      pushToast('success', `Added +${sacksQty} sack(s) to Bodega warehouse`);
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const dispatchFeedTransfer = useCallback(
    async (
      productId: number,
      sacksQty: number,
      instantReceive: boolean,
      notes: string
    ) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseDispatchFeedTransfer(productId, sacksQty, instantReceive, notes),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoDispatchFeedTransfer(prev, user, productId, sacksQty, instantReceive, notes)
        );
      }
      pushToast(
        'success',
        instantReceive
          ? `Transferred ${sacksQty} sack(s) from Bodega directly into Panay`
          : `Dispatched ${sacksQty} sack(s) to Panay (awaiting confirmation)`
      );
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const receiveFeedTransfer = useCallback(
    async (transferId: number) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseReceiveFeedTransfer(transferId),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) => demoReceiveFeedTransfer(prev, user, transferId));
      }
      pushToast('success', 'Transfer confirmed! Sealed sacks added to Panay stock.');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const cancelFeedTransfer = useCallback(
    async (transferId: number, reason: string) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseCancelFeedTransfer(transferId, reason),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoCancelFeedTransfer(prev, user, transferId, reason)
        );
      }
      pushToast('info', 'Transfer cancelled and sacks returned to Bodega.');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const recordBodegaAudit = useCallback(
    async (input: BodegaAuditInput) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseRecordBodegaAudit(input),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) => demoRecordBodegaAudit(prev, user, input));
      }
      pushToast(
        'success',
        input.action === 'cycle_count'
          ? 'Physical cycle count saved to Bodega audit ledger'
          : 'Damaged sack & salvaged kilos recorded'
      );
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const openFeedSack = useCallback(
    async (productId: number, sacksToOpen: number, notes: string) => {
      if (!user) throw new Error('Not signed in');
      const prod = snapshot.products.find((p) => p.id === productId);
      const kgAdded = sacksToOpen * (prod?.kg_per_sack ?? 50);

      if (mode === 'supabase') {
        const currentlyOffline =
          connectionState === 'offline' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!currentlyOffline) {
          try {
            await withNetworkTimeout(
              supabaseOpenFeedSack(productId, sacksToOpen, notes),
              CLOUD_MUTATION_TIMEOUT_MS
            );
            await refreshSupabase(undefined, true);
            pushToast(
              'success',
              `Opened ${sacksToOpen} sack(s) → +${kgAdded} kg ready for per-kilo sales`
            );
            return;
          } catch (err) {
            if (!isConnectivityError(err)) throw err;
            setConnectionState('offline');
          }
        }

        // Offline FIFO fallback for Panay sack opening
        const nextSnap = demoOpenFeedSack(snapshot, user, productId, sacksToOpen, notes);
        setSnapshot(nextSnap);
        cacheCloudSnapshot(nextSnap);

        const action: OfflineAction = {
          id: generateClientTxId(),
          kind: 'open_sack',
          created_at: new Date().toISOString(),
          branch_code: 'panay',
          actor_name: user.full_name,
          label: `Open ${sacksToOpen} sack(s) ${prod?.name ?? `#${productId}`} (+${kgAdded} kg)`,
          attempts: 0,
          last_error: null,
          status: 'pending',
          payload: {
            kind: 'open_sack',
            product_id: productId,
            sacks_to_open: sacksToOpen,
            notes,
          },
        };
        const currentQ = await loadOfflineQueueDurable();
        await persistQueue([...currentQ, action]);
        pushToast('info', 'Saved sack repack offline — will auto-sync to cloud.');
        return;
      }

      commitDemo((prev) =>
        demoOpenFeedSack(prev, user, productId, sacksToOpen, notes)
      );
      pushToast(
        'success',
        `Opened ${sacksToOpen} sack(s) → +${kgAdded} kg ready for per-kilo sales`
      );
    },
    [
      user,
      snapshot,
      mode,
      connectionState,
      refreshSupabase,
      persistQueue,
      commitDemo,
      pushToast,
    ]
  );

  const adjustPonteStock = useCallback(
    async (
      productId: number,
      movementType: 'supplier_in' | 'spoilage' | 'adjustment',
      qtyDelta: number,
      notes: string
    ) => {
      if (!user) throw new Error('Not signed in');
      const prod = snapshot.products.find((p) => p.id === productId);

      if (mode === 'supabase') {
        const currentlyOffline =
          connectionState === 'offline' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!currentlyOffline) {
          try {
            await withNetworkTimeout(
              supabaseAdjustPonteStock(productId, movementType, qtyDelta, notes),
              CLOUD_MUTATION_TIMEOUT_MS
            );
            await refreshSupabase(undefined, true);
            pushToast(
              'success',
              movementType === 'spoilage'
                ? 'Spoilage recorded and deducted from Ponte stock'
                : 'Ponte vegetable inventory updated'
            );
            return;
          } catch (err) {
            if (!isConnectivityError(err)) throw err;
            setConnectionState('offline');
          }
        }

        const nextSnap = demoAdjustPonteStock(
          snapshot,
          user,
          productId,
          movementType,
          qtyDelta,
          notes
        );
        setSnapshot(nextSnap);
        cacheCloudSnapshot(nextSnap);

        const action: OfflineAction = {
          id: generateClientTxId(),
          kind: 'ponte_stock',
          created_at: new Date().toISOString(),
          branch_code: 'ponte',
          actor_name: user.full_name,
          label: `${movementType === 'spoilage' ? 'Spoilage' : 'Restock'} ${
            prod?.name ?? `#${productId}`
          } (${qtyDelta > 0 ? '+' : ''}${qtyDelta} ${prod?.veg_unit ?? ''})`,
          attempts: 0,
          last_error: null,
          status: 'pending',
          payload: {
            kind: 'ponte_stock',
            product_id: productId,
            movement_type: movementType,
            qty_delta: qtyDelta,
            notes,
          },
        };
        const currentQ = await loadOfflineQueueDurable();
        await persistQueue([...currentQ, action]);
        pushToast('info', 'Saved Ponte stock update offline — will auto-sync.');
        return;
      }

      commitDemo((prev) =>
        demoAdjustPonteStock(prev, user, productId, movementType, qtyDelta, notes)
      );
      pushToast(
        'success',
        movementType === 'spoilage'
          ? 'Spoilage recorded and deducted from Ponte stock'
          : 'Ponte vegetable inventory updated'
      );
    },
    [
      user,
      snapshot,
      mode,
      connectionState,
      refreshSupabase,
      persistQueue,
      commitDemo,
      pushToast,
    ]
  );

  const updatePontePrice = useCallback(
    async (productId: number, newPrice: number, reason = '') => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseUpdatePontePrice(productId, newPrice, reason),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoUpdatePontePrice(prev, user, productId, newPrice, reason)
        );
      }
      pushToast('success', reason ? `Price updated (${reason})` : 'Vegetable price updated');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const completePosSale = useCallback(
    async (input: CheckoutInput): Promise<Sale | null> => {
      if (!user) throw new Error('Not signed in');
      const txId = input.client_tx_id ?? generateClientTxId();
      const txInput: CheckoutInput = {
        ...input,
        client_tx_id: txId,
      };

      if (mode === 'supabase') {
        const currentlyOffline =
          connectionState === 'offline' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);

        if (!currentlyOffline) {
          try {
            const saleId = await withNetworkTimeout(
              supabaseCompletePosSale(txInput),
              CLOUD_MUTATION_TIMEOUT_MS
            );
            const fresh = await withNetworkTimeout(
              fetchSupabaseSnapshot(isOwnerRef.current),
              CLOUD_READ_TIMEOUT_MS
            );
            setSnapshot(fresh);
            cacheCloudSnapshot(fresh);
            setConnectionState('online');
            setLastSyncedAt(new Date().toISOString());
            const created =
              fresh.sales.find((s) => s.id === saleId) ?? fresh.sales[0] ?? null;
            pushToast('success', `Sale completed (${created?.receipt_no ?? 'OK'})`);
            return created;
          } catch (err) {
            if (!isConnectivityError(err)) throw err;
            setConnectionState('offline');
          }
        }

        // Fast Zombie Wi-Fi / Offline Failover: optimistic stock deduction + durable FIFO queue
        const optimistic = demoCompletePosSale(snapshot, user, txInput);
        const queuedSale: Sale = {
          ...optimistic.sale,
          receipt_no: `OFF-${optimistic.sale.receipt_no}`,
          notes: [optimistic.sale.notes, 'Offline copy — pending cloud sync']
            .filter(Boolean)
            .join(' • '),
        };
        const updatedSnapshot: PosSnapshot = {
          ...optimistic.snapshot,
          sales: [queuedSale, ...snapshot.sales],
        };
        setSnapshot(updatedSnapshot);
        cacheCloudSnapshot(updatedSnapshot);

        const action: OfflineAction = {
          id: txId,
          kind: 'pos_sale',
          created_at: queuedSale.created_at,
          branch_code: txInput.branch_code,
          actor_name: user.full_name,
          label: `${
            txInput.branch_code === 'panay' ? 'Panay' : 'Ponte'
          } Sale · ${formatPeso(queuedSale.total)} (${queuedSale.items.length} item${
            queuedSale.items.length === 1 ? '' : 's'
          })`,
          amount_peso: queuedSale.total,
          attempts: 0,
          last_error: null,
          status: 'pending',
          payload: { kind: 'pos_sale', input: txInput },
          preview_sale: queuedSale,
        };

        const currentQ = await loadOfflineQueueDurable();
        await persistQueue([...currentQ, action]);
        pushToast(
          'info',
          `Saved offline (${queuedSale.receipt_no}) — will auto-sync when cloud reconnects.`
        );
        return queuedSale;
      }

      const result = demoCompletePosSale(snapshot, user, txInput);
      setSnapshot(result.snapshot);
      saveDemoSnapshot(result.snapshot);
      if (result.autoOpenedNotes.length > 0) {
        pushToast('info', result.autoOpenedNotes[0]);
      }
      pushToast('success', `Sale completed (${result.sale.receipt_no})`);
      return result.sale;
    },
    [user, mode, connectionState, snapshot, persistQueue, pushToast]
  );

  const voidPosSale = useCallback(
    async (saleId: number, reason: string) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseVoidPosSale(saleId, reason),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) => demoVoidPosSale(prev, user, saleId, reason));
      }
      pushToast('info', 'Receipt voided and stock restored to inventory.');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const recordCreditPayment = useCallback(
    async (
      saleId: number,
      amount: number,
      method: Exclude<PaymentMethod, 'credit'>,
      notes = ''
    ) => {
      if (!user) throw new Error('Not signed in');
      const targetSale = snapshot.sales.find((s) => s.id === saleId);

      if (mode === 'supabase') {
        const currentlyOffline =
          connectionState === 'offline' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!currentlyOffline) {
          try {
            await withNetworkTimeout(
              supabaseRecordCreditPayment(saleId, amount, method, notes),
              CLOUD_MUTATION_TIMEOUT_MS
            );
            await refreshSupabase(undefined, true);
            pushToast('success', `Recorded Utang payment via ${method.toUpperCase()}`);
            return;
          } catch (err) {
            if (!isConnectivityError(err)) throw err;
            setConnectionState('offline');
          }
        }

        const nextSnap = demoRecordCreditPayment(
          snapshot,
          user,
          saleId,
          amount,
          method,
          notes
        );
        setSnapshot(nextSnap);
        cacheCloudSnapshot(nextSnap);

        const action: OfflineAction = {
          id: generateClientTxId(),
          kind: 'credit_payment',
          created_at: new Date().toISOString(),
          branch_code: targetSale?.branch_code ?? 'panay',
          actor_name: user.full_name,
          label: `Utang Payment · ${formatPeso(amount)} (${
            targetSale?.customer_name ?? `Receipt #${saleId}`
          })`,
          amount_peso: round2(amount),
          attempts: 0,
          last_error: null,
          status: 'pending',
          payload: {
            kind: 'credit_payment',
            sale_id: saleId,
            amount: round2(amount),
            payment_method: method,
            notes,
          },
        };
        const currentQ = await loadOfflineQueueDurable();
        await persistQueue([...currentQ, action]);
        pushToast('info', 'Utang payment saved offline — will auto-sync to cloud.');
        return;
      }

      commitDemo((prev) =>
        demoRecordCreditPayment(prev, user, saleId, amount, method, notes)
      );
      pushToast('success', `Recorded Utang payment via ${method.toUpperCase()}`);
    },
    [
      user,
      snapshot,
      mode,
      connectionState,
      refreshSupabase,
      persistQueue,
      commitDemo,
      pushToast,
    ]
  );

  const settleCreditSale = useCallback(
    async (saleId: number, method: Exclude<PaymentMethod, 'credit'>) => {
      if (!user) throw new Error('Not signed in');
      const targetSale = snapshot.sales.find((s) => s.id === saleId);
      const remaining = targetSale
        ? Math.max(0, round2(targetSale.total - (targetSale.amount_paid ?? 0)))
        : 0;

      if (mode === 'supabase') {
        const currentlyOffline =
          connectionState === 'offline' ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!currentlyOffline) {
          try {
            await withNetworkTimeout(
              supabaseSettleCreditSale(saleId, method),
              CLOUD_MUTATION_TIMEOUT_MS
            );
            await refreshSupabase(undefined, true);
            pushToast('success', `Credit sale settled via ${method.toUpperCase()}`);
            return;
          } catch (err) {
            if (!isConnectivityError(err)) throw err;
            setConnectionState('offline');
          }
        }
        if (remaining > 0) {
          await recordCreditPayment(saleId, remaining, method, 'Full balance settled');
          return;
        }
      } else {
        commitDemo((prev) => demoSettleCreditSale(prev, user, saleId, method));
        pushToast('success', `Credit sale settled via ${method.toUpperCase()}`);
      }
    },
    [
      user,
      snapshot.sales,
      mode,
      connectionState,
      refreshSupabase,
      recordCreditPayment,
      commitDemo,
      pushToast,
    ]
  );

  const saveShiftClosing = useCallback(
    async (input: SaveShiftClosingInput) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseSaveShiftClosing(input),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) => demoSaveShiftClosing(prev, user, input));
      }
      pushToast('success', 'Shift Z-Reading saved to permanent audit log');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const createProduct = useCallback(
    async (input: NewProductInput) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseCreateProduct(input),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) => demoCreateProduct(prev, user, input));
      }
      pushToast('success', `Added "${input.name}" to catalog`);
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const updateProductPricing = useCallback(
    async (
      productId: number,
      updates: Partial<
        Pick<
          Product,
          | 'sack_price'
          | 'half_sack_price'
          | 'kilo_price'
          | 'cost_per_sack'
          | 'unit_price'
          | 'cost_per_unit'
          | 'low_stock_threshold'
          | 'is_active'
        >
      >
    ) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseUpdateProductPricing(productId, updates),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoUpdateProductPricing(prev, user, productId, updates)
        );
      }
      pushToast('success', 'Product pricing updated');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const updateStaffRole = useCallback(
    async (staffId: string, role: UserRole, isActive: boolean) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await withNetworkTimeout(
          supabaseUpdateStaffRole(staffId, role, isActive),
          CLOUD_READ_TIMEOUT_MS
        );
        await refreshSupabase(undefined, true);
      } else {
        commitDemo((prev) =>
          demoUpdateStaffRole(prev, user, staffId, role, isActive)
        );
      }
      pushToast('success', 'Staff role permissions updated');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const value = useMemo<PosContextValue>(
    () => ({
      mode,
      isOnline,
      connectionState,
      lastSyncedAt,
      offlineQueue,
      syncOfflineQueue,
      retryOfflineItem,
      discardOfflineItem,
      exportOfflineBackup,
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
      signUpWithSupabase,
      signOut,
      refresh,
      resetDemoData,
      receiveBodegaStock,
      dispatchFeedTransfer,
      receiveFeedTransfer,
      cancelFeedTransfer,
      recordBodegaAudit,
      openFeedSack,
      adjustPonteStock,
      updatePontePrice,
      completePosSale,
      voidPosSale,
      settleCreditSale,
      recordCreditPayment,
      saveShiftClosing,
      createProduct,
      updateProductPricing,
      updateStaffRole,
    }),
    [
      mode,
      isOnline,
      connectionState,
      lastSyncedAt,
      offlineQueue,
      syncOfflineQueue,
      retryOfflineItem,
      discardOfflineItem,
      exportOfflineBackup,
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
      signUpWithSupabase,
      signOut,
      refresh,
      resetDemoData,
      receiveBodegaStock,
      dispatchFeedTransfer,
      receiveFeedTransfer,
      cancelFeedTransfer,
      recordBodegaAudit,
      openFeedSack,
      adjustPonteStock,
      updatePontePrice,
      completePosSale,
      voidPosSale,
      settleCreditSale,
      recordCreditPayment,
      saveShiftClosing,
      createProduct,
      updateProductPricing,
      updateStaffRole,
    ]
  );

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}

export function usePos() {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used inside PosProvider');
  return ctx;
}
