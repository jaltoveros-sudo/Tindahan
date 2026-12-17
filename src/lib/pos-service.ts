import { createClient } from '@/lib/supabase/client';
import { createDemoSeedSnapshot } from '@/lib/demo-seed';
import { round2, round3 } from '@/lib/format';
import {
  CASHIER_MAX_DISCOUNT_RATIO,
  type BodegaAuditInput,
  type CheckoutInput,
  type CreditPayment,
  type NewProductInput,
  type PaymentMethod,
  type PosSnapshot,
  type PriceChangeAudit,
  type Product,
  type Sale,
  type SaleItem,
  type SaveShiftClosingInput,
  type ShiftClosing,
  type StaffProfile,
  type UserRole,
} from '@/types/pos';

const DEMO_STORAGE_KEY = 'agripos_unified_snapshot_v1';

export function generateClientTxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeSnapshot(raw: Partial<PosSnapshot>): PosSnapshot {
  const base = createDemoSeedSnapshot();
  return {
    products: raw.products ?? base.products,
    balances: raw.balances ?? base.balances,
    transfers: raw.transfers ?? base.transfers,
    movements: raw.movements ?? base.movements,
    staff: raw.staff ?? base.staff,
    sales: (raw.sales ?? base.sales).map((s) => ({
      ...s,
      amount_paid:
        typeof s.amount_paid === 'number'
          ? s.amount_paid
          : s.payment_status === 'paid'
            ? s.total
            : 0,
      is_voided: Boolean(s.is_voided),
    })),
    creditPayments: raw.creditPayments ?? [],
    shiftClosings: raw.shiftClosings ?? [],
    priceAudits: raw.priceAudits ?? [],
  };
}

function nextId(items: Array<{ id: number }>): number {
  return items.reduce((max, item) => (item.id > max ? item.id : max), 0) + 1;
}

function makeCode(prefix: string): string {
  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = Math.floor(Math.random() * 900 + 100);
  return `${prefix}-${stamp}-${rand}`;
}

export function loadDemoSnapshot(): PosSnapshot {
  if (typeof window === 'undefined') {
    return createDemoSeedSnapshot();
  }
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const seed = createDemoSeedSnapshot();
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    return normalizeSnapshot(JSON.parse(raw) as Partial<PosSnapshot>);
  } catch {
    return createDemoSeedSnapshot();
  }
}

export function saveDemoSnapshot(snapshot: PosSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues in demo mode
  }
}

export function resetDemoSnapshot(): PosSnapshot {
  const fresh = createDemoSeedSnapshot();
  saveDemoSnapshot(fresh);
  return fresh;
}

// ============================================================================
// Pure Demo Mutation Engine (Mirrors PostgreSQL Atomic RPC Logic 1:1)
// ============================================================================

export function demoReceiveBodegaStock(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  sacksQty: number,
  supplierName: string,
  notes: string
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'bodega_keeper') {
    throw new Error('Only Owner or Bodega Keeper can receive warehouse deliveries.');
  }
  if (sacksQty <= 0) throw new Error('Sacks quantity must be greater than 0.');
  const product = snapshot.products.find((p) => p.id === productId);
  if (!product || product.product_line !== 'feeds') {
    throw new Error('Only feeds products can be received in Bodega.');
  }

  const now = new Date().toISOString();
  const ref = makeCode('DEL');
  const balances = [...snapshot.balances];
  const idx = balances.findIndex(
    (b) => b.branch_code === 'bodega' && b.product_id === productId
  );

  if (idx >= 0) {
    balances[idx] = {
      ...balances[idx],
      whole_sacks: round3(balances[idx].whole_sacks + sacksQty),
      updated_at: now,
    };
  } else {
    balances.push({
      id: nextId(balances),
      branch_code: 'bodega',
      product_id: productId,
      whole_sacks: round3(sacksQty),
      loose_kg: 0,
      unit_qty: 0,
      updated_at: now,
    });
  }

  const movement = {
    id: nextId(snapshot.movements),
    branch_code: 'bodega' as const,
    product_id: productId,
    movement_type: 'supplier_in' as const,
    sacks_delta: round3(sacksQty),
    kg_delta: 0,
    unit_delta: 0,
    reference_no: ref,
    notes: [supplierName.trim(), notes.trim()].filter(Boolean).join(' — ') || null,
    actor_name: actor.full_name,
    created_at: now,
  };

  return {
    ...snapshot,
    balances,
    movements: [movement, ...snapshot.movements],
  };
}

export function demoDispatchFeedTransfer(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  sacksQty: number,
  instantReceive: boolean,
  notes: string
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'bodega_keeper') {
    throw new Error('Only Owner or Bodega Keeper can dispatch transfers.');
  }
  if (sacksQty <= 0) throw new Error('Transfer quantity must be greater than 0.');

  const now = new Date().toISOString();
  const balances = [...snapshot.balances];
  const bodegaIdx = balances.findIndex(
    (b) => b.branch_code === 'bodega' && b.product_id === productId
  );
  if (bodegaIdx < 0 || balances[bodegaIdx].whole_sacks < sacksQty) {
    const avail = bodegaIdx >= 0 ? balances[bodegaIdx].whole_sacks : 0;
    throw new Error(`Insufficient Bodega stock (available: ${avail} sacks).`);
  }

  balances[bodegaIdx] = {
    ...balances[bodegaIdx],
    whole_sacks: round3(balances[bodegaIdx].whole_sacks - sacksQty),
    updated_at: now,
  };

  const transferNo = makeCode('TRF');
  const newTransfer = {
    id: nextId(snapshot.transfers),
    transfer_no: transferNo,
    from_branch: 'bodega' as const,
    to_branch: 'panay' as const,
    product_id: productId,
    sacks_qty: round3(sacksQty),
    status: instantReceive ? ('received' as const) : ('in_transit' as const),
    notes: notes.trim() || null,
    created_by_name: actor.full_name,
    received_by_name: instantReceive ? actor.full_name : null,
    created_at: now,
    received_at: instantReceive ? now : null,
  };

  const movements = [...snapshot.movements];
  let movId = nextId(movements);

  movements.unshift({
    id: movId++,
    branch_code: 'bodega',
    product_id: productId,
    movement_type: 'transfer_out',
    sacks_delta: round3(-sacksQty),
    kg_delta: 0,
    unit_delta: 0,
    reference_no: transferNo,
    notes: notes.trim() || 'Transferred to Panay',
    actor_name: actor.full_name,
    created_at: now,
  });

  if (instantReceive) {
    const panayIdx = balances.findIndex(
      (b) => b.branch_code === 'panay' && b.product_id === productId
    );
    if (panayIdx >= 0) {
      balances[panayIdx] = {
        ...balances[panayIdx],
        whole_sacks: round3(balances[panayIdx].whole_sacks + sacksQty),
        updated_at: now,
      };
    } else {
      balances.push({
        id: nextId(balances),
        branch_code: 'panay',
        product_id: productId,
        whole_sacks: round3(sacksQty),
        loose_kg: 0,
        unit_qty: 0,
        updated_at: now,
      });
    }

    movements.unshift({
      id: movId++,
      branch_code: 'panay',
      product_id: productId,
      movement_type: 'transfer_in',
      sacks_delta: round3(sacksQty),
      kg_delta: 0,
      unit_delta: 0,
      reference_no: transferNo,
      notes: 'Instant receive from Bodega',
      actor_name: actor.full_name,
      created_at: now,
    });
  }

  return {
    ...snapshot,
    balances,
    transfers: [newTransfer, ...snapshot.transfers],
    movements,
  };
}

