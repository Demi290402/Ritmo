import type {
  DocumentRecord,
  Food,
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
  Purchase,
  PurchaseItem,
  PurchaseItemCategory,
  PurchaseKind,
  Recipe,
  RecipeIngredient,
  Unit,
  UserDataset,
  WaterEvent,
} from '../domain/types';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import { DEFAULT_TIMEZONE } from '../domain/dates';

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
    lastSyncedAt: now,
  };
}
