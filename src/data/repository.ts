import type {
  BodyMeasurement,
  BodyMeasurementSource,
  BodyPhoto,
  BodyPhotoPose,
  CardioActivityType,
  CardioLog,
  CardioSegment,
  Comment,
  DayActivity,
  DayActivityStatus,
  DayTemplate,
  DayTemplateBlock,
  DayTemplateKind,
  DayTimeBucket,
  DocumentRecord,
  Exercise,
  ExerciseLoadType,
  Food,
  FriendRequest,
  MealLog,
  MealLogItem,
  MealLogSourceKind,
  MealLogStatus,
  MealSlot,
  MonthlyBudget,
  NutritionTarget,
  PantryMovement,
  PantryMovementReason,
  PlannedMeal,
  PrepState,
  Profile,
  PushSubscriptionRecord,
  Purchase,
  PurchaseItem,
  PurchaseItemCategory,
  PurchaseKind,
  Recipe,
  RecipeIngredient,
  ReminderPreferences,
  SharedItem,
  SharedRecipeIngredientSnapshot,
  SharingCategory,
  SharingPreferences,
  SocialProfile,
  SocialSearchResult,
  Unit,
  UserDataset,
  WaterEvent,
  WorkoutSession,
  WorkoutSessionStatus,
  WorkoutSet,
  WorkoutTemplate,
  WorkoutTemplateExercise,
} from '../domain/types';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import type { RitmoBackupFile } from '../export/backupManager';
import type { RevisionCheckResult } from '../offline/syncEngine';
import { DEFAULT_TIMEZONE } from '../domain/dates';
import { DEFAULT_DAY_CATEGORIES } from '../domain/day';
import { createDefaultSharingPreferences } from '../domain/social';

export interface ConfirmExcelImportOptions {
  weekStartDate: string; // YYYY-MM-DD (Lunedì scelto dall'utente)
  importCatalog: boolean;
  importPlan: boolean;
  applyProposedTarget: boolean;
  proposedTargetOverride?: {
    kcal: number | null;
    protein_g: number | null;
    carbohydrate_g: number | null;
    fat_g: number | null;
    fibre_g: number | null;
    water_ml: number | null;
    valid_from: string;
    notes: string | null;
  };
  planName?: string;
  originalFile?: File | Uint8Array | null;
}

export interface ConfirmExcelImportResult {
  document_id: string;
  import_job_id: string;
  meal_plan_id: string | null;
  foods_count: number;
  recipes_count: number;
  links_count: number;
  planned_meals_count: number;
  consumed_meals_created: 0;
  target_applied: boolean;
  deduplicated?: boolean;
}

export interface UpsertFoodInput {
  id?: string;
  external_source_id?: string | null;
  name: string;
  unit: Unit;
  kcal_per_100: number;
  protein_g_per_100: number;
  carbohydrate_g_per_100: number;
  fat_g_per_100: number;
  fibre_g_per_100: number;
  package_price_eur: number | null;
  package_usable_quantity: number | null;
  edible_factor?: number | null;
  grams_per_piece?: number | null;
  density_g_per_ml?: number | null;
  category: string;
  brand?: string | null;
  store_name?: string | null;
  price_date?: string | null;
  notes?: string | null;
  macro_source?: string | null;
  price_source?: string | null;
}

export interface UpsertRecipeIngredientInput {
  food_id: string;
  quantity: number;
  unit: Unit;
  prep_state: PrepState;
  sort_order: number;
}

export interface UpsertRecipeInput {
  id?: string;
  external_source_id?: string | null;
  name: string;
  category: string;
  servings: number;
  is_manual_estimate: boolean;
  manual_kcal: number | null;
  manual_protein_g: number | null;
  manual_carbohydrate_g: number | null;
  manual_fat_g: number | null;
  manual_fibre_g: number | null;
  manual_estimated_cost_eur: number | null;
  prep_minutes: number | null;
  logistics_label: string;
  requires_fridge: boolean;
  requires_microwave: boolean;
  preparation_notes: string | null;
  ingredients: UpsertRecipeIngredientInput[];
}

export interface LogMealInput {
  log_date: string;
  slot_type: MealSlot;
  status: MealLogStatus;
  source_kind: MealLogSourceKind;
  planned_meal_id?: string | null;
  is_extra_portion?: boolean;
  recipe_id?: string | null;
  servings: number;
  title_snapshot: string;
  kcal_snapshot: number | null;
  protein_g_snapshot: number | null;
  carbohydrate_g_snapshot: number | null;
  fat_g_snapshot: number | null;
  fibre_g_snapshot: number | null;
  estimated_cost_eur_snapshot: number | null;
  is_estimate: boolean;
  notes?: string | null;
  items?: Array<Omit<MealLogItem, 'id' | 'user_id' | 'meal_log_id'>>;
}

