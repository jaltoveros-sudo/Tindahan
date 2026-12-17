-- ============================================================================
-- AgriPOS Unified System: Panay (Feeds POS) • Bodega (Warehouse) • Ponte (Veg)
-- PostgreSQL / Supabase Migration 001 — Schema, Indexes, RLS, Atomic RPCs
-- ============================================================================

-- 1. Private schema for non-exposed RLS helper functions
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- 2. Branches (Fixed 3 operational locations in one unified system)
create table if not exists public.branches (
  code text primary key check (code in ('bodega', 'panay', 'ponte')),
  name text not null,
  branch_type text not null check (branch_type in ('warehouse', 'feeds_pos', 'vegetables_pos')),
  location text not null,
  created_at timestamptz not null default now()
);

insert into public.branches (code, name, branch_type, location)
values
  ('bodega', 'Bodega — Feeds Warehouse', 'warehouse', 'Main Feeds Bodega'),
  ('panay',  'Panay — Feeds POS',        'feeds_pos', 'Panay Branch'),
  ('ponte',  'Ponte — Vegetables POS',   'vegetables_pos', 'Ponte Market Stall')
on conflict (code) do nothing;

-- 3. Staff Profiles & Roles (Role-based access control)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null,
  role text not null check (role in ('owner', 'panay_cashier', 'bodega_keeper', 'ponte_cashier')),
  branch_code text references public.branches (code),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_idx on public.profiles (role);
create index if not exists profiles_branch_code_idx on public.profiles (branch_code);

-- Private helper functions for fast cached RLS evaluation
-- Explicitly checks auth.uid() inside the function and uses empty search_path.
create or replace function private.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.is_active = true
  limit 1;
$$;

create or replace function private.current_user_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p.full_name, p.email, 'Staff')
  from public.profiles p
  where p.id = (select auth.uid())
  limit 1;
$$;

revoke execute on function private.current_user_role() from public, anon;
grant execute on function private.current_user_role() to authenticated, service_role;

revoke execute on function private.current_user_name() from public, anon;
grant execute on function private.current_user_name() to authenticated, service_role;

-- Trigger to auto-create profile on Supabase Auth user signup.
-- SECURITY: Never trust raw_user_meta_data for roles; only raw_app_meta_data (admin-controlled)
-- or promote the very first registered user to 'owner'.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_count bigint;
  v_app_role text;
  v_role text;
  v_branch text;
  v_full_name text;
begin
  select count(*) into v_existing_count from public.profiles;

  v_app_role := new.raw_app_meta_data ->> 'role';
  if v_app_role in ('owner', 'panay_cashier', 'bodega_keeper', 'ponte_cashier') then
    v_role := v_app_role;
  elsif v_existing_count = 0 then
    v_role := 'owner';
  else
    v_role := 'panay_cashier';
  end if;

  v_branch := case v_role
    when 'panay_cashier' then 'panay'
    when 'bodega_keeper' then 'bodega'
    when 'ponte_cashier' then 'ponte'
    else null
  end;

  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'staff'), '@', 1)
  );

  insert into public.profiles (id, email, full_name, role, branch_code)
  values (new.id, coalesce(new.email, ''), v_full_name, v_role, v_branch)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 4. Unified Products Catalog (Feeds + Vegetables)
