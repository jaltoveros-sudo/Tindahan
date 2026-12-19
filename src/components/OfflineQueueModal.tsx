'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Download,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { formatDateTime, formatPeso, round2 } from '@/lib/format';
import type { OfflineAction, Sale } from '@/types/pos';

interface OfflineQueueModalProps {
  open: boolean;
  onClose: () => void;
  onViewReceipt: (sale: Sale) => void;
  pinConfigured?: boolean;
  onOpenPinSetup?: () => void;
  onClearPin?: () => void;
}

const KIND_LABELS: Record<OfflineAction['kind'], string> = {
  pos_sale: 'POS Sale',
  open_sack: 'Repack Sack',
  ponte_stock: 'Ponte Stock',
  credit_payment: 'Utang Payment',
};

export function OfflineQueueModal({
  open,
  onClose,
  onViewReceipt,
  pinConfigured = false,
  onOpenPinSetup,
  onClearPin,
}: OfflineQueueModalProps) {
  const {
    connectionState,
    lastSyncedAt,
    offlineQueue,
    syncing,
    user,
    syncOfflineQueue,
    retryOfflineItem,
    discardOfflineItem,
    exportOfflineBackup,
  } = usePos();

  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);

  if (!open) return null;

  const isOwner = user?.role === 'owner';
  const conflictCount = offlineQueue.filter((i) => i.status === 'conflict').length;
  const totalSalesQueued = round2(
    offlineQueue
      .filter((i) => i.kind === 'pos_sale')
      .reduce((sum, i) => sum + (i.amount_peso ?? 0), 0)
  );

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-950">
                Connection &amp; Saved Offline
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  connectionState === 'online'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : connectionState === 'reconnecting'
                      ? 'border-sky-200 bg-sky-50 text-sky-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connectionState === 'online'
                      ? 'bg-emerald-500'
                      : connectionState === 'reconnecting'
                        ? 'animate-pulse bg-sky-500'
                        : 'bg-amber-500'
                  }`}
                />
                {connectionState === 'online'
                  ? 'Connected Online'
                  : connectionState === 'reconnecting'
                    ? 'Reconnecting...'
                    : 'Working Offline'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Offline sales are saved safely on this device
              {lastSyncedAt ? ` · Last updated ${formatDateTime(lastSyncedAt)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close offline queue"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-3 gap-px border-b border-slate-100 bg-slate-100 text-center text-xs">
          <div className="bg-white p-3">
            <p className="text-[11px] text-slate-500">Waiting to Upload</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-slate-950">
              {offlineQueue.length}
            </p>
          </div>
          <div className="bg-white p-3">
            <p className="text-[11px] text-slate-500">Offline Sales</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-slate-950">
              {formatPeso(totalSalesQueued)}
            </p>
          </div>
          <div className="bg-white p-3">
            <p className="text-[11px] text-slate-500">Needs Check</p>
            <p
              className={`mt-0.5 text-base font-semibold tabular-nums ${
                conflictCount > 0 ? 'text-rose-600' : 'text-emerald-700'
              }`}
            >
              {conflictCount}
            </p>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-[#FAFBFD] px-5 py-3">
          <p className="text-[11px] text-slate-500">
            Keep this browser data intact until all items sync.
          </p>
          <div className="flex flex-wrap gap-2">
            {offlineQueue.length > 0 ? (
              <button
                type="button"
                onClick={exportOfflineBackup}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Save Backup File
              </button>
            ) : null}
            <button
              type="button"
              disabled={syncing || offlineQueue.length === 0}
              onClick={() => void syncOfflineQueue(true)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Uploading...' : 'Upload All Now'}
            </button>
          </div>
        </div>

        {/* Queue Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {offlineQueue.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              <p className="mt-2.5 text-sm font-semibold text-slate-900">
                All Counter Records Synced
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">
                Zero pending offline transactions. If internet drops, sales, sack
                repacks, Ponte stock logs, and Utang payments will queue here
                automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {offlineQueue.map((item, idx) => {
                const isConflict = item.status === 'conflict';
                const confirmingDiscard = confirmDiscardId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-4 text-xs ${
                      isConflict
                        ? 'border-rose-200 bg-rose-50/40'
                        : 'border-slate-200/80 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] font-semibold text-slate-400">
                            #{idx + 1}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {KIND_LABELS[item.kind]}
                          </span>
                          <span className="inline-flex items-center gap-1 capitalize text-[11px] text-slate-500">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                item.branch_code === 'panay'
                                  ? 'bg-amber-500'
                                  : item.branch_code === 'ponte'
                                    ? 'bg-emerald-600'
                                    : 'bg-blue-600'
                              }`}
                            />
                            {item.branch_code}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm font-semibold text-slate-950">
                          {item.label}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {formatDateTime(item.created_at)} · {item.actor_name}
                          {item.attempts > 0 ? ` · ${item.attempts} attempt(s)` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          isConflict
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {isConflict ? 'Needs Fix' : 'Queued'}
                      </span>
                    </div>

                    {item.last_error ? (
                      <div
                        className={`mt-2.5 flex items-start gap-2 rounded-lg p-2.5 text-[11px] ${
                          isConflict
                            ? 'border border-rose-200 bg-white text-rose-700'
                            : 'bg-amber-50/70 text-amber-900'
                        }`}
                      >
                        {isConflict ? (
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{item.last_error}</span>
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void retryOfflineItem(item.id)}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry Now
                      </button>

                      {item.preview_sale ? (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onViewReceipt(item.preview_sale!);
                          }}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="h-3 w-3" />
                          View / Reprint
                        </button>
                      ) : null}

                      {isOwner || isConflict ? (
                        confirmingDiscard ? (
                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDiscardId(null)}
                              className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
                            >
                              Keep
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDiscardId(null);
                                void discardOfflineItem(item.id);
                              }}
                              className="min-h-8 rounded-lg bg-rose-600 px-2.5 text-[11px] font-semibold text-white"
                            >
                              Confirm Discard
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDiscardId(item.id)}
                            className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 font-medium text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Discard
                          </button>
                        )
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Offline Counter PIN Status Footer */}
        {onOpenPinSetup ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-[#FAFBFD] px-5 py-3 text-xs">
            <div>
              <p className="font-medium text-slate-800">
                Offline Counter PIN:{' '}
                <span
                  className={
                    pinConfigured
                      ? 'font-semibold text-emerald-700'
                      : 'font-medium text-slate-500'
                  }
                >
                  {pinConfigured ? 'Active on this device' : 'Not set'}
                </span>
              </p>
              <p className="text-[11px] text-slate-400">
                Unlock your terminal in 1 second even when internet is out.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {pinConfigured && onClearPin ? (
                <button
                  type="button"
                  onClick={onClearPin}
                  className="min-h-8 rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  Remove PIN
                </button>
              ) : null}
              <button
                type="button"
                onClick={onOpenPinSetup}
                className="min-h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {pinConfigured ? 'Change PIN' : 'Set 4-Digit PIN'}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
