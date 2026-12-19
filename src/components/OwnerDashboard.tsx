'use client';

import React, { useMemo } from 'react';
import {
  ArrowRight,
  ClipboardCheck,
  Leaf,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Wheat,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import {
  formatDateTime,
  formatPeso,
  formatQty,
  isSameManilaDay,
  round2,
} from '@/lib/format';
import type { Sale, WorkspaceTab } from '@/types/pos';

interface OwnerDashboardProps {
  onNavigate: (tab: WorkspaceTab) => void;
  onViewReceipt: (sale: Sale) => void;
}

export function OwnerDashboard({
  onNavigate,
  onViewReceipt,
}: OwnerDashboardProps) {
  const { snapshot, user } = usePos();

  const greeting = useMemo(() => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good morning';
    if (hr < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const metrics = useMemo(() => {
    const productMap = new Map(snapshot.products.map((p) => [p.id, p]));
    const activeSales = snapshot.sales.filter((s) => !s.is_voided);
    const todaySales = activeSales.filter((s) => isSameManilaDay(s.created_at));

    let panayTodayRev = 0;
    let panayTodayProfit = 0;
    let panayCount = 0;
    let ponteTodayRev = 0;
    let ponteTodayProfit = 0;
    let ponteCount = 0;

    for (const s of todaySales) {
      if (s.branch_code === 'panay') {
        panayTodayRev += s.total;
        panayTodayProfit += s.total_profit;
        panayCount += 1;
      } else {
        ponteTodayRev += s.total;
        ponteTodayProfit += s.total_profit;
        ponteCount += 1;
      }
    }

    const unpaidSales = activeSales.filter((s) => s.payment_status === 'unpaid');
    const unpaidTotal = unpaidSales.reduce(
      (sum, s) => sum + Math.max(0, s.total - (s.amount_paid ?? 0)),
      0
    );

    // 14-day sales velocity per (branch, product_id) for Days-of-Stock-Left forecasting
    const fourteenDaysAgo = Date.now() - 14 * 86_400_000;
    const velocityByKey = new Map<string, number>();
    for (const s of activeSales) {
      if (new Date(s.created_at).getTime() < fourteenDaysAgo) continue;
      for (const it of s.items) {
        const key = `${s.branch_code}:${it.product_id}`;
        const prod = productMap.get(it.product_id);
        const units =
          s.branch_code === 'panay'
            ? it.kg_equivalent / Math.max(1, prod?.kg_per_sack ?? 50)
            : it.qty;
        velocityByKey.set(key, (velocityByKey.get(key) ?? 0) + units);
      }
    }

    const bodegaSacksByProduct = new Map<number, number>();
    for (const b of snapshot.balances) {
      if (b.branch_code === 'bodega') {
        bodegaSacksByProduct.set(b.product_id, b.whole_sacks);
      }
    }

    let bodegaSacks = 0;
    let bodegaValue = 0;
    let panaySacks = 0;
    let panayLooseKg = 0;
    let ponteItemsInStock = 0;

    const lowStockAlerts: Array<{
      branch: 'bodega' | 'panay' | 'ponte';
      productName: string;
      currentLabel: string;
      forecastNote: string | null;
    }> = [];

    for (const b of snapshot.balances) {
      const p = productMap.get(b.product_id);
      if (!p || !p.is_active) continue;

      if (b.branch_code === 'bodega') {
        bodegaSacks += b.whole_sacks;
        bodegaValue += b.whole_sacks * (p.cost_per_sack ?? 0);
        if (b.whole_sacks <= p.low_stock_threshold) {
          const panayDaily = (velocityByKey.get(`panay:${p.id}`) ?? 0) / 14;
          const daysLeft =
            panayDaily > 0 ? Math.max(0.5, round2(b.whole_sacks / panayDaily)) : null;
          lowStockAlerts.push({
            branch: 'bodega',
            productName: p.name,
            currentLabel: `${formatQty(b.whole_sacks)} sacks`,
            forecastNote: daysLeft ? `~${daysLeft}d supply · Order from supplier` : 'Reorder from supplier',
          });
        }
      } else if (b.branch_code === 'panay') {
        panaySacks += b.whole_sacks;
        panayLooseKg += b.loose_kg;
        if (b.whole_sacks <= Math.max(3, Math.floor(p.low_stock_threshold / 2))) {
          const daily = (velocityByKey.get(`panay:${p.id}`) ?? 0) / 14;
          const totalSacksEq =
            b.whole_sacks + b.loose_kg / Math.max(1, p.kg_per_sack ?? 50);
          const daysLeft =
            daily > 0 ? Math.max(0.5, round2(totalSacksEq / daily)) : null;
          const bodAvail = bodegaSacksByProduct.get(p.id) ?? 0;
          lowStockAlerts.push({
            branch: 'panay',
            productName: p.name,
            currentLabel: `${formatQty(b.whole_sacks)} sacks · ${formatQty(b.loose_kg)} kg`,
            forecastNote: [
              daysLeft ? `~${daysLeft}d left` : null,
              bodAvail > 0 ? `Bodega has ${formatQty(bodAvail)} sacks` : 'Bodega empty',
            ]
              .filter(Boolean)
              .join(' · '),
          });
        }
      } else if (b.branch_code === 'ponte') {
        if (b.unit_qty > 0) ponteItemsInStock += 1;
        if (b.unit_qty <= p.low_stock_threshold) {
          const daily = (velocityByKey.get(`ponte:${p.id}`) ?? 0) / 14;
          const daysLeft =
            daily > 0 ? Math.max(0.5, round2(b.unit_qty / daily)) : null;
          lowStockAlerts.push({
            branch: 'ponte',
            productName: p.name,
            currentLabel: `${formatQty(b.unit_qty)} ${p.veg_unit ?? ''}`,
            forecastNote: daysLeft ? `~${daysLeft}d left at current pace` : 'Restock at morning market',
          });
        }
      }
    }

    // Owner Fraud, Shrinkage & Variance Anomaly Watch
    const riskAlerts: Array<{
      id: string;
      severity: 'high' | 'medium';
      title: string;
      detail: string;
      targetTab: WorkspaceTab;
    }> = [];

    const sevenDaysMs = 7 * 86_400_000;
    const overdueUtang = unpaidSales.filter(
      (s) => Date.now() - new Date(s.created_at).getTime() >= sevenDaysMs
    );
    if (overdueUtang.length > 0) {
      const overdueAmt = overdueUtang.reduce(
        (sum, s) => sum + Math.max(0, s.total - (s.amount_paid ?? 0)),
        0
      );
      riskAlerts.push({
        id: 'overdue-utang',
        severity: 'high',
        title: `${overdueUtang.length} overdue Utang account(s) (7+ days)`,
        detail: `${formatPeso(overdueAmt)} pending collection`,
        targetTab: 'sales',
      });
    }

    const cashShortages = snapshot.shiftClosings.filter((c) => c.variance <= -50);
    if (cashShortages.length > 0) {
      const latest = cashShortages[0];
      riskAlerts.push({
        id: 'cash-shortage',
        severity: 'high',
        title: `Drawer shortage logged (${formatPeso(latest.variance)})`,
        detail: `${latest.closed_by_name} · ${latest.branch_code}`,
        targetTab: 'closing',
      });
    }

    const recentVoids = snapshot.sales.filter(
      (s) => s.is_voided && Date.now() - new Date(s.created_at).getTime() <= sevenDaysMs
    );
    if (recentVoids.length > 0) {
      riskAlerts.push({
        id: 'recent-voids',
        severity: 'medium',
        title: `${recentVoids.length} voided receipt(s) in the last 7 days`,
        detail: `Latest: ${recentVoids[0].receipt_no} (${recentVoids[0].void_reason ?? 'Audit'})`,
        targetTab: 'sales',
      });
    }

    const highDiscountSales = activeSales.filter(
      (s) => s.subtotal > 0 && s.discount / s.subtotal > 0.1
    );
    if (highDiscountSales.length > 0) {
      riskAlerts.push({
        id: 'high-discounts',
        severity: 'medium',
        title: `${highDiscountSales.length} sale(s) with >10% discount`,
        detail: `Review discounts in Sales & Utang`,
        targetTab: 'sales',
      });
    }

    const shrinkageMovements = snapshot.movements.filter(
      (m) =>
        (m.movement_type === 'spoilage' || m.movement_type === 'damaged_sack') &&
        Date.now() - new Date(m.created_at).getTime() <= sevenDaysMs
    );
    if (shrinkageMovements.length >= 3) {
      riskAlerts.push({
        id: 'shrinkage',
        severity: 'medium',
        title: `${shrinkageMovements.length} spoilage / torn-sack logs (7d)`,
        detail: 'Check Ponte spoilage & Bodega stack handling',
        targetTab: 'bodega',
      });
    }

    const inTransitCount = snapshot.transfers.filter(
      (t) => t.status === 'in_transit'
    ).length;

    return {
      combinedTodayRev: round2(panayTodayRev + ponteTodayRev),
      combinedTodayProfit: round2(panayTodayProfit + ponteTodayProfit),
      panayTodayRev: round2(panayTodayRev),
      panayTodayProfit: round2(panayTodayProfit),
      panayCount,
      ponteTodayRev: round2(ponteTodayRev),
      ponteTodayProfit: round2(ponteTodayProfit),
      ponteCount,
      unpaidTotal: round2(unpaidTotal),
      unpaidCount: unpaidSales.length,
      bodegaSacks: round2(bodegaSacks),
      bodegaValue: round2(bodegaValue),
      panaySacks: round2(panaySacks),
      panayLooseKg: round2(panayLooseKg),
      ponteItemsInStock,
      lowStockAlerts,
      riskAlerts,
      inTransitCount,
    };
  }, [snapshot]);

  return (
    <div className="space-y-7">
      {/* Friendly Greeting Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
            {greeting}, {user?.full_name.split(' ')[0] || 'Owner'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Here&apos;s how Panay, Bodega, and Ponte are doing today.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('closing')}
            className="min-h-10 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
          >
            Daily Cash Count
          </button>
          <button
            type="button"
            onClick={() => onNavigate('panay')}
            className="min-h-10 whitespace-nowrap rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
          >
            Start Selling
          </button>
        </div>
      </div>

      {/* 4 Big 1-Tap Quick Actions for Fast Everyday Use */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('panay')}
          className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 text-left transition hover:border-amber-300 hover:bg-amber-50/30 active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Wheat className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-950">Sell Feeds</p>
            <p className="truncate text-[11px] text-slate-500">Panay Counter</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ponte')}
          className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50/30 active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <Leaf className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-950">Sell Veggies</p>
            <p className="truncate text-[11px] text-slate-500">Ponte Market</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('bodega')}
          className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 text-left transition hover:border-blue-300 hover:bg-blue-50/30 active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <Truck className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-950">Send Stock</p>
            <p className="truncate text-[11px] text-slate-500">Bodega Sacks</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('closing')}
          className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 text-left transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <ClipboardCheck className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-950">Count Cash</p>
            <p className="truncate text-[11px] text-slate-500">Daily Closing</p>
          </div>
        </button>
      </div>

      {/* Unified 4-Metric Hairline Strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 lg:grid-cols-4">
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Sales Today</p>
          <p className="mt-2 truncate text-lg font-semibold tracking-[-0.02em] tabular-nums text-slate-950 sm:text-xl lg:text-2xl">
            {formatPeso(metrics.combinedTodayRev)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {metrics.panayCount + metrics.ponteCount} receipt(s)
          </p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Profit Today</p>
          <p className="mt-2 truncate text-lg font-semibold tracking-[-0.02em] tabular-nums text-emerald-700 sm:text-xl lg:text-2xl">
            {formatPeso(metrics.combinedTodayProfit)}
          </p>
          <p className="mt-1 text-xs text-slate-400">Estimated earnings</p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Bodega Stock Value</p>
          <p className="mt-2 truncate text-lg font-semibold tracking-[-0.02em] tabular-nums text-slate-950 sm:text-xl lg:text-2xl">
            {formatPeso(metrics.bodegaValue)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-400">
            {formatQty(metrics.bodegaSacks)} sealed sacks
          </p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Unpaid Utang</p>
          <p className="mt-2 truncate text-lg font-semibold tracking-[-0.02em] tabular-nums text-rose-600 sm:text-xl lg:text-2xl">
            {formatPeso(metrics.unpaidTotal)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {metrics.unpaidCount} customer(s) to collect
          </p>
        </div>
      </div>

      {/* Serene Three-Branch Summary Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* PANAY */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Panay · Feeds POS
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-400">
                {metrics.panayCount} sales
              </span>
            </div>
            <p className="mt-4 text-xl font-semibold tracking-tight tabular-nums text-slate-950">
              {formatPeso(metrics.panayTodayRev)}
            </p>
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Est. Profit</span>
                <span className="font-medium tabular-nums text-emerald-700">
                  {formatPeso(metrics.panayTodayProfit)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Counter Stock</span>
                <span className="font-medium tabular-nums text-slate-800">
                  {formatQty(metrics.panaySacks)} sacks ·{' '}
                  {formatQty(metrics.panayLooseKg)} kg
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('panay')}
            className="mt-5 flex min-h-9 w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-900 hover:bg-slate-900 hover:text-white"
          >
            <span>Open Panay POS</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* BODEGA */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-blue-600" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Bodega · Warehouse
                </h2>
              </div>
              {metrics.inTransitCount > 0 ? (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                  {metrics.inTransitCount} in transit
                </span>
              ) : (
                <span className="text-[11px] font-medium text-slate-400">
                  All synced
                </span>
              )}
            </div>
            <p className="mt-4 text-xl font-semibold tracking-tight tabular-nums text-slate-950">
              {formatQty(metrics.bodegaSacks)}{' '}
              <span className="text-sm font-normal text-slate-400">sacks</span>
            </p>
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Inventory Value</span>
                <span className="font-medium tabular-nums text-slate-800">
                  {formatPeso(metrics.bodegaValue)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Transfers to Panay</span>
                <span className="font-medium text-slate-800">
                  {metrics.inTransitCount} pending
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('bodega')}
            className="mt-5 flex min-h-9 w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-900 hover:bg-slate-900 hover:text-white"
          >
            <span>Manage Warehouse</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* PONTE */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-5">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Ponte · Vegetables
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-400">
                {metrics.ponteCount} sales
              </span>
            </div>
            <p className="mt-4 text-xl font-semibold tracking-tight tabular-nums text-slate-950">
              {formatPeso(metrics.ponteTodayRev)}
            </p>
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Est. Profit</span>
                <span className="font-medium tabular-nums text-emerald-700">
                  {formatPeso(metrics.ponteTodayProfit)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Active Produce</span>
                <span className="font-medium tabular-nums text-slate-800">
                  {metrics.ponteItemsInStock} varieties stocked
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('ponte')}
            className="mt-5 flex min-h-9 w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-slate-900 hover:bg-slate-900 hover:text-white"
          >
            <span>Open Ponte POS</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Owner Audit & Anomaly Watch Strip */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {metrics.riskAlerts.length > 0 ? (
              <ShieldAlert className="h-4 w-4 text-amber-600" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            )}
            <h3 className="text-sm font-semibold text-slate-900">
              Store Reminders
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {metrics.riskAlerts.length === 0
              ? 'All good'
              : `${metrics.riskAlerts.length} to check`}
          </span>
        </div>

        {metrics.riskAlerts.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Everything looks good — no cash shortages, unusual discounts, or overdue Utang right now.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {metrics.riskAlerts.map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={() => onNavigate(alert.targetTab)}
                className={`flex items-start justify-between gap-2 rounded-lg border p-3 text-left text-xs transition ${
                  alert.severity === 'high'
                    ? 'border-rose-200/80 bg-rose-50/50 hover:bg-rose-50'
                    : 'border-amber-200/80 bg-amber-50/50 hover:bg-amber-50'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{alert.title}</p>
                  <p className="mt-0.5 text-[11px] text-slate-600">{alert.detail}</p>
                </div>
                <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Two-Column: Watchlist & Recent Sales */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200/80 bg-white p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Items Running Low
            </h3>
            <span className="text-xs tabular-nums text-slate-400">
              {metrics.lowStockAlerts.length} item(s)
            </span>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {metrics.lowStockAlerts.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                All branches have plenty of stock right now.
              </p>
            ) : (
              metrics.lowStockAlerts.map((alert, i) => (
                <button
                  key={`${alert.branch}-${alert.productName}-${i}`}
                  type="button"
                  onClick={() =>
                    onNavigate(
                      alert.branch === 'ponte' ? 'ponte' : 'bodega'
                    )
                  }
                  className="flex w-full items-center justify-between gap-3 py-3 text-left text-xs transition first:pt-1 last:pb-1 hover:bg-slate-50/70"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        alert.branch === 'bodega'
                          ? 'bg-blue-600'
                          : alert.branch === 'panay'
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-900">
                        {alert.productName}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        <span className="capitalize">{alert.branch}</span>
                        {alert.forecastNote ? ` · ${alert.forecastNote}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums text-rose-600">
                    {alert.currentLabel}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Sales
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-medium text-slate-500 transition hover:text-slate-900"
            >
              View all →
            </button>
          </div>
          {/* Mobile Recent Sales List */}
          <div className="mt-4 divide-y divide-slate-100 sm:hidden">
            {snapshot.sales.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No sales recorded yet.
              </p>
            ) : (
              snapshot.sales.slice(0, 7).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onViewReceipt(s)}
                  className="flex w-full items-start justify-between gap-3 py-3 text-left first:pt-1 last:pb-1 active:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          s.branch_code === 'panay'
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                        }`}
                      />
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {s.receipt_no}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-600">
                      {s.customer_name || 'Walk-in'} ·{' '}
                      <span className="capitalize">{s.branch_code}</span>
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {formatDateTime(s.created_at)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={`text-xs font-semibold tabular-nums ${
                        s.is_voided ? 'text-slate-400 line-through' : 'text-slate-950'
                      }`}
                    >
                      {formatPeso(s.total)}
                    </p>
                    <span
                      className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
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
                          : 'Utang'}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Tablet/Desktop Recent Sales Table */}
          <div className="mt-4 hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="pb-2.5 pr-3">Receipt</th>
                  <th className="pb-2.5 pr-3">Branch</th>
                  <th className="pb-2.5 pr-3">Customer</th>
                  <th className="pb-2.5 pr-3 text-right">Total</th>
                  <th className="pb-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshot.sales.slice(0, 7).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onViewReceipt(s)}
                        className="font-mono text-xs font-medium text-slate-900 hover:underline"
                      >
                        {s.receipt_no}
                      </button>
                      <div className="text-[11px] text-slate-400">
                        {formatDateTime(s.created_at)}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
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
                    <td className="py-3 pr-3 text-slate-600">
                      {s.customer_name || 'Walk-in'}
                    </td>
                    <td
                      className={`py-3 pr-3 text-right font-semibold tabular-nums ${
                        s.is_voided ? 'text-slate-400 line-through' : 'text-slate-900'
                      }`}
                    >
                      {formatPeso(s.total)}
                    </td>
                    <td className="py-3 text-right">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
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
                            : 'Utang'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