create table if not exists public.products (
  id bigint generated always as identity primary key,
  sku text not null unique,
  name text not null,
  product_line text not null check (product_line in ('feeds', 'vegetables')),
  category text not null,
  brand text,
  -- Feeds Sack-to-Kilo Conversion Fields
  kg_per_sack numeric(10,3) check (kg_per_sack is null or kg_per_sack > 0),
  sack_price numeric(12,2) check (sack_price is null or sack_price >= 0),
  half_sack_price numeric(12,2) check (half_sack_price is null or half_sack_price >= 0),
  kilo_price numeric(12,2) check (kilo_price is null or kilo_price >= 0),
  cost_per_sack numeric(12,2) check (cost_per_sack is null or cost_per_sack >= 0),
  -- Vegetables Unit Pricing Fields
  veg_unit text check (veg_unit is null or veg_unit in ('kg', 'bundle', 'piece', 'sack')),
  unit_price numeric(12,2) check (unit_price is null or unit_price >= 0),
  cost_per_unit numeric(12,2) check (cost_per_unit is null or cost_per_unit >= 0),
  -- Alert threshold (sacks for feeds, units for vegetables)
  low_stock_threshold numeric(12,3) not null default 5 check (low_stock_threshold >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_line_fields_check check (
    (product_line = 'feeds' and kg_per_sack is not null and sack_price is not null and kilo_price is not null)
    or
    (product_line = 'vegetables' and veg_unit is not null and unit_price is not null)
  )
);

create index if not exists products_line_active_idx on public.products (product_line, is_active);

-- 5. Inventory Balances (Live Stock per Branch & Product)
create table if not exists public.inventory_balances (
  id bigint generated always as identity primary key,
  branch_code text not null references public.branches (code),
  product_id bigint not null references public.products (id) on delete cascade,
  whole_sacks numeric(12,3) not null default 0 check (whole_sacks >= 0),
  loose_kg numeric(12,3) not null default 0 check (loose_kg >= 0),
  unit_qty numeric(12,3) not null default 0 check (unit_qty >= 0),
  updated_at timestamptz not null default now(),
  unique (branch_code, product_id)
);

create index if not exists inventory_balances_branch_idx on public.inventory_balances (branch_code);
create index if not exists inventory_balances_product_idx on public.inventory_balances (product_id);

-- 6. Stock Transfers (Bodega -> Panay Feeds Replenishment)
create table if not exists public.stock_transfers (
  id bigint generated always as identity primary key,
  transfer_no text not null unique,
  from_branch text not null default 'bodega' references public.branches (code),
  to_branch text not null default 'panay' references public.branches (code),
  product_id bigint not null references public.products (id),
  sacks_qty numeric(12,3) not null check (sacks_qty > 0),
  status text not null default 'in_transit' check (status in ('in_transit', 'received', 'cancelled')),
  notes text,
  created_by uuid references auth.users (id),
  created_by_name text not null default 'Staff',
  received_by uuid references auth.users (id),
  received_by_name text,
  created_at timestamptz not null default now(),
  received_at timestamptz
);

create index if not exists stock_transfers_product_idx on public.stock_transfers (product_id);
create index if not exists stock_transfers_status_created_idx on public.stock_transfers (status, created_at desc);
create index if not exists stock_transfers_from_to_idx on public.stock_transfers (from_branch, to_branch);

-- 7. Immutable Inventory Movements Ledger
create table if not exists public.inventory_movements (
  id bigint generated always as identity primary key,
  branch_code text not null references public.branches (code),
  product_id bigint not null references public.products (id),
  movement_type text not null check (
    movement_type in ('supplier_in', 'transfer_out', 'transfer_in', 'sack_open', 'sale', 'spoilage', 'adjustment')
  ),
  sacks_delta numeric(12,3) not null default 0,
  kg_delta numeric(12,3) not null default 0,
  unit_delta numeric(12,3) not null default 0,
  reference_no text,
  notes text,
  actor_id uuid references auth.users (id),
  actor_name text not null default 'Staff',
  created_at timestamptz not null default now()
);

create index if not exists inventory_movements_branch_created_idx on public.inventory_movements (branch_code, created_at desc);
create index if not exists inventory_movements_product_idx on public.inventory_movements (product_id);

-- 8. Sales Transactions & Line Items (Panay Feeds POS & Ponte Vegetables POS)
create table if not exists public.sales (
  id bigint generated always as identity primary key,
  receipt_no text not null unique,
  branch_code text not null references public.branches (code) check (branch_code in ('panay', 'ponte')),
  cashier_id uuid references auth.users (id),
  cashier_name text not null default 'Cashier',
  customer_name text,
  payment_method text not null check (payment_method in ('cash', 'gcash', 'credit')),
  payment_status text not null default 'paid' check (payment_status in ('paid', 'unpaid')),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  total numeric(12,2) not null check (total >= 0),
  total_profit numeric(12,2) not null default 0,
  amount_tendered numeric(12,2) not null default 0 check (amount_tendered >= 0),
  change_amount numeric(12,2) not null default 0 check (change_amount >= 0),
  notes text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists sales_branch_created_idx on public.sales (branch_code, created_at desc);
create index if not exists sales_payment_status_idx on public.sales (payment_status) where payment_status = 'unpaid';
create index if not exists sales_cashier_idx on public.sales (cashier_id);

create table if not exists public.sale_items (
  id bigint generated always as identity primary key,
  sale_id bigint not null references public.sales (id) on delete cascade,
  product_id bigint not null references public.products (id),
  product_name text not null,
  sale_unit text not null check (sale_unit in ('sack', 'half_sack', 'kg', 'bundle', 'piece')),
  qty numeric(12,3) not null check (qty > 0),
  kg_equivalent numeric(12,3) not null default 0,
  unit_price numeric(12,2) not null check (unit_price >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  line_profit numeric(12,2) not null default 0
);

create index if not exists sale_items_sale_id_idx on public.sale_items (sale_id);
create index if not exists sale_items_product_id_idx on public.sale_items (product_id);

-- ============================================================================
-- 9. Explicit Grants & Row Level Security (RLS)
-- ============================================================================

-- Revoke broad anon access; require authentication for all operational data
revoke all on public.branches from anon;
revoke all on public.profiles from anon;
revoke all on public.products from anon;
revoke all on public.inventory_balances from anon;
revoke all on public.stock_transfers from anon;
revoke all on public.inventory_movements from anon;
revoke all on public.sales from anon;
revoke all on public.sale_items from anon;

grant select on public.branches to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select on public.inventory_balances to authenticated;
grant select on public.stock_transfers to authenticated;
grant select on public.inventory_movements to authenticated;
grant select on public.sales to authenticated;
grant select on public.sale_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Enable RLS on EVERY exposed public table
alter table public.branches enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.inventory_balances enable row level security;
alter table public.stock_transfers enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

-- BRANCHES policies
drop policy if exists "Authenticated staff can view branches" on public.branches;
create policy "Authenticated staff can view branches"
  on public.branches for select
  to authenticated
  using ((select private.current_user_role()) is not null);

-- PROFILES policies
drop policy if exists "Users view own profile and owners view all" on public.profiles;
create policy "Users view own profile and owners view all"
  on public.profiles for select
  to authenticated
  using (
    id = (select auth.uid())
    or (select private.current_user_role()) = 'owner'
  );

drop policy if exists "Owners can manage staff roles and profiles" on public.profiles;
create policy "Owners can manage staff roles and profiles"
  on public.profiles for update
  to authenticated
  using ((select private.current_user_role()) = 'owner')
  with check ((select private.current_user_role()) = 'owner');

-- PRODUCTS policies
drop policy if exists "Staff view products relevant to their operation" on public.products;
create policy "Staff view products relevant to their operation"
  on public.products for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) in ('panay_cashier', 'bodega_keeper') and product_line = 'feeds')
    or ((select private.current_user_role()) = 'ponte_cashier' and product_line = 'vegetables')
  );

