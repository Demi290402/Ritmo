-- Ritmo — Migrazione 0004 (M2): Negozi, Acquisti reali datati, Dispensa (movimenti) e Budget mensile
-- Migrazione esclusivamente additiva: non modifica né distrugge alcun dato o schema M1.

-- =============================================================================
-- 1. NEGOZI PERSONALI
-- =============================================================================

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  city text,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, normalized_name)
);

create index if not exists idx_stores_user_name on public.stores (user_id, name);

drop trigger if exists trg_stores_touch on public.stores;
create trigger trg_stores_touch
before update on public.stores
for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 2. TRANSAZIONI DI ACQUISTO DATATE (SEPARATE DALLE STIME DEL CATALOGO)
-- =============================================================================

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  purchase_date date not null,
  store_id uuid,
  store_name_snapshot text not null default '',
  purchase_kind text not null default 'grocery' check (
    purchase_kind in ('grocery', 'restaurant', 'refund', 'adjustment')
  ),
  total_eur numeric(10,2) not null,
  linked_purchase_id uuid,
  source_document_id uuid,
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, client_mutation_id),
  foreign key (user_id, store_id) references public.stores(user_id, id) on delete set null,
  foreign key (user_id, linked_purchase_id) references public.purchases(user_id, id) on delete set null,
  foreign key (user_id, source_document_id) references public.documents(user_id, id) on delete set null,
  -- Acquisti normali hanno totale >= 0 (0 € valido per gratuito); importi negativi solo per resi/rettifiche esplicite
  constraint chk_purchases_sign check (
    (purchase_kind in ('grocery', 'restaurant') and total_eur >= 0)
    or (purchase_kind in ('refund', 'adjustment'))
  )
);

create index if not exists idx_purchases_user_date on public.purchases (user_id, purchase_date desc);

drop trigger if exists trg_purchases_touch on public.purchases;
create trigger trg_purchases_touch
before update on public.purchases
for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 3. RIGHE DI ACQUISTO (SNAPSHOT PREZZI EFFETTIVI, EXTRA E SOSTITUZIONI)
-- =============================================================================

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  purchase_id uuid not null,
  food_id uuid,
  food_name_snapshot text not null,
  item_category text not null default 'planned' check (
    item_category in ('planned', 'extra', 'substitute', 'unattributed')
  ),
  substituted_food_id uuid,
  quantity numeric(12,4) check (quantity is null or quantity > 0),
  unit text check (unit is null or unit in ('g', 'ml', 'pz', 'porzione')),
  package_count integer check (package_count is null or package_count >= 0),
  package_size numeric(12,4) check (package_size is null or package_size > 0),
  unit_price_eur numeric(10,4) check (unit_price_eur is null or unit_price_eur >= 0),
  line_total_eur numeric(10,2) not null,
  is_promo boolean not null default false,
  linked_plan_week_start date,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, purchase_id) references public.purchases(user_id, id) on delete cascade,
  foreign key (user_id, food_id) references public.foods(user_id, id) on delete set null,
  foreign key (user_id, substituted_food_id) references public.foods(user_id, id) on delete set null
);

create index if not exists idx_purchase_items_purchase on public.purchase_items (user_id, purchase_id);
create index if not exists idx_purchase_items_food on public.purchase_items (user_id, food_id);

drop trigger if exists trg_purchase_items_touch on public.purchase_items;
create trigger trg_purchase_items_touch
before update on public.purchase_items
for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 4. MOVIMENTI DISPENSA (SCORTE TRACCIATE + COSTO LOTTO PER MEDIA PONDERATA)
-- =============================================================================

create table if not exists public.pantry_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  food_id uuid not null,
  movement_date date not null,
  delta_quantity numeric(12,4) not null check (delta_quantity <> 0),
  unit text not null check (unit in ('g', 'ml', 'pz', 'porzione')),
  reason text not null check (
    reason in ('purchase', 'purchase_reversal', 'manual_adjustment', 'consumption', 'waste', 'initial_stock')
  ),
  unit_cost_eur numeric(12,6) check (unit_cost_eur is null or unit_cost_eur >= 0),
  purchase_item_id uuid,
  notes text,
  client_mutation_id uuid,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, client_mutation_id),
  foreign key (user_id, food_id) references public.foods(user_id, id) on delete cascade,
  foreign key (user_id, purchase_item_id) references public.purchase_items(user_id, id) on delete set null
);

create index if not exists idx_pantry_movements_user_food on public.pantry_movements (user_id, food_id, movement_date desc);

-- =============================================================================
-- 5. BUDGET MENSILE CONFIGURABILE
-- =============================================================================

create table if not exists public.monthly_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month_key text not null check (month_key ~ '^\d{4}-\d{2}$'),
  limit_eur numeric(10,2) not null check (limit_eur >= 0),
  warning_threshold_pct integer not null default 80 check (warning_threshold_pct between 1 and 100),
  include_restaurant_in_total boolean not null default false,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, month_key)
);

drop trigger if exists trg_monthly_budgets_touch on public.monthly_budgets;
create trigger trg_monthly_budgets_touch
before update on public.monthly_budgets
for each row execute function public.ritmo_touch_updated_at();
