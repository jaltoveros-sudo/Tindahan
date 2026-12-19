'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  BookOpen,
  Calculator,
  Minus,
  PackageOpen,
  Plus,
  Scale,
  Search,
  ShoppingBag,
  Smartphone,
  Trash2,
  Truck,
} from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import {
  ConfirmDialog,
  MobileCartBar,
  MobileCartSheet,
  TouchNumpadModal,
} from '@/components/PosPrimitives';
import {
  formatDateTime,
  formatPeso,
  formatQty,
  formatUnitLabel,
  getSmartCashPresets,
  round2,
  round3,
} from '@/lib/format';
import {
  CASHIER_MAX_DISCOUNT_RATIO,
  type CartItem,
  type PaymentMethod,
  type Product,
  type Sale,
  type SaleUnit,
  type StockTransfer,
} from '@/types/pos';

interface PanayFeedsPosProps {
  onSaleComplete: (sale: Sale) => void;
}

type PanaySubTab = 'pos' | 'repack' | 'transfers';

const PANAY_CART_KEY = 'agripos_cart_panay_v1';

export function PanayFeedsPos({ onSaleComplete }: PanayFeedsPosProps) {
  const {
    snapshot,
    user,
    completePosSale,
    openFeedSack,
    receiveFeedTransfer,
    pushToast,
  } = usePos();
  const isOwner = user?.role === 'owner';

  const [subTab, setSubTab] = useState<PanaySubTab>('pos');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const [numpadTarget, setNumpadTarget] = useState<
    { kind: 'kilo'; product: Product } | { kind: 'cash' } | null
  >(null);
  const [confirmTransfer, setConfirmTransfer] = useState<StockTransfer | null>(
    null
  );

  // Checkout state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [customerName, setCustomerName] = useState('');
  const [discount, setDiscount] = useState('0');
  const [tendered, setTendered] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Manual Repack state
  const [repackProductId, setRepackProductId] = useState<number | ''>('');
  const [repackSacks, setRepackSacks] = useState('1');
  const [repackNotes, setRepackNotes] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Hydrate persisted Panay cart so switching tabs never loses an active customer order
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(PANAY_CART_KEY);
      if (saved) setCart(JSON.parse(saved) as CartItem[]);
    } catch {
      // ignore
    } finally {
      setCartHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!cartHydrated) return;
    try {
      window.sessionStorage.setItem(PANAY_CART_KEY, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, cartHydrated]);

  const feedProducts = useMemo(
    () => snapshot.products.filter((p) => p.product_line === 'feeds' && p.is_active),
    [snapshot.products]
  );

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    feedProducts.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [feedProducts]);

  const panayBalanceMap = useMemo(() => {
    const map = new Map<number, { whole_sacks: number; loose_kg: number }>();
    for (const b of snapshot.balances) {
      if (b.branch_code === 'panay') {
        map.set(b.product_id, {
          whole_sacks: b.whole_sacks,
          loose_kg: b.loose_kg,
        });
      }
    }
    return map;
  }, [snapshot.balances]);

  const bodegaBalanceMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const b of snapshot.balances) {
      if (b.branch_code === 'bodega') map.set(b.product_id, b.whole_sacks);
    }
    return map;
  }, [snapshot.balances]);

  const productMap = useMemo(
    () => new Map(snapshot.products.map((p) => [p.id, p])),
    [snapshot.products]
  );

  // Per-product in-cart summary for live card feedback (especially helpful on mobile/tablet)
  const inCartSummaryByProduct = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const item of cart) {
      const list = map.get(item.product_id) ?? [];
      list.push(`${formatQty(item.qty)} ${formatUnitLabel(item.sale_unit, item.qty)}`);
      map.set(item.product_id, list);
    }
    return map;
  }, [cart]);

  const quickPickFeeds = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of snapshot.sales) {
      if (s.branch_code !== 'panay') continue;
      for (const it of s.items) {
        counts.set(it.product_id, (counts.get(it.product_id) ?? 0) + 1);
      }
    }
    return [...feedProducts]
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
      .slice(0, 3);
  }, [feedProducts, snapshot.sales]);

  const pendingTransfers = useMemo(
    () => snapshot.transfers.filter((t) => t.status === 'in_transit'),
    [snapshot.transfers]
  );

  const recentTransfers = useMemo(
    () => snapshot.transfers.slice(0, 20),
    [snapshot.transfers]
  );

  const recentRepackMovements = useMemo(
    () =>
      snapshot.movements
        .filter((m) => m.branch_code === 'panay' && m.movement_type === 'sack_open')
        .slice(0, 15),
    [snapshot.movements]
  );

  const filteredFeeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feedProducts.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q)
      );
    });
  }, [feedProducts, search, category]);

  function getUnitPrice(prod: Product, unit: SaleUnit): number {
    if (unit === 'sack') return prod.sack_price ?? 0;
    if (unit === 'half_sack')
      return prod.half_sack_price ?? round2((prod.sack_price ?? 0) / 2);
    return prod.kilo_price ?? 0;
  }

  function addToCart(prod: Product, unit: SaleUnit, qty: number) {
    if (qty <= 0 || !Number.isFinite(qty)) return;
    const key = `${prod.id}:${unit}`;
    const price = getUnitPrice(prod, unit);

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: round2(next[idx].qty + qty) };
        return next;
      }
      return [
        ...prev,
        {
          key,
          product_id: prod.id,
          product_name: prod.name,
          sku: prod.sku,
          sale_unit: unit,
          qty: round2(qty),
          unit_price: price,
          kg_per_sack: prod.kg_per_sack,
        },
      ];
    });
    setQtyDrafts((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }

  function updateCartQty(key: string, nextQty: number) {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((c) => c.key !== key));
      setQtyDrafts((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      return;
    }
    setCart((prev) =>
      prev.map((c) => (c.key === key ? { ...c, qty: round2(nextQty) } : c))
    );
    setQtyDrafts((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }

  function commitQtyDraft(item: CartItem) {
    const raw = qtyDrafts[item.key];
    if (raw === undefined) return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      const normalized = item.sale_unit === 'kg' ? round2(parsed) : Math.max(1, Math.round(parsed));
      updateCartQty(item.key, normalized);
    } else {
      // Revert to last valid qty rather than deleting the item mid-edit
      setQtyDrafts((prev) => {
        const copy = { ...prev };
        delete copy[item.key];
        return copy;
      });
    }
  }

  const cartStockAnalysis = useMemo(() => {
    const grouped = new Map<
      number,
      { wholeSacksOrdered: number; looseKgOrdered: number }
    >();

    for (const item of cart) {
      const cur = grouped.get(item.product_id) ?? {
        wholeSacksOrdered: 0,
        looseKgOrdered: 0,
      };
      const kgPerSack = item.kg_per_sack ?? 50;
      if (item.sale_unit === 'sack') {
        cur.wholeSacksOrdered = round3(cur.wholeSacksOrdered + item.qty);
      } else if (item.sale_unit === 'half_sack') {
        cur.looseKgOrdered = round3(cur.looseKgOrdered + item.qty * (kgPerSack / 2));
      } else {
        cur.looseKgOrdered = round3(cur.looseKgOrdered + item.qty);
      }
      grouped.set(item.product_id, cur);
    }

    const autoOpens: Array<{
      productName: string;
      sacksToOpen: number;
      kgAdded: number;
      remainingLooseKg: number;
    }> = [];
    const shortages: string[] = [];

    for (const [productId, demand] of grouped.entries()) {
      const prod = productMap.get(productId);
      if (!prod) continue;
      const kgPerSack = prod.kg_per_sack ?? 50;
      const bal = panayBalanceMap.get(productId) ?? { whole_sacks: 0, loose_kg: 0 };

      if (demand.wholeSacksOrdered > bal.whole_sacks) {
        shortages.push(
          `${prod.name}: need ${formatQty(demand.wholeSacksOrdered)} sacks (have ${formatQty(bal.whole_sacks)}).`
        );
        continue;
      }

      const sacksRemainingForOpen = bal.whole_sacks - demand.wholeSacksOrdered;

      if (demand.looseKgOrdered > bal.loose_kg) {
        const deficitKg = round3(demand.looseKgOrdered - bal.loose_kg);
        const sacksNeeded = Math.ceil(deficitKg / kgPerSack);
        if (sacksNeeded > sacksRemainingForOpen) {
          const maxKg = round2(sacksRemainingForOpen * kgPerSack + bal.loose_kg);
          shortages.push(
            `${prod.name}: need ${formatQty(demand.looseKgOrdered)} kg (max ${formatQty(maxKg)} kg).`
          );
        } else {
          const kgAdded = round2(sacksNeeded * kgPerSack);
          const remainingLooseKg = round2(bal.loose_kg + kgAdded - demand.looseKgOrdered);
          autoOpens.push({
            productName: prod.name,
            sacksToOpen: sacksNeeded,
            kgAdded,
            remainingLooseKg,
          });
        }
      }
    }

    return { autoOpens, shortages };
  }, [cart, productMap, panayBalanceMap]);

  const subtotal = useMemo(
    () => round2(cart.reduce((sum, c) => sum + c.qty * c.unit_price, 0)),
    [cart]
  );
  const rawDiscount = Math.max(0, Number(discount) || 0);
  const maxAllowedDiscount = isOwner
    ? subtotal
    : round2(subtotal * CASHIER_MAX_DISCOUNT_RATIO);
  const effectiveDiscount = Math.min(maxAllowedDiscount, round2(rawDiscount));
  const discountExceeded = rawDiscount > maxAllowedDiscount && subtotal > 0;
  const total = Math.max(0, round2(subtotal - effectiveDiscount));

  const parsedTendered =
    paymentMethod === 'credit'
      ? 0
      : paymentMethod === 'gcash'
        ? total
        : Number(tendered) || 0;
  const cashShortBy =
    paymentMethod === 'cash' && total > 0 && parsedTendered < total
      ? round2(total - parsedTendered)
      : 0;
  const changeAmount =
    paymentMethod === 'cash' ? Math.max(0, round2(parsedTendered - total)) : 0;

  const smartCashPresets = useMemo(() => getSmartCashPresets(total), [total]);

  const canSubmit =
    cart.length > 0 &&
    !submitting &&
    cartStockAnalysis.shortages.length === 0 &&
    (paymentMethod !== 'cash' || parsedTendered >= total) &&
    (paymentMethod !== 'credit' || customerName.trim().length > 0);

  async function executeCheckout() {
    if (cart.length === 0 || submitting) return;
    if (cartStockAnalysis.shortages.length > 0) {
      pushToast('error', cartStockAnalysis.shortages[0]);
      return;
    }
    if (paymentMethod === 'credit' && !customerName.trim()) {
      pushToast('error', 'Enter customer name for Credit / Utang sales.');
      return;
    }
    if (paymentMethod === 'cash' && parsedTendered < total) {
      pushToast(
        'error',
        `Cash received is short by ${formatPeso(total - parsedTendered)}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const sale = await completePosSale({
        branch_code: 'panay',
        payment_method: paymentMethod,
        customer_name: customerName,
        discount: effectiveDiscount,
        amount_tendered:
          paymentMethod === 'cash'
            ? parsedTendered
            : paymentMethod === 'gcash'
              ? total
              : 0,
        notes: saleNotes,
        items: cart.map((c) => ({
          product_id: c.product_id,
          sale_unit: c.sale_unit,
          qty: c.qty,
        })),
      });
      setCart([]);
      setQtyDrafts({});
      setCustomerName('');
      setDiscount('0');
      setTendered('');
      setSaleNotes('');
      setMobileCartOpen(false);
      if (sale) onSaleComplete(sale);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setSubmitting(false);
    }
  }

  const checkoutRef = useRef(executeCheckout);
  checkoutRef.current = executeCheckout;

  const modalOpen = numpadTarget !== null || confirmTransfer !== null;

  useEffect(() => {
    if (subTab !== 'pos') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpen) return;
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
        e.preventDefault();
        void checkoutRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [subTab, modalOpen, canSubmit]);

  function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    void executeCheckout();
  }

  async function handleManualRepack(e: React.FormEvent) {
    e.preventDefault();
    if (!repackProductId) {
      pushToast('error', 'Select a feed product to open.');
      return;
    }
    const sacks = parseInt(repackSacks, 10);
    if (!sacks || sacks <= 0) {
      pushToast('error', 'Enter at least 1 whole sack to open.');
      return;
    }
    setSubmitting(true);
    try {
      await openFeedSack(Number(repackProductId), sacks, repackNotes);
      setRepackSacks('1');
      setRepackNotes('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to open sack');
    } finally {
      setSubmitting(false);
    }
  }

  const selectedRepackProd =
    repackProductId !== '' ? productMap.get(Number(repackProductId)) : null;
  const selectedRepackBal =
    repackProductId !== ''
      ? panayBalanceMap.get(Number(repackProductId)) ?? {
          whole_sacks: 0,
          loose_kg: 0,
        }
      : null;

  const cartPanelBody = (
    <form onSubmit={handleCheckout} className="flex flex-col">
      <div className="hidden items-center justify-between border-b border-slate-100 px-5 py-4 xl:flex">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">
            Cart ({cart.length})
          </h2>
        </div>
        {cart.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setCart([]);
              setQtyDrafts({});
            }}
            className="text-xs font-medium text-slate-400 transition hover:text-rose-600"
          >
            Clear
          </button>
        ) : null}
      </div>
      {cart.length > 0 ? (
        <div className="flex justify-end border-b border-slate-100 px-5 py-2 xl:hidden">
          <button
            type="button"
            onClick={() => {
              setCart([]);
              setQtyDrafts({});
            }}
            className="text-xs font-medium text-rose-600"
          >
            Clear Cart
          </button>
        </div>
      ) : null}

      {/* 2-Line Commercial POS Ticket Rows — Never Squishes Product Names */}
      <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto px-5">
        {cart.length === 0 ? (
          <div className="space-y-2 py-10 text-center">
            <p className="text-xs font-semibold text-slate-700">
              No items in order yet
            </p>
            <p className="text-xs leading-relaxed text-slate-400">
              1. Tap a feed on the left (Sack, ½ Sack, or Kilo)
              <br />
              2. Pick Cash, GCash, or Utang
              <br />
              3. Tap Complete Sale to print receipt
            </p>
          </div>
        ) : (
          cart.map((item) => (
            <div key={item.key} className="space-y-2 py-3.5">
              {/* Row 1: Full Product Name + Line Total + Remove */}
              <div className="flex items-start justify-between gap-2">
                <p className="text-[13px] font-semibold leading-snug text-slate-900">
                  {item.product_name}
                </p>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-xs font-semibold tabular-nums text-slate-950">
                    {formatPeso(item.qty * item.unit_price)}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateCartQty(item.key, 0)}
                    className="rounded p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-600"
                    aria-label={`Remove ${item.product_name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Row 2: Unit Rate + Tactile Stepper */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-slate-400">
                  {formatUnitLabel(item.sale_unit, 1)} · {formatPeso(item.unit_price)}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateCartQty(
                        item.key,
                        round2(item.qty - (item.sale_unit === 'kg' ? 0.5 : 1))
                      )
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 active:scale-95"
                    aria-label="Decrease quantity"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="text"
                    inputMode={item.sale_unit === 'kg' ? 'decimal' : 'numeric'}
                    value={qtyDrafts[item.key] ?? String(item.qty)}
                    onChange={(e) =>
                      setQtyDrafts((prev) => ({
                        ...prev,
                        [item.key]: e.target.value,
                      }))
                    }
                    onBlur={() => commitQtyDraft(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitQtyDraft(item);
                      }
                    }}
                    aria-label={`Quantity for ${item.product_name}`}
                    className="h-9 w-14 rounded-lg border border-slate-200 text-center text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateCartQty(
                        item.key,
                        round2(item.qty + (item.sale_unit === 'kg' ? 0.5 : 1))
                      )
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 active:scale-95"
                    aria-label="Increase quantity"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Auto-Open Sack Preview */}
      {cartStockAnalysis.autoOpens.length > 0 ? (
        <div className="mx-5 mt-3 space-y-1 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-[11px] text-amber-950">
          <p className="flex items-center gap-1.5 font-semibold text-amber-800">
            <PackageOpen className="h-3.5 w-3.5 shrink-0" />
            Auto-Open Sack Preview
          </p>
          {cartStockAnalysis.autoOpens.map((ao) => (
            <p key={ao.productName} className="leading-relaxed tabular-nums">
              Will auto-open <strong>{ao.sacksToOpen} sealed sack(s)</strong> of{' '}
              {ao.productName} (+{formatQty(ao.kgAdded)} kg →{' '}
              {formatQty(ao.remainingLooseKg)} kg left open).
            </p>
          ))}
        </div>
      ) : null}

      {cartStockAnalysis.shortages.length > 0 ? (
        <div className="mx-5 mt-3 space-y-1 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11px] font-medium text-rose-800">
          {cartStockAnalysis.shortages.map((msg) => (
            <p key={msg} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{msg}</span>
            </p>
          ))}
        </div>
      ) : null}

      {/* Payment & Totals */}
      <div className="mt-3 space-y-3.5 border-t border-slate-100 bg-[#FAFBFD] p-5">
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between text-slate-500">
            <span>Subtotal</span>
            <span className="font-medium tabular-nums text-slate-800">
              {formatPeso(subtotal)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-slate-500">
            <span>Discount (₱)</span>
            <input
              type="number"
              min="0"
              max={subtotal}
              step="any"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              className="h-9 w-24 rounded-lg border border-slate-200 bg-white px-2 text-right text-base font-medium tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:h-8 sm:text-xs"
            />
          </div>
          {discountExceeded ? (
            <p className="text-right text-[10px] font-medium text-amber-700">
              {isOwner
                ? `Discount capped at subtotal (${formatPeso(subtotal)}).`
                : `Cashier discount capped at 10% (${formatPeso(maxAllowedDiscount)}).`}
            </p>
          ) : null}
          <div className="flex justify-between border-t border-slate-200/70 pt-2.5 text-base font-semibold tabular-nums text-slate-950">
            <span>Total</span>
            <span>{formatPeso(total)}</span>
          </div>
        </div>

        {/* Segmented Payment Selector with Friendly Icons */}
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/60 p-1">
          {(
            [
              ['cash', 'Cash', Banknote],
              ['gcash', 'GCash', Smartphone],
              ['credit', 'Utang', BookOpen],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              onClick={() => setPaymentMethod(m)}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition ${
                paymentMethod === m
                  ? m === 'credit'
                    ? 'bg-rose-600 font-semibold text-white shadow-2xs'
                    : 'bg-white font-semibold text-slate-950 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <input
          type="text"
          value={customerName}
          onChange={(e) => setCustomerName(e.target.value)}
          placeholder={
            paymentMethod === 'credit'
              ? 'Customer name (required for Utang)'
              : 'Customer name (optional)'
          }
          required={paymentMethod === 'credit'}
          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
        />

        {paymentMethod === 'cash' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-600">
                Cash Received
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={tendered}
                  onChange={(e) => setTendered(e.target.value)}
                  placeholder="Enter cash..."
                  className="h-10 w-32 rounded-lg border border-slate-200 bg-white px-3 text-right text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setNumpadTarget({ kind: 'cash' })}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-900"
                  aria-label="Open cash keypad"
                >
                  <Calculator className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {smartCashPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setTendered(String(preset.value))}
                  className="min-h-9 rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] font-medium tabular-nums text-slate-700 hover:border-slate-400 hover:text-slate-950"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {cashShortBy > 0 ? (
              <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs font-semibold tabular-nums text-amber-900">
                <span>Still needed (Kulang)</span>
                <span className="text-sm">{formatPeso(cashShortBy)}</span>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs font-semibold tabular-nums text-emerald-900">
                <span>Change (Sukli)</span>
                <span className="text-base font-bold text-emerald-700">
                  {formatPeso(changeAmount)}
                </span>
              </div>
            )}
          </div>
        ) : null}

        <input
          type="text"
          value={saleNotes}
          onChange={(e) => setSaleNotes(e.target.value)}
          placeholder="Note or GCash ref # (optional)"
          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:h-9 sm:text-xs"
        />

        <button
          type="submit"
          disabled={!canSubmit}
          className={`min-h-12 w-full rounded-xl py-3 text-sm font-bold tabular-nums text-white shadow-xs transition disabled:cursor-not-allowed disabled:opacity-35 ${
            paymentMethod === 'credit'
              ? 'bg-rose-600 hover:bg-rose-700'
              : 'bg-emerald-600 hover:bg-emerald-700'
          }`}
        >
          {submitting
            ? 'Saving sale...'
            : paymentMethod === 'credit'
              ? `Save Utang · ${formatPeso(total)}`
              : `Complete Sale · ${formatPeso(total)}`}
        </button>
        <p className="hidden text-center text-[10px] text-slate-400 xl:block">
          <kbd className="rounded border border-slate-200 bg-white px-1 py-0.5 text-slate-600">/</kbd>{' '}
          Search ·{' '}
          <kbd className="rounded border border-slate-200 bg-white px-1 py-0.5 text-slate-600">Ctrl+Enter</kbd>{' '}
          Pay
        </p>
      </div>
    </form>
  );

  return (
    <div className="space-y-6 pb-24 xl:pb-0">
      {/* Editorial Header */}
      <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
              Panay Feeds Counter
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Tap any feed to sell by sack, half-sack, or per kilo.
          </p>
        </div>

        {/* Non-wrapping Segmented Sub-Nav */}
        <div className="inline-flex max-w-full shrink-0 self-start overflow-x-auto rounded-lg bg-slate-200/70 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`min-h-9 whitespace-nowrap rounded-md px-3.5 font-medium transition ${
              subTab === 'pos'
                ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sell Feeds
          </button>
          <button
            type="button"
            onClick={() => setSubTab('repack')}
            className={`min-h-9 whitespace-nowrap rounded-md px-3.5 font-medium transition ${
              subTab === 'repack'
                ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Open Sack
          </button>
          <button
            type="button"
            onClick={() => setSubTab('transfers')}
            className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 font-medium transition ${
              subTab === 'transfers'
                ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            From Bodega
            {pendingTransfers.length > 0 ? (
              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                {pendingTransfers.length}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* Pending Delivery Notice */}
      {pendingTransfers.length > 0 && subTab !== 'transfers' ? (
        <div className="flex flex-col items-start justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-xs text-slate-700">
            <Truck className="h-4 w-4 shrink-0 text-blue-600" />
            <span>
              <strong className="text-slate-900">
                {pendingTransfers.length} incoming shipment(s)
              </strong>{' '}
              from Bodega awaiting confirmation.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('transfers')}
            className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Review Shipment
          </button>
        </div>
      ) : null}

      {/* SUB-TAB 1: POS COUNTER */}
      {subTab === 'pos' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-8">
            {/* Popular Quick-Tap Chips */}
            {quickPickFeeds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  Popular:
                </span>
                {quickPickFeeds.map((p) => {
                  const bal = panayBalanceMap.get(p.id) ?? {
                    whole_sacks: 0,
                    loose_kg: 0,
                  };
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={bal.whole_sacks < 1}
                      onClick={() => addToCart(p, 'sack', 1)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-900 hover:text-slate-950 disabled:opacity-40"
                    >
                      <span>{p.name}</span>
                      <span className="text-[11px] tabular-nums text-slate-400">
                        +1 sack
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Dedicated Search Row + Clean Category Row (Never Squishes Search!) */}
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const code = search.trim().toLowerCase();
                      if (!code) return;
                      const exact = feedProducts.find(
                        (p) => p.sku.toLowerCase() === code
                      );
                      if (exact) {
                        e.preventDefault();
                        const bal = panayBalanceMap.get(exact.id) ?? {
                          whole_sacks: 0,
                          loose_kg: 0,
                        };
                        if (bal.whole_sacks >= 1) {
                          addToCart(exact, 'sack', 1);
                          pushToast('info', `Scanned ${exact.sku} (+1 sack)`);
                        } else if (bal.loose_kg >= 1) {
                          addToCart(exact, 'kg', 1);
                          pushToast('info', `Scanned ${exact.sku} (+1 kg)`);
                        } else {
                          pushToast('error', `${exact.name} is out of stock at Panay.`);
                        }
                        setSearch('');
                      }
                    }
                  }}
                  placeholder="Search or scan feed SKU / barcode... (/)"
                  className="h-10 w-full rounded-xl border border-slate-200/80 bg-white pr-4 pl-10 text-base text-slate-900 outline-none focus:border-slate-400 sm:text-sm"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-9 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition ${
                      category === cat
                        ? 'bg-slate-900 font-semibold text-white'
                        : 'border border-slate-200/80 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Feed Cards */}
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredFeeds.map((prod) => {
                const bal = panayBalanceMap.get(prod.id) ?? {
                  whole_sacks: 0,
                  loose_kg: 0,
                };
                const bodegaSacks = bodegaBalanceMap.get(prod.id) ?? 0;
                const kgPerSack = prod.kg_per_sack ?? 50;
                const totalKgAvail = round2(bal.whole_sacks * kgPerSack + bal.loose_kg);
                const isLow = bal.whole_sacks <= prod.low_stock_threshold;
                const inCartTags = inCartSummaryByProduct.get(prod.id);

                return (
                  <div
                    key={prod.id}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-4 transition ${
                      inCartTags
                        ? 'border-slate-900/30 ring-1 ring-slate-900/10'
                        : 'border-slate-200/80 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold leading-snug text-slate-950">
                            {prod.name}
                          </h3>
                          <p className="mt-0.5 text-xs tabular-nums text-slate-400">
                            {prod.brand || prod.category} · {kgPerSack} kg sack ·{' '}
                            {formatPeso(prod.kilo_price ?? 0)}/kg
                          </p>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <p
                            className={`text-xs font-semibold ${
                              isLow ? 'text-rose-600' : 'text-slate-900'
                            }`}
                          >
                            {formatQty(bal.whole_sacks)} sacks
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {formatQty(bal.loose_kg)} kg open
                            {bodegaSacks > 0
                              ? ` · Bod ${formatQty(bodegaSacks)}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      {inCartTags ? (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                          In cart: {inCartTags.join(' · ')}
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-4 space-y-2 border-t border-slate-100 pt-3.5">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={bal.whole_sacks < 1}
                          onClick={() => addToCart(prod, 'sack', 1)}
                          className="flex min-h-11 items-center justify-between rounded-lg border border-slate-200 bg-white px-3 text-xs transition hover:border-slate-900 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-35"
                        >
                          <span className="font-medium text-slate-600">Sack</span>
                          <span className="font-semibold tabular-nums text-slate-950">
                            {formatPeso(prod.sack_price ?? 0)}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={totalKgAvail < kgPerSack / 2}
                          onClick={() => addToCart(prod, 'half_sack', 1)}
                          className="flex min-h-11 items-center justify-between rounded-lg border border-slate-200 bg-white px-3 text-xs transition hover:border-slate-900 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-35"
                        >
                          <span className="font-medium text-slate-600">½ Sack</span>
                          <span className="font-semibold tabular-nums text-slate-950">
                            {formatPeso(
                              prod.half_sack_price ?? (prod.sack_price ?? 0) / 2
                            )}
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5">
                        {[1, 2, 5].map((kg) => (
                          <button
                            key={kg}
                            type="button"
                            disabled={totalKgAvail < kg}
                            onClick={() => addToCart(prod, 'kg', kg)}
                            className="min-h-10 rounded-lg border border-slate-200/90 bg-[#FAFBFD] text-xs font-medium tabular-nums text-slate-700 transition hover:border-slate-400 hover:bg-white hover:text-slate-950 active:scale-[0.98] disabled:opacity-35"
                          >
                            +{kg}kg
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={totalKgAvail <= 0}
                          onClick={() =>
                            setNumpadTarget({ kind: 'kilo', product: prod })
                          }
                          className="flex min-h-10 items-center justify-center gap-1 rounded-lg bg-slate-900 px-2 text-xs font-medium text-white transition hover:bg-slate-800 active:scale-[0.98] disabled:opacity-35"
                          title={`Weigh custom kg (${formatPeso(prod.kilo_price ?? 0)}/kg)`}
                        >
                          <Scale className="h-3.5 w-3.5" />
                          <span>kg</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="hidden h-fit overflow-hidden rounded-xl border border-slate-200/80 bg-white xl:sticky xl:top-6 xl:col-span-4 xl:block">
            {cartPanelBody}
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 2: SACK-TO-KILO REPACK */}
      {subTab === 'repack' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleManualRepack}
            className="space-y-4 rounded-xl border border-slate-200/80 bg-white p-5 lg:col-span-5"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Open Sealed Sack for Repacking
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Convert unopened Panay sacks into loose kilos for repacked retail sales.
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600">
                Feed Product
              </label>
              <select
                value={repackProductId}
                onChange={(e) =>
                  setRepackProductId(e.target.value ? Number(e.target.value) : '')
                }
                required
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
              >
                <option value="">Select feed in Panay...</option>
                {feedProducts.map((p) => {
                  const bal = panayBalanceMap.get(p.id);
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.kg_per_sack}kg) — {bal?.whole_sacks ?? 0} sealed,{' '}
                      {bal?.loose_kg ?? 0}kg open
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600">
                Sacks to Open
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={repackSacks}
                onChange={(e) => setRepackSacks(e.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
              />
            </div>

            {selectedRepackProd && selectedRepackBal ? (
              <div className="rounded-lg border border-slate-200 bg-[#FAFBFD] p-3.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">Sealed Sacks</span>
                  <span className="font-semibold text-slate-900">
                    {selectedRepackBal.whole_sacks} →{' '}
                    {Math.max(
                      0,
                      selectedRepackBal.whole_sacks - (parseInt(repackSacks, 10) || 0)
                    )}
                  </span>
                </div>
                <div className="mt-1.5 flex justify-between">
                  <span className="text-slate-500">Open Bin (kg)</span>
                  <span className="font-semibold text-emerald-700">
                    {selectedRepackBal.loose_kg} →{' '}
                    {round2(
                      selectedRepackBal.loose_kg +
                        (parseInt(repackSacks, 10) || 0) *
                          (selectedRepackProd.kg_per_sack ?? 50)
                    )}{' '}
                    kg
                  </span>
                </div>
              </div>
            ) : null}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600">
                Notes (optional)
              </label>
              <input
                type="text"
                value={repackNotes}
                onChange={(e) => setRepackNotes(e.target.value)}
                placeholder="e.g. Pre-packed 50 × 1kg bags"
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !repackProductId}
              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Convert Sack(s) to Kilos
            </button>
          </form>

          <div className="rounded-xl border border-slate-200/80 bg-white p-5 lg:col-span-7">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Conversions
            </h3>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                    <th className="pb-2.5 pr-3">Time</th>
                    <th className="pb-2.5 pr-3">Feed</th>
                    <th className="pb-2.5 pr-3">Conversion</th>
                    <th className="pb-2.5">Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentRepackMovements.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        No sack conversions logged yet.
                      </td>
                    </tr>
                  ) : (
                    recentRepackMovements.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 pr-3 whitespace-nowrap text-slate-400">
                          {formatDateTime(m.created_at)}
                        </td>
                        <td className="py-3 pr-3 font-medium text-slate-900">
                          {productMap.get(m.product_id)?.name ?? `#${m.product_id}`}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap tabular-nums">
                          <span className="text-rose-600">{m.sacks_delta} sack</span> →{' '}
                          <span className="font-semibold text-emerald-700">
                            +{formatQty(m.kg_delta)} kg
                          </span>
                        </td>
                        <td className="py-3 text-slate-500">
                          <div>{m.actor_name}</div>
                          {m.notes ? (
                            <div className="text-[11px] text-slate-400">{m.notes}</div>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 3: INCOMING BODEGA TRANSFERS (Mobile Cards + Desktop Table) */}
      {subTab === 'transfers' ? (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Incoming Bodega Shipments
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Confirm physical arrival to credit sealed sacks into Panay counter stock.
          </p>

          {/* Mobile Card List */}
          <div className="mt-4 space-y-3 md:hidden">
            {recentTransfers.map((trf) => {
              const prod = productMap.get(trf.product_id);
              return (
                <div
                  key={trf.id}
                  className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {prod?.name ?? `#${trf.product_id}`}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {trf.transfer_no}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        trf.status === 'in_transit'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {trf.status === 'in_transit' ? 'In Transit' : 'Received'}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-slate-600">
                    <span className="font-semibold tabular-nums text-slate-950">
                      {formatQty(trf.sacks_qty)} sacks
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {formatDateTime(trf.created_at)}
                    </span>
                  </div>
                  {trf.notes ? (
                    <p className="mt-1.5 text-[11px] text-slate-500">{trf.notes}</p>
                  ) : null}
                  {trf.status === 'in_transit' ? (
                    <button
                      type="button"
                      onClick={() => setConfirmTransfer(trf)}
                      className="mt-3 min-h-10 w-full rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Confirm Received
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="pb-2.5 pr-3">Transfer</th>
                  <th className="pb-2.5 pr-3">Feed</th>
                  <th className="pb-2.5 pr-3">Qty</th>
                  <th className="pb-2.5 pr-3">Dispatched By</th>
                  <th className="pb-2.5 pr-3">Status</th>
                  <th className="pb-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentTransfers.map((trf) => {
                  const prod = productMap.get(trf.product_id);
                  return (
                    <tr key={trf.id}>
                      <td className="py-3.5 pr-3 whitespace-nowrap font-mono text-slate-700">
                        {trf.transfer_no}
                        <div className="font-sans text-[11px] text-slate-400">
                          {formatDateTime(trf.created_at)}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 font-medium text-slate-900">
                        {prod?.name ?? `#${trf.product_id}`}
                        {trf.notes ? (
                          <div className="text-[11px] font-normal text-slate-400">
                            {trf.notes}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap font-semibold tabular-nums text-slate-900">
                        {formatQty(trf.sacks_qty)} sacks
                      </td>
                      <td className="py-3.5 pr-3 text-slate-500">
                        {trf.created_by_name}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                            trf.status === 'in_transit'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {trf.status === 'in_transit' ? 'In Transit' : 'Received'}
                        </span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        {trf.status === 'in_transit' ? (
                          <button
                            type="button"
                            onClick={() => setConfirmTransfer(trf)}
                            className="min-h-9 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            Confirm Received
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {trf.received_by_name}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {subTab === 'pos' ? (
        <>
          <MobileCartBar
            itemCount={cart.length}
            total={total}
            accent="amber"
            onOpen={() => setMobileCartOpen(true)}
          />
          <MobileCartSheet
            open={mobileCartOpen}
            title={`Panay Cart (${cart.length})`}
            onClose={() => setMobileCartOpen(false)}
          >
            {cartPanelBody}
          </MobileCartSheet>
        </>
      ) : null}

      <TouchNumpadModal
        open={numpadTarget !== null}
        title={
          numpadTarget?.kind === 'kilo'
            ? numpadTarget.product.name
            : 'Cash Received (₱)'
        }
        subtitle={
          numpadTarget?.kind === 'kilo'
            ? `${formatPeso(numpadTarget.product.kilo_price ?? 0)} per kg`
            : `Total Due: ${formatPeso(total)}`
        }
        unitLabel={numpadTarget?.kind === 'kilo' ? 'kg' : 'PHP'}
        initialValue={numpadTarget?.kind === 'cash' ? tendered : ''}
        presets={
          numpadTarget?.kind === 'kilo'
            ? [
                { label: '0.5 kg', value: 0.5 },
                { label: '1 kg', value: 1 },
                { label: '2.5 kg', value: 2.5 },
                { label: '5 kg', value: 5 },
                { label: '10 kg', value: 10 },
              ]
            : smartCashPresets
        }
        confirmLabel={numpadTarget?.kind === 'kilo' ? 'Add to Cart' : 'Set Cash'}
        onConfirm={(val) => {
          if (numpadTarget?.kind === 'kilo') {
            addToCart(numpadTarget.product, 'kg', val);
          } else if (numpadTarget?.kind === 'cash') {
            setTendered(String(val));
          }
        }}
        onClose={() => setNumpadTarget(null)}
      />

      <ConfirmDialog
        open={confirmTransfer !== null}
        title="Confirm Physical Delivery?"
        description={
          confirmTransfer
            ? `Confirm ${formatQty(confirmTransfer.sacks_qty)} sealed sack(s) of ${
                productMap.get(confirmTransfer.product_id)?.name ?? 'feeds'
              } (${confirmTransfer.transfer_no}) physically arrived at Panay.`
            : ''
        }
        confirmLabel="Confirm & Add Stock"
        onConfirm={async () => {
          if (!confirmTransfer) return;
          const id = confirmTransfer.id;
          setConfirmTransfer(null);
          await receiveFeedTransfer(id);
        }}
        onCancel={() => setConfirmTransfer(null)}
      />
    </div>
  );
}
