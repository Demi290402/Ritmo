import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays } from '../domain/dates';
import { DEFAULT_DAY_CATEGORIES } from '../domain/day';
import {
  createDefaultSharingPreferences,
  generateFriendCode,
  validateCommentBody,
  validateUsername,
} from '../domain/social';
import { normalizeExerciseName } from '../domain/workouts';
import type {
  BodyMeasurement,
  BodyPhoto,
  CardioLog,
  CardioSegment,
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
  generateUuid,
  putPrivateMediaBlob,
  readCachedDataset,
  writeCachedDataset,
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

      // Query M2/M3 tolleranti nel caso in cui le migrazioni 0004–0007 non siano ancora state applicate sul DB remoto
      const [
        storesRes,
        purchasesRes,
        purchaseItemsRes,
        pantryRes,
        budgetsRes,
        exercisesRes,
        workoutTemplatesRes,
        workoutTemplateExercisesRes,
        workoutSessionsRes,
        workoutSetsRes,
        cardioLogsRes,
        bodyMeasurementsRes,
        bodyPhotosRes,
        dayTemplatesRes,
        dayActivitiesRes,
      ] = await Promise.all([
        this.client.from('stores').select('*').eq('user_id', userId).order('name'),
        this.client
          .from('purchases')
          .select('*')
          .eq('user_id', userId)
          .order('purchase_date', { ascending: false })
          .order('created_at', { ascending: false }),
        this.client
          .from('purchase_items')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: true }),
        this.client
          .from('pantry_movements')
          .select('*')
          .eq('user_id', userId)
          .order('movement_date', { ascending: true })
          .order('created_at', { ascending: true }),
        this.client
          .from('monthly_budgets')
          .select('*')
          .eq('user_id', userId)
          .order('month_key', { ascending: false }),
        this.client.from('exercises').select('*').eq('user_id', userId).order('name'),
        this.client.from('workout_templates').select('*').eq('user_id', userId).order('name'),
        this.client
          .from('workout_template_exercises')
          .select('*')
          .eq('user_id', userId)
          .order('sort_order'),
        this.client
          .from('workout_sessions')
          .select('*')
          .eq('user_id', userId)
          .order('session_date', { ascending: false })
          .order('started_at', { ascending: false }),
        this.client
          .from('workout_sets')
          .select('*')
          .eq('user_id', userId)
          .order('exercise_order')
          .order('set_number'),
        this.client
          .from('cardio_logs')
          .select('*')
          .eq('user_id', userId)
          .order('log_date', { ascending: false }),
        this.client
          .from('body_measurements')
          .select('*')
          .eq('user_id', userId)
          .order('measure_date', { ascending: false })
          .order('measured_at', { ascending: false }),
        this.client
          .from('body_photos')
          .select('*')
          .eq('user_id', userId)
          .order('photo_date', { ascending: false }),
        this.client.from('day_templates').select('*').eq('user_id', userId).order('name'),
        this.client
          .from('day_activities')
          .select('*')
          .eq('user_id', userId)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true }),
      ]);

      // Query M4 tolleranti nel caso in cui le migrazioni 0008/0009 non siano ancora state applicate sul DB remoto
      const [
        socialProfilesRes,
        sharingPrefsRes,
        friendReqsRes,
        friendshipsRes,
        blocksRes,
        sharedItemsRes,
        sharedRecipeItemsRes,
        reactionsRes,
        commentsRes,
        pushSubsRes,
      ] = await Promise.all([
        this.client.from('social_profiles').select('*'),
        this.client.from('sharing_preferences').select('*').eq('user_id', userId).maybeSingle(),
        this.client.from('friend_requests').select('*').order('created_at', { ascending: false }),
        this.client.from('friendships').select('*').order('created_at', { ascending: false }),
        this.client.from('blocks').select('*').eq('blocker_id', userId),
        this.client.from('shared_items').select('*').order('created_at', { ascending: false }),
        this.client.from('shared_recipe_items').select('*'),
        this.client.from('reactions').select('*'),
        this.client.from('comments').select('*').order('created_at', { ascending: true }),
        this.client.from('push_subscriptions').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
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

      const tableMissing = (err: { code?: string } | null) =>
        Boolean(err && (err.code === 'PGRST205' || err.code === '42P01'));

      for (const optErr of [
        storesRes.error,
        purchasesRes.error,
        purchaseItemsRes.error,
        pantryRes.error,
        budgetsRes.error,
        exercisesRes.error,
        workoutTemplatesRes.error,
        workoutTemplateExercisesRes.error,
        workoutSessionsRes.error,
        workoutSetsRes.error,
        cardioLogsRes.error,
        bodyMeasurementsRes.error,
        bodyPhotosRes.error,
        dayTemplatesRes.error,
        dayActivitiesRes.error,
      ]) {
        if (optErr && !tableMissing(optErr)) {
          throw optErr;
        }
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
        profile: {
          ...profile,
          reminder_preferences_json:
            profile.reminder_preferences_json ?? { ...DEFAULT_REMINDER_PREFERENCES },
          custom_day_categories_json:
            Array.isArray(profile.custom_day_categories_json) &&
            profile.custom_day_categories_json.length > 0
              ? profile.custom_day_categories_json
              : [...DEFAULT_DAY_CATEGORIES],
        },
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
        stores: (storesRes.data ?? []) as Store[],
        purchases: ((purchasesRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as Purchase),
          total_eur: toNum(r.total_eur),
        })),
        purchaseItems: ((purchaseItemsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as PurchaseItem),
          quantity: toNumOrNull(r.quantity),
          package_count: toNumOrNull(r.package_count),
          package_size: toNumOrNull(r.package_size),
          unit_price_eur: toNumOrNull(r.unit_price_eur),
          line_total_eur: toNum(r.line_total_eur),
        })),
        pantryMovements: ((pantryRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as PantryMovement),
          delta_quantity: toNum(r.delta_quantity),
          unit_cost_eur: toNumOrNull(r.unit_cost_eur),
        })),
        monthlyBudgets: ((budgetsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as MonthlyBudget),
          limit_eur: toNum(r.limit_eur),
          warning_threshold_pct: toNum(r.warning_threshold_pct || 80),
        })),
        exercises: (exercisesRes.data ?? []) as Exercise[],
        workoutTemplates: (workoutTemplatesRes.data ?? []) as WorkoutTemplate[],
        workoutTemplateExercises: (
          (workoutTemplateExercisesRes.data ?? []) as Array<Record<string, unknown>>
        ).map((r) => ({
          ...(r as unknown as WorkoutTemplateExercise),
          initial_load_kg: toNumOrNull(r.initial_load_kg),
        })),
        workoutSessions: (workoutSessionsRes.data ?? []) as WorkoutSession[],
        workoutSets: ((workoutSetsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as WorkoutSet),
          reps: toNumOrNull(r.reps),
          load_kg: toNumOrNull(r.load_kg),
        })),
        cardioLogs: ((cardioLogsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as CardioLog),
          distance_km: toNum(r.distance_km),
          duration_seconds: toNum(r.duration_seconds),
          segments_json: Array.isArray(r.segments_json) ? (r.segments_json as CardioSegment[]) : [],
        })),
        bodyMeasurements: (
          (bodyMeasurementsRes.data ?? []) as Array<Record<string, unknown>>
        ).map((r) => ({
          ...(r as unknown as BodyMeasurement),
          weight_kg: toNumOrNull(r.weight_kg),
          body_fat_pct: toNumOrNull(r.body_fat_pct),
          measured_fat_mass_kg: toNumOrNull(r.measured_fat_mass_kg),
          measured_fat_free_mass_kg: toNumOrNull(r.measured_fat_free_mass_kg),
          skeletal_muscle_mass_kg: toNumOrNull(r.skeletal_muscle_mass_kg),
          bmr_kcal: toNumOrNull(r.bmr_kcal),
          visceral_level: toNumOrNull(r.visceral_level),
          waist_cm: toNumOrNull(r.waist_cm),
          neck_cm: toNumOrNull(r.neck_cm),
          chest_cm: toNumOrNull(r.chest_cm),
          hips_cm: toNumOrNull(r.hips_cm),
          arm_left_relaxed_cm: toNumOrNull(r.arm_left_relaxed_cm),
          arm_right_relaxed_cm: toNumOrNull(r.arm_right_relaxed_cm),
          arm_left_flexed_cm: toNumOrNull(r.arm_left_flexed_cm),
          arm_right_flexed_cm: toNumOrNull(r.arm_right_flexed_cm),
          thigh_left_cm: toNumOrNull(r.thigh_left_cm),
          thigh_right_cm: toNumOrNull(r.thigh_right_cm),
          calf_left_cm: toNumOrNull(r.calf_left_cm),
          calf_right_cm: toNumOrNull(r.calf_right_cm),
        })),
        bodyPhotos: (bodyPhotosRes.data ?? []) as BodyPhoto[],
        dayTemplates: ((dayTemplatesRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
          ...(r as unknown as DayTemplate),
          blocks_json: Array.isArray(r.blocks_json) ? (r.blocks_json as DayTemplateBlock[]) : [],
        })),
        dayActivities: (dayActivitiesRes.data ?? []) as DayActivity[],
        ...(() => {
          const allProfiles = (socialProfilesRes.data ?? []) as SocialProfile[];
          const profByUid = new Map(allProfiles.map((p) => [p.user_id, p]));
          const mySocialProfile = profByUid.get(userId) ?? null;
          const myPrefs =
            (sharingPrefsRes.data as SharingPreferences | null) ??
            createDefaultSharingPreferences(userId);
          const friendRequests: FriendRequest[] = ((friendReqsRes.data ?? []) as FriendRequest[]).map((r) => {
            const otherId = r.requester_id === userId ? r.recipient_id : r.requester_id;
            const other = profByUid.get(otherId);
            return { ...r, other_username: other?.username, other_display_name: other?.display_name };
          });
          const friendships: Friendship[] = ((friendshipsRes.data ?? []) as Friendship[]).map((f) => {
            const fid = f.user_low_id === userId ? f.user_high_id : f.user_low_id;
            const fr = profByUid.get(fid);
            return { ...f, friend_user_id: fid, friend_username: fr?.username, friend_display_name: fr?.display_name };
          });
          const blocks: UserBlock[] = ((blocksRes.data ?? []) as UserBlock[]).map((b) => {
            const bl = profByUid.get(b.blocked_id);
            return { ...b, blocked_username: bl?.username, blocked_display_name: bl?.display_name };
          });
          const sharedItems: SharedItem[] = ((sharedItemsRes.data ?? []) as SharedItem[]).map((si) => {
            const ow = profByUid.get(si.owner_id);
            return { ...si, owner_username: ow?.username, owner_display_name: ow?.display_name };
          });
          const sharedRecipeItems = (sharedRecipeItemsRes.data ?? []) as SharedRecipeItem[];
          const reactions = (reactionsRes.data ?? []) as Reaction[];
          const comments: Comment[] = ((commentsRes.data ?? []) as Comment[]).map((c) => {
            const au = profByUid.get(c.author_id);
            return { ...c, author_username: au?.username, author_display_name: au?.display_name };
          });
          return {
            socialProfile: mySocialProfile,
            sharingPreferences: myPrefs,
            friendRequests,
            friendships,
            blocks,
            sharedItems,
            sharedRecipeItems,
            reactions,
            comments,
          };
        })(),
        pushSubscriptions: !pushSubsRes.error
          ? ((pushSubsRes.data ?? []) as PushSubscriptionRecord[])
          : [],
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
        | 'reminder_preferences_json'
        | 'custom_day_categories_json'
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
        notes: s.notes ?? null,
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
      custom_title?: string | null;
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
            name: 'Piano temporaneo personale',
            start_date: input.plan_date,
            is_active: true,
            notes: 'Piano compilato manualmente in attesa di un piano redatto da un professionista.',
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
        custom_title: input.custom_title?.trim() || null,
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

  // ===========================================================================
  // M2: ACQUISTI DATATI, DISPENSA, NEGOZI, BUDGET E SOSTITUZIONI
  // ===========================================================================

  async recordPurchase(
    userId: string,
    mutationId: string,
    input: RecordPurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[]; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_record_purchase', {
      p_mutation_id: mutationId,
      p_payload: input,
    });
    if (error) throw error;
    const rpcRes = data as { purchase_id: string; deduplicated: boolean };

    const [pRes, itemsRes] = await Promise.all([
      this.client
        .from('purchases')
        .select('*')
        .eq('id', rpcRes.purchase_id)
        .eq('user_id', userId)
        .single(),
      this.client
        .from('purchase_items')
        .select('*')
        .eq('purchase_id', rpcRes.purchase_id)
        .eq('user_id', userId),
    ]);
    if (pRes.error) throw pRes.error;
    if (itemsRes.error) throw itemsRes.error;

    return {
      purchase: { ...(pRes.data as Purchase), total_eur: toNum(pRes.data.total_eur) },
      items: (itemsRes.data ?? []) as PurchaseItem[],
      deduplicated: Boolean(rpcRes.deduplicated),
    };
  }

  async updatePurchase(
    userId: string,
    purchaseId: string,
    input: UpdatePurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[] }> {
    const patch: Record<string, unknown> = {};
    if (input.purchase_date !== undefined) patch.purchase_date = input.purchase_date;
    if (input.store_name !== undefined) {
      const clean = input.store_name.trim();
      patch.store_name_snapshot = clean;
      if (clean) {
        const norm = clean.toLowerCase().replace(/\s+/g, ' ');
        const { data: st } = await this.client
          .from('stores')
          .upsert({ user_id: userId, name: clean, normalized_name: norm }, { onConflict: 'user_id,normalized_name' })
          .select('id')
          .single();
        if (st?.id) patch.store_id = st.id;
      } else {
        patch.store_id = null;
      }
    }
    if (input.purchase_kind !== undefined) patch.purchase_kind = input.purchase_kind;
    if (input.total_eur !== undefined) patch.total_eur = input.total_eur;
    if (input.notes !== undefined) patch.notes = input.notes;

    const { data: updated, error } = await this.client
      .from('purchases')
      .update(patch)
      .eq('id', purchaseId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;

    if (input.items) {
      // Storna movimenti dispensa precedenti per questo acquisto prima di sostituire le righe
      const { data: oldItems } = await this.client
        .from('purchase_items')
        .select('id')
        .eq('purchase_id', purchaseId)
        .eq('user_id', userId);
      const oldIds = (oldItems ?? []).map((i) => i.id as string);
      if (oldIds.length > 0) {
        const { data: oldMovs } = await this.client
          .from('pantry_movements')
          .select('*')
          .eq('user_id', userId)
          .in('purchase_item_id', oldIds)
          .eq('reason', 'purchase');
        if (oldMovs && oldMovs.length > 0) {
          await this.client.from('pantry_movements').insert(
            oldMovs.map((m) => ({
              user_id: userId,
              food_id: m.food_id,
              movement_date: updated.purchase_date,
              delta_quantity: -toNum(m.delta_quantity),
              unit: m.unit,
              reason: 'purchase_reversal',
              unit_cost_eur: toNumOrNull(m.unit_cost_eur),
              notes: 'Rettifica dispensa per modifica acquisto',
            })),
          );
        }
      }

      await this.client
        .from('purchase_items')
        .delete()
        .eq('purchase_id', purchaseId)
        .eq('user_id', userId);

      const { data: insertedItems, error: insErr } = await this.client
        .from('purchase_items')
        .insert(
          input.items.map((it) => ({
            user_id: userId,
            purchase_id: purchaseId,
            food_id: it.food_id,
            food_name_snapshot: it.food_name_snapshot,
            item_category: it.item_category,
            substituted_food_id: it.substituted_food_id ?? null,
            quantity: it.quantity,
            unit: it.unit,
            package_count: it.package_count ?? null,
            package_size: it.package_size ?? null,
            unit_price_eur: it.unit_price_eur ?? null,
            line_total_eur: it.line_total_eur,
            is_promo: Boolean(it.is_promo),
            linked_plan_week_start: it.linked_plan_week_start ?? null,
            notes: it.notes ?? null,
          })),
        )
        .select('*');
      if (insErr) throw insErr;

      const pantryRows = (insertedItems ?? [])
        .map((saved, idx) => {
          const orig = input.items![idx];
          if (
            updated.purchase_kind !== 'grocery' ||
            orig.add_to_pantry === false ||
            !saved.food_id ||
            !saved.quantity ||
            toNum(saved.quantity) <= 0 ||
            !saved.unit
          ) {
            return null;
          }
          const qty = toNum(saved.quantity);
          const lt = toNum(saved.line_total_eur);
          return {
            user_id: userId,
            food_id: saved.food_id,
            movement_date: updated.purchase_date,
            delta_quantity: qty,
            unit: saved.unit,
            reason: 'purchase',
            unit_cost_eur: lt >= 0 ? lt / qty : null,
            purchase_item_id: saved.id,
            notes: `Acquisto modificato (${updated.store_name_snapshot || 'spesa'})`,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (pantryRows.length > 0) {
        await this.client.from('pantry_movements').insert(pantryRows);
      }

      return {
        purchase: { ...(updated as Purchase), total_eur: toNum(updated.total_eur) },
        items: (insertedItems ?? []) as PurchaseItem[],
      };
    }

    const { data: currentItems } = await this.client
      .from('purchase_items')
      .select('*')
      .eq('purchase_id', purchaseId)
      .eq('user_id', userId);
    return {
      purchase: { ...(updated as Purchase), total_eur: toNum(updated.total_eur) },
      items: (currentItems ?? []) as PurchaseItem[],
    };
  }

  async deletePurchase(_userId: string, purchaseId: string): Promise<void> {
    const { error } = await this.client.rpc('ritmo_delete_purchase', {
      p_purchase_id: purchaseId,
    });
    if (error) throw error;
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
    const { data, error } = await this.client.rpc('ritmo_adjust_pantry', {
      p_mutation_id: mutationId,
      p_food_id: input.food_id,
      p_movement_date: input.movement_date,
      p_delta_quantity: input.delta_quantity,
      p_unit: input.unit,
      p_reason: input.reason,
      p_notes: input.notes ?? null,
    });
    if (error) throw error;
    const rpcRes = data as { pantry_movement_id: string; deduplicated: boolean };
    const { data: row, error: fetchErr } = await this.client
      .from('pantry_movements')
      .select('*')
      .eq('id', rpcRes.pantry_movement_id)
      .eq('user_id', userId)
      .single();
    if (fetchErr) throw fetchErr;
    return {
      movement: { ...(row as PantryMovement), delta_quantity: toNum(row.delta_quantity) },
      deduplicated: Boolean(rpcRes.deduplicated),
    };
  }

  async saveMonthlyBudget(userId: string, input: SaveMonthlyBudgetInput): Promise<MonthlyBudget> {
    const { data, error } = await this.client
      .from('monthly_budgets')
      .upsert(
        {
          user_id: userId,
          month_key: input.month_key,
          limit_eur: input.limit_eur,
          warning_threshold_pct: input.warning_threshold_pct,
          include_restaurant_in_total: input.include_restaurant_in_total,
          notes: input.notes ?? null,
        },
        { onConflict: 'user_id,month_key' },
      )
      .select('*')
      .single();
    if (error) throw error;
    return {
      ...(data as MonthlyBudget),
      limit_eur: toNum(data.limit_eur),
      warning_threshold_pct: toNum(data.warning_threshold_pct || 80),
    };
  }

  async applySubstituteToFutureMeals(
    userId: string,
    fromDateIso: string,
    originalFoodId: string,
    substituteFoodId: string,
  ): Promise<{ updatedMealsCount: number }> {
    const [subFoodRes, plannedRes, ingRes] = await Promise.all([
      this.client.from('foods').select('*').eq('id', substituteFoodId).eq('user_id', userId).single(),
      this.client
        .from('planned_meals')
        .select('*')
        .eq('user_id', userId)
        .gte('plan_date', fromDateIso),
      this.client.from('recipe_ingredients').select('*').eq('user_id', userId),
    ]);
    if (subFoodRes.error || !subFoodRes.data) {
      throw new Error('Alimento sostituto non trovato.');
    }
    const subUnit = subFoodRes.data.unit as Unit;
    const allIngs = (ingRes.data ?? []) as RecipeIngredient[];
    let updatedCount = 0;

    for (const pm of (plannedRes.data ?? []) as PlannedMeal[]) {
      const baseIngs = pm.custom_ingredients_json
        ? pm.custom_ingredients_json
        : pm.recipe_id
          ? allIngs
              .filter((ri) => ri.recipe_id === pm.recipe_id)
              .map((ri) => ({ food_id: ri.food_id, quantity: toNum(ri.quantity), unit: ri.unit }))
          : [];
      if (!baseIngs.some((i) => i.food_id === originalFoodId)) continue;

      const replaced = baseIngs.map((i) =>
        i.food_id === originalFoodId
          ? { food_id: substituteFoodId, quantity: i.quantity, unit: subUnit }
          : i,
      );
      const { error: uErr } = await this.client
        .from('planned_meals')
        .update({ custom_ingredients_json: replaced })
        .eq('id', pm.id)
        .eq('user_id', userId);
      if (uErr) throw uErr;
      updatedCount += 1;
    }

    return { updatedMealsCount: updatedCount };
  }

  // ===========================================================================
  // M3: ALLENAMENTO, CORPO E GIORNATA SU SUPABASE POSTGRES + STORAGE PRIVATO
  // ===========================================================================

  async upsertExercise(userId: string, input: UpsertExerciseInput): Promise<Exercise> {
    const norm = normalizeExerciseName(input.name);
    const { data, error } = await this.client
      .from('exercises')
      .upsert(
        {
          ...(input.id ? { id: input.id } : {}),
          user_id: userId,
          name: input.name.trim(),
          normalized_name: norm,
          muscle_group: input.muscle_group.trim() || 'Generale',
          load_type: input.load_type,
          notes: input.notes ?? null,
        },
        { onConflict: 'user_id,normalized_name' },
      )
      .select('*')
      .single();
    if (error) throw error;
    return data as Exercise;
  }

  async upsertWorkoutTemplate(
    userId: string,
    input: UpsertWorkoutTemplateInput,
  ): Promise<{ template: WorkoutTemplate; exercises: WorkoutTemplateExercise[] }> {
    const resolvedExIds: string[] = [];
    for (const item of input.exercises) {
      if (item.exercise_id) {
        resolvedExIds.push(item.exercise_id);
      } else {
        const savedEx = await this.upsertExercise(userId, {
          name: item.exercise_name,
          muscle_group: item.muscle_group || 'Generale',
          load_type: item.load_type,
        });
        resolvedExIds.push(savedEx.id);
      }
    }

    let template: WorkoutTemplate;
    if (input.id) {
      const { data, error } = await this.client
        .from('workout_templates')
        .update({
          name: input.name.trim(),
          weekdays: [...new Set(input.weekdays)].filter((d) => d >= 0 && d <= 6).sort(),
          estimated_minutes: input.estimated_minutes,
          notes: input.notes ?? null,
          is_active: input.is_active ?? true,
        })
        .eq('id', input.id)
        .eq('user_id', userId)
        .select('*')
        .single();
      if (error) throw error;
      template = data as WorkoutTemplate;
      await this.client
        .from('workout_template_exercises')
        .delete()
        .eq('template_id', template.id)
        .eq('user_id', userId);
    } else {
      const { data, error } = await this.client
        .from('workout_templates')
        .insert({
          user_id: userId,
          name: input.name.trim(),
          weekdays: [...new Set(input.weekdays)].filter((d) => d >= 0 && d <= 6).sort(),
          estimated_minutes: input.estimated_minutes,
          notes: input.notes ?? null,
          is_active: input.is_active ?? true,
        })
        .select('*')
        .single();
      if (error) throw error;
      template = data as WorkoutTemplate;
    }

    const rows = input.exercises.map((item, idx) => ({
      user_id: userId,
      template_id: template.id,
      exercise_id: resolvedExIds[idx],
      sort_order: item.sort_order ?? idx,
      target_sets: Math.max(1, Math.round(item.target_sets)),
      rep_range_min: Math.max(1, Math.round(item.rep_range_min)),
      rep_range_max: Math.max(Math.round(item.rep_range_min), Math.round(item.rep_range_max)),
      initial_load_kg: item.initial_load_kg,
      load_type: item.load_type,
      rest_seconds: Math.max(0, Math.round(item.rest_seconds)),
      notes: item.notes ?? null,
    }));

    const { data: savedRows, error: exErr } =
      rows.length > 0
        ? await this.client.from('workout_template_exercises').insert(rows).select('*')
        : { data: [], error: null };
    if (exErr) throw exErr;
    return {
      template,
      exercises: ((savedRows ?? []) as Array<Record<string, unknown>>).map((r) => ({
        ...(r as unknown as WorkoutTemplateExercise),
        initial_load_kg: toNumOrNull(r.initial_load_kg),
      })),
    };
  }

  async deleteWorkoutTemplate(userId: string, templateId: string): Promise<void> {
    const { error } = await this.client
      .from('workout_templates')
      .delete()
      .eq('id', templateId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async startWorkoutSession(
    userId: string,
    mutationId: string,
    input: StartWorkoutSessionInput,
  ): Promise<{ session: WorkoutSession; sets: WorkoutSet[]; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_start_workout_session', {
      p_mutation_id: mutationId,
      p_payload: {
        template_id: input.template_id,
        template_name_snapshot: input.template_name_snapshot,
        session_date: input.session_date,
        notes: input.notes ?? null,
        sets: input.sets,
      },
    });
    if (error) throw error;
    const res = data as { session_id: string; deduplicated: boolean };
    const [sessRes, setsRes] = await Promise.all([
      this.client
        .from('workout_sessions')
        .select('*')
        .eq('id', res.session_id)
        .eq('user_id', userId)
        .single(),
      this.client
        .from('workout_sets')
        .select('*')
        .eq('session_id', res.session_id)
        .eq('user_id', userId)
        .order('exercise_order')
        .order('set_number'),
    ]);
    if (sessRes.error) throw sessRes.error;
    return {
      session: sessRes.data as WorkoutSession,
      sets: ((setsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        ...(r as unknown as WorkoutSet),
        reps: toNumOrNull(r.reps),
        load_kg: toNumOrNull(r.load_kg),
      })),
      deduplicated: Boolean(res.deduplicated),
    };
  }

  async updateWorkoutSession(
    userId: string,
    sessionId: string,
    patch: UpdateWorkoutSessionPatch,
  ): Promise<WorkoutSession> {
    const { data, error } = await this.client
      .from('workout_sessions')
      .update(patch)
      .eq('id', sessionId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as WorkoutSession;
  }

  async updateWorkoutSet(
    userId: string,
    setId: string,
    patch: UpdateWorkoutSetPatch,
  ): Promise<WorkoutSet> {
    const { data, error } = await this.client
      .from('workout_sets')
      .update(patch)
      .eq('id', setId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      ...(r as unknown as WorkoutSet),
      reps: toNumOrNull(r.reps),
      load_kg: toNumOrNull(r.load_kg),
    };
  }

  async addExtraWorkoutSet(userId: string, input: AddExtraWorkoutSetInput): Promise<WorkoutSet> {
    const { data, error } = await this.client
      .from('workout_sets')
      .insert({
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
        rest_seconds: input.rest_seconds,
        is_extra_set: true,
      })
      .select('*')
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      ...(r as unknown as WorkoutSet),
      reps: toNumOrNull(r.reps),
      load_kg: toNumOrNull(r.load_kg),
    };
  }

  async deleteWorkoutSet(userId: string, setId: string): Promise<void> {
    const { error } = await this.client
      .from('workout_sets')
      .delete()
      .eq('id', setId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async deleteWorkoutSession(userId: string, sessionId: string): Promise<void> {
    const { error } = await this.client
      .from('workout_sessions')
      .delete()
      .eq('id', sessionId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async logCardio(
    userId: string,
    mutationId: string,
    input: LogCardioInput,
  ): Promise<{ log: CardioLog; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_log_cardio', {
      p_mutation_id: mutationId,
      p_payload: {
        log_date: input.log_date,
        activity_type: input.activity_type,
        distance_km: input.distance_km,
        duration_seconds: Math.round(input.duration_seconds),
        segments_json: input.segments_json ?? [],
        rpe_1_10: input.rpe_1_10 ?? null,
        notes: input.notes ?? null,
      },
    });
    if (error) throw error;
    const res = data as { cardio_log_id: string; deduplicated: boolean };
    const { data: row, error: fErr } = await this.client
      .from('cardio_logs')
      .select('*')
      .eq('id', res.cardio_log_id)
      .eq('user_id', userId)
      .single();
    if (fErr) throw fErr;
    return {
      log: {
        ...(row as CardioLog),
        distance_km: toNum(row.distance_km),
        duration_seconds: toNum(row.duration_seconds),
        segments_json: Array.isArray(row.segments_json) ? (row.segments_json as CardioSegment[]) : [],
      },
      deduplicated: Boolean(res.deduplicated),
    };
  }

  async deleteCardioLog(userId: string, logId: string): Promise<void> {
    const { error } = await this.client
      .from('cardio_logs')
      .delete()
      .eq('id', logId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async logBodyMeasurement(
    userId: string,
    mutationId: string,
    input: LogBodyMeasurementInput,
  ): Promise<{ measurement: BodyMeasurement; deduplicated: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_log_body_measurement', {
      p_mutation_id: mutationId,
      p_payload: input,
    });
    if (error) throw error;
    const res = data as { body_measurement_id: string; deduplicated: boolean };
    const { data: row, error: fErr } = await this.client
      .from('body_measurements')
      .select('*')
      .eq('id', res.body_measurement_id)
      .eq('user_id', userId)
      .single();
    if (fErr) throw fErr;
    return {
      measurement: row as BodyMeasurement,
      deduplicated: Boolean(res.deduplicated),
    };
  }

  async updateBodyMeasurement(
    userId: string,
    measurementId: string,
    input: Partial<LogBodyMeasurementInput>,
  ): Promise<BodyMeasurement> {
    const { data, error } = await this.client
      .from('body_measurements')
      .update(input)
      .eq('id', measurementId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as BodyMeasurement;
  }

  async deleteBodyMeasurement(userId: string, measurementId: string): Promise<void> {
    const { error } = await this.client
      .from('body_measurements')
      .delete()
      .eq('id', measurementId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async uploadBodyPhoto(userId: string, input: UploadBodyPhotoInput): Promise<BodyPhoto> {
    const photoId = generateUuid();
    const ext = input.file_name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const storagePath = `${userId}/body/${photoId}.${ext}`;

    const { error: upErr } = await this.client.storage
      .from('ritmo-media')
      .upload(storagePath, input.file, {
        contentType: input.mime_type,
        upsert: false,
      });
    if (upErr) throw upErr;

    const { data, error } = await this.client
      .from('body_photos')
      .insert({
        id: photoId,
        user_id: userId,
        photo_date: input.photo_date,
        pose_label: input.pose_label,
        storage_path: storagePath,
        mime_type: input.mime_type,
        size_bytes: input.file.size,
        measurement_id: input.measurement_id ?? null,
        notes: input.notes ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as BodyPhoto;
  }

  async getBodyPhotoUrl(userId: string, storagePath: string): Promise<string | null> {
    if (!storagePath.startsWith(`${userId}/`)) return null;
    const { data, error } = await this.client.storage
      .from('ritmo-media')
      .createSignedUrl(storagePath, 300); // URL firmato breve (5 minuti)
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async deleteBodyPhoto(userId: string, photoId: string): Promise<void> {
    const { data: existing } = await this.client
      .from('body_photos')
      .select('storage_path')
      .eq('id', photoId)
      .eq('user_id', userId)
      .maybeSingle();

    const { error } = await this.client
      .from('body_photos')
      .delete()
      .eq('id', photoId)
      .eq('user_id', userId);
    if (error) throw error;

    if (existing?.storage_path) {
      await this.client.storage.from('ritmo-media').remove([existing.storage_path]);
    }
  }

  async upsertDayTemplate(userId: string, input: UpsertDayTemplateInput): Promise<DayTemplate> {
    if (input.id) {
      const { data, error } = await this.client
        .from('day_templates')
        .update({
          name: input.name.trim(),
          template_kind: input.template_kind,
          blocks_json: input.blocks_json,
          notes: input.notes ?? null,
        })
        .eq('id', input.id)
        .eq('user_id', userId)
        .select('*')
        .single();
      if (error) throw error;
      return data as DayTemplate;
    }
    const { data, error } = await this.client
      .from('day_templates')
      .insert({
        user_id: userId,
        name: input.name.trim(),
        template_kind: input.template_kind,
        blocks_json: input.blocks_json,
        notes: input.notes ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as DayTemplate;
  }

  async deleteDayTemplate(userId: string, templateId: string): Promise<void> {
    const { error } = await this.client
      .from('day_templates')
      .delete()
      .eq('id', templateId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async applyDayTemplate(
    userId: string,
    dateIso: string,
    blocks: DayTemplateBlock[],
  ): Promise<DayActivity[]> {
    const tempToRealId = new Map<string, string>();
    for (const b of blocks) {
      tempToRealId.set(b.temp_id, generateUuid());
    }
    const parentFirst = [...blocks].sort((a, b) => (a.parent_temp_id ? 1 : 0) - (b.parent_temp_id ? 1 : 0));
    const inserted: DayActivity[] = [];
    for (let idx = 0; idx < parentFirst.length; idx++) {
      const b = parentFirst[idx];
      const { data, error } = await this.client
        .from('day_activities')
        .insert({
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
          status: 'todo',
          sort_order: idx,
          notes: b.notes ?? null,
        })
        .select('*')
        .single();
      if (error) throw error;
      inserted.push(data as DayActivity);
    }
    return inserted;
  }

  async upsertDayActivity(userId: string, input: UpsertDayActivityInput): Promise<DayActivity> {
    if (input.id) {
      const { data, error } = await this.client
        .from('day_activities')
        .update({
          activity_date: input.activity_date,
          title: input.title.trim(),
          category: input.category,
          time_bucket: input.time_bucket,
          start_time: input.start_time ?? null,
          duration_minutes: input.duration_minutes ?? null,
          is_fixed: input.is_fixed ?? false,
          parent_activity_id: input.parent_activity_id ?? null,
          is_priority: input.is_priority ?? false,
          priority_rank: input.is_priority ? (input.priority_rank ?? 1) : null,
          status: input.status ?? 'todo',
          completed_at: input.status === 'done' ? (input.completed_at ?? new Date().toISOString()) : null,
          sort_order: input.sort_order ?? 0,
          recurrence_rule: input.recurrence_rule ?? null,
          notes: input.notes ?? null,
        })
        .eq('id', input.id)
        .eq('user_id', userId)
        .select('*')
        .single();
      if (error) throw error;
      return data as DayActivity;
    }

    const { data, error } = await this.client
      .from('day_activities')
      .insert({
        user_id: userId,
        activity_date: input.activity_date,
        title: input.title.trim(),
        category: input.category || 'Personale',
        time_bucket: input.time_bucket,
        start_time: input.start_time ?? null,
        duration_minutes: input.duration_minutes ?? null,
        is_fixed: input.is_fixed ?? false,
        parent_activity_id: input.parent_activity_id ?? null,
        is_priority: input.is_priority ?? false,
        priority_rank: input.is_priority ? (input.priority_rank ?? 1) : null,
        status: input.status ?? 'todo',
        completed_at: input.status === 'done' ? new Date().toISOString() : null,
        sort_order: input.sort_order ?? 0,
        recurrence_rule: input.recurrence_rule ?? null,
        notes: input.notes ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as DayActivity;
  }

  async deleteDayActivity(userId: string, activityId: string): Promise<void> {
    const { error } = await this.client
      .from('day_activities')
      .delete()
      .eq('id', activityId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async setDayActivityPriority(
    _userId: string,
    activityId: string,
    isPriority: boolean,
    replaceActivityId: string | null = null,
  ): Promise<void> {
    const { error } = await this.client.rpc('ritmo_set_day_priority', {
      p_activity_id: activityId,
      p_is_priority: isPriority,
      p_replace_activity_id: replaceActivityId,
    });
    if (error) throw error;
  }

  async reorderDayActivities(
    userId: string,
    updates: Array<{ id: string; sort_order: number }>,
  ): Promise<void> {
    for (const u of updates) {
      const { error } = await this.client
        .from('day_activities')
        .update({ sort_order: u.sort_order })
        .eq('id', u.id)
        .eq('user_id', userId);
      if (error) throw error;
    }
  }

  // ===========================================================================
  // M4: DOCUMENTI AVANZATI, FOTO RICETTE/PASTI, AI OPZIONALE E SOCIALE
  // ===========================================================================

  async archiveDocument(userId: string, input: ArchiveDocumentInput): Promise<DocumentRecord> {
    const id = generateUuid();
    let storagePath: string | null = null;
    if (input.file_blob) {
      const safeName = input.file_name.replace(/[^a-zA-Z0-9._-]/g, '_');
      storagePath = `${userId}/docs/${id}-${safeName}`;
      const { error: upErr } = await this.client.storage
        .from('ritmo-documents')
        .upload(storagePath, input.file_blob, { contentType: input.mime_type, upsert: false });
      if (upErr) throw upErr;
    }

    const { data, error } = await this.client
      .from('documents')
      .insert({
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
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as DocumentRecord;
  }

  async updateDocumentMetadata(
    userId: string,
    documentId: string,
    patch: { status?: DocumentRecord['status']; metadata_json?: Record<string, unknown> },
  ): Promise<DocumentRecord> {
    const { data, error } = await this.client
      .from('documents')
      .update(patch)
      .eq('id', documentId)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as DocumentRecord;
  }

  async getDocumentDownloadUrl(userId: string, storagePath: string): Promise<string | null> {
    if (!storagePath.startsWith(`${userId}/`)) return null;
    const { data, error } = await this.client.storage
      .from('ritmo-documents')
      .createSignedUrl(storagePath, 300);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async uploadRecipePhoto(
    userId: string,
    recipeId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const ext = fileName.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${userId}/recipes/${recipeId}-${Date.now()}.${ext}`;
    const { error: upErr } = await this.client.storage
      .from('ritmo-media')
      .upload(path, file, { contentType: mimeType, upsert: false });
    if (upErr) throw upErr;

    const { error } = await this.client
      .from('recipes')
      .update({ image_storage_path: path })
      .eq('id', recipeId)
      .eq('user_id', userId);
    if (error) throw error;
    return path;
  }

  async removeRecipePhoto(userId: string, recipeId: string): Promise<void> {
    const { data: rec } = await this.client
      .from('recipes')
      .select('image_storage_path')
      .eq('id', recipeId)
      .eq('user_id', userId)
      .maybeSingle();
    const { error } = await this.client
      .from('recipes')
      .update({ image_storage_path: null })
      .eq('id', recipeId)
      .eq('user_id', userId);
    if (error) throw error;
    if (rec?.image_storage_path) {
      await this.client.storage.from('ritmo-media').remove([rec.image_storage_path]);
    }
  }

  async uploadMealLogPhoto(
    userId: string,
    mealLogId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const ext = fileName.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${userId}/meals/${mealLogId}-${Date.now()}.${ext}`;
    const { error: upErr } = await this.client.storage
      .from('ritmo-media')
      .upload(path, file, { contentType: mimeType, upsert: false });
    if (upErr) throw upErr;

    const { error } = await this.client
      .from('meal_logs')
      .update({ photo_storage_path: path })
      .eq('id', mealLogId)
      .eq('user_id', userId);
    if (error) throw error;
    return path;
  }

  async removeMealLogPhoto(userId: string, mealLogId: string): Promise<void> {
    const { data: log } = await this.client
      .from('meal_logs')
      .select('photo_storage_path')
      .eq('id', mealLogId)
      .eq('user_id', userId)
      .maybeSingle();
    const { error } = await this.client
      .from('meal_logs')
      .update({ photo_storage_path: null })
      .eq('id', mealLogId)
      .eq('user_id', userId);
    if (error) throw error;
    if (log?.photo_storage_path) {
      await this.client.storage.from('ritmo-media').remove([log.photo_storage_path]);
    }
  }

  async getPrivateMediaUrl(userId: string, storagePath: string): Promise<string | null> {
    return this.getBodyPhotoUrl(userId, storagePath);
  }

  async requestAiReceiptExtraction(
    _userId: string,
    documentId: string,
  ): Promise<AiReceiptExtractionResult> {
    try {
      const { data, error } = await this.client.functions.invoke('ritmo-ai-extract', {
        body: { document_id: documentId, extraction_kind: 'receipt' },
      });
      if (error) {
        return {
          ai_enabled: false,
          error:
            'Funzione AI server non attiva o non configurata: puoi verificare e inserire manualmente le righe dello scontrino.',
        };
      }
      const res = data as Record<string, unknown>;
      if (res.ai_enabled === false || res.error) {
        return {
          ai_enabled: false,
          error: typeof res.error === 'string' ? res.error : 'Estrazione AI non disponibile.',
        };
      }
      return {
        ai_enabled: true,
        cached: Boolean(res.cached),
        model_used: typeof res.model_used === 'string' ? res.model_used : undefined,
        extraction: res.extraction as AiReceiptExtractionResult['extraction'],
      };
    } catch {
      return {
        ai_enabled: false,
        error: 'Endpoint AI non raggiungibile: verifica manualmente le righe dello scontrino.',
      };
    }
  }

  async requestAiMealPlanExtraction(
    _userId: string,
    input: AiMealPlanExtractionInput,
  ): Promise<AiMealPlanExtractionResult> {
    try {
      const { data, error } = await this.client.functions.invoke('ritmo-ai-extract', {
        body: {
          extraction_kind: 'meal_plan',
          document_id: input.documentId,
          raw_text_payload: input.rawTextPayload,
          file_name: input.fileName,
          file_sha256: input.fileSha256,
        },
      });
      if (error) {
        let serverMsg =
          'Analisi AI piano non attiva sul server: configura AI_ENABLED=true e GEMINI_API_KEY su Supabase (Edge Function ritmo-ai-extract). Puoi comunque usare l’anteprima adattiva locale.';
        try {
          const ctx = (error as { context?: { json?: () => Promise<Record<string, unknown>> } }).context;
          const errBody = ctx?.json ? await ctx.json() : null;
          if (errBody && typeof errBody.error === 'string') {
            serverMsg = errBody.error;
          }
        } catch {
          // ignore body parse failure
        }
        return { ai_enabled: false, error: serverMsg };
      }
      const res = (data ?? {}) as Record<string, unknown>;
      if (res.ai_enabled === false || res.error) {
        return {
          ai_enabled: false,
          error: typeof res.error === 'string' ? res.error : 'Analisi AI del piano non disponibile.',
        };
      }
      return {
        ai_enabled: true,
        cached: Boolean(res.cached),
        model_used: typeof res.model_used === 'string' ? res.model_used : null,
        extraction: (res.extraction ?? undefined) as Record<string, unknown> | undefined,
      };
    } catch {
      return {
        ai_enabled: false,
        error: 'Endpoint AI non raggiungibile: usa l’anteprima adattiva locale.',
      };
    }
  }

  async requestAiWorkoutExtraction(
    _userId: string,
    input: AiWorkoutExtractionInput,
  ): Promise<AiWorkoutExtractionResult> {
    try {
      const { data, error } = await this.client.functions.invoke('ritmo-ai-extract', {
        body: {
          extraction_kind: 'workout_routine',
          document_ids: input.documentIds,
          source_url: input.sourceUrl,
          raw_text_payload: input.rawTextPayload,
          file_name: input.sourceLabel,
        },
      });
      if (error) {
        let serverMsg =
          'Analisi schede AI/link non attiva su questo server: distribuisci la Edge Function ritmo-ai-extract su Supabase (e imposta AI_ENABLED=true + GEMINI_API_KEY per foto e disegni).';
        try {
          const ctx = (error as { context?: { json?: () => Promise<Record<string, unknown>> } }).context;
          const errBody = ctx?.json ? await ctx.json() : null;
          if (errBody && typeof errBody.error === 'string') {
            serverMsg = errBody.error;
          }
        } catch {
          // ignore
        }
        return { ai_enabled: false, error: serverMsg };
      }
      const res = (data ?? {}) as Record<string, unknown>;
      const poweredBy =
        res.powered_by === 'deterministic_hevy' || res.powered_by === 'deterministic_url_text'
          ? res.powered_by
          : 'gemini_ai';
      if (res.extraction) {
        return {
          ai_enabled: Boolean(res.ai_enabled),
          powered_by: poweredBy,
          cached: Boolean(res.cached),
          model_used: typeof res.model_used === 'string' ? res.model_used : null,
          extraction: res.extraction as Record<string, unknown>,
        };
      }
      return {
        ai_enabled: Boolean(res.ai_enabled),
        powered_by: poweredBy,
        extracted_text: typeof res.extracted_text === 'string' ? res.extracted_text : undefined,
        error: typeof res.error === 'string' ? res.error : 'Nessuna scheda estratta dal server.',
      };
    } catch {
      return {
        ai_enabled: false,
        error: 'Endpoint AI non raggiungibile: puoi comunque incollare il testo o compilare l’anteprima.',
      };
    }
  }

  async upsertSocialProfile(
    userId: string,
    input: { username: string; display_name: string },
  ): Promise<SocialProfile> {
    const check = validateUsername(input.username);
    if (!check.valid) throw new Error(check.error);

    const { data: existing } = await this.client
      .from('social_profiles')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    const { data, error } = await this.client
      .from('social_profiles')
      .upsert(
        {
          user_id: userId,
          username: check.normalized,
          normalized_username: check.normalized,
          display_name: input.display_name.trim() || check.normalized,
          friend_code: (existing as SocialProfile | null)?.friend_code ?? generateFriendCode(),
        },
        { onConflict: 'user_id' },
      )
      .select('*')
      .single();
    if (error) throw error;

    await this.client
      .from('sharing_preferences')
      .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });

    return data as SocialProfile;
  }

  async rotateFriendCode(userId: string): Promise<SocialProfile> {
    const { data, error } = await this.client
      .from('social_profiles')
      .update({
        friend_code: generateFriendCode(),
        friend_code_rotated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as SocialProfile;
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
    const { data, error } = await this.client
      .from('sharing_preferences')
      .upsert({ user_id: userId, ...patch }, { onConflict: 'user_id' })
      .select('*')
      .single();
    if (error) throw error;
    return data as SharingPreferences;
  }

  async searchSocialProfiles(_userId: string, query: string): Promise<SocialSearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const { data, error } = await this.client.rpc('ritmo_search_social_profiles', {
      p_query: q,
      p_limit: 15,
    });
    if (error) throw error;
    return (data ?? []) as SocialSearchResult[];
  }

  async sendFriendRequestByUserId(userId: string, recipientUserId: string): Promise<FriendRequest> {
    const { data, error } = await this.client
      .from('friend_requests')
      .insert({ requester_id: userId, recipient_id: recipientUserId, status: 'pending' })
      .select('*')
      .single();
    if (error) throw error;
    return data as FriendRequest;
  }

  async sendFriendRequestByCode(_userId: string, friendCode: string): Promise<FriendRequest> {
    const { data, error } = await this.client.rpc('ritmo_request_friend_by_code', {
      p_friend_code: friendCode,
    });
    if (error) throw error;
    const res = data as { request_id?: string; status: string };
    if (!res.request_id) {
      throw new Error('Siete già amici.');
    }
    const { data: row, error: rErr } = await this.client
      .from('friend_requests')
      .select('*')
      .eq('id', res.request_id)
      .single();
    if (rErr) throw rErr;
    return row as FriendRequest;
  }

  async respondFriendRequest(
    _userId: string,
    requestId: string,
    action: 'accept' | 'reject' | 'cancel',
  ): Promise<void> {
    const { error } = await this.client.rpc('ritmo_respond_friend_request', {
      p_request_id: requestId,
      p_action: action,
    });
    if (error) throw error;
  }

  async removeFriendship(userId: string, otherUserId: string): Promise<void> {
    const [low, high] = userId < otherUserId ? [userId, otherUserId] : [otherUserId, userId];
    const { error } = await this.client
      .from('friendships')
      .delete()
      .eq('user_low_id', low)
      .eq('user_high_id', high);
    if (error) throw error;
  }

  async blockUser(_userId: string, blockedUserId: string): Promise<void> {
    const { error } = await this.client.rpc('ritmo_block_user', {
      p_blocked_user_id: blockedUserId,
    });
    if (error) throw error;
  }

  async unblockUser(userId: string, blockedUserId: string): Promise<void> {
    const { error } = await this.client
      .from('blocks')
      .delete()
      .eq('blocker_id', userId)
      .eq('blocked_id', blockedUserId);
    if (error) throw error;
  }

  async publishSharedItem(userId: string, input: PublishSharedItemInput): Promise<SharedItem> {
    const { data: item, error } = await this.client
      .from('shared_items')
      .insert({
        owner_id: userId,
        category: input.category,
        title: input.title.trim(),
        summary_text: input.summary_text.trim(),
        payload_json: input.payload_json,
      })
      .select('*')
      .single();
    if (error) throw error;

    if (input.category === 'recipes_photos' && input.recipe_snapshot) {
      const { error: sErr } = await this.client.from('shared_recipe_items').insert({
        shared_item_id: (item as SharedItem).id,
        owner_id: userId,
        ...input.recipe_snapshot,
      });
      if (sErr) throw sErr;
    }

    return item as SharedItem;
  }

  async revokeSharedItem(userId: string, sharedItemId: string): Promise<void> {
    const { error } = await this.client
      .from('shared_items')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', sharedItemId)
      .eq('owner_id', userId);
    if (error) throw error;
  }

  async toggleReaction(userId: string, sharedItemId: string): Promise<{ active: boolean }> {
    const { data: existing } = await this.client
      .from('reactions')
      .select('id')
      .eq('shared_item_id', sharedItemId)
      .eq('user_id', userId)
      .maybeSingle();

    if (existing) {
      const { error } = await this.client
        .from('reactions')
        .delete()
        .eq('id', existing.id)
        .eq('user_id', userId);
      if (error) throw error;
      return { active: false };
    }
    const { error } = await this.client
      .from('reactions')
      .insert({ shared_item_id: sharedItemId, user_id: userId, reaction_type: 'applause' });
    if (error) throw error;
    return { active: true };
  }

  async addComment(userId: string, sharedItemId: string, body: string): Promise<Comment> {
    const check = validateCommentBody(body);
    if (!check.valid) throw new Error(check.error);
    const { data, error } = await this.client
      .from('comments')
      .insert({ shared_item_id: sharedItemId, author_id: userId, body: check.text })
      .select('*')
      .single();
    if (error) throw error;
    return data as Comment;
  }

  async updateComment(userId: string, commentId: string, body: string): Promise<Comment> {
    const check = validateCommentBody(body);
    if (!check.valid) throw new Error(check.error);
    const { data, error } = await this.client
      .from('comments')
      .update({ body: check.text })
      .eq('id', commentId)
      .eq('author_id', userId)
      .select('*')
      .single();
    if (error) throw error;
    return data as Comment;
  }

  async deleteComment(_userId: string, commentId: string): Promise<void> {
    const { error } = await this.client.from('comments').delete().eq('id', commentId);
    if (error) throw error;
  }

  async copySharedRecipe(
    _userId: string,
    sharedItemId: string,
    mutationId: string,
  ): Promise<{
    recipe_id: string;
    ingredients_copied: number;
    new_foods_created: number;
    deduplicated: boolean;
  }> {
    const { data, error } = await this.client.rpc('ritmo_copy_shared_recipe', {
      p_shared_item_id: sharedItemId,
      p_mutation_id: mutationId,
    });
    if (error) throw error;
    const res = data as {
      recipe_id: string;
      ingredients_copied: number;
      new_foods_created: number;
      deduplicated?: boolean;
    };
    return {
      recipe_id: res.recipe_id,
      ingredients_copied: res.ingredients_copied,
      new_foods_created: res.new_foods_created,
      deduplicated: Boolean(res.deduplicated),
    };
  }

  // ===========================================================================
  // M5: REVISIONI CONFLITTI (O04), WEB PUSH (N02–N04), BACKUP (E02–E03), DELETE (E04)
  // ===========================================================================

  async checkPurchaseRevision(
    userId: string,
    purchaseId: string,
    expectedRevision: number | null,
  ): Promise<RevisionCheckResult> {
    const { data, error } = await this.client.rpc('ritmo_check_purchase_revision', {
      p_purchase_id: purchaseId,
      p_expected_revision: expectedRevision,
    });
    if (!error && data) {
      return data as RevisionCheckResult;
    }
    // Fallback SELECT RLS owner-only se la RPC M5 non è ancora stata applicata sul DB remoto
    const { data: row, error: selErr } = await this.client
      .from('purchases')
      .select('id, purchase_date, store_name_snapshot, total_eur, notes, revision, updated_at')
      .eq('id', purchaseId)
      .eq('user_id', userId)
      .maybeSingle();
    if (selErr) throw selErr;
    if (!row) return { exists: false, conflict: true, reason: 'deleted_on_server' };
    const rev = Number(row.revision ?? 1);
    if (expectedRevision !== null && rev !== expectedRevision) {
      return {
        exists: true,
        conflict: true,
        reason: 'revision_mismatch',
        server_revision: rev,
        server_purchase: {
          id: String(row.id),
          purchase_date: String(row.purchase_date),
          store_name_snapshot: String(row.store_name_snapshot),
          total_eur: toNum(row.total_eur),
          notes: (row.notes as string | null) ?? null,
          revision: rev,
          updated_at: String(row.updated_at),
        },
      };
    }
    return { exists: true, conflict: false, server_revision: rev };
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
    const { data, error } = await this.client.rpc('ritmo_upsert_push_subscription', {
      p_endpoint: input.endpoint,
      p_p256dh: input.p256dh,
      p_auth: input.auth,
      p_device_label: input.device_label,
      p_platform: input.platform,
      p_user_agent: input.user_agent,
    });
    if (!error && data) return data as PushSubscriptionRecord;

    const { data: upserted, error: upErr } = await this.client
      .from('push_subscriptions')
      .upsert(
        {
          user_id: userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          device_label: input.device_label,
          platform: input.platform,
          user_agent: input.user_agent,
          is_active: true,
        },
        { onConflict: 'user_id,endpoint' },
      )
      .select('*')
      .single();
    if (upErr) throw upErr;
    return upserted as PushSubscriptionRecord;
  }

  async deletePushSubscription(userId: string, subscriptionId: string): Promise<void> {
    const { error } = await this.client
      .from('push_subscriptions')
      .delete()
      .eq('id', subscriptionId)
      .eq('user_id', userId);
    if (error) throw error;
  }

  async sendTestPushNotification(
    _userId: string,
    subscriptionId?: string,
  ): Promise<{ ok: boolean; sent: number; failed: number; message: string }> {
    const { data, error } = await this.client.functions.invoke('ritmo-push-dispatch', {
      body: { mode: 'test', subscription_id: subscriptionId },
    });
    if (error) {
      return {
        ok: false,
        sent: 0,
        failed: 0,
        message:
          'Edge Function ritmo-push-dispatch non ancora configurata o chiavi VAPID assenti sul server (richiede configurazione).',
      };
    }
    const res = data as { ok?: boolean; sent?: number; failed?: number; error?: string };
    return {
      ok: Boolean(res?.ok),
      sent: Number(res?.sent ?? 0),
      failed: Number(res?.failed ?? 0),
      message: res?.ok
        ? `Notifica di test inviata a ${res.sent ?? 1} dispositivo/i.`
        : (res?.error ?? 'Invio push non riuscito.'),
    };
  }

  async restoreFromBackup(
    userId: string,
    backup: RitmoBackupFile,
    mode: 'merge' | 'replace',
  ): Promise<{ addedSummary: Record<string, number>; mediaRestored: number }> {
    const current = await this.loadDataset(userId);
    if (mode === 'replace') {
      await this.purgeUserAppData(userId, 'ELIMINA DATI');
    }

    const { nextDataset, addedSummary } = applyBackupToDataset({
      targetUserId: userId,
      currentDataset: mode === 'replace' ? createEmptyUserDataset(userId, current.profile.display_name) : current,
      backup,
      mode,
    });

    // Upsert idempotente in ordine di dipendenza (sempre con user_id = userId verificato da RLS)
    const upsertBatch = async (table: string, rows: Array<Record<string, unknown>>) => {
      if (rows.length === 0) return;
      const { error } = await this.client.from(table).upsert(rows, { onConflict: 'id' });
      if (error && error.code !== 'PGRST205' && error.code !== '42P01') {
        throw error;
      }
    };

    await this.updateProfile(userId, {
      display_name: nextDataset.profile.display_name,
      timezone: nextDataset.profile.timezone,
      height_cm: nextDataset.profile.height_cm,
      birth_year: nextDataset.profile.birth_year,
      activity_level: nextDataset.profile.activity_level,
      descriptive_goal: nextDataset.profile.descriptive_goal,
      custom_day_categories_json: nextDataset.profile.custom_day_categories_json,
      reminder_preferences_json: nextDataset.profile.reminder_preferences_json,
      onboarding_completed_at: nextDataset.profile.onboarding_completed_at,
    });

    await upsertBatch('nutrition_targets', nextDataset.targets as unknown as Array<Record<string, unknown>>);
    await upsertBatch('foods', nextDataset.foods as unknown as Array<Record<string, unknown>>);
    await upsertBatch('recipes', nextDataset.recipes as unknown as Array<Record<string, unknown>>);
    await upsertBatch('recipe_ingredients', nextDataset.recipeIngredients as unknown as Array<Record<string, unknown>>);
    await upsertBatch('meal_plans', nextDataset.mealPlans as unknown as Array<Record<string, unknown>>);
    await upsertBatch('planned_meals', nextDataset.plannedMeals as unknown as Array<Record<string, unknown>>);
    await upsertBatch(
      'meal_logs',
      nextDataset.mealLogs.map(({ items: _items, ...rest }) => rest) as unknown as Array<Record<string, unknown>>,
    );
    await upsertBatch('water_events', nextDataset.waterEvents as unknown as Array<Record<string, unknown>>);
    await upsertBatch('stores', nextDataset.stores as unknown as Array<Record<string, unknown>>);
    await upsertBatch('purchases', nextDataset.purchases as unknown as Array<Record<string, unknown>>);
    await upsertBatch('purchase_items', nextDataset.purchaseItems as unknown as Array<Record<string, unknown>>);
    await upsertBatch('pantry_movements', nextDataset.pantryMovements as unknown as Array<Record<string, unknown>>);
    await upsertBatch('monthly_budgets', nextDataset.monthlyBudgets as unknown as Array<Record<string, unknown>>);
    await upsertBatch('exercises', nextDataset.exercises as unknown as Array<Record<string, unknown>>);
    await upsertBatch('workout_templates', nextDataset.workoutTemplates as unknown as Array<Record<string, unknown>>);
    await upsertBatch(
      'workout_template_exercises',
      nextDataset.workoutTemplateExercises as unknown as Array<Record<string, unknown>>,
    );
    await upsertBatch('workout_sessions', nextDataset.workoutSessions as unknown as Array<Record<string, unknown>>);
    await upsertBatch('workout_sets', nextDataset.workoutSets as unknown as Array<Record<string, unknown>>);
    await upsertBatch('cardio_logs', nextDataset.cardioLogs as unknown as Array<Record<string, unknown>>);
    await upsertBatch('body_measurements', nextDataset.bodyMeasurements as unknown as Array<Record<string, unknown>>);
    await upsertBatch('body_photos', nextDataset.bodyPhotos as unknown as Array<Record<string, unknown>>);
    await upsertBatch('day_templates', nextDataset.dayTemplates as unknown as Array<Record<string, unknown>>);
    await upsertBatch('day_activities', nextDataset.dayActivities as unknown as Array<Record<string, unknown>>);

    let mediaRestored = 0;
    for (const m of backup.media) {
      const suffix = m.storage_path.includes('/')
        ? m.storage_path.slice(m.storage_path.indexOf('/') + 1)
        : m.storage_path;
      const targetPath = `${userId}/${suffix}`;
      const blob = base64ToBlob(m.base64, m.mime_type);
      await putPrivateMediaBlob(userId, targetPath, blob, m.mime_type);
      await this.client.storage.from('ritmo-media').upload(targetPath, blob, {
        contentType: m.mime_type,
        upsert: true,
      });
      mediaRestored += 1;
    }

    await writeCachedDataset(userId, nextDataset);
    return { addedSummary, mediaRestored };
  }

  async purgeUserAppData(
    userId: string,
    confirmationPhrase: string,
  ): Promise<{ purged_app_data: boolean; account_retained: boolean }> {
    const { data, error } = await this.client.rpc('ritmo_purge_user_app_data', {
      p_confirmation_phrase: confirmationPhrase,
    });
    if (error) throw error;
    await clearUserLocalCache(userId);
    const res = data as { purged_app_data?: boolean; account_retained?: boolean } | null;
    return {
      purged_app_data: Boolean(res?.purged_app_data ?? true),
      account_retained: Boolean(res?.account_retained ?? true),
    };
  }

  async deleteUserAccount(
    userId: string,
    input: { confirmationPhrase: string; password?: string },
  ): Promise<{ deleted_account: boolean; storage_files_removed: number; message: string }> {
    const { data, error } = await this.client.functions.invoke('ritmo-delete-account', {
      body: {
        confirmation_phrase: input.confirmationPhrase,
        password: input.password || undefined,
      },
    });
    if (error) {
      throw new Error(
        'Endpoint server ritmo-delete-account non raggiungibile o non configurato sul backend. Nessuna cancellazione simulata.',
      );
    }
    const res = data as {
      ok?: boolean;
      deleted_account?: boolean;
      storage_files_removed?: number;
      error?: string;
    };
    if (!res?.ok || !res.deleted_account) {
      throw new Error(res?.error ?? 'Cancellazione account non autorizzata o non riuscita.');
    }
    await clearUserLocalCache(userId);
    return {
      deleted_account: true,
      storage_files_removed: Number(res.storage_files_removed ?? 0),
      message: 'Account Auth, file Storage e tutti i dati sono stati eliminati dal server.',
    };
  }
}
