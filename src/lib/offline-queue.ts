import type {
  OfflineAction,
  PosSnapshot,
  QueuedOfflineSale,
  StaffProfile,
} from '@/types/pos';

const LEGACY_SALE_QUEUE_KEY = 'agripos_offline_sale_queue_v1';
const OFFLINE_QUEUE_KEY = 'agripos_offline_actions_v2';
const CLOUD_CACHE_KEY = 'agripos_cloud_snapshot_cache_v1';
const CACHED_PROFILE_KEY = 'agripos_cached_staff_profile_v1';
const OFFLINE_PIN_PREFIX = 'agripos_offline_pin_hash_v1_';
const SYNC_LOCK_KEY = 'agripos_sync_lease_v1';
const SYNC_CHANNEL_NAME = 'agripos-offline-sync-v1';

const IDB_NAME = 'agripos_offline_db_v1';
const IDB_STORE = 'kv';
const IDB_QUEUE_KEY = 'offline_actions';
const IDB_SNAPSHOT_KEY = 'cloud_snapshot';

// ============================================================================
// Network Timeout & Zombie Wi-Fi Detection Helpers
// ============================================================================

export class NetworkTimeoutError extends Error {
  constructor(message = 'Network request timed out') {
    super(message);
    this.name = 'NetworkTimeoutError';
  }
}

export async function withNetworkTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 6500
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new NetworkTimeoutError(`Connection timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function isConnectivityError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof NetworkTimeoutError) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'AbortError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('offline') ||
    msg.includes('err_internet_disconnected')
  );
}

/**
 * Lightweight probe to detect real internet recovery on "Zombie Wi-Fi"
 * where the Wi-Fi router is up (navigator.onLine === true) while fiber/data was down.
 */
export async function probeCloudHealth(
  supabaseUrl: string,
  publishableKey: string,
  timeoutMs = 3500
): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if (!supabaseUrl) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanUrl = supabaseUrl.replace(/\/+$/, '');
    const res = await fetch(`${cleanUrl}/auth/v1/health`, {
      method: 'GET',
      headers: publishableKey ? { apikey: publishableKey } : undefined,
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.ok || res.status === 401;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// IndexedDB Durable Store (50MB+ capacity, survives multi-hour outages)
// ============================================================================

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

// ============================================================================
// FIFO Offline Action Queue (IndexedDB Primary + localStorage Sync Mirror)
// ============================================================================

function migrateLegacyQueueIfNeeded(): OfflineAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_SALE_QUEUE_KEY);
    if (!raw) return [];
    const legacy = JSON.parse(raw) as QueuedOfflineSale[];
    if (!Array.isArray(legacy) || legacy.length === 0) return [];
    const migrated: OfflineAction[] = legacy.map((item) => ({
      id: item.input.client_tx_id ?? item.local_id,
      kind: 'pos_sale',
      created_at: item.queued_at,
      branch_code: item.input.branch_code,
      actor_name: 'Cashier',
      label: `${item.input.branch_code === 'panay' ? 'Panay' : 'Ponte'} Sale · ₱${item.preview_total.toFixed(2)}`,
      amount_peso: item.preview_total,
      attempts: 0,
      last_error: null,
      status: 'pending',
      payload: { kind: 'pos_sale', input: item.input },
    }));
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(migrated));
    window.localStorage.removeItem(LEGACY_SALE_QUEUE_KEY);
    void idbSet(IDB_QUEUE_KEY, migrated);
    return migrated;
  } catch {
    return [];
  }
}

export function loadOfflineQueueSync(): OfflineAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as OfflineAction[];
      if (Array.isArray(parsed)) return parsed;
    }
    return migrateLegacyQueueIfNeeded();
  } catch {
    return [];
  }
}

export async function loadOfflineQueueDurable(): Promise<OfflineAction[]> {
  const fromIdb = await idbGet<OfflineAction[]>(IDB_QUEUE_KEY);
  const fromLs = loadOfflineQueueSync();
  if (fromIdb && fromIdb.length >= fromLs.length) {
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(fromIdb));
    } catch {
      // IndexedDB holds the full durable queue if localStorage is tight
    }
    return fromIdb;
  }
  if (fromLs.length > 0) {
    await idbSet(IDB_QUEUE_KEY, fromLs);
  }
  return fromLs;
}

export async function saveOfflineQueueDurable(
  queue: OfflineAction[]
): Promise<{ ok: boolean; warning?: string }> {
  if (typeof window === 'undefined') return { ok: true };

  const idbOk = await idbSet(IDB_QUEUE_KEY, queue);
  let lsOk = false;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
    lsOk = true;
  } catch {
    lsOk = false;
  }

  if (!idbOk && !lsOk) {
    return {
      ok: false,
      warning:
        'Device storage is full! Export your offline backup JSON immediately so sales are not lost.',
    };
  }
  return { ok: true };
}

export function cacheCloudSnapshot(snapshot: PosSnapshot): void {
  if (typeof window === 'undefined') return;
  void idbSet(IDB_SNAPSHOT_KEY, snapshot);
  try {
    window.localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // IndexedDB stores the full snapshot even if localStorage hits 5MB
  }
}

export function loadCachedCloudSnapshotSync(): PosSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CLOUD_CACHE_KEY);
    return raw ? (JSON.parse(raw) as PosSnapshot) : null;
  } catch {
    return null;
  }
}

export async function loadCachedCloudSnapshotDurable(): Promise<PosSnapshot | null> {
  const fromIdb = await idbGet<PosSnapshot>(IDB_SNAPSHOT_KEY);
  if (fromIdb) return fromIdb;
  return loadCachedCloudSnapshotSync();
}

// ============================================================================
// Offline Verified Staff Profile Cache (Cleared strictly on explicit Sign Out)
// ============================================================================

export function saveCachedUserProfile(profile: StaffProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHED_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export function loadCachedUserProfile(): StaffProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHED_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as StaffProfile) : null;
  } catch {
    return null;
  }
}

export function clearCachedUserProfile(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CACHED_PROFILE_KEY);
  } catch {
    // ignore
  }
}

// ============================================================================
// Offline 4-Digit Counter PIN (Salted SHA-256 Hash — Never Plaintext)
// ============================================================================

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const hashBuf = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Safe deterministic fallback only if subtle crypto is unavailable on plain HTTP
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16)}`;
}

