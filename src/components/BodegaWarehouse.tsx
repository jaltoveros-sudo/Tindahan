'use client';

import React, { useMemo, useState } from 'react';
import { ClipboardCheck, Download, Search, X } from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { exportRowsToCsv, formatDateTime, formatPeso, formatQty, round2 } from '@/lib/format';
import type { Product, StockTransfer } from '@/types/pos';

type BodegaSubTab = 'stock' | 'transfers' | 'ledger';

export function BodegaWarehouse() {
  const {
    snapshot,
    user,
    receiveBodegaStock,
    dispatchFeedTransfer,
    cancelFeedTransfer,
    recordBodegaAudit,
    pushToast,
  } = usePos();
  const isOwner = user?.role === 'owner';
  const [subTab, setSubTab] = useState<BodegaSubTab>('stock');
  const [search, setSearch] = useState('');

  const [stockInProduct, setStockInProduct] = useState<Product | null>(null);
  const [stockInQty, setStockInQty] = useState('20');
  const [supplierName, setSupplierName] = useState('');
  const [stockInNotes, setStockInNotes] = useState('');

  const [transferProduct, setTransferProduct] = useState<Product | null>(null);
  const [transferQty, setTransferQty] = useState('5');
  const [instantReceive, setInstantReceive] = useState(false);
  const [transferNotes, setTransferNotes] = useState('');

  // Physical Cycle Count & Torn Sack Audit modal
  const [auditProduct, setAuditProduct] = useState<Product | null>(null);
  const [auditMode, setAuditMode] = useState<'cycle_count' | 'damaged_sack'>('cycle_count');
  const [actualSacks, setActualSacks] = useState('0');
  const [damagedSacks, setDamagedSacks] = useState('1');
  const [salvagedKg, setSalvagedKg] = useState('48');
  const [auditNotes, setAuditNotes] = useState('');

  // Cancel In-Transit Transfer modal
  const [cancellingTransfer, setCancellingTransfer] = useState<StockTransfer | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [busy, setBusy] = useState(false);

  const feedProducts = useMemo(
    () => snapshot.products.filter((p) => p.product_line === 'feeds' && p.is_active),
    [snapshot.products]
  );

  const productMap = useMemo(
    () => new Map(snapshot.products.map((p) => [p.id, p])),
    [snapshot.products]
  );

  const balanceByBranch = useMemo(() => {
    const bodega = new Map<number, number>();
    const panay = new Map<number, { whole_sacks: number; loose_kg: number }>();
    for (const b of snapshot.balances) {
      if (b.branch_code === 'bodega') bodega.set(b.product_id, b.whole_sacks);
      if (b.branch_code === 'panay')
        panay.set(b.product_id, { whole_sacks: b.whole_sacks, loose_kg: b.loose_kg });
    }
    return { bodega, panay };
  }, [snapshot.balances]);

  const kpis = useMemo(() => {
    let totalSacks = 0;
    let totalKg = 0;
    let stockValue = 0;
    let lowCount = 0;
    for (const p of feedProducts) {
      const sacks = balanceByBranch.bodega.get(p.id) ?? 0;
      totalSacks += sacks;
      totalKg += sacks * (p.kg_per_sack ?? 50);
      stockValue += sacks * (p.cost_per_sack ?? 0);
      if (sacks <= p.low_stock_threshold) lowCount += 1;
    }
    const inTransit = snapshot.transfers.filter((t) => t.status === 'in_transit').length;
    return {
      totalSacks: round2(totalSacks),
      totalKg: round2(totalKg),
      stockValue: round2(stockValue),
      lowCount,
      inTransit,
    };
  }, [feedProducts, balanceByBranch, snapshot.transfers]);

  const filteredFeeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return feedProducts;
    return feedProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q)
    );
  }, [feedProducts, search]);

  const feedMovements = useMemo(
    () =>
      snapshot.movements.filter(
        (m) => m.branch_code === 'bodega' || m.branch_code === 'panay'
      ),
    [snapshot.movements]
  );

  async function submitStockIn(e: React.FormEvent) {
    e.preventDefault();
    if (!stockInProduct) return;
    setBusy(true);
    try {
      await receiveBodegaStock(
        stockInProduct.id,
        Number(stockInQty),
        supplierName,
        stockInNotes
      );
      setStockInProduct(null);
      setStockInQty('20');
      setSupplierName('');
      setStockInNotes('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Stock-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function submitTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!transferProduct) return;
    setBusy(true);
    try {
      await dispatchFeedTransfer(
        transferProduct.id,
        Number(transferQty),
        instantReceive,
        transferNotes
      );
      setTransferProduct(null);
      setTransferQty('5');
      setInstantReceive(false);
      setTransferNotes('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Transfer failed');
    } finally {
      setBusy(false);
    }
  }

  function openAuditModal(prod: Product) {
    const current = balanceByBranch.bodega.get(prod.id) ?? 0;
    setAuditProduct(prod);
    setAuditMode('cycle_count');
    setActualSacks(String(current));
    setDamagedSacks('1');
    setSalvagedKg(String(Math.max(0, (prod.kg_per_sack ?? 50) - 2)));
    setAuditNotes('');
  }

  async function submitAudit(e: React.FormEvent) {
    e.preventDefault();
    if (!auditProduct) return;
    setBusy(true);
    try {
      await recordBodegaAudit({
        product_id: auditProduct.id,
        action: auditMode,
        actual_sacks: auditMode === 'cycle_count' ? Number(actualSacks) : undefined,
        damaged_sacks: auditMode === 'damaged_sack' ? Number(damagedSacks) : undefined,
        salvaged_kg: auditMode === 'damaged_sack' ? Number(salvagedKg) : undefined,
        notes: auditNotes,
      });
      setAuditProduct(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Audit failed');
    } finally {
      setBusy(false);
    }
  }

  async function submitCancelTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!cancellingTransfer) return;
    setBusy(true);
    try {
      await cancelFeedTransfer(cancellingTransfer.id, cancelReason);
      setCancellingTransfer(null);
      setCancelReason('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setBusy(false);
    }
  }

  function handleExportLedger() {
    exportRowsToCsv(
      'bodega-feeds-ledger.csv',
      feedMovements.map((m) => ({
        date: m.created_at,
        branch: m.branch_code,
        product: productMap.get(m.product_id)?.name ?? m.product_id,
        type: m.movement_type,
        sacks_delta: m.sacks_delta,
        kg_delta: m.kg_delta,
        reference: m.reference_no ?? '',
        actor: m.actor_name,
        notes: m.notes ?? '',
      }))
    );
  }

  return (
    <div className="space-y-6">
      {/* Clean Editorial Header */}
      <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
              Bodega Stock
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Receive supplier deliveries, count sacks, and send stock to Panay.
          </p>
        </div>

        <div className="inline-flex max-w-full shrink-0 self-start overflow-x-auto rounded-lg bg-slate-200/70 p-0.5 text-xs">
          {(
            [
              ['stock', 'Stock List'],
              ['transfers', `Transfers (${snapshot.transfers.length})`],
              ['ledger', 'Stock History'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`min-h-9 whitespace-nowrap rounded-md px-3.5 font-medium transition ${
                subTab === id
                  ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified 4-Metric Hairline Strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100 lg:grid-cols-4">
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Sealed Stock</p>
          <p className="mt-1.5 text-lg font-semibold tracking-[-0.02em] tabular-nums text-slate-950 sm:text-xl lg:text-2xl">
            {formatQty(kpis.totalSacks)}{' '}
            <span className="text-xs font-normal text-slate-400 sm:text-sm">sacks</span>
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-slate-400">
            {formatQty(kpis.totalKg)} kg total
          </p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">
            {isOwner ? 'Cost Valuation' : 'Active Varieties'}
          </p>
          <p className="mt-1.5 truncate text-lg font-semibold tracking-[-0.02em] tabular-nums text-slate-950 sm:text-xl lg:text-2xl">
            {isOwner ? formatPeso(kpis.stockValue) : feedProducts.length}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">
            {isOwner ? 'Supplier cost basis' : 'Feed SKUs stocked'}
          </p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">In Transit</p>
          <p className="mt-1.5 text-lg font-semibold tracking-[-0.02em] tabular-nums text-amber-600 sm:text-xl lg:text-2xl">
            {kpis.inTransit}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">Awaiting Panay receipt</p>
        </div>
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Low Stock</p>
          <p className="mt-1.5 text-lg font-semibold tracking-[-0.02em] tabular-nums text-rose-600 sm:text-xl lg:text-2xl">
            {kpis.lowCount}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">Needs reorder</p>
        </div>
      </div>

      {/* SUB-TAB 1: STOCK */}
      {subTab === 'stock' ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <h2 className="text-sm font-semibold text-slate-900">
              Bodega vs. Panay Stock Levels
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter feeds..."
                className="h-9 w-full rounded-lg border border-slate-200 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-slate-400"
              />
            </div>
          </div>

          {/* Mobile Card List (Zero Horizontal Table Clipping on Phones) */}
          <div className="space-y-3 md:hidden">
            {filteredFeeds.map((p) => {
              const bodegaSacks = balanceByBranch.bodega.get(p.id) ?? 0;
              const panay = balanceByBranch.panay.get(p.id) ?? {
                whole_sacks: 0,
                loose_kg: 0,
              };
              const bodegaLow = bodegaSacks <= p.low_stock_threshold;
              const panayLow =
                panay.whole_sacks <=
                Math.max(3, Math.floor(p.low_stock_threshold / 2));

              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-950">{p.name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {p.brand || p.category} · {p.kg_per_sack} kg/sack
                      </p>
                    </div>
                    {isOwner ? (
                      <span className="shrink-0 font-medium tabular-nums text-slate-600">
                        {formatPeso(bodegaSacks * (p.cost_per_sack ?? 0))}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 tabular-nums">
                    <div>
                      <span className="text-[11px] text-slate-400">Bodega</span>
                      <p
                        className={`font-semibold ${
                          bodegaLow ? 'text-rose-600' : 'text-slate-950'
                        }`}
                      >
                        {formatQty(bodegaSacks)} sacks
                        {bodegaLow ? ' · Reorder' : ''}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400">Panay Store</span>
                      <p
                        className={`font-medium ${
                          panayLow ? 'text-amber-700' : 'text-slate-800'
                        }`}
                      >
                        {formatQty(panay.whole_sacks)} sacks · {formatQty(panay.loose_kg)} kg
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setStockInProduct(p)}
                      className="min-h-10 rounded-lg border border-slate-200 bg-white font-medium text-slate-700"
                    >
                      + Stock In
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuditModal(p)}
                      className="min-h-10 rounded-lg border border-slate-200 bg-white font-medium text-slate-700"
                    >
                      Count
                    </button>
                    <button
                      type="button"
                      disabled={bodegaSacks <= 0}
                      onClick={() => setTransferProduct(p)}
                      className="min-h-10 rounded-lg bg-slate-900 font-semibold text-white disabled:opacity-35"
                    >
                      To Panay
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="pb-2.5 pr-3">Feed</th>
                  <th className="pb-2.5 pr-3">Wt.</th>
                  <th className="pb-2.5 pr-3">Bodega</th>
                  <th className="pb-2.5 pr-3">Panay Counter</th>
                  {isOwner ? <th className="pb-2.5 pr-3 text-right">Value</th> : null}
                  <th className="pb-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFeeds.map((p) => {
                  const bodegaSacks = balanceByBranch.bodega.get(p.id) ?? 0;
                  const panay = balanceByBranch.panay.get(p.id) ?? {
                    whole_sacks: 0,
                    loose_kg: 0,
                  };
                  const bodegaLow = bodegaSacks <= p.low_stock_threshold;
                  const panayLow =
                    panay.whole_sacks <=
                    Math.max(3, Math.floor(p.low_stock_threshold / 2));

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3">
                        <div className="font-medium text-slate-900">{p.name}</div>
                        <div className="text-[11px] text-slate-400">
                          {p.sku} · {p.brand || p.category}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap tabular-nums text-slate-500">
                        {p.kg_per_sack} kg
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap tabular-nums">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-semibold ${
                              bodegaLow ? 'text-rose-600' : 'text-slate-950'
                            }`}
                          >
                            {formatQty(bodegaSacks)} sacks
                          </span>
                          {bodegaLow ? (
                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-600">
                              Reorder
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap tabular-nums">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-800">
                            {formatQty(panay.whole_sacks)} sacks
                          </span>
                          <span className="text-slate-400">
                            · {formatQty(panay.loose_kg)} kg
                          </span>
                          {panayLow ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                              Refill
                            </span>
                          ) : null}
                        </div>
                      </td>
                      {isOwner ? (
                        <td className="py-3.5 pr-3 text-right whitespace-nowrap tabular-nums">
                          <div className="font-medium text-slate-900">
                            {formatPeso(bodegaSacks * (p.cost_per_sack ?? 0))}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {formatPeso(p.cost_per_sack ?? 0)}/sack
                          </div>
                        </td>
                      ) : null}
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setStockInProduct(p)}
                            className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400 hover:text-slate-950"
                          >
                            + Receive
                          </button>
                          <button
                            type="button"
                            onClick={() => openAuditModal(p)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400 hover:text-slate-950"
                            title="Count Sacks or Report Damaged Bag"
                          >
                            <ClipboardCheck className="h-3.5 w-3.5" />
                            Count
                          </button>
                          <button
                            type="button"
                            disabled={bodegaSacks <= 0}
                            onClick={() => setTransferProduct(p)}
                            className="min-h-8 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-35"
                          >
                            Send to Panay
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 2: TRANSFERS */}
      {subTab === 'transfers' ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Bodega → Panay Transfer Log
          </h2>

          {/* Mobile Transfer Cards */}
          <div className="mt-4 space-y-3 md:hidden">
            {snapshot.transfers.map((t) => (
              <div
                key={t.id}
                className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-950">
                      {productMap.get(t.product_id)?.name ?? `#${t.product_id}`}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                      {t.transfer_no}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                      t.status === 'in_transit'
                        ? 'bg-amber-50 text-amber-700'
                        : t.status === 'cancelled'
                          ? 'bg-slate-100 text-slate-500'
                          : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {t.status === 'in_transit'
                      ? 'In Transit'
                      : t.status === 'cancelled'
                        ? 'Cancelled'
                        : 'Received'}
                  </span>
                </div>
                <p className="mt-2 font-semibold tabular-nums text-slate-900">
                  {formatQty(t.sacks_qty)} sacks · {t.created_by_name}
                </p>
                {t.notes ? (
                  <p className="mt-1 text-[11px] text-slate-500">{t.notes}</p>
                ) : null}
                {t.status === 'in_transit' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCancellingTransfer(t);
                      setCancelReason('');
                    }}
                    className="mt-3 min-h-9 w-full rounded-lg border border-rose-200 bg-white font-medium text-rose-600"
                  >
                    Cancel &amp; Return to Bodega
                  </button>
                ) : null}
              </div>
            ))}
          </div>

          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="pb-2.5 pr-3">Transfer</th>
                  <th className="pb-2.5 pr-3">Feed</th>
                  <th className="pb-2.5 pr-3">Qty</th>
                  <th className="pb-2.5 pr-3">Dispatched</th>
                  <th className="pb-2.5 pr-3">Received</th>
                  <th className="pb-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshot.transfers.map((t) => (
                  <tr key={t.id}>
                    <td className="py-3.5 pr-3 whitespace-nowrap font-mono text-slate-700">
                      {t.transfer_no}
                    </td>
                    <td className="py-3.5 pr-3 font-medium text-slate-900">
                      {productMap.get(t.product_id)?.name ?? `#${t.product_id}`}
                      {t.notes ? (
                        <div className="text-[11px] font-normal text-slate-400">
                          {t.notes}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-3.5 pr-3 whitespace-nowrap font-semibold tabular-nums text-slate-900">
                      {formatQty(t.sacks_qty)} sacks
                    </td>
                    <td className="py-3.5 pr-3 text-slate-500">
                      <div>{t.created_by_name}</div>
                      <div className="text-[11px] text-slate-400">
                        {formatDateTime(t.created_at)}
                      </div>
                    </td>
                    <td className="py-3.5 pr-3 text-slate-500">
                      {t.received_by_name ? (
                        <>
                          <div>{t.received_by_name}</div>
                          <div className="text-[11px] text-slate-400">
                            {t.received_at ? formatDateTime(t.received_at) : ''}
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                            t.status === 'in_transit'
                              ? 'bg-amber-50 text-amber-700'
                              : t.status === 'cancelled'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {t.status === 'in_transit'
                            ? 'In Transit'
                            : t.status === 'cancelled'
                              ? 'Cancelled'
                              : 'Received'}
                        </span>
                        {t.status === 'in_transit' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCancellingTransfer(t);
                              setCancelReason('');
                            }}
                            className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 3: LEDGER */}
      {subTab === 'ledger' ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Feeds Audit Ledger
            </h2>
            <button
              type="button"
              onClick={handleExportLedger}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="pb-2.5 pr-3">Date</th>
                  <th className="pb-2.5 pr-3">Branch</th>
                  <th className="pb-2.5 pr-3">Type</th>
                  <th className="pb-2.5 pr-3">Product</th>
                  <th className="pb-2.5 pr-3">Delta</th>
                  <th className="pb-2.5">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {feedMovements.slice(0, 50).map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 pr-3 whitespace-nowrap text-slate-400">
                      {formatDateTime(m.created_at)}
                    </td>
                    <td className="py-3 pr-3">
                      <span className="inline-flex items-center gap-1.5 capitalize text-slate-600">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            m.branch_code === 'bodega'
                              ? 'bg-blue-600'
                              : 'bg-amber-500'
                          }`}
                        />
                        {m.branch_code}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-slate-500">
                      {m.movement_type.replace('_', ' ')}
                    </td>
                    <td className="py-3 pr-3 font-medium text-slate-900">
                      {productMap.get(m.product_id)?.name ?? `#${m.product_id}`}
                    </td>
                    <td className="py-3 pr-3 whitespace-nowrap font-semibold tabular-nums">
                      {m.sacks_delta !== 0 ? (
                        <span
                          className={
                            m.sacks_delta > 0 ? 'text-emerald-700' : 'text-rose-600'
                          }
                        >
                          {m.sacks_delta > 0 ? '+' : ''}
                          {formatQty(m.sacks_delta)} sacks{' '}
                        </span>
                      ) : null}
                      {m.kg_delta !== 0 ? (
                        <span
                          className={
                            m.kg_delta > 0 ? 'text-emerald-700' : 'text-rose-600'
                          }
                        >
                          {m.kg_delta > 0 ? '+' : ''}
                          {formatQty(m.kg_delta)} kg
                        </span>
                      ) : null}
                    </td>
                    <td className="py-3 text-slate-500">
                      <div>{m.actor_name}</div>
                      {m.notes ? (
                        <div className="text-[11px] text-slate-400">{m.notes}</div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* MODAL: STOCK IN */}
      {stockInProduct ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={submitStockIn}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Receive Bodega Delivery
              </h3>
              <button
                type="button"
                onClick={() => setStockInProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3.5 text-sm">
              <div className="rounded-lg border border-slate-100 bg-[#FAFBFD] p-3">
                <p className="font-semibold text-slate-900">
                  {stockInProduct.name}
                </p>
                <p className="text-xs tabular-nums text-slate-500">
                  Current Bodega:{' '}
                  {formatQty(balanceByBranch.bodega.get(stockInProduct.id) ?? 0)}{' '}
                  sacks ({stockInProduct.kg_per_sack} kg/sack)
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Sacks Received
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={stockInQty}
                  onChange={(e) => setStockInQty(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Supplier
                </label>
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g. San Miguel Feeds Depot"
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  DR # / Notes
                </label>
                <input
                  type="text"
                  value={stockInNotes}
                  onChange={(e) => setStockInNotes(e.target.value)}
                  placeholder="Optional delivery note"
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStockInProduct(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Confirm Stock-In'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* MODAL: TRANSFER TO PANAY */}
      {transferProduct ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={submitTransfer}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Transfer: Bodega → Panay
              </h3>
              <button
                type="button"
                onClick={() => setTransferProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3.5 text-sm">
              <div className="rounded-lg border border-slate-100 bg-[#FAFBFD] p-3">
                <p className="font-semibold text-slate-900">
                  {transferProduct.name}
                </p>
                <div className="mt-1 flex justify-between text-xs tabular-nums text-slate-500">
                  <span>
                    Bodega:{' '}
                    <strong className="text-slate-900">
                      {formatQty(balanceByBranch.bodega.get(transferProduct.id) ?? 0)}{' '}
                      sacks
                    </strong>
                  </span>
                  <span>
                    Panay:{' '}
                    <strong className="text-slate-900">
                      {formatQty(
                        balanceByBranch.panay.get(transferProduct.id)?.whole_sacks ?? 0
                      )}{' '}
                      sacks
                    </strong>
                  </span>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Sacks to Transfer
                </label>
                <input
                  type="number"
                  min="1"
                  max={balanceByBranch.bodega.get(transferProduct.id) ?? 1}
                  step="1"
                  required
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={instantReceive}
                  onChange={(e) => setInstantReceive(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-slate-900"
                />
                <span className="text-xs text-slate-600">
                  <strong className="block font-semibold text-slate-900">
                    Instant Receive at Panay
                  </strong>
                  Check if already unloaded; otherwise Panay confirms upon arrival.
                </span>
              </label>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Dispatch Notes
                </label>
                <input
                  type="text"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="e.g. Loaded on multicab"
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferProduct(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Transferring...' : 'Dispatch Transfer'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* MODAL: PHYSICAL CYCLE COUNT & TORN SACK AUDIT */}
      {auditProduct ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={submitAudit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Bodega Stock Audit
                </h3>
                <p className="text-xs text-slate-500">{auditProduct.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAuditProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Close audit modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setAuditMode('cycle_count')}
                className={`min-h-9 rounded-md font-medium transition ${
                  auditMode === 'cycle_count'
                    ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Physical Count
              </button>
              <button
                type="button"
                onClick={() => setAuditMode('damaged_sack')}
                className={`min-h-9 rounded-md font-medium transition ${
                  auditMode === 'damaged_sack'
                    ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Torn / Damaged Sack
              </button>
            </div>

            {(() => {
              const current = balanceByBranch.bodega.get(auditProduct.id) ?? 0;
              const kgPerSack = auditProduct.kg_per_sack ?? 50;
              const countDiff = round2((Number(actualSacks) || 0) - current);
              const expectedKg = Math.max(1, Number(damagedSacks) || 1) * kgPerSack;
              const lossKg = Math.max(
                0,
                round2(expectedKg - Math.max(0, Number(salvagedKg) || 0))
              );
              return (
                <div className="mt-4 space-y-3.5 text-sm">
                  <div className="rounded-lg border border-slate-100 bg-[#FAFBFD] p-3 text-xs tabular-nums">
                    System Bodega Stock:{' '}
                    <strong className="text-slate-950">
                      {formatQty(current)} sacks
                    </strong>{' '}
                    ({kgPerSack} kg/sack)
                  </div>

                  {auditMode === 'cycle_count' ? (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">
                        Actual Physical Sacks Counted
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        required
                        inputMode="numeric"
                        value={actualSacks}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setActualSacks(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                      />
                      <p
                        className={`mt-1 text-[11px] font-medium tabular-nums ${
                          countDiff === 0
                            ? 'text-emerald-700'
                            : countDiff > 0
                              ? 'text-amber-700'
                              : 'text-rose-600'
                        }`}
                      >
                        Variance: {countDiff > 0 ? '+' : ''}
                        {formatQty(countDiff)} sack(s)
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Torn Sacks
                          </label>
                          <input
                            type="number"
                            min="1"
                            max={Math.max(1, current)}
                            step="1"
                            required
                            inputMode="numeric"
                            value={damagedSacks}
                            onChange={(e) => {
                              setDamagedSacks(e.target.value);
                              const n = Math.max(1, Number(e.target.value) || 1);
                              setSalvagedKg(String(Math.max(0, n * kgPerSack - 2)));
                            }}
                            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Salvaged to Panay (kg)
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={expectedKg}
                            step="0.5"
                            required
                            inputMode="decimal"
                            value={salvagedKg}
                            onChange={(e) => setSalvagedKg(e.target.value)}
                            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                          />
                        </div>
                      </div>
                      <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                        Usable feed ({formatQty(Number(salvagedKg) || 0)} kg) will be
                        added to Panay loose bin; shrinkage loss:{' '}
                        <strong>{formatQty(lossKg)} kg</strong>.
                      </p>
                    </>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Audit Notes
                    </label>
                    <input
                      type="text"
                      value={auditNotes}
                      onChange={(e) => setAuditNotes(e.target.value)}
                      placeholder={
                        auditMode === 'cycle_count'
                          ? 'e.g. Weekly Friday stack count'
                          : 'e.g. Forklift snag / rat tear'
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                    />
                  </div>
                </div>
              );
            })()}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuditProduct(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Audit'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* MODAL: CANCEL IN-TRANSIT TRANSFER */}
      {cancellingTransfer ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={submitCancelTransfer}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Cancel In-Transit Transfer?
              </h3>
              <button
                type="button"
                onClick={() => setCancellingTransfer(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-600">
              Transfer <strong className="font-mono">{cancellingTransfer.transfer_no}</strong> (
              <strong>{formatQty(cancellingTransfer.sacks_qty)} sacks</strong> of{' '}
              <strong>
                {productMap.get(cancellingTransfer.product_id)?.name ??
                  `#${cancellingTransfer.product_id}`}
              </strong>
              ) will be cancelled and all sacks will be restored to Bodega inventory.
            </p>
            <div className="mt-3.5">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Reason (optional)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Wrong product loaded / Delivery postponed"
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-rose-500 sm:text-xs"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancellingTransfer(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Keep In Transit
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? 'Cancelling...' : 'Cancel & Return Sacks'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
