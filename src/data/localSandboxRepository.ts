import { addDays } from '../domain/dates';
import { DEFAULT_DAY_CATEGORIES, MAX_DAILY_PRIORITIES } from '../domain/day';
import {
  buildSharedRecipeCopyPlan,
  canUserReadSharedItem,
  createDefaultSharingPreferences,
  generateFriendCode,
  isCategoryEnabledInPrefs,
  validateCommentBody,
  validateUsername,
} from '../domain/social';
import { normalizeExerciseName } from '../domain/workouts';
import type {
  BodyMeasurement,
  BodyPhoto,
  CardioLog,
  Comment,
  DayActivity,
  DayTemplate,
  DayTemplateBlock,
  DocumentRecord,
  Exercise,
  Food,
  FriendRequest,
  Friendship,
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
  PushSubscriptionRecord,
  Purchase,
  PurchaseItem,
  Reaction,
  Recipe,
  RecipeIngredient,
  SharedItem,
  SharedRecipeItem,
  SharingPreferences,
  SocialProfile,
  SocialSearchResult,
  Store,
  Unit,
  UserBlock,
  UserDataset,
  WaterEvent,
  WorkoutSession,
  WorkoutSet,
  WorkoutTemplate,
  WorkoutTemplateExercise,
} from '../domain/types';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import {
  applyBackupToDataset,
  base64ToBlob,
  type RitmoBackupFile,
} from '../export/backupManager';
import type { RevisionCheckResult } from '../offline/syncEngine';
import {
  clearUserLocalCache,
  deletePrivateMediaBlob,
  generateUuid,
  getPrivateMediaBlob,
  listPrivateMediaEntries,
  putPrivateMediaBlob,
  readAppliedMutation,
  readCachedDataset,
  readLocalSocialHub,
  recordAppliedMutation,
  writeCachedDataset,
  writeLocalSocialHub,
} from '../offline/idbStore';
import {
  createEmptyUserDataset,
  DEFAULT_REMINDER_PREFERENCES,
  type AddExtraWorkoutSetInput,
  type AiMealPlanExtractionInput,
  type AiMealPlanExtractionResult,
  type AiReceiptExtractionResult,
  type AiWorkoutExtractionInput,
  type AiWorkoutExtractionResult,
  type ArchiveDocumentInput,
  type ConfirmExcelImportOptions,
  type ConfirmExcelImportResult,
  type LogBodyMeasurementInput,
  type LogCardioInput,
  type LogMealInput,
  type PublishSharedItemInput,
  type RecordPurchaseInput,
  type RitmoRepository,
  type SaveMonthlyBudgetInput,
  type SaveTargetInput,
  type StartWorkoutSessionInput,
  type UpdateMealLogPatch,
  type UpdatePurchaseInput,
  type UpdateWorkoutSessionPatch,
  type UpdateWorkoutSetPatch,
  type UploadBodyPhotoInput,
  type UpsertDayActivityInput,
  type UpsertDayTemplateInput,
  type UpsertExerciseInput,
  type UpsertFoodInput,
  type UpsertRecipeInput,
  type UpsertWorkoutTemplateInput,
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
      // Compatibilità retroattiva con cache IndexedDB create in M1/M2
      return {
        ...existing,
        profile: {
          ...existing.profile,
          reminder_preferences_json:
            existing.profile.reminder_preferences_json ?? { ...DEFAULT_REMINDER_PREFERENCES },
          custom_day_categories_json:
            existing.profile.custom_day_categories_json ?? [...DEFAULT_DAY_CATEGORIES],
        },
        stores: existing.stores ?? [],
        purchases: existing.purchases ?? [],
        purchaseItems: existing.purchaseItems ?? [],
        pantryMovements: existing.pantryMovements ?? [],
        monthlyBudgets: existing.monthlyBudgets ?? [],
        exercises: existing.exercises ?? [],
        workoutTemplates: existing.workoutTemplates ?? [],
        workoutTemplateExercises: existing.workoutTemplateExercises ?? [],
        workoutSessions: existing.workoutSessions ?? [],
        workoutSets: existing.workoutSets ?? [],
        cardioLogs: existing.cardioLogs ?? [],
        bodyMeasurements: existing.bodyMeasurements ?? [],
        bodyPhotos: existing.bodyPhotos ?? [],
        dayTemplates: existing.dayTemplates ?? [],
        dayActivities: existing.dayActivities ?? [],
        socialProfile: existing.socialProfile ?? null,
        sharingPreferences:
          existing.sharingPreferences ?? createDefaultSharingPreferences(userId),
        friendRequests: existing.friendRequests ?? [],
        friendships: existing.friendships ?? [],
        blocks: existing.blocks ?? [],
        sharedItems: existing.sharedItems ?? [],
        sharedRecipeItems: existing.sharedRecipeItems ?? [],
        reactions: existing.reactions ?? [],
        comments: existing.comments ?? [],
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
    const ds = await this.ensureDataset(userId, fallbackDisplayName);
    const hub = await readLocalSocialHub();

    const profileByUid = new Map(hub.socialProfiles.map((p) => [p.user_id, p]));
    const prefsByUid = new Map(hub.sharingPreferences.map((p) => [p.user_id, p]));

    const mySocialProfile = profileByUid.get(userId) ?? null;
    const myPrefs = prefsByUid.get(userId) ?? createDefaultSharingPreferences(userId);

    const myFriendRequests: FriendRequest[] = hub.friendRequests
      .filter((r) => r.requester_id === userId || r.recipient_id === userId)
      .map((r) => {
        const otherId = r.requester_id === userId ? r.recipient_id : r.requester_id;
        const other = profileByUid.get(otherId);
        return {
          ...r,
          other_username: other?.username,
          other_display_name: other?.display_name,
        };
      });

    const myFriendships: Friendship[] = hub.friendships
      .filter((f) => f.user_low_id === userId || f.user_high_id === userId)
      .map((f) => {
        const fid = f.user_low_id === userId ? f.user_high_id : f.user_low_id;
        const friend = profileByUid.get(fid);
        return {
          ...f,
          friend_user_id: fid,
          friend_username: friend?.username,
          friend_display_name: friend?.display_name,
        };
      });

    const myBlocks: UserBlock[] = hub.blocks
      .filter((b) => b.blocker_id === userId)
      .map((b) => {
        const blocked = profileByUid.get(b.blocked_id);
        return {
          ...b,
          blocked_username: blocked?.username,
          blocked_display_name: blocked?.display_name,
        };
      });

    // Filtra rigorosamente i contenuti condivisi visibili con la stessa regola server RLS (S03–S05)
    const visibleItems: SharedItem[] = hub.sharedItems
      .filter((item) =>
        canUserReadSharedItem({
          viewerUserId: userId,
          item,
          ownerPrefs: prefsByUid.get(item.owner_id),
          friendships: hub.friendships,
          blocks: hub.blocks,
        }),
      )
      .map((item) => {
        const owner = profileByUid.get(item.owner_id);
        return {
          ...item,
          owner_username: owner?.username,
          owner_display_name: owner?.display_name,
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const visibleIds = new Set(visibleItems.map((i) => i.id));
    const visibleRecipeItems = hub.sharedRecipeItems.filter((sri) =>
      visibleIds.has(sri.shared_item_id),
    );
    const visibleReactions = hub.reactions.filter((r) => visibleIds.has(r.shared_item_id));
    const visibleComments: Comment[] = hub.comments
      .filter((c) => visibleIds.has(c.shared_item_id))
      .map((c) => {
        const author = profileByUid.get(c.author_id);
        return {
          ...c,
          author_username: author?.username,
          author_display_name: author?.display_name,
        };
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    return {
      ...ds,
      socialProfile: mySocialProfile,
      sharingPreferences: myPrefs,
      friendRequests: myFriendRequests,
      friendships: myFriendships,
      blocks: myBlocks,
      sharedItems: visibleItems,
      sharedRecipeItems: visibleRecipeItems,
      reactions: visibleReactions,
      comments: visibleComments,
    };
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
        | 'reminder_preferences_json'
        | 'custom_day_categories_json'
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
          notes: slot.notes ?? null,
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
      custom_title?: string | null;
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
          name: 'Piano temporaneo personale',
          start_date: input.plan_date,
          is_active: true,
          source_document_id: null,
          notes: 'Piano compilato manualmente in attesa di un piano redatto da un professionista.',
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
      custom_title: input.custom_title?.trim() || null,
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

    // Protezione doppio tap / riconciliazione ottimistica su stessa mutation_id (D01, O03)
    const existingByMutation = ds.mealLogs.find((l) => l.client_mutation_id === mutationId);
    const baseLogs = existingByMutation
      ? ds.mealLogs.filter((l) => l.client_mutation_id !== mutationId)
      : ds.mealLogs;

    if (input.planned_meal_id && !input.is_extra_portion) {
      const existing = baseLogs.find(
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

    await this.save(userId, { ...ds, mealLogs: [...baseLogs, created] });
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
    await this.save(userId, {
      ...ds,
      waterEvents: [...ds.waterEvents.filter((w) => w.client_mutation_id !== mutationId), event],
    });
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
      purchases: [purchase, ...ds.purchases.filter((p) => p.client_mutation_id !== mutationId)],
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

  // ===========================================================================
  // M3: ALLENAMENTO
  // ===========================================================================

  async upsertExercise(userId: string, input: UpsertExerciseInput): Promise<Exercise> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const norm = normalizeExerciseName(input.name);
    const existing = input.id
      ? ds.exercises.find((e) => e.id === input.id && e.user_id === userId)
      : ds.exercises.find((e) => e.normalized_name === norm && e.user_id === userId);

    if (existing) {
      const updated: Exercise = {
        ...existing,
        name: input.name.trim(),
        normalized_name: norm,
        muscle_group: input.muscle_group.trim() || 'Generale',
        load_type: input.load_type,
        notes: input.notes ?? null,
        revision: existing.revision + 1,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        exercises: ds.exercises.map((e) => (e.id === existing.id ? updated : e)),
      });
      return updated;
    }

    const created: Exercise = {
      id: input.id ?? generateUuid(),
      user_id: userId,
      name: input.name.trim(),
      normalized_name: norm,
      muscle_group: input.muscle_group.trim() || 'Generale',
      load_type: input.load_type,
      notes: input.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, exercises: [...ds.exercises, created] });
    return created;
  }

  async upsertWorkoutTemplate(
    userId: string,
    input: UpsertWorkoutTemplateInput,
  ): Promise<{ template: WorkoutTemplate; exercises: WorkoutTemplateExercise[] }> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    let exercisesList = [...ds.exercises];

    const resolvedExIds: string[] = [];
    for (const item of input.exercises) {
      const norm = normalizeExerciseName(item.exercise_name);
      let found = item.exercise_id
        ? exercisesList.find((e) => e.id === item.exercise_id)
        : exercisesList.find((e) => e.normalized_name === norm);
      if (!found) {
        found = {
          id: generateUuid(),
          user_id: userId,
          name: item.exercise_name.trim(),
          normalized_name: norm,
          muscle_group: item.muscle_group?.trim() || 'Generale',
          load_type: item.load_type,
          notes: null,
          revision: 1,
          created_at: now,
          updated_at: now,
        };
        exercisesList.push(found);
      }
      resolvedExIds.push(found.id);
    }

    const existing = input.id
      ? ds.workoutTemplates.find((t) => t.id === input.id && t.user_id === userId)
      : undefined;
    const templateId = existing ? existing.id : (input.id ?? generateUuid());
    const template: WorkoutTemplate = {
      id: templateId,
      user_id: userId,
      name: input.name.trim(),
      weekdays: [...new Set(input.weekdays)].filter((d) => d >= 0 && d <= 6).sort(),
      estimated_minutes: input.estimated_minutes,
      notes: input.notes ?? null,
      is_active: input.is_active ?? true,
      revision: existing ? existing.revision + 1 : 1,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    const templateExercises: WorkoutTemplateExercise[] = input.exercises.map((item, idx) => ({
      id: generateUuid(),
      user_id: userId,
      template_id: templateId,
      exercise_id: resolvedExIds[idx],
      sort_order: item.sort_order ?? idx,
      target_sets: Math.max(1, Math.round(item.target_sets)),
      rep_range_min: Math.max(1, Math.round(item.rep_range_min)),
      rep_range_max: Math.max(Math.round(item.rep_range_min), Math.round(item.rep_range_max)),
      initial_load_kg: item.initial_load_kg,
      load_type: item.load_type,
      rest_seconds: Math.max(0, Math.round(item.rest_seconds)),
      notes: item.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    }));

    const workoutTemplates = existing
      ? ds.workoutTemplates.map((t) => (t.id === templateId ? template : t))
      : [...ds.workoutTemplates, template];

    const workoutTemplateExercises = [
      ...ds.workoutTemplateExercises.filter((wte) => wte.template_id !== templateId),
      ...templateExercises,
    ];

    await this.save(userId, {
      ...ds,
      exercises: exercisesList,
      workoutTemplates,
      workoutTemplateExercises,
    });
    return { template, exercises: templateExercises };
  }

  async deleteWorkoutTemplate(userId: string, templateId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      workoutTemplates: ds.workoutTemplates.filter((t) => t.id !== templateId),
      workoutTemplateExercises: ds.workoutTemplateExercises.filter(
        (wte) => wte.template_id !== templateId,
      ),
    });
  }

  async startWorkoutSession(
    userId: string,
    mutationId: string,
    input: StartWorkoutSessionInput,
  ): Promise<{ session: WorkoutSession; sets: WorkoutSet[]; deduplicated: boolean }> {
    const prev = await readAppliedMutation<{ session: WorkoutSession; sets: WorkoutSet[] }>(
      userId,
      mutationId,
    );
    if (prev) {
      return { ...prev, deduplicated: true };
    }

    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const sessionId = generateUuid();

    const session: WorkoutSession = {
      id: sessionId,
      user_id: userId,
      template_id: input.template_id,
      template_name_snapshot: input.template_name_snapshot,
      session_date: input.session_date,
      started_at: now,
      ended_at: null,
      status: 'in_progress',
      rpe_1_10: null,
      rest_timer_end_at: null,
      rest_timer_duration_sec: null,
      rest_timer_paused_remaining_sec: null,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    const sets: WorkoutSet[] = input.sets.map((s) => ({
      id: generateUuid(),
      user_id: userId,
      session_id: sessionId,
      exercise_id: s.exercise_id,
      exercise_name_snapshot: s.exercise_name_snapshot,
      exercise_order: s.exercise_order,
      set_number: s.set_number,
      target_reps_label: s.target_reps_label,
      load_type: s.load_type,
      reps: s.reps,
      load_kg: s.load_kg,
      confirmed: false, // Mai pre-confermata (A01)
      confirmed_at: null,
      rest_seconds: s.rest_seconds,
      is_extra_set: false,
      notes: s.notes ?? null,
      client_mutation_id: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    }));

    await this.save(userId, {
      ...ds,
      workoutSessions: [session, ...ds.workoutSessions],
      workoutSets: [...ds.workoutSets, ...sets],
    });
    await recordAppliedMutation(userId, mutationId, 'start_workout_session', { session, sets });
    return { session, sets, deduplicated: false };
  }

  async updateWorkoutSession(
    userId: string,
    sessionId: string,
    patch: UpdateWorkoutSessionPatch,
  ): Promise<WorkoutSession> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.workoutSessions.find((s) => s.id === sessionId && s.user_id === userId);
    if (!existing) throw new Error('Sessione allenamento non trovata.');
    const updated: WorkoutSession = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
      updated_at: new Date().toISOString(),
    };
    await this.save(userId, {
      ...ds,
      workoutSessions: ds.workoutSessions.map((s) => (s.id === sessionId ? updated : s)),
    });
    return updated;
  }

  async updateWorkoutSet(
    userId: string,
    setId: string,
    patch: UpdateWorkoutSetPatch,
  ): Promise<WorkoutSet> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.workoutSets.find((s) => s.id === setId && s.user_id === userId);
    if (!existing) throw new Error('Serie non trovata.');
    const updated: WorkoutSet = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
      updated_at: new Date().toISOString(),
    };
    await this.save(userId, {
      ...ds,
      workoutSets: ds.workoutSets.map((s) => (s.id === setId ? updated : s)),
    });
    return updated;
  }

  async addExtraWorkoutSet(userId: string, input: AddExtraWorkoutSetInput): Promise<WorkoutSet> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const created: WorkoutSet = {
      id: generateUuid(),
      user_id: userId,
      session_id: input.session_id,
      exercise_id: input.exercise_id,
      exercise_name_snapshot: input.exercise_name_snapshot,
      exercise_order: input.exercise_order,
      set_number: input.set_number,
      target_reps_label: input.target_reps_label,
      load_type: input.load_type,
      reps: input.reps,
      load_kg: input.load_kg,
      confirmed: false,
      confirmed_at: null,
      rest_seconds: input.rest_seconds,
      is_extra_set: true,
      notes: null,
      client_mutation_id: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, workoutSets: [...ds.workoutSets, created] });
    return created;
  }

  async deleteWorkoutSet(userId: string, setId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      workoutSets: ds.workoutSets.filter((s) => s.id !== setId),
    });
  }

  async deleteWorkoutSession(userId: string, sessionId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      workoutSessions: ds.workoutSessions.filter((s) => s.id !== sessionId),
      workoutSets: ds.workoutSets.filter((s) => s.session_id !== sessionId),
    });
  }

  async logCardio(
    userId: string,
    mutationId: string,
    input: LogCardioInput,
  ): Promise<{ log: CardioLog; deduplicated: boolean }> {
    const prev = await readAppliedMutation<{ log: CardioLog }>(userId, mutationId);
    if (prev) return { log: prev.log, deduplicated: true };

    if (!Number.isFinite(input.distance_km) || input.distance_km <= 0) {
      throw new Error('Inserisci una distanza valida maggiore di zero.');
    }
    if (!Number.isFinite(input.duration_seconds) || input.duration_seconds <= 0) {
      throw new Error('Inserisci una durata valida maggiore di zero.');
    }

    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const log: CardioLog = {
      id: generateUuid(),
      user_id: userId,
      log_date: input.log_date,
      activity_type: input.activity_type,
      distance_km: input.distance_km,
      duration_seconds: Math.round(input.duration_seconds),
      segments_json: input.segments_json ?? [],
      rpe_1_10: input.rpe_1_10 ?? null,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, cardioLogs: [log, ...ds.cardioLogs] });
    await recordAppliedMutation(userId, mutationId, 'log_cardio', { log });
    return { log, deduplicated: false };
  }

  async deleteCardioLog(userId: string, logId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      cardioLogs: ds.cardioLogs.filter((c) => c.id !== logId),
    });
  }

  // ===========================================================================
  // M3: CORPO (MISURE, COMPOSIZIONE E FOTO PRIVATE — MAI MODIFICA TARGET DIETA!)
  // ===========================================================================

  async logBodyMeasurement(
    userId: string,
    mutationId: string,
    input: LogBodyMeasurementInput,
  ): Promise<{ measurement: BodyMeasurement; deduplicated: boolean }> {
    const prev = await readAppliedMutation<{ measurement: BodyMeasurement }>(userId, mutationId);
    if (prev) return { measurement: prev.measurement, deduplicated: true };

    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const measurement: BodyMeasurement = {
      id: generateUuid(),
      user_id: userId,
      measure_date: input.measure_date,
      measured_at: input.measured_at ?? now,
      source_kind: input.source_kind,
      device_name: input.device_name ?? null,
      conditions_note: input.conditions_note ?? null,
      weight_kg: input.weight_kg ?? null,
      body_fat_pct: input.body_fat_pct ?? null,
      measured_fat_mass_kg: input.measured_fat_mass_kg ?? null,
      measured_fat_free_mass_kg: input.measured_fat_free_mass_kg ?? null,
      skeletal_muscle_mass_kg: input.skeletal_muscle_mass_kg ?? null,
      bmr_kcal: input.bmr_kcal ?? null,
      visceral_level: input.visceral_level ?? null,
      waist_cm: input.waist_cm ?? null,
      waist_site: input.waist_site ?? null,
      neck_cm: input.neck_cm ?? null,
      chest_cm: input.chest_cm ?? null,
      hips_cm: input.hips_cm ?? null,
      arm_left_relaxed_cm: input.arm_left_relaxed_cm ?? null,
      arm_right_relaxed_cm: input.arm_right_relaxed_cm ?? null,
      arm_left_flexed_cm: input.arm_left_flexed_cm ?? null,
      arm_right_flexed_cm: input.arm_right_flexed_cm ?? null,
      thigh_left_cm: input.thigh_left_cm ?? null,
      thigh_right_cm: input.thigh_right_cm ?? null,
      calf_left_cm: input.calf_left_cm ?? null,
      calf_right_cm: input.calf_right_cm ?? null,
      notes: input.notes ?? null,
      client_mutation_id: mutationId,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    // Invariante B03: `targets` resta assolutamente intatto
    await this.save(userId, {
      ...ds,
      bodyMeasurements: [
        measurement,
        ...ds.bodyMeasurements.filter((m) => m.client_mutation_id !== mutationId),
      ],
    });
    await recordAppliedMutation(userId, mutationId, 'log_body_measurement', { measurement });
    return { measurement, deduplicated: false };
  }

  async updateBodyMeasurement(
    userId: string,
    measurementId: string,
    input: Partial<LogBodyMeasurementInput>,
  ): Promise<BodyMeasurement> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.bodyMeasurements.find((m) => m.id === measurementId && m.user_id === userId);
    if (!existing) throw new Error('Misurazione non trovata.');
    const updated: BodyMeasurement = {
      ...existing,
      ...input,
      id: existing.id,
      user_id: userId,
      revision: existing.revision + 1,
      updated_at: new Date().toISOString(),
    };
    await this.save(userId, {
      ...ds,
      bodyMeasurements: ds.bodyMeasurements.map((m) => (m.id === measurementId ? updated : m)),
    });
    return updated;
  }

  async deleteBodyMeasurement(userId: string, measurementId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      bodyMeasurements: ds.bodyMeasurements.filter((m) => m.id !== measurementId),
      bodyPhotos: ds.bodyPhotos.map((p) =>
        p.measurement_id === measurementId ? { ...p, measurement_id: null } : p,
      ),
    });
  }

  async uploadBodyPhoto(userId: string, input: UploadBodyPhotoInput): Promise<BodyPhoto> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const id = generateUuid();
    const ext = input.file_name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const storagePath = `${userId}/body/${id}.${ext}`;

    await putPrivateMediaBlob(userId, storagePath, input.file, input.mime_type);

    const photo: BodyPhoto = {
      id,
      user_id: userId,
      photo_date: input.photo_date,
      taken_at: now,
      pose_label: input.pose_label,
      storage_path: storagePath,
      mime_type: input.mime_type,
      size_bytes: input.file.size,
      measurement_id: input.measurement_id ?? null,
      notes: input.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    await this.save(userId, { ...ds, bodyPhotos: [photo, ...ds.bodyPhotos] });
    return photo;
  }

  async getBodyPhotoUrl(userId: string, storagePath: string): Promise<string | null> {
    if (!storagePath.startsWith(`${userId}/`)) {
      return null; // Protezione ownership percorso
    }
    const found = await getPrivateMediaBlob(userId, storagePath);
    if (!found) return null;
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(found.blob);
    }
    return null;
  }

  async deleteBodyPhoto(userId: string, photoId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.bodyPhotos.find((p) => p.id === photoId && p.user_id === userId);
    if (existing) {
      await deletePrivateMediaBlob(userId, existing.storage_path);
    }
    await this.save(userId, {
      ...ds,
      bodyPhotos: ds.bodyPhotos.filter((p) => p.id !== photoId),
    });
  }

  // ===========================================================================
  // M3: GIORNATA (MODELLI, ATTIVITÀ, PRIORITÀ E RIORDINO)
  // ===========================================================================

  async upsertDayTemplate(userId: string, input: UpsertDayTemplateInput): Promise<DayTemplate> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const existing = input.id
      ? ds.dayTemplates.find((t) => t.id === input.id && t.user_id === userId)
      : undefined;

    if (existing) {
      const updated: DayTemplate = {
        ...existing,
        name: input.name.trim(),
        template_kind: input.template_kind,
        blocks_json: input.blocks_json,
        notes: input.notes ?? null,
        revision: existing.revision + 1,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        dayTemplates: ds.dayTemplates.map((t) => (t.id === existing.id ? updated : t)),
      });
      return updated;
    }

    const created: DayTemplate = {
      id: input.id ?? generateUuid(),
      user_id: userId,
      name: input.name.trim(),
      template_kind: input.template_kind,
      blocks_json: input.blocks_json,
      notes: input.notes ?? null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, dayTemplates: [...ds.dayTemplates, created] });
    return created;
  }

  async deleteDayTemplate(userId: string, templateId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      dayTemplates: ds.dayTemplates.filter((t) => t.id !== templateId),
    });
  }

  async applyDayTemplate(
    userId: string,
    dateIso: string,
    blocks: DayTemplateBlock[],
  ): Promise<DayActivity[]> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const tempToRealId = new Map<string, string>();
    for (const b of blocks) {
      tempToRealId.set(b.temp_id, generateUuid());
    }

    const baseOrder = ds.dayActivities.filter((a) => a.activity_date === dateIso).length;
    const created: DayActivity[] = blocks.map((b, idx) => ({
      id: tempToRealId.get(b.temp_id)!,
      user_id: userId,
      activity_date: dateIso,
      title: b.title,
      category: b.category,
      time_bucket: b.time_bucket,
      start_time: b.start_time,
      duration_minutes: b.duration_minutes,
      is_fixed: b.is_fixed,
      parent_activity_id: b.parent_temp_id ? (tempToRealId.get(b.parent_temp_id) ?? null) : null,
      is_priority: false,
      priority_rank: null,
      status: 'todo',
      completed_at: null,
      sort_order: baseOrder + idx,
      recurrence_rule: null,
      notes: b.notes ?? null,
      client_mutation_id: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    }));

    await this.save(userId, { ...ds, dayActivities: [...ds.dayActivities, ...created] });
    return created;
  }

  async upsertDayActivity(userId: string, input: UpsertDayActivityInput): Promise<DayActivity> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const existing = input.id
      ? ds.dayActivities.find((a) => a.id === input.id && a.user_id === userId)
      : undefined;

    const targetDate = input.activity_date;
    const wantPriority = input.is_priority ?? existing?.is_priority ?? false;
    if (wantPriority) {
      const otherPriorities = ds.dayActivities.filter(
        (a) => a.activity_date === targetDate && a.is_priority && a.id !== existing?.id,
      );
      if (otherPriorities.length >= MAX_DAILY_PRIORITIES) {
        throw new Error(
          `Puoi avere al massimo ${MAX_DAILY_PRIORITIES} priorità per questa giornata. Sostituiscine una prima di aggiungerla.`,
        );
      }
    }

    if (existing) {
      const updated: DayActivity = {
        ...existing,
        activity_date: input.activity_date,
        title: input.title.trim(),
        category: input.category,
        time_bucket: input.time_bucket,
        start_time: input.start_time !== undefined ? input.start_time : existing.start_time,
        duration_minutes:
          input.duration_minutes !== undefined ? input.duration_minutes : existing.duration_minutes,
        is_fixed: input.is_fixed !== undefined ? input.is_fixed : existing.is_fixed,
        parent_activity_id:
          input.parent_activity_id !== undefined
            ? input.parent_activity_id
            : existing.parent_activity_id,
        is_priority: wantPriority,
        priority_rank: wantPriority ? (input.priority_rank ?? existing.priority_rank ?? 1) : null,
        status: input.status ?? existing.status,
        completed_at:
          input.status === 'done'
            ? (input.completed_at ?? existing.completed_at ?? now)
            : input.status
              ? null
              : existing.completed_at,
        sort_order: input.sort_order !== undefined ? input.sort_order : existing.sort_order,
        recurrence_rule:
          input.recurrence_rule !== undefined ? input.recurrence_rule : existing.recurrence_rule,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        revision: existing.revision + 1,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        dayActivities: ds.dayActivities.map((a) => (a.id === existing.id ? updated : a)),
      });
      return updated;
    }

    const sameBucket = ds.dayActivities.filter(
      (a) => a.activity_date === input.activity_date && a.time_bucket === input.time_bucket,
    );
    const created: DayActivity = {
      id: input.id ?? generateUuid(),
      user_id: userId,
      activity_date: input.activity_date,
      title: input.title.trim(),
      category: input.category || 'Personale',
      time_bucket: input.time_bucket,
      start_time: input.start_time ?? null,
      duration_minutes: input.duration_minutes ?? null,
      is_fixed: input.is_fixed ?? false,
      parent_activity_id: input.parent_activity_id ?? null,
      is_priority: wantPriority,
      priority_rank: wantPriority ? (input.priority_rank ?? 1) : null,
      status: input.status ?? 'todo',
      completed_at: input.status === 'done' ? now : null,
      sort_order: input.sort_order ?? sameBucket.length,
      recurrence_rule: input.recurrence_rule ?? null,
      notes: input.notes ?? null,
      client_mutation_id: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    await this.save(userId, { ...ds, dayActivities: [...ds.dayActivities, created] });
    return created;
  }

  async deleteDayActivity(userId: string, activityId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    await this.save(userId, {
      ...ds,
      dayActivities: ds.dayActivities
        .filter((a) => a.id !== activityId)
        .map((a) =>
          a.parent_activity_id === activityId ? { ...a, parent_activity_id: null } : a,
        ),
    });
  }

  async setDayActivityPriority(
    userId: string,
    activityId: string,
    isPriority: boolean,
    replaceActivityId: string | null = null,
  ): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const target = ds.dayActivities.find((a) => a.id === activityId && a.user_id === userId);
    if (!target) throw new Error('Attività non trovata.');
    const now = new Date().toISOString();

    let next = ds.dayActivities.map((a) =>
      replaceActivityId && a.id === replaceActivityId
        ? { ...a, is_priority: false, priority_rank: null, revision: a.revision + 1, updated_at: now }
        : a,
    );

    if (isPriority) {
      const currentPriorities = next.filter(
        (a) => a.activity_date === target.activity_date && a.is_priority && a.id !== activityId,
      );
      if (currentPriorities.length >= MAX_DAILY_PRIORITIES) {
        throw new Error(
          `Limite massimo di ${MAX_DAILY_PRIORITIES} priorità raggiunto per questa giornata. Scegli quale priorità sostituire.`,
        );
      }
      next = next.map((a) =>
        a.id === activityId
          ? {
              ...a,
              is_priority: true,
              priority_rank: currentPriorities.length + 1,
              revision: a.revision + 1,
              updated_at: now,
            }
          : a,
      );
    } else {
      next = next.map((a) =>
        a.id === activityId
          ? { ...a, is_priority: false, priority_rank: null, revision: a.revision + 1, updated_at: now }
          : a,
      );
    }

    await this.save(userId, { ...ds, dayActivities: next });
  }

  async reorderDayActivities(
    userId: string,
    updates: Array<{ id: string; sort_order: number }>,
  ): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const byId = new Map(updates.map((u) => [u.id, u.sort_order]));
    const now = new Date().toISOString();
    await this.save(userId, {
      ...ds,
      dayActivities: ds.dayActivities.map((a) =>
        byId.has(a.id)
          ? { ...a, sort_order: byId.get(a.id)!, revision: a.revision + 1, updated_at: now }
          : a,
      ),
    });
  }

  // ===========================================================================
  // M4: ARCHIVIO DOCUMENTI AVANZATO, FOTO RICETTE/PASTI E AI OPZIONALE
  // ===========================================================================

  async archiveDocument(userId: string, input: ArchiveDocumentInput): Promise<DocumentRecord> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const id = generateUuid();
    let storagePath: string | null = null;

    if (input.file_blob) {
      const safeName = input.file_name.replace(/[^a-zA-Z0-9._-]/g, '_');
      storagePath = `${userId}/docs/${id}-${safeName}`;
      await putPrivateMediaBlob(userId, storagePath, input.file_blob, input.mime_type);
    }

    const doc: DocumentRecord = {
      id,
      user_id: userId,
      file_name: input.file_name,
      mime_type: input.mime_type,
      size_bytes: input.size_bytes,
      sha256_hex: input.sha256_hex,
      storage_path: storagePath,
      status: input.status,
      destination: input.destination,
      parser_version: input.parser_version,
      metadata_json: input.metadata_json,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    await this.save(userId, { ...ds, documents: [doc, ...ds.documents] });
    return doc;
  }

  async updateDocumentMetadata(
    userId: string,
    documentId: string,
    patch: { status?: DocumentRecord['status']; metadata_json?: Record<string, unknown> },
  ): Promise<DocumentRecord> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.documents.find((d) => d.id === documentId && d.user_id === userId);
    if (!existing) throw new Error('Documento non trovato.');
    const updated: DocumentRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      metadata_json: patch.metadata_json
        ? { ...existing.metadata_json, ...patch.metadata_json }
        : existing.metadata_json,
      revision: existing.revision + 1,
      updated_at: new Date().toISOString(),
    };
    await this.save(userId, {
      ...ds,
      documents: ds.documents.map((d) => (d.id === documentId ? updated : d)),
    });
    return updated;
  }

  async getDocumentDownloadUrl(userId: string, storagePath: string): Promise<string | null> {
    return this.getPrivateMediaUrl(userId, storagePath);
  }

  async uploadRecipePhoto(
    userId: string,
    recipeId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const ds = await this.ensureDataset(userId);
    const rec = ds.recipes.find((r) => r.id === recipeId && r.user_id === userId);
    if (!rec) throw new Error('Ricetta non trovata.');
    const ext = fileName.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${userId}/recipes/${recipeId}-${Date.now()}.${ext}`;
    if (rec.image_storage_path) {
      await deletePrivateMediaBlob(userId, rec.image_storage_path);
    }
    await putPrivateMediaBlob(userId, path, file, mimeType);
    const now = new Date().toISOString();
    await this.save(userId, {
      ...ds,
      recipes: ds.recipes.map((r) =>
        r.id === recipeId
          ? { ...r, image_storage_path: path, revision: r.revision + 1, updated_at: now }
          : r,
      ),
    });
    return path;
  }

  async removeRecipePhoto(userId: string, recipeId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const rec = ds.recipes.find((r) => r.id === recipeId && r.user_id === userId);
    if (rec?.image_storage_path) {
      await deletePrivateMediaBlob(userId, rec.image_storage_path);
    }
    await this.save(userId, {
      ...ds,
      recipes: ds.recipes.map((r) =>
        r.id === recipeId
          ? { ...r, image_storage_path: null, revision: r.revision + 1, updated_at: new Date().toISOString() }
          : r,
      ),
    });
  }

  async uploadMealLogPhoto(
    userId: string,
    mealLogId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const ds = await this.ensureDataset(userId);
    const log = ds.mealLogs.find((l) => l.id === mealLogId && l.user_id === userId);
    if (!log) throw new Error('Registrazione pasto non trovata.');
    const ext = fileName.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${userId}/meals/${mealLogId}-${Date.now()}.${ext}`;
    if (log.photo_storage_path) {
      await deletePrivateMediaBlob(userId, log.photo_storage_path);
    }
    await putPrivateMediaBlob(userId, path, file, mimeType);
    await this.save(userId, {
      ...ds,
      mealLogs: ds.mealLogs.map((l) =>
        l.id === mealLogId ? { ...l, photo_storage_path: path, revision: l.revision + 1 } : l,
      ),
    });
    return path;
  }

  async removeMealLogPhoto(userId: string, mealLogId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const log = ds.mealLogs.find((l) => l.id === mealLogId && l.user_id === userId);
    if (log?.photo_storage_path) {
      await deletePrivateMediaBlob(userId, log.photo_storage_path);
    }
    await this.save(userId, {
      ...ds,
      mealLogs: ds.mealLogs.map((l) =>
        l.id === mealLogId ? { ...l, photo_storage_path: null, revision: l.revision + 1 } : l,
      ),
    });
  }

  async getPrivateMediaUrl(userId: string, storagePath: string): Promise<string | null> {
    return this.getBodyPhotoUrl(userId, storagePath);
  }

  async requestAiReceiptExtraction(
    _userId: string,
    _documentId: string,
  ): Promise<AiReceiptExtractionResult> {
    // In sandbox locale l'AI backend non è configurata (F02: nessuna estrazione finta!)
    return {
      ai_enabled: false,
      error:
        'AI opzionale disattivata in modalità locale. Puoi verificare e registrare manualmente le righe dello scontrino guardando la foto caricata.',
    };
  }

  async requestAiMealPlanExtraction(
    _userId: string,
    _input: AiMealPlanExtractionInput,
  ): Promise<AiMealPlanExtractionResult> {
    return {
      ai_enabled: false,
      error:
        'Analisi AI Gemini attiva solo con account cloud e secrets AI configurati su Supabase. In modalità locale Ritmo usa comunque il parser adattivo con alternative e chiarimenti modificabili.',
    };
  }

  async requestAiWorkoutExtraction(
    _userId: string,
    input: AiWorkoutExtractionInput,
  ): Promise<AiWorkoutExtractionResult> {
    return {
      ai_enabled: false,
      error: input.sourceUrl
        ? 'Il recupero diretto di link esterni (es. Hevy) e l’analisi foto AI richiedono il backend Supabase collegato. Puoi incollare qui sotto il testo della scheda oppure compilare l’anteprima modificabile.'
        : 'Analisi foto/AI disattivata in modalità locale. Puoi comunque incollare il testo della scheda o aggiungerla dall’anteprima modificabile.',
    };
  }

  // ===========================================================================
  // M4: SOCIALE (S01–S07) — ISOLATO E CONTROLLATO CON LE STESSE REGOLE SERVER RLS
  // ===========================================================================

  async upsertSocialProfile(
    userId: string,
    input: { username: string; display_name: string },
  ): Promise<SocialProfile> {
    const check = validateUsername(input.username);
    if (!check.valid) throw new Error(check.error);

    const hub = await readLocalSocialHub();
    const conflict = hub.socialProfiles.find(
      (p) => p.normalized_username === check.normalized && p.user_id !== userId,
    );
    if (conflict) {
      throw new Error(`Lo username @${check.normalized} è già occupato.`);
    }

    const now = new Date().toISOString();
    const existing = hub.socialProfiles.find((p) => p.user_id === userId);
    const saved: SocialProfile = existing
      ? {
          ...existing,
          username: check.normalized,
          normalized_username: check.normalized,
          display_name: input.display_name.trim() || check.normalized,
          revision: existing.revision + 1,
          updated_at: now,
        }
      : {
          user_id: userId,
          username: check.normalized,
          normalized_username: check.normalized,
          display_name: input.display_name.trim() || check.normalized,
          avatar_storage_path: null,
          friend_code: generateFriendCode(),
          friend_code_rotated_at: now,
          revision: 1,
          created_at: now,
          updated_at: now,
        };

    const nextProfiles = existing
      ? hub.socialProfiles.map((p) => (p.user_id === userId ? saved : p))
      : [...hub.socialProfiles, saved];

    // Crea sempre le 5 preferenze spente di default se assenti (S01)
    const hasPrefs = hub.sharingPreferences.some((sp) => sp.user_id === userId);
    const nextPrefs = hasPrefs
      ? hub.sharingPreferences
      : [...hub.sharingPreferences, createDefaultSharingPreferences(userId)];

    await writeLocalSocialHub({
      ...hub,
      socialProfiles: nextProfiles,
      sharingPreferences: nextPrefs,
    });
    return saved;
  }

  async rotateFriendCode(userId: string): Promise<SocialProfile> {
    const hub = await readLocalSocialHub();
    const existing = hub.socialProfiles.find((p) => p.user_id === userId);
    if (!existing) throw new Error('Configura prima il tuo username sociale.');
    const now = new Date().toISOString();
    const updated: SocialProfile = {
      ...existing,
      friend_code: generateFriendCode(),
      friend_code_rotated_at: now,
      revision: existing.revision + 1,
      updated_at: now,
    };
    await writeLocalSocialHub({
      ...hub,
      socialProfiles: hub.socialProfiles.map((p) => (p.user_id === userId ? updated : p)),
    });
    return updated;
  }

  async updateSharingPreferences(
    userId: string,
    patch: Partial<
      Pick<
        SharingPreferences,
        | 'share_workouts_pr'
        | 'share_recipes_photos'
        | 'share_consistency'
        | 'share_weight_trend'
        | 'share_weekly_plan'
      >
    >,
  ): Promise<SharingPreferences> {
    const hub = await readLocalSocialHub();
    const existing =
      hub.sharingPreferences.find((sp) => sp.user_id === userId) ??
      createDefaultSharingPreferences(userId);
    const updated: SharingPreferences = {
      ...existing,
      ...patch,
      revision: existing.revision + 1,
      updated_at: new Date().toISOString(),
    };
    const exists = hub.sharingPreferences.some((sp) => sp.user_id === userId);
    await writeLocalSocialHub({
      ...hub,
      sharingPreferences: exists
        ? hub.sharingPreferences.map((sp) => (sp.user_id === userId ? updated : sp))
        : [...hub.sharingPreferences, updated],
    });
    return updated;
  }

  async searchSocialProfiles(userId: string, query: string): Promise<SocialSearchResult[]> {
    const q = query.trim().toLowerCase().replace(/^@/, '');
    if (!q) return [];
    const hub = await readLocalSocialHub();
    return hub.socialProfiles
      .filter((sp) => {
        if (sp.user_id === userId) return false;
        const blocked = hub.blocks.some(
          (b) =>
            (b.blocker_id === userId && b.blocked_id === sp.user_id) ||
            (b.blocker_id === sp.user_id && b.blocked_id === userId),
        );
        if (blocked) return false;
        return (
          sp.normalized_username.includes(q) || sp.display_name.toLowerCase().includes(q)
        );
      })
      .slice(0, 15)
      .map((sp) => ({
        user_id: sp.user_id,
        username: sp.username,
        display_name: sp.display_name,
      }));
  }

  async sendFriendRequestByUserId(userId: string, recipientUserId: string): Promise<FriendRequest> {
    if (recipientUserId === userId) throw new Error('Non puoi inviare una richiesta a te stesso.');
    const hub = await readLocalSocialHub();
    const blocked = hub.blocks.some(
      (b) =>
        (b.blocker_id === userId && b.blocked_id === recipientUserId) ||
        (b.blocker_id === recipientUserId && b.blocked_id === userId),
    );
    if (blocked) throw new Error('Impossibile inviare la richiesta a questo utente.');

    const [low, high] =
      userId < recipientUserId ? [userId, recipientUserId] : [recipientUserId, userId];
    if (hub.friendships.some((f) => f.user_low_id === low && f.user_high_id === high)) {
      throw new Error('Siete già amici.');
    }
    const existingPending = hub.friendRequests.find(
      (r) =>
        r.status === 'pending' &&
        ((r.requester_id === userId && r.recipient_id === recipientUserId) ||
          (r.requester_id === recipientUserId && r.recipient_id === userId)),
    );
    if (existingPending) return existingPending;

    const now = new Date().toISOString();
    const req: FriendRequest = {
      id: generateUuid(),
      requester_id: userId,
      recipient_id: recipientUserId,
      status: 'pending',
      via_code: null,
      created_at: now,
      updated_at: now,
    };
    await writeLocalSocialHub({ ...hub, friendRequests: [...hub.friendRequests, req] });
    return req;
  }

  async sendFriendRequestByCode(userId: string, friendCode: string): Promise<FriendRequest> {
    const code = friendCode.trim().toUpperCase();
    const hub = await readLocalSocialHub();
    const target = hub.socialProfiles.find((p) => p.friend_code.toUpperCase() === code);
    if (!target) throw new Error('Codice amico non trovato.');
    if (target.user_id === userId) throw new Error('Non puoi usare il tuo stesso codice amico.');
    const req = await this.sendFriendRequestByUserId(userId, target.user_id);
    // Aggiorna tracciamento via_code
    const freshHub = await readLocalSocialHub();
    const updatedReq = { ...req, via_code: code };
    await writeLocalSocialHub({
      ...freshHub,
      friendRequests: freshHub.friendRequests.map((r) => (r.id === req.id ? updatedReq : r)),
    });
    return updatedReq;
  }

  async respondFriendRequest(
    userId: string,
    requestId: string,
    action: 'accept' | 'reject' | 'cancel',
  ): Promise<void> {
    const hub = await readLocalSocialHub();
    const req = hub.friendRequests.find((r) => r.id === requestId);
    if (!req || req.status !== 'pending') return;

    const now = new Date().toISOString();
    if (action === 'accept') {
      if (req.recipient_id !== userId) throw new Error('Solo il destinatario può accettare.');
      const [low, high] =
        req.requester_id < req.recipient_id
          ? [req.requester_id, req.recipient_id]
          : [req.recipient_id, req.requester_id];
      const already = hub.friendships.some((f) => f.user_low_id === low && f.user_high_id === high);
      const nextFriendships = already
        ? hub.friendships
        : [
            ...hub.friendships,
            {
              id: generateUuid(),
              user_low_id: low,
              user_high_id: high,
              created_by: userId,
              created_at: now,
            },
          ];
      await writeLocalSocialHub({
        ...hub,
        friendRequests: hub.friendRequests.map((r) =>
          r.id === requestId ? { ...r, status: 'accepted', updated_at: now } : r,
        ),
        friendships: nextFriendships,
      });
    } else if (action === 'reject') {
      if (req.recipient_id !== userId) throw new Error('Solo il destinatario può rifiutare.');
      await writeLocalSocialHub({
        ...hub,
        friendRequests: hub.friendRequests.map((r) =>
          r.id === requestId ? { ...r, status: 'rejected', updated_at: now } : r,
        ),
      });
    } else {
      if (req.requester_id !== userId) throw new Error('Solo il mittente può annullare.');
      await writeLocalSocialHub({
        ...hub,
        friendRequests: hub.friendRequests.map((r) =>
          r.id === requestId ? { ...r, status: 'cancelled', updated_at: now } : r,
        ),
      });
    }
  }

  async removeFriendship(userId: string, otherUserId: string): Promise<void> {
    const hub = await readLocalSocialHub();
    const [low, high] = userId < otherUserId ? [userId, otherUserId] : [otherUserId, userId];
    await writeLocalSocialHub({
      ...hub,
      friendships: hub.friendships.filter((f) => !(f.user_low_id === low && f.user_high_id === high)),
    });
  }

  async blockUser(userId: string, blockedUserId: string): Promise<void> {
    if (blockedUserId === userId) throw new Error('Non puoi bloccare te stesso.');
    const hub = await readLocalSocialHub();
    const [low, high] =
      userId < blockedUserId ? [userId, blockedUserId] : [blockedUserId, userId];
    const now = new Date().toISOString();
    const alreadyBlocked = hub.blocks.some(
      (b) => b.blocker_id === userId && b.blocked_id === blockedUserId,
    );
    await writeLocalSocialHub({
      ...hub,
      friendships: hub.friendships.filter((f) => !(f.user_low_id === low && f.user_high_id === high)),
      friendRequests: hub.friendRequests.map((r) =>
        r.status === 'pending' &&
        ((r.requester_id === userId && r.recipient_id === blockedUserId) ||
          (r.requester_id === blockedUserId && r.recipient_id === userId))
          ? { ...r, status: 'cancelled', updated_at: now }
          : r,
      ),
      blocks: alreadyBlocked
        ? hub.blocks
        : [
            ...hub.blocks,
            { id: generateUuid(), blocker_id: userId, blocked_id: blockedUserId, created_at: now },
          ],
    });
  }

  async unblockUser(userId: string, blockedUserId: string): Promise<void> {
    const hub = await readLocalSocialHub();
    await writeLocalSocialHub({
      ...hub,
      blocks: hub.blocks.filter(
        (b) => !(b.blocker_id === userId && b.blocked_id === blockedUserId),
      ),
    });
  }

  async publishSharedItem(userId: string, input: PublishSharedItemInput): Promise<SharedItem> {
    const hub = await readLocalSocialHub();
    const prefs = hub.sharingPreferences.find((sp) => sp.user_id === userId);
    if (!isCategoryEnabledInPrefs(prefs, input.category)) {
      throw new Error(
        'Attiva prima l’interruttore di questa categoria nelle preferenze di condivisione.',
      );
    }
    const now = new Date().toISOString();
    const itemId = generateUuid();
    const item: SharedItem = {
      id: itemId,
      owner_id: userId,
      category: input.category,
      title: input.title.trim(),
      summary_text: input.summary_text.trim(),
      payload_json: input.payload_json,
      revoked_at: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    const nextRecipes: SharedRecipeItem[] = [...hub.sharedRecipeItems];
    if (input.category === 'recipes_photos' && input.recipe_snapshot) {
      nextRecipes.push({
        id: generateUuid(),
        shared_item_id: itemId,
        owner_id: userId,
        ...input.recipe_snapshot,
        created_at: now,
      });
    }

    await writeLocalSocialHub({
      ...hub,
      sharedItems: [item, ...hub.sharedItems],
      sharedRecipeItems: nextRecipes,
    });
    return item;
  }

  async revokeSharedItem(userId: string, sharedItemId: string): Promise<void> {
    const hub = await readLocalSocialHub();
    const now = new Date().toISOString();
    await writeLocalSocialHub({
      ...hub,
      sharedItems: hub.sharedItems.map((si) =>
        si.id === sharedItemId && si.owner_id === userId
          ? { ...si, revoked_at: now, revision: si.revision + 1, updated_at: now }
          : si,
      ),
    });
  }

  async toggleReaction(userId: string, sharedItemId: string): Promise<{ active: boolean }> {
    const hub = await readLocalSocialHub();
    const item = hub.sharedItems.find((i) => i.id === sharedItemId);
    if (
      !item ||
      !canUserReadSharedItem({
        viewerUserId: userId,
        item,
        ownerPrefs: hub.sharingPreferences.find((p) => p.user_id === item.owner_id),
        friendships: hub.friendships,
        blocks: hub.blocks,
      })
    ) {
      throw new Error('Contenuto non accessibile o permesso revocato.');
    }

    const existing = hub.reactions.find(
      (r) => r.shared_item_id === sharedItemId && r.user_id === userId,
    );
    if (existing) {
      await writeLocalSocialHub({
        ...hub,
        reactions: hub.reactions.filter((r) => r.id !== existing.id),
      });
      return { active: false };
    }

    const created: Reaction = {
      id: generateUuid(),
      shared_item_id: sharedItemId,
      user_id: userId,
      reaction_type: 'applause',
      created_at: new Date().toISOString(),
    };
    await writeLocalSocialHub({ ...hub, reactions: [...hub.reactions, created] });
    return { active: true };
  }

  async addComment(userId: string, sharedItemId: string, body: string): Promise<Comment> {
    const check = validateCommentBody(body);
    if (!check.valid) throw new Error(check.error);

    const hub = await readLocalSocialHub();
    const item = hub.sharedItems.find((i) => i.id === sharedItemId);
    if (
      !item ||
      !canUserReadSharedItem({
        viewerUserId: userId,
        item,
        ownerPrefs: hub.sharingPreferences.find((p) => p.user_id === item.owner_id),
        friendships: hub.friendships,
        blocks: hub.blocks,
      })
    ) {
      throw new Error('Non puoi commentare questo contenuto (permesso revocato o bloccato).');
    }

    const now = new Date().toISOString();
    const comment: Comment = {
      id: generateUuid(),
      shared_item_id: sharedItemId,
      author_id: userId,
      body: check.text,
      created_at: now,
      updated_at: now,
    };
    await writeLocalSocialHub({ ...hub, comments: [...hub.comments, comment] });
    return comment;
  }

  async updateComment(userId: string, commentId: string, body: string): Promise<Comment> {
    const check = validateCommentBody(body);
    if (!check.valid) throw new Error(check.error);
    const hub = await readLocalSocialHub();
    const existing = hub.comments.find((c) => c.id === commentId && c.author_id === userId);
    if (!existing) throw new Error('Commento non trovato o non modificabile.');
    const updated: Comment = {
      ...existing,
      body: check.text,
      updated_at: new Date().toISOString(),
    };
    await writeLocalSocialHub({
      ...hub,
      comments: hub.comments.map((c) => (c.id === commentId ? updated : c)),
    });
    return updated;
  }

  async deleteComment(userId: string, commentId: string): Promise<void> {
    const hub = await readLocalSocialHub();
    const existing = hub.comments.find((c) => c.id === commentId);
    if (!existing) return;
    const item = hub.sharedItems.find((i) => i.id === existing.shared_item_id);
    if (existing.author_id !== userId && item?.owner_id !== userId) {
      throw new Error('Non autorizzato a eliminare questo commento.');
    }
    await writeLocalSocialHub({
      ...hub,
      comments: hub.comments.filter((c) => c.id !== commentId),
    });
  }

  async copySharedRecipe(
    userId: string,
    sharedItemId: string,
    mutationId: string,
  ): Promise<{
    recipe_id: string;
    ingredients_copied: number;
    new_foods_created: number;
    deduplicated: boolean;
  }> {
    const prev = await readAppliedMutation<{
      recipe_id: string;
      ingredients_copied: number;
      new_foods_created: number;
    }>(userId, mutationId);
    if (prev) return { ...prev, deduplicated: true };

    const hub = await readLocalSocialHub();
    const item = hub.sharedItems.find((i) => i.id === sharedItemId);
    const snap = hub.sharedRecipeItems.find((sri) => sri.shared_item_id === sharedItemId);
    if (
      !item ||
      !snap ||
      !canUserReadSharedItem({
        viewerUserId: userId,
        item,
        ownerPrefs: hub.sharingPreferences.find((p) => p.user_id === item.owner_id),
        friendships: hub.friendships,
        blocks: hub.blocks,
      })
    ) {
      throw new Error('Ricetta condivisa non accessibile o permesso revocato.');
    }

    const ds = await this.ensureDataset(userId);
    const plan = buildSharedRecipeCopyPlan(snap, ds.foods);
    const now = new Date().toISOString();

    const createdFoods: Food[] = plan.newFoodsToCreate.map((ing) => ({
      id: generateUuid(),
      user_id: userId,
      external_source_id: null,
      name: ing.food_name,
      unit: ing.unit,
      kcal_per_100: ing.kcal_per_100,
      protein_g_per_100: ing.protein_g_per_100,
      carbohydrate_g_per_100: ing.carbohydrate_g_per_100,
      fat_g_per_100: ing.fat_g_per_100,
      fibre_g_per_100: ing.fibre_g_per_100,
      package_price_eur: null,
      package_usable_quantity: null,
      edible_factor: null,
      grams_per_piece: null,
      density_g_per_ml: null,
      category: ing.category || 'Altro',
      brand: null,
      store_name: null,
      price_date: null,
      notes: null,
      macro_source: 'Copia ricetta condivisa',
      price_source: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    }));

    const allFoods = [...ds.foods, ...createdFoods];
    const recipeId = generateUuid();
    const newRecipe: Recipe = {
      id: recipeId,
      user_id: userId,
      external_source_id: null,
      name: snap.recipe_title,
      category: snap.recipe_category,
      servings: snap.servings,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: snap.prep_minutes,
      logistics_label: snap.logistics_label,
      requires_fridge: snap.requires_fridge,
      requires_microwave: snap.requires_microwave,
      preparation_notes: snap.preparation_notes
        ? `${snap.preparation_notes}\n(Copiata da ricetta condivisa)`
        : 'Copiata da ricetta condivisa',
      image_storage_path: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };

    const newIngredients: RecipeIngredient[] = snap.ingredients_json.map((ing, idx) => {
      const food = allFoods.find(
        (f) =>
          f.name.trim().toLowerCase() === ing.food_name.trim().toLowerCase() &&
          f.unit === ing.unit,
      )!;
      return {
        id: generateUuid(),
        user_id: userId,
        recipe_id: recipeId,
        food_id: food.id,
        quantity: ing.quantity,
        unit: ing.unit,
        prep_state: ing.prep_state,
        sort_order: idx,
        revision: 1,
      };
    });

    await this.save(userId, {
      ...ds,
      foods: allFoods,
      recipes: [...ds.recipes, newRecipe],
      recipeIngredients: [...ds.recipeIngredients, ...newIngredients],
    });

    const result = {
      recipe_id: recipeId,
      ingredients_copied: newIngredients.length,
      new_foods_created: createdFoods.length,
    };
    await recordAppliedMutation(userId, mutationId, 'copy_shared_recipe', result);
    return { ...result, deduplicated: false };
  }

  // ===========================================================================
  // M5: REVISIONI CONFLITTI (O04), PUSH PER DISPOSITIVO (N02–N04),
  //     RIPRISTINO BACKUP (E02–E03) E CANCELLAZIONE DATI/ACCOUNT (E04)
  // ===========================================================================

  async checkPurchaseRevision(
    userId: string,
    purchaseId: string,
    expectedRevision: number | null,
  ): Promise<RevisionCheckResult> {
    const ds = await this.ensureDataset(userId);
    const existing = ds.purchases.find((p) => p.id === purchaseId && p.user_id === userId);
    if (!existing) {
      return { exists: false, conflict: true, reason: 'deleted_on_server' };
    }
    if (expectedRevision !== null && existing.revision !== expectedRevision) {
      return {
        exists: true,
        conflict: true,
        reason: 'revision_mismatch',
        server_revision: existing.revision,
        server_purchase: {
          id: existing.id,
          purchase_date: existing.purchase_date,
          store_name_snapshot: existing.store_name_snapshot,
          total_eur: existing.total_eur,
          notes: existing.notes,
          revision: existing.revision,
          updated_at: existing.updated_at,
        },
      };
    }
    return { exists: true, conflict: false, server_revision: existing.revision };
  }

  async upsertPushSubscription(
    userId: string,
    input: {
      endpoint: string;
      p256dh: string;
      auth: string;
      device_label: string;
      platform: PushSubscriptionRecord['platform'];
      user_agent: string | null;
    },
  ): Promise<PushSubscriptionRecord> {
    const ds = await this.ensureDataset(userId);
    const now = new Date().toISOString();
    const list = ds.pushSubscriptions ?? [];
    const existing = list.find((s) => s.endpoint === input.endpoint);
    if (existing) {
      const updated: PushSubscriptionRecord = {
        ...existing,
        p256dh: input.p256dh,
        auth: input.auth,
        device_label: input.device_label,
        platform: input.platform,
        user_agent: input.user_agent,
        is_active: true,
        failure_count: 0,
        last_error: null,
        updated_at: now,
      };
      await this.save(userId, {
        ...ds,
        pushSubscriptions: list.map((s) => (s.id === existing.id ? updated : s)),
      });
      return updated;
    }
    const created: PushSubscriptionRecord = {
      id: generateUuid(),
      user_id: userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      device_label: input.device_label || 'Dispositivo',
      platform: input.platform,
      user_agent: input.user_agent,
      is_active: true,
      failure_count: 0,
      last_error: null,
      last_sent_at: null,
      created_at: now,
      updated_at: now,
    };
    await this.save(userId, { ...ds, pushSubscriptions: [created, ...list] });
    return created;
  }

  async deletePushSubscription(userId: string, subscriptionId: string): Promise<void> {
    const ds = await this.ensureDataset(userId);
    const list = ds.pushSubscriptions ?? [];
    await this.save(userId, {
      ...ds,
      pushSubscriptions: list.filter((s) => s.id !== subscriptionId),
    });
  }

  async sendTestPushNotification(): Promise<{
    ok: boolean;
    sent: number;
    failed: number;
    message: string;
  }> {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      message:
        'Invio Web Push reale non disponibile in modalità locale: richiede Supabase cloud + Edge Function ritmo-push-dispatch e chiavi VAPID configurate.',
    };
  }

  async restoreFromBackup(
    userId: string,
    backup: RitmoBackupFile,
    mode: 'merge' | 'replace',
  ): Promise<{ addedSummary: Record<string, number>; mediaRestored: number }> {
    const current = await this.ensureDataset(userId);
    const { nextDataset, addedSummary } = applyBackupToDataset({
      targetUserId: userId,
      currentDataset: current,
      backup,
      mode,
    });

    if (mode === 'replace') {
      // Pulisce eventuali vecchi media privati prima di ripristinare
      const oldMedia = await listPrivateMediaEntries(userId);
      for (const m of oldMedia) {
        await deletePrivateMediaBlob(userId, m.storage_path);
      }
      // Spegne condivisioni sociali anche nel social hub locale (SPEC §13)
      const hub = await readLocalSocialHub();
      await writeLocalSocialHub({
        ...hub,
        sharingPreferences: hub.sharingPreferences.map((p) =>
          p.user_id === userId ? createDefaultSharingPreferences(userId) : p,
        ),
        sharedItems: hub.sharedItems.filter((i) => i.owner_id !== userId),
        sharedRecipeItems: hub.sharedRecipeItems.filter((i) => i.owner_id !== userId),
      });
    }

    let mediaRestored = 0;
    for (const m of backup.media) {
      // Riassegna prefisso ownership storage_path al userId corrente
      const suffix = m.storage_path.includes('/')
        ? m.storage_path.slice(m.storage_path.indexOf('/') + 1)
        : m.storage_path;
      const targetPath = `${userId}/${suffix}`;
      const blob = base64ToBlob(m.base64, m.mime_type);
      await putPrivateMediaBlob(userId, targetPath, blob, m.mime_type);
      mediaRestored += 1;
    }

    // Aggiorna eventuali percorsi storage nel dataset ripristinato per riflettere targetUserId
    const remapPath = (p: string | null | undefined): string | null => {
      if (!p) return null;
      if (p.startsWith(`${userId}/`)) return p;
      const idx = p.indexOf('/');
      return idx >= 0 ? `${userId}/${p.slice(idx + 1)}` : `${userId}/${p}`;
    };

    const reownedMediaDataset: UserDataset = {
      ...nextDataset,
      recipes: nextDataset.recipes.map((r) => ({
        ...r,
        image_storage_path: remapPath(r.image_storage_path),
      })),
      mealLogs: nextDataset.mealLogs.map((ml) => ({
        ...ml,
        photo_storage_path: remapPath(ml.photo_storage_path),
      })),
      bodyPhotos: nextDataset.bodyPhotos.map((bp) => ({
        ...bp,
        storage_path: remapPath(bp.storage_path) ?? bp.storage_path,
      })),
      documents: nextDataset.documents.map((d) => ({
        ...d,
        storage_path: remapPath(d.storage_path),
      })),
    };

    await this.save(userId, reownedMediaDataset);
    return { addedSummary, mediaRestored };
  }

  async purgeUserAppData(
    userId: string,
    confirmationPhrase: string,
  ): Promise<{ purged_app_data: boolean; account_retained: boolean }> {
    if (confirmationPhrase.trim().toUpperCase() !== 'ELIMINA DATI') {
      throw new Error('Frase di conferma non valida. Digita esattamente ELIMINA DATI.');
    }
    const existing = await this.ensureDataset(userId);
    const media = await listPrivateMediaEntries(userId);
    for (const m of media) {
      await deletePrivateMediaBlob(userId, m.storage_path);
    }
    const hub = await readLocalSocialHub();
    await writeLocalSocialHub({
      ...hub,
      socialProfiles: hub.socialProfiles.filter((p) => p.user_id !== userId),
      sharingPreferences: hub.sharingPreferences.filter((p) => p.user_id !== userId),
      friendRequests: hub.friendRequests.filter(
        (r) => r.requester_id !== userId && r.recipient_id !== userId,
      ),
      friendships: hub.friendships.filter(
        (f) => f.user_low_id !== userId && f.user_high_id !== userId,
      ),
      blocks: hub.blocks.filter((b) => b.blocker_id !== userId),
      sharedItems: hub.sharedItems.filter((i) => i.owner_id !== userId),
      sharedRecipeItems: hub.sharedRecipeItems.filter((i) => i.owner_id !== userId),
      reactions: hub.reactions.filter((r) => r.user_id !== userId),
      comments: hub.comments.filter((c) => c.author_id !== userId),
    });

    const fresh = createEmptyUserDataset(userId, existing.profile.display_name);
    fresh.profile.onboarding_completed_at = new Date().toISOString();
    await this.save(userId, fresh);
    return { purged_app_data: true, account_retained: true };
  }

  async deleteUserAccount(
    userId: string,
    input: { confirmationPhrase: string; password?: string },
  ): Promise<{ deleted_account: boolean; storage_files_removed: number; message: string }> {
    if (input.confirmationPhrase.trim().toUpperCase() !== 'ELIMINA ACCOUNT') {
      throw new Error('Frase di conferma non valida. Digita esattamente ELIMINA ACCOUNT.');
    }
    const media = await listPrivateMediaEntries(userId);
    const removedCount = media.length;

    const hub = await readLocalSocialHub();
    await writeLocalSocialHub({
      ...hub,
      socialProfiles: hub.socialProfiles.filter((p) => p.user_id !== userId),
      sharingPreferences: hub.sharingPreferences.filter((p) => p.user_id !== userId),
      friendRequests: hub.friendRequests.filter(
        (r) => r.requester_id !== userId && r.recipient_id !== userId,
      ),
      friendships: hub.friendships.filter(
        (f) => f.user_low_id !== userId && f.user_high_id !== userId,
      ),
      blocks: hub.blocks.filter((b) => b.blocker_id !== userId),
      sharedItems: hub.sharedItems.filter((i) => i.owner_id !== userId),
      sharedRecipeItems: hub.sharedRecipeItems.filter((i) => i.owner_id !== userId),
      reactions: hub.reactions.filter((r) => r.user_id !== userId),
      comments: hub.comments.filter((c) => c.author_id !== userId),
    });

    await clearUserLocalCache(userId);
    return {
      deleted_account: true,
      storage_files_removed: removedCount,
      message: 'Account locale e archivio IndexedDB privato eliminati completamente.',
    };
  }
}
