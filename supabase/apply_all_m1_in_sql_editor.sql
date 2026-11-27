-- FILE: supabase/migrations/202611270001_m1_core_schema.sql

-- Ritmo — Migrazione 0001 (M1): Schema core per utente, catalogo, piano, diario, acqua, documenti e idempotenza
-- Compatibile con PostgreSQL 15+ / Supabase.
-- Nota architetturale: ogni tabella privata usa user_id + vincoli compositi (user_id, id) sulle FK figlie
-- così nessuna riga figlia può puntare a un record privato di un altro utente neppure via API diretta.

create extension if not exists pgcrypto;

-- Trigger helper per updated_at e revision
create or replace function public.ritmo_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  if tg_op = 'UPDATE' then
    new.revision = coalesce(old.revision, 1) + 1;
  end if;
  return new;
end;
$$;

-- =============================================================================
-- 1. PROFILO E OBIETTIVI VERSIONATI
-- =============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  timezone text not null default 'Europe/Rome',
  birth_year integer check (birth_year is null or (birth_year between 1900 and 2100)),
  height_cm numeric(5,1) check (height_cm is null or (height_cm between 50 and 260)),
  activity_level text,
  descriptive_goal text,
  theme_preference text not null default 'light' check (theme_preference in ('light', 'dark', 'system')),
  onboarding_completed_at timestamptz,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_touch on public.profiles;
create trigger trg_profiles_touch
before update on public.profiles
for each row execute function public.ritmo_touch_updated_at();

-- Auto-creazione profilo alla registrazione Auth (nessun default anagrafico/nutrizionale di Demi)
create or replace function public.ritmo_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, ''), '@', 1),
    ''
  );
  insert into public.profiles (id, display_name, timezone)
  values (new.id, v_name, 'Europe/Rome')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.ritmo_handle_new_user();

-- =============================================================================
-- 2. DOCUMENTI E IMPORT (STAGING E PROVENIENZA)
-- =============================================================================

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256_hex text not null,
  storage_path text,
  status text not null default 'uploaded' check (
    status in ('uploading', 'pending', 'processing', 'to_verify', 'confirmed', 'cancelled', 'error', 'unsupported', 'uploaded')
  ),
  destination text not null default 'archive',
  parser_version text,
  metadata_json jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id)
);

create index if not exists idx_documents_user_hash on public.documents (user_id, sha256_hex);

drop trigger if exists trg_documents_touch on public.documents;
create trigger trg_documents_touch
before update on public.documents
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.nutrition_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  version integer not null default 1 check (version >= 1),
  valid_from date not null,
  valid_to date,
  kcal numeric(8,2) check (kcal is null or kcal >= 0),
  protein_g numeric(8,2) check (protein_g is null or protein_g >= 0),
  carbohydrate_g numeric(8,2) check (carbohydrate_g is null or carbohydrate_g >= 0),
  fat_g numeric(8,2) check (fat_g is null or fat_g >= 0),
  fibre_g numeric(8,2) check (fibre_g is null or fibre_g >= 0),
  water_ml integer check (water_ml is null or water_ml >= 0),
  source_kind text not null default 'manual' check (source_kind in ('manual', 'excel_guide', 'pdf_guide')),
  source_document_id uuid,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, source_document_id) references public.documents(user_id, id) on delete set null
);

create index if not exists idx_nutrition_targets_user_valid on public.nutrition_targets (user_id, valid_from desc);

drop trigger if exists trg_nutrition_targets_touch on public.nutrition_targets;
create trigger trg_nutrition_targets_touch
before update on public.nutrition_targets
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null,
  parser_version text not null,
  status text not null check (status in ('staged', 'confirmed', 'cancelled', 'failed')),
  week_start_date date,
  applied_targets boolean not null default false,
  preview_summary_json jsonb not null default '{}'::jsonb,
  result_summary_json jsonb not null default '{}'::jsonb,
  error_message text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, client_mutation_id),
  foreign key (user_id, document_id) references public.documents(user_id, id) on delete cascade
);

drop trigger if exists trg_import_jobs_touch on public.import_jobs;
create trigger trg_import_jobs_touch
before update on public.import_jobs
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.import_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  import_job_id uuid not null,
  document_id uuid not null,
  sheet_name text,
  cell_range text,
  page_number integer,
  entity_type text not null,
  entity_id uuid not null,
  raw_reference text,
  created_at timestamptz not null default timezone('utc', now()),
  foreign key (user_id, import_job_id) references public.import_jobs(user_id, id) on delete cascade,
  foreign key (user_id, document_id) references public.documents(user_id, id) on delete cascade
);

create index if not exists idx_import_sources_entity on public.import_sources (user_id, entity_type, entity_id);

