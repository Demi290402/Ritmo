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