export interface UpdateMealLogPatch {
  servings?: number;
  status?: MealLogStatus;
  source_kind?: MealLogSourceKind;
  title_snapshot?: string;
  kcal_snapshot?: number | null;
  protein_g_snapshot?: number | null;
  carbohydrate_g_snapshot?: number | null;
  fat_g_snapshot?: number | null;
  fibre_g_snapshot?: number | null;
  estimated_cost_eur_snapshot?: number | null;
  is_estimate?: boolean;
  notes?: string | null;
  photo_storage_path?: string | null;
}

export interface SaveTargetInput {
  valid_from: string;
  kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  water_ml: number | null;
  source_kind?: 'manual' | 'excel_guide' | 'pdf_guide';
  notes?: string | null;
}

// M2 Inputs
export interface RecordPurchaseItemInput {
  food_id: string | null;
  food_name_snapshot: string;
  item_category: PurchaseItemCategory;
  substituted_food_id?: string | null;
  quantity: number | null;
  unit: Unit | null;
  package_count?: number | null;
  package_size?: number | null;
  unit_price_eur?: number | null;
  line_total_eur: number;
  is_promo?: boolean;
  linked_plan_week_start?: string | null;
  notes?: string | null;
  add_to_pantry?: boolean;
}

export interface RecordPurchaseInput {
  purchase_date: string; // YYYY-MM-DD
  store_id?: string | null;
  store_name: string;
  purchase_kind: PurchaseKind;
  total_eur: number;
  linked_purchase_id?: string | null;
  source_document_id?: string | null;
  notes?: string | null;
  items: RecordPurchaseItemInput[];
}

export interface UpdatePurchaseInput {
  purchase_date?: string;
  store_name?: string;
  purchase_kind?: PurchaseKind;
  total_eur?: number;
  notes?: string | null;
  items?: RecordPurchaseItemInput[];
}

export interface SaveMonthlyBudgetInput {
  month_key: string; // YYYY-MM
  limit_eur: number;
  warning_threshold_pct: number;
  include_restaurant_in_total: boolean;
  notes?: string | null;
}

// M3 Inputs — Allenamento, Corpo, Giornata
export interface UpsertExerciseInput {
  id?: string;
  name: string;
  muscle_group: string;
  load_type: ExerciseLoadType;
  notes?: string | null;
}

export interface UpsertWorkoutTemplateExerciseInput {
  exercise_id?: string;
  exercise_name: string;
  muscle_group?: string;
  sort_order: number;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  initial_load_kg: number | null;
  load_type: ExerciseLoadType;
  rest_seconds: number;
  notes?: string | null;
}

export interface UpsertWorkoutTemplateInput {
  id?: string;
  name: string;
  weekdays: number[];
  estimated_minutes: number | null;
  notes?: string | null;
  is_active?: boolean;
  exercises: UpsertWorkoutTemplateExerciseInput[];
}

export interface StartWorkoutSessionInput {
  template_id: string | null;
  template_name_snapshot: string;
  session_date: string;
  notes?: string | null;
  sets: Array<{
    exercise_id: string | null;
    exercise_name_snapshot: string;
    exercise_order: number;
    set_number: number;
    target_reps_label: string | null;
    load_type: ExerciseLoadType;
    reps: number | null;
    load_kg: number | null;
    rest_seconds: number;
    notes?: string | null;
  }>;
}

export interface UpdateWorkoutSessionPatch {
  status?: WorkoutSessionStatus;
  ended_at?: string | null;
  rpe_1_10?: number | null;
  rest_timer_end_at?: string | null;
  rest_timer_duration_sec?: number | null;
  rest_timer_paused_remaining_sec?: number | null;
  notes?: string | null;
}

export interface UpdateWorkoutSetPatch {
  reps?: number | null;
  load_kg?: number | null;
  confirmed?: boolean;
  confirmed_at?: string | null;
  rest_seconds?: number;
  notes?: string | null;
}

export interface AddExtraWorkoutSetInput {
  session_id: string;
  exercise_id: string | null;
  exercise_name_snapshot: string;
  exercise_order: number;
  set_number: number;
  target_reps_label: string | null;
  load_type: ExerciseLoadType;
  reps: number | null;
  load_kg: number | null;
  rest_seconds: number;
}