-- =============================================================================
-- 3. CATALOGO ALIMENTI, RICETTE E INGREDIENTI
-- =============================================================================

create table if not exists public.foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  external_source_id text,
  name text not null,
  unit text not null check (unit in ('g', 'ml', 'pz', 'porzione')),
  kcal_per_100 numeric(10,4) not null check (kcal_per_100 >= 0),
  protein_g_per_100 numeric(10,4) not null check (protein_g_per_100 >= 0),
  carbohydrate_g_per_100 numeric(10,4) not null check (carbohydrate_g_per_100 >= 0),
  fat_g_per_100 numeric(10,4) not null check (fat_g_per_100 >= 0),
  fibre_g_per_100 numeric(10,4) not null default 0 check (fibre_g_per_100 >= 0),
  package_price_eur numeric(10,4) check (package_price_eur is null or package_price_eur >= 0),
  package_usable_quantity numeric(12,4) check (package_usable_quantity is null or package_usable_quantity > 0),
  edible_factor numeric(6,4) check (edible_factor is null or (edible_factor > 0 and edible_factor <= 1)),
  grams_per_piece numeric(10,4) check (grams_per_piece is null or grams_per_piece > 0),
  density_g_per_ml numeric(10,4) check (density_g_per_ml is null or density_g_per_ml > 0),
  category text not null default 'Altro',
  brand text,
  store_name text,
  price_date date,
  notes text,
  macro_source text,
  price_source text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, external_source_id)
);

create index if not exists idx_foods_user_category on public.foods (user_id, category);

drop trigger if exists trg_foods_touch on public.foods;
create trigger trg_foods_touch
before update on public.foods
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  external_source_id text,
  name text not null,
  category text not null default 'Pasto principale',
  servings numeric(8,3) not null default 1 check (servings > 0),
  is_manual_estimate boolean not null default false,
  manual_kcal numeric(10,4) check (manual_kcal is null or manual_kcal >= 0),
  manual_protein_g numeric(10,4) check (manual_protein_g is null or manual_protein_g >= 0),
  manual_carbohydrate_g numeric(10,4) check (manual_carbohydrate_g is null or manual_carbohydrate_g >= 0),
  manual_fat_g numeric(10,4) check (manual_fat_g is null or manual_fat_g >= 0),
  manual_fibre_g numeric(10,4) check (manual_fibre_g is null or manual_fibre_g >= 0),
  manual_estimated_cost_eur numeric(10,4) check (manual_estimated_cost_eur is null or manual_estimated_cost_eur >= 0),
  prep_minutes integer check (prep_minutes is null or prep_minutes >= 0),
  logistics_label text not null default 'A casa',
  requires_fridge boolean not null default false,
  requires_microwave boolean not null default false,
  preparation_notes text,
  image_storage_path text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, external_source_id)
);

create index if not exists idx_recipes_user_category on public.recipes (user_id, category);

drop trigger if exists trg_recipes_touch on public.recipes;
create trigger trg_recipes_touch
before update on public.recipes
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recipe_id uuid not null,
  food_id uuid not null,
  quantity numeric(12,4) not null check (quantity > 0),
  unit text not null check (unit in ('g', 'ml', 'pz', 'porzione')),
  prep_state text not null default 'crudo' check (prep_state in ('crudo', 'cotto', 'sgocciolato', 'edibile', 'pronto')),
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  revision integer not null default 1,
  unique (user_id, id),
  foreign key (user_id, recipe_id) references public.recipes(user_id, id) on delete cascade,
  foreign key (user_id, food_id) references public.foods(user_id, id) on delete restrict
);

create index if not exists idx_recipe_ingredients_recipe on public.recipe_ingredients (user_id, recipe_id);

drop trigger if exists trg_recipe_ingredients_touch on public.recipe_ingredients;
create trigger trg_recipe_ingredients_touch
before update on public.recipe_ingredients
for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 4. PIANO SETTIMANALE (SEPARATO DAL DIARIO REALE)
-- =============================================================================

create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  start_date date not null,
  is_active boolean not null default true,
  source_document_id uuid,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, source_document_id) references public.documents(user_id, id) on delete set null
);

create index if not exists idx_meal_plans_user_active on public.meal_plans (user_id, is_active, start_date desc);

