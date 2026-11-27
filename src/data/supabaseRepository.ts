import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays } from '../domain/dates';
import type {
  DocumentRecord,
  Food,
  ImportJobRecord,
  MealLog,
  MealPlan,
  NutritionTarget,
  PlannedMeal,
  Profile,
  Recipe,
  RecipeIngredient,
  UserDataset,
  WaterEvent,
} from '../domain/types';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import { generateUuid, readCachedDataset, writeCachedDataset } from '../offline/idbStore';
import {
  createEmptyUserDataset,
  type ConfirmExcelImportOptions,
  type ConfirmExcelImportResult,
  type LogMealInput,
  type RitmoRepository,
  type SaveTargetInput,
  type UpdateMealLogPatch,
  type UpsertFoodInput,
  type UpsertRecipeInput,
} from './repository';

function toNum(v: unknown): number {
  return Number(v ?? 0);
}

function toNumOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Repository reale su Supabase Postgres + Storage privato + RPC transazionali idempotenti.
 * Mantiene una cache IndexedDB isolata per utente così riaperture offline non mostrano falsi stati vuoti.
 */
export class SupabaseRepository implements RitmoRepository {
  readonly mode = 'supabase' as const;
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async loadDataset(userId: string, fallbackDisplayName = ''): Promise<UserDataset> {
    try {
      const [
        profileRes,
        targetsRes,
        foodsRes,
        recipesRes,
        ingredientsRes,
        plansRes,
        plannedMealsRes,
        mealLogsRes,
        waterRes,
        docsRes,
        jobsRes,
      ] = await Promise.all([
        this.client.from('profiles').select('*').eq('id', userId).maybeSingle(),
        this.client
          .from('nutrition_targets')
          .select('*')
          .eq('user_id', userId)
          .order('valid_from', { ascending: false })
          .order('version', { ascending: false }),
        this.client.from('foods').select('*').eq('user_id', userId).order('name'),
        this.client.from('recipes').select('*').eq('user_id', userId).order('name'),
        this.client
          .from('recipe_ingredients')
          .select('*')
          .eq('user_id', userId)
          .order('sort_order'),
        this.client
          .from('meal_plans')
          .select('*')
          .eq('user_id', userId)
          .order('is_active', { ascending: false })
          .order('start_date', { ascending: false }),
        this.client
          .from('planned_meals')
          .select('*')
          .eq('user_id', userId)
          .order('plan_date')
          .order('slot_order'),
        this.client
          .from('meal_logs')
          .select('*, meal_log_items(*)')
          .eq('user_id', userId)
          .order('log_date', { ascending: false })
          .order('logged_at', { ascending: true }),
        this.client
          .from('water_events')
          .select('*')
          .eq('user_id', userId)
          .order('recorded_at', { ascending: true }),
        this.client
          .from('documents')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        this.client
          .from('import_jobs')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
      ]);

      const firstError = [
        profileRes.error,
        targetsRes.error,
        foodsRes.error,
        recipesRes.error,
        ingredientsRes.error,
        plansRes.error,
        plannedMealsRes.error,
        mealLogsRes.error,
        waterRes.error,
        docsRes.error,
        jobsRes.error,
      ].find(Boolean);

      if (firstError) {
        throw firstError;
      }

      let profile: Profile;
      if (profileRes.data) {
        profile = profileRes.data as Profile;
      } else {
        const empty = createEmptyUserDataset(userId, fallbackDisplayName);
        const { data: inserted } = await this.client
          .from('profiles')
          .upsert({ id: userId, display_name: fallbackDisplayName, timezone: 'Europe/Rome' })
          .select('*')
          .single();
        profile = (inserted as Profile | null) ?? empty.profile;
      }

      const dataset: UserDataset = {
        profile,
        targets: ((targetsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as NutritionTarget),
          kcal: toNumOrNull(r.kcal),
          protein_g: toNumOrNull(r.protein_g),
          carbohydrate_g: toNumOrNull(r.carbohydrate_g),
          fat_g: toNumOrNull(r.fat_g),
          fibre_g: toNumOrNull(r.fibre_g),
          water_ml: toNumOrNull(r.water_ml),
        })),
        foods: ((foodsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as Food),
          kcal_per_100: toNum(r.kcal_per_100),
          protein_g_per_100: toNum(r.protein_g_per_100),
          carbohydrate_g_per_100: toNum(r.carbohydrate_g_per_100),
          fat_g_per_100: toNum(r.fat_g_per_100),
          fibre_g_per_100: toNum(r.fibre_g_per_100),
          package_price_eur: toNumOrNull(r.package_price_eur),
          package_usable_quantity: toNumOrNull(r.package_usable_quantity),
          edible_factor: toNumOrNull(r.edible_factor),
          grams_per_piece: toNumOrNull(r.grams_per_piece),
          density_g_per_ml: toNumOrNull(r.density_g_per_ml),
        })),
        recipes: ((recipesRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as Recipe),
          servings: toNum(r.servings || 1),
          manual_kcal: toNumOrNull(r.manual_kcal),
          manual_protein_g: toNumOrNull(r.manual_protein_g),
          manual_carbohydrate_g: toNumOrNull(r.manual_carbohydrate_g),
          manual_fat_g: toNumOrNull(r.manual_fat_g),
          manual_fibre_g: toNumOrNull(r.manual_fibre_g),
          manual_estimated_cost_eur: toNumOrNull(r.manual_estimated_cost_eur),
          prep_minutes: toNumOrNull(r.prep_minutes),
        })),
        recipeIngredients: ((ingredientsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as RecipeIngredient),
          quantity: toNum(r.quantity),
        })),
        mealPlans: (plansRes.data ?? []) as MealPlan[],
        plannedMeals: ((plannedMealsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as PlannedMeal),
          servings: toNum(r.servings || 1),
        })),
        mealLogs: ((mealLogsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as MealLog),
          servings: toNum(r.servings),
          kcal_snapshot: toNumOrNull(r.kcal_snapshot),
          protein_g_snapshot: toNumOrNull(r.protein_g_snapshot),
          carbohydrate_g_snapshot: toNumOrNull(r.carbohydrate_g_snapshot),
          fat_g_snapshot: toNumOrNull(r.fat_g_snapshot),
          fibre_g_snapshot: toNumOrNull(r.fibre_g_snapshot),
          estimated_cost_eur_snapshot: toNumOrNull(r.estimated_cost_eur_snapshot),
          items: Array.isArray(r.meal_log_items) ? (r.meal_log_items as MealLog['items']) : [],
        })),
        waterEvents: (waterRes.data ?? []) as WaterEvent[],
        documents: (docsRes.data ?? []) as DocumentRecord[],
        importJobs: (jobsRes.data ?? []) as ImportJobRecord[],
        lastSyncedAt: new Date().toISOString(),
      };

      await writeCachedDataset(userId, dataset);
      return dataset;
    } catch (err) {
      // Fallback cache locale per utente se offline (mai sostituire dati salvati con falso stato vuoto)
      const cached = await readCachedDataset(userId);
      if (cached) return cached;
      throw err;
    }
  }

  async updateProfile(
    userId: string,
    patch: Partial<
      Pick<
        Profile,
        | 'display_name'
        | 'timezone'
        | 'birth_year'
        | 'height_cm'
        | 'activity_level'
        | 'descriptive_goal'
        | 'theme_preference'
        | 'onboarding_completed_at'
      >
    >,
  ): Promise<Profile> {
    const { data, error } = await this.client
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as Profile;
  }

  async saveTarget(userId: string, input: SaveTargetInput): Promise<NutritionTarget> {
    const { data: existing } = await this.client
      .from('nutrition_targets')
      .select('version')
      .eq('user_id', userId)
      .order('version', { ascending: false })
      .limit(1);
    const nextVersion = existing && existing.length > 0 ? Number(existing[0].version) + 1 : 1;

    const { data, error } = await this.client
      .from('nutrition_targets')
      .insert({
        user_id: userId,
        version: nextVersion,
        valid_from: input.valid_from,
        kcal: input.kcal,
        protein_g: input.protein_g,
        carbohydrate_g: input.carbohydrate_g,
        fat_g: input.fat_g,
        fibre_g: input.fibre_g,
        water_ml: input.water_ml,
        source_kind: input.source_kind ?? 'manual',
        notes: input.notes ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as NutritionTarget;
  }

  async upsertFood(userId: string, input: UpsertFoodInput): Promise<Food> {
    const payload = {
      ...(input.id ? { id: input.id } : {}),
      user_id: userId,
      external_source_id: input.external_source_id ?? null,
      name: input.name,
      unit: input.unit,
      kcal_per_100: input.kcal_per_100,
      protein_g_per_100: input.protein_g_per_100,
      carbohydrate_g_per_100: input.carbohydrate_g_per_100,
      fat_g_per_100: input.fat_g_per_100,
      fibre_g_per_100: input.fibre_g_per_100,
      package_price_eur: input.package_price_eur,
      package_usable_quantity: input.package_usable_quantity,
      edible_factor: input.edible_factor ?? null,
      grams_per_piece: input.grams_per_piece ?? null,
      density_g_per_ml: input.density_g_per_ml ?? null,
      category: input.category,
      brand: input.brand ?? null,
      store_name: input.store_name ?? null,
      price_date: input.price_date ?? null,
      notes: input.notes ?? null,
      macro_source: input.macro_source ?? null,
      price_source: input.price_source ?? null,
    };

    const { data, error } = await this.client
      .from('foods')
      .upsert(payload)
      .select('*')
      .single();
    if (error) throw error;
    return data as Food;
  }

  async deleteFood(userId: string, foodId: string): Promise<void> {
    const { error } = await this.client
      .from('foods')
      .delete()
      .eq('id', foodId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async upsertRecipe(
    userId: string,
    input: UpsertRecipeInput,
  ): Promise<{ recipe: Recipe; ingredients: RecipeIngredient[] }> {
    const recipePayload = {
      ...(input.id ? { id: input.id } : {}),
      user_id: userId,
      external_source_id: input.external_source_id ?? null,
      name: input.name,
      category: input.category,
      servings: input.servings,
      is_manual_estimate: input.is_manual_estimate,
      manual_kcal: input.manual_kcal,
      manual_protein_g: input.manual_protein_g,
      manual_carbohydrate_g: input.manual_carbohydrate_g,
      manual_fat_g: input.manual_fat_g,
      manual_fibre_g: input.manual_fibre_g,
      manual_estimated_cost_eur: input.manual_estimated_cost_eur,
      prep_minutes: input.prep_minutes,
      logistics_label: input.logistics_label,
      requires_fridge: input.requires_fridge,
      requires_microwave: input.requires_microwave,
      preparation_notes: input.preparation_notes,
    };

    const { data: recipeData, error: rErr } = await this.client
      .from('recipes')
      .upsert(recipePayload)
      .select('*')
      .single();
    if (rErr) throw rErr;
    const recipe = recipeData as Recipe;

    const { error: delErr } = await this.client
      .from('recipe_ingredients')
      .delete()
      .eq('user_id', userId)
      .eq('recipe_id', recipe.id);
    if (delErr) throw delErr;

    let ingredients: RecipeIngredient[] = [];
    if (!input.is_manual_estimate && input.ingredients.length > 0) {
      const { data: ingData, error: iErr } = await this.client
        .from('recipe_ingredients')
        .insert(
          input.ingredients.map((ing, idx) => ({
            user_id: userId,
            recipe_id: recipe.id,
            food_id: ing.food_id,
            quantity: ing.quantity,
            unit: ing.unit,
            prep_state: ing.prep_state,
            sort_order: ing.sort_order ?? idx,
          })),
        )
        .select('*');
      if (iErr) throw iErr;
      ingredients = (ingData ?? []) as RecipeIngredient[];
    }

    return { recipe, ingredients };
  }

  async deleteRecipe(userId: string, recipeId: string): Promise<void> {
    const { error } = await this.client
      .from('recipes')
      .delete()
      .eq('id', recipeId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async confirmExcelImport(
    userId: string,
    mutationId: string,
    preview: ExcelImportPreview,
    options: ConfirmExcelImportOptions,
  ): Promise<ConfirmExcelImportResult> {
    // 1. Archivia l'originale nel bucket privato ritmo-documents sotto {user_id}/{uuid}-{filename}
    let storagePath: string | null = null;
    if (options.originalFile) {
      const safeName = preview.file_name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const candidatePath = `${userId}/${generateUuid()}-${safeName}`;
      const uploadBody =
        options.originalFile instanceof Uint8Array
          ? new Blob([new Uint8Array(options.originalFile)], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            })
          : options.originalFile;
      const { error: uploadErr } = await this.client.storage
        .from('ritmo-documents')
        .upload(candidatePath, uploadBody, {
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          upsert: false,
        });
      if (!uploadErr) {
        storagePath = candidatePath;
      }
    }

    // 2. Chiama RPC transazionale idempotente (SECURITY INVOKER)
    const rpcPayload = {
      parser_version: preview.parser_version,
      import_catalog: options.importCatalog,
      import_plan: options.importPlan,
      week_start_date: options.weekStartDate,
      plan_name: options.planName || `Piano dal ${options.weekStartDate}`,
      plan_notes: `Importato da ${preview.file_name}`,
      apply_targets: options.applyProposedTarget,
      proposed_target: options.proposedTargetOverride ?? null,
      document: {
        file_name: preview.file_name,
        mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size_bytes: preview.size_bytes,
        sha256_hex: preview.sha256_hex,
        storage_path: storagePath,
        metadata_json: {
          sheets: preview.sheets_found,
          header_provenance: preview.header_provenance,
        },
      },
      preview_summary: {
        counts: preview.counts,
        costs_eur: preview.costs_eur,
      },
      foods: preview.foods,
      recipes: preview.recipes,
      planned_meals: preview.planned_slots.map((s) => ({
        plan_date: addDays(options.weekStartDate, s.weekday_index),
        weekday_index: s.weekday_index,
        day_context: s.day_context,
        day_note: s.day_note,
        slot_type: s.slot_type,
        slot_order: s.slot_order,
        scheduled_time: s.scheduled_time,
        recipe_external_id: s.recipe_external_id,
        servings: s.servings,
      })),
    };

    const { data, error } = await this.client.rpc('ritmo_confirm_excel_import', {
      p_mutation_id: mutationId,
      p_payload: rpcPayload,
    });
    if (error) throw error;
    return data as ConfirmExcelImportResult;
  }

  async recordCancelledDocument(
    userId: string,
    preview: ExcelImportPreview,
  ): Promise<DocumentRecord> {
    const { data, error } = await this.client
      .from('documents')
      .insert({
        user_id: userId,
        file_name: preview.file_name,
        mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size_bytes: preview.size_bytes,
        sha256_hex: preview.sha256_hex,
        status: 'cancelled',
        destination: 'nutrition_plan',
        parser_version: preview.parser_version,
        metadata_json: { sheets: preview.sheets_found, cancelled_after_preview: true },
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as DocumentRecord;
  }

  async deleteDocument(userId: string, documentId: string): Promise<void> {
    const { data: doc } = await this.client
      .from('documents')
      .select('storage_path')
      .eq('id', documentId)
      .eq('user_id', userId)
      .maybeSingle();

    if (doc?.storage_path) {
      await this.client.storage.from('ritmo-documents').remove([doc.storage_path]);
    }
    const { error } = await this.client
      .from('documents')
      .delete()
      .eq('id', documentId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async updatePlannedMeal(
    userId: string,
    plannedMealId: string,
    patch: Partial<
      Pick<
        PlannedMeal,
        | 'recipe_id'
        | 'servings'
        | 'day_context'
        | 'scheduled_time'
        | 'custom_title'
        | 'custom_ingredients_json'
        | 'notes'
      >
    >,
  ): Promise<PlannedMeal> {
    const { data, error } = await this.client
      .from('planned_meals')
      .update(patch)
      .eq('id', plannedMealId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as PlannedMeal;
  }

  async addPlannedMeal(
    userId: string,
    input: {
      meal_plan_id?: string | null;
      plan_date: string;
      weekday_index: number;
      day_context: string;
      slot_type: PlannedMeal['slot_type'];
      slot_order: number;
      scheduled_time: string | null;
      recipe_id: string | null;
      servings: number;
      notes?: string | null;
    },
  ): Promise<PlannedMeal> {
    let planId = input.meal_plan_id ?? null;
    if (!planId) {
      const { data: activePlan } = await this.client
        .from('meal_plans')
        .select('id')
        .eq('user_id', userId)
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (activePlan?.id) {
        planId = activePlan.id;
      } else {
        const { data: createdPlan, error: pErr } = await this.client
          .from('meal_plans')
          .insert({
            user_id: userId,
            name: 'Piano personale',
            start_date: input.plan_date,
            is_active: true,
          })
          .select('id')
          .single();
        if (pErr) throw pErr;
        planId = createdPlan.id;
      }
    }

    const { data, error } = await this.client
      .from('planned_meals')
      .insert({
        user_id: userId,
        meal_plan_id: planId,
        plan_date: input.plan_date,
        weekday_index: input.weekday_index,
        day_context: input.day_context,
        slot_type: input.slot_type,
        slot_order: input.slot_order,
        scheduled_time: input.scheduled_time,
        recipe_id: input.recipe_id,
        servings: input.servings,
        notes: input.notes ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as PlannedMeal;
  }

  async deletePlannedMeal(userId: string, plannedMealId: string): Promise<void> {
    const { error } = await this.client
      .from('planned_meals')
      .delete()
      .eq('id', plannedMealId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async logMeal(
    userId: string,
    mutationId: string,
    input: LogMealInput,
  ): Promise<{ mealLog: MealLog; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_log_meal', {
      p_mutation_id: mutationId,
      p_payload: input,
    });
    if (error) throw error;
    const rpcRes = data as { meal_log_id: string; deduplicated: boolean };
    const { data: logRow, error: fetchErr } = await this.client
      .from('meal_logs')
      .select('*, meal_log_items(*)')
      .eq('id', rpcRes.meal_log_id)
      .eq('user_id', userId)
      .single();
    if (fetchErr) throw fetchErr;
    return {
      mealLog: logRow as MealLog,
      deduplicated: Boolean(rpcRes.deduplicated),
    };
  }

  async updateMealLog(
    userId: string,
    mealLogId: string,
    patch: UpdateMealLogPatch,
  ): Promise<MealLog> {
    const { data, error } = await this.client
      .from('meal_logs')
      .update(patch)
      .eq('id', mealLogId)
      .eq('user_id', userId)
      .select('*, meal_log_items(*)')
      .single();
    if (error) throw error;
    return data as MealLog;
  }

  async deleteMealLog(userId: string, mealLogId: string): Promise<void> {
    const { error } = await this.client
      .from('meal_logs')
      .delete()
      .eq('id', mealLogId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async recordWaterEvent(
    userId: string,
    mutationId: string,
    eventDate: string,
    amountMl: number,
    reversesEventId: string | null = null,
  ): Promise<{ event: WaterEvent; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_record_water', {
      p_mutation_id: mutationId,
      p_event_date: eventDate,
      p_amount_ml: amountMl,
      p_reverses_event_id: reversesEventId,
    });
    if (error) throw error;
    const rpcRes = data as { water_event_id: string; deduplicated: boolean };
    const { data: row, error: fetchErr } = await this.client
      .from('water_events')
      .select('*')
      .eq('id', rpcRes.water_event_id)
      .eq('user_id', userId)
      .single();
    if (fetchErr) throw fetchErr;
    return {
      event: row as WaterEvent,
      deduplicated: Boolean(rpcRes.deduplicated),
    };
  }
}