export interface LogCardioInput {
  log_date: string;
  activity_type: CardioActivityType;
  distance_km: number;
  duration_seconds: number;
  segments_json?: CardioSegment[];
  rpe_1_10?: number | null;
  notes?: string | null;
}

export interface LogBodyMeasurementInput {
  measure_date: string;
  measured_at?: string;
  source_kind: BodyMeasurementSource;
  device_name?: string | null;
  conditions_note?: string | null;
  weight_kg?: number | null;
  body_fat_pct?: number | null;
  measured_fat_mass_kg?: number | null;
  measured_fat_free_mass_kg?: number | null;
  skeletal_muscle_mass_kg?: number | null;
  bmr_kcal?: number | null;
  visceral_level?: number | null;
  waist_cm?: number | null;
  waist_site?: string | null;
  neck_cm?: number | null;
  chest_cm?: number | null;
  hips_cm?: number | null;
  arm_left_relaxed_cm?: number | null;
  arm_right_relaxed_cm?: number | null;
  arm_left_flexed_cm?: number | null;
  arm_right_flexed_cm?: number | null;
  thigh_left_cm?: number | null;
  thigh_right_cm?: number | null;
  calf_left_cm?: number | null;
  calf_right_cm?: number | null;
  notes?: string | null;
}

export interface UploadBodyPhotoInput {
  photo_date: string;
  pose_label: BodyPhotoPose;
  file: Blob;
  file_name: string;
  mime_type: string;
  measurement_id?: string | null;
  notes?: string | null;
}

export interface UpsertDayTemplateInput {
  id?: string;
  name: string;
  template_kind: DayTemplateKind;
  blocks_json: DayTemplateBlock[];
  notes?: string | null;
}

export interface UpsertDayActivityInput {
  id?: string;
  activity_date: string | null;
  title: string;
  category: string;
  time_bucket: DayTimeBucket;
  start_time?: string | null;
  duration_minutes?: number | null;
  is_fixed?: boolean;
  parent_activity_id?: string | null;
  is_priority?: boolean;
  priority_rank?: number | null;
  status?: DayActivityStatus;
  completed_at?: string | null;
  sort_order?: number;
  recurrence_rule?: string | null;
  notes?: string | null;
}

// M4 Inputs — Documenti avanzati, foto ricette/pasti, AI opzionale e Sociale
export interface ArchiveDocumentInput {
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  status: DocumentRecord['status'];
  destination: string;
  parser_version: string | null;
  metadata_json: Record<string, unknown>;
  file_blob?: Blob | null;
}

export interface AiReceiptExtractionResult {
  ai_enabled: boolean;
  cached?: boolean;
  model_used?: string;
  error?: string;
  extraction?: {
    store_name: string | null;
    purchase_date: string | null;
    document_total_eur: number | null;
    ambiguous_fields: string[];
    lines: Array<{
      original_description: string;
      quantity: number | null;
      unit: 'g' | 'ml' | 'pz' | null;
      unit_price_eur: number | null;
      line_total_eur: number;
      is_discount_or_refund: boolean;
      ambiguous_fields: string[];
    }>;
  };
}

export interface AiMealPlanExtractionInput {
  documentId?: string;
  rawTextPayload?: string;
  fileName: string;
  fileSha256: string;
  sizeBytes: number;
}

export interface AiMealPlanExtractionResult {
  ai_enabled: boolean;
  cached?: boolean;
  model_used?: string | null;
  error?: string;
  extraction?: Record<string, unknown>;
}

export interface AiWorkoutExtractionInput {
  documentIds?: string[];
  sourceUrl?: string;
  rawTextPayload?: string;
  sourceLabel: string;
}

export interface AiWorkoutExtractionResult {
  ai_enabled: boolean;
  powered_by?: 'gemini_ai' | 'deterministic_hevy' | 'deterministic_url_text';
  cached?: boolean;
  model_used?: string | null;
  extracted_text?: string;
  error?: string;
  extraction?: Record<string, unknown>;
}

