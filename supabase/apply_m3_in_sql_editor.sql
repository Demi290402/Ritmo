-- Ritmo — Script cumulativo M3 per Supabase SQL Editor (da eseguire DOPO M1 e M2)
-- Contiene esattamente le migrazioni 202611270006 e 202611270007.

-- Ritmo — Migrazione 0006 (M3): Allenamento, Corpo, Giornata e preferenze profilo
-- Migrazione puramente additiva: non modifica né elimina alcun dato M1/M2.

-- =============================================================================
-- 1. ESTENSIONI ADDITIVE PROFILO (categorie Giornata e preferenze promemoria)
-- =============================================================================

alter table public.profiles
  add column if not exists reminder_preferences_json jsonb not null default '{}'::jsonb,
  add column if not exists custom_day_categories_json jsonb not null default '["Lavoro","Studio","Allenamento","Pasti","Personale","Tragitto"]'::jsonb;

-- =============================================================================
-- 2. ALLENAMENTO: ESERCIZI, SCHEDE, SESSIONI, SERIE E CARDIO
-- =============================================================================

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  muscle_group text not null default 'Generale',
  load_type text not null default 'external_total'
    check (load_type in ('external_total', 'dumbbell_per_hand', 'bodyweight', 'assisted', 'machine')),
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, normalized_name)
);

create index if not exists idx_exercises_user on public.exercises(user_id, name);

drop trigger if exists trg_exercises_touch on public.exercises;
create trigger trg_exercises_touch
  before update on public.exercises
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.workout_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  weekdays integer[] not null default '{}',
  estimated_minutes integer check (estimated_minutes is null or estimated_minutes > 0),
  notes text,
  is_active boolean not null default true,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index if not exists idx_workout_templates_user on public.workout_templates(user_id, is_active);

drop trigger if exists trg_workout_templates_touch on public.workout_templates;
create trigger trg_workout_templates_touch
  before update on public.workout_templates
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.workout_template_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid not null,
  exercise_id uuid not null,
  sort_order integer not null default 0,
  target_sets integer not null default 3 check (target_sets > 0 and target_sets <= 30),
  rep_range_min integer not null default 8 check (rep_range_min > 0),
  rep_range_max integer not null default 12 check (rep_range_max >= rep_range_min),
  initial_load_kg numeric(8, 2) check (initial_load_kg is null or initial_load_kg >= 0),
  load_type text not null default 'external_total'
    check (load_type in ('external_total', 'dumbbell_per_hand', 'bodyweight', 'assisted', 'machine')),
  rest_seconds integer not null default 90 check (rest_seconds >= 0 and rest_seconds <= 1800),
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  constraint fk_wte_template foreign key (user_id, template_id)
    references public.workout_templates(user_id, id) on delete cascade,
  constraint fk_wte_exercise foreign key (user_id, exercise_id)
    references public.exercises(user_id, id) on delete restrict
);

create index if not exists idx_wte_template on public.workout_template_exercises(user_id, template_id, sort_order);

drop trigger if exists trg_workout_template_exercises_touch on public.workout_template_exercises;
create trigger trg_workout_template_exercises_touch
  before update on public.workout_template_exercises
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template_id uuid,
  template_name_snapshot text not null,
  session_date date not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'in_progress'
    check (status in ('in_progress', 'paused', 'completed', 'abandoned')),
  rpe_1_10 smallint check (rpe_1_10 is null or (rpe_1_10 >= 1 and rpe_1_10 <= 10)),
  rest_timer_end_at timestamptz,
  rest_timer_duration_sec integer check (rest_timer_duration_sec is null or rest_timer_duration_sec >= 0),
  rest_timer_paused_remaining_sec integer check (rest_timer_paused_remaining_sec is null or rest_timer_paused_remaining_sec >= 0),
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  constraint fk_ws_template foreign key (user_id, template_id)
    references public.workout_templates(user_id, id) on delete set null
);

create index if not exists idx_workout_sessions_user_date on public.workout_sessions(user_id, session_date desc, started_at desc);

