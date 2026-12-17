import { createClient } from '@/lib/supabase/client';
import { createDemoSeedSnapshot } from '@/lib/demo-seed';
import { round2, round3 } from '@/lib/format';
import type {
  CheckoutInput,
  NewProductInput,
  PaymentMethod,
  PosSnapshot,
  Product,
  Sale,
  SaleItem,
  StaffProfile,
  UserRole,
} from '@/types/pos';

const DEMO_STORAGE_KEY = 'agripos_unified_snapshot_v1';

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
    return JSON.parse(raw) as PosSnapshot;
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

  const discount = Math.max(0, round2(input.discount || 0));
  const total = Math.max(0, round2(subtotal - discount));
  const finalProfit = round2(totalProfit - discount);
  const paymentStatus = input.payment_method === 'credit' ? 'unpaid' : 'paid';
  const amountTendered =
    input.payment_method === 'credit'
      ? 0
      : Math.max(total, round2(input.amount_tendered || total));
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

export function demoSettleCreditSale(
  snapshot: PosSnapshot,
  actor: StaffProfile,
  saleId: number,
  method: Exclude<PaymentMethod, 'credit'>
): PosSnapshot {
  const idx = snapshot.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) throw new Error('Sale record not found.');
  const sale = snapshot.sales[idx];
  if (
    actor.role !== 'owner' &&
    !(actor.role === 'panay_cashier' && sale.branch_code === 'panay') &&
    !(actor.role === 'ponte_cashier' && sale.branch_code === 'ponte')
  ) {
    throw new Error('Unauthorized to settle this credit sale.');
  }

  const sales = [...snapshot.sales];
  sales[idx] = {
    ...sale,
    payment_status: 'paid',
    payment_method: method,
    amount_tendered: sale.total,
    paid_at: new Date().toISOString(),
  };

  return { ...snapshot, sales };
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
// ============================================================================

export async function fetchSupabaseSnapshot(): Promise<PosSnapshot> {
  const supabase = createClient();

  const [productsRes, balancesRes, transfersRes, movementsRes, salesRes, staffRes] =
    await Promise.all([
      supabase.from('products').select('*').order('id', { ascending: true }),
      supabase.from('inventory_balances').select('*').order('id', { ascending: true }),
      supabase
        .from('stock_transfers')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('inventory_movements')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('sales')
        .select('*, items:sale_items(*)')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase.from('profiles').select('*').order('created_at', { ascending: true }),
    ]);

  if (productsRes.error) throw new Error(productsRes.error.message);
  if (balancesRes.error) throw new Error(balancesRes.error.message);
  if (transfersRes.error) throw new Error(transfersRes.error.message);
  if (movementsRes.error) throw new Error(movementsRes.error.message);
  if (salesRes.error) throw new Error(salesRes.error.message);

  // Convert Postgres numeric strings cleanly to JS numbers
  const num = (v: unknown): number => (v == null ? 0 : Number(v));
  const optNum = (v: unknown): number | null => (v == null ? null : Number(v));

  const products: Product[] = (productsRes.data ?? []).map((p: Record<string, unknown>) => ({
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
    cost_per_sack: optNum(p.cost_per_sack),
    veg_unit: (p.veg_unit as Product['veg_unit']) ?? null,
    unit_price: optNum(p.unit_price),
    cost_per_unit: optNum(p.cost_per_unit),
    low_stock_threshold: num(p.low_stock_threshold),
    is_active: Boolean(p.is_active),
  }));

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

  const sales: Sale[] = (salesRes.data ?? []).map((s: Record<string, unknown>) => ({
    id: Number(s.id),
    receipt_no: String(s.receipt_no),
    branch_code: s.branch_code as Sale['branch_code'],
    cashier_name: String(s.cashier_name ?? 'Cashier'),
    customer_name: (s.customer_name as string | null) ?? null,
    payment_method: s.payment_method as PaymentMethod,
    payment_status: s.payment_status as Sale['payment_status'],
    subtotal: num(s.subtotal),
    discount: num(s.discount),
    total: num(s.total),
    total_profit: num(s.total_profit),
    amount_tendered: num(s.amount_tendered),
    change_amount: num(s.change_amount),
    notes: (s.notes as string | null) ?? null,
    created_at: String(s.created_at),
    paid_at: (s.paid_at as string | null) ?? null,
    items: ((s.items as Record<string, unknown>[]) ?? []).map((it) => ({
      id: Number(it.id),
      sale_id: Number(it.sale_id),
      product_id: Number(it.product_id),
      product_name: String(it.product_name),
      sale_unit: it.sale_unit as SaleItem['sale_unit'],
      qty: num(it.qty),
      kg_equivalent: num(it.kg_equivalent),
      unit_price: num(it.unit_price),
      unit_cost: num(it.unit_cost),
      line_total: num(it.line_total),
      line_profit: num(it.line_profit),
    })),
  }));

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

  return { products, balances, transfers, movements, sales, staff };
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
  const { data, error } = await supabase.rpc('complete_pos_sale', {
    p_branch_code: input.branch_code,
    p_payment_method: input.payment_method,
    p_customer_name: input.customer_name || null,
    p_discount: input.discount || 0,
    p_amount_tendered: input.amount_tendered || 0,
    p_notes: input.notes || null,
    p_items: input.items,
  });
  if (error) throw new Error(error.message);
  return Number((data as { sale_id?: number })?.sale_id ?? 0);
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