export async function saveOfflinePin(userId: string, pin: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const clean = pin.trim();
  if (!/^\d{4,6}$/.test(clean)) {
    throw new Error('Counter PIN must be 4 to 6 digits.');
  }
  const digest = await sha256Hex(`agripos-pin-salt::${userId}::${clean}`);
  window.localStorage.setItem(`${OFFLINE_PIN_PREFIX}${userId}`, digest);
}

export function hasOfflinePin(userId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem(`${OFFLINE_PIN_PREFIX}${userId}`));
  } catch {
    return false;
  }
}

export async function verifyOfflinePin(
  userId: string,
  pin: string
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const stored = window.localStorage.getItem(`${OFFLINE_PIN_PREFIX}${userId}`);
  if (!stored) return false;
  const digest = await sha256Hex(`agripos-pin-salt::${userId}::${pin.trim()}`);
  return digest === stored;
}

export function clearOfflinePin(userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${OFFLINE_PIN_PREFIX}${userId}`);
  } catch {
    // ignore
  }
}

// ============================================================================
// Cross-Tab Sync Mutex & Emergency Backup Export
// ============================================================================

export function acquireSyncLease(ownerId: string, ttlMs = 30_000): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const now = Date.now();
    const raw = window.localStorage.getItem(SYNC_LOCK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { owner: string; expiresAt: number };
      if (parsed.owner !== ownerId && parsed.expiresAt > now) {
        return false;
      }
    }
    window.localStorage.setItem(
      SYNC_LOCK_KEY,
      JSON.stringify({ owner: ownerId, expiresAt: now + ttlMs })
    );
    return true;
  } catch {
    return true;
  }
}

export function releaseSyncLease(ownerId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(SYNC_LOCK_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { owner: string };
    if (parsed.owner === ownerId) {
      window.localStorage.removeItem(SYNC_LOCK_KEY);
    }
  } catch {
    // ignore
  }
}

export function broadcastOfflineSyncUpdate(): void {
  if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return;
  try {
    const bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
    bc.postMessage({ type: 'SYNC_UPDATED', ts: Date.now() });
    bc.close();
  } catch {
    // ignore
  }
}

export function subscribeOfflineSyncBroadcast(onUpdate: () => void): () => void {
  if (typeof window === 'undefined' || !('BroadcastChannel' in window)) {
    return () => undefined;
  }
  try {
    const bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
    bc.onmessage = () => onUpdate();
    return () => bc.close();
  } catch {
    return () => undefined;
  }
}

export function exportOfflineQueueBackup(queue: OfflineAction[]): void {
  if (typeof window === 'undefined') return;
  const payload = {
    exported_at: new Date().toISOString(),
    app: 'AgriPOS Unified',
    pending_count: queue.length,
    actions: queue,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const link = document.createElement('a');
  link.href = url;
  link.download = `agripos-offline-backup-${stamp}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
