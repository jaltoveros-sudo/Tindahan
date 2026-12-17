'use client';

import React, { useMemo, useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { usePos } from '@/components/PosProvider';
import { ConfirmDialog } from '@/components/PosPrimitives';
import { formatPeso } from '@/lib/format';
import type { Product, ProductLine, VegUnit } from '@/types/pos';

export function CatalogManager() {
  const { snapshot, createProduct, updateProductPricing, pushToast } = usePos();
  const [lineFilter, setLineFilter] = useState<'all' | ProductLine>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [confirmToggleProduct, setConfirmToggleProduct] = useState<Product | null>(
    null
  );
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editSackPrice, setEditSackPrice] = useState('');
  const [editHalfSackPrice, setEditHalfSackPrice] = useState('');
  const [editKiloPrice, setEditKiloPrice] = useState('');
  const [editCostPerSack, setEditCostPerSack] = useState('');
  const [editUnitPrice, setEditUnitPrice] = useState('');
  const [editCostPerUnit, setEditCostPerUnit] = useState('');
  const [editThreshold, setEditThreshold] = useState('');
  const [busy, setBusy] = useState(false);

  const [productLine, setProductLine] = useState<ProductLine>('feeds');
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Hog Feeds');
  const [brand, setBrand] = useState('');
  const [kgPerSack, setKgPerSack] = useState('50');
  const [costPerSack, setCostPerSack] = useState('');
  const [sackPrice, setSackPrice] = useState('');
  const [halfSackPrice, setHalfSackPrice] = useState('');
  const [kiloPrice, setKiloPrice] = useState('');
  const [vegUnit, setVegUnit] = useState<VegUnit>('kg');
  const [costPerUnit, setCostPerUnit] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [threshold, setThreshold] = useState('8');
  const [initialStock, setInitialStock] = useState('20');

  const filteredProducts = useMemo(() => {
    if (lineFilter === 'all') return snapshot.products;
    return snapshot.products.filter((p) => p.product_line === lineFilter);
  }, [snapshot.products, lineFilter]);

  function openEditModal(p: Product) {
    setEditingProduct(p);
    setEditSackPrice(String(p.sack_price ?? ''));
    setEditHalfSackPrice(String(p.half_sack_price ?? ''));
    setEditKiloPrice(String(p.kilo_price ?? ''));
    setEditCostPerSack(String(p.cost_per_sack ?? ''));
    setEditUnitPrice(String(p.unit_price ?? ''));
    setEditCostPerUnit(String(p.cost_per_unit ?? ''));
    setEditThreshold(String(p.low_stock_threshold ?? 5));
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProduct) return;
    setBusy(true);
    try {
      if (editingProduct.product_line === 'feeds') {
        await updateProductPricing(editingProduct.id, {
          sack_price: Number(editSackPrice),
          half_sack_price: editHalfSackPrice
            ? Number(editHalfSackPrice)
            : Math.round((Number(editSackPrice) / 2) * 100) / 100,
          kilo_price: Number(editKiloPrice),
          cost_per_sack: Number(editCostPerSack),
          low_stock_threshold: Number(editThreshold) || 0,
        });
      } else {
        await updateProductPricing(editingProduct.id, {
          unit_price: Number(editUnitPrice),
          cost_per_unit: Number(editCostPerUnit),
          low_stock_threshold: Number(editThreshold) || 0,
        });
      }
      setEditingProduct(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update prices');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await createProduct({
        sku,
        name,
        product_line: productLine,
        category,
        brand: productLine === 'feeds' ? brand : null,
        kg_per_sack: productLine === 'feeds' ? Number(kgPerSack) : null,
        cost_per_sack: productLine === 'feeds' ? Number(costPerSack) : null,
        sack_price: productLine === 'feeds' ? Number(sackPrice) : null,
        half_sack_price:
          productLine === 'feeds'
            ? halfSackPrice
              ? Number(halfSackPrice)
              : Math.round((Number(sackPrice) / 2) * 100) / 100
            : null,
        kilo_price: productLine === 'feeds' ? Number(kiloPrice) : null,
        veg_unit: productLine === 'vegetables' ? vegUnit : null,
        cost_per_unit: productLine === 'vegetables' ? Number(costPerUnit) : null,
        unit_price: productLine === 'vegetables' ? Number(unitPrice) : null,
        low_stock_threshold: Number(threshold) || 5,
        initial_stock: Number(initialStock) || 0,
      });
      setShowAdd(false);
      setSku('');
      setName('');
      setBrand('');
      setCostPerSack('');
      setSackPrice('');
      setHalfSackPrice('');
      setKiloPrice('');
      setCostPerUnit('');
      setUnitPrice('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to create product');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-slate-950">
            Products &amp; Pricing
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage feeds conversion rates (Bodega &amp; Panay) and fresh produce pricing (Ponte).
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd(true)}
          className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Product
        </button>
      </div>

      <div className="rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="mb-4 inline-flex max-w-full overflow-x-auto rounded-lg bg-slate-100 p-0.5 text-xs">
          {(
            [
              ['all', `All (${snapshot.products.length})`],
              [
                'feeds',
                `Feeds (${snapshot.products.filter((p) => p.product_line === 'feeds').length})`,
              ],
              [
                'vegetables',
                `Vegetables (${snapshot.products.filter((p) => p.product_line === 'vegetables').length})`,
              ],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setLineFilter(id)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition ${
                lineFilter === id
                  ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Mobile Product Cards */}
        <div className="space-y-3 md:hidden">
          {filteredProducts.map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-slate-200/80 p-3.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-950">{p.name}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {p.sku} · {p.category}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                    p.is_active
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {p.is_active ? 'Active' : 'Archived'}
                </span>
              </div>
              <div className="mt-2.5 flex justify-between border-t border-slate-100 pt-2.5 tabular-nums">
                <span className="text-slate-500">
                  {p.product_line === 'feeds'
                    ? `1 sack = ${p.kg_per_sack} kg`
                    : `Per ${p.veg_unit}`}
                </span>
                <span className="font-semibold text-slate-950">
                  {p.product_line === 'feeds'
                    ? `${formatPeso(p.sack_price ?? 0)} / ${formatPeso(p.kilo_price ?? 0)}kg`
                    : formatPeso(p.unit_price ?? 0)}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openEditModal(p)}
                  className="inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white font-medium text-slate-700"
                >
                  <Pencil className="h-3 w-3" /> Edit Prices
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmToggleProduct(p)}
                  className="min-h-9 rounded-lg border border-slate-200 bg-white font-medium text-slate-600"
                >
                  {p.is_active ? 'Archive' : 'Restore'}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                <th className="pb-2.5 pr-3">Product</th>
                <th className="pb-2.5 pr-3">Line</th>
                <th className="pb-2.5 pr-3">Conversion</th>
                <th className="pb-2.5 pr-3">Retail Price</th>
                <th className="pb-2.5 pr-3">Cost</th>
                <th className="pb-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/60">
                  <td className="py-3.5 pr-3">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {p.sku} · {p.category}
                      {p.brand ? ` · ${p.brand}` : ''}
                    </div>
                  </td>
                  <td className="py-3.5 pr-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 capitalize text-slate-600">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          p.product_line === 'feeds'
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                        }`}
                      />
                      {p.product_line}
                    </span>
                  </td>
                  <td className="py-3.5 pr-3 whitespace-nowrap tabular-nums text-slate-500">
                    {p.product_line === 'feeds'
                      ? `1 sack = ${p.kg_per_sack} kg`
                      : `Per ${p.veg_unit}`}
                  </td>
                  <td className="py-3.5 pr-3 whitespace-nowrap font-medium tabular-nums text-slate-900">
                    {p.product_line === 'feeds' ? (
                      <>
                        {formatPeso(p.sack_price ?? 0)}/sack ·{' '}
                        <span className="text-slate-500">
                          {formatPeso(p.kilo_price ?? 0)}/kg
                        </span>
                      </>
                    ) : (
                      `${formatPeso(p.unit_price ?? 0)} / ${p.veg_unit}`
                    )}
                  </td>
                  <td className="py-3.5 pr-3 whitespace-nowrap tabular-nums text-slate-500">
                    {p.product_line === 'feeds'
                      ? `${formatPeso(p.cost_per_sack ?? 0)}/sack`
                      : `${formatPeso(p.cost_per_unit ?? 0)}/${p.veg_unit}`}
                  </td>
                  <td className="py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:text-slate-950"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmToggleProduct(p)}
                        className={`min-h-8 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
                          p.is_active
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                      >
                        {p.is_active ? 'Active' : 'Archived'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* EDIT PRICES MODAL */}
      {editingProduct ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Edit Pricing &amp; Threshold
                </h2>
                <p className="text-xs text-slate-400">{editingProduct.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5 text-xs">
              {editingProduct.product_line === 'feeds' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Sack Price (₱)
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="any"
                        value={editSackPrice}
                        onChange={(e) => setEditSackPrice(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Half-Sack Price (₱)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={editHalfSackPrice}
                        onChange={(e) => setEditHalfSackPrice(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 sm:text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Repacked Kilo Price (₱/kg)
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="any"
                        value={editKiloPrice}
                        onChange={(e) => setEditKiloPrice(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Supplier Cost / Sack (₱)
                      </label>
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={editCostPerSack}
                        onChange={(e) => setEditCostPerSack(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 sm:text-sm"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">
                      Selling Price (₱/{editingProduct.veg_unit})
                    </label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="any"
                      value={editUnitPrice}
                      onChange={(e) => setEditUnitPrice(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 sm:text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">
                      Cost / {editingProduct.veg_unit} (₱)
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="any"
                      value={editCostPerUnit}
                      onChange={(e) => setEditCostPerUnit(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 sm:text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-slate-600">
                  Low-Stock Alert Threshold
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={editThreshold}
                  onChange={(e) => setEditThreshold(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 sm:text-sm"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* ADD PRODUCT MODAL */}
      {showAdd ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreate}
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Add New Product
              </h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setProductLine('feeds');
                    setCategory('Hog Feeds');
                  }}
                  className={`rounded-md py-2 font-medium transition ${
                    productLine === 'feeds'
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Feeds (Bodega + Panay)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProductLine('vegetables');
                    setCategory('Fruiting Veg');
                  }}
                  className={`rounded-md py-2 font-medium transition ${
                    productLine === 'vegetables'
                      ? 'bg-white font-semibold text-slate-950 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Vegetable (Ponte)
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600">SKU</label>
                  <input
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder={productLine === 'feeds' ? 'FD-HOG-009' : 'VG-LFY-005'}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">
                    Category
                  </label>
                  <input
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-600">
                  Product Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    productLine === 'feeds'
                      ? 'e.g. B-Meg Hog Lactating Mash'
                      : 'e.g. Ampalaya (Bitter Gourd)'
                  }
                  className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                />
              </div>

              {productLine === 'feeds' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Brand
                      </label>
                      <input
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        placeholder="B-Meg, Purina"
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Kg / Sack
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="1"
                        value={kgPerSack}
                        onChange={(e) => setKgPerSack(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Cost / Sack (₱)
                      </label>
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={costPerSack}
                        onChange={(e) => setCostPerSack(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Sack Price (₱)
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="any"
                        value={sackPrice}
                        onChange={(e) => setSackPrice(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Half-Sack Price (₱)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={halfSackPrice}
                        onChange={(e) => setHalfSackPrice(e.target.value)}
                        placeholder="Auto 50%"
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-600">
                        Repacked Kilo Price (₱/kg)
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        step="any"
                        value={kiloPrice}
                        onChange={(e) => setKiloPrice(e.target.value)}
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">Unit</label>
                    <select
                      value={vegUnit}
                      onChange={(e) => setVegUnit(e.target.value as VegUnit)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                    >
                      <option value="kg">Kilogram (kg)</option>
                      <option value="bundle">Bundle (tali)</option>
                      <option value="piece">Piece (pc)</option>
                      <option value="sack">Sack</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">
                      Cost (₱)
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="any"
                      value={costPerUnit}
                      onChange={(e) => setCostPerUnit(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-600">
                      Price (₱)
                    </label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="any"
                      value={unitPrice}
                      onChange={(e) => setUnitPrice(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-600">
                    Low-Stock Alert
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={threshold}
                    onChange={(e) => setThreshold(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">
                    {productLine === 'feeds'
                      ? 'Initial Bodega Sacks'
                      : 'Initial Ponte Stock'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-base tabular-nums text-slate-900 outline-none focus:border-slate-900 sm:text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="min-h-10 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Creating...' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmToggleProduct !== null}
        title={
          confirmToggleProduct?.is_active
            ? 'Archive Product from POS?'
            : 'Restore Product to POS?'
        }
        description={
          confirmToggleProduct?.is_active
            ? `"${confirmToggleProduct.name}" will be hidden from POS screens while keeping its sales and stock history.`
            : `"${confirmToggleProduct?.name ?? ''}" will appear on cashier POS screens again.`
        }
        confirmLabel={
          confirmToggleProduct?.is_active ? 'Yes, Archive' : 'Restore Product'
        }
        tone={confirmToggleProduct?.is_active ? 'danger' : 'primary'}
        onConfirm={async () => {
          if (!confirmToggleProduct) return;
          const target = confirmToggleProduct;
          setConfirmToggleProduct(null);
          await updateProductPricing(target.id, { is_active: !target.is_active });
        }}
        onCancel={() => setConfirmToggleProduct(null)}
      />
    </div>
  );
}
