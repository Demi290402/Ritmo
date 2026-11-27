import { addDays } from '../domain/dates';
import type {
  DocumentRecord,
  Food,
  ImportJobRecord,
  MealLog,
  MealLogItem,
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
import {
  generateUuid,
  readAppliedMutation,
  readCachedDataset,
  recordAppliedMutation,
  writeCachedDataset,
} from '../offline/idbStore';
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

/**
 * Repository locale esplicito su IndexedDB isolato per utente (`ritmo_user_<userId>`).
 * Usato esclusivamente quando Supabase non è configurato o in test automatici locali.
 * Garantisce le stesse invarianti di idempotenza, immutabilità snapshot e isolamento per utente.
 */
export class LocalSandboxRepository implements RitmoRepository {
  readonly mode = 'local_sandbox' as const;

  private async ensureDataset(userId: string, fallbackDisplayName = ''): Promise<UserDataset> {
    const existing = await readCachedDataset(userId);
    if (existing) {
      if (existing.profile.id !== userId) {
        throw new Error('Violazione isolamento utente locale.');
      }
      return existing;
    }
    const fresh = createEmptyUserDataset(userId, fallbackDisplayName);
    await writeCachedDataset(userId, fresh);
    return fresh;
  }

  private async save(userId: string, dataset: UserDataset): Promise<UserDataset> {
    const next: UserDataset = {
      ...dataset,
      lastSyncedAt: new Date().toISOString(),
    };
    await writeCachedDataset(userId, next);
    return next;
  }

  async loadDataset(userId: string, fallbackDisplayName = ''): Promise<UserDataset> {
    return this.ensureDataset(userId, fallbackDisplayName);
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
    const ds = await this.ensureDataset(userId);
    const updated: Profile = {
      ...ds.profile,
      ...patch,
      revision: ds.profile.revision + 1,
      updated_at: new Date().toISOString(),
    };
    await this.save(userId, { ...ds, profile: updated });
    return updated;
  }

  async saveTarget(userId: string, input: SaveTargetInput): Promise<NutritionTarget> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const nextVersion =
      ds.targets.length > 0 ? Math.max(...ds.targets.map((t) => t.version)) + 1 : 1;
    const target: NutritionTarget = {
      id: generateUuid(),
      user_id: userId,
      version: nextVersion,
      valid_from: input.valid_from,
      valid_to: null,
      kcal: input.kcal,
      protein_g: input.protein_g,
      carbohydrate_g: input.carbohydrate_g,
      fat_g: input.fat_g,
      fibre_g: input.fibre_g,
      water_ml: input.water_ml,
      source_kind: input.source_kind ?? 'manual',
      source_document_id: null,
      notes: input.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, targets: [target, ...ds.targets] });
    return target;
  }

  async upsertFood(userId: string, input: UpsertFoodInput): Promise<Food> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const existing = input.id
      ? ds.foods.find((f) => f.id === input.id && f.user_id === userId)
      : undefined;

    if (existing) {
      const updated: Food = {
        ...existing,
        ...input,
        id: existing.id,
        user_id: userId,
        revision: existing.revision + 1,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        foods: ds.foods.map((f) => (f.id === existing.id ? updated : f)),
      });
      return updated;
    }

    const created: Food = {
      id: input.id ?? generateUuid(),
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
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, foods: [...ds.foods, created] });
    return created;
  }

  async deleteFood(userId: string, foodId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const inUse = ds.recipeIngredients.some((ri) => ri.food_id === foodId);
    if (inUse) {
      throw new Error(
        'Questo alimento è usato in almeno una ricetta. Rimuovilo prima dalle ricette collegate.',
      );
    }
    await this.save(userId, {
      ...ds,
      foods: ds.foods.filter((f) => f.id !== foodId),
    });
  }

  async upsertRecipe(
    userId: string,
    input: UpsertRecipeInput,
  ): Promise<{ recipe: Recipe; ingredients: RecipeIngredient[] }> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();

    // Verifica FK ownership alimenti (equivalente FK composita DB)
    const ownedFoodIds = new Set(ds.foods.map((f) => f.id));
    for (const ing of input.ingredients) {
      if (!ownedFoodIds.has(ing.food_id)) {
        throw new Error('Alimento ingrediente non trovato nel catalogo del proprietario.');
      }
    }

    const existing = input.id
      ? ds.recipes.find((r) => r.id === input.id && r.user_id === userId)
      : undefined;

    const recipeId = existing ? existing.id : (input.id ?? generateUuid());
    const recipe: Recipe = {
      id: recipeId,
      user_id: userId,
      external_source_id: input.external_source_id ?? existing?.external_source_id ?? null,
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
      image_storage_path: existing?.image_storage_path ?? null,
      revision: existing ? existing.revision + 1 : 1,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    const nextIngredients: RecipeIngredient[] = input.is_manual_estimate
      ? []
      : input.ingredients.map((ing, idx) => ({
          id: generateUuid(),
          user_id: userId,
          recipe_id: recipeId,
          food_id: ing.food_id,
          quantity: ing.quantity,
          unit: ing.unit,
          prep_state: ing.prep_state,
          sort_order: ing.sort_order ?? idx,
          revision: 1,
        }));

    const recipes = existing
      ? ds.recipes.map((r) => (r.id === recipeId ? recipe : r))
      : [...ds.recipes, recipe];

    const recipeIngredients = [
      ...ds.recipeIngredients.filter((ri) => ri.recipe_id !== recipeId),
      ...nextIngredients,
    ];

    await this.save(userId, { ...ds, recipes, recipeIngredients });
    return { recipe, ingredients: nextIngredients };
  }

  async deleteRecipe(userId: string, recipeId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      recipes: ds.recipes.filter((r) => r.id !== recipeId),
      recipeIngredients: ds.recipeIngredients.filter((ri) => ri.recipe_id !== recipeId),
      plannedMeals: ds.plannedMeals.map((pm) =>
        pm.recipe_id === recipeId ? { ...pm, recipe_id: null } : pm,
      ),
    });
  }

  async confirmExcelImport(
    userId: string,
    mutationId: string,
    preview: ExcelImportPreview,
    options: ConfirmExcelImportOptions,
  ): Promise<ConfirmExcelImportResult> {
    const previous = await readAppliedMutation<ConfirmExcelImportResult>(userId, mutationId);
    if (previous) {
      return { ...previous, deduplicated: true };
    }

    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const docId = generateUuid();
    const jobId = generateUuid();

    const doc: DocumentRecord = {
      id: docId,
      user_id: userId,
      file_name: preview.file_name,
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size_bytes: preview.size_bytes,
      sha256_hex: preview.sha256_hex,
      storage_path: null,
      status: 'confirmed',
      destination: 'nutrition_plan',
      parser_version: preview.parser_version,
      metadata_json: {
        sheets: preview.sheets_found,
        header_provenance: preview.header_provenance,
        counts: preview.counts,
      },
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    let foods = [...ds.foods];
    let recipes = [...ds.recipes];
    let recipeIngredients = [...ds.recipeIngredients];
    let mealPlans = [...ds.mealPlans];
    let plannedMeals = [...ds.plannedMeals];
    let targets = [...ds.targets];

    let foodsCount = 0;
    let recipesCount = 0;
    let linksCount = 0;
    let mealsCount = 0;
    let planId: string | null = null;
    let targetApplied = false;

    if (options.importCatalog) {
      const foodIdByExt = new Map<string, string>();
      for (const f of foods) {
        if (f.external_source_id) foodIdByExt.set(f.external_source_id, f.id);
      }

      for (const pf of preview.foods) {
        const existingId = foodIdByExt.get(pf.external_source_id);
        if (existingId) {
          foods = foods.map((item) =>
            item.id === existingId
              ? {
                  ...item,
                  name: pf.name,
                  unit: pf.unit,
                  kcal_per_100: pf.kcal_per_100,
                  protein_g_per_100: pf.protein_g_per_100,
                  carbohydrate_g_per_100: pf.carbohydrate_g_per_100,
                  fat_g_per_100: pf.fat_g_per_100,
                  fibre_g_per_100: pf.fibre_g_per_100,
                  package_price_eur: pf.package_price_eur,
                  package_usable_quantity: pf.package_usable_quantity,
                  category: pf.category,
                  notes: pf.notes,
                  macro_source: pf.macro_source,
                  price_source: pf.price_source,
                  revision: item.revision + 1,
                  updated_at: now,
                }
              : item,
          );
        } else {
          const newId = generateUuid();
          foodIdByExt.set(pf.external_source_id, newId);
          foods.push({
            id: newId,
            user_id: userId,
            external_source_id: pf.external_source_id,
            name: pf.name,
            unit: pf.unit,
            kcal_per_100: pf.kcal_per_100,
            protein_g_per_100: pf.protein_g_per_100,
            carbohydrate_g_per_100: pf.carbohydrate_g_per_100,
            fat_g_per_100: pf.fat_g_per_100,
            fibre_g_per_100: pf.fibre_g_per_100,
            package_price_eur: pf.package_price_eur,
            package_usable_quantity: pf.package_usable_quantity,
            edible_factor: null,
            grams_per_piece: null,
            density_g_per_ml: null,
            category: pf.category,
            brand: null,
            store_name: null,
            price_date: null,
            notes: pf.notes,
            macro_source: pf.macro_source,
            price_source: pf.price_source,
            revision: 1,
            created_at: now,
            updated_at: now,
          });
        }
        foodsCount += 1;
      }

      const recipeIdByExt = new Map<string, string>();
      for (const r of recipes) {
        if (r.external_source_id) recipeIdByExt.set(r.external_source_id, r.id);
      }

      for (const pr of preview.recipes) {
        let rId = recipeIdByExt.get(pr.external_source_id);
        if (rId) {
          recipes = recipes.map((item) =>
            item.id === rId
              ? {
                  ...item,
                  name: pr.name,
                  category: pr.category,
                  servings: pr.servings,
                  is_manual_estimate: pr.is_manual_estimate,
                  manual_kcal: pr.manual_kcal,
                  manual_protein_g: pr.manual_protein_g,
                  manual_carbohydrate_g: pr.manual_carbohydrate_g,
                  manual_fat_g: pr.manual_fat_g,
                  manual_fibre_g: pr.manual_fibre_g,
                  manual_estimated_cost_eur: pr.manual_estimated_cost_eur,
                  prep_minutes: pr.prep_minutes,
                  logistics_label: pr.logistics_label,
                  requires_fridge: pr.requires_fridge,
                  requires_microwave: pr.requires_microwave,
                  preparation_notes: pr.preparation_notes,
                  revision: item.revision + 1,
                  updated_at: now,
                }
              : item,
          );
        } else {
          rId = generateUuid();
          recipeIdByExt.set(pr.external_source_id, rId);
          recipes.push({
            id: rId,
            user_id: userId,
            external_source_id: pr.external_source_id,
            name: pr.name,
            category: pr.category,
            servings: pr.servings,
            is_manual_estimate: pr.is_manual_estimate,
            manual_kcal: pr.manual_kcal,
            manual_protein_g: pr.manual_protein_g,
            manual_carbohydrate_g: pr.manual_carbohydrate_g,
            manual_fat_g: pr.manual_fat_g,
            manual_fibre_g: pr.manual_fibre_g,
            manual_estimated_cost_eur: pr.manual_estimated_cost_eur,
            prep_minutes: pr.prep_minutes,
            logistics_label: pr.logistics_label,
            requires_fridge: pr.requires_fridge,
            requires_microwave: pr.requires_microwave,
            preparation_notes: pr.preparation_notes,
            image_storage_path: null,
            revision: 1,
            created_at: now,
            updated_at: now,
          });
        }
        recipesCount += 1;

        recipeIngredients = recipeIngredients.filter((ri) => ri.recipe_id !== rId);
        for (const ing of pr.ingredients) {
          const fId = foodIdByExt.get(ing.food_external_id);
          if (!fId) continue;
          recipeIngredients.push({
            id: generateUuid(),
            user_id: userId,
            recipe_id: rId,
            food_id: fId,
            quantity: ing.quantity,
            unit: ing.unit,
            prep_state: ing.prep_state,
            sort_order: ing.sort_order,
            revision: 1,
          });
          linksCount += 1;
        }
      }
    }

    if (options.importPlan && options.weekStartDate) {
      const recipeIdByExt = new Map<string, string>();
      for (const r of recipes) {
        if (r.external_source_id) recipeIdByExt.set(r.external_source_id, r.id);
      }

      planId = generateUuid();
      mealPlans = mealPlans.map((p) => ({ ...p, is_active: false }));
      const newPlan: MealPlan = {
        id: planId,
        user_id: userId,
        name: options.planName || `Piano dal ${options.weekStartDate}`,
        start_date: options.weekStartDate,
        is_active: true,
        source_document_id: docId,
        notes: `Importato da ${preview.file_name}`,
        revision: 1,
        created_at: now,
        updated_at: now,
      };
      mealPlans = [newPlan, ...mealPlans];

      // Rimuove eventuali vecchie occorrenze pianificate nelle stesse 7 date solo del nuovo piano (non tocca meal_logs passati!)
      const newPlanned: PlannedMeal[] = preview.planned_slots.map((slot) => {
        mealsCount += 1;
        return {
          id: generateUuid(),
          user_id: userId,
          meal_plan_id: planId!,
          plan_date: addDays(options.weekStartDate, slot.weekday_index),
          weekday_index: slot.weekday_index,
          day_context: slot.day_context,
          day_note: slot.day_note,
          slot_type: slot.slot_type,
          slot_order: slot.slot_order,
          scheduled_time: slot.scheduled_time,
          recipe_id: recipeIdByExt.get(slot.recipe_external_id) ?? null,
          servings: slot.servings,
          custom_title: null,
          custom_ingredients_json: null,
          notes: null,
          revision: 1,
        };
      });
      plannedMeals = [...plannedMeals, ...newPlanned];
    }

    if (options.applyProposedTarget && options.proposedTargetOverride) {
      const nextVer = targets.length > 0 ? Math.max(...targets.map((t) => t.version)) + 1 : 1;
      const t = options.proposedTargetOverride;
      targets = [
        {
          id: generateUuid(),
          user_id: userId,
          version: nextVer,
          valid_from: t.valid_from,
          valid_to: null,
          kcal: t.kcal,
          protein_g: t.protein_g,
          carbohydrate_g: t.carbohydrate_g,
          fat_g: t.fat_g,
          fibre_g: t.fibre_g,
          water_ml: t.water_ml,
          source_kind: 'excel_guide',
          source_document_id: docId,
          notes: t.notes,
          revision: 1,
          created_at: now,
          updated_at: now,
        },
        ...targets,
      ];
      targetApplied = true;
    }

    const result: ConfirmExcelImportResult = {
      document_id: docId,
      import_job_id: jobId,
      meal_plan_id: planId,
      foods_count: foodsCount,
      recipes_count: recipesCount,
      links_count: linksCount,
      planned_meals_count: mealsCount,
      consumed_meals_created: 0,
      target_applied: targetApplied,
    };

    const job: ImportJobRecord = {
      id: jobId,
      user_id: userId,
      document_id: docId,
      parser_version: preview.parser_version,
      status: 'confirmed',
      week_start_date: options.weekStartDate,
      applied_targets: targetApplied,
      preview_summary_json: { counts: preview.counts, costs_eur: preview.costs_eur },
      result_summary_json: result as unknown as Record<string, unknown>,
      error_message: null,
      client_mutation_id: mutationId,
      created_at: now,
    };

    await this.save(userId, {
      ...ds,
      foods,
      recipes,
      recipeIngredients,
      mealPlans,
      plannedMeals,
      targets,
      documents: [doc, ...ds.documents],
      importJobs: [job, ...ds.importJobs],
    });

    await recordAppliedMutation(userId, mutationId, 'confirm_excel_import', result);
    return result;
  }

  async recordCancelledDocument(
    userId: string,
    preview: ExcelImportPreview,
  ): Promise<DocumentRecord> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const doc: DocumentRecord = {
      id: generateUuid(),
      user_id: userId,
      file_name: preview.file_name,
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size_bytes: preview.size_bytes,
      sha256_hex: preview.sha256_hex,
      storage_path: null,
      status: 'cancelled',
      destination: 'nutrition_plan',
      parser_version: preview.parser_version,
      metadata_json: { sheets: preview.sheets_found, cancelled_after_preview: true },
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    const job: ImportJobRecord = {
      id: generateUuid(),
      user_id: userId,
      document_id: doc.id,
      parser_version: preview.parser_version,
      status: 'cancelled',
      week_start_date: null,
      applied_targets: false,
      preview_summary_json: { counts: preview.counts },
      result_summary_json: {},
      error_message: null,
      client_mutation_id: null,
      created_at: now,
    };
    await this.save(userId, {
      ...ds,
      documents: [doc, ...ds.documents],
      importJobs: [job, ...ds.importJobs],
    });
    return doc;
  }

  async deleteDocument(userId: string, documentId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      documents: ds.documents.filter((d) => d.id !== documentId),
      importJobs: ds.importJobs.filter((j) => j.document_id !== documentId),
    });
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
    const ds = await this.ensureDataset(userId);
    const existing = ds.plannedMeals.find((pm) => pm.id === plannedMealId && pm.user_id === userId);
    if (!existing) throw new Error('Pasto pianificato non trovato.');
    const updated: PlannedMeal = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
    };
    await this.save(userId, {
      ...ds,
      plannedMeals: ds.plannedMeals.map((pm) => (pm.id === plannedMealId ? updated : pm)),
    });
    return updated;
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
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    let mealPlans = [...ds.mealPlans];
    let planId = input.meal_plan_id ?? mealPlans.find((p) => p.is_active)?.id ?? null;

    if (!planId) {
      planId = generateUuid();
      mealPlans = [
        {
          id: planId,
          user_id: userId,
          name: 'Piano personale',
          start_date: input.plan_date,
          is_active: true,
          source_document_id: null,
          notes: null,
          revision: 1,
          created_at: now,
          updated_at: now,
        },
        ...mealPlans,
      ];
    }

    const created: PlannedMeal = {
      id: generateUuid(),
      user_id: userId,
      meal_plan_id: planId,
      plan_date: input.plan_date,
      weekday_index: input.weekday_index,
      day_context: input.day_context,
      day_note: null,
      slot_type: input.slot_type,
      slot_order: input.slot_order,
      scheduled_time: input.scheduled_time,
      recipe_id: input.recipe_id,
      servings: input.servings,
      custom_title: null,
      custom_ingredients_json: null,
      notes: input.notes ?? null,
      revision: 1,
    };

    await this.save(userId, {
      ...ds,
      mealPlans,
      plannedMeals: [...ds.plannedMeals, created],
    });
    return created;
  }

  async deletePlannedMeal(userId: string, plannedMealId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      plannedMeals: ds.plannedMeals.filter((pm) => pm.id !== plannedMealId),
    });
  }

  async logMeal(
    userId: string,
    mutationId: string,
    input: LogMealInput,
  ): Promise<{ mealLog: MealLog; deduplicated: boolean }> {
    const previous = await readAppliedMutation<{ mealLog: MealLog }>(userId, mutationId);
    if (previous) {
      return { mealLog: previous.mealLog, deduplicated: true };
    }

    const ds = await this.ensureDataset(userId);

    // Protezione doppio tap su stessa occorrenza pianificata (D01)
    if (input.planned_meal_id && !input.is_extra_portion) {
      const existing = ds.mealLogs.find(
        (l) => l.planned_meal_id === input.planned_meal_id && !l.is_extra_portion,
      );
      if (existing) {
        await recordAppliedMutation(userId, mutationId, 'log_meal', { mealLog: existing });
        return { mealLog: existing, deduplicated: true };
      }
    }

    const now = new Date().toISOString();
    const logId = generateUuid();
    const items: MealLogItem[] = (input.items ?? []).map((it) => ({
      ...it,
      id: generateUuid(),
      user_id: userId,
      meal_log_id: logId,
    }));

    const created: MealLog = {
      id: logId,
      user_id: userId,
      log_date: input.log_date,
      logged_at: now,
      slot_type: input.slot_type,
      status: input.status,
      source_kind: input.source_kind,
      planned_meal_id: input.planned_meal_id ?? null,
      is_extra_portion: Boolean(input.is_extra_portion),
      recipe_id: input.recipe_id ?? null,
      servings: input.servings,
      title_snapshot: input.title_snapshot,
      kcal_snapshot: input.kcal_snapshot,
      protein_g_snapshot: input.protein_g_snapshot,
      carbohydrate_g_snapshot: input.carbohydrate_g_snapshot,
      fat_g_snapshot: input.fat_g_snapshot,
      fibre_g_snapshot: input.fibre_g_snapshot,
      estimated_cost_eur_snapshot: input.estimated_cost_eur_snapshot,
      is_estimate: input.is_estimate,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      revision: 1,
      items,
    };

    await this.save(userId, { ...ds, mealLogs: [...ds.mealLogs, created] });
    await recordAppliedMutation(userId, mutationId, 'log_meal', { mealLog: created });
    return { mealLog: created, deduplicated: false };
  }

  async updateMealLog(
    userId: string,
    mealLogId: string,
    patch: UpdateMealLogPatch,
  ): Promise<MealLog> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.mealLogs.find((l) => l.id === mealLogId && l.user_id === userId);
    if (!existing) throw new Error('Registrazione pasto non trovata.');
    const updated: MealLog = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
    };
    await this.save(userId, {
      ...ds,
      mealLogs: ds.mealLogs.map((l) => (l.id === mealLogId ? updated : l)),
    });
    return updated;
  }

  async deleteMealLog(userId: string, mealLogId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      mealLogs: ds.mealLogs.filter((l) => l.id !== mealLogId),
    });
  }

  async recordWaterEvent(
    userId: string,
    mutationId: string,
    eventDate: string,
    amountMl: number,
    reversesEventId: string | null = null,
  ): Promise<{ event: WaterEvent; deduplicated: boolean }> {
    const previous = await readAppliedMutation<{ event: WaterEvent }>(userId, mutationId);
    if (previous) {
      return { event: previous.event, deduplicated: true };
    }
    const ds = await this.ensureDataset(userId);
    const event: WaterEvent = {
      id: generateUuid(),
      user_id: userId,
      event_date: eventDate,
      recorded_at: new Date().toISOString(),
      amount_ml: amountMl,
      reverses_event_id: reversesEventId,
      client_mutation_id: mutationId,
    };
    await this.save(userId, { ...ds, waterEvents: [...ds.waterEvents, event] });
    await recordAppliedMutation(userId, mutationId, 'record_water', { event });
    return { event, deduplicated: false };
  }
}