export function demoReceiveFeedTransfer(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  transferId: number
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'panay_cashier') {
    throw new Error('Only Owner or Panay Cashier can confirm incoming transfers.');
  }

  const trfIdx = snapshot.transfers.findIndex((t) => t.id === transferId);
  if (trfIdx < 0) throw new Error('Transfer not found.');
  const trf = snapshot.transfers[trfIdx];
  if (trf.status !== 'in_transit') {
    throw new Error(`Transfer is already ${trf.status}.`);
  }

  const now = new Date().toISOString();
  const transfers = [...snapshot.transfers];
  transfers[trfIdx] = {
    ...trf,
    status: 'received',
    received_by_name: actor.full_name,
    received_at: now,
  };

  const balances = [...snapshot.balances];
  const panayIdx = balances.findIndex(
    (b) => b.branch_code === 'panay' && b.product_id === trf.product_id
  );
  if (panayIdx >= 0) {
    balances[panayIdx] = {
      ...balances[panayIdx],
      whole_sacks: round3(balances[panayIdx].whole_sacks + trf.sacks_qty),
      updated_at: now,
    };
  } else {
    balances.push({
      id: nextId(balances),
      branch_code: 'panay',
      product_id: trf.product_id,
      whole_sacks: round3(trf.sacks_qty),
      loose_kg: 0,
      unit_qty: 0,
      updated_at: now,
    });
  }

  const movement = {
    id: nextId(snapshot.movements),
    branch_code: 'panay' as const,
    product_id: trf.product_id,
    movement_type: 'transfer_in' as const,
    sacks_delta: round3(trf.sacks_qty),
    kg_delta: 0,
    unit_delta: 0,
    reference_no: trf.transfer_no,
    notes: 'Received from Bodega',
    actor_name: actor.full_name,
    created_at: now,
  };

  return {
    ...snapshot,
    balances,
    transfers,
    movements: [movement, ...snapshot.movements],
  };
}

export function demoOpenFeedSack(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  sacksToOpen: number,
  notes: string
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'panay_cashier') {
    throw new Error('Only Owner or Panay Cashier can open feed sacks for repacking.');
  }
  if (sacksToOpen <= 0 || !Number.isInteger(sacksToOpen)) {
    throw new Error('Sacks to open must be a whole number (at least 1).');
  }

  const product = snapshot.products.find(
    (p) => p.id === productId && p.product_line === 'feeds'
  );
  if (!product || !product.kg_per_sack) {
    throw new Error('Feed product not found.');
  }

  const balances = [...snapshot.balances];
  const idx = balances.findIndex(
    (b) => b.branch_code === 'panay' && b.product_id === productId
  );
  if (idx < 0 || balances[idx].whole_sacks < sacksToOpen) {
    const avail = idx >= 0 ? balances[idx].whole_sacks : 0;
    throw new Error(`Not enough sealed sacks at Panay (available: ${avail}).`);
  }

  const now = new Date().toISOString();
  const kgAdded = round3(sacksToOpen * product.kg_per_sack);
  const ref = makeCode('RPK');

  balances[idx] = {
    ...balances[idx],
    whole_sacks: round3(balances[idx].whole_sacks - sacksToOpen),
    loose_kg: round3(balances[idx].loose_kg + kgAdded),
    updated_at: now,
  };

  const movement = {
    id: nextId(snapshot.movements),
    branch_code: 'panay' as const,
    product_id: productId,
    movement_type: 'sack_open' as const,
    sacks_delta: -sacksToOpen,
    kg_delta: kgAdded,
    unit_delta: 0,
    reference_no: ref,
    notes:
      notes.trim() ||
      `Opened ${sacksToOpen} sack(s) -> +${kgAdded} kg loose/repacked`,
    actor_name: actor.full_name,
    created_at: now,
  };

  return {
    ...snapshot,
    balances,
    movements: [movement, ...snapshot.movements],
  };
}

export function demoAdjustPonteStock(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  movementType: 'supplier_in' | 'spoilage' | 'adjustment',
  qtyDelta: number,
  notes: string
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'ponte_cashier') {
    throw new Error('Only Owner or Ponte Cashier can update Ponte vegetable stock.');
  }
  if (movementType === 'adjustment' && actor.role !== 'owner') {
    throw new Error('Only Owner can perform manual stock adjustments.');
  }
  if (qtyDelta === 0) throw new Error('Quantity change cannot be 0.');
  if (movementType === 'supplier_in' && qtyDelta <= 0) {
    throw new Error('Delivery quantity must be greater than 0.');
  }
  if (movementType === 'spoilage' && qtyDelta >= 0) {
    throw new Error('Spoilage quantity must be negative.');
  }
  const product = snapshot.products.find(
    (p) => p.id === productId && p.product_line === 'vegetables'
  );
  if (!product) throw new Error('Vegetable product not found.');

  const now = new Date().toISOString();
  const balances = [...snapshot.balances];
  let idx = balances.findIndex(
    (b) => b.branch_code === 'ponte' && b.product_id === productId
  );

  if (idx < 0) {
    balances.push({
      id: nextId(balances),
      branch_code: 'ponte',
      product_id: productId,
      whole_sacks: 0,
      loose_kg: 0,
      unit_qty: 0,
      updated_at: now,
    });
    idx = balances.length - 1;
  }

  const nextQty = round3(balances[idx].unit_qty + qtyDelta);
  if (nextQty < 0) {
    throw new Error(
      `Stock cannot go below 0 (current: ${balances[idx].unit_qty} ${product.veg_unit}).`
    );
  }

  balances[idx] = {
    ...balances[idx],
    unit_qty: nextQty,
    updated_at: now,
  };

  const ref = makeCode('PNT-STK');
  const movement = {
    id: nextId(snapshot.movements),
    branch_code: 'ponte' as const,
    product_id: productId,
    movement_type: movementType,
    sacks_delta: 0,
    kg_delta: 0,
    unit_delta: round3(qtyDelta),
    reference_no: ref,
    notes: notes.trim() || null,
    actor_name: actor.full_name,
    created_at: now,
  };

  return {
    ...snapshot,
    balances,
    movements: [movement, ...snapshot.movements],
  };
}

