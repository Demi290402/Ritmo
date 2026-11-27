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