drop trigger if exists trg_meal_plans_touch on public.meal_plans;
create trigger trg_meal_plans_touch
before update on public.meal_plans
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.planned_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  meal_plan_id uuid not null,
  plan_date date not null,
  weekday_index smallint not null check (weekday_index between 0 and 6),
  day_context text not null default '',
  day_note text,
  slot_type text not null check (slot_type in ('colazione', 'spuntino', 'pranzo', 'merenda', 'cena', 'extra')),
  slot_order smallint not null default 0,
  scheduled_time text,
  recipe_id uuid,
  servings numeric(8,3) not null default 1 check (servings > 0),
  custom_title text,
  custom_ingredients_json jsonb,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, meal_plan_id, plan_date, slot_type, slot_order),
  foreign key (user_id, meal_plan_id) references public.meal_plans(user_id, id) on delete cascade,
  foreign key (user_id, recipe_id) references public.recipes(user_id, id) on delete set null
);

create index if not exists idx_planned_meals_user_date on public.planned_meals (user_id, plan_date);

drop trigger if exists trg_planned_meals_touch on public.planned_meals;
create trigger trg_planned_meals_touch
before update on public.planned_meals
for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 5. DIARIO PASTI REALI (SNAPSHOT IMMUTABILE) E ACQUA CONDIVISA
-- =============================================================================

create table if not exists public.meal_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  logged_at timestamptz not null default timezone('utc', now()),
  slot_type text not null check (slot_type in ('colazione', 'spuntino', 'pranzo', 'merenda', 'cena', 'extra')),
  status text not null check (status in ('consumed', 'skipped')),
  source_kind text not null check (source_kind in ('planned', 'modified', 'single_food', 'eating_out')),
  planned_meal_id uuid,
  is_extra_portion boolean not null default false,
  recipe_id uuid,
  servings numeric(8,3) not null default 1 check (servings >= 0),
  title_snapshot text not null,
  kcal_snapshot numeric(10,4) check (kcal_snapshot is null or kcal_snapshot >= 0),
  protein_g_snapshot numeric(10,4) check (protein_g_snapshot is null or protein_g_snapshot >= 0),
  carbohydrate_g_snapshot numeric(10,4) check (carbohydrate_g_snapshot is null or carbohydrate_g_snapshot >= 0),
  fat_g_snapshot numeric(10,4) check (fat_g_snapshot is null or fat_g_snapshot >= 0),
  fibre_g_snapshot numeric(10,4) check (fibre_g_snapshot is null or fibre_g_snapshot >= 0),
  estimated_cost_eur_snapshot numeric(10,4) check (estimated_cost_eur_snapshot is null or estimated_cost_eur_snapshot >= 0),
  is_estimate boolean not null default false,
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, client_mutation_id),
  foreign key (user_id, planned_meal_id) references public.planned_meals(user_id, id) on delete set null,
  foreign key (user_id, recipe_id) references public.recipes(user_id, id) on delete set null
);

-- Previene doppio log della stessa occorrenza pianificata da doppio tap/retry, consentendo seconda porzione esplicita
create unique index if not exists uq_meal_logs_single_planned_occurrence
  on public.meal_logs (user_id, planned_meal_id)
  where planned_meal_id is not null and is_extra_portion = false;

create index if not exists idx_meal_logs_user_date on public.meal_logs (user_id, log_date);

drop trigger if exists trg_meal_logs_touch on public.meal_logs;
create trigger trg_meal_logs_touch
before update on public.meal_logs
for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.meal_log_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  meal_log_id uuid not null,
  food_id uuid,
  food_name_snapshot text not null,
  quantity numeric(12,4) not null check (quantity > 0),
  unit text not null check (unit in ('g', 'ml', 'pz', 'porzione')),
  kcal_snapshot numeric(10,4) not null default 0 check (kcal_snapshot >= 0),
  protein_g_snapshot numeric(10,4) not null default 0 check (protein_g_snapshot >= 0),
  carbohydrate_g_snapshot numeric(10,4) not null default 0 check (carbohydrate_g_snapshot >= 0),
  fat_g_snapshot numeric(10,4) not null default 0 check (fat_g_snapshot >= 0),
  fibre_g_snapshot numeric(10,4) not null default 0 check (fibre_g_snapshot >= 0),
  estimated_cost_eur_snapshot numeric(10,4) check (estimated_cost_eur_snapshot is null or estimated_cost_eur_snapshot >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  foreign key (user_id, meal_log_id) references public.meal_logs(user_id, id) on delete cascade,
  foreign key (user_id, food_id) references public.foods(user_id, id) on delete set null
);

create index if not exists idx_meal_log_items_log on public.meal_log_items (user_id, meal_log_id);

create table if not exists public.water_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_date date not null,
  recorded_at timestamptz not null default timezone('utc', now()),
  amount_ml integer not null check (amount_ml <> 0),
  reverses_event_id uuid,
  client_mutation_id uuid,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  unique (user_id, client_mutation_id),
  foreign key (user_id, reverses_event_id) references public.water_events(user_id, id) on delete set null
);