export function demoCompletePosSale(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  input: CheckoutInput
): { snapshot: PosSnapshot; sale: Sale; autoOpenedNotes: string[] } {
  if (
    input.branch_code === 'panay' &&
    actor.role !== 'owner' &&
    actor.role !== 'panay_cashier'
  ) {
    throw new Error('Unauthorized for Panay Feeds POS.');
  }
  if (
    input.branch_code === 'ponte' &&
    actor.role !== 'owner' &&
    actor.role !== 'ponte_cashier'
  ) {
    throw new Error('Unauthorized for Ponte Vegetables POS.');
  }
  if (input.items.length === 0) throw new Error('Cart is empty.');
  if (input.payment_method === 'credit' && !input.customer_name?.trim()) {
    throw new Error('Customer name is required for Credit / Utang sales.');
  }

  // Idempotency guard on client_tx_id
  if (input.client_tx_id) {
    const existing = snapshot.sales.find(
      (s) => s.client_tx_id === input.client_tx_id
    );
    if (existing) {
      return { snapshot, sale: existing, autoOpenedNotes: [] };
    }
  }

  const now = new Date().toISOString();
  const receiptNo = makeCode(input.branch_code === 'panay' ? 'PNY' : 'PNT');
  const saleId = nextId(snapshot.sales);

  const balances = snapshot.balances.map((b) => ({ ...b }));
  const movements = [...snapshot.movements];
  let movId = nextId(movements);
  const saleItems: SaleItem[] = [];
  let saleItemId =
    snapshot.sales.flatMap((s) => s.items).reduce((m, i) => Math.max(m, i.id), 0) +
    1;
  const autoOpenedNotes: string[] = [];

  let subtotal = 0;
  let totalProfit = 0;

  for (const item of input.items) {
    const prod = snapshot.products.find((p) => p.id === item.product_id);
    if (!prod || !prod.is_active) {
      throw new Error(`Product #${item.product_id} is unavailable.`);
    }
    if (item.qty <= 0) throw new Error('Quantity must be greater than 0.');
    if (
      (item.sale_unit === 'sack' || item.sale_unit === 'half_sack') &&
      !Number.isInteger(item.qty)
    ) {
      throw new Error('Whole numbers are required for sack and half-sack sales.');
    }

    const balIdx = balances.findIndex(
      (b) => b.branch_code === input.branch_code && b.product_id === prod.id
    );
    if (balIdx < 0) {
      throw new Error(`No inventory record for ${prod.name}.`);
    }
    const bal = balances[balIdx];

    let unitPrice = 0;
    let unitCost = 0;
    let kgEquiv = 0;
    let resolvedUnit = item.sale_unit;

    if (input.branch_code === 'panay') {
      if (prod.product_line !== 'feeds' || !prod.kg_per_sack) {
        throw new Error(`${prod.name} is not a feeds item.`);
      }

      if (item.sale_unit === 'sack') {
        if (bal.whole_sacks < item.qty) {
          throw new Error(
            `Not enough sealed sacks for ${prod.name} (available: ${bal.whole_sacks}).`
          );
        }
        unitPrice = prod.sack_price ?? 0;
        unitCost = prod.cost_per_sack ?? 0;
        kgEquiv = round3(item.qty * prod.kg_per_sack);
        bal.whole_sacks = round3(bal.whole_sacks - item.qty);
        bal.updated_at = now;

        movements.unshift({
          id: movId++,
          branch_code: 'panay',
          product_id: prod.id,
          movement_type: 'sale',
          sacks_delta: round3(-item.qty),
          kg_delta: 0,
          unit_delta: 0,
          reference_no: receiptNo,
          notes: `Sold ${item.qty} sack(s)`,
          actor_name: actor.full_name,
          created_at: now,
        });
      } else if (item.sale_unit === 'half_sack' || item.sale_unit === 'kg') {
        if (item.sale_unit === 'half_sack') {
          kgEquiv = round3(item.qty * (prod.kg_per_sack / 2));
          unitPrice = prod.half_sack_price ?? round2((prod.sack_price ?? 0) / 2);
          unitCost = round2((prod.cost_per_sack ?? 0) / 2);
        } else {
          kgEquiv = round3(item.qty);
          unitPrice = prod.kilo_price ?? 0;
          unitCost = round2((prod.cost_per_sack ?? 0) / prod.kg_per_sack);
        }

        // Auto-open sealed sacks into loose_kg if loose bin isn't enough
        if (bal.loose_kg < kgEquiv) {
          const sacksToOpen = Math.ceil(
            (kgEquiv - bal.loose_kg) / prod.kg_per_sack
          );
          if (bal.whole_sacks < sacksToOpen) {
            throw new Error(
              `Insufficient feed stock for ${prod.name} (need ${kgEquiv} kg; available: ${bal.whole_sacks} sacks + ${bal.loose_kg} kg).`
            );
          }
          const kgAdded = round3(sacksToOpen * prod.kg_per_sack);
          bal.whole_sacks = round3(bal.whole_sacks - sacksToOpen);
          bal.loose_kg = round3(bal.loose_kg + kgAdded);
          autoOpenedNotes.push(
            `Auto-opened ${sacksToOpen} sack(s) of ${prod.name} (+${kgAdded} kg)`
          );
          movements.unshift({
            id: movId++,
            branch_code: 'panay',
            product_id: prod.id,
            movement_type: 'sack_open',
            sacks_delta: -sacksToOpen,
            kg_delta: kgAdded,
            unit_delta: 0,
            reference_no: receiptNo,
            notes: `Auto-opened ${sacksToOpen} sack(s) during checkout`,
            actor_name: actor.full_name,
            created_at: now,
          });
        }

        bal.loose_kg = round3(bal.loose_kg - kgEquiv);
        bal.updated_at = now;

        movements.unshift({
          id: movId++,
          branch_code: 'panay',
          product_id: prod.id,
          movement_type: 'sale',
          sacks_delta: 0,
          kg_delta: round3(-kgEquiv),
          unit_delta: 0,
          reference_no: receiptNo,
          notes: `Sold ${item.qty} ${item.sale_unit} (${kgEquiv} kg)`,
          actor_name: actor.full_name,
          created_at: now,
        });
      } else {
        throw new Error(`Unsupported feeds sale unit: ${item.sale_unit}`);
      }
    } else {
      // Ponte Vegetables POS
      if (prod.product_line !== 'vegetables' || !prod.veg_unit) {
        throw new Error(`${prod.name} is not a vegetable product.`);
      }
      if (bal.unit_qty < item.qty) {
        throw new Error(
          `Insufficient stock for ${prod.name} (available: ${bal.unit_qty} ${prod.veg_unit}).`
        );
      }
      resolvedUnit = prod.veg_unit;
      unitPrice = prod.unit_price ?? 0;
      unitCost = prod.cost_per_unit ?? 0;
      kgEquiv = prod.veg_unit === 'kg' ? round3(item.qty) : 0;

      bal.unit_qty = round3(bal.unit_qty - item.qty);
      bal.updated_at = now;

      movements.unshift({
        id: movId++,
        branch_code: 'ponte',
        product_id: prod.id,
        movement_type: 'sale',
        sacks_delta: 0,
        kg_delta: 0,
        unit_delta: round3(-item.qty),
        reference_no: receiptNo,
        notes: `Sold ${item.qty} ${prod.veg_unit}`,
        actor_name: actor.full_name,
        created_at: now,
      });
    }

    const lineTotal = round2(item.qty * unitPrice);
    const lineProfit = round2(item.qty * (unitPrice - unitCost));
    subtotal = round2(subtotal + lineTotal);
    totalProfit = round2(totalProfit + lineProfit);

    saleItems.push({
      id: saleItemId++,
      sale_id: saleId,
      product_id: prod.id,
      product_name: prod.name,
      sale_unit: resolvedUnit,
      qty: round3(item.qty),
      kg_equivalent: kgEquiv,
      unit_price: unitPrice,
      unit_cost: unitCost,
      line_total: lineTotal,
      line_profit: lineProfit,
    });
  }

  const rawDiscount = Math.max(0, round2(input.discount || 0));
  const discount = Math.min(rawDiscount, subtotal);
  if (
    actor.role !== 'owner' &&
    subtotal > 0 &&
    discount > round2(subtotal * CASHIER_MAX_DISCOUNT_RATIO)
  ) {
    throw new Error(
      `Cashier discounts cannot exceed 10% of subtotal (max ₱${round2(
        subtotal * CASHIER_MAX_DISCOUNT_RATIO
      ).toFixed(2)}).`
    );
  }
  const total = Math.max(0, round2(subtotal - discount));
  const finalProfit = round2(totalProfit - discount);
  const paymentStatus = input.payment_method === 'credit' ? 'unpaid' : 'paid';
  if (
    input.payment_method === 'cash' &&
    round2(input.amount_tendered || 0) < total
  ) {
    throw new Error(`Insufficient cash received (need ₱${total.toFixed(2)}).`);
  }
  const amountTendered =
    input.payment_method === 'credit'
      ? 0
      : input.payment_method === 'gcash'
        ? total
        : round2(input.amount_tendered);
  const changeAmount =
    input.payment_method === 'cash'
      ? Math.max(0, round2(amountTendered - total))
      : 0;

  const sale: Sale = {
    id: saleId,
    receipt_no: receiptNo,
    branch_code: input.branch_code,
    cashier_name: actor.full_name,
    customer_name: input.customer_name?.trim() || null,
    payment_method: input.payment_method,
    payment_status: paymentStatus,
    subtotal,
    discount,
    total,
    total_profit: finalProfit,
    amount_tendered: amountTendered,
    change_amount: changeAmount,
    amount_paid: paymentStatus === 'paid' ? total : 0,
    is_voided: false,
    client_tx_id: input.client_tx_id ?? null,
    notes: input.notes?.trim() || null,
    created_at: now,
    paid_at: paymentStatus === 'paid' ? now : null,
    items: saleItems,
  };

  return {
    snapshot: {
      ...snapshot,
      balances,
      movements,
      sales: [sale, ...snapshot.sales],
    },
    sale,
    autoOpenedNotes,
  };
}