drop policy if exists "Owners can manage all products" on public.products;
create policy "Owners can manage all products"
  on public.products for insert
  to authenticated
  with check ((select private.current_user_role()) = 'owner');

drop policy if exists "Owners and Ponte cashier can update product pricing" on public.products;
create policy "Owners and Ponte cashier can update product pricing"
  on public.products for update
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'ponte_cashier' and product_line = 'vegetables')
  )
  with check (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'ponte_cashier' and product_line = 'vegetables')
  );

drop policy if exists "Owners can delete products" on public.products;
create policy "Owners can delete products"
  on public.products for delete
  to authenticated
  using ((select private.current_user_role()) = 'owner');

-- INVENTORY BALANCES policies (writes go through atomic RPCs below!)
drop policy if exists "Role-scoped inventory visibility" on public.inventory_balances;
create policy "Role-scoped inventory visibility"
  on public.inventory_balances for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'bodega_keeper' and branch_code in ('bodega', 'panay'))
    or ((select private.current_user_role()) = 'panay_cashier' and branch_code = 'panay')
    or ((select private.current_user_role()) = 'ponte_cashier' and branch_code = 'ponte')
  );

-- STOCK TRANSFERS policies (Bodega <-> Panay + Owner)
drop policy if exists "Feeds staff and owner view transfers" on public.stock_transfers;
create policy "Feeds staff and owner view transfers"
  on public.stock_transfers for select
  to authenticated
  using ((select private.current_user_role()) in ('owner', 'bodega_keeper', 'panay_cashier'));

-- INVENTORY MOVEMENTS policies
drop policy if exists "Role-scoped inventory movement visibility" on public.inventory_movements;
create policy "Role-scoped inventory movement visibility"
  on public.inventory_movements for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'bodega_keeper' and branch_code in ('bodega', 'panay'))
    or ((select private.current_user_role()) = 'panay_cashier' and branch_code = 'panay')
    or ((select private.current_user_role()) = 'ponte_cashier' and branch_code = 'ponte')
  );

-- SALES & SALE ITEMS policies
drop policy if exists "Role-scoped sales visibility" on public.sales;
create policy "Role-scoped sales visibility"
  on public.sales for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'panay_cashier' and branch_code = 'panay')
    or ((select private.current_user_role()) = 'ponte_cashier' and branch_code = 'ponte')
  );