create index if not exists idx_water_events_user_date on public.water_events (user_id, event_date);

-- =============================================================================
-- 6. IDEMPOTENZA SERVER PER SINCRONIZZAZIONE OFFLINE E RETRY
-- =============================================================================

create table if not exists public.client_mutations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mutation_id uuid not null,
  mutation_type text not null,
  status text not null check (status in ('applied', 'conflict', 'rejected')),
  response_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, mutation_id)
);


-- FILE: supabase/migrations/202611270002_m1_rls_and_storage.sql

-- Ritmo — Migrazione 0002 (M1): Row Level Security, Grant minimi e Storage privato
-- Invariante: nessun accesso anonimo a tabelle private, nessuna scorciatoia `or auth.uid() is null`,
-- nessuna esposizione trasversale tra utenti A e B anche con richieste API dirette (P01–P03).

-- Revoca accesso pubblico/anonimo sulle tabelle private
revoke all on public.profiles from anon, public;
revoke all on public.documents from anon, public;
revoke all on public.nutrition_targets from anon, public;
revoke all on public.import_jobs from anon, public;
revoke all on public.import_sources from anon, public;
revoke all on public.foods from anon, public;
revoke all on public.recipes from anon, public;
revoke all on public.recipe_ingredients from anon, public;
revoke all on public.meal_plans from anon, public;
revoke all on public.planned_meals from anon, public;
revoke all on public.meal_logs from anon, public;
revoke all on public.meal_log_items from anon, public;
revoke all on public.water_events from anon, public;
revoke all on public.client_mutations from anon, public;

-- Grant minimi al ruolo authenticated (sempre filtrati da RLS)
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.documents to authenticated;
grant select, insert, update, delete on public.nutrition_targets to authenticated;
grant select, insert, update, delete on public.import_jobs to authenticated;
grant select, insert, update, delete on public.import_sources to authenticated;
grant select, insert, update, delete on public.foods to authenticated;
grant select, insert, update, delete on public.recipes to authenticated;
grant select, insert, update, delete on public.recipe_ingredients to authenticated;
grant select, insert, update, delete on public.meal_plans to authenticated;
grant select, insert, update, delete on public.planned_meals to authenticated;
grant select, insert, update, delete on public.meal_logs to authenticated;
grant select, insert, update, delete on public.meal_log_items to authenticated;
grant select, insert, update, delete on public.water_events to authenticated;
grant select, insert on public.client_mutations to authenticated;

-- Abilita e forza RLS su tutte le tabelle
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

alter table public.documents enable row level security;
alter table public.documents force row level security;

alter table public.nutrition_targets enable row level security;
alter table public.nutrition_targets force row level security;

alter table public.import_jobs enable row level security;
alter table public.import_jobs force row level security;

alter table public.import_sources enable row level security;
alter table public.import_sources force row level security;

alter table public.foods enable row level security;
alter table public.foods force row level security;

alter table public.recipes enable row level security;
alter table public.recipes force row level security;

alter table public.recipe_ingredients enable row level security;
alter table public.recipe_ingredients force row level security;

alter table public.meal_plans enable row level security;
alter table public.meal_plans force row level security;

alter table public.planned_meals enable row level security;
alter table public.planned_meals force row level security;

alter table public.meal_logs enable row level security;
alter table public.meal_logs force row level security;

alter table public.meal_log_items enable row level security;
alter table public.meal_log_items force row level security;

alter table public.water_events enable row level security;
alter table public.water_events force row level security;

alter table public.client_mutations enable row level security;
alter table public.client_mutations force row level security;

-- Policy: profiles (chiave primaria id = auth.uid())
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated using ((select auth.uid()) = id);

-- Policy standard owner-only per tutte le tabelle con user_id
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'documents',
    'nutrition_targets',
    'import_jobs',
    'import_sources',
    'foods',
    'recipes',
    'recipe_ingredients',
    'meal_plans',
    'planned_meals',
    'meal_logs',
    'meal_log_items',
    'water_events'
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

