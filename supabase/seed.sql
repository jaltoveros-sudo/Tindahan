-- ============================================================================
-- AgriPOS Starter Catalog & Initial Stock Seed (Panay Feeds • Bodega • Ponte Veg)
-- Safe to run once after 001_initial_schema.sql in Supabase SQL Editor.
-- ============================================================================

insert into public.products (
  sku, name, product_line, category, brand,
  kg_per_sack, sack_price, half_sack_price, kilo_price, cost_per_sack,
  veg_unit, unit_price, cost_per_unit, low_stock_threshold
)
values
  -- FEEDS (Stored in Bodega as Sacks; Sold at Panay as Sack / Half-Sack / Kilo)
  ('FD-HOG-001', 'B-Meg Hog Pre-Starter',        'feeds', 'Hog Feeds',     'B-Meg',       25, 1380, 700,  60, 1210, null, null, null, 8),
  ('FD-HOG-002', 'B-Meg Hog Starter Crumble',    'feeds', 'Hog Feeds',     'B-Meg',       50, 1980, 1000, 44, 1760, null, null, null, 10),
  ('FD-HOG-003', 'Purina Hog Grower Pellets',    'feeds', 'Hog Feeds',     'Purina',      50, 1860, 940,  41, 1650, null, null, null, 10),
  ('FD-HOG-004', 'Pilmico Hog Finisher',         'feeds', 'Hog Feeds',     'Pilmico',     50, 1790, 905,  39, 1590, null, null, null, 8),
  ('FD-PLT-001', 'B-Meg Integra 1000 Chick',     'feeds', 'Poultry Feeds', 'B-Meg',       50, 2120, 1070, 46, 1890, null, null, null, 8),
  ('FD-PLT-002', 'Thunderbird Platinum Gamefowl','feeds', 'Poultry Feeds', 'Thunderbird', 25, 1620, 820,  68, 1430, null, null, null, 6),
  ('FD-PLT-003', 'Purina Layer Mash',            'feeds', 'Poultry Feeds', 'Purina',      50, 1890, 955,  42, 1680, null, null, null, 8),
  ('FD-AQU-001', 'B-Meg Tilapia Floater Starter','feeds', 'Aqua Feeds',    'B-Meg',       25, 1180, 600,  51, 1020, null, null, null, 6),

  -- VEGETABLES (Sold & Stocked at Ponte Market POS)
  ('VG-SPC-001', 'Red Onions (Sibuyas Pula)',    'vegetables', 'Spices & Aromatics', null, null, null, null, null, null, 'kg',     140, 105, 15),
  ('VG-SPC-002', 'Garlic (Bawang)',              'vegetables', 'Spices & Aromatics', null, null, null, null, null, null, 'kg',     180, 135, 10),
  ('VG-SPC-003', 'Ginger (Luya)',                'vegetables', 'Spices & Aromatics', null, null, null, null, null, null, 'kg',     160, 120, 8),
  ('VG-FRT-001', 'Tomatoes (Kamatis)',           'vegetables', 'Fruiting Veg',       null, null, null, null, null, null, 'kg',      85,  58, 12),
  ('VG-FRT-002', 'Eggplant (Talong)',            'vegetables', 'Fruiting Veg',       null, null, null, null, null, null, 'kg',      90,  62, 10),
  ('VG-FRT-003', 'Squash (Kalabasa)',            'vegetables', 'Fruiting Veg',       null, null, null, null, null, null, 'kg',      55,  36, 15),
  ('VG-LFY-001', 'Pechay Tagalog',               'vegetables', 'Leafy Greens',       null, null, null, null, null, null, 'bundle',  35,  20, 12),
  ('VG-LFY-002', 'Kangkong (Water Spinach)',     'vegetables', 'Leafy Greens',       null, null, null, null, null, null, 'bundle',  25,  14, 15),
  ('VG-FRT-004', 'String Beans (Sitaw)',         'vegetables', 'Fruiting Veg',       null, null, null, null, null, null, 'bundle',  40,  25, 12),
  ('VG-ROT-001', 'Carrots',                      'vegetables', 'Root Crops',         null, null, null, null, null, null, 'kg',     110,  78, 10)
on conflict (sku) do nothing;

-- Seed Initial Bodega Bulk Sacks (Warehouse)
insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
select 'bodega', p.id,
  case p.sku
    when 'FD-HOG-001' then 30
    when 'FD-HOG-002' then 55
    when 'FD-HOG-003' then 48
    when 'FD-HOG-004' then 40
    when 'FD-PLT-001' then 36
    when 'FD-PLT-002' then 22
    when 'FD-PLT-003' then 32
    when 'FD-AQU-001' then 18
    else 20
  end, 0, 0
from public.products p
where p.product_line = 'feeds'
on conflict (branch_code, product_id) do nothing;

-- Seed Initial Panay Retail Store Stock (Sealed Sacks + Open/Repacked Loose Kilos)
insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
select 'panay', p.id,
  case p.sku
    when 'FD-HOG-001' then 6
    when 'FD-HOG-002' then 12
    when 'FD-HOG-003' then 10
    when 'FD-HOG-004' then 9
    when 'FD-PLT-001' then 7
    when 'FD-PLT-002' then 5
    when 'FD-PLT-003' then 8
    when 'FD-AQU-001' then 4
    else 5
  end,
  case p.sku
    when 'FD-HOG-001' then 14.5
    when 'FD-HOG-002' then 32.0
    when 'FD-HOG-003' then 28.5
    when 'FD-HOG-004' then 18.0
    when 'FD-PLT-001' then 22.0
    when 'FD-PLT-002' then 11.0
    when 'FD-PLT-003' then 19.5
    when 'FD-AQU-001' then 9.0
    else 10.0
  end,
  0
from public.products p
where p.product_line = 'feeds'
on conflict (branch_code, product_id) do nothing;

-- Seed Initial Ponte Fresh Vegetables Stock
insert into public.inventory_balances (branch_code, product_id, whole_sacks, loose_kg, unit_qty)
select 'ponte', p.id, 0, 0,
  case p.sku
    when 'VG-SPC-001' then 42.0
    when 'VG-SPC-002' then 25.0
    when 'VG-SPC-003' then 18.5
    when 'VG-FRT-001' then 34.0
    when 'VG-FRT-002' then 26.5
    when 'VG-FRT-003' then 48.0
    when 'VG-LFY-001' then 35
    when 'VG-LFY-002' then 40
    when 'VG-FRT-004' then 30
    when 'VG-ROT-001' then 22.0
    else 20
  end
from public.products p
where p.product_line = 'vegetables'
on conflict (branch_code, product_id) do nothing;
