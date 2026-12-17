'use client';

import React, { useMemo, useState } from 'react';
import {
  Ban,
  Download,
  Printer,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import {
  exportRowsToCsv,
  formatDateTime,
  formatPeso,
  isSameManilaDay,
  round2,
} from '@/lib/format';
import type { Sale } from '@/types/pos';

interface SalesHistoryProps {
  onViewReceipt: (sale: Sale) => void;
}

type DateRange = 'today' | '7d' | '30d' | 'all';

function daysSince(iso: string): number {
  const diff = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(diff / 86_400_000));
}

export function SalesHistory({ onViewReceipt }: SalesHistoryProps) {
  const { snapshot, user, recordCreditPayment, voidPosSale, pushToast } = usePos();
  const [branchFilter, setBranchFilter] = useState<'all' | 'panay' | 'ponte'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid' | 'voided'>('all');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [search, setSearch] = useState('');

  // Partial Utang Payment Modal
  const [payingSale, setPayingSale] = useState<Sale | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'gcash'>('cash');
  const [payNotes, setPayNotes] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  // Owner Void Modal
  const [voidingSale, setVoidingSale] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);

  const isOwner = user?.role === 'owner';

  const visibleSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    return snapshot.sales.filter((s) => {
      if (user?.role === 'panay_cashier' && s.branch_code !== 'panay') return false;
      if (user?.role === 'ponte_cashier' && s.branch_code !== 'ponte') return false;
      if (isOwner && branchFilter !== 'all' && s.branch_code !== branchFilter)
        return false;

      if (statusFilter === 'voided') {
        if (!s.is_voided) return false;
      } else if (statusFilter === 'paid') {
        if (s.is_voided || s.payment_status !== 'paid') return false;
      } else if (statusFilter === 'unpaid') {
        if (s.is_voided || s.payment_status !== 'unpaid') return false;
      }

      if (dateRange === 'today' && !isSameManilaDay(s.created_at)) return false;
      if (dateRange === '7d' && nowMs - new Date(s.created_at).getTime() > 7 * 86_400_000)
        return false;
      if (dateRange === '30d' && nowMs - new Date(s.created_at).getTime() > 30 * 86_400_000)
        return false;

      if (!q) return true;
      return (
        s.receipt_no.toLowerCase().includes(q) ||
        (s.customer_name ?? '').toLowerCase().includes(q) ||
        s.cashier_name.toLowerCase().includes(q)
      );
    });
  }, [snapshot.sales, user?.role, isOwner, branchFilter, statusFilter, dateRange, search]);

  const totals = useMemo(() => {
    const activeSales = visibleSales.filter((s) => !s.is_voided);
    const revenue = activeSales.reduce((sum, s) => sum + s.total, 0);
    const profit = activeSales.reduce((sum, s) => sum + s.total_profit, 0);
    const unpaid = activeSales
      .filter((s) => s.payment_status === 'unpaid')
      .reduce((sum, s) => sum + Math.max(0, s.total - (s.amount_paid ?? 0)), 0);
    const voidedCount = visibleSales.filter((s) => s.is_voided).length;
    return {
      revenue: round2(revenue),
      profit: round2(profit),
      unpaid: round2(unpaid),
      activeCount: activeSales.length,
      voidedCount,
    };
  }, [visibleSales]);

  const saleCreditPayments = useMemo(() => {
    const map = new Map<number, typeof snapshot.creditPayments>();
    for (const cp of snapshot.creditPayments) {
      const list = map.get(cp.sale_id) ?? [];
      list.push(cp);
      map.set(cp.sale_id, list);
    }
    return map;
  }, [snapshot.creditPayments]);

  function openPaymentModal(sale: Sale) {
    const remaining = Math.max(0, round2(sale.total - (sale.amount_paid ?? 0)));
    setPayingSale(sale);
    setPayAmount(String(remaining));
    setPayMethod('cash');
    setPayNotes('');
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payingSale) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast('error', 'Enter a valid payment amount.');
      return;
    }
    setPayBusy(true);
    try {
      await recordCreditPayment(payingSale.id, amt, payMethod, payNotes);
      setPayingSale(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setPayBusy(false);
    }
  }

  async function handleSubmitVoid(e: React.FormEvent) {
    e.preventDefault();
    if (!voidingSale) return;
    setVoidBusy(true);
    try {
      await voidPosSale(voidingSale.id, voidReason);
      setVoidingSale(null);
      setVoidReason('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Void failed');
    } finally {
      setVoidBusy(false);
    }
  }

  function handleExport() {
    exportRowsToCsv(
      `agripos-sales-${dateRange}.csv`,
      visibleSales.map((s) => {
        const remaining =
          s.is_voided || s.payment_status === 'paid'
            ? 0
            : Math.max(0, round2(s.total - (s.amount_paid ?? 0)));
        return {
          receipt_no: s.receipt_no,
          date: s.created_at,
          branch: s.branch_code,
          cashier: s.cashier_name,
          customer: s.customer_name ?? 'Walk-in',
          status: s.is_voided ? 'voided' : s.payment_status,
          payment_method: s.payment_method,
          subtotal: s.subtotal,
          discount: s.discount,
          total: s.total,
          amount_paid: s.amount_paid ?? 0,
          balance_due: remaining,
          ...(isOwner ? { profit: s.is_voided ? 0 : s.total_profit } : {}),
          void_reason: s.void_reason ?? '',
        };
      })
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
            Sales &amp; Utang
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Reprint receipts, collect partial or full Utang payments, and audit P&amp;L reports.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex min-h-9 items-center gap-1.5 self-start whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* Unified Summary Strip */}
      <div
        className={`grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 ${
          isOwner ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
        }`}
      >
        <div className="bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Net Filtered Sales</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-slate-950">
            {formatPeso(totals.revenue)}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">
            {totals.activeCount} active receipt(s)
            {totals.voidedCount > 0 ? ` · ${totals.voidedCount} voided` : ''}
          </p>
        </div>
        {isOwner ? (
          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Est. Gross Profit</p>
            <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-emerald-700">
              {formatPeso(totals.profit)}
            </p>
            <p className="mt-0.5 text-xs text-slate-400">Excludes voided receipts</p>
          </div>
        ) : null}
        <div className="bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Unpaid Utang Balance</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-rose-600">
            {formatPeso(totals.unpaid)}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">Remaining receivables</p>
        </div>
      </div>

      {/* Filter & Records Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="mb-4 flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search receipt #, customer, cashier..."
                className="h-10 w-full rounded-lg border border-slate-200 pr-3 pl-9 text-base text-slate-900 outline-none focus:border-slate-400 sm:h-9 sm:text-xs"
              />
            </div>

            {/* Date Range Filter */}
            <div className="inline-flex max-w-full self-start overflow-x-auto rounded-lg bg-slate-100 p-0.5 text-xs">
              {(
                [
                  ['today', 'Today'],
                  ['7d', '7 Days'],
                  ['30d', '30 Days'],
                  ['all', 'All Time'],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setDateRange(r)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1.5 font-medium transition ${
                    dateRange === r
                      ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOwner ? (
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
                {(['all', 'panay', 'ponte'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBranchFilter(b)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium capitalize transition ${
                      branchFilter === b
                        ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['paid', 'Paid'],
                  ['unpaid', 'Utang'],
                  ['voided', 'Voided'],
                ] as const
              ).map(([s, label]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition ${
                    statusFilter === s
                      ? 'bg-white font-semibold text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Mobile Card List */}
        <div className="space-y-3 md:hidden">
          {visibleSales.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              No matching sales records found.
            </p>
          ) : (
            visibleSales.map((s) => {
              const paid = s.amount_paid ?? (s.payment_status === 'paid' ? s.total : 0);
              const remaining = Math.max(0, round2(s.total - paid));
              const ageDays = daysSince(s.created_at);
              return (
                <div
                  key={s.id}
                  className={`rounded-xl border p-3.5 text-xs ${
                    s.is_voided
                      ? 'border-rose-200/80 bg-rose-50/30'
                      : 'border-slate-200/80 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        className={`truncate font-mono font-semibold ${
                          s.is_voided ? 'text-slate-400 line-through' : 'text-slate-900'
                        }`}
                      >
                        {s.receipt_no}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {formatDateTime(s.created_at)} ·{' '}
                        <span className="capitalize">{s.branch_code}</span>
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        s.is_voided
                          ? 'bg-slate-200 text-slate-600'
                          : s.payment_status === 'paid'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {s.is_voided
                        ? 'Voided'
                        : s.payment_status === 'paid'
                          ? s.payment_method
                          : paid > 0
                            ? 'Partial Utang'
                            : 'Utang'}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2.5">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800">
                        {s.customer_name || 'Walk-in'}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {s.items.length} item(s) · {s.cashier_name}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p
                        className={`text-sm font-semibold ${
                          s.is_voided ? 'text-slate-400 line-through' : 'text-slate-950'
                        }`}
                      >
                        {formatPeso(s.total)}
                      </p>
                      {!s.is_voided && s.payment_status === 'unpaid' ? (
                        <p className="text-[11px] font-semibold text-rose-600">
                          Bal: {formatPeso(remaining)}
                          {ageDays >= 7 ? ` · ${ageDays}d` : ''}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {s.is_voided && s.void_reason ? (
                    <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                      Voided: {s.void_reason}
                    </p>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {!s.is_voided && s.payment_status === 'unpaid' ? (
                      <button
                        type="button"
                        onClick={() => openPaymentModal(s)}
                        className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 font-semibold text-white"
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        Collect Payment
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onViewReceipt(s)}
                      className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 font-medium text-slate-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Receipt
                    </button>
                    {isOwner && !s.is_voided ? (
                      <button
                        type="button"
                        onClick={() => {
                          setVoidingSale(s);
                          setVoidReason('');
                        }}
                        className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white px-3 font-medium text-rose-600"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Void
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                <th className="pb-2.5 pr-3">Receipt</th>
                <th className="pb-2.5 pr-3">Branch</th>
                <th className="pb-2.5 pr-3">Customer</th>
                <th className="pb-2.5 pr-3">Items</th>
                <th className="pb-2.5 pr-3 text-right">Total</th>
                <th className="pb-2.5 pr-3">Status</th>
                <th className="pb-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleSales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No matching sales records found.
                  </td>
                </tr>
              ) : (
                visibleSales.map((s) => {
                  const paid = s.amount_paid ?? (s.payment_status === 'paid' ? s.total : 0);
                  const remaining = Math.max(0, round2(s.total - paid));
                  const ageDays = daysSince(s.created_at);
                  return (
                    <tr
                      key={s.id}
                      className={s.is_voided ? 'bg-rose-50/25' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        <div
                          className={`font-mono font-medium ${
                            s.is_voided ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {s.receipt_no}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateTime(s.created_at)}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3">
                        <span className="inline-flex items-center gap-1.5 capitalize text-slate-600">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              s.branch_code === 'panay'
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                            }`}
                          />
                          {s.branch_code}
                        </span>
                      </td>
                      <td className="py-3.5 pr-3">
                        <div className="font-medium text-slate-900">
                          {s.customer_name || 'Walk-in'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {s.cashier_name}
                          {s.is_voided && s.void_reason ? ` · Void: ${s.void_reason}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 tabular-nums text-slate-500">
                        {s.items.length}
                      </td>
                      <td className="py-3.5 pr-3 text-right tabular-nums">
                        <div
                          className={`font-semibold ${
                            s.is_voided ? 'text-slate-400 line-through' : 'text-slate-900'
                          }`}
                        >
                          {formatPeso(s.total)}
                        </div>
                        {!s.is_voided && s.payment_status === 'unpaid' && paid > 0 ? (
                          <div className="text-[10px] font-medium text-rose-600">
                            Bal {formatPeso(remaining)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        {s.is_voided ? (
                          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                            Voided
                          </span>
                        ) : s.payment_status === 'paid' ? (
                          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">
                            {s.payment_method}
                          </span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-rose-700">
                              {paid > 0 ? 'Partial Utang' : 'Unpaid Utang'}
                            </span>
                            {ageDays >= 7 ? (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                {ageDays}d
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!s.is_voided && s.payment_status === 'unpaid' ? (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(s)}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                            >
                              <Wallet className="h-3 w-3" />
                              Collect
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onViewReceipt(s)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900"
                          >
                            <Printer className="h-3 w-3" />
                            Receipt
                          </button>
                          {isOwner && !s.is_voided ? (
                            <button
                              type="button"
                              onClick={() => {
                                setVoidingSale(s);
                                setVoidReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                            >
                              <Ban className="h-3 w-3" />
                              Void
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Partial / Full Utang Payment Modal */}
      {payingSale ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitPayment}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-950">
                  Collect Utang Payment
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {payingSale.customer_name || 'Walk-in'} ·{' '}
                  <span className="font-mono">{payingSale.receipt_no}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingSale(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Close payment modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const paidSoFar = payingSale.amount_paid ?? 0;
              const remaining = Math.max(0, round2(payingSale.total - paidSoFar));
              const history = saleCreditPayments.get(payingSale.id) ?? [];
              return (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-100 bg-[#F7F8FA] p-3 text-center text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] text-slate-400">Receipt Total</p>
                      <p className="mt-0.5 font-semibold text-slate-900">
                        {formatPeso(payingSale.total)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Paid So Far</p>
                      <p className="mt-0.5 font-semibold text-emerald-700">
                        {formatPeso(paidSoFar)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Balance Due</p>
                      <p className="mt-0.5 font-semibold text-rose-600">
                        {formatPeso(remaining)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700">
                        Payment Amount (₱)
                      </label>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(round2(remaining / 2)))}
                          className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          50%
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(remaining))}
                          className="rounded border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-900 hover:bg-slate-50"
                        >
                          Full Balance
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={remaining}
                      required
                      inputMode="decimal"
                      value={payAmount}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Payment Channel
                    </label>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                      {(['cash', 'gcash'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setPayMethod(m)}
                          className={`min-h-9 rounded-md font-medium uppercase transition ${
                            payMethod === m
                              ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Notes (optional)
                    </label>
                    <input
                      type="text"
                      value={payNotes}
                      onChange={(e) => setPayNotes(e.target.value)}
                      placeholder="e.g., Partial installment via harvest payout"
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                    />
                  </div>

                  {history.length > 0 ? (
                    <div className="rounded-lg border border-slate-100 bg-[#FAFBFD] p-3">
                      <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
                        Previous Payments ({history.length})
                      </p>
                      <div className="max-h-24 space-y-1 overflow-y-auto text-[11px] tabular-nums">
                        {history.map((h) => (
                          <div
                            key={h.id}
                            className="flex items-center justify-between text-slate-600"
                          >
                            <span>
                              {formatDateTime(h.created_at)} ·{' '}
                              <span className="uppercase">{h.payment_method}</span>
                            </span>
                            <span className="font-semibold text-emerald-700">
                              +{formatPeso(h.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPayingSale(null)}
                      className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={payBusy}
                      className="min-h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {payBusy ? 'Recording...' : 'Record Payment'}
                    </button>
                  </div>
                </div>
              );
            })()}
          </form>
        </div>
      ) : null}

      {/* Owner Void & Stock Return Modal */}
      {voidingSale ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitVoid}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <Ban className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-slate-950">
                    Void Receipt &amp; Return Stock
                  </h3>
                  <p className="text-xs font-mono text-slate-500">
                    {voidingSale.receipt_no} · {formatPeso(voidingSale.total)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVoidingSale(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Close void modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
              All {voidingSale.items.length} line item(s) will be atomically restored
              to <strong className="capitalize">{voidingSale.branch_code}</strong>{' '}
              inventory. The receipt remains permanently archived as{' '}
              <strong>VOIDED</strong> for audit compliance.
            </p>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Void Reason (required) *
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g., Wrong feed brand punched / Customer cancelled"
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-rose-500 sm:text-xs"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidingSale(null)}
                className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={voidBusy || voidReason.trim().length < 3}
                className="min-h-10 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {voidBusy ? 'Voiding...' : 'Confirm Void & Restore Stock'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