drop trigger if exists trg_workout_sessions_touch on public.workout_sessions;
create trigger trg_workout_sessions_touch
  before update on public.workout_sessions
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  exercise_id uuid,
  exercise_name_snapshot text not null,
  exercise_order integer not null default 0,
  set_number integer not null check (set_number > 0),
  target_reps_label text,
  load_type text not null default 'external_total'
    check (load_type in ('external_total', 'dumbbell_per_hand', 'bodyweight', 'assisted', 'machine')),
  reps integer check (reps is null or reps >= 0),
  load_kg numeric(8, 2) check (load_kg is null or load_kg >= 0),
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  rest_seconds integer not null default 90 check (rest_seconds >= 0),
  is_extra_set boolean not null default false,
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  constraint fk_wset_session foreign key (user_id, session_id)
    references public.workout_sessions(user_id, id) on delete cascade,
  constraint fk_wset_exercise foreign key (user_id, exercise_id)
    references public.exercises(user_id, id) on delete set null
);

create index if not exists idx_workout_sets_session on public.workout_sets(user_id, session_id, exercise_order, set_number);

drop trigger if exists trg_workout_sets_touch on public.workout_sets;
create trigger trg_workout_sets_touch
  before update on public.workout_sets
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.cardio_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null,
  activity_type text not null
    check (activity_type in ('running', 'walking', 'cycling', 'rowing', 'swimming', 'mixed', 'other')),
  distance_km numeric(8, 3) not null check (distance_km > 0),
  duration_seconds integer not null check (duration_seconds > 0),
  segments_json jsonb not null default '[]'::jsonb,
  rpe_1_10 smallint check (rpe_1_10 is null or (rpe_1_10 >= 1 and rpe_1_10 <= 10)),
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index if not exists idx_cardio_logs_user_date on public.cardio_logs(user_id, log_date desc);

drop trigger if exists trg_cardio_logs_touch on public.cardio_logs;
create trigger trg_cardio_logs_touch
  before update on public.cardio_logs
  for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 3. CORPO: MISURAZIONI, COMPOSIZIONE E FOTO PRIVATE
-- =============================================================================

create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  measure_date date not null,
  measured_at timestamptz not null default now(),
  source_kind text not null default 'manual'
    check (source_kind in ('manual', 'bia_inbody', 'caliper', 'professional')),
  device_name text,
  conditions_note text,
  weight_kg numeric(6, 2) check (weight_kg is null or weight_kg > 0),
  body_fat_pct numeric(5, 2) check (body_fat_pct is null or (body_fat_pct >= 0 and body_fat_pct <= 100)),
  -- Valori esplicitamente misurati dal dispositivo/professionista (distinti da FM/FFM calcolati!)
  measured_fat_mass_kg numeric(6, 3) check (measured_fat_mass_kg is null or measured_fat_mass_kg >= 0),
  measured_fat_free_mass_kg numeric(6, 3) check (measured_fat_free_mass_kg is null or measured_fat_free_mass_kg >= 0),
  skeletal_muscle_mass_kg numeric(6, 3) check (skeletal_muscle_mass_kg is null or skeletal_muscle_mass_kg >= 0),
  bmr_kcal integer check (bmr_kcal is null or bmr_kcal > 0),
  visceral_level numeric(5, 2) check (visceral_level is null or visceral_level >= 0),
  waist_cm numeric(6, 2) check (waist_cm is null or waist_cm > 0),
  waist_site text,
  neck_cm numeric(6, 2) check (neck_cm is null or neck_cm > 0),
  chest_cm numeric(6, 2) check (chest_cm is null or chest_cm > 0),
  hips_cm numeric(6, 2) check (hips_cm is null or hips_cm > 0),
  arm_left_relaxed_cm numeric(6, 2) check (arm_left_relaxed_cm is null or arm_left_relaxed_cm > 0),
  arm_right_relaxed_cm numeric(6, 2) check (arm_right_relaxed_cm is null or arm_right_relaxed_cm > 0),
  arm_left_flexed_cm numeric(6, 2) check (arm_left_flexed_cm is null or arm_left_flexed_cm > 0),
  arm_right_flexed_cm numeric(6, 2) check (arm_right_flexed_cm is null or arm_right_flexed_cm > 0),
  thigh_left_cm numeric(6, 2) check (thigh_left_cm is null or thigh_left_cm > 0),
  thigh_right_cm numeric(6, 2) check (thigh_right_cm is null or thigh_right_cm > 0),
  calf_left_cm numeric(6, 2) check (calf_left_cm is null or calf_left_cm > 0),
  calf_right_cm numeric(6, 2) check (calf_right_cm is null or calf_right_cm > 0),
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index if not exists idx_body_measurements_user_date on public.body_measurements(user_id, measure_date desc, measured_at desc);

