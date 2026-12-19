'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BookOpen,
  Calculator,
  Minus,
  Plus,
  Scale,
  Search,
  ShoppingBag,
  Smartphone,
  Trash2,
  X,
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
} from '@/lib/format';
import {
  CASHIER_MAX_DISCOUNT_RATIO,
  type CartItem,
  type PaymentMethod,
  type Product,
  type Sale,
} from '@/types/pos';

interface PonteVegetablesPosProps {
  onSaleComplete: (sale: Sale) => void;
}

type PonteSubTab = 'pos' | 'stock';

const PONTE_CART_KEY = 'agripos_cart_ponte_v1';

export function PonteVegetablesPos({ onSaleComplete }: PonteVegetablesPosProps) {
  const {
    snapshot,
    user,
    completePosSale,
    adjustPonteStock,
    updatePontePrice,
    pushToast,
  } = usePos();
  const isOwner = user?.role === 'owner';

  const [subTab, setSubTab] = useState<PonteSubTab>('pos');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const [numpadTarget, setNumpadTarget] = useState<
    { kind: 'weigh'; product: Product } | { kind: 'cash' } | null
  >(null);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [customerName, setCustomerName] = useState('');
  const [discount, setDiscount] = useState('0');
  const [tendered, setTendered] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [stockModal, setStockModal] = useState<{
    product: Product;
    mode: 'supplier_in' | 'spoilage';
  } | null>(null);
  const [stockQty, setStockQty] = useState('10');
  const [stockNotes, setStockNotes] = useState('');
  const [pendingSpoilageConfirm, setPendingSpoilageConfirm] = useState(false);

  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(PONTE_CART_KEY);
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
      window.sessionStorage.setItem(PONTE_CART_KEY, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, cartHydrated]);

  const vegProducts = useMemo(
    () => snapshot.products.filter((p) => p.product_line === 'vegetables' && p.is_active),
    [snapshot.products]
  );

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    vegProducts.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [vegProducts]);

  const ponteStockMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const b of snapshot.balances) {
      if (b.branch_code === 'ponte') map.set(b.product_id, b.unit_qty);
    }
    return map;
  }, [snapshot.balances]);

  const productMap = useMemo(
    () => new Map(snapshot.products.map((p) => [p.id, p])),
    [snapshot.products]
  );

  const inBasketByProduct = useMemo(() => {
    const map = new Map<number, string>();
    for (const item of cart) {
      map.set(
        item.product_id,
        `${formatQty(item.qty)} ${formatUnitLabel(item.sale_unit, item.qty)}`
      );
    }
    return map;
  }, [cart]);

  const quickPickVeg = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of snapshot.sales) {
      if (s.branch_code !== 'ponte') continue;
      for (const it of s.items) {
        counts.set(it.product_id, (counts.get(it.product_id) ?? 0) + 1);
      }
    }
    return [...vegProducts]
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
      .slice(0, 3);
  }, [vegProducts, snapshot.sales]);

  const recentPonteMovements = useMemo(
    () =>
      snapshot.movements
        .filter((m) => m.branch_code === 'ponte' && m.movement_type !== 'sale')
        .slice(0, 15),
    [snapshot.movements]
  );

  const filteredVeg = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vegProducts.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [vegProducts, search, category]);

  function addToCart(prod: Product, qty: number) {
    if (qty <= 0 || !Number.isFinite(qty) || !prod.veg_unit) return;
    const key = `${prod.id}:${prod.veg_unit}`;
    const price = prod.unit_price ?? 0;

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
          sale_unit: prod.veg_unit!,
          qty: round2(qty),
          unit_price: price,
          kg_per_sack: null,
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
      const normalized =
        item.sale_unit === 'kg' ? round2(parsed) : Math.max(1, Math.round(parsed));
      updateCartQty(item.key, normalized);
    } else {
      setQtyDrafts((prev) => {
        const copy = { ...prev };
        delete copy[item.key];
        return copy;
      });
    }
  }

  const shortages = useMemo(() => {
    const msgs: string[] = [];
    for (const item of cart) {
      const avail = ponteStockMap.get(item.product_id) ?? 0;
      if (item.qty > avail) {
        msgs.push(
          `${item.product_name}: need ${formatQty(item.qty)} ${item.sale_unit} (${formatQty(avail)} left).`
        );
      }
    }
    return msgs;
  }, [cart, ponteStockMap]);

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
    shortages.length === 0 &&
    (paymentMethod !== 'cash' || parsedTendered >= total) &&
    (paymentMethod !== 'credit' || customerName.trim().length > 0);

  async function executeCheckout() {
    if (cart.length === 0 || submitting) return;
    if (shortages.length > 0) {
      pushToast('error', shortages[0]);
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
        branch_code: 'ponte',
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

  const modalOpen =
    numpadTarget !== null || stockModal !== null || pendingSpoilageConfirm;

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

  async function commitStockModal() {
    if (!stockModal) return;
    const rawQty = Number(stockQty);
    if (!rawQty || rawQty <= 0) {
      pushToast('error', 'Enter a positive quantity.');
      return;
    }
    const delta = stockModal.mode === 'spoilage' ? -rawQty : rawQty;
    setSubmitting(true);
    try {
      await adjustPonteStock(
        stockModal.product.id,
        stockModal.mode,
        delta,
        stockNotes
      );
      setPendingSpoilageConfirm(false);
      setStockModal(null);
      setStockQty('10');
      setStockNotes('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Stock update failed');
    } finally {
      setSubmitting(false);
    }
  }

  function handleStockModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stockModal) return;
    if (stockModal.mode === 'spoilage') {
      setPendingSpoilageConfirm(true);
      return;
    }
    void commitStockModal();
  }

  async function handleSaveDailyPrice(prod: Product) {
    const raw = priceDrafts[prod.id];
    const nextPrice = Number(raw);
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      pushToast('error', 'Enter a valid price greater than 0.');
      return;
    }
    try {
      await updatePontePrice(prod.id, nextPrice, 'Morning market price update');
      setPriceDrafts((prev) => {
        const copy = { ...prev };
        delete copy[prod.id];
        return copy;
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Price update failed');
    }
  }

  async function handleAfternoonMarkdown(prod: Product) {
    const current = prod.unit_price ?? 0;
    if (current <= 1) return;
    const discounted = Math.max(1, Math.round(current * 0.8));
    try {
      await updatePontePrice(prod.id, discounted, 'Afternoon clearance (-20%)');
      setPriceDrafts((prev) => {
        if (!(prod.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[prod.id];
        return copy;
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Markdown failed');
    }
  }

  const cartPanelBody = (
    <form onSubmit={handleCheckout} className="flex flex-col">
      <div className="hidden items-center justify-between border-b border-slate-100 px-5 py-4 xl:flex">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">
            Basket ({cart.length})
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
            Clear Basket
          </button>
        </div>
      ) : null}

      {/* 2-Line POS Ticket Rows */}
      <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto px-5">
        {cart.length === 0 ? (
          <div className="space-y-2 py-10 text-center">
            <p className="text-xs font-semibold text-slate-700">
              Basket is empty
            </p>
            <p className="text-xs leading-relaxed text-slate-400">
              1. Tap any vegetable on the left
              <br />
              2. Pick Cash, GCash, or Utang
              <br />
              3. Tap Complete Sale to print receipt
            </p>
          </div>
        ) : (
          cart.map((item) => (
            <div key={item.key} className="space-y-2 py-3.5">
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

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-slate-400">
                  {formatPeso(item.unit_price)}/{item.sale_unit}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateCartQty(
                        item.key,
                        round2(item.qty - (item.sale_unit === 'kg' ? 0.25 : 1))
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
                        round2(item.qty + (item.sale_unit === 'kg' ? 0.25 : 1))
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

      {shortages.length > 0 ? (
        <div className="mx-5 mt-3 space-y-1 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11px] font-medium text-rose-800">
          {shortages.map((msg) => (
            <p key={msg} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{msg}</span>
            </p>
          ))}
        </div>
      ) : null}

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
              ? 'Buyer name (required for Utang)'
              : 'Buyer name (optional)'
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
          placeholder="Receipt note (optional)"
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
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
              Ponte Vegetables Counter
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Tap any vegetable to weigh, sell, or update today&apos;s prices.
          </p>
        </div>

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
            Sell Veggies
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stock')}
            className={`min-h-9 whitespace-nowrap rounded-md px-3.5 font-medium transition ${
              subTab === 'stock'
                ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Prices &amp; Stock
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: POS */}
      {subTab === 'pos' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-8">
            {quickPickVeg.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  Popular:
                </span>
                {quickPickVeg.map((p) => {
                  const avail = ponteStockMap.get(p.id) ?? 0;
                  const unit = p.veg_unit ?? 'kg';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={avail < 1}
                      onClick={() => addToCart(p, 1)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-900 hover:text-slate-950 disabled:opacity-40"
                    >
                      <span>{p.name}</span>
                      <span className="text-[11px] tabular-nums text-slate-400">
                        +1 {unit}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Dedicated Search Row + Clean Category Row */}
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
                      const exact = vegProducts.find(
                        (p) => p.sku.toLowerCase() === code
                      );
                      if (exact) {
                        e.preventDefault();
                        const avail = ponteStockMap.get(exact.id) ?? 0;
                        if (avail >= 1) {
                          addToCart(exact, 1);
                          pushToast(
                            'info',
                            `Scanned ${exact.sku} (+1 ${exact.veg_unit ?? 'unit'})`
                          );
                        } else {
                          pushToast('error', `${exact.name} is out of stock.`);
                        }
                        setSearch('');
                      }
                    }
                  }}
                  placeholder="Search vegetables or scan SKU... (/)"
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

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {filteredVeg.map((prod) => {
                const avail = ponteStockMap.get(prod.id) ?? 0;
                const unit = prod.veg_unit ?? 'kg';
                const isLow = avail <= prod.low_stock_threshold;
                const presets = unit === 'kg' ? [0.25, 0.5, 1] : [1, 2, 3];
                const inBasket = inBasketByProduct.get(prod.id);

                return (
                  <div
                    key={prod.id}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-4 transition ${
                      inBasket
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
                          <p className="mt-0.5 text-xs text-slate-400">
                            {prod.category} ·{' '}
                            <span
                              className={`tabular-nums ${
                                isLow ? 'font-medium text-rose-600' : ''
                              }`}
                            >
                              {formatQty(avail)} {formatUnitLabel(unit, avail)} left
                            </span>
                          </p>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <p className="text-sm font-semibold text-slate-950">
                            {formatPeso(prod.unit_price ?? 0)}
                          </p>
                          <p className="text-[11px] text-slate-400">per {unit}</p>
                        </div>
                      </div>
                      {inBasket ? (
                        <div className="mt-2 inline-flex items-center rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                          In basket: {inBasket}
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-4 grid grid-cols-4 gap-1.5 border-t border-slate-100 pt-3.5">
                      {presets.map((qty) => (
                        <button
                          key={qty}
                          type="button"
                          disabled={avail < qty}
                          onClick={() => addToCart(prod, qty)}
                          className="min-h-10 rounded-lg border border-slate-200/90 bg-[#FAFBFD] text-xs font-medium tabular-nums text-slate-700 transition hover:border-slate-400 hover:bg-white hover:text-slate-950 active:scale-[0.98] disabled:opacity-35"
                        >
                          +{qty}
                          {unit === 'kg' ? 'kg' : ''}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={avail <= 0}
                        onClick={() =>
                          setNumpadTarget({ kind: 'weigh', product: prod })
                        }
                        className="flex min-h-10 items-center justify-center gap-1 rounded-lg bg-slate-900 px-2 text-xs font-medium text-white transition hover:bg-slate-800 active:scale-[0.98] disabled:opacity-35"
                      >
                        <Scale className="h-3.5 w-3.5" />
                        <span>{unit === 'kg' ? 'Weigh' : 'Qty'}</span>
                      </button>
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

      {/* SUB-TAB 2: DAILY PRICES & STOCK (Mobile Cards + Desktop Table) */}
      {subTab === 'stock' ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Morning Prices, Restocks &amp; Spoilage
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Update selling prices inline or log fresh deliveries and spoiled produce.
            </p>

            {/* Mobile Card List */}
            <div className="mt-4 space-y-3 md:hidden">
              {vegProducts.map((p) => {
                const avail = ponteStockMap.get(p.id) ?? 0;
                const draft = priceDrafts[p.id];
                const changed =
                  draft !== undefined && Number(draft) !== (p.unit_price ?? 0);
                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">{p.name}</p>
                        <p className="text-[11px] text-slate-400">
                          {p.category} · {p.veg_unit}
                        </p>
                      </div>
                      <span className="font-semibold tabular-nums text-slate-950">
                        {formatQty(avail)} {p.veg_unit}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="text-slate-500">Daily Price (₱)</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={draft ?? String(p.unit_price ?? 0)}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="h-9 w-24 rounded-lg border border-slate-200 px-2.5 text-right text-base font-semibold tabular-nums text-slate-900 sm:text-xs"
                        />
                        {changed ? (
                          <button
                            type="button"
                            onClick={() => handleSaveDailyPrice(p)}
                            className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white"
                          >
                            Save
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setStockModal({ product: p, mode: 'supplier_in' });
                          setStockQty('15');
                        }}
                        className="min-h-10 rounded-lg border border-slate-200 bg-white font-medium text-slate-800"
                      >
                        + Restock
                      </button>
                      <button
                        type="button"
                        disabled={avail <= 0}
                        onClick={() => void handleAfternoonMarkdown(p)}
                        className="min-h-10 rounded-lg border border-amber-200 bg-amber-50/70 font-medium text-amber-800 disabled:opacity-40"
                      >
                        -20% Sale
                      </button>
                      <button
                        type="button"
                        disabled={avail <= 0}
                        onClick={() => {
                          setStockModal({ product: p, mode: 'spoilage' });
                          setStockQty('1');
                        }}
                        className="min-h-10 rounded-lg border border-slate-200 bg-white font-medium text-rose-600 disabled:opacity-40"
                      >
                        Spoilage
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="mt-4 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                    <th className="pb-2.5 pr-3">Vegetable</th>
                    <th className="pb-2.5 pr-3">Stock</th>
                    <th className="pb-2.5 pr-3">Daily Price (₱)</th>
                    <th className="pb-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vegProducts.map((p) => {
                    const avail = ponteStockMap.get(p.id) ?? 0;
                    const draft = priceDrafts[p.id];
                    const changed =
                      draft !== undefined && Number(draft) !== (p.unit_price ?? 0);

                    return (
                      <tr key={p.id}>
                        <td className="py-3.5 pr-3">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          <div className="text-[11px] text-slate-400">
                            {p.category} · {p.veg_unit}
                          </div>
                        </td>
                        <td className="py-3.5 pr-3 whitespace-nowrap font-semibold tabular-nums text-slate-900">
                          {formatQty(avail)} {p.veg_unit}
                        </td>
                        <td className="py-3.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={draft ?? String(p.unit_price ?? 0)}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value,
                                }))
                              }
                              className="h-9 w-24 rounded-lg border border-slate-200 px-2.5 font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900"
                            />
                            {changed ? (
                              <button
                                type="button"
                                onClick={() => handleSaveDailyPrice(p)}
                                className="h-9 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white hover:bg-slate-800"
                              >
                                Save
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setStockModal({ product: p, mode: 'supplier_in' });
                                setStockQty('15');
                              }}
                              className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:border-slate-400 hover:text-slate-950"
                            >
                              + Restock
                            </button>
                            <button
                              type="button"
                              disabled={avail <= 0}
                              onClick={() => void handleAfternoonMarkdown(p)}
                              className="min-h-9 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                              title="Apply 20% afternoon clearance markdown"
                            >
                              -20% Clearance
                            </button>
                            <button
                              type="button"
                              disabled={avail <= 0}
                              onClick={() => {
                                setStockModal({ product: p, mode: 'spoilage' });
                                setStockQty('1');
                              }}
                              className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-rose-600 hover:border-rose-300 hover:bg-rose-50 disabled:opacity-40"
                            >
                              Spoilage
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

          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Produce Movements
            </h3>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                    <th className="pb-2.5 pr-3">Time</th>
                    <th className="pb-2.5 pr-3">Vegetable</th>
                    <th className="pb-2.5 pr-3">Type</th>
                    <th className="pb-2.5 pr-3">Delta</th>
                    <th className="pb-2.5">Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentPonteMovements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 pr-3 whitespace-nowrap text-slate-400">
                        {formatDateTime(m.created_at)}
                      </td>
                      <td className="py-3 pr-3 font-medium text-slate-900">
                        {productMap.get(m.product_id)?.name ?? `#${m.product_id}`}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            m.movement_type === 'spoilage'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {m.movement_type.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap font-semibold tabular-nums">
                        <span
                          className={
                            m.unit_delta >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }
                        >
                          {m.unit_delta >= 0 ? '+' : ''}
                          {formatQty(m.unit_delta)}{' '}
                          {productMap.get(m.product_id)?.veg_unit ?? ''}
                        </span>
                      </td>
                      <td className="py-3 text-slate-500">
                        {m.actor_name}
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
        </div>
      ) : null}

      {subTab === 'pos' ? (
        <>
          <MobileCartBar
            itemCount={cart.length}
            total={total}
            accent="emerald"
            onOpen={() => setMobileCartOpen(true)}
          />
          <MobileCartSheet
            open={mobileCartOpen}
            title={`Ponte Basket (${cart.length})`}
            onClose={() => setMobileCartOpen(false)}
          >
            {cartPanelBody}
          </MobileCartSheet>
        </>
      ) : null}

      <TouchNumpadModal
        open={numpadTarget !== null}
        title={
          numpadTarget?.kind === 'weigh'
            ? numpadTarget.product.name
            : 'Cash Received (₱)'
        }
        subtitle={
          numpadTarget?.kind === 'weigh'
            ? `${formatPeso(numpadTarget.product.unit_price ?? 0)} per ${numpadTarget.product.veg_unit}`
            : `Total Due: ${formatPeso(total)}`
        }
        unitLabel={
          numpadTarget?.kind === 'weigh'
            ? (numpadTarget.product.veg_unit ?? 'kg')
            : 'PHP'
        }
        allowDecimal={
          numpadTarget?.kind === 'weigh'
            ? numpadTarget.product.veg_unit === 'kg'
            : true
        }
        initialValue={numpadTarget?.kind === 'cash' ? tendered : ''}
        presets={
          numpadTarget?.kind === 'weigh'
            ? numpadTarget.product.veg_unit === 'kg'
              ? [
                  { label: '0.25kg', value: 0.25 },
                  { label: '0.5kg', value: 0.5 },
                  { label: '0.75kg', value: 0.75 },
                  { label: '1.5kg', value: 1.5 },
                  { label: '2kg', value: 2 },
                ]
              : [
                  { label: '1', value: 1 },
                  { label: '2', value: 2 },
                  { label: '3', value: 3 },
                  { label: '5', value: 5 },
                  { label: '10', value: 10 },
                ]
            : smartCashPresets
        }
        confirmLabel={numpadTarget?.kind === 'weigh' ? 'Add to Basket' : 'Set Cash'}
        onConfirm={(val) => {
          if (numpadTarget?.kind === 'weigh') {
            addToCart(numpadTarget.product, val);
          } else if (numpadTarget?.kind === 'cash') {
            setTendered(String(val));
          }
        }}
        onClose={() => setNumpadTarget(null)}
      />

      {stockModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleStockModalSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {stockModal.mode === 'spoilage'
                  ? 'Log Spoilage / Shrinkage'
                  : 'Restock Fresh Produce'}
              </h3>
              <button
                type="button"
                onClick={() => setStockModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3.5 text-sm">
              <div className="rounded-lg border border-slate-100 bg-[#FAFBFD] p-3">
                <p className="font-semibold text-slate-900">
                  {stockModal.product.name}
                </p>
                <p className="text-xs tabular-nums text-slate-500">
                  Current: {formatQty(ponteStockMap.get(stockModal.product.id) ?? 0)}{' '}
                  {stockModal.product.veg_unit}
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Quantity ({stockModal.product.veg_unit})
                </label>
                <input
                  type="number"
                  step={stockModal.product.veg_unit === 'kg' ? 'any' : '1'}
                  min={stockModal.product.veg_unit === 'kg' ? '0.05' : '1'}
                  required
                  value={stockQty}
                  onChange={(e) => setStockQty(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Notes
                </label>
                <input
                  type="text"
                  value={stockNotes}
                  onChange={(e) => setStockNotes(e.target.value)}
                  placeholder={
                    stockModal.mode === 'spoilage'
                      ? 'e.g. Wilted leaves / bruised produce'
                      : 'e.g. Morning bagsakan supplier'
                  }
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStockModal(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`min-h-10 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  stockModal.mode === 'spoilage'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {submitting
                  ? 'Saving...'
                  : stockModal.mode === 'spoilage'
                    ? 'Review Spoilage Deduction'
                    : 'Add Produce Stock'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingSpoilageConfirm && stockModal !== null}
        title="Confirm Spoilage Deduction?"
        description={
          stockModal
            ? `Permanently deduct ${stockQty} ${stockModal.product.veg_unit} of ${stockModal.product.name} as spoilage/shrinkage.`
            : ''
        }
        confirmLabel="Yes, Deduct Spoilage"
        tone="danger"
        busy={submitting}
        onConfirm={() => void commitStockModal()}
        onCancel={() => setPendingSpoilageConfirm(false)}
      />
    </div>
  );
}
