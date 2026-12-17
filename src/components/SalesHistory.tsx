'use client';

import React, { useMemo, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { exportRowsToCsv, formatDateTime, formatPeso, round2 } from '@/lib/format';
import type { Sale } from '@/types/pos';

interface SalesHistoryProps {
  onViewReceipt: (sale: Sale) => void;
}

export function SalesHistory({ onViewReceipt }: SalesHistoryProps) {
  const { snapshot, user, settleCreditSale, pushToast } = usePos();
  const [branchFilter, setBranchFilter] = useState<'all' | 'panay' | 'ponte'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [search, setSearch] = useState('');

  const isOwner = user?.role === 'owner';

  const visibleSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.sales.filter((s) => {
      if (user?.role === 'panay_cashier' && s.branch_code !== 'panay') return false;
      if (user?.role === 'ponte_cashier' && s.branch_code !== 'ponte') return false;
      if (isOwner && branchFilter !== 'all' && s.branch_code !== branchFilter)
        return false;
      if (statusFilter !== 'all' && s.payment_status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.receipt_no.toLowerCase().includes(q) ||
        (s.customer_name ?? '').toLowerCase().includes(q) ||
        s.cashier_name.toLowerCase().includes(q)
      );
    });
  }, [snapshot.sales, user?.role, isOwner, branchFilter, statusFilter, search]);

  const totals = useMemo(() => {
    const revenue = visibleSales.reduce((sum, s) => sum + s.total, 0);
    const profit = visibleSales.reduce((sum, s) => sum + s.total_profit, 0);
    const unpaid = visibleSales
      .filter((s) => s.payment_status === 'unpaid')
      .reduce((sum, s) => sum + s.total, 0);
    return {
      revenue: round2(revenue),
      profit: round2(profit),
      unpaid: round2(unpaid),
    };
  }, [visibleSales]);

  async function handleSettle(saleId: number, method: 'cash' | 'gcash') {
    try {
      await settleCreditSale(saleId, method);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to settle credit');
    }
  }

  function handleExport() {
    exportRowsToCsv(
      'agripos-sales.csv',
      visibleSales.map((s) => ({
        receipt_no: s.receipt_no,
        date: s.created_at,
        branch: s.branch_code,
        cashier: s.cashier_name,
        customer: s.customer_name ?? 'Walk-in',
        payment_method: s.payment_method,
        payment_status: s.payment_status,
        subtotal: s.subtotal,
        discount: s.discount,
        total: s.total,
        profit: s.total_profit,
      }))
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
            Reprint receipts and collect unpaid customer tabs.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* Unified Summary Strip */}
      <div
        className={`grid grid-cols-1 divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white sm:divide-x sm:divide-y-0 ${
          isOwner ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
        }`}
      >
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Filtered Sales</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-slate-950">
            {formatPeso(totals.revenue)}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">
            {visibleSales.length} receipt(s)
          </p>
        </div>
        {isOwner ? (
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Est. Gross Profit</p>
            <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-emerald-700">
              {formatPeso(totals.profit)}
            </p>
            <p className="mt-0.5 text-xs text-slate-400">Owner view</p>
          </div>
        ) : null}
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Unpaid Utang</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-rose-600">
            {formatPeso(totals.unpaid)}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">Outstanding receivables</p>
        </div>
      </div>

      {/* Table Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search receipt #, customer, cashier..."
              className="h-9 w-full rounded-lg border border-slate-200 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-slate-400"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {isOwner ? (
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
                {(['all', 'panay', 'ponte'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBranchFilter(b)}
                    className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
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
                ] as const
              ).map(([s, label]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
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

        {/* Mobile Card List (Crisp Single-Line Receipts on Phones) */}
        <div className="space-y-3 md:hidden">
          {visibleSales.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              No matching sales records found.
            </p>
          ) : (
            visibleSales.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono font-semibold text-slate-900">
                      {s.receipt_no}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatDateTime(s.created_at)} ·{' '}
                      <span className="capitalize">{s.branch_code}</span>
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      s.payment_status === 'paid'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {s.payment_status === 'paid' ? s.payment_method : 'Utang'}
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
                  <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-950">
                    {formatPeso(s.total)}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {s.payment_status === 'unpaid' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleSettle(s.id, 'cash')}
                        className="min-h-9 flex-1 rounded-lg bg-slate-900 px-3 font-semibold text-white"
                      >
                        Pay Cash
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSettle(s.id, 'gcash')}
                        className="min-h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-medium text-slate-700"
                      >
                        GCash
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onViewReceipt(s)}
                    className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 font-medium text-slate-700"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Receipt
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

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
                visibleSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-3 whitespace-nowrap">
                      <div className="font-mono font-medium text-slate-900">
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
                      </div>
                    </td>
                    <td className="py-3.5 pr-3 tabular-nums text-slate-500">
                      {s.items.length}
                    </td>
                    <td className="py-3.5 pr-3 text-right font-semibold tabular-nums text-slate-900">
                      {formatPeso(s.total)}
                    </td>
                    <td className="py-3.5 pr-3">
                      {s.payment_status === 'paid' ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">
                          {s.payment_method}
                        </span>
                      ) : (
                        <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-rose-700">
                          Unpaid Utang
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {s.payment_status === 'unpaid' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSettle(s.id, 'cash')}
                              className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                            >
                              Pay Cash
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSettle(s.id, 'gcash')}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              GCash
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onViewReceipt(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900"
                        >
                          <Printer className="h-3 w-3" />
                          Receipt
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
