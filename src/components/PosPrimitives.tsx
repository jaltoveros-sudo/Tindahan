'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronUp,
  Delete,
  ShoppingBag,
  X,
} from 'lucide-react';
import { formatPeso } from '@/lib/format';

// ============================================================================
// 1. Minimalist Touch Keypad Modal (Scale Weight & Cash Tendered)
// ============================================================================

interface TouchNumpadModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  unitLabel: string;
  initialValue?: string;
  allowDecimal?: boolean;
  presets?: Array<{ label: string; value: number }>;
  confirmLabel?: string;
  accent?: 'amber' | 'emerald' | 'teal';
  onConfirm: (value: number) => void;
  onClose: () => void;
}

export function TouchNumpadModal({
  open,
  title,
  subtitle,
  unitLabel,
  initialValue = '',
  allowDecimal = true,
  presets = [],
  confirmLabel = 'Apply',
  onConfirm,
  onClose,
}: TouchNumpadModalProps) {
  const [val, setVal] = useState(initialValue);

  useEffect(() => {
    if (open) setVal(initialValue);
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Enter') {
        const num = Number(val);
        if (Number.isFinite(num) && num > 0) {
          onConfirm(num);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, val, onConfirm, onClose]);

  if (!open) return null;

  function press(char: string) {
    setVal((prev) => {
      if (char === '.') {
        if (!allowDecimal || prev.includes('.')) return prev;
        return prev === '' ? '0.' : prev + '.';
      }
      if (prev === '0') return char;
      if (prev.length >= 9) return prev;
      return prev + char;
    });
  }

  function backspace() {
    setVal((prev) => prev.slice(0, -1));
  }

  const parsed = Number(val);
  const canConfirm = Number.isFinite(parsed) && parsed > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 p-3 backdrop-blur-xs sm:items-center">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-slate-900">
              {title}
            </h3>
            {subtitle ? (
              <p className="truncate text-xs text-slate-500">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close keypad"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4">
          {/* Clean Digital Readout */}
          <div className="flex items-baseline justify-between rounded-xl border border-slate-200/80 bg-[#F7F8FA] px-4 py-3.5">
            <span className="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
              {unitLabel}
            </span>
            <span className="text-3xl font-semibold tracking-tight tabular-nums text-slate-950">
              {val || '0'}
            </span>
          </div>

          {/* Preset Chips */}
          {presets.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setVal(String(p.value))}
                  className="min-h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium tabular-nums text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                >
                  {p.label}
                </button>
              ))}
            </div>
          ) : null}

          {/* Clean Tactile Keypad */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => press(digit)}
                className="flex h-13 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-lg font-medium tabular-nums text-slate-900 transition hover:bg-slate-50 active:scale-[0.98]"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => (allowDecimal ? press('.') : setVal(''))}
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200/80 bg-[#F7F8FA] text-lg font-medium text-slate-600 transition hover:bg-slate-100 active:scale-[0.98]"
            >
              {allowDecimal ? '.' : 'C'}
            </button>
            <button
              type="button"
              onClick={() => press('0')}
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-lg font-medium tabular-nums text-slate-900 transition hover:bg-slate-50 active:scale-[0.98]"
            >
              0
            </button>
            <button
              type="button"
              onClick={backspace}
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200/80 bg-[#F7F8FA] text-slate-600 transition hover:bg-slate-100 active:scale-[0.98]"
              aria-label="Backspace"
            >
              <Delete className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setVal('')}
              className="h-11 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => {
                if (canConfirm) {
                  onConfirm(parsed);
                  onClose();
                }
              }}
              className="col-span-2 h-11 rounded-xl bg-slate-900 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-35"
            >
              {confirmLabel} {canConfirm ? `· ${val} ${unitLabel}` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Minimal Confirmation Dialog
// ============================================================================

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3.5">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
              tone === 'danger'
                ? 'border-rose-200 bg-rose-50 text-rose-600'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            <AlertTriangle className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              {description}
            </p>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-10 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-slate-900 hover:bg-slate-800'
            }`}
          >
            {busy ? 'Please wait...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. Sleek Sticky Bottom Mobile/Tablet Cart Bar & Slide-Up Checkout Drawer
// ============================================================================

interface MobileCartBarProps {
  itemCount: number;
  total: number;
  accent: 'amber' | 'emerald';
  onOpen: () => void;
}

export function MobileCartBar({
  itemCount,
  total,
  accent,
  onOpen,
}: MobileCartBarProps) {
  const dotColor = accent === 'amber' ? 'bg-amber-300' : 'bg-emerald-200';
  const hasItems = itemCount > 0;

  return (
    <div
      className={`no-print fixed right-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 z-30 border-t border-slate-200/80 bg-white/95 px-4 py-2.5 backdrop-blur-md lg:bottom-0 lg:left-64 lg:pb-[max(0.75rem,env(safe-area-inset-bottom))] xl:hidden ${
        hasItems ? 'block' : 'hidden lg:block'
      }`}
    >
      <button
        type="button"
        onClick={onOpen}
        className={`flex min-h-12 w-full items-center justify-between rounded-xl px-4 py-3 text-white shadow-sm transition active:scale-[0.99] ${
          hasItems
            ? 'bg-emerald-600 hover:bg-emerald-700'
            : 'bg-slate-900 hover:bg-slate-800'
        }`}
      >
        <span className="flex items-center gap-2.5 text-sm font-semibold">
          <span className={`h-2 w-2 rounded-full ${dotColor}`} />
          <ShoppingBag className="h-4 w-4 text-white/90" />
          <span>
            {itemCount === 0
              ? 'Order Empty'
              : `${itemCount} item${itemCount > 1 ? 's' : ''} · Review & Pay`}
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-sm font-bold tabular-nums">
          {formatPeso(total)}
          <ChevronUp className="h-4 w-4 text-white/80" />
        </span>
      </button>
    </div>
  );
}

interface MobileCartSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function MobileCartSheet({
  open,
  title,
  onClose,
  children,
}: MobileCartSheetProps) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="no-print fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/35 backdrop-blur-xs lg:pl-64 xl:hidden">
      <div className="flex-1" onClick={onClose} />
      <div className="flex max-h-[88dvh] flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close cart drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