drop policy if exists "Role-scoped sale items visibility" on public.sale_items;
create policy "Role-scoped sale items visibility"
  on public.sale_items for select
  to authenticated
  using (
    exists (
      select 1 from public.sales s
      where s.id = sale_id
        and (
          (select private.current_user_role()) = 'owner'
          or ((select private.current_user_role()) = 'panay_cashier' and s.branch_code = 'panay')
          or ((select private.current_user_role()) = 'ponte_cashier' and s.branch_code = 'ponte')
        )
    )
  );

-- ============================================================================
-- 10. Atomic Transactional RPCs (Deadlock-Safe, Role-Verified, Ledger-Logged)
-- ============================================================================

-- 10A. Bodega: Receive Supplier Delivery (Feeds Sacks In)
create or replace function public.receive_bodega_stock(
  p_product_id bigint,
  p_sacks_qty numeric,
  p_supplier_name text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_line text;
  v_ref text;
begin
  if auth.uid() is null or v_role not in ('owner', 'bodega_keeper') then
    raise exception 'Unauthorized: only Owner or Bodega Keeper can receive warehouse stock';
  end if;

  if p_sacks_qty is null or p_sacks_qty <= 0 then
    raise exception 'Sacks quantity must be greater than zero';
  end if;

  select product_line into v_line from public.products where id = p_product_id;
  if v_line is distinct from 'feeds' then
    raise exception 'Only feeds products can be stored in Bodega';
  end if;

  v_ref := 'DEL-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS');

  insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
  values ('bodega', p_product_id, p_sacks_qty, 0, 0)
  on conflict (branch_code, product_id)
  do update set
    whole_sacks = public.inventory_balances.whole_sacks + excluded.whole_sacks,
    updated_at = now();

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
  )
  values (
    'bodega',
    p_product_id,
    'supplier_in',
    p_sacks_qty,
    v_ref,
    concat_ws(' — ', nullif(trim(p_supplier_name), ''), nullif(trim(p_notes), '')),
    auth.uid(),
    v_actor_name
  );

  return jsonb_build_object('ok', true, 'reference_no', v_ref);
end;
$$;

revoke execute on function public.receive_bodega_stock(bigint, numeric, text, text) from public, anon;
grant execute on function public.receive_bodega_stock(bigint, numeric, text, text) to authenticated;

-- 10B. Bodega -> Panay: Dispatch Feed Sacks Transfer (In-Transit or Instant Receive)
create or replace function public.dispatch_feed_transfer(
  p_product_id bigint,
  p_sacks_qty numeric,
  p_instant_receive boolean default false,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_bodega_sacks numeric;
  v_transfer_no text;
  v_transfer_id bigint;
begin
  if auth.uid() is null or v_role not in ('owner', 'bodega_keeper') then
    raise exception 'Unauthorized: only Owner or Bodega Keeper can transfer feeds';
  end if;

  if p_sacks_qty is null or p_sacks_qty <= 0 then
    raise exception 'Transfer quantity must be greater than zero';
  end if;

  -- Lock Bodega balance row first
  select whole_sacks into v_bodega_sacks
  from public.inventory_balances
  where branch_code = 'bodega' and product_id = p_product_id
  for update;

  if coalesce(v_bodega_sacks, 0) < p_sacks_qty then
    raise exception 'Insufficient Bodega stock (available: % sacks)', coalesce(v_bodega_sacks, 0);
  end if;

  v_transfer_no := 'TRF-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS') || '-' || lpad((floor(random() * 900 + 100))::text, 3, '0');

  update public.inventory_balances
  set whole_sacks = whole_sacks - p_sacks_qty,
      updated_at = now()
  where branch_code = 'bodega' and product_id = p_product_id;

  insert into public.stock_transfers (
    transfer_no, from_branch, to_branch, product_id, sacks_qty, status, notes,
    created_by, created_by_name,
    received_by, received_by_name, received_at
  )
  values (
    v_transfer_no, 'bodega', 'panay', p_product_id, p_sacks_qty,
    case when p_instant_receive then 'received' else 'in_transit' end,
    nullif(trim(p_notes), ''),
    auth.uid(), v_actor_name,
    case when p_instant_receive then auth.uid() else null end,
    case when p_instant_receive then v_actor_name else null end,
    case when p_instant_receive then now() else null end
  )
  returning id into v_transfer_id;

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
  )
  values (
    'bodega', p_product_id, 'transfer_out', -p_sacks_qty, v_transfer_no,
    coalesce(nullif(trim(p_notes), ''), 'Transferred to Panay'),
    auth.uid(), v_actor_name
  );

  if p_instant_receive then
    insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
    values ('panay', p_product_id, p_sacks_qty, 0, 0)
    on conflict (branch_code, product_id)
    do update set
      whole_sacks = public.inventory_balances.whole_sacks + excluded.whole_sacks,
      updated_at = now();

    insert into public.inventory_movements (
      branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
    )
    values (
      'panay', p_product_id, 'transfer_in', p_sacks_qty, v_transfer_no,
      'Instant receive from Bodega',
      auth.uid(), v_actor_name
    );
  end if;

  return jsonb_build_object('ok', true, 'transfer_id', v_transfer_id, 'transfer_no', v_transfer_no);