drop trigger if exists trg_body_measurements_touch on public.body_measurements;
create trigger trg_body_measurements_touch
  before update on public.body_measurements
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.body_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  photo_date date not null,
  taken_at timestamptz not null default now(),
  pose_label text not null default 'front'
    check (pose_label in ('front', 'side', 'back', 'other')),
  storage_path text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  measurement_id uuid,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  constraint fk_bp_measurement foreign key (user_id, measurement_id)
    references public.body_measurements(user_id, id) on delete set null
);

create index if not exists idx_body_photos_user_date on public.body_photos(user_id, photo_date desc);

drop trigger if exists trg_body_photos_touch on public.body_photos;
create trigger trg_body_photos_touch
  before update on public.body_photos
  for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 4. GIORNATA: MODELLI E ATTIVITÀ / BLOCCHI / PRIORITÀ
-- =============================================================================

create table if not exists public.day_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  template_kind text not null default 'custom'
    check (template_kind in ('office', 'home_study', 'weekend', 'custom')),
  blocks_json jsonb not null default '[]'::jsonb,
  notes text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index if not exists idx_day_templates_user on public.day_templates(user_id, name);

drop trigger if exists trg_day_templates_touch on public.day_templates;
create trigger trg_day_templates_touch
  before update on public.day_templates
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.day_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date,
  title text not null,
  category text not null default 'Personale',
  time_bucket text not null default 'inbox'
    check (time_bucket in ('morning', 'afternoon', 'evening', 'inbox')),
  start_time text check (start_time is null or start_time ~ '^\d{2}:\d{2}$'),
  duration_minutes integer check (duration_minutes is null or (duration_minutes > 0 and duration_minutes <= 1440)),
  is_fixed boolean not null default false,
  parent_activity_id uuid,
  is_priority boolean not null default false,
  priority_rank smallint check (priority_rank is null or (priority_rank >= 1 and priority_rank <= 3)),
  status text not null default 'todo'
    check (status in ('todo', 'done', 'postponed')),
  completed_at timestamptz,
  sort_order integer not null default 0,
  recurrence_rule text,
  notes text,
  client_mutation_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  constraint fk_da_parent foreign key (user_id, parent_activity_id)
    references public.day_activities(user_id, id) on delete set null
);

create index if not exists idx_day_activities_user_date on public.day_activities(user_id, activity_date, time_bucket, sort_order);

drop trigger if exists trg_day_activities_touch on public.day_activities;
create trigger trg_day_activities_touch
  before update on public.day_activities
  for each row execute function public.ritmo_touch_updated_at();


-- Ritmo — Migrazione 0007 (M3): RLS, Grant minimi e RPC transazionali per Allenamento, Corpo e Giornata

-- Revoca accesso anonimo/pubblico
revoke all on public.exercises from anon, public;
revoke all on public.workout_templates from anon, public;
revoke all on public.workout_template_exercises from anon, public;
revoke all on public.workout_sessions from anon, public;
revoke all on public.workout_sets from anon, public;
revoke all on public.cardio_logs from anon, public;
revoke all on public.body_measurements from anon, public;
revoke all on public.body_photos from anon, public;
revoke all on public.day_templates from anon, public;
revoke all on public.day_activities from anon, public;

-- Grant minimi al ruolo authenticated (filtrati da RLS)
grant select, insert, update, delete on public.exercises to authenticated;
grant select, insert, update, delete on public.workout_templates to authenticated;
grant select, insert, update, delete on public.workout_template_exercises to authenticated;
grant select, insert, update, delete on public.workout_sessions to authenticated;
grant select, insert, update, delete on public.workout_sets to authenticated;
grant select, insert, update, delete on public.cardio_logs to authenticated;
grant select, insert, update, delete on public.body_measurements to authenticated;
grant select, insert, update, delete on public.body_photos to authenticated;
grant select, insert, update, delete on public.day_templates to authenticated;
grant select, insert, update, delete on public.day_activities to authenticated;

-- Abilita e forza RLS su tutte le tabelle M3
alter table public.exercises enable row level security;
alter table public.exercises force row level security;

alter table public.workout_templates enable row level security;
alter table public.workout_templates force row level security;

alter table public.workout_template_exercises enable row level security;
alter table public.workout_template_exercises force row level security;

alter table public.workout_sessions enable row level security;
alter table public.workout_sessions force row level security;

alter table public.workout_sets enable row level security;
alter table public.workout_sets force row level security;

alter table public.cardio_logs enable row level security;
alter table public.cardio_logs force row level security;

alter table public.body_measurements enable row level security;
alter table public.body_measurements force row level security;

alter table public.body_photos enable row level security;
alter table public.body_photos force row level security;