-- client_mutations: append-only per il proprietario
drop policy if exists "client_mutations_select_own" on public.client_mutations;
create policy "client_mutations_select_own" on public.client_mutations
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "client_mutations_insert_own" on public.client_mutations;
create policy "client_mutations_insert_own" on public.client_mutations
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- =============================================================================
-- STORAGE PRIVATO: bucket documenti e media personali (public = false)
-- Convenzione percorsi obbligatoria: {user_id}/{uuid}-{filename}
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'ritmo-documents',
    'ritmo-documents',
    false,
    15728640, -- 15 MB limite iniziale dichiarato
    array[
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'text/markdown',
      'application/json',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]
  ),
  (
    'ritmo-media',
    'ritmo-media',
    false,
    10485760, -- 10 MB per foto ricette/pasti/corpo private
    array[
      'image/jpeg',
      'image/png',
      'image/webp'
    ]
  )
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Policy Storage: solo il proprietario della cartella radice {user_id}/ può leggere/scrivere/eliminare
drop policy if exists "ritmo_documents_owner_select" on storage.objects;
create policy "ritmo_documents_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_insert" on storage.objects;
create policy "ritmo_documents_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_update" on storage.objects;
create policy "ritmo_documents_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_delete" on storage.objects;
create policy "ritmo_documents_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_select" on storage.objects;
create policy "ritmo_media_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_insert" on storage.objects;
create policy "ritmo_media_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_update" on storage.objects;
create policy "ritmo_media_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_delete" on storage.objects;
create policy "ritmo_media_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );


-- FILE: supabase/migrations/202611270003_m1_rpc_transactions.sql

-- Ritmo — Migrazione 0003 (M1): Funzioni RPC transazionali e idempotenti (SECURITY INVOKER)
-- Tutte le funzioni girano come SECURITY INVOKER: rispettano sempre RLS e usano (select auth.uid()) lato server.

-- =============================================================================
-- 1. CONFERMA IMPORT EXCEL IN TRANSAZIONE UNICA E IDEMPOTENTE
-- =============================================================================

