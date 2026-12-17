'use client';

import { useEffect } from 'react';

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    // Keep local `next dev` HMR untouched; activate offline app-shell caching in production builds
    if (process.env.NODE_ENV !== 'production') {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((reg) => void reg.unregister()))
        .catch(() => undefined);
      return;
    }

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Proactively check for fresh deploys on focus
        void reg.update().catch(() => undefined);
      })
      .catch(() => undefined);
  }, []);

  return null;
}