alter table public.day_templates enable row level security;
alter table public.day_templates force row level security;

alter table public.day_activities enable row level security;
alter table public.day_activities force row level security;

-- Policy owner-only su tutte le tabelle M3
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'exercises',
    'workout_templates',
    'workout_template_exercises',
    'workout_sessions',
    'workout_sets',
    'cardio_logs',
    'body_measurements',
    'body_photos',
    'day_templates',
    'day_activities'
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
-- 1. AVVIO SESSIONE ALLENAMENTO IN TRANSAZIONE IDEMPOTENTE (A01, A04)
--    Crea sessione e serie precompilate con confirmed = false (non conteggiate
--    nello storico/volume finché l'utente non conferma ogni singola serie).
-- =============================================================================

create or replace function public.ritmo_start_workout_session(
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
  v_session_id uuid;
  v_set jsonb;
  v_sets_count integer := 0;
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

  insert into public.workout_sessions (
    user_id, template_id, template_name_snapshot, session_date,
    started_at, status, notes, client_mutation_id
  )
  values (
    v_user_id,
    nullif(p_payload ->> 'template_id', '')::uuid,
    coalesce(nullif(p_payload ->> 'template_name_snapshot', ''), 'Sessione libera'),
    coalesce(nullif(p_payload ->> 'session_date', '')::date, current_date),
    coalesce(nullif(p_payload ->> 'started_at', '')::timestamptz, now()),
    'in_progress',
    p_payload ->> 'notes',
    p_mutation_id
  )
  returning id into v_session_id;

  for v_set in select * from jsonb_array_elements(coalesce(p_payload -> 'sets', '[]'::jsonb))
  loop
    insert into public.workout_sets (
      user_id, session_id, exercise_id, exercise_name_snapshot,
      exercise_order, set_number, target_reps_label, load_type,
      reps, load_kg, confirmed, confirmed_at, rest_seconds, is_extra_set, notes
    )
    values (
      v_user_id,
      v_session_id,
      nullif(v_set ->> 'exercise_id', '')::uuid,
      coalesce(nullif(v_set ->> 'exercise_name_snapshot', ''), 'Esercizio'),
      coalesce((v_set ->> 'exercise_order')::integer, 0),
      coalesce((v_set ->> 'set_number')::integer, 1),
      v_set ->> 'target_reps_label',
      coalesce(nullif(v_set ->> 'load_type', ''), 'external_total'),
      nullif(v_set ->> 'reps', '')::integer,
      nullif(v_set ->> 'load_kg', '')::numeric,
      false,
      null,
      coalesce((v_set ->> 'rest_seconds')::integer, 90),
      coalesce((v_set ->> 'is_extra_set')::boolean, false),
      v_set ->> 'notes'
    );
    v_sets_count := v_sets_count + 1;
  end loop;

  v_result := jsonb_build_object(
    'session_id', v_session_id,
    'sets_count', v_sets_count,
    'deduplicated', false
  );

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'start_workout_session', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_start_workout_session(uuid, jsonb) to authenticated;

-- =============================================================================
-- 2. REGISTRAZIONE CARDIO IDEMPOTENTE (A07)
-- =============================================================================

create or replace function public.ritmo_log_cardio(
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
  v_id uuid;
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

  insert into public.cardio_logs (
    user_id, log_date, activity_type, distance_km, duration_seconds,
    segments_json, rpe_1_10, notes, client_mutation_id
  )
  values (
    v_user_id,
    (p_payload ->> 'log_date')::date,
    coalesce(nullif(p_payload ->> 'activity_type', ''), 'running'),
    (p_payload ->> 'distance_km')::numeric,
    (p_payload ->> 'duration_seconds')::integer,
    coalesce(p_payload -> 'segments_json', '[]'::jsonb),
    nullif(p_payload ->> 'rpe_1_10', '')::smallint,
    p_payload ->> 'notes',
    p_mutation_id
  )
  returning id into v_id;

  v_result := jsonb_build_object('cardio_log_id', v_id, 'deduplicated', false);

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'log_cardio', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_log_cardio(uuid, jsonb) to authenticated;

-- =============================================================================
-- 3. REGISTRAZIONE MISURA CORPOREA IDEMPOTENTE (B01–B03)
--    Non tocca mai nutrition_targets né alcun piano alimentare.
-- =============================================================================

create or replace function public.ritmo_log_body_measurement(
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
  v_id uuid;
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

  insert into public.body_measurements (
    user_id, measure_date, measured_at, source_kind, device_name, conditions_note,
    weight_kg, body_fat_pct, measured_fat_mass_kg, measured_fat_free_mass_kg,
    skeletal_muscle_mass_kg, bmr_kcal, visceral_level,
    waist_cm, waist_site, neck_cm, chest_cm, hips_cm,
    arm_left_relaxed_cm, arm_right_relaxed_cm, arm_left_flexed_cm, arm_right_flexed_cm,
    thigh_left_cm, thigh_right_cm, calf_left_cm, calf_right_cm,
    notes, client_mutation_id
  )
  values (
    v_user_id,
    (p_payload ->> 'measure_date')::date,
    coalesce(nullif(p_payload ->> 'measured_at', '')::timestamptz, now()),
    coalesce(nullif(p_payload ->> 'source_kind', ''), 'manual'),
    p_payload ->> 'device_name',
    p_payload ->> 'conditions_note',
    nullif(p_payload ->> 'weight_kg', '')::numeric,
    nullif(p_payload ->> 'body_fat_pct', '')::numeric,
    nullif(p_payload ->> 'measured_fat_mass_kg', '')::numeric,
    nullif(p_payload ->> 'measured_fat_free_mass_kg', '')::numeric,
    nullif(p_payload ->> 'skeletal_muscle_mass_kg', '')::numeric,
    nullif(p_payload ->> 'bmr_kcal', '')::integer,
    nullif(p_payload ->> 'visceral_level', '')::numeric,
    nullif(p_payload ->> 'waist_cm', '')::numeric,
    p_payload ->> 'waist_site',
    nullif(p_payload ->> 'neck_cm', '')::numeric,
    nullif(p_payload ->> 'chest_cm', '')::numeric,
    nullif(p_payload ->> 'hips_cm', '')::numeric,
    nullif(p_payload ->> 'arm_left_relaxed_cm', '')::numeric,
    nullif(p_payload ->> 'arm_right_relaxed_cm', '')::numeric,
    nullif(p_payload ->> 'arm_left_flexed_cm', '')::numeric,
    nullif(p_payload ->> 'arm_right_flexed_cm', '')::numeric,
    nullif(p_payload ->> 'thigh_left_cm', '')::numeric,
    nullif(p_payload ->> 'thigh_right_cm', '')::numeric,
    nullif(p_payload ->> 'calf_left_cm', '')::numeric,
    nullif(p_payload ->> 'calf_right_cm', '')::numeric,
    p_payload ->> 'notes',
    p_mutation_id
  )
  returning id into v_id;

  v_result := jsonb_build_object('body_measurement_id', v_id, 'deduplicated', false);

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_user_id, p_mutation_id, 'log_body_measurement', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_log_body_measurement(uuid, jsonb) to authenticated;

-- =============================================================================
-- 4. GESTIONE PRIORITÀ GIORNATA CON LIMITE MASSIMO 3 PER DATA (G02)
-- =============================================================================

create or replace function public.ritmo_set_day_priority(
  p_activity_id uuid,
  p_is_priority boolean,
  p_replace_activity_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_date date;
  v_current_count integer;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select activity_date into v_date
  from public.day_activities
  where id = p_activity_id and user_id = v_user_id;

  if not found then
    raise exception 'Attività non trovata.' using errcode = 'P0002';
  end if;

  if not p_is_priority then
    update public.day_activities
    set is_priority = false, priority_rank = null
    where id = p_activity_id and user_id = v_user_id;
    return jsonb_build_object('updated', true, 'is_priority', false);
  end if;

  if p_replace_activity_id is not null then
    update public.day_activities
    set is_priority = false, priority_rank = null
    where id = p_replace_activity_id and user_id = v_user_id;
  end if;

  select count(*) into v_current_count
  from public.day_activities
  where user_id = v_user_id
    and ((v_date is null and activity_date is null) or activity_date = v_date)
    and is_priority = true
    and id <> p_activity_id;

  if v_current_count >= 3 then
    raise exception 'Limite massimo di 3 priorità raggiunto per questa giornata. Scegli una priorità da sostituire.'
      using errcode = 'P0001';
  end if;

  update public.day_activities
  set is_priority = true, priority_rank = (v_current_count + 1)::smallint
  where id = p_activity_id and user_id = v_user_id;

  return jsonb_build_object('updated', true, 'is_priority', true, 'priority_rank', v_current_count + 1);
end;
$$;

grant execute on function public.ritmo_set_day_priority(uuid, boolean, uuid) to authenticated;
