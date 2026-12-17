-- ============================================================================
-- AgriPOS Unified System — Migration 002: Security Hardening & Pro POS Upgrades
-- Safe to re-run (idempotent). Run in Supabase SQL Editor after 001_initial_schema.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Harden Auth Trigger: New Unapproved Signups Default to Inactive
-- ----------------------------------------------------------------------------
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
  v_active boolean;
begin
  select count(*) into v_existing_count from public.profiles;

  v_app_role := new.raw_app_meta_data ->> 'role';
  if v_app_role in ('owner', 'panay_cashier', 'bodega_keeper', 'ponte_cashier') then
    v_role := v_app_role;
    v_active := true;
  elsif v_existing_count = 0 then
    v_role := 'owner';
    v_active := true;
  else
    -- Security hardening: any uninvited public signup stays locked until Owner activates
    v_role := 'panay_cashier';
    v_active := false;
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

  insert into public.profiles (id, email, full_name, role, branch_code, is_active)
  values (new.id, coalesce(new.email, ''), v_full_name, v_role, v_branch, v_active)
  on conflict (id) do nothing;

  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Prevent Last Active Owner Self-Demotion / Self-Lockout
-- ----------------------------------------------------------------------------
create or replace function public.guard_last_active_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining_owners bigint;
begin
  if old.role = 'owner' and old.is_active = true
     and (new.role <> 'owner' or new.is_active = false) then
    select count(*) into v_remaining_owners
    from public.profiles
    where role = 'owner'
      and is_active = true
      and id <> old.id;

    if v_remaining_owners = 0 then
      raise exception 'Cannot deactivate or demote the last active Owner account';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_last_active_owner on public.profiles;
create trigger trg_guard_last_active_owner
  before update on public.profiles
  for each row execute procedure public.guard_last_active_owner();

-- ----------------------------------------------------------------------------
-- 3. Extend Sales & Inventory Movements for Idempotency, Void & Partial Utang
-- ----------------------------------------------------------------------------
alter table public.sales
  add column if not exists client_tx_id uuid,
  add column if not exists amount_paid numeric(12,2) not null default 0,
  add column if not exists is_voided boolean not null default false,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references auth.users (id),
  add column if not exists voided_by_name text,
  add column if not exists void_reason text;

-- Backfill amount_paid on already-paid sales
update public.sales
set amount_paid = total
where payment_status = 'paid'
  and amount_paid = 0
  and total > 0;

create unique index if not exists sales_client_tx_id_uidx
  on public.sales (client_tx_id)
  where client_tx_id is not null;

create index if not exists sales_active_branch_created_idx
  on public.sales (branch_code, created_at desc)
  where is_voided = false;

create index if not exists sales_voided_by_idx
  on public.sales (voided_by)
  where voided_by is not null;

-- Expand inventory_movements movement_type constraint for voids, cycle counts, torn sacks
do $$
declare
  v_cname text;
begin
  select conname into v_cname
  from pg_constraint
  where conrelid = 'public.inventory_movements'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%movement_type%';
  if v_cname is not null then
    execute format('alter table public.inventory_movements drop constraint %I', v_cname);
  end if;
end $$;

alter table public.inventory_movements
  add constraint inventory_movements_movement_type_check
  check (
    movement_type in (
      'supplier_in',
      'transfer_out',
      'transfer_in',
      'sack_open',
      'sale',
      'spoilage',
      'adjustment',
      'void_return',
      'cycle_count',
      'damaged_sack'
    )
  );

-- ----------------------------------------------------------------------------
-- 4. New Tables: Credit Payments, Saved Shift Closings, Price Audit Log
-- ----------------------------------------------------------------------------
create table if not exists public.credit_payments (
  id bigint generated always as identity primary key,
  sale_id bigint not null references public.sales (id) on delete cascade,
  branch_code text not null references public.branches (code) check (branch_code in ('panay', 'ponte')),
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash', 'gcash')),
  notes text,
  received_by uuid references auth.users (id),
  received_by_name text not null default 'Staff',
  created_at timestamptz not null default now()
);

