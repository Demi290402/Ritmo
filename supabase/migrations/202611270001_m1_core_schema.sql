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
