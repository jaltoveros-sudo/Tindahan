export type BranchCode = 'bodega' | 'panay' | 'ponte';

export type UserRole =
  | 'owner'
  | 'panay_cashier'
  | 'bodega_keeper'
  | 'ponte_cashier';

export type ProductLine = 'feeds' | 'vegetables';

export type VegUnit = 'kg' | 'bundle' | 'piece' | 'sack';

export type SaleUnit = 'sack' | 'half_sack' | 'kg' | 'bundle' | 'piece';

export type PaymentMethod = 'cash' | 'gcash' | 'credit';

export type PaymentStatus = 'paid' | 'unpaid';

export type TransferStatus = 'in_transit' | 'received' | 'cancelled';

export type MovementType =
  | 'supplier_in'
  | 'transfer_out'
  | 'transfer_in'
  | 'sack_open'
  | 'sale'
  | 'spoilage'
  | 'adjustment';

export type WorkspaceTab =
  | 'dashboard'
  | 'panay'
  | 'bodega'
  | 'ponte'
  | 'sales'
  | 'closing'
  | 'catalog'
  | 'staff'
  | 'setup';

export interface QueuedOfflineSale {
  local_id: string;
  queued_at: string;
  input: CheckoutInput;
  preview_receipt_no: string;
  preview_total: number;
}

export interface StaffProfile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  branch_code: BranchCode | null;
  is_active: boolean;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  product_line: ProductLine;
  category: string;
  brand: string | null;
  kg_per_sack: number | null;
  sack_price: number | null;
  half_sack_price: number | null;
  kilo_price: number | null;
  cost_per_sack: number | null;
  veg_unit: VegUnit | null;
  unit_price: number | null;
  cost_per_unit: number | null;
  low_stock_threshold: number;
  is_active: boolean;
}

export interface InventoryBalance {
  id: number;
  branch_code: BranchCode;
  product_id: number;
  whole_sacks: number;
  loose_kg: number;
  unit_qty: number;
  updated_at: string;
}

export interface StockTransfer {
  id: number;
  transfer_no: string;
  from_branch: BranchCode;
  to_branch: BranchCode;
  product_id: number;
  sacks_qty: number;
  status: TransferStatus;
  notes: string | null;
  created_by_name: string;
  received_by_name: string | null;
  created_at: string;
  received_at: string | null;
}

export interface InventoryMovement {
  id: number;
  branch_code: BranchCode;
  product_id: number;
  movement_type: MovementType;
  sacks_delta: number;
  kg_delta: number;
  unit_delta: number;
  reference_no: string | null;
  notes: string | null;
  actor_name: string;
  created_at: string;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  product_name: string;
  sale_unit: SaleUnit;
  qty: number;
  kg_equivalent: number;
  unit_price: number;
  unit_cost: number;
  line_total: number;
  line_profit: number;
}

export interface Sale {
  id: number;
  receipt_no: string;
  branch_code: 'panay' | 'ponte';
  cashier_name: string;
  customer_name: string | null;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  subtotal: number;
  discount: number;
  total: number;
  total_profit: number;
  amount_tendered: number;
  change_amount: number;
  notes: string | null;
  created_at: string;
  paid_at: string | null;
  items: SaleItem[];
}

export interface CartItem {
  key: string;
  product_id: number;
  product_name: string;
  sku: string;
  sale_unit: SaleUnit;
  qty: number;
  unit_price: number;
  kg_per_sack: number | null;
}

export interface PosSnapshot {
  products: Product[];
  balances: InventoryBalance[];
  transfers: StockTransfer[];
  movements: InventoryMovement[];
  sales: Sale[];
  staff: StaffProfile[];
}

export interface CheckoutInput {
  branch_code: 'panay' | 'ponte';
  payment_method: PaymentMethod;
  customer_name?: string;
  discount: number;
  amount_tendered: number;
  notes?: string;
  items: Array<{
    product_id: number;
    sale_unit: SaleUnit;
    qty: number;
  }>;
}

export interface NewProductInput {
  sku: string;
  name: string;
  product_line: ProductLine;
  category: string;
  brand?: string | null;
  kg_per_sack?: number | null;
  sack_price?: number | null;
  half_sack_price?: number | null;
  kilo_price?: number | null;
  cost_per_sack?: number | null;
  veg_unit?: VegUnit | null;
  unit_price?: number | null;
  cost_per_unit?: number | null;
  low_stock_threshold: number;
  initial_stock?: number;
}

export const ROLE_META: Record<
  UserRole,
  {
    label: string;
    shortLabel: string;
    branchLabel: string;
    defaultTab: WorkspaceTab;
    allowedTabs: WorkspaceTab[];
    badgeClass: string;
    accentClass: string;
  }
> = {
  owner: {
    label: 'Owner / Admin',
    shortLabel: 'Owner',
    branchLabel: 'All Branches (Panay • Bodega • Ponte)',
    defaultTab: 'dashboard',
    allowedTabs: [
      'dashboard',
      'panay',
      'bodega',
      'ponte',
      'sales',
      'closing',
      'catalog',
      'staff',
      'setup',
    ],
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    accentClass: 'bg-slate-900',
  },
  panay_cashier: {
    label: 'Panay Cashier',
    shortLabel: 'Panay',
    branchLabel: 'Panay · Feeds POS',
    defaultTab: 'panay',
    allowedTabs: ['panay', 'sales', 'closing'],
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
    accentClass: 'bg-amber-500',
  },
  bodega_keeper: {
    label: 'Bodega Keeper',
    shortLabel: 'Bodega',
    branchLabel: 'Bodega · Warehouse',
    defaultTab: 'bodega',
    allowedTabs: ['bodega'],
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
    accentClass: 'bg-blue-600',
  },
  ponte_cashier: {
    label: 'Ponte Cashier',
    shortLabel: 'Ponte',
    branchLabel: 'Ponte · Vegetables POS',
    defaultTab: 'ponte',
    allowedTabs: ['ponte', 'sales', 'closing'],
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    accentClass: 'bg-emerald-600',
  },
};

export function canAccessTab(role: UserRole, tab: WorkspaceTab): boolean {
  return ROLE_META[role].allowedTabs.includes(tab);
}
