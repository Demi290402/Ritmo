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
