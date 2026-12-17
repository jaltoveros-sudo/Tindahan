'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Printer,
  RotateCcw,
  Save,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { formatDateTime, formatPeso, isSameManilaDay, round2 } from '@/lib/format';

const BILL_DENOMS = [1000, 500, 200, 100, 50, 20] as const;

export function DailyClosingView() {
  const { snapshot, user, saveShiftClosing, pushToast } = usePos();
  const isOwner = user?.role === 'owner';

  const [branchFilter, setBranchFilter] = useState<'all' | 'panay' | 'ponte'>(
    user?.role === 'panay_cashier'
      ? 'panay'
      : user?.role === 'ponte_cashier'
        ? 'ponte'
        : 'all'
  );
  const [openingFloat, setOpeningFloat] = useState('1000');
  const [billCounts, setBillCounts] = useState<Record<number, string>>({
    1000: '0',
    500: '0',
    200: '0',
    100: '0',
    50: '0',
    20: '0',
  });
  const [coinsTotal, setCoinsTotal] = useState('0');
  const [closingNotes, setClosingNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const effectiveBranch = isOwner
    ? branchFilter
    : user?.role === 'panay_cashier'
      ? 'panay'
      : 'ponte';

  const summary = useMemo(() => {
    const branchSales = snapshot.sales.filter((s) =>
      effectiveBranch === 'all' ? true : s.branch_code === effectiveBranch
    );

    let cashSalesTotal = 0;
    let cashSalesCount = 0;
    let gcashSalesTotal = 0;
    let gcashSalesCount = 0;
    let creditIssuedTotal = 0;
    let creditIssuedCount = 0;
    let priorUtangCollectedCash = 0;
    let discountsTotal = 0;
    let grossRevenueToday = 0;
    let estProfitToday = 0;
    let totalTxToday = 0;
    let voidedCountToday = 0;

    for (const s of branchSales) {
      const createdToday = isSameManilaDay(s.created_at);
      if (s.is_voided) {
        if (createdToday) voidedCountToday += 1;
        continue;
      }

      const paidToday = s.paid_at ? isSameManilaDay(s.paid_at) : false;

      if (createdToday) {
        totalTxToday += 1;
        grossRevenueToday += s.total;
        estProfitToday += s.total_profit;
        discountsTotal += s.discount;

        if (s.payment_status === 'unpaid') {
          creditIssuedTotal += s.total;
          creditIssuedCount += 1;
        } else if (s.payment_method === 'cash') {
          cashSalesTotal += s.total;
          cashSalesCount += 1;
        } else if (s.payment_method === 'gcash') {
          gcashSalesTotal += s.total;
          gcashSalesCount += 1;
        }
      } else if (
        snapshot.creditPayments.length === 0 &&
        paidToday &&
        s.payment_status === 'paid' &&
        s.payment_method === 'cash'
      ) {
        priorUtangCollectedCash += s.total;
      }
    }

    // Use authoritative credit_payments ledger for Utang cash collections today
    if (snapshot.creditPayments.length > 0) {
      for (const cp of snapshot.creditPayments) {
        if (
          cp.payment_method === 'cash' &&
          isSameManilaDay(cp.created_at) &&
          (effectiveBranch === 'all' || cp.branch_code === effectiveBranch)
        ) {
          priorUtangCollectedCash += cp.amount;
        }
      }
    }

    const spoilageCount = snapshot.movements.filter(
      (m) =>
        m.movement_type === 'spoilage' &&
        isSameManilaDay(m.created_at) &&
        (effectiveBranch === 'all' || m.branch_code === effectiveBranch)
    ).length;

    const parsedFloat = Math.max(0, Number(openingFloat) || 0);
    const expectedCashInDrawer = round2(
      parsedFloat + cashSalesTotal + priorUtangCollectedCash
    );

    return {
      cashSalesTotal: round2(cashSalesTotal),
      cashSalesCount,
      gcashSalesTotal: round2(gcashSalesTotal),
      gcashSalesCount,
      creditIssuedTotal: round2(creditIssuedTotal),
      creditIssuedCount,
      priorUtangCollectedCash: round2(priorUtangCollectedCash),
      discountsTotal: round2(discountsTotal),
      grossRevenueToday: round2(grossRevenueToday),
      estProfitToday: round2(estProfitToday),
      totalTxToday,
      voidedCountToday,
      spoilageCount,
      parsedFloat,
      expectedCashInDrawer,
    };
  }, [
    snapshot.sales,
    snapshot.creditPayments,
    snapshot.movements,
    effectiveBranch,
    openingFloat,
  ]);

  const actualCashCounted = useMemo(() => {
    const bills = BILL_DENOMS.reduce(
      (sum, d) => sum + d * Math.max(0, parseInt(billCounts[d] || '0', 10) || 0),
      0
    );
    const coins = Math.max(0, Number(coinsTotal) || 0);
    return round2(bills + coins);
  }, [billCounts, coinsTotal]);

  const variance = round2(actualCashCounted - summary.expectedCashInDrawer);

  const visibleClosings = useMemo(
    () =>
      snapshot.shiftClosings.filter((c) =>
        effectiveBranch === 'all' ? true : c.branch_code === effectiveBranch
      ),
    [snapshot.shiftClosings, effectiveBranch]
  );

  function resetCounter() {
    setBillCounts({ 1000: '0', 500: '0', 200: '0', 100: '0', 50: '0', 20: '0' });
    setCoinsTotal('0');
    setClosingNotes('');
  }

  function fillExactExpected() {
    let rem = Math.floor(summary.expectedCashInDrawer);
    const next: Record<number, string> = {};
    for (const d of BILL_DENOMS) {
      const cnt = Math.floor(rem / d);
      next[d] = String(cnt);
      rem -= cnt * d;
    }
    const coins = round2(
      summary.expectedCashInDrawer - Math.floor(summary.expectedCashInDrawer) + rem
    );
    setBillCounts(next);
    setCoinsTotal(String(coins));
  }

  async function handleSaveClosing() {
    setSaving(true);
    try {
      await saveShiftClosing({
        branch_code: effectiveBranch,
        opening_float: summary.parsedFloat,
        cash_sales: summary.cashSalesTotal,
        gcash_sales: summary.gcashSalesTotal,
        credit_issued: summary.creditIssuedTotal,
        utang_collected_cash: summary.priorUtangCollectedCash,
        expected_cash: summary.expectedCashInDrawer,
        counted_cash: actualCashCounted,
        denominations: { ...billCounts, coins: coinsTotal },
        notes: closingNotes,
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to save shift closing'
      );
    } finally {
      setSaving(false);
    }
  }

  const branchTitle =
    effectiveBranch === 'all'
      ? 'ALL POS BRANCHES (PANAY + PONTE)'
      : effectiveBranch === 'panay'
        ? 'PANAY — FEEDS STORE POS'
        : 'PONTE — VEGETABLES MARKET POS';

  return (
    <div className="space-y-6">
      {/* Editorial Header */}
      <div className="no-print flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
            Cash Count &amp; Z-Reading
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Reconcile physical drawer cash, save permanent shift audits, and print your closing slip.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner ? (
            <div className="flex rounded-lg bg-slate-200/70 p-0.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['panay', 'Panay'],
                  ['ponte', 'Ponte'],
                ] as const
              ).map(([b, label]) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBranchFilter(b)}
                  className={`min-h-8 whitespace-nowrap rounded-md px-3 font-medium transition ${
                    branchFilter === b
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveClosing()}
            className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Z-Reading'}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Slip
          </button>
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="no-print space-y-5 lg:col-span-7">
          {/* Today's Channel Strip */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 sm:grid-cols-4">
            <div className="bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">Cash Sales</p>
              <p className="mt-1.5 truncate text-base font-semibold tabular-nums text-slate-950 sm:text-lg">
                {formatPeso(summary.cashSalesTotal)}
              </p>
              <p className="text-[11px] text-slate-400">
                {summary.cashSalesCount} tx
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">GCash</p>
              <p className="mt-1.5 truncate text-base font-semibold tabular-nums text-slate-950 sm:text-lg">
                {formatPeso(summary.gcashSalesTotal)}
              </p>
              <p className="text-[11px] text-slate-400">
                {summary.gcashSalesCount} tx
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">New Utang</p>
              <p className="mt-1.5 truncate text-base font-semibold tabular-nums text-rose-600 sm:text-lg">
                {formatPeso(summary.creditIssuedTotal)}
              </p>
              <p className="text-[11px] text-slate-400">
                {summary.creditIssuedCount} open
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">Net Today</p>
              <p className="mt-1.5 truncate text-base font-semibold tabular-nums text-slate-950 sm:text-lg">
                {formatPeso(summary.grossRevenueToday)}
              </p>
              <p className="text-[11px] text-slate-400">
                {summary.totalTxToday} tx
                {summary.voidedCountToday > 0
                  ? ` · ${summary.voidedCountToday} void`
                  : ''}
              </p>
            </div>
          </div>

          {/* Denomination Counter */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Cash Drawer Denominations
              </h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={fillExactExpected}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Auto-Fill Expected
                </button>
                <button
                  type="button"
                  onClick={resetCounter}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-500 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-col justify-between gap-3 rounded-lg border border-slate-100 bg-[#F7F8FA] p-3.5 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs font-medium text-slate-800">
                  Opening Cash Float (₱)
                </p>
                <p className="text-[11px] text-slate-400">
                  Change fund placed at shift start
                </p>
              </div>
              <input
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={openingFloat}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setOpeningFloat(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-right text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:w-36 sm:text-sm"
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {BILL_DENOMS.map((denom) => {
                const count = Math.max(0, parseInt(billCounts[denom] || '0', 10) || 0);
                return (
                  <div
                    key={denom}
                    className="rounded-lg border border-slate-200/80 p-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold tabular-nums text-slate-900">
                        ₱{denom.toLocaleString()}
                      </span>
                      <span className="text-[11px] tabular-nums text-slate-400">
                        {formatPeso(denom * count)}
                      </span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={billCounts[denom]}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setBillCounts((prev) => ({
                          ...prev,
                          [denom]: e.target.value,
                        }))
                      }
                      aria-label={`Number of ₱${denom} bills`}
                      className="mt-2 h-10 w-full rounded-lg border border-slate-200 bg-[#F7F8FA] px-2.5 text-center text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 focus:bg-white sm:text-sm"
                    />
                  </div>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Coins Total (₱)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={coinsTotal}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setCoinsTotal(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-right text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Handover Remarks
                </label>
                <input
                  type="text"
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Optional shift note"
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                />
              </div>
            </div>

            {/* Quiet Status Verdict */}
            <div
              className={`mt-4 flex flex-col justify-between gap-2 rounded-xl border p-4 sm:flex-row sm:items-center ${
                Math.abs(variance) < 0.01
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : variance > 0
                    ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                    : 'border-rose-200 bg-rose-50/70 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {Math.abs(variance) < 0.01 ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle
                    className={`h-4 w-4 shrink-0 ${
                      variance > 0 ? 'text-amber-600' : 'text-rose-600'
                    }`}
                  />
                )}
                <div>
                  <p className="text-xs font-semibold">
                    {Math.abs(variance) < 0.01
                      ? 'Drawer Balanced'
                      : variance > 0
                        ? 'Cash Overage'
                        : 'Cash Shortage'}
                  </p>
                  <p className="text-[11px] tabular-nums opacity-75">
                    Expected {formatPeso(summary.expectedCashInDrawer)} · Counted{' '}
                    {formatPeso(actualCashCounted)}
                  </p>
                </div>
              </div>
              <p className="text-lg font-semibold tabular-nums">
                {variance > 0 ? '+' : ''}
                {formatPeso(variance)}
              </p>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveClosing()}
              className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving Shift Audit...' : 'Lock & Save Shift Z-Reading'}
            </button>
          </div>
        </div>

        {/* Printable 80mm Z-Reading Slip */}
        <div className="lg:col-span-5">
          <div className="printable-closing-slip rounded-xl border border-slate-200/80 bg-white p-6 font-mono text-xs text-slate-800">
            <div className="text-center">
              <p className="text-sm font-bold text-slate-950">
                AGRIPOS UNIFIED TRADING
              </p>
              <p className="mt-0.5 text-slate-600">END-OF-DAY Z-READING SLIP</p>
              <p className="mt-1 text-[11px] font-semibold text-slate-700">
                {branchTitle}
              </p>
              <p className="text-[11px] text-slate-400">
                {formatDateTime(new Date().toISOString())}
              </p>
              <p className="text-[11px] text-slate-400">
                Staff: {user?.full_name}
              </p>
            </div>

            <div className="my-3.5 border-t border-dashed border-slate-200" />

            <div className="space-y-1.5 text-[11px] tabular-nums">
              <div className="flex justify-between">
                <span>Active Transactions</span>
                <span className="font-semibold">{summary.totalTxToday}</span>
              </div>
              {summary.voidedCountToday > 0 ? (
                <div className="flex justify-between text-rose-700">
                  <span>Voided Receipts</span>
                  <span className="font-semibold">{summary.voidedCountToday}</span>
                </div>
              ) : null}
              <div className="flex justify-between">
                <span>Cash Sales ({summary.cashSalesCount})</span>
                <span className="font-semibold">
                  {formatPeso(summary.cashSalesTotal)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>GCash Sales ({summary.gcashSalesCount})</span>
                <span className="font-semibold">
                  {formatPeso(summary.gcashSalesTotal)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>New Utang Issued ({summary.creditIssuedCount})</span>
                <span className="font-semibold">
                  {formatPeso(summary.creditIssuedTotal)}
                </span>
              </div>
              {summary.discountsTotal > 0 ? (
                <div className="flex justify-between text-rose-700">
                  <span>Discounts</span>
                  <span>-{formatPeso(summary.discountsTotal)}</span>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-dashed border-slate-200 pt-2 text-xs font-bold text-slate-950">
                <span>NET SALES TODAY</span>
                <span>{formatPeso(summary.grossRevenueToday)}</span>
              </div>
              {isOwner ? (
                <div className="flex justify-between text-emerald-700">
                  <span>Est. Gross Profit</span>
                  <span className="font-semibold">
                    {formatPeso(summary.estProfitToday)}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="my-3.5 border-t border-dashed border-slate-200" />

            <p className="mb-1.5 text-[11px] font-bold uppercase text-slate-900">
              Cash Drawer Reconciliation
            </p>
            <div className="space-y-1.5 text-[11px] tabular-nums">
              <div className="flex justify-between">
                <span>Opening Float</span>
                <span>{formatPeso(summary.parsedFloat)}</span>
              </div>
              <div className="flex justify-between">
                <span>+ Cash Sales</span>
                <span>{formatPeso(summary.cashSalesTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>+ Utang Collected (Cash)</span>
                <span>{formatPeso(summary.priorUtangCollectedCash)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-950">
                <span>EXPECTED CASH</span>
                <span>{formatPeso(summary.expectedCashInDrawer)}</span>
              </div>
              <div className="flex justify-between font-semibold text-slate-950">
                <span>ACTUAL COUNTED</span>
                <span>{formatPeso(actualCashCounted)}</span>
              </div>
              <div className="flex justify-between border-t border-dashed border-slate-200 pt-1.5 text-xs font-bold">
                <span>VARIANCE</span>
                <span>
                  {variance > 0 ? '+' : ''}
                  {formatPeso(variance)}
                </span>
              </div>
            </div>

            {closingNotes ? (
              <p className="mt-3 rounded bg-[#F7F8FA] p-2 text-[11px] text-slate-600">
                Remarks: {closingNotes}
              </p>
            ) : null}

            <div className="my-4 border-t border-dashed border-slate-200" />
            <div className="grid grid-cols-2 gap-4 pt-4 text-center text-[10px] text-slate-400">
              <div>
                <div className="border-b border-slate-300 pb-4" />
                <p className="mt-1">Cashier</p>
              </div>
              <div>
                <div className="border-b border-slate-300 pb-4" />
                <p className="mt-1">Owner / Checker</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Saved Shift Closing Audit History */}
      <div className="no-print rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Saved Shift Closings (Z-Reading Audit Log)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Permanent record of every drawer count and overage/shortage variance.
            </p>
          </div>
          <span className="text-xs tabular-nums text-slate-400">
            {visibleClosings.length} record(s)
          </span>
        </div>

        {visibleClosings.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            No saved shift closings yet. Count your drawer above and tap &ldquo;Lock &amp; Save Shift Z-Reading&rdquo;.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {visibleClosings.slice(0, 15).map((c) => {
              const balanced = Math.abs(c.variance) < 0.01;
              return (
                <div
                  key={c.id}
                  className="flex flex-col justify-between gap-2 py-3 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold capitalize text-slate-900">
                        {c.branch_code === 'all' ? 'All Branches' : c.branch_code}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{c.closed_by_name}</span>
                      <span className="text-[11px] text-slate-400">
                        {formatDateTime(c.created_at)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                      Expected {formatPeso(c.expected_cash)} · Counted{' '}
                      {formatPeso(c.counted_cash)}
                      {c.notes ? ` · "${c.notes}"` : ''}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 self-start rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums sm:self-center ${
                      balanced
                        ? 'bg-emerald-50 text-emerald-700'
                        : c.variance > 0
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {balanced
                      ? 'Balanced (₱0.00)'
                      : `${c.variance > 0 ? '+' : ''}${formatPeso(c.variance)}`}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