export interface PublishSharedItemInput {
  category: SharingCategory;
  title: string;
  summary_text: string;
  payload_json: Record<string, unknown>;
  recipe_snapshot?: {
    recipe_title: string;
    recipe_category: string;
    servings: number;
    prep_minutes: number | null;
    logistics_label: string;
    requires_fridge: boolean;
    requires_microwave: boolean;
    preparation_notes: string | null;
    totals_json: {
      kcal: number;
      protein_g: number;
      carbohydrate_g: number;
      fat_g: number;
      fibre_g: number;
      planned_cost_eur?: number | null;
    };
    ingredients_json: SharedRecipeIngredientSnapshot[];
  } | null;
}

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  meals_enabled: false,
  meal_times: {
    colazione: '08:00',
    spuntino: '11:00',
    pranzo: '13:00',
    merenda: '16:30',
    cena: '20:00',
  },
  water_enabled: false,
  water_times: ['10:30', '15:30', '18:30'],
  workout_enabled: false,
  workout_time: '18:00',
  sunday_summary_enabled: false,
  sunday_summary_time: '19:30',
  budget_alerts_enabled: false,
  discreet_lockscreen_text: true,
};

export interface RitmoRepository {
  readonly mode: 'supabase' | 'local_sandbox';

  loadDataset(userId: string, fallbackDisplayName?: string): Promise<UserDataset>;

  updateProfile(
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
  ): Promise<Profile>;

  saveTarget(userId: string, input: SaveTargetInput): Promise<NutritionTarget>;

  upsertFood(userId: string, input: UpsertFoodInput): Promise<Food>;
  deleteFood(userId: string, foodId: string): Promise<void>;

  upsertRecipe(
    userId: string,
    input: UpsertRecipeInput,
  ): Promise<{ recipe: Recipe; ingredients: RecipeIngredient[] }>;
  deleteRecipe(userId: string, recipeId: string): Promise<void>;

  confirmExcelImport(
    userId: string,
    mutationId: string,
    preview: ExcelImportPreview,
    options: ConfirmExcelImportOptions,
  ): Promise<ConfirmExcelImportResult>;

  recordCancelledDocument(
    userId: string,
    preview: ExcelImportPreview,
  ): Promise<DocumentRecord>;

  deleteDocument(userId: string, documentId: string): Promise<void>;

  updatePlannedMeal(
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
  ): Promise<PlannedMeal>;

  addPlannedMeal(
    userId: string,
    input: {
      meal_plan_id?: string | null;
      plan_date: string;
      weekday_index: number;
      day_context: string;
      slot_type: MealSlot;
      slot_order: number;
      scheduled_time: string | null;
      recipe_id: string | null;
      servings: number;
      custom_title?: string | null;
      notes?: string | null;
    },
  ): Promise<PlannedMeal>;

  deletePlannedMeal(userId: string, plannedMealId: string): Promise<void>;

  logMeal(
    userId: string,
    mutationId: string,
    input: LogMealInput,
  ): Promise<{ mealLog: MealLog; deduplicated: boolean }>;

  updateMealLog(
    userId: string,
    mealLogId: string,
    patch: UpdateMealLogPatch,
  ): Promise<MealLog>;

  deleteMealLog(userId: string, mealLogId: string): Promise<void>;

  recordWaterEvent(
    userId: string,
    mutationId: string,
    eventDate: string,
    amountMl: number,
    reversesEventId?: string | null,
  ): Promise<{ event: WaterEvent; deduplicated: boolean }>;

  // M2: Acquisti datati, dispensa, budget e sostituzioni
  recordPurchase(
    userId: string,
    mutationId: string,
    input: RecordPurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[]; deduplicated: boolean }>;

  updatePurchase(
    userId: string,
    purchaseId: string,
    input: UpdatePurchaseInput,
  ): Promise<{ purchase: Purchase; items: PurchaseItem[] }>;

  deletePurchase(userId: string, purchaseId: string): Promise<void>;

  adjustPantryStock(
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
  ): Promise<{ movement: PantryMovement; deduplicated: boolean }>;

  saveMonthlyBudget(userId: string, input: SaveMonthlyBudgetInput): Promise<MonthlyBudget>;

  applySubstituteToFutureMeals(
    userId: string,
    fromDateIso: string,
    originalFoodId: string,
    substituteFoodId: string,
  ): Promise<{ updatedMealsCount: number }>;

  // M3: Allenamento
  upsertExercise(userId: string, input: UpsertExerciseInput): Promise<Exercise>;

  upsertWorkoutTemplate(
    userId: string,
    input: UpsertWorkoutTemplateInput,
  ): Promise<{ template: WorkoutTemplate; exercises: WorkoutTemplateExercise[] }>;

  deleteWorkoutTemplate(userId: string, templateId: string): Promise<void>;

