import { addDays } from '../domain/dates';
import type {
  DocumentRecord,
  Food,
  ImportJobRecord,
  MealLog,
  MealLogItem,
  MealPlan,
  MonthlyBudget,
  NutritionTarget,
  PantryMovement,
  PantryMovementReason,
  PlannedMeal,
  Profile,
  Purchase,
  PurchaseItem,
  Recipe,
  RecipeIngredient,
  Store,
  Unit,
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
  type RecordPurchaseInput,
  type RitmoRepository,
  type SaveMonthlyBudgetInput,
  type SaveTargetInput,
  type UpdateMealLogPatch,
  type UpdatePurchaseInput,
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
      // Compatibilità retroattiva con cache IndexedDB create in M1
      return {
        ...existing,
        stores: existing.stores ?? [],
        purchases: existing.purchases ?? [],
        purchaseItems: existing.purchaseItems ?? [],
        pantryMovements: existing.pantryMovements ?? [],
        monthlyBudgets: existing.monthlyBudgets ?? [],
      };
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

  // ===========================================================================
  // M2: ACQUISTI DATATI, DISPENSA, NEGOZI, BUDGET E SOSTITUZIONI
  // ===========================================================================

  async recordPurchase(
    userId: string,
    mutationId: string,
    input: RecordPurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[]; deduplicated: boolean }> {
    const previous = await readAppliedMutation<{ purchase: Purchase; items: PurchaseItem[] }>(
      userId,
      mutationId,
    );
    if (previous) {
      return { ...previous, deduplicated: true };
    }

    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    let stores = [...ds.stores];
    const cleanStoreName = input.store_name.trim();
    const normStore = cleanStoreName.toLowerCase().replace(/\s+/g, ' ');
    let storeId = input.store_id ?? null;

    if (!storeId && normStore.length > 0) {
      const existingStore = stores.find((s) => s.normalized_name === normStore);
      if (existingStore) {
        storeId = existingStore.id;
      } else {
        const createdStore: Store = {
          id: generateUuid(),
          user_id: userId,
          name: cleanStoreName,
          normalized_name: normStore,
          city: null,
          notes: null,
          revision: 1,
          created_at: now,
          updated_at: now,
        };
        stores = [...stores, createdStore];
        storeId = createdStore.id;
      }
    }

    const purchaseId = generateUuid();
    const purchase: Purchase = {
      id: purchaseId,
      user_id: userId,
      purchase_date: input.purchase_date,
      store_id: storeId,
      store_name_snapshot: cleanStoreName,
      purchase_kind: input.purchase_kind,
      total_eur: input.total_eur,
      linked_purchase_id: input.linked_purchase_id ?? null,
      source_document_id: input.source_document_id ?? null,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    const newItems: PurchaseItem[] = [];
    const newMovements: PantryMovement[] = [];

    for (const itemIn of input.items) {
      const itemId = generateUuid();
      const item: PurchaseItem = {
        id: itemId,
        user_id: userId,
        purchase_id: purchaseId,
        food_id: itemIn.food_id,
        food_name_snapshot: itemIn.food_name_snapshot,
        item_category: itemIn.item_category,
        substituted_food_id: itemIn.substituted_food_id ?? null,
        quantity: itemIn.quantity,
        unit: itemIn.unit,
        package_count: itemIn.package_count ?? null,
        package_size: itemIn.package_size ?? null,
        unit_price_eur: itemIn.unit_price_eur ?? null,
        line_total_eur: itemIn.line_total_eur,
        is_promo: Boolean(itemIn.is_promo),
        linked_plan_week_start: itemIn.linked_plan_week_start ?? null,
        notes: itemIn.notes ?? null,
        revision: 1,
        created_at: now,
        updated_at: now,
      };
      newItems.push(item);

      const shouldAddToPantry = itemIn.add_to_pantry !== false;
      if (
        input.purchase_kind === 'grocery' &&
        shouldAddToPantry &&
        item.food_id &&
        item.quantity !== null &&
        item.quantity > 0 &&
        item.unit
      ) {
        newMovements.push({
          id: generateUuid(),
          user_id: userId,
          food_id: item.food_id,
          movement_date: input.purchase_date,
          delta_quantity: item.quantity,
          unit: item.unit,
          reason: 'purchase',
          unit_cost_eur: item.line_total_eur >= 0 ? item.line_total_eur / item.quantity : null,
          purchase_item_id: itemId,
          notes: `Acquisto ${cleanStoreName || 'spesa'}`,
          client_mutation_id: null,
          created_at: now,
        });
      }
    }

    await this.save(userId, {
      ...ds,
      stores,
      purchases: [purchase, ...ds.purchases],
      purchaseItems: [...ds.purchaseItems, ...newItems],
      pantryMovements: [...ds.pantryMovements, ...newMovements],
    });

    await recordAppliedMutation(userId, mutationId, 'record_purchase', {
      purchase,
      items: newItems,
    });
    return { purchase, items: newItems, deduplicated: false };
  }

  async updatePurchase(
    userId: string,
    purchaseId: string,
    input: UpdatePurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[] }> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.purchases.find((p) => p.id === purchaseId && p.user_id === userId);
    if (!existing) throw new Error('Acquisto non trovato.');
    const now = new Date().toISOString();

    let stores = [...ds.stores];
    let storeId = existing.store_id;
    let storeName = existing.store_name_snapshot;
    if (input.store_name !== undefined) {
      storeName = input.store_name.trim();
      const norm = storeName.toLowerCase().replace(/\s+/g, ' ');
      if (norm) {
        const found = stores.find((s) => s.normalized_name === norm);
        if (found) {
          storeId = found.id;
        } else {
          const created: Store = {
            id: generateUuid(),
            user_id: userId,
            name: storeName,
            normalized_name: norm,
            city: null,
            notes: null,
            revision: 1,
            created_at: now,
            updated_at: now,
          };
          stores = [...stores, created];
          storeId = created.id;
        }
      } else {
        storeId = null;
      }
    }

    const updatedPurchase: Purchase = {
      ...existing,
      purchase_date: input.purchase_date ?? existing.purchase_date,
      store_id: storeId,
      store_name_snapshot: storeName,
      purchase_kind: input.purchase_kind ?? existing.purchase_kind,
      total_eur: input.total_eur ?? existing.total_eur,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      revision: existing.revision + 1,
      updated_at: now,
    };

    let purchaseItems = [...ds.purchaseItems];
    let pantryMovements = [...ds.pantryMovements];
    let finalItems = purchaseItems.filter((i) => i.purchase_id === purchaseId);

    if (input.items) {
      // Storna i vecchi movimenti dispensa di questo acquisto (senza toccare altri acquisti storici! D16)
      const oldItemIds = new Set(finalItems.map((i) => i.id));
      for (const m of ds.pantryMovements) {
        if (m.purchase_item_id && oldItemIds.has(m.purchase_item_id) && m.reason === 'purchase') {
          pantryMovements.push({
            id: generateUuid(),
            user_id: userId,
            food_id: m.food_id,
            movement_date: updatedPurchase.purchase_date,
            delta_quantity: -m.delta_quantity,
            unit: m.unit,
            reason: 'purchase_reversal',
            unit_cost_eur: m.unit_cost_eur,
            purchase_item_id: null,
            notes: 'Rettifica dispensa per modifica acquisto',
            client_mutation_id: null,
            created_at: now,
          });
        }
      }

      purchaseItems = purchaseItems.filter((i) => i.purchase_id !== purchaseId);
      finalItems = input.items.map((itemIn) => {
        const itemId = generateUuid();
        if (
          updatedPurchase.purchase_kind === 'grocery' &&
          itemIn.add_to_pantry !== false &&
          itemIn.food_id &&
          itemIn.quantity !== null &&
          itemIn.quantity > 0 &&
          itemIn.unit
        ) {
          pantryMovements.push({
            id: generateUuid(),
            user_id: userId,
            food_id: itemIn.food_id,
            movement_date: updatedPurchase.purchase_date,
            delta_quantity: itemIn.quantity,
            unit: itemIn.unit,
            reason: 'purchase',
            unit_cost_eur:
              itemIn.line_total_eur >= 0 ? itemIn.line_total_eur / itemIn.quantity : null,
            purchase_item_id: itemId,
            notes: `Acquisto modificato (${storeName || 'spesa'})`,
            client_mutation_id: null,
            created_at: now,
          });
        }
        return {
          id: itemId,
          user_id: userId,
          purchase_id: purchaseId,
          food_id: itemIn.food_id,
          food_name_snapshot: itemIn.food_name_snapshot,
          item_category: itemIn.item_category,
          substituted_food_id: itemIn.substituted_food_id ?? null,
          quantity: itemIn.quantity,
          unit: itemIn.unit,
          package_count: itemIn.package_count ?? null,
          package_size: itemIn.package_size ?? null,
          unit_price_eur: itemIn.unit_price_eur ?? null,
          line_total_eur: itemIn.line_total_eur,
          is_promo: Boolean(itemIn.is_promo),
          linked_plan_week_start: itemIn.linked_plan_week_start ?? null,
          notes: itemIn.notes ?? null,
          revision: 1,
          created_at: now,
          updated_at: now,
        };
      });
      purchaseItems = [...purchaseItems, ...finalItems];
    }

    await this.save(userId, {
      ...ds,
      stores,
      purchases: ds.purchases.map((p) => (p.id === purchaseId ? updatedPurchase : p)),
      purchaseItems,
      pantryMovements,
    });

    return { purchase: updatedPurchase, items: finalItems };
  }

  async deletePurchase(userId: string, purchaseId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const removedItemIds = new Set(
      ds.purchaseItems.filter((i) => i.purchase_id === purchaseId).map((i) => i.id),
    );

    const reversals: PantryMovement[] = [];
    for (const m of ds.pantryMovements) {
      if (m.purchase_item_id && removedItemIds.has(m.purchase_item_id) && m.reason === 'purchase') {
        reversals.push({
          id: generateUuid(),
          user_id: userId,
          food_id: m.food_id,
          movement_date: now.slice(0, 10),
          delta_quantity: -m.delta_quantity,
          unit: m.unit,
          reason: 'purchase_reversal',
          unit_cost_eur: m.unit_cost_eur,
          purchase_item_id: null,
          notes: 'Storno dispensa per eliminazione acquisto',
          client_mutation_id: null,
          created_at: now,
        });
      }
    }

    await this.save(userId, {
      ...ds,
      purchases: ds.purchases.filter((p) => p.id !== purchaseId),
      purchaseItems: ds.purchaseItems.filter((i) => i.purchase_id !== purchaseId),
      pantryMovements: [...ds.pantryMovements, ...reversals],
    });
  }

  async adjustPantryStock(
    userId: string,
    mutationId: string,
    input: {
      food_id: string;
      movement_date: string;
      delta_quantity: number;
      unit: Unit;
      reason: PantryMovementReason;
      notes?: string | null;
    },
  ): Promise<{ movement: PantryMovement; deduplicated: boolean }> {
    const previous = await readAppliedMutation<{ movement: PantryMovement }>(userId, mutationId);
    if (previous) {
      return { movement: previous.movement, deduplicated: true };
    }
    if (input.delta_quantity === 0) {
      throw new Error('La variazione dispensa non può essere zero.');
    }
    const ds = await this.ensureDataset(userId);
    const movement: PantryMovement = {
      id: generateUuid(),
      user_id: userId,
      food_id: input.food_id,
      movement_date: input.movement_date,
      delta_quantity: input.delta_quantity,
      unit: input.unit,
      reason: input.reason,
      unit_cost_eur: null,
      purchase_item_id: null,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      created_at: new Date().toISOString(),
    };
    await this.save(userId, {
      ...ds,
      pantryMovements: [...ds.pantryMovements, movement],
    });
    await recordAppliedMutation(userId, mutationId, 'adjust_pantry', { movement });
    return { movement, deduplicated: false };
  }

  async saveMonthlyBudget(userId: string, input: SaveMonthlyBudgetInput): Promise<MonthlyBudget> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const existing = ds.monthlyBudgets.find((b) => b.month_key === input.month_key);

    if (existing) {
      const updated: MonthlyBudget = {
        ...existing,
        limit_eur: input.limit_eur,
        warning_threshold_pct: input.warning_threshold_pct,
        include_restaurant_in_total: input.include_restaurant_in_total,
        notes: input.notes ?? null,
        revision: existing.revision + 1,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        monthlyBudgets: ds.monthlyBudgets.map((b) => (b.id === existing.id ? updated : b)),
      });
      return updated;
    }

    const created: MonthlyBudget = {
      id: generateUuid(),
      user_id: userId,
      month_key: input.month_key,
      limit_eur: input.limit_eur,
      warning_threshold_pct: input.warning_threshold_pct,
      include_restaurant_in_total: input.include_restaurant_in_total,
      notes: input.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, {
      ...ds,
      monthlyBudgets: [created, ...ds.monthlyBudgets],
    });
    return created;
  }

  /**
   * Sostituzione esplicita sulle sole occorrenze future del piano (D07):
   * non tocca le ricette base né alcun log del passato!
   */
  async applySubstituteToFutureMeals(
    userId: string,
    fromDateIso: string,
    originalFoodId: string,
    substituteFoodId: string,
  ): Promise<{ updatedMealsCount: number }> {
    const ds = await this.ensureDataset(userId);
    const subFood = ds.foods.find((f) => f.id === substituteFoodId);
    if (!subFood) throw new Error('Alimento sostituto non trovato nel catalogo.');

    let updatedCount = 0;
    const nextPlanned = ds.plannedMeals.map((pm) => {
      if (pm.plan_date < fromDateIso) return pm;
      const baseIngs = pm.custom_ingredients_json
        ? pm.custom_ingredients_json
        : pm.recipe_id
          ? ds.recipeIngredients
              .filter((ri) => ri.recipe_id === pm.recipe_id)
              .map((ri) => ({ food_id: ri.food_id, quantity: ri.quantity, unit: ri.unit }))
          : [];

      const hasOriginal = baseIngs.some((i) => i.food_id === originalFoodId);
      if (!hasOriginal) return pm;

      updatedCount += 1;
      const replaced = baseIngs.map((i) =>
        i.food_id === originalFoodId
          ? { food_id: substituteFoodId, quantity: i.quantity, unit: subFood.unit }
          : i,
      );
      return {
        ...pm,
        custom_ingredients_json: replaced,
        revision: pm.revision + 1,
      };
    });

    await this.save(userId, { ...ds, plannedMeals: nextPlanned });
    return { updatedMealsCount: updatedCount };
  }
}