create index if not exists credit_payments_sale_id_idx on public.credit_payments (sale_id, created_at desc);
create index if not exists credit_payments_branch_created_idx on public.credit_payments (branch_code, created_at desc);
create index if not exists credit_payments_received_by_idx on public.credit_payments (received_by);

create table if not exists public.shift_closings (
  id bigint generated always as identity primary key,
  branch_code text not null check (branch_code in ('all', 'panay', 'ponte')),
  closed_by uuid references auth.users (id),
  closed_by_name text not null default 'Staff',
  opening_float numeric(12,2) not null default 0 check (opening_float >= 0),
  cash_sales numeric(12,2) not null default 0,
  gcash_sales numeric(12,2) not null default 0,
  credit_issued numeric(12,2) not null default 0,
  utang_collected_cash numeric(12,2) not null default 0,
  expected_cash numeric(12,2) not null default 0,
  counted_cash numeric(12,2) not null default 0 check (counted_cash >= 0),
  variance numeric(12,2) not null default 0,
  denominations jsonb not null default '{}'::jsonb,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists shift_closings_branch_created_idx on public.shift_closings (branch_code, created_at desc);
create index if not exists shift_closings_closed_by_idx on public.shift_closings (closed_by);

create table if not exists public.price_change_audit (
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products (id) on delete cascade,
  product_name text not null,
  field_name text not null,
  old_price numeric(12,2),
  new_price numeric(12,2) not null check (new_price >= 0),
  reason text,
  changed_by uuid references auth.users (id),
  changed_by_name text not null default 'Staff',
  created_at timestamptz not null default now()
);

create index if not exists price_change_audit_product_idx on public.price_change_audit (product_id, created_at desc);
create index if not exists price_change_audit_created_idx on public.price_change_audit (created_at desc);

-- Grants & RLS on new tables
revoke all on public.credit_payments from anon;
revoke all on public.shift_closings from anon;
revoke all on public.price_change_audit from anon;

grant select on public.credit_payments to authenticated;
grant select on public.shift_closings to authenticated;
grant select on public.price_change_audit to authenticated;
grant usage, select on all sequences in schema public to authenticated;

alter table public.credit_payments enable row level security;
alter table public.shift_closings enable row level security;
alter table public.price_change_audit enable row level security;

drop policy if exists "Role-scoped credit payments visibility" on public.credit_payments;
create policy "Role-scoped credit payments visibility"
  on public.credit_payments for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'panay_cashier' and branch_code = 'panay')
    or ((select private.current_user_role()) = 'ponte_cashier' and branch_code = 'ponte')
  );

drop policy if exists "Role-scoped shift closings visibility" on public.shift_closings;
create policy "Role-scoped shift closings visibility"
  on public.shift_closings for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or ((select private.current_user_role()) = 'panay_cashier' and branch_code = 'panay')
    or ((select private.current_user_role()) = 'ponte_cashier' and branch_code = 'ponte')
  );

