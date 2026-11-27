-- FILE: supabase/migrations/202611270004_m2_shopping_pantry_budget.sql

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


-- FILE: supabase/migrations/202611270005_m2_rls_and_rpc.sql

-- Ritmo — Migrazione 0005 (M2): RLS, Grant minimi e RPC transazionali per acquisti e dispensa

-- Revoca accesso anonimo/pubblico
revoke all on public.stores from anon, public;
revoke all on public.purchases from anon, public;
revoke all on public.purchase_items from anon, public;
revoke all on public.pantry_movements from anon, public;
revoke all on public.monthly_budgets from anon, public;

-- Grant minimi al ruolo authenticated (filtrati da RLS)
grant select, insert, update, delete on public.stores to authenticated;
grant select, insert, update, delete on public.purchases to authenticated;
grant select, insert, update, delete on public.purchase_items to authenticated;
grant select, insert, update, delete on public.pantry_movements to authenticated;
grant select, insert, update, delete on public.monthly_budgets to authenticated;

-- Abilita e forza RLS su tutte le tabelle M2
alter table public.stores enable row level security;
alter table public.stores force row level security;

alter table public.purchases enable row level security;
alter table public.purchases force row level security;

alter table public.purchase_items enable row level security;
alter table public.purchase_items force row level security;

alter table public.pantry_movements enable row level security;
alter table public.pantry_movements force row level security;

alter table public.monthly_budgets enable row level security;
alter table public.monthly_budgets force row level security;

-- Policy owner-only su tutte le tabelle M2
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'stores',
    'purchases',
    'purchase_items',
    'pantry_movements',
    'monthly_budgets'
  ]
  loop
    execute format('drop policy if exists %I on public.%I;', tbl || '_select_own', tbl);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id);', tbl || '_select_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_insert_own', tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id);', tbl || '_insert_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_update_own', tbl);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);', tbl || '_update_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_delete_own', tbl);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id);', tbl || '_delete_own', tbl);
  end loop;
end
$$;

-- =============================================================================
-- 1. REGISTRAZIONE ACQUISTO DATATO IN TRANSAZIONE UNICA E IDEMPOTENTE
--    Crea negozio (se nuovo), purchase, purchase_items e movimenti dispensa collegati.
-- =============================================================================

create or replace function public.ritmo_record_purchase(
  p_mutation_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_existing jsonb;
  v_store_name text := trim(coalesce(p_payload ->> 'store_name', ''));
  v_store_norm text := lower(regexp_replace(v_store_name, '\s+', ' ', 'g'));
  v_store_id uuid := nullif(p_payload ->> 'store_id', '')::uuid;
  v_purchase_id uuid;
  v_purchase_date date := (p_payload ->> 'purchase_date')::date;
  v_purchase_kind text := coalesce(nullif(p_payload ->> 'purchase_kind', ''), 'grocery');
  v_item jsonb;
  v_item_id uuid;
  v_food_id uuid;
  v_qty numeric;
  v_line_total numeric;
  v_unit text;
  v_items_count integer := 0;
  v_pantry_updates integer := 0;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select response_json into v_existing
  from public.client_mutations
  where user_id = v_user_id and mutation_id = p_mutation_id;

  if v_existing is not null then
    return v_existing;
  end if;

  -- Upsert negozio se fornito per nome
  if v_store_id is null and length(v_store_norm) > 0 then
    insert into public.stores (user_id, name, normalized_name)
    values (v_user_id, v_store_name, v_store_norm)
    on conflict (user_id, normalized_name) do update set name = excluded.name
    returning id into v_store_id;
  end if;

  insert into public.purchases (
    user_id, purchase_date, store_id, store_name_snapshot, purchase_kind,
    total_eur, linked_purchase_id, source_document_id, notes, client_mutation_id
  )
  values (
    v_user_id,
    v_purchase_date,
    v_store_id,
    v_store_name,
    v_purchase_kind,
    (p_payload ->> 'total_eur')::numeric,
    nullif(p_payload ->> 'linked_purchase_id', '')::uuid,
    nullif(p_payload ->> 'source_document_id', '')::uuid,
    p_payload ->> 'notes',
    p_mutation_id
  )
  returning id into v_purchase_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'items', '[]'::jsonb))
  loop
    v_food_id := nullif(v_item ->> 'food_id', '')::uuid;
    v_qty := nullif(v_item ->> 'quantity', '')::numeric;
    v_line_total := (v_item ->> 'line_total_eur')::numeric;
    v_unit := nullif(v_item ->> 'unit', '');

    insert into public.purchase_items (
      user_id, purchase_id, food_id, food_name_snapshot, item_category,
      substituted_food_id, quantity, unit, package_count, package_size,
      unit_price_eur, line_total_eur, is_promo, linked_plan_week_start, notes
    )
    values (
      v_user_id,
      v_purchase_id,
      v_food_id,
      coalesce(nullif(v_item ->> 'food_name_snapshot', ''), 'Voce spesa'),
      coalesce(nullif(v_item ->> 'item_category', ''), 'planned'),
      nullif(v_item ->> 'substituted_food_id', '')::uuid,
      v_qty,
      v_unit,
      nullif(v_item ->> 'package_count', '')::integer,
      nullif(v_item ->> 'package_size', '')::numeric,
      nullif(v_item ->> 'unit_price_eur', '')::numeric,
      v_line_total,
      coalesce((v_item ->> 'is_promo')::boolean, false),
      nullif(v_item ->> 'linked_plan_week_start', '')::date,
      v_item ->> 'notes'
    )
    returning id into v_item_id;

    v_items_count := v_items_count + 1;

    -- Aggiorna dispensa solo per acquisti supermercato con alimento collegato e quantità nota > 0
    if v_purchase_kind = 'grocery'
       and v_food_id is not null
       and v_qty is not null
       and v_qty > 0
       and v_unit is not null
       and coalesce((v_item ->> 'add_to_pantry')::boolean, true)
    then
      insert into public.pantry_movements (
        user_id, food_id, movement_date, delta_quantity, unit, reason, unit_cost_eur, purchase_item_id, notes
      )
      values (
        v_user_id,
        v_food_id,
        v_purchase_date,
        v_qty,
        v_unit,
        'purchase',
        case when v_line_total >= 0 then v_line_total / v_qty else null end,
        v_item_id,
        'Acquisto ' || coalesce(nullif(v_store_name, ''), 'spesa')
      );
      v_pantry_updates := v_pantry_updates + 1;
    end if;
  end loop;

  v_result := jsonb_build_object(
    'purchase_id', v_purchase_id,
    'store_id', v_store_id,
    'items_count', v_items_count,
    'pantry_updates', v_pantry_updates,
    'deduplicated', false
  );

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'record_purchase', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_record_purchase(uuid, jsonb) to authenticated;