export function demoRecordCreditPayment(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  saleId: number,
  amount: number,
  method: Exclude<PaymentMethod, 'credit'>,
  notes = ''
): PosSnapshot {
  const idx = snapshot.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) throw new Error('Sale record not found.');
  const sale = snapshot.sales[idx];
  if (sale.is_voided) throw new Error('Cannot collect payment on a voided receipt.');
  if (sale.payment_status !== 'unpaid') {
    throw new Error('This receipt is already fully paid.');
  }
  if (
    actor.role !== 'owner' &&
    !(actor.role === 'panay_cashier' && sale.branch_code === 'panay') &&
    !(actor.role === 'ponte_cashier' && sale.branch_code === 'ponte')
  ) {
    throw new Error('Unauthorized to settle this credit sale.');
  }

  const remaining = round2(sale.total - (sale.amount_paid ?? 0));
  const pay = round2(amount);
  if (pay <= 0 || pay > remaining) {
    throw new Error(`Payment must be between ₱0.01 and ₱${remaining.toFixed(2)}.`);
  }

  const now = new Date().toISOString();
  const nextPaid = round2((sale.amount_paid ?? 0) + pay);
  const fullyPaid = nextPaid >= sale.total;

  const paymentRow: CreditPayment = {
    id: nextId(snapshot.creditPayments),
    sale_id: sale.id,
    branch_code: sale.branch_code,
    amount: pay,
    payment_method: method,
    notes: notes.trim() || null,
    received_by_name: actor.full_name,
    created_at: now,
  };

  const sales = [...snapshot.sales];
  sales[idx] = {
    ...sale,
    amount_paid: Math.min(nextPaid, sale.total),
    payment_status: fullyPaid ? 'paid' : 'unpaid',
    payment_method: fullyPaid ? method : sale.payment_method,
    amount_tendered: fullyPaid ? sale.total : sale.amount_tendered,
    paid_at: fullyPaid ? now : sale.paid_at,
  };

  return {
    ...snapshot,
    sales,
    creditPayments: [paymentRow, ...snapshot.creditPayments],
  };
}

export function demoSettleCreditSale(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  saleId: number,
  method: Exclude<PaymentMethod, 'credit'>
): PosSnapshot {
  const sale = snapshot.sales.find((s) => s.id === saleId);
  if (!sale) throw new Error('Sale record not found.');
  const remaining = round2(sale.total - (sale.amount_paid ?? 0));
  return demoRecordCreditPayment(
    snapshot,
    actor,
    saleId,
    remaining,
    method,
    'Full balance settled'
  );
}

export function demoVoidPosSale(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  saleId: number,
  reason: string
): PosSnapshot {
  if (actor.role !== 'owner') {
    throw new Error('Only Owner can void completed receipts.');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear void reason (at least 3 characters).');
  }
  const idx = snapshot.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) throw new Error('Receipt not found.');
  const sale = snapshot.sales[idx];
  if (sale.is_voided) throw new Error(`Receipt ${sale.receipt_no} is already voided.`);

  const now = new Date().toISOString();
  const balances = snapshot.balances.map((b) => ({ ...b }));
  const movements = [...snapshot.movements];
  let movId = nextId(movements);

  for (const item of sale.items) {
    const balIdx = balances.findIndex(
      (b) => b.branch_code === sale.branch_code && b.product_id === item.product_id
    );
    if (balIdx < 0) continue;
    const bal = balances[balIdx];

    if (sale.branch_code === 'panay') {
      if (item.sale_unit === 'sack') {
        bal.whole_sacks = round3(bal.whole_sacks + item.qty);
        bal.updated_at = now;
        movements.unshift({
          id: movId++,
          branch_code: 'panay',
          product_id: item.product_id,
          movement_type: 'void_return',
          sacks_delta: round3(item.qty),
          kg_delta: 0,
          unit_delta: 0,
          reference_no: sale.receipt_no,
          notes: `Voided receipt: ${cleanReason}`,
          actor_name: actor.full_name,
          created_at: now,
        });
      } else {
        bal.loose_kg = round3(bal.loose_kg + item.kg_equivalent);
        bal.updated_at = now;
        movements.unshift({
          id: movId++,
          branch_code: 'panay',
          product_id: item.product_id,
          movement_type: 'void_return',
          sacks_delta: 0,
          kg_delta: round3(item.kg_equivalent),
          unit_delta: 0,
          reference_no: sale.receipt_no,
          notes: `Voided receipt: ${cleanReason}`,
          actor_name: actor.full_name,
          created_at: now,
        });
      }
    } else {
      bal.unit_qty = round3(bal.unit_qty + item.qty);
      bal.updated_at = now;
      movements.unshift({
        id: movId++,
        branch_code: 'ponte',
        product_id: item.product_id,
        movement_type: 'void_return',
        sacks_delta: 0,
        kg_delta: 0,
        unit_delta: round3(item.qty),
        reference_no: sale.receipt_no,
        notes: `Voided receipt: ${cleanReason}`,
        actor_name: actor.full_name,
        created_at: now,
      });
    }
  }

  const sales = [...snapshot.sales];
  sales[idx] = {
    ...sale,
    is_voided: true,
    voided_at: now,
    voided_by_name: actor.full_name,
    void_reason: cleanReason,
  };

  return { ...snapshot, balances, movements, sales };
}

export function demoCancelFeedTransfer(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  transferId: number,
  reason = ''
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'bodega_keeper') {
    throw new Error('Only Owner or Bodega Keeper can cancel transfers.');
  }
  const idx = snapshot.transfers.findIndex((t) => t.id === transferId);
  if (idx < 0) throw new Error('Transfer not found.');
  const trf = snapshot.transfers[idx];
  if (trf.status !== 'in_transit') {
    throw new Error(`Only in-transit transfers can be cancelled (status: ${trf.status}).`);
  }

  const now = new Date().toISOString();
  const cleanReason = reason.trim() || 'Cancelled in transit — returned to Bodega';
  const transfers = [...snapshot.transfers];
  transfers[idx] = {
    ...trf,
    status: 'cancelled',
    notes: [trf.notes, `Cancelled: ${cleanReason}`].filter(Boolean).join(' • '),
  };

  const balances = snapshot.balances.map((b) => ({ ...b }));
  const bIdx = balances.findIndex(
    (b) => b.branch_code === 'bodega' && b.product_id === trf.product_id
  );
  if (bIdx >= 0) {
    balances[bIdx].whole_sacks = round3(balances[bIdx].whole_sacks + trf.sacks_qty);
    balances[bIdx].updated_at = now;
  }

  const movement = {
    id: nextId(snapshot.movements),
    branch_code: 'bodega' as const,
    product_id: trf.product_id,
    movement_type: 'adjustment' as const,
    sacks_delta: round3(trf.sacks_qty),
    kg_delta: 0,
    unit_delta: 0,
    reference_no: trf.transfer_no,
    notes: `Cancelled transfer returned: ${cleanReason}`,
    actor_name: actor.full_name,
    created_at: now,
  };

  return {
    ...snapshot,
    balances,
    transfers,
    movements: [movement, ...snapshot.movements],
  };
}