drop policy if exists "Owner and Ponte view price audits" on public.price_change_audit;
create policy "Owner and Ponte view price audits"
  on public.price_change_audit for select
  to authenticated
  using (
    (select private.current_user_role()) = 'owner'
    or (
      (select private.current_user_role()) = 'ponte_cashier'
      and exists (
        select 1 from public.products p
        where p.id = product_id and p.product_line = 'vegetables'
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Column-Level Cost & Profit Privacy (Hide Wholesale Costs & Margins from Cashiers)
-- ----------------------------------------------------------------------------
revoke select on public.products from authenticated;
grant select (
  id, sku, name, product_line, category, brand,
  kg_per_sack, sack_price, half_sack_price, kilo_price,
  veg_unit, unit_price, low_stock_threshold, is_active,
  created_at, updated_at
) on public.products to authenticated;

revoke select on public.sales from authenticated;
grant select (
  id, receipt_no, branch_code, cashier_id, cashier_name, customer_name,
  payment_method, payment_status, subtotal, discount, total,
  amount_tendered, change_amount, amount_paid,
  is_voided, voided_at, voided_by, voided_by_name, void_reason,
  client_tx_id, notes, created_at, paid_at
) on public.sales to authenticated;

revoke select on public.sale_items from authenticated;
grant select (
  id, sale_id, product_id, product_name, sale_unit,
  qty, kg_equivalent, unit_price, line_total
) on public.sale_items to authenticated;

-- Restrict direct product UPDATE to Owner ONLY (Ponte uses update_ponte_price RPC below)
drop policy if exists "Owners and Ponte cashier can update product pricing" on public.products;
drop policy if exists "Only owners can directly update products" on public.products;
create policy "Only owners can directly update products"
  on public.products for update
  to authenticated
  using ((select private.current_user_role()) = 'owner')
  with check ((select private.current_user_role()) = 'owner');

-- Owner-only RPC returning wholesale costs & profits cleanly
create or replace function public.get_owner_financials()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_costs jsonb;
  v_profits jsonb;
  v_item_costs jsonb;
begin
  if auth.uid() is null or v_role <> 'owner' then
    return jsonb_build_object(
      'product_costs', '{}'::jsonb,
      'sale_profits', '{}'::jsonb,
      'item_financials', '{}'::jsonb
    );
  end if;

  select coalesce(
    jsonb_object_agg(
      p.id::text,
      jsonb_build_object(
        'cost_per_sack', p.cost_per_sack,
        'cost_per_unit', p.cost_per_unit
      )
    ),
    '{}'::jsonb
  ) into v_costs
  from public.products p;

  select coalesce(
    jsonb_object_agg(s.id::text, s.total_profit),
    '{}'::jsonb
  ) into v_profits
  from (
    select id, total_profit
    from public.sales
    order by created_at desc
    limit 200
  ) s;

  select coalesce(
    jsonb_object_agg(
      si.id::text,
      jsonb_build_object(
        'unit_cost', si.unit_cost,
        'line_profit', si.line_profit
      )
    ),
    '{}'::jsonb
  ) into v_item_costs
  from public.sale_items si
  where si.sale_id in (
    select id from public.sales order by created_at desc limit 200
  );

  return jsonb_build_object(
    'product_costs', v_costs,
    'sale_profits', v_profits,
    'item_financials', v_item_costs
  );
end;
$$;

revoke execute on function public.get_owner_financials() from public, anon;
grant execute on function public.get_owner_financials() to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Audited Ponte Price / Markdown Update RPC
-- ----------------------------------------------------------------------------
create or replace function public.update_ponte_price(
  p_product_id bigint,
  p_new_price numeric,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_prod record;
begin
  if auth.uid() is null or v_role not in ('owner', 'ponte_cashier') then
    raise exception 'Unauthorized: only Owner or Ponte Cashier can update vegetable prices';
  end if;

  if p_new_price is null or p_new_price <= 0 then
    raise exception 'Price must be greater than zero';
  end if;

  select * into v_prod
  from public.products
  where id = p_product_id and product_line = 'vegetables'
  for update;

  if not found then
    raise exception 'Vegetable product not found';
  end if;

  update public.products
  set unit_price = round(p_new_price::numeric, 2),
      updated_at = now()
  where id = p_product_id;

  insert into public.price_change_audit (
    product_id, product_name, field_name, old_price, new_price, reason, changed_by, changed_by_name
  ) values (
    v_prod.id,
    v_prod.name,
    'unit_price',
    v_prod.unit_price,
    round(p_new_price::numeric, 2),
    coalesce(nullif(trim(p_reason), ''), 'Daily market price update'),
    auth.uid(),
    v_actor_name
  );

  return jsonb_build_object(
    'ok', true,
    'product_id', v_prod.id,
    'old_price', v_prod.unit_price,
    'new_price', round(p_new_price::numeric, 2)
  );
end;
$$;

revoke execute on function public.update_ponte_price(bigint, numeric, text) from public, anon;
grant execute on function public.update_ponte_price(bigint, numeric, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Hardened adjust_ponte_stock (Sign Validation & Role Guard on Adjustments)
-- ----------------------------------------------------------------------------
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

  if p_movement_type = 'adjustment' and v_role <> 'owner' then
    raise exception 'Only Owner can perform manual stock adjustments';
  end if;

  if p_qty_delta is null or p_qty_delta = 0 then
    raise exception 'Quantity change must be non-zero';
  end if;

  if p_movement_type = 'supplier_in' and p_qty_delta <= 0 then
    raise exception 'Delivery quantity must be greater than zero';
  end if;

  if p_movement_type = 'spoilage' and p_qty_delta >= 0 then
    raise exception 'Spoilage quantity must be negative';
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

-- ----------------------------------------------------------------------------
-- 8. Hardened complete_pos_sale (Idempotency, Discount Cap, Cash Guard, Utang Name)
-- ----------------------------------------------------------------------------
drop function if exists public.complete_pos_sale(text, text, text, numeric, numeric, text, jsonb);

create or replace function public.complete_pos_sale(
  p_branch_code text,
  p_payment_method text,
  p_customer_name text,
  p_discount numeric,
  p_amount_tendered numeric,
  p_notes text,
  p_items jsonb,
  p_client_tx_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_existing record;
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
  v_discount numeric := 0;
  v_total numeric := 0;
  v_total_profit numeric := 0;
  v_tendered numeric := 0;
  v_change numeric := 0;
  v_sacks_to_open integer;
  v_receipt_no text;
  v_sale_id bigint;
  v_payment_status text;
  v_customer text := nullif(trim(p_customer_name), '');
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

  if p_payment_method not in ('cash', 'gcash', 'credit') then
    raise exception 'Invalid payment method';
  end if;

  if p_payment_method = 'credit' and v_customer is null then
    raise exception 'Customer name is required for Credit / Utang sales';
  end if;

  -- Idempotency check: prevent duplicate sales on retries or offline queue replays
  if p_client_tx_id is not null then
    select id, receipt_no, total, change_amount
    into v_existing
    from public.sales
    where client_tx_id = p_client_tx_id
    limit 1;

    if found then
      return jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'sale_id', v_existing.id,
        'receipt_no', v_existing.receipt_no,
        'total', v_existing.total,
        'change_amount', v_existing.change_amount
      );
    end if;
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart cannot be empty';
  end if;

  -- Lock all referenced inventory rows in deterministic product_id order (deadlock-safe)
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

  insert into public.sales (
    receipt_no, branch_code, cashier_id, cashier_name, customer_name,
    payment_method, payment_status, subtotal, discount, total, total_profit,
    amount_tendered, change_amount, amount_paid, client_tx_id, notes, paid_at
  )
  values (
    v_receipt_no, p_branch_code, auth.uid(), v_actor_name, v_customer,
    p_payment_method, v_payment_status, 0, 0, 0, 0,
    0, 0, 0, p_client_tx_id, nullif(trim(p_notes), ''),
    case when v_payment_status = 'paid' then now() else null end
  )
  returning id into v_sale_id;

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

    if v_qty is null or v_qty <= 0 then
      raise exception 'Item quantity must be positive';
    end if;

    if v_sale_unit in ('sack', 'half_sack') and v_qty <> floor(v_qty) then
      raise exception 'Whole numbers are required for sack and half-sack sales';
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

  -- Server-side discount clamping & cashier cap (10% max for cashiers; Owner unlimited up to subtotal)
  v_discount := least(greatest(round(coalesce(p_discount, 0)::numeric, 2), 0), v_subtotal);
  if v_role <> 'owner' and v_subtotal > 0 and v_discount > round((v_subtotal * 0.10)::numeric, 2) then
    raise exception 'Cashier discounts cannot exceed 10%% of subtotal (max ₱%)', round((v_subtotal * 0.10)::numeric, 2);
  end if;

  v_total := round((v_subtotal - v_discount)::numeric, 2);
  v_total_profit := round((v_total_profit - v_discount)::numeric, 2);

  if p_payment_method = 'cash' then
    v_tendered := round(coalesce(p_amount_tendered, 0)::numeric, 2);
    if v_tendered < v_total then
      raise exception 'Insufficient cash received (need ₱%, got ₱%)', v_total, v_tendered;
    end if;
    v_change := round((v_tendered - v_total)::numeric, 2);
  elsif p_payment_method = 'gcash' then
    v_tendered := v_total;
    v_change := 0;
  else
    v_tendered := 0;
    v_change := 0;
  end if;

  update public.sales
  set subtotal = v_subtotal,
      discount = v_discount,
      total = v_total,
      total_profit = v_total_profit,
      amount_tendered = v_tendered,
      change_amount = v_change,
      amount_paid = case when v_payment_status = 'paid' then v_total else 0 end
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

revoke execute on function public.complete_pos_sale(text, text, text, numeric, numeric, text, jsonb, uuid) from public, anon;
grant execute on function public.complete_pos_sale(text, text, text, numeric, numeric, text, jsonb, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Partial & Full Utang (Credit) Payment Ledger RPCs
-- ----------------------------------------------------------------------------
create or replace function public.record_credit_payment(
  p_sale_id bigint,
  p_amount numeric,
  p_payment_method text default 'cash',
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
  v_sale record;
  v_remaining numeric;
  v_pay numeric;
  v_next_paid numeric;
  v_fully_paid boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_payment_method not in ('cash', 'gcash') then
    raise exception 'Payment method must be cash or gcash';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;

  if v_sale.is_voided then
    raise exception 'Cannot collect payment on a voided receipt';
  end if;

  if v_sale.payment_status <> 'unpaid' then
    raise exception 'This receipt is already fully paid';
  end if;

  if v_role <> 'owner'
     and not (v_role = 'panay_cashier' and v_sale.branch_code = 'panay')
     and not (v_role = 'ponte_cashier' and v_sale.branch_code = 'ponte') then
    raise exception 'Unauthorized to collect payment for this branch';
  end if;

  v_remaining := round((v_sale.total - coalesce(v_sale.amount_paid, 0))::numeric, 2);
  if v_remaining <= 0 then
    raise exception 'No remaining balance on this receipt';
  end if;

  v_pay := round(coalesce(p_amount, 0)::numeric, 2);
  if v_pay <= 0 or v_pay > v_remaining then
    raise exception 'Payment amount must be between ₱0.01 and ₱%', v_remaining;
  end if;

  insert into public.credit_payments (
    sale_id, branch_code, amount, payment_method, notes, received_by, received_by_name
  ) values (
    v_sale.id, v_sale.branch_code, v_pay, p_payment_method,
    nullif(trim(p_notes), ''), auth.uid(), v_actor_name
  );

  v_next_paid := round((coalesce(v_sale.amount_paid, 0) + v_pay)::numeric, 2);
  v_fully_paid := v_next_paid >= v_sale.total;

  update public.sales
  set amount_paid = least(v_next_paid, total),
      payment_status = case when v_fully_paid then 'paid' else 'unpaid' end,
      payment_method = case when v_fully_paid then p_payment_method else payment_method end,
      amount_tendered = case when v_fully_paid then total else amount_tendered end,
      paid_at = case when v_fully_paid then now() else paid_at end
  where id = v_sale.id;

  return jsonb_build_object(
    'ok', true,
    'sale_id', v_sale.id,
    'amount_paid', least(v_next_paid, v_sale.total),
    'remaining', greatest(round((v_sale.total - v_next_paid)::numeric, 2), 0),
    'fully_paid', v_fully_paid
  );
end;
$$;

revoke execute on function public.record_credit_payment(bigint, numeric, text, text) from public, anon;
grant execute on function public.record_credit_payment(bigint, numeric, text, text) to authenticated;

-- Upgrade settle_credit_sale to guard against re-settling paid/voided sales and log to credit_payments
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
  v_sale record;
  v_remaining numeric;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  if not found then
    raise exception 'Sale not found';
  end if;
  v_remaining := round((v_sale.total - coalesce(v_sale.amount_paid, 0))::numeric, 2);
  return public.record_credit_payment(
    p_sale_id,
    v_remaining,
    case when p_payment_method in ('cash', 'gcash') then p_payment_method else 'cash' end,
    'Full balance settled'
  );
end;
$$;

revoke execute on function public.settle_credit_sale(bigint, text) from public, anon;
grant execute on function public.settle_credit_sale(bigint, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 10. Owner-Only Void & Atomic Stock Return RPC
-- ----------------------------------------------------------------------------
create or replace function public.void_pos_sale(
  p_sale_id bigint,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_user_role();
  v_actor_name text := private.current_user_name();
  v_sale record;
  v_item record;
  v_reason text := nullif(trim(p_reason), '');
begin
  if auth.uid() is null or v_role <> 'owner' then
    raise exception 'Unauthorized: only Owner can void completed receipts';
  end if;

  if v_reason is null or length(v_reason) < 3 then
    raise exception 'Please provide a clear void reason (at least 3 characters)';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Receipt not found';
  end if;

  if v_sale.is_voided then
    raise exception 'Receipt % is already voided', v_sale.receipt_no;
  end if;

  -- Lock inventory rows in deterministic product_id order
  perform 1
  from public.inventory_balances ib
  where ib.branch_code = v_sale.branch_code
    and ib.product_id in (
      select distinct product_id from public.sale_items where sale_id = v_sale.id
    )
  order by ib.product_id
  for update;

  for v_item in
    select * from public.sale_items where sale_id = v_sale.id order by product_id
  loop
    if v_sale.branch_code = 'panay' then
      if v_item.sale_unit = 'sack' then
        update public.inventory_balances
        set whole_sacks = whole_sacks + v_item.qty, updated_at = now()
        where branch_code = 'panay' and product_id = v_item.product_id;

        insert into public.inventory_movements (
          branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
        ) values (
          'panay', v_item.product_id, 'void_return', v_item.qty, v_sale.receipt_no,
          format('Voided receipt: %s', v_reason), auth.uid(), v_actor_name
        );
      else
        update public.inventory_balances
        set loose_kg = loose_kg + v_item.kg_equivalent, updated_at = now()
        where branch_code = 'panay' and product_id = v_item.product_id;

        insert into public.inventory_movements (
          branch_code, product_id, movement_type, kg_delta, reference_no, notes, actor_id, actor_name
        ) values (
          'panay', v_item.product_id, 'void_return', v_item.kg_equivalent, v_sale.receipt_no,
          format('Voided receipt: %s', v_reason), auth.uid(), v_actor_name
        );
      end if;
    else
      update public.inventory_balances
      set unit_qty = unit_qty + v_item.qty, updated_at = now()
      where branch_code = 'ponte' and product_id = v_item.product_id;

      insert into public.inventory_movements (
        branch_code, product_id, movement_type, unit_delta, reference_no, notes, actor_id, actor_name
      ) values (
        'ponte', v_item.product_id, 'void_return', v_item.qty, v_sale.receipt_no,
        format('Voided receipt: %s', v_reason), auth.uid(), v_actor_name
      );
    end if;
  end loop;

  update public.sales
  set is_voided = true,
      voided_at = now(),
      voided_by = auth.uid(),
      voided_by_name = v_actor_name,
      void_reason = v_reason
  where id = v_sale.id;

  return jsonb_build_object('ok', true, 'sale_id', v_sale.id, 'receipt_no', v_sale.receipt_no);
end;
$$;

revoke execute on function public.void_pos_sale(bigint, text) from public, anon;
grant execute on function public.void_pos_sale(bigint, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 11. Bodega Cancel In-Transit Transfer RPC
-- ----------------------------------------------------------------------------
create or replace function public.cancel_feed_transfer(
  p_transfer_id bigint,
  p_reason text default null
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
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Cancelled in transit — returned to Bodega');
begin
  if auth.uid() is null or v_role not in ('owner', 'bodega_keeper') then
    raise exception 'Unauthorized: only Owner or Bodega Keeper can cancel transfers';
  end if;

  select * into v_trf from public.stock_transfers where id = p_transfer_id for update;
  if not found then
    raise exception 'Transfer not found';
  end if;

  if v_trf.status <> 'in_transit' then
    raise exception 'Only in-transit transfers can be cancelled (current status: %)', v_trf.status;
  end if;

  update public.stock_transfers
  set status = 'cancelled',
      notes = concat_ws(' • ', v_trf.notes, 'Cancelled: ' || v_reason)
  where id = v_trf.id;

  insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
  values ('bodega', v_trf.product_id, v_trf.sacks_qty, 0, 0)
  on conflict (branch_code, product_id)
  do update set
    whole_sacks = public.inventory_balances.whole_sacks + excluded.whole_sacks,
    updated_at = now();

  insert into public.inventory_movements (
    branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
  ) values (
    'bodega', v_trf.product_id, 'adjustment', v_trf.sacks_qty, v_trf.transfer_no,
    'Cancelled transfer returned: ' || v_reason, auth.uid(), v_actor_name
  );

  return jsonb_build_object('ok', true, 'transfer_no', v_trf.transfer_no);
end;
$$;

revoke execute on function public.cancel_feed_transfer(bigint, text) from public, anon;
grant execute on function public.cancel_feed_transfer(bigint, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 12. Bodega Physical Cycle Count & Damaged/Torn Sack Shrinkage RPC
-- ----------------------------------------------------------------------------
create or replace function public.record_bodega_audit(
  p_product_id bigint,
  p_action text,
  p_actual_sacks numeric default null,
  p_damaged_sacks integer default null,
  p_salvaged_kg numeric default 0,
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
  v_prod record;
  v_current numeric;
  v_delta numeric;
  v_ref text;
  v_expected_kg numeric;
  v_salvage numeric;
  v_loss_kg numeric;
begin
  if auth.uid() is null or v_role not in ('owner', 'bodega_keeper') then
    raise exception 'Unauthorized: only Owner or Bodega Keeper can audit warehouse stock';
  end if;

  select * into v_prod
  from public.products
  where id = p_product_id and product_line = 'feeds';

  if not found then
    raise exception 'Feed product not found';
  end if;

  insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
  values ('bodega', p_product_id, 0, 0, 0)
  on conflict (branch_code, product_id) do nothing;

  select whole_sacks into v_current
  from public.inventory_balances
  where branch_code = 'bodega' and product_id = p_product_id
  for update;

  if p_action = 'cycle_count' then
    if p_actual_sacks is null or p_actual_sacks < 0 then
      raise exception 'Actual sack count must be 0 or greater';
    end if;

    v_delta := round((p_actual_sacks - v_current)::numeric, 3);
    v_ref := 'CNT-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS');

    update public.inventory_balances
    set whole_sacks = p_actual_sacks, updated_at = now()
    where branch_code = 'bodega' and product_id = p_product_id;

    insert into public.inventory_movements (
      branch_code, product_id, movement_type, sacks_delta, reference_no, notes, actor_id, actor_name
    ) values (
      'bodega', p_product_id, 'cycle_count', v_delta, v_ref,
      concat_ws(' — ', format('Physical count: %s (was %s)', p_actual_sacks, v_current), nullif(trim(p_notes), '')),
      auth.uid(), v_actor_name
    );

    return jsonb_build_object('ok', true, 'reference_no', v_ref, 'delta', v_delta);

  elsif p_action = 'damaged_sack' then
    if p_damaged_sacks is null or p_damaged_sacks <= 0 then
      raise exception 'Damaged sacks count must be at least 1';
    end if;

    if v_current < p_damaged_sacks then
      raise exception 'Insufficient Bodega stock (available: % sacks)', v_current;
    end if;

    v_expected_kg := p_damaged_sacks * v_prod.kg_per_sack;
    v_salvage := least(greatest(coalesce(p_salvaged_kg, 0), 0), v_expected_kg);
    v_loss_kg := round((v_expected_kg - v_salvage)::numeric, 3);
    v_ref := 'DMG-' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD-HH24MISS');

    update public.inventory_balances
    set whole_sacks = whole_sacks - p_damaged_sacks, updated_at = now()
    where branch_code = 'bodega' and product_id = p_product_id;

    insert into public.inventory_movements (
      branch_code, product_id, movement_type, sacks_delta, kg_delta, reference_no, notes, actor_id, actor_name
    ) values (
      'bodega', p_product_id, 'damaged_sack', -p_damaged_sacks, -v_loss_kg, v_ref,
      concat_ws(' — ', format('Torn sack(s): %s · Salvaged %s kg to Panay · Loss %s kg', p_damaged_sacks, v_salvage, v_loss_kg), nullif(trim(p_notes), '')),
      auth.uid(), v_actor_name
    );

    if v_salvage > 0 then
      insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
      values ('panay', p_product_id, 0, v_salvage, 0)
      on conflict (branch_code, product_id)
      do update set
        loose_kg = public.inventory_balances.loose_kg + excluded.loose_kg,
        updated_at = now();

      insert into public.inventory_movements (
        branch_code, product_id, movement_type, kg_delta, reference_no, notes, actor_id, actor_name
      ) values (
        'panay', p_product_id, 'damaged_sack', v_salvage, v_ref,
        format('Salvaged %s kg loose feed from damaged Bodega sack(s)', v_salvage),
        auth.uid(), v_actor_name
      );
    end if;

    return jsonb_build_object('ok', true, 'reference_no', v_ref, 'salvaged_kg', v_salvage, 'loss_kg', v_loss_kg);
  else
    raise exception 'Invalid audit action: %', p_action;
  end if;
end;
$$;

revoke execute on function public.record_bodega_audit(bigint, text, numeric, integer, numeric, text) from public, anon;
grant execute on function public.record_bodega_audit(bigint, text, numeric, integer, numeric, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 13. Save Shift Closing (Z-Reading Persistence) RPC
-- ----------------------------------------------------------------------------
create or replace function public.save_shift_closing(
  p_branch_code text,
  p_opening_float numeric,
  p_cash_sales numeric,
  p_gcash_sales numeric,
  p_credit_issued numeric,
  p_utang_collected_cash numeric,
  p_expected_cash numeric,
  p_counted_cash numeric,
  p_denominations jsonb default '{}'::jsonb,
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
  v_variance numeric := round((coalesce(p_counted_cash, 0) - coalesce(p_expected_cash, 0))::numeric, 2);
  v_id bigint;
begin
  if auth.uid() is null or v_role not in ('owner', 'panay_cashier', 'ponte_cashier') then
    raise exception 'Unauthorized to save shift closing';
  end if;

  if v_role = 'panay_cashier' and p_branch_code <> 'panay' then
    raise exception 'Panay cashier can only close Panay shift';
  elsif v_role = 'ponte_cashier' and p_branch_code <> 'ponte' then
    raise exception 'Ponte cashier can only close Ponte shift';
  elsif p_branch_code not in ('all', 'panay', 'ponte') then
    raise exception 'Invalid branch code';
  end if;

  insert into public.shift_closings (
    branch_code, closed_by, closed_by_name,
    opening_float, cash_sales, gcash_sales, credit_issued,
    utang_collected_cash, expected_cash, counted_cash, variance,
    denominations, notes
  ) values (
    p_branch_code, auth.uid(), v_actor_name,
    greatest(coalesce(p_opening_float, 0), 0),
    coalesce(p_cash_sales, 0),
    coalesce(p_gcash_sales, 0),
    coalesce(p_credit_issued, 0),
    coalesce(p_utang_collected_cash, 0),
    coalesce(p_expected_cash, 0),
    greatest(coalesce(p_counted_cash, 0), 0),
    v_variance,
    coalesce(p_denominations, '{}'::jsonb),
    nullif(trim(p_notes), '')
  )
  returning id into v_id;

  return jsonb_build_object('ok', true, 'closing_id', v_id, 'variance', v_variance);
end;
$$;

revoke execute on function public.save_shift_closing(text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, jsonb, text) from public, anon;
grant execute on function public.save_shift_closing(text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, jsonb, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 14. Enable Realtime on New Audit & Closing Tables
-- ----------------------------------------------------------------------------
do $$
declare
  v_tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tbl in array array['credit_payments', 'shift_closings', 'price_change_audit']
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