  startWorkoutSession(
    userId: string,
    mutationId: string,
    input: StartWorkoutSessionInput,
  ): Promise<{ session: WorkoutSession; sets: WorkoutSet[]; deduplicated: boolean }>;

  updateWorkoutSession(
    userId: string,
    sessionId: string,
    patch: UpdateWorkoutSessionPatch,
  ): Promise<WorkoutSession>;

  updateWorkoutSet(
    userId: string,
    setId: string,
    patch: UpdateWorkoutSetPatch,
  ): Promise<WorkoutSet>;

  addExtraWorkoutSet(userId: string, input: AddExtraWorkoutSetInput): Promise<WorkoutSet>;

  deleteWorkoutSet(userId: string, setId: string): Promise<void>;

  deleteWorkoutSession(userId: string, sessionId: string): Promise<void>;

  logCardio(
    userId: string,
    mutationId: string,
    input: LogCardioInput,
  ): Promise<{ log: CardioLog; deduplicated: boolean }>;

  deleteCardioLog(userId: string, logId: string): Promise<void>;

  // M3: Corpo (zero coupling con target nutrizionali!)
  logBodyMeasurement(
    userId: string,
    mutationId: string,
    input: LogBodyMeasurementInput,
  ): Promise<{ measurement: BodyMeasurement; deduplicated: boolean }>;

  updateBodyMeasurement(
    userId: string,
    measurementId: string,
    input: Partial<LogBodyMeasurementInput>,
  ): Promise<BodyMeasurement>;

  deleteBodyMeasurement(userId: string, measurementId: string): Promise<void>;

  uploadBodyPhoto(userId: string, input: UploadBodyPhotoInput): Promise<BodyPhoto>;

  getBodyPhotoUrl(userId: string, storagePath: string): Promise<string | null>;

  deleteBodyPhoto(userId: string, photoId: string): Promise<void>;

  // M3: Giornata
  upsertDayTemplate(userId: string, input: UpsertDayTemplateInput): Promise<DayTemplate>;

  deleteDayTemplate(userId: string, templateId: string): Promise<void>;

  applyDayTemplate(
    userId: string,
    dateIso: string,
    blocks: DayTemplateBlock[],
  ): Promise<DayActivity[]>;

  upsertDayActivity(userId: string, input: UpsertDayActivityInput): Promise<DayActivity>;

  deleteDayActivity(userId: string, activityId: string): Promise<void>;

  setDayActivityPriority(
    userId: string,
    activityId: string,
    isPriority: boolean,
    replaceActivityId?: string | null,
  ): Promise<void>;

  reorderDayActivities(
    userId: string,
    updates: Array<{ id: string; sort_order: number }>,
  ): Promise<void>;

  // M4: Archivio documenti avanzato, foto ricette/pasti e AI opzionale
  archiveDocument(userId: string, input: ArchiveDocumentInput): Promise<DocumentRecord>;

  updateDocumentMetadata(
    userId: string,
    documentId: string,
    patch: { status?: DocumentRecord['status']; metadata_json?: Record<string, unknown> },
  ): Promise<DocumentRecord>;

  getDocumentDownloadUrl(userId: string, storagePath: string): Promise<string | null>;

