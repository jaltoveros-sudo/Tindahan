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
  cacheCloudSnapshot,
  loadCachedCloudSnapshot,
  loadOfflineQueue,
  saveOfflineQueue,
} from '@/lib/offline-queue';
import type {
  BodegaAuditInput,
  CheckoutInput,
  NewProductInput,
  PaymentMethod,
  PosSnapshot,
  Product,
  QueuedOfflineSale,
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
  offlineQueue: QueuedOfflineSale[];
  syncOfflineQueue: () => Promise<void>;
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

export function PosProvider({ children }: { children: React.ReactNode }) {
  const { isConfigured } = getSupabaseConfig();
  const mode: 'supabase' | 'demo' = isConfigured ? 'supabase' : 'demo';

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineSale[]>([]);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [user, setUser] = useState<StaffProfile | null>(null);
  const [snapshot, setSnapshot] = useState<PosSnapshot>(() =>
    createDemoSeedSnapshot()
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const isOwnerRef = useRef(false);
  isOwnerRef.current = user?.role === 'owner';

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

  const refreshSupabase = useCallback(async (ownerOverride?: boolean) => {
    if (mode !== 'supabase') return;
    setSyncing(true);
    try {
      const next = await fetchSupabaseSnapshot(
        ownerOverride ?? isOwnerRef.current
      );
      setSnapshot(next);
      cacheCloudSnapshot(next);
    } catch (err) {
      const cached = loadCachedCloudSnapshot();
      if (cached) {
        setSnapshot(cached);
      }
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to sync with Supabase'
      );
    } finally {
      setSyncing(false);
    }
  }, [mode, pushToast]);

  const syncOfflineQueue = useCallback(async () => {
    if (mode !== 'supabase') return;
    const queued = loadOfflineQueue();
    if (queued.length === 0) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      pushToast('info', 'Still offline. Pending sales stay safely queued.');
      return;
    }

    setSyncing(true);
    const remaining: QueuedOfflineSale[] = [];
    let syncedCount = 0;

    for (const entry of queued) {
      try {
        await supabaseCompletePosSale(entry.input);
        syncedCount += 1;
      } catch {
        remaining.push(entry);
      }
    }

    saveOfflineQueue(remaining);
    setOfflineQueue(remaining);

    if (syncedCount > 0) {
      await refreshSupabase();
      pushToast(
        'success',
        `Synced ${syncedCount} offline sale(s) to Supabase Cloud!`
      );
    }
    if (remaining.length > 0) {
      pushToast(
        'error',
        `${remaining.length} queued sale(s) still waiting to sync.`
      );
    }
    setSyncing(false);
  }, [mode, refreshSupabase, pushToast]);

  // Browser online/offline monitoring & auto-sync when signal returns
  useEffect(() => {
    setIsOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
    setOfflineQueue(loadOfflineQueue());

    const handleOnline = () => {
      setIsOnline(true);
      pushToast('info', 'Internet restored — checking pending sync...');
      if (mode === 'supabase') {
        void syncOfflineQueue();
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      pushToast(
        'info',
        mode === 'supabase'
          ? 'Connection dropped — new sales will queue locally and sync automatically.'
          : 'Offline detected — Local Demo Mode continues uninterrupted.'
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [mode, pushToast, syncOfflineQueue]);

  // Initial load: Demo or Supabase Auth + Realtime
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
          setUser(null); // Show clean Role-Based Login screen first
        }
      } catch {
        setUser(null);
      }
      setLoading(false);
      return;
    }

    // Live Supabase mode
    let active = true;
    const supabase = createClient();

    async function loadSessionAndProfile() {
      try {
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser();

        if (!active) return;

        if (!authUser) {
          setUser(null);
          setLoading(false);
          return;
        }

        const { data: profile, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', authUser.id)
          .single();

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

        setUser({
          id: String(profile.id),
          email: String(profile.email),
          full_name: String(profile.full_name),
          role: staffRole,
          branch_code: profile.branch_code ?? null,
          is_active: Boolean(profile.is_active),
        });

        const next = await fetchSupabaseSnapshot(staffRole === 'owner');
        if (active) {
          setSnapshot(next);
        }
      } catch (err) {
        if (active) {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Failed to connect to Supabase'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadSessionAndProfile();

    const {
      data: { subscription: authSub },
    } = supabase.auth.onAuthStateChange(() => {
      loadSessionAndProfile();
    });

    return () => {
      active = false;
      authSub.unsubscribe();
    };
  }, [mode, pushToast]);

  // Realtime subscription when signed in on Supabase mode (debounced to avoid burst refetches)
  useEffect(() => {
    if (mode !== 'supabase' || !user) {
      setRealtimeConnected(false);
      return;
    }

    const supabase = createClient();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshSupabase();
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
  }, [mode, user, refreshSupabase]);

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
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw new Error(error.message);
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
        'Account created! Check email confirmation if enabled, or sign in.'
      );
    },
    [pushToast]
  );

  const signOut = useCallback(async () => {
    if (mode === 'supabase') {
      const supabase = createClient();
      await supabase.auth.signOut();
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
      await refreshSupabase();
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
        await supabaseReceiveBodegaStock(productId, sacksQty, supplierName, notes);
        await refreshSupabase();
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
        await supabaseDispatchFeedTransfer(productId, sacksQty, instantReceive, notes);
        await refreshSupabase();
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
        await supabaseReceiveFeedTransfer(transferId);
        await refreshSupabase();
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
        await supabaseCancelFeedTransfer(transferId, reason);
        await refreshSupabase();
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
        await supabaseRecordBodegaAudit(input);
        await refreshSupabase();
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
      if (mode === 'supabase') {
        await supabaseOpenFeedSack(productId, sacksToOpen, notes);
        await refreshSupabase();
      } else {
        commitDemo((prev) =>
          demoOpenFeedSack(prev, user, productId, sacksToOpen, notes)
        );
      }
      const kgAdded = sacksToOpen * (prod?.kg_per_sack ?? 50);
      pushToast(
        'success',
        `Opened ${sacksToOpen} sack(s) → +${kgAdded} kg ready for per-kilo sales`
      );
    },
    [user, snapshot.products, mode, refreshSupabase, commitDemo, pushToast]
  );

  const adjustPonteStock = useCallback(
    async (
      productId: number,
      movementType: 'supplier_in' | 'spoilage' | 'adjustment',
      qtyDelta: number,
      notes: string
    ) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await supabaseAdjustPonteStock(productId, movementType, qtyDelta, notes);
        await refreshSupabase();
      } else {
        commitDemo((prev) =>
          demoAdjustPonteStock(prev, user, productId, movementType, qtyDelta, notes)
        );
      }
      pushToast(
        'success',
        movementType === 'spoilage'
          ? 'Spoilage recorded and deducted from Ponte stock'
          : 'Ponte vegetable inventory updated'
      );
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const updatePontePrice = useCallback(
    async (productId: number, newPrice: number, reason = '') => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await supabaseUpdatePontePrice(productId, newPrice, reason);
        await refreshSupabase();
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
      // Attach stable client_tx_id UUID for idempotent retries & offline queue replay
      const txInput: CheckoutInput = {
        ...input,
        client_tx_id: input.client_tx_id ?? generateClientTxId(),
      };

      if (mode === 'supabase') {
        const currentlyOffline =
          typeof navigator !== 'undefined' && !navigator.onLine;
        if (!currentlyOffline) {
          try {
            const saleId = await supabaseCompletePosSale(txInput);
            const fresh = await fetchSupabaseSnapshot(isOwnerRef.current);
            setSnapshot(fresh);
            cacheCloudSnapshot(fresh);
            const created =
              fresh.sales.find((s) => s.id === saleId) ?? fresh.sales[0] ?? null;
            pushToast(
              'success',
              `Sale completed (${created?.receipt_no ?? 'OK'})`
            );
            return created;
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            const isNetworkError =
              msg.toLowerCase().includes('fetch') ||
              msg.toLowerCase().includes('network') ||
              (typeof navigator !== 'undefined' && !navigator.onLine);
            if (!isNetworkError) throw err;
          }
        }

        // Offline fallback: apply optimistic local stock update & queue for idempotent sync
        const optimistic = demoCompletePosSale(snapshot, user, txInput);
        const queuedSale: Sale = {
          ...optimistic.sale,
          receipt_no: `OFF-${optimistic.sale.receipt_no}`,
          notes: [optimistic.sale.notes, 'Queued offline — pending cloud sync']
            .filter(Boolean)
            .join(' • '),
        };
        const updatedSnapshot: PosSnapshot = {
          ...optimistic.snapshot,
          sales: [queuedSale, ...snapshot.sales],
        };
        setSnapshot(updatedSnapshot);
        cacheCloudSnapshot(updatedSnapshot);

        const nextQueue: QueuedOfflineSale[] = [
          ...loadOfflineQueue(),
          {
            local_id: txInput.client_tx_id ?? queuedSale.receipt_no,
            queued_at: new Date().toISOString(),
            input: txInput,
            preview_receipt_no: queuedSale.receipt_no,
            preview_total: queuedSale.total,
          },
        ];
        saveOfflineQueue(nextQueue);
        setOfflineQueue(nextQueue);
        pushToast(
          'info',
          `Saved offline (${queuedSale.receipt_no}) — will auto-sync safely when internet returns.`
        );
        return queuedSale;
      } else {
        const result = demoCompletePosSale(snapshot, user, txInput);
        setSnapshot(result.snapshot);
        saveDemoSnapshot(result.snapshot);
        if (result.autoOpenedNotes.length > 0) {
          pushToast('info', result.autoOpenedNotes[0]);
        }
        pushToast('success', `Sale completed (${result.sale.receipt_no})`);
        return result.sale;
      }
    },
    [user, mode, snapshot, pushToast]
  );

  const voidPosSale = useCallback(
    async (saleId: number, reason: string) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await supabaseVoidPosSale(saleId, reason);
        await refreshSupabase();
      } else {
        commitDemo((prev) => demoVoidPosSale(prev, user, saleId, reason));
      }
      pushToast('info', 'Receipt voided and stock restored to inventory.');
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const settleCreditSale = useCallback(
    async (saleId: number, method: Exclude<PaymentMethod, 'credit'>) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await supabaseSettleCreditSale(saleId, method);
        await refreshSupabase();
      } else {
        commitDemo((prev) => demoSettleCreditSale(prev, user, saleId, method));
      }
      pushToast('success', `Credit sale settled via ${method.toUpperCase()}`);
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
      if (mode === 'supabase') {
        await supabaseRecordCreditPayment(saleId, amount, method, notes);
        await refreshSupabase();
      } else {
        commitDemo((prev) =>
          demoRecordCreditPayment(prev, user, saleId, amount, method, notes)
        );
      }
      pushToast('success', `Recorded Utang payment via ${method.toUpperCase()}`);
    },
    [user, mode, refreshSupabase, commitDemo, pushToast]
  );

  const saveShiftClosing = useCallback(
    async (input: SaveShiftClosingInput) => {
      if (!user) throw new Error('Not signed in');
      if (mode === 'supabase') {
        await supabaseSaveShiftClosing(input);
        await refreshSupabase();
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
        await supabaseCreateProduct(input);
        await refreshSupabase();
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
        await supabaseUpdateProductPricing(productId, updates);
        await refreshSupabase();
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
        await supabaseUpdateStaffRole(staffId, role, isActive);
        await refreshSupabase();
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