export function demoRecordBodegaAudit(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  input: BodegaAuditInput
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'bodega_keeper') {
    throw new Error('Only Owner or Bodega Keeper can audit Bodega stock.');
  }
  const prod = snapshot.products.find(
    (p) => p.id === input.product_id && p.product_line === 'feeds'
  );
  if (!prod || !prod.kg_per_sack) throw new Error('Feed product not found.');

  const now = new Date().toISOString();
  const balances = snapshot.balances.map((b) => ({ ...b }));
  const movements = [...snapshot.movements];
  let movId = nextId(movements);

  let bIdx = balances.findIndex(
    (b) => b.branch_code === 'bodega' && b.product_id === prod.id
  );
  if (bIdx < 0) {
    balances.push({
      id: nextId(balances),
      branch_code: 'bodega',
      product_id: prod.id,
      whole_sacks: 0,
      loose_kg: 0,
      unit_qty: 0,
      updated_at: now,
    });
    bIdx = balances.length - 1;
  }

  if (input.action === 'cycle_count') {
    const actual = Number(input.actual_sacks);
    if (!Number.isFinite(actual) || actual < 0) {
      throw new Error('Actual sack count must be 0 or greater.');
    }
    const prev = balances[bIdx].whole_sacks;
    const delta = round3(actual - prev);
    balances[bIdx].whole_sacks = round3(actual);
    balances[bIdx].updated_at = now;

    movements.unshift({
      id: movId++,
      branch_code: 'bodega',
      product_id: prod.id,
      movement_type: 'cycle_count',
      sacks_delta: delta,
      kg_delta: 0,
      unit_delta: 0,
      reference_no: makeCode('CNT'),
      notes: [
        `Physical count: ${actual} (was ${prev})`,
        input.notes?.trim() || '',
      ]
        .filter(Boolean)
        .join(' — '),
      actor_name: actor.full_name,
      created_at: now,
    });
    return { ...snapshot, balances, movements };
  }

  const damaged = Math.floor(Number(input.damaged_sacks || 0));
  if (damaged <= 0) throw new Error('Damaged sacks must be at least 1.');
  if (balances[bIdx].whole_sacks < damaged) {
    throw new Error(`Insufficient Bodega stock (available: ${balances[bIdx].whole_sacks} sacks).`);
  }
  const expectedKg = damaged * prod.kg_per_sack;
  const salvaged = Math.min(
    Math.max(0, round3(Number(input.salvaged_kg || 0))),
    expectedKg
  );
  const lossKg = round3(expectedKg - salvaged);
  const ref = makeCode('DMG');

  balances[bIdx].whole_sacks = round3(balances[bIdx].whole_sacks - damaged);
  balances[bIdx].updated_at = now;

  movements.unshift({
    id: movId++,
    branch_code: 'bodega',
    product_id: prod.id,
    movement_type: 'damaged_sack',
    sacks_delta: -damaged,
    kg_delta: -lossKg,
    unit_delta: 0,
    reference_no: ref,
    notes: [
      `Torn sack(s): ${damaged} · Salvaged ${salvaged} kg to Panay · Loss ${lossKg} kg`,
      input.notes?.trim() || '',
    ]
      .filter(Boolean)
      .join(' — '),
    actor_name: actor.full_name,
    created_at: now,
  });

  if (salvaged > 0) {
    const pIdx = balances.findIndex(
      (b) => b.branch_code === 'panay' && b.product_id === prod.id
    );
    if (pIdx >= 0) {
      balances[pIdx].loose_kg = round3(balances[pIdx].loose_kg + salvaged);
      balances[pIdx].updated_at = now;
    } else {
      balances.push({
        id: nextId(balances),
        branch_code: 'panay',
        product_id: prod.id,
        whole_sacks: 0,
        loose_kg: salvaged,
        unit_qty: 0,
        updated_at: now,
      });
    }
    movements.unshift({
      id: movId++,
      branch_code: 'panay',
      product_id: prod.id,
      movement_type: 'damaged_sack',
      sacks_delta: 0,
      kg_delta: salvaged,
      unit_delta: 0,
      reference_no: ref,
      notes: `Salvaged ${salvaged} kg loose feed from damaged Bodega sack(s)`,
      actor_name: actor.full_name,
      created_at: now,
    });
  }

  return { ...snapshot, balances, movements };
}

export function demoSaveShiftClosing(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  input: SaveShiftClosingInput
): PosSnapshot {
  const variance = round2(input.counted_cash - input.expected_cash);
  const row: ShiftClosing = {
    id: nextId(snapshot.shiftClosings),
    branch_code: input.branch_code,
    closed_by_name: actor.full_name,
    opening_float: round2(input.opening_float),
    cash_sales: round2(input.cash_sales),
    gcash_sales: round2(input.gcash_sales),
    credit_issued: round2(input.credit_issued),
    utang_collected_cash: round2(input.utang_collected_cash),
    expected_cash: round2(input.expected_cash),
    counted_cash: round2(input.counted_cash),
    variance,
    denominations: input.denominations,
    notes: input.notes?.trim() || null,
    created_at: new Date().toISOString(),
  };
  return {
    ...snapshot,
    shiftClosings: [row, ...snapshot.shiftClosings],
  };
}

export function demoUpdatePontePrice(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  newPrice: number,
  reason = 'Daily market price update'
): PosSnapshot {
  if (actor.role !== 'owner' && actor.role !== 'ponte_cashier') {
    throw new Error('Unauthorized to update vegetable price.');
  }
  const rounded = round2(newPrice);
  if (!Number.isFinite(rounded) || rounded <= 0) {
    throw new Error('Price must be greater than zero.');
  }
  const idx = snapshot.products.findIndex(
    (p) => p.id === productId && p.product_line === 'vegetables'
  );
  if (idx < 0) throw new Error('Vegetable product not found.');
  const target = snapshot.products[idx];

  const products = [...snapshot.products];
  products[idx] = { ...target, unit_price: rounded };

  const audit: PriceChangeAudit = {
    id: nextId(snapshot.priceAudits),
    product_id: target.id,
    product_name: target.name,
    field_name: 'unit_price',
    old_price: target.unit_price,
    new_price: rounded,
    reason: reason.trim() || 'Daily market price update',
    changed_by_name: actor.full_name,
    created_at: new Date().toISOString(),
  };

  return {
    ...snapshot,
    products,
    priceAudits: [audit, ...snapshot.priceAudits],
  };
}

export function demoCreateProduct(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  input: NewProductInput
): PosSnapshot {
  if (actor.role !== 'owner') {
    throw new Error('Only Owner can add new products.');
  }
  const cleanSku = input.sku.trim().toUpperCase();
  if (snapshot.products.some((p) => p.sku.toUpperCase() === cleanSku)) {
    throw new Error(`SKU "${cleanSku}" already exists.`);
  }

  const now = new Date().toISOString();
  const id = nextId(snapshot.products);
  const product: Product = {
    id,
    sku: cleanSku,
    name: input.name.trim(),
    product_line: input.product_line,
    category: input.category.trim(),
    brand: input.brand?.trim() || null,
    kg_per_sack: input.product_line === 'feeds' ? (input.kg_per_sack ?? 50) : null,
    sack_price: input.product_line === 'feeds' ? (input.sack_price ?? 0) : null,
    half_sack_price:
      input.product_line === 'feeds'
        ? (input.half_sack_price ?? round2((input.sack_price ?? 0) / 2))
        : null,
    kilo_price: input.product_line === 'feeds' ? (input.kilo_price ?? 0) : null,
    cost_per_sack:
      input.product_line === 'feeds' ? (input.cost_per_sack ?? 0) : null,
    veg_unit: input.product_line === 'vegetables' ? (input.veg_unit ?? 'kg') : null,
    unit_price:
      input.product_line === 'vegetables' ? (input.unit_price ?? 0) : null,
    cost_per_unit:
      input.product_line === 'vegetables' ? (input.cost_per_unit ?? 0) : null,
    low_stock_threshold: input.low_stock_threshold ?? 5,
    is_active: true,
  };

  const balances = [...snapshot.balances];
  let balId = nextId(balances);
  const initial = Math.max(0, input.initial_stock ?? 0);

  if (product.product_line === 'feeds') {
    balances.push(
      {
        id: balId++,
        branch_code: 'bodega',
        product_id: id,
        whole_sacks: initial,
        loose_kg: 0,
        unit_qty: 0,
        updated_at: now,
      },
      {
        id: balId++,
        branch_code: 'panay',
        product_id: id,
        whole_sacks: 0,
        loose_kg: 0,
        unit_qty: 0,
        updated_at: now,
      }
    );
  } else {
    balances.push({
      id: balId++,
      branch_code: 'ponte',
      product_id: id,
      whole_sacks: 0,
      loose_kg: 0,
      unit_qty: initial,
      updated_at: now,
    });
  }

  return {
    ...snapshot,
    products: [...snapshot.products, product],
    balances,
  };
}