create or replace function public.ritmo_confirm_excel_import(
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
  v_doc_id uuid;
  v_job_id uuid;
  v_plan_id uuid;
  v_food jsonb;
  v_recipe jsonb;
  v_ing jsonb;
  v_meal jsonb;
  v_food_id uuid;
  v_recipe_id uuid;
  v_target jsonb;
  v_foods_count integer := 0;
  v_recipes_count integer := 0;
  v_links_count integer := 0;
  v_meals_count integer := 0;
  v_target_applied boolean := false;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta per confermare l''import.' using errcode = '42501';
  end if;

  -- Idempotenza transazionale: se p_mutation_id è già stata applicata per questo utente, restituisci lo stesso esito
  select response_json into v_existing
  from public.client_mutations
  where user_id = v_user_id and mutation_id = p_mutation_id;

  if v_existing is not null then
    return v_existing;
  end if;

  -- 1. Registra documento privato
  insert into public.documents (
    user_id, file_name, mime_type, size_bytes, sha256_hex, storage_path,
    status, destination, parser_version, metadata_json
  )
  values (
    v_user_id,
    coalesce(p_payload -> 'document' ->> 'file_name', 'piano.xlsx'),
    coalesce(p_payload -> 'document' ->> 'mime_type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    coalesce((p_payload -> 'document' ->> 'size_bytes')::bigint, 0),
    coalesce(p_payload -> 'document' ->> 'sha256_hex', ''),
    p_payload -> 'document' ->> 'storage_path',
    'confirmed',
    'nutrition_plan',
    coalesce(p_payload ->> 'parser_version', 'xlsx-v1'),
    coalesce(p_payload -> 'document' -> 'metadata_json', '{}'::jsonb)
  )
  returning id into v_doc_id;

  -- 2. Crea import_job
  insert into public.import_jobs (
    user_id, document_id, parser_version, status, week_start_date,
    applied_targets, preview_summary_json, client_mutation_id
  )
  values (
    v_user_id,
    v_doc_id,
    coalesce(p_payload ->> 'parser_version', 'xlsx-v1'),
    'confirmed',
    nullif(p_payload ->> 'week_start_date', '')::date,
    coalesce((p_payload ->> 'apply_targets')::boolean, false),
    coalesce(p_payload -> 'preview_summary', '{}'::jsonb),
    p_mutation_id
  )
  returning id into v_job_id;

  -- 3. Upsert alimenti (se selezionati)
  if coalesce((p_payload ->> 'import_catalog')::boolean, true) then
    for v_food in select * from jsonb_array_elements(coalesce(p_payload -> 'foods', '[]'::jsonb))
    loop
      insert into public.foods (
        user_id, external_source_id, name, unit,
        kcal_per_100, protein_g_per_100, carbohydrate_g_per_100, fat_g_per_100, fibre_g_per_100,
        package_price_eur, package_usable_quantity, category, notes, macro_source, price_source
      )
      values (
        v_user_id,
        nullif(v_food ->> 'external_source_id', ''),
        v_food ->> 'name',
        coalesce(v_food ->> 'unit', 'g'),
        (v_food ->> 'kcal_per_100')::numeric,
        (v_food ->> 'protein_g_per_100')::numeric,
        (v_food ->> 'carbohydrate_g_per_100')::numeric,
        (v_food ->> 'fat_g_per_100')::numeric,
        coalesce((v_food ->> 'fibre_g_per_100')::numeric, 0),
        nullif(v_food ->> 'package_price_eur', '')::numeric,
        nullif(v_food ->> 'package_usable_quantity', '')::numeric,
        coalesce(nullif(v_food ->> 'category', ''), 'Altro'),
        v_food ->> 'notes',
        v_food ->> 'macro_source',
        v_food ->> 'price_source'
      )
      on conflict (user_id, external_source_id) do update set
        name = excluded.name,
        unit = excluded.unit,
        kcal_per_100 = excluded.kcal_per_100,
        protein_g_per_100 = excluded.protein_g_per_100,
        carbohydrate_g_per_100 = excluded.carbohydrate_g_per_100,
        fat_g_per_100 = excluded.fat_g_per_100,
        fibre_g_per_100 = excluded.fibre_g_per_100,
        package_price_eur = excluded.package_price_eur,
        package_usable_quantity = excluded.package_usable_quantity,
        category = excluded.category,
        notes = excluded.notes,
        macro_source = excluded.macro_source,
        price_source = excluded.price_source
      returning id into v_food_id;

      v_foods_count := v_foods_count + 1;

      insert into public.import_sources (user_id, import_job_id, document_id, sheet_name, cell_range, entity_type, entity_id, raw_reference)
      values (v_user_id, v_job_id, v_doc_id, v_food ->> 'source_sheet', v_food ->> 'source_row', 'food', v_food_id, v_food ->> 'external_source_id');
    end loop;

    -- 4. Upsert ricette e sostituzione atomica dei loro ingredienti
    for v_recipe in select * from jsonb_array_elements(coalesce(p_payload -> 'recipes', '[]'::jsonb))
    loop
      insert into public.recipes (
        user_id, external_source_id, name, category, servings, is_manual_estimate,
        manual_kcal, manual_protein_g, manual_carbohydrate_g, manual_fat_g, manual_fibre_g, manual_estimated_cost_eur,
        prep_minutes, logistics_label, requires_fridge, requires_microwave, preparation_notes
      )
      values (
        v_user_id,
        nullif(v_recipe ->> 'external_source_id', ''),
        v_recipe ->> 'name',
        coalesce(nullif(v_recipe ->> 'category', ''), 'Pasto principale'),
        coalesce((v_recipe ->> 'servings')::numeric, 1),
        coalesce((v_recipe ->> 'is_manual_estimate')::boolean, false),
        nullif(v_recipe ->> 'manual_kcal', '')::numeric,
        nullif(v_recipe ->> 'manual_protein_g', '')::numeric,
        nullif(v_recipe ->> 'manual_carbohydrate_g', '')::numeric,
        nullif(v_recipe ->> 'manual_fat_g', '')::numeric,
        nullif(v_recipe ->> 'manual_fibre_g', '')::numeric,
        nullif(v_recipe ->> 'manual_estimated_cost_eur', '')::numeric,
        nullif(v_recipe ->> 'prep_minutes', '')::integer,
        coalesce(nullif(v_recipe ->> 'logistics_label', ''), 'A casa'),
        coalesce((v_recipe ->> 'requires_fridge')::boolean, false),
        coalesce((v_recipe ->> 'requires_microwave')::boolean, false),
        v_recipe ->> 'preparation_notes'
      )
      on conflict (user_id, external_source_id) do update set
        name = excluded.name,
        category = excluded.category,
        servings = excluded.servings,
        is_manual_estimate = excluded.is_manual_estimate,
        manual_kcal = excluded.manual_kcal,
        manual_protein_g = excluded.manual_protein_g,
        manual_carbohydrate_g = excluded.manual_carbohydrate_g,
        manual_fat_g = excluded.manual_fat_g,
        manual_fibre_g = excluded.manual_fibre_g,
        manual_estimated_cost_eur = excluded.manual_estimated_cost_eur,
        prep_minutes = excluded.prep_minutes,
        logistics_label = excluded.logistics_label,
        requires_fridge = excluded.requires_fridge,
        requires_microwave = excluded.requires_microwave,
        preparation_notes = excluded.preparation_notes
      returning id into v_recipe_id;

      v_recipes_count := v_recipes_count + 1;

      delete from public.recipe_ingredients where user_id = v_user_id and recipe_id = v_recipe_id;

      for v_ing in select * from jsonb_array_elements(coalesce(v_recipe -> 'ingredients', '[]'::jsonb))
      loop
        select id into v_food_id
        from public.foods
        where user_id = v_user_id and external_source_id = (v_ing ->> 'food_external_id');

        if v_food_id is not null then
          insert into public.recipe_ingredients (user_id, recipe_id, food_id, quantity, unit, prep_state, sort_order)
          values (
            v_user_id,
            v_recipe_id,
            v_food_id,
            (v_ing ->> 'quantity')::numeric,
            coalesce(v_ing ->> 'unit', 'g'),
            coalesce(v_ing ->> 'prep_state', 'crudo'),
            coalesce((v_ing ->> 'sort_order')::integer, 0)
          );
          v_links_count := v_links_count + 1;
        end if;
      end loop;

      insert into public.import_sources (user_id, import_job_id, document_id, sheet_name, cell_range, entity_type, entity_id, raw_reference)
      values (v_user_id, v_job_id, v_doc_id, v_recipe ->> 'source_sheet', v_recipe ->> 'source_row', 'recipe', v_recipe_id, v_recipe ->> 'external_source_id');
    end loop;
  end if;

  -- 5. Piano settimanale (nessun pasto consumato viene creato!)
  if coalesce((p_payload ->> 'import_plan')::boolean, true) and nullif(p_payload ->> 'week_start_date', '') is not null then
    update public.meal_plans set is_active = false where user_id = v_user_id and is_active = true;

    insert into public.meal_plans (user_id, name, start_date, is_active, source_document_id, notes)
    values (
      v_user_id,
      coalesce(nullif(p_payload ->> 'plan_name', ''), 'Piano importato'),
      (p_payload ->> 'week_start_date')::date,
      true,
      v_doc_id,
      p_payload ->> 'plan_notes'
    )
    returning id into v_plan_id;

    for v_meal in select * from jsonb_array_elements(coalesce(p_payload -> 'planned_meals', '[]'::jsonb))
    loop
      select id into v_recipe_id
      from public.recipes
      where user_id = v_user_id and external_source_id = (v_meal ->> 'recipe_external_id');

      insert into public.planned_meals (
        user_id, meal_plan_id, plan_date, weekday_index, day_context, day_note,
        slot_type, slot_order, scheduled_time, recipe_id, servings, notes
      )
      values (
        v_user_id,
        v_plan_id,
        (v_meal ->> 'plan_date')::date,
        (v_meal ->> 'weekday_index')::smallint,
        coalesce(v_meal ->> 'day_context', ''),
        v_meal ->> 'day_note',
        v_meal ->> 'slot_type',
        coalesce((v_meal ->> 'slot_order')::smallint, 0),
        v_meal ->> 'scheduled_time',
        v_recipe_id,
        coalesce((v_meal ->> 'servings')::numeric, 1),
        v_meal ->> 'notes'
      );
      v_meals_count := v_meals_count + 1;
    end loop;
  end if;

  -- 6. Target profilo solo se confermati esplicitamente dall'utente
  if coalesce((p_payload ->> 'apply_targets')::boolean, false) and (p_payload -> 'proposed_target') is not null then
    v_target := p_payload -> 'proposed_target';
    insert into public.nutrition_targets (
      user_id, valid_from, kcal, protein_g, carbohydrate_g, fat_g, fibre_g, water_ml,
      source_kind, source_document_id, notes
    )
    values (
      v_user_id,
      coalesce(nullif(v_target ->> 'valid_from', '')::date, current_date),
      nullif(v_target ->> 'kcal', '')::numeric,
      nullif(v_target ->> 'protein_g', '')::numeric,
      nullif(v_target ->> 'carbohydrate_g', '')::numeric,
      nullif(v_target ->> 'fat_g', '')::numeric,
      nullif(v_target ->> 'fibre_g', '')::numeric,
      nullif(v_target ->> 'water_ml', '')::integer,
      'excel_guide',
      v_doc_id,
      v_target ->> 'notes'
    );
    v_target_applied := true;
  end if;

  v_result := jsonb_build_object(
    'document_id', v_doc_id,
    'import_job_id', v_job_id,
    'meal_plan_id', v_plan_id,
    'foods_count', v_foods_count,
    'recipes_count', v_recipes_count,
    'links_count', v_links_count,
    'planned_meals_count', v_meals_count,
    'consumed_meals_created', 0,
    'target_applied', v_target_applied
  );

  update public.import_jobs set result_summary_json = v_result where id = v_job_id and user_id = v_user_id;

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'confirm_excel_import', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_confirm_excel_import(uuid, jsonb) to authenticated;

-- =============================================================================
-- 2. REGISTRAZIONE PASTO IDEMPOTENTE (DOPPIO TAP & RETRY SAFE)
-- =============================================================================

create or replace function public.ritmo_log_meal(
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
  v_existing_log_id uuid;
  v_log_id uuid;
  v_planned_meal_id uuid := nullif(p_payload ->> 'planned_meal_id', '')::uuid;
  v_is_extra boolean := coalesce((p_payload ->> 'is_extra_portion')::boolean, false);
  v_item jsonb;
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

  -- Protezione doppio tap su stessa occorrenza pianificata (se non seconda porzione esplicita)
  if v_planned_meal_id is not null and not v_is_extra then
    select id into v_existing_log_id
    from public.meal_logs
    where user_id = v_user_id
      and planned_meal_id = v_planned_meal_id
      and is_extra_portion = false
    limit 1;

    if v_existing_log_id is not null then
      v_result := jsonb_build_object('meal_log_id', v_existing_log_id, 'deduplicated', true);
      insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
      values (v_user_id, p_mutation_id, 'log_meal', 'applied', v_result)
      on conflict (user_id, mutation_id) do nothing;
      return v_result;
    end if;
  end if;

  insert into public.meal_logs (
    user_id, log_date, logged_at, slot_type, status, source_kind,
    planned_meal_id, is_extra_portion, recipe_id, servings,
    title_snapshot, kcal_snapshot, protein_g_snapshot, carbohydrate_g_snapshot,
    fat_g_snapshot, fibre_g_snapshot, estimated_cost_eur_snapshot,
    is_estimate, notes, client_mutation_id
  )
  values (
    v_user_id,
    (p_payload ->> 'log_date')::date,
    coalesce(nullif(p_payload ->> 'logged_at', '')::timestamptz, timezone('utc', now())),
    p_payload ->> 'slot_type',
    coalesce(p_payload ->> 'status', 'consumed'),
    coalesce(p_payload ->> 'source_kind', 'planned'),
    v_planned_meal_id,
    v_is_extra,
    nullif(p_payload ->> 'recipe_id', '')::uuid,
    coalesce((p_payload ->> 'servings')::numeric, 1),
    p_payload ->> 'title_snapshot',
    nullif(p_payload ->> 'kcal_snapshot', '')::numeric,
    nullif(p_payload ->> 'protein_g_snapshot', '')::numeric,
    nullif(p_payload ->> 'carbohydrate_g_snapshot', '')::numeric,
    nullif(p_payload ->> 'fat_g_snapshot', '')::numeric,
    nullif(p_payload ->> 'fibre_g_snapshot', '')::numeric,
    nullif(p_payload ->> 'estimated_cost_eur_snapshot', '')::numeric,
    coalesce((p_payload ->> 'is_estimate')::boolean, false),
    p_payload ->> 'notes',
    p_mutation_id
  )
  returning id into v_log_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'items', '[]'::jsonb))
  loop
    insert into public.meal_log_items (
      user_id, meal_log_id, food_id, food_name_snapshot, quantity, unit,
      kcal_snapshot, protein_g_snapshot, carbohydrate_g_snapshot, fat_g_snapshot, fibre_g_snapshot, estimated_cost_eur_snapshot
    )
    values (
      v_user_id,
      v_log_id,
      nullif(v_item ->> 'food_id', '')::uuid,
      v_item ->> 'food_name_snapshot',
      (v_item ->> 'quantity')::numeric,
      coalesce(v_item ->> 'unit', 'g'),
      coalesce((v_item ->> 'kcal_snapshot')::numeric, 0),
      coalesce((v_item ->> 'protein_g_snapshot')::numeric, 0),
      coalesce((v_item ->> 'carbohydrate_g_snapshot')::numeric, 0),
      coalesce((v_item ->> 'fat_g_snapshot')::numeric, 0),
      coalesce((v_item ->> 'fibre_g_snapshot')::numeric, 0),
      nullif(v_item ->> 'estimated_cost_eur_snapshot', '')::numeric
    );
  end loop;

  v_result := jsonb_build_object('meal_log_id', v_log_id, 'deduplicated', false);

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'log_meal', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_log_meal(uuid, jsonb) to authenticated;

-- =============================================================================
-- 3. EVENTO ACQUA IDEMPOTENTE (CONDIVISO TRA OGGI E GIORNATA)
-- =============================================================================

create or replace function public.ritmo_record_water(
  p_mutation_id uuid,
  p_event_date date,
  p_amount_ml integer,
  p_reverses_event_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_existing jsonb;
  v_event_id uuid;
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

  insert into public.water_events (user_id, event_date, amount_ml, reverses_event_id, client_mutation_id)
  values (v_user_id, p_event_date, p_amount_ml, p_reverses_event_id, p_mutation_id)
  returning id into v_event_id;

  v_result := jsonb_build_object('water_event_id', v_event_id, 'deduplicated', false);

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'record_water', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_record_water(uuid, date, integer, uuid) to authenticated;
