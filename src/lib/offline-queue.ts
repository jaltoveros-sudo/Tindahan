import type { PosSnapshot, QueuedOfflineSale } from '@/types/pos';

const OFFLINE_QUEUE_KEY = 'agripos_offline_sale_queue_v1';
const CLOUD_CACHE_KEY = 'agripos_cloud_snapshot_cache_v1';

export function loadOfflineQueue(): QueuedOfflineSale[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedOfflineSale[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: QueuedOfflineSale[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore storage limits
  }
}

export function cacheCloudSnapshot(snapshot: PosSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage limits
  }
}

export function loadCachedCloudSnapshot(): PosSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CLOUD_CACHE_KEY);
    return raw ? (JSON.parse(raw) as PosSnapshot) : null;
  } catch {
    return null;
  }
}