end;
$$;

revoke execute on function public.dispatch_feed_transfer(bigint, numeric, boolean, text) from public, anon;
grant execute on function public.dispatch_feed_transfer(bigint, numeric, boolean, text) to authenticated;

-- 10C. Panay: Confirm Receipt of In-Transit Transfer from Bodega
create or replace function public.receive_feed_transfer(
  p_transfer_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_trf record;
begin
  if auth.uid() is null or v_role not in ('owner', 'panay_cashier') then
    raise exception 'Unauthorized: only Owner or Panay Cashier can confirm transfer receipt';
  end if;

  select * into v_trf
  from public.stock_transfers
  where id = p_transfer_id
  for update;

  if not found then
    raise exception 'Transfer not found';
  end if;

  if v_trf.status <> 'in_transit' then
    raise exception 'Transfer is already %', v_trf.status;
  end if;

  update public.stock_transfers
  set status = 'received',
      received_by = auth.uid(),
      received_by_name = v_actor_name,
      received_at = now()
  where id = p_transfer_id;

  insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
  values ('panay', v_trf.product_id, v_trf.sacks_qty, 0, 0)
  on conflict (branch_code, product_id)
  do update set
    whole_sacks = public.inventory_balances.whole_sacks + excluded.whole_sacks,
    updated_at = now();

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
  )
  values (
    'panay', v_trf.product_id, 'transfer_in', v_trf.sacks_qty, v_trf.transfer_no,
    'Received from Bodega',
    auth.uid(), v_actor_name
  );

  return jsonb_build_object('ok', true, 'transfer_no', v_trf.transfer_no);
end;
$$;

revoke execute on function public.receive_feed_transfer(bigint) from public, anon;
grant execute on function public.receive_feed_transfer(bigint) to authenticated;

-- 10D. Panay: Open Sealed Feed Sack(s) into Loose / Repacked Kilos
create or replace function public.open_feed_sack(
  p_product_id bigint,
  p_sacks_to_open integer default 1,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_kg_per_sack numeric;
  v_whole_sacks numeric;
  v_kg_added numeric;
  v_ref text;
begin
  if auth.uid() is null or v_role not in ('owner', 'panay_cashier') then
    raise exception 'Unauthorized: only Owner or Panay Cashier can open feed sacks for repacking';
  end if;

  if p_sacks_to_open is null or p_sacks_to_open <= 0 then
    raise exception 'Sacks to open must be at least 1';
  end if;

  select kg_per_sack into v_kg_per_sack
  from public.products
  where id = p_product_id and product_line = 'feeds';

  if v_kg_per_sack is null then
    raise exception 'Feed product not found or missing kg_per_sack';
  end if;

  select whole_sacks into v_whole_sacks
  from public.inventory_balances
  where branch_code = 'panay' and product_id = p_product_id
  for update;

  if coalesce(v_whole_sacks, 0) < p_sacks_to_open then
    raise exception 'Insufficient sealed sacks in Panay (available: %)', coalesce(v_whole_sacks, 0);
  end if;

  v_kg_added := p_sacks_to_open * v_kg_per_sack;
  v_ref := 'RPK-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS');

  update public.inventory_balances
  set whole_sacks = whole_sacks - p_sacks_to_open,
      loose_kg = loose_kg + v_kg_added,
      updated_at = now()
  where branch_code = 'panay' and product_id = p_product_id;

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, sacks_delta, kg_delta, reference_no, notes, actor_id, actor_name
  )
  values (
    'panay', p_product_id, 'sack_open', -p_sacks_to_open, v_kg_added, v_ref,
    coalesce(nullif(trim(p_notes), ''), format('Opened %s sack(s) -> +%s kg loose/repacked', p_sacks_to_open, v_kg_added)),
    auth.uid(), v_actor_name
  );

  return jsonb_build_object('ok', true, 'kg_added', v_kg_added, 'reference_no', v_ref);