  uploadRecipePhoto(
    userId: string,
    recipeId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string>;

  removeRecipePhoto(userId: string, recipeId: string): Promise<void>;

  uploadMealLogPhoto(
    userId: string,
    mealLogId: string,
    file: Blob,
    fileName: string,
    mimeType: string,
  ): Promise<string>;

  removeMealLogPhoto(userId: string, mealLogId: string): Promise<void>;

  getPrivateMediaUrl(userId: string, storagePath: string): Promise<string | null>;

  requestAiReceiptExtraction(
    userId: string,
    documentId: string,
  ): Promise<AiReceiptExtractionResult>;

  requestAiMealPlanExtraction(
    userId: string,
    input: AiMealPlanExtractionInput,
  ): Promise<AiMealPlanExtractionResult>;

  requestAiWorkoutExtraction(
    userId: string,
    input: AiWorkoutExtractionInput,
  ): Promise<AiWorkoutExtractionResult>;

  // M4: Sociale (profilo minimo, inviti, amicizie, blocchi, 5 switch, feed, applausi, commenti, copia ricetta)
  upsertSocialProfile(
    userId: string,
    input: { username: string; display_name: string },
  ): Promise<SocialProfile>;

  rotateFriendCode(userId: string): Promise<SocialProfile>;

  updateSharingPreferences(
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
  ): Promise<SharingPreferences>;

  searchSocialProfiles(userId: string, query: string): Promise<SocialSearchResult[]>;

  sendFriendRequestByUserId(userId: string, recipientUserId: string): Promise<FriendRequest>;

  sendFriendRequestByCode(userId: string, friendCode: string): Promise<FriendRequest>;

  respondFriendRequest(
    userId: string,
    requestId: string,
    action: 'accept' | 'reject' | 'cancel',
  ): Promise<void>;

  removeFriendship(userId: string, otherUserId: string): Promise<void>;

  blockUser(userId: string, blockedUserId: string): Promise<void>;

  unblockUser(userId: string, blockedUserId: string): Promise<void>;

  publishSharedItem(userId: string, input: PublishSharedItemInput): Promise<SharedItem>;

  revokeSharedItem(userId: string, sharedItemId: string): Promise<void>;

  toggleReaction(userId: string, sharedItemId: string): Promise<{ active: boolean }>;

  addComment(userId: string, sharedItemId: string, body: string): Promise<Comment>;

  updateComment(userId: string, commentId: string, body: string): Promise<Comment>;

  deleteComment(userId: string, commentId: string): Promise<void>;

  copySharedRecipe(
    userId: string,
    sharedItemId: string,
    mutationId: string,
  ): Promise<{ recipe_id: string; ingredients_copied: number; new_foods_created: number; deduplicated: boolean }>;

  // M5: Revisione conflitti (O04), Web Push per dispositivo (N02–N04), Ripristino backup (E02–E03) e Cancellazione (E04)
  checkPurchaseRevision(
    userId: string,
    purchaseId: string,
    expectedRevision: number | null,
  ): Promise<RevisionCheckResult>;

  upsertPushSubscription(
    userId: string,
    input: {
      endpoint: string;
      p256dh: string;
      auth: string;
      device_label: string;
      platform: PushSubscriptionRecord['platform'];
      user_agent: string | null;
    },
  ): Promise<PushSubscriptionRecord>;

  deletePushSubscription(userId: string, subscriptionId: string): Promise<void>;

  sendTestPushNotification(
    userId: string,
    subscriptionId?: string,
  ): Promise<{ ok: boolean; sent: number; failed: number; message: string }>;

  restoreFromBackup(
    userId: string,
    backup: RitmoBackupFile,
    mode: 'merge' | 'replace',
  ): Promise<{ addedSummary: Record<string, number>; mediaRestored: number }>;

  purgeUserAppData(
    userId: string,
    confirmationPhrase: string,
  ): Promise<{ purged_app_data: boolean; account_retained: boolean }>;

  deleteUserAccount(
    userId: string,
    input: { confirmationPhrase: string; password?: string },
  ): Promise<{ deleted_account: boolean; storage_files_removed: number; message: string }>;
}

export function createEmptyUserDataset(userId: string, displayName = ''): UserDataset {
  const now = new Date().toISOString();
  return {
    profile: {
      id: userId,
      display_name: displayName,
      timezone: DEFAULT_TIMEZONE,
      birth_year: null,
      height_cm: null,
      activity_level: null,
      descriptive_goal: null,
      theme_preference: 'light',
      onboarding_completed_at: null,
      reminder_preferences_json: { ...DEFAULT_REMINDER_PREFERENCES },
      custom_day_categories_json: [...DEFAULT_DAY_CATEGORIES],
      revision: 1,
      created_at: now,
      updated_at: now,
    },
    targets: [],
    foods: [],
    recipes: [],
    recipeIngredients: [],
    mealPlans: [],
    plannedMeals: [],
    mealLogs: [],
    waterEvents: [],
    documents: [],
    importJobs: [],
    stores: [],
    purchases: [],
    purchaseItems: [],
    pantryMovements: [],
    monthlyBudgets: [],
    exercises: [],
    workoutTemplates: [],
    workoutTemplateExercises: [],
    workoutSessions: [],
    workoutSets: [],
    cardioLogs: [],
    bodyMeasurements: [],
    bodyPhotos: [],
    dayTemplates: [],
    dayActivities: [],
    socialProfile: null,
    sharingPreferences: createDefaultSharingPreferences(userId),
    friendRequests: [],
    friendships: [],
    blocks: [],
    sharedItems: [],
    sharedRecipeItems: [],
    reactions: [],
    comments: [],
    pushSubscriptions: [],
    lastSyncedAt: now,
  };
}