export function demoUpdateProductPricing(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  productId: number,
  updates: Partial<
    Pick<
      Product,
      | 'sack_price'
      | 'half_sack_price'
      | 'kilo_price'
      | 'cost_per_sack'
      | 'unit_price'
      | 'cost_per_unit'
      | 'low_stock_threshold'
      | 'is_active'
    >
  >
): PosSnapshot {
  const idx = snapshot.products.findIndex((p) => p.id === productId);
  if (idx < 0) throw new Error('Product not found.');
  const target = snapshot.products[idx];

  const canEdit =
    actor.role === 'owner' ||
    (actor.role === 'ponte_cashier' && target.product_line === 'vegetables');

  if (!canEdit) {
    throw new Error('Unauthorized to update this product.');
  }

  const products = [...snapshot.products];
  products[idx] = { ...target, ...updates };
  return { ...snapshot, products };
}

export function demoUpdateStaffRole(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  staffId: string,
  role: UserRole,
  isActive: boolean
): PosSnapshot {
  if (actor.role !== 'owner') {
    throw new Error('Only Owner can manage staff roles.');
  }
  const target = snapshot.staff.find((s) => s.id === staffId);
  if (
    target &&
    target.role === 'owner' &&
    target.is_active &&
    (role !== 'owner' || !isActive)
  ) {
    const otherOwners = snapshot.staff.filter(
      (s) => s.id !== staffId && s.role === 'owner' && s.is_active
    );
    if (otherOwners.length === 0) {
      throw new Error('Cannot deactivate or demote the last active Owner account.');
    }
  }
  const branch_code: StaffProfile['branch_code'] =
    role === 'panay_cashier'
      ? 'panay'
      : role === 'bodega_keeper'
        ? 'bodega'
        : role === 'ponte_cashier'
          ? 'ponte'
          : null;

  const staff = snapshot.staff.map((s) =>
    s.id === staffId ? { ...s, role, branch_code, is_active: isActive } : s
  );
  return { ...snapshot, staff };
}

// ============================================================================
// Live Supabase Cloud Service (Tables + Atomic RPCs + Realtime)
// Backward-compatible with both Migration 001 and Migration 002 schemas.
// ============================================================================

const PRODUCT_PUBLIC_COLS =
  'id, sku, name, product_line, category, brand, kg_per_sack, sack_price, half_sack_price, kilo_price, veg_unit, unit_price, low_stock_threshold, is_active';

const SALE_ITEM_PUBLIC_COLS =
  'id, sale_id, product_id, product_name, sale_unit, qty, kg_equivalent, unit_price, line_total';

const SALE_PUBLIC_COLS_V2 = `id, receipt_no, branch_code, cashier_name, customer_name, payment_method, payment_status, subtotal, discount, total, amount_tendered, change_amount, amount_paid, is_voided, voided_at, voided_by_name, void_reason, client_tx_id, notes, created_at, paid_at, items:sale_items(${SALE_ITEM_PUBLIC_COLS})`;

const SALE_PUBLIC_COLS_V1 = `id, receipt_no, branch_code, cashier_name, customer_name, payment_method, payment_status, subtotal, discount, total, amount_tendered, change_amount, notes, created_at, paid_at, items:sale_items(${SALE_ITEM_PUBLIC_COLS})`;

function isMigrationMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    code === '42883' ||
    code === '42P01' ||
    code === '42703' ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export async function fetchSupabaseSnapshot(isOwner = false): Promise<PosSnapshot> {
  const supabase = createClient();

  const [
    productsRes,
    balancesRes,
    transfersRes,
    movementsRes,
    salesResInitial,
    staffRes,
    creditPaymentsRes,
    shiftClosingsRes,
    priceAuditsRes,
  ] = await Promise.all([
    supabase
      .from('products')
      .select(PRODUCT_PUBLIC_COLS)
      .order('id', { ascending: true }),
    supabase.from('inventory_balances').select('*').order('id', { ascending: true }),
    supabase
      .from('stock_transfers')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('inventory_movements')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(250),
    supabase
      .from('sales')
      .select(SALE_PUBLIC_COLS_V2)
      .order('created_at', { ascending: false })
      .limit(200),
    supabase.from('profiles').select('*').order('created_at', { ascending: true }),
    supabase
      .from('credit_payments')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('shift_closings')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('price_change_audit')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  let salesData = salesResInitial.data as Record<string, unknown>[] | null;
  let salesError = salesResInitial.error;

  // Fallback smoothly if Migration 002 columns are not yet applied in Supabase
  if (salesError && isMigrationMissingError(salesError)) {
    const fallbackSales = await supabase
      .from('sales')
      .select(SALE_PUBLIC_COLS_V1)
      .order('created_at', { ascending: false })
      .limit(200);
    salesData = fallbackSales.data as Record<string, unknown>[] | null;
    salesError = fallbackSales.error;
  }

  if (productsRes.error) throw new Error(productsRes.error.message);
  if (balancesRes.error) throw new Error(balancesRes.error.message);
  if (transfersRes.error) throw new Error(transfersRes.error.message);
  if (movementsRes.error) throw new Error(movementsRes.error.message);
  if (salesError) throw new Error(salesError.message);

  // Fetch owner-only cost & profit financials cleanly via secured RPC (with V1 fallback)
  let productCosts: Record<
    string,
    { cost_per_sack?: number | null; cost_per_unit?: number | null }
  > = {};
  let saleProfits: Record<string, number> = {};
  let itemFinancials: Record<
    string,
    { unit_cost?: number; line_profit?: number }
  > = {};

  if (isOwner) {
    const finRes = await supabase.rpc('get_owner_financials');
    if (!finRes.error && finRes.data) {
      const payload = finRes.data as {
        product_costs?: typeof productCosts;
        sale_profits?: typeof saleProfits;
        item_financials?: typeof itemFinancials;
      };
      productCosts = payload.product_costs ?? {};
      saleProfits = payload.sale_profits ?? {};
      itemFinancials = payload.item_financials ?? {};
    } else if (isMigrationMissingError(finRes.error)) {
      const [pCostRes, sProfitRes] = await Promise.all([
        supabase.from('products').select('id, cost_per_sack, cost_per_unit'),
        supabase
          .from('sales')
          .select('id, total_profit, items:sale_items(id, unit_cost, line_profit)')
          .order('created_at', { ascending: false })
          .limit(200),
      ]);
      for (const row of (pCostRes.data ?? []) as Record<string, unknown>[]) {
        productCosts[String(row.id)] = {
          cost_per_sack: row.cost_per_sack == null ? null : Number(row.cost_per_sack),
          cost_per_unit: row.cost_per_unit == null ? null : Number(row.cost_per_unit),
        };
      }
      for (const row of (sProfitRes.data ?? []) as Record<string, unknown>[]) {
        saleProfits[String(row.id)] = Number(row.total_profit ?? 0);
        for (const it of (row.items as Record<string, unknown>[] | undefined) ?? []) {
          itemFinancials[String(it.id)] = {
            unit_cost: Number(it.unit_cost ?? 0),
            line_profit: Number(it.line_profit ?? 0),
          };
        }
      }
    }
  }

  const num = (v: unknown): number => (v == null ? 0 : Number(v));
  const optNum = (v: unknown): number | null => (v == null ? null : Number(v));

  const products: Product[] = (productsRes.data ?? []).map((p: Record<string, unknown>) => {
    const costs = productCosts[String(p.id)];
    return {
      id: Number(p.id),
      sku: String(p.sku),
      name: String(p.name),
      product_line: p.product_line as Product['product_line'],
      category: String(p.category),
      brand: (p.brand as string | null) ?? null,
      kg_per_sack: optNum(p.kg_per_sack),
      sack_price: optNum(p.sack_price),
      half_sack_price: optNum(p.half_sack_price),
      kilo_price: optNum(p.kilo_price),
      cost_per_sack: costs ? optNum(costs.cost_per_sack) : null,
      veg_unit: (p.veg_unit as Product['veg_unit']) ?? null,
      unit_price: optNum(p.unit_price),
      cost_per_unit: costs ? optNum(costs.cost_per_unit) : null,
      low_stock_threshold: num(p.low_stock_threshold),
      is_active: Boolean(p.is_active),
    };
  });

  const balances = (balancesRes.data ?? []).map((b: Record<string, unknown>) => ({
    id: Number(b.id),
    branch_code: b.branch_code as PosSnapshot['balances'][number]['branch_code'],
    product_id: Number(b.product_id),
    whole_sacks: num(b.whole_sacks),
    loose_kg: num(b.loose_kg),
    unit_qty: num(b.unit_qty),
    updated_at: String(b.updated_at),
  }));

  const transfers = (transfersRes.data ?? []).map((t: Record<string, unknown>) => ({
    id: Number(t.id),
    transfer_no: String(t.transfer_no),
    from_branch: t.from_branch as PosSnapshot['transfers'][number]['from_branch'],
    to_branch: t.to_branch as PosSnapshot['transfers'][number]['to_branch'],
    product_id: Number(t.product_id),
    sacks_qty: num(t.sacks_qty),
    status: t.status as PosSnapshot['transfers'][number]['status'],
    notes: (t.notes as string | null) ?? null,
    created_by_name: String(t.created_by_name ?? 'Staff'),
    received_by_name: (t.received_by_name as string | null) ?? null,
    created_at: String(t.created_at),
    received_at: (t.received_at as string | null) ?? null,
  }));

  const movements = (movementsRes.data ?? []).map((m: Record<string, unknown>) => ({
    id: Number(m.id),
    branch_code: m.branch_code as PosSnapshot['movements'][number]['branch_code'],
    product_id: Number(m.product_id),
    movement_type: m.movement_type as PosSnapshot['movements'][number]['movement_type'],
    sacks_delta: num(m.sacks_delta),
    kg_delta: num(m.kg_delta),
    unit_delta: num(m.unit_delta),
    reference_no: (m.reference_no as string | null) ?? null,
    notes: (m.notes as string | null) ?? null,
    actor_name: String(m.actor_name ?? 'Staff'),
    created_at: String(m.created_at),
  }));

  const sales: Sale[] = (salesData ?? []).map((s: Record<string, unknown>) => {
    const id = Number(s.id);
    const total = num(s.total);
    const status = s.payment_status as Sale['payment_status'];
    const amountPaid =
      s.amount_paid != null ? num(s.amount_paid) : status === 'paid' ? total : 0;
    return {
      id,
      receipt_no: String(s.receipt_no),
      branch_code: s.branch_code as Sale['branch_code'],
      cashier_name: String(s.cashier_name ?? 'Cashier'),
      customer_name: (s.customer_name as string | null) ?? null,
      payment_method: s.payment_method as PaymentMethod,
      payment_status: status,
      subtotal: num(s.subtotal),
      discount: num(s.discount),
      total,
      total_profit: isOwner ? num(saleProfits[String(id)]) : 0,
      amount_tendered: num(s.amount_tendered),
      change_amount: num(s.change_amount),
      amount_paid: amountPaid,
      is_voided: Boolean(s.is_voided),
      voided_at: (s.voided_at as string | null) ?? null,
      voided_by_name: (s.voided_by_name as string | null) ?? null,
      void_reason: (s.void_reason as string | null) ?? null,
      client_tx_id: (s.client_tx_id as string | null) ?? null,
      notes: (s.notes as string | null) ?? null,
      created_at: String(s.created_at),
      paid_at: (s.paid_at as string | null) ?? null,
      items: ((s.items as Record<string, unknown>[]) ?? []).map((it) => {
        const itFin = itemFinancials[String(it.id)];
        return {
          id: Number(it.id),
          sale_id: Number(it.sale_id),
          product_id: Number(it.product_id),
          product_name: String(it.product_name),
          sale_unit: it.sale_unit as SaleItem['sale_unit'],
          qty: num(it.qty),
          kg_equivalent: num(it.kg_equivalent),
          unit_price: num(it.unit_price),
          unit_cost: isOwner ? num(itFin?.unit_cost) : 0,
          line_total: num(it.line_total),
          line_profit: isOwner ? num(itFin?.line_profit) : 0,
        };
      }),
    };
  });

  const staff: StaffProfile[] = (staffRes.data ?? []).map(
    (p: Record<string, unknown>) => ({
      id: String(p.id),
      email: String(p.email),
      full_name: String(p.full_name),
      role: p.role as UserRole,
      branch_code: (p.branch_code as StaffProfile['branch_code']) ?? null,
      is_active: Boolean(p.is_active),
    })
  );

  const creditPayments: CreditPayment[] =
    creditPaymentsRes.error && isMigrationMissingError(creditPaymentsRes.error)
      ? []
      : (creditPaymentsRes.data ?? []).map((cp: Record<string, unknown>) => ({
          id: Number(cp.id),
          sale_id: Number(cp.sale_id),
          branch_code: cp.branch_code as CreditPayment['branch_code'],
          amount: num(cp.amount),
          payment_method: cp.payment_method as CreditPayment['payment_method'],
          notes: (cp.notes as string | null) ?? null,
          received_by_name: String(cp.received_by_name ?? 'Staff'),
          created_at: String(cp.created_at),
        }));

  const shiftClosings: ShiftClosing[] =
    shiftClosingsRes.error && isMigrationMissingError(shiftClosingsRes.error)
      ? []
      : (shiftClosingsRes.data ?? []).map((sc: Record<string, unknown>) => ({
          id: Number(sc.id),
          branch_code: sc.branch_code as ShiftClosing['branch_code'],
          closed_by_name: String(sc.closed_by_name ?? 'Staff'),
          opening_float: num(sc.opening_float),
          cash_sales: num(sc.cash_sales),
          gcash_sales: num(sc.gcash_sales),
          credit_issued: num(sc.credit_issued),
          utang_collected_cash: num(sc.utang_collected_cash),
          expected_cash: num(sc.expected_cash),
          counted_cash: num(sc.counted_cash),
          variance: num(sc.variance),
          denominations:
            (sc.denominations as Record<string, number | string>) ?? {},
          notes: (sc.notes as string | null) ?? null,
          created_at: String(sc.created_at),
        }));

  const priceAudits: PriceChangeAudit[] =
    priceAuditsRes.error && isMigrationMissingError(priceAuditsRes.error)
      ? []
      : (priceAuditsRes.data ?? []).map((pa: Record<string, unknown>) => ({
          id: Number(pa.id),
          product_id: Number(pa.product_id),
          product_name: String(pa.product_name),
          field_name: String(pa.field_name),
          old_price: optNum(pa.old_price),
          new_price: num(pa.new_price),
          reason: (pa.reason as string | null) ?? null,
          changed_by_name: String(pa.changed_by_name ?? 'Staff'),
          created_at: String(pa.created_at),
        }));

  return {
    products,
    balances,
    transfers,
    movements,
    sales,
    staff,
    creditPayments,
    shiftClosings,
    priceAudits,
  };
}

export async function supabaseReceiveBodegaStock(
  productId: number,
  sacksQty: number,
  supplierName: string,
  notes: string
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('receive_bodega_stock', {
    p_product_id: productId,
    p_sacks_qty: sacksQty,
    p_supplier_name: supplierName || null,
    p_notes: notes || null,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseDispatchFeedTransfer(
  productId: number,
  sacksQty: number,
  instantReceive: boolean,
  notes: string
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('dispatch_feed_transfer', {
    p_product_id: productId,
    p_sacks_qty: sacksQty,
    p_instant_receive: instantReceive,
    p_notes: notes || null,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseReceiveFeedTransfer(transferId: number) {
  const supabase = createClient();
  const { error } = await supabase.rpc('receive_feed_transfer', {
    p_transfer_id: transferId,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseOpenFeedSack(
  productId: number,
  sacksToOpen: number,
  notes: string
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('open_feed_sack', {
    p_product_id: productId,
    p_sacks_to_open: sacksToOpen,
    p_notes: notes || null,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseAdjustPonteStock(
  productId: number,
  movementType: 'supplier_in' | 'spoilage' | 'adjustment',
  qtyDelta: number,
  notes: string
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('adjust_ponte_stock', {
    p_product_id: productId,
    p_movement_type: movementType,
    p_qty_delta: qtyDelta,
    p_notes: notes || null,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseCompletePosSale(input: CheckoutInput): Promise<number> {
  const supabase = createClient();
  const baseArgs = {
    p_branch_code: input.branch_code,
    p_payment_method: input.payment_method,
    p_customer_name: input.customer_name || null,
    p_discount: input.discount || 0,
    p_amount_tendered: input.amount_tendered || 0,
    p_notes: input.notes || null,
    p_items: input.items,
  };

  let res = await supabase.rpc('complete_pos_sale', {
    ...baseArgs,
    p_client_tx_id: input.client_tx_id ?? null,
  });

  if (res.error && isMigrationMissingError(res.error)) {
    res = await supabase.rpc('complete_pos_sale', baseArgs);
  }

  if (res.error) throw new Error(res.error.message);
  return Number((res.data as { sale_id?: number })?.sale_id ?? 0);
}

export async function supabaseSettleCreditSale(
  saleId: number,
  method: Exclude<PaymentMethod, 'credit'>
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('settle_credit_sale', {
    p_sale_id: saleId,
    p_payment_method: method,
  });
  if (error) throw new Error(error.message);
}

export async function supabaseRecordCreditPayment(
  saleId: number,
  amount: number,
  method: Exclude<PaymentMethod, 'credit'>,
  notes: string
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('record_credit_payment', {
    p_sale_id: saleId,
    p_amount: amount,
    p_payment_method: method,
    p_notes: notes || null,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      throw new Error(
        'Run supabase/migrations/002_security_and_pos_pro.sql in Supabase SQL Editor to enable partial Utang payments.'
      );
    }
    throw new Error(error.message);
  }
}

export async function supabaseVoidPosSale(saleId: number, reason: string) {
  const supabase = createClient();
  const { error } = await supabase.rpc('void_pos_sale', {
    p_sale_id: saleId,
    p_reason: reason,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      throw new Error(
        'Run supabase/migrations/002_security_and_pos_pro.sql in Supabase SQL Editor to enable Receipt Void & Return.'
      );
    }
    throw new Error(error.message);
  }
}

export async function supabaseCancelFeedTransfer(transferId: number, reason: string) {
  const supabase = createClient();
  const { error } = await supabase.rpc('cancel_feed_transfer', {
    p_transfer_id: transferId,
    p_reason: reason || null,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      throw new Error(
        'Run supabase/migrations/002_security_and_pos_pro.sql in Supabase SQL Editor to enable Cancel Transfer.'
      );
    }
    throw new Error(error.message);
  }
}

export async function supabaseRecordBodegaAudit(input: BodegaAuditInput) {
  const supabase = createClient();
  const { error } = await supabase.rpc('record_bodega_audit', {
    p_product_id: input.product_id,
    p_action: input.action,
    p_actual_sacks: input.actual_sacks ?? null,
    p_damaged_sacks: input.damaged_sacks ?? null,
    p_salvaged_kg: input.salvaged_kg ?? 0,
    p_notes: input.notes || null,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      throw new Error(
        'Run supabase/migrations/002_security_and_pos_pro.sql in Supabase SQL Editor to enable Bodega Audits.'
      );
    }
    throw new Error(error.message);
  }
}

export async function supabaseSaveShiftClosing(input: SaveShiftClosingInput) {
  const supabase = createClient();
  const { error } = await supabase.rpc('save_shift_closing', {
    p_branch_code: input.branch_code,
    p_opening_float: input.opening_float,
    p_cash_sales: input.cash_sales,
    p_gcash_sales: input.gcash_sales,
    p_credit_issued: input.credit_issued,
    p_utang_collected_cash: input.utang_collected_cash,
    p_expected_cash: input.expected_cash,
    p_counted_cash: input.counted_cash,
    p_denominations: input.denominations,
    p_notes: input.notes || null,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      throw new Error(
        'Run supabase/migrations/002_security_and_pos_pro.sql in Supabase SQL Editor to save Z-Readings.'
      );
    }
    throw new Error(error.message);
  }
}

export async function supabaseUpdatePontePrice(
  productId: number,
  newPrice: number,
  reason = ''
) {
  const supabase = createClient();
  const { error } = await supabase.rpc('update_ponte_price', {
    p_product_id: productId,
    p_new_price: newPrice,
    p_reason: reason || null,
  });
  if (error) {
    if (isMigrationMissingError(error)) {
      await supabaseUpdateProductPricing(productId, { unit_price: newPrice });
      return;
    }
    throw new Error(error.message);
  }
}

export async function supabaseCreateProduct(input: NewProductInput) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('products')
    .insert({
      sku: input.sku.trim().toUpperCase(),
      name: input.name.trim(),
      product_line: input.product_line,
      category: input.category.trim(),
      brand: input.brand?.trim() || null,
      kg_per_sack: input.product_line === 'feeds' ? (input.kg_per_sack ?? 50) : null,
      sack_price: input.product_line === 'feeds' ? (input.sack_price ?? 0) : null,
      half_sack_price:
        input.product_line === 'feeds'
          ? (input.half_sack_price ?? round2((input.sack_price ?? 0) / 2))
          : null,
      kilo_price: input.product_line === 'feeds' ? (input.kilo_price ?? 0) : null,
      cost_per_sack:
        input.product_line === 'feeds' ? (input.cost_per_sack ?? 0) : null,
      veg_unit: input.product_line === 'vegetables' ? (input.veg_unit ?? 'kg') : null,
      unit_price:
        input.product_line === 'vegetables' ? (input.unit_price ?? 0) : null,
      cost_per_unit:
        input.product_line === 'vegetables' ? (input.cost_per_unit ?? 0) : null,
      low_stock_threshold: input.low_stock_threshold ?? 5,
    })
    .select('id')
    .single();

  if (error) throw new Error(error.message);

  const initial = Math.max(0, input.initial_stock ?? 0);
  if (data?.id && initial > 0) {
    if (input.product_line === 'feeds') {
      await supabaseReceiveBodegaStock(data.id, initial, 'Initial Stock', 'Created from Catalog');
    } else {
      await supabaseAdjustPonteStock(data.id, 'supplier_in', initial, 'Initial Stock');
    }
  }
}

export async function supabaseUpdateProductPricing(
  productId: number,
  updates: Partial<
    Pick<
      Product,
      | 'sack_price'
      | 'half_sack_price'
      | 'kilo_price'
      | 'cost_per_sack'
      | 'unit_price'
      | 'cost_per_unit'
      | 'low_stock_threshold'
      | 'is_active'
    >
  >
) {
  const supabase = createClient();
  const { error } = await supabase
    .from('products')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', productId);
  if (error) throw new Error(error.message);
}

export async function supabaseUpdateStaffRole(
  staffId: string,
  role: UserRole,
  isActive: boolean
) {
  const supabase = createClient();
  const branch_code: StaffProfile['branch_code'] =
    role === 'panay_cashier'
      ? 'panay'
      : role === 'bodega_keeper'
        ? 'bodega'
        : role === 'ponte_cashier'
          ? 'ponte'
          : null;
  const { error } = await supabase
    .from('profiles')
    .update({ role, branch_code, is_active: isActive, updated_at: new Date().toISOString() })
    .eq('id', staffId);
  if (error) throw new Error(error.message);
}