end;
$$;

revoke execute on function public.open_feed_sack(bigint, integer, text) from public, anon;
grant execute on function public.open_feed_sack(bigint, integer, text) to authenticated;

-- 10E. Ponte: Receive Fresh Produce Stock or Log Spoilage / Adjustment
create or replace function public.adjust_ponte_stock(
  p_product_id bigint,
  p_movement_type text,
  p_qty_delta numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_line text;
  v_current numeric;
  v_next numeric;
  v_ref text;
begin
  if auth.uid() is null or v_role not in ('owner', 'ponte_cashier') then
    raise exception 'Unauthorized: only Owner or Ponte Cashier can adjust vegetable stock';
  end if;

  if p_movement_type not in ('supplier_in', 'spoilage', 'adjustment') then
    raise exception 'Invalid movement type';
  end if;

  select product_line into v_line from public.products where id = p_product_id;
  if v_line is distinct from 'vegetables' then
    raise exception 'Only vegetable products belong to Ponte';
  end if;

  insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
  values ('ponte', p_product_id, 0, 0, 0)
  on conflict (branch_code, product_id) do nothing;

  select unit_qty into v_current
  from public.inventory_balances
  where branch_code = 'ponte' and product_id = p_product_id
  for update;

  v_next := v_current + p_qty_delta;
  if v_next < 0 then
    raise exception 'Resulting vegetable stock cannot be negative (current: %)', v_current;
  end if;

  update public.inventory_balances
  set unit_qty = v_next,
      updated_at = now()
  where branch_code = 'ponte' and product_id = p_product_id;

  v_ref := 'PNT-STK-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS');

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, unit_delta, reference_no, notes, actor_id, actor_name
  )
  values (
    'ponte', p_product_id, p_movement_type, p_qty_delta, v_ref,
    nullif(trim(p_notes), ''),
    auth.uid(), v_actor_name
  );

  return jsonb_build_object('ok', true, 'new_unit_qty', v_next, 'reference_no', v_ref);
end;
$$;

revoke execute on function public.adjust_ponte_stock(bigint, text, numeric, text) from public, anon;
grant execute on function public.adjust_ponte_stock(bigint, text, numeric, text) to authenticated;