-- =============================================================================
-- 2. ELIMINAZIONE ACQUISTO CON STORNATURA TRACCIATA DELLA DISPENSA (D16)
-- =============================================================================

create or replace function public.ritmo_delete_purchase(
  p_purchase_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_mov record;
  v_reversals integer := 0;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  -- Registra movimento inverso tracciato per ogni carico dispensa generato da questo acquisto
  for v_mov in
    select pm.food_id, pm.delta_quantity, pm.unit, pm.unit_cost_eur
    from public.pantry_movements pm
    join public.purchase_items pi on pi.id = pm.purchase_item_id and pi.user_id = pm.user_id
    where pm.user_id = v_user_id
      and pi.purchase_id = p_purchase_id
      and pm.reason = 'purchase'
  loop
    insert into public.pantry_movements (
      user_id, food_id, movement_date, delta_quantity, unit, reason, unit_cost_eur, notes
    )
    values (
      v_user_id,
      v_mov.food_id,
      current_date,
      -v_mov.delta_quantity,
      v_mov.unit,
      'purchase_reversal',
      v_mov.unit_cost_eur,
      'Storno dispensa per eliminazione acquisto'
    );
    v_reversals := v_reversals + 1;
  end loop;

  delete from public.purchases where id = p_purchase_id and user_id = v_user_id;

  return jsonb_build_object('deleted', true, 'pantry_reversals', v_reversals);
end;
$$;

grant execute on function public.ritmo_delete_purchase(uuid) to authenticated;

-- =============================================================================
-- 3. MOVIMENTO MANUALE DISPENSA IDEMPOTENTE (NON CREA SCONTRINI!)
-- =============================================================================

create or replace function public.ritmo_adjust_pantry(
  p_mutation_id uuid,
  p_food_id uuid,
  p_movement_date date,
  p_delta_quantity numeric,
  p_unit text,
  p_reason text default 'manual_adjustment',
  p_notes text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_existing jsonb;
  v_mov_id uuid;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select response_json into v_existing
  from public.client_mutations
  where user_id = v_user_id and mutation_id = p_mutation_id;

  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.pantry_movements (
    user_id, food_id, movement_date, delta_quantity, unit, reason, notes, client_mutation_id
  )
  values (
    v_user_id, p_food_id, p_movement_date, p_delta_quantity, p_unit, p_reason, p_notes, p_mutation_id
  )
  returning id into v_mov_id;

  v_result := jsonb_build_object('pantry_movement_id', v_mov_id, 'deduplicated', false);

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'adjust_pantry', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_adjust_pantry(uuid, uuid, date, numeric, text, text, text) to authenticated;