-- 10F. Unified Atomic POS Checkout (Panay Feeds w/ Auto Sack-to-Kilo & Ponte Vegetables)
create or replace function public.complete_pos_sale(
  p_branch_code text,
  p_payment_method text,
  p_customer_name text,
  p_discount numeric,
  p_amount_tendered numeric,
  p_notes text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_item jsonb;
  v_prod record;
  v_bal record;
  v_sale_unit text;
  v_qty numeric;
  v_unit_price numeric;
  v_unit_cost numeric;
  v_kg_equiv numeric;
  v_line_total numeric;
  v_line_profit numeric;
  v_subtotal numeric := 0;
  v_total numeric := 0;
  v_total_profit numeric := 0;
  v_change numeric := 0;
  v_sacks_to_open integer;
  v_receipt_no text;
  v_sale_id bigint;
  v_payment_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_branch_code = 'panay' and v_role not in ('owner', 'panay_cashier') then
    raise exception 'Unauthorized for Panay Feeds POS';
  elsif p_branch_code = 'ponte' and v_role not in ('owner', 'ponte_cashier') then
    raise exception 'Unauthorized for Ponte Vegetables POS';
  elsif p_branch_code not in ('panay', 'ponte') then
    raise exception 'POS checkout only supported for panay or ponte';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart cannot be empty';
  end if;

  -- Lock all referenced inventory rows in deterministic product_id order (prevents deadlocks)
  perform 1
  from public.inventory_balances ib
  where ib.branch_code = p_branch_code
    and ib.product_id in (
      select distinct (el ->> 'product_id')::bigint
      from jsonb_array_elements(p_items) as el
    )
  order by ib.product_id
  for update;

  v_receipt_no := case p_branch_code when 'panay' then 'PNY-' else 'PNT-' end
    || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS')
    || '-' || lpad((floor(random() * 900 + 100))::text, 3, '0');

  v_payment_status := case when p_payment_method = 'credit' then 'unpaid' else 'paid' end;

  -- Create shell sale row first
  insert into public.sales (
    receipt_no, branch_code, cashier_id, cashier_name, customer_name,
    payment_method, payment_status, subtotal, discount, total, total_profit,
    amount_tendered, change_amount, notes, paid_at
  )
  values (
    v_receipt_no, p_branch_code, auth.uid(), v_actor_name, nullif(trim(p_customer_name), ''),
    p_payment_method, v_payment_status, 0, greatest(coalesce(p_discount, 0), 0), 0, 0,
    greatest(coalesce(p_amount_tendered, 0), 0), 0, nullif(trim(p_notes), ''),
    case when v_payment_status = 'paid' then now() else null end
  )
  returning id into v_sale_id;

  -- Process each cart item atomically
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_prod
    from public.products
    where id = (v_item ->> 'product_id')::bigint and is_active = true;

    if not found then
      raise exception 'Product ID % not found or inactive', (v_item ->> 'product_id');
    end if;

    v_sale_unit := v_item ->> 'sale_unit';
    v_qty := (v_item ->> 'qty')::numeric;

    if v_qty <= 0 then
      raise exception 'Item quantity must be positive';
    end if;

    select * into v_bal
    from public.inventory_balances
    where branch_code = p_branch_code and product_id = v_prod.id;

    if not found then
      raise exception 'No stock balance record for % in %', v_prod.name, p_branch_code;
    end if;

    if p_branch_code = 'panay' then
      if v_prod.product_line <> 'feeds' then
        raise exception '% is not a feeds product', v_prod.name;
      end if;

      if v_sale_unit = 'sack' then
        if v_bal.whole_sacks < v_qty then
          raise exception 'Not enough sealed sacks for % (available: %)', v_prod.name, v_bal.whole_sacks;
        end if;
        v_unit_price := v_prod.sack_price;
        v_unit_cost := coalesce(v_prod.cost_per_sack, 0);
        v_kg_equiv := v_qty * v_prod.kg_per_sack;

        update public.inventory_balances
        set whole_sacks = whole_sacks - v_qty, updated_at = now()
        where id = v_bal.id;

        insert into public.inventory_movements (
          branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
        ) values (
          'panay', v_prod.id, 'sale', -v_qty, v_receipt_no,
          format('Sold %s sack(s)', v_qty), auth.uid(), v_actor_name
        );

      elsif v_sale_unit in ('half_sack', 'kg') then
        if v_sale_unit = 'half_sack' then
          v_kg_equiv := v_qty * (v_prod.kg_per_sack / 2.0);
          v_unit_price := coalesce(v_prod.half_sack_price, round((v_prod.sack_price / 2.0)::numeric, 2));
          v_unit_cost := round((coalesce(v_prod.cost_per_sack, 0) / 2.0)::numeric, 2);
        else
          v_kg_equiv := v_qty;
          v_unit_price := v_prod.kilo_price;
          v_unit_cost := round((coalesce(v_prod.cost_per_sack, 0) / v_prod.kg_per_sack)::numeric, 2);
        end if;

        -- Auto-open sealed sack(s) if loose_kg is insufficient
        if v_bal.loose_kg < v_kg_equiv then
          v_sacks_to_open := ceil((v_kg_equiv - v_bal.loose_kg) / v_prod.kg_per_sack)::integer;
          if v_bal.whole_sacks < v_sacks_to_open then
            raise exception 'Insufficient feed stock for % (need % kg, have % sacks + % kg loose)',
              v_prod.name, v_kg_equiv, v_bal.whole_sacks, v_bal.loose_kg;
          end if;

          update public.inventory_balances
          set whole_sacks = whole_sacks - v_sacks_to_open,
              loose_kg = loose_kg + (v_sacks_to_open * v_prod.kg_per_sack),
              updated_at = now()
          where id = v_bal.id;

          insert into public.inventory_movements (
            branch_code, product_id, movement_type, sacks_delta, kg_delta, reference_no, notes, actor_id, actor_name
          ) values (
            'panay', v_prod.id, 'sack_open', -v_sacks_to_open, v_sacks_to_open * v_prod.kg_per_sack, v_receipt_no,
            format('Auto-opened %s sack(s) during checkout', v_sacks_to_open),
            auth.uid(), v_actor_name
          );
        end if;

        update public.inventory_balances
        set loose_kg = loose_kg - v_kg_equiv, updated_at = now()
        where id = v_bal.id;

        insert into public.inventory_movements (
          branch_code, product_id, movement_type, kg_delta, reference_no, notes, actor_id, actor_name
        ) values (
          'panay', v_prod.id, 'sale', -v_kg_equiv, v_receipt_no,
          format('Sold %s %s (%s kg)', v_qty, v_sale_unit, v_kg_equiv),
          auth.uid(), v_actor_name
        );
      else
        raise exception 'Invalid feeds sale unit: %', v_sale_unit;
      end if;

    else -- Ponte Vegetables POS
      if v_prod.product_line <> 'vegetables' then
        raise exception '% is not a vegetable product', v_prod.name;
      end if;

      if v_bal.unit_qty < v_qty then
        raise exception 'Insufficient stock for % (available: % %)', v_prod.name, v_bal.unit_qty, v_prod.veg_unit;
      end if;

      v_sale_unit := v_prod.veg_unit;
      v_unit_price := v_prod.unit_price;
      v_unit_cost := coalesce(v_prod.cost_per_unit, 0);
      v_kg_equiv := case when v_prod.veg_unit = 'kg' then v_qty else 0 end;

      update public.inventory_balances
      set unit_qty = unit_qty - v_qty, updated_at = now()
      where id = v_bal.id;

      insert into public.inventory_movements (
        branch_code, product_id, movement_type, unit_delta, reference_no, notes, actor_id, actor_name
      ) values (
        'ponte', v_prod.id, 'sale', -v_qty, v_receipt_no,
        format('Sold %s %s', v_qty, v_prod.veg_unit),
        auth.uid(), v_actor_name
      );
    end if;

    v_line_total := round((v_qty * v_unit_price)::numeric, 2);
    v_line_profit := round((v_qty * (v_unit_price - v_unit_cost))::numeric, 2);

    insert into public.sale_items (
      sale_id, product_id, product_name, sale_unit, qty, kg_equivalent,
      unit_price, unit_cost, line_total, line_profit
    ) values (
      v_sale_id, v_prod.id, v_prod.name, v_sale_unit, v_qty, v_kg_equiv,
      v_unit_price, v_unit_cost, v_line_total, v_line_profit
    );

    v_subtotal := v_subtotal + v_line_total;
    v_total_profit := v_total_profit + v_line_profit;
  end loop;

  v_total := greatest(round((v_subtotal - greatest(coalesce(p_discount, 0), 0))::numeric, 2), 0);
  v_total_profit := round((v_total_profit - greatest(coalesce(p_discount, 0), 0))::numeric, 2);
  v_change := case
    when p_payment_method = 'cash' then greatest(round((coalesce(p_amount_tendered, v_total) - v_total)::numeric, 2), 0)
    else 0
  end;

  update public.sales
  set subtotal = v_subtotal,
      total = v_total,
      total_profit = v_total_profit,
      amount_tendered = case when p_payment_method = 'credit' then 0 else greatest(coalesce(p_amount_tendered, v_total), v_total) end,
      change_amount = v_change
  where id = v_sale_id;

  return jsonb_build_object(
    'ok', true,
    'sale_id', v_sale_id,
    'receipt_no', v_receipt_no,
    'total', v_total,
    'change_amount', v_change
  );
end;
$$;

revoke execute on function public.complete_pos_sale(text, text, text, numeric, numeric, text, jsonb) from public, anon;
grant execute on function public.complete_pos_sale(text, text, text, numeric, numeric, text, jsonb) to authenticated;

-- 10G. Settle Credit (Utang) Sale
create or replace function public.settle_credit_sale(
  p_sale_id bigint,
  p_payment_method text default 'cash'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_sale record;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;

  if v_role <> 'owner'
     and not (v_role = 'panay_cashier' and v_sale.branch_code = 'panay')
     and not (v_role = 'ponte_cashier' and v_sale.branch_code = 'ponte') then
    raise exception 'Unauthorized to settle this credit sale';
  end if;

  update public.sales
  set payment_status = 'paid',
      payment_method = case when p_payment_method in ('cash', 'gcash') then p_payment_method else 'cash' end,
      amount_tendered = total,
      paid_at = now()
  where id = p_sale_id;

  return jsonb_build_object('ok', true, 'sale_id', p_sale_id);
end;
$$;

revoke execute on function public.settle_credit_sale(bigint, text) from public, anon;
grant execute on function public.settle_credit_sale(bigint, text) to authenticated;

-- ============================================================================
-- 11. Enable Supabase Realtime for Cross-Device Sync (Panay • Bodega • Ponte)
-- ============================================================================
do $$
declare
  v_tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tbl in array array['products', 'inventory_balances', 'stock_transfers', 'inventory_movements', 'sales']
    loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_tbl);
      end if;
    end loop;
  end if;
end $$;
