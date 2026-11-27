export type Unit = 'g' | 'ml' | 'pz' | 'porzione';

export type PrepState = 'crudo' | 'cotto' | 'sgocciolato' | 'edibile' | 'pronto';

export type MealSlot = 'colazione' | 'spuntino' | 'pranzo' | 'merenda' | 'cena' | 'extra';

export type ThemePreference = 'light' | 'dark' | 'system';

export type MealLogStatus = 'consumed' | 'skipped';

export type MealLogSourceKind = 'planned' | 'modified' | 'single_food' | 'eating_out';

export type DayComplianceStatus =
  | 'not_logged'
  | 'partial'
  | 'complete'
  | 'skipped'
  | 'logged_without_plan'
  | 'future'
  | 'before_plan';

export interface MacroTotals {
  kcal: number;
  protein_g: number;
  carbohydrate_g: number;
  fat_g: number;
  fibre_g: number;
}

export interface Profile {
  id: string;
  display_name: string;
  timezone: string;
  birth_year: number | null;
  height_cm: number | null;
  activity_level: string | null;
  descriptive_goal: string | null;
  theme_preference: ThemePreference;
  onboarding_completed_at: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface NutritionTarget {
  id: string;
  user_id: string;
  version: number;
  valid_from: string; // YYYY-MM-DD
  valid_to: string | null;
  kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  water_ml: number | null;
  source_kind: 'manual' | 'excel_guide' | 'pdf_guide';
  source_document_id: string | null;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface Food {
  id: string;
  user_id: string;
  external_source_id: string | null;
  name: string;
  unit: Unit;
  kcal_per_100: number;
  protein_g_per_100: number;
  carbohydrate_g_per_100: number;
  fat_g_per_100: number;
  fibre_g_per_100: number;
  /** null = prezzo sconosciuto (non gratuito); 0 = gratuito esplicito */
  package_price_eur: number | null;
  package_usable_quantity: number | null;
  edible_factor: number | null;
  grams_per_piece: number | null;
  density_g_per_ml: number | null;
  category: string;
  brand: string | null;
  store_name: string | null;
  price_date: string | null;
  notes: string | null;
  macro_source: string | null;
  price_source: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface Recipe {
  id: string;
  user_id: string;
  external_source_id: string | null;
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
  image_storage_path: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface RecipeIngredient {
  id: string;
  user_id: string;
  recipe_id: string;
  food_id: string;
  quantity: number;
  unit: Unit;
  prep_state: PrepState;
  sort_order: number;
  revision: number;
}

export interface MealPlan {
  id: string;
  user_id: string;
  name: string;
  start_date: string; // YYYY-MM-DD (lunedì scelto dall'utente)
  is_active: boolean;
  source_document_id: string | null;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface PlannedMeal {
  id: string;
  user_id: string;
  meal_plan_id: string;
  plan_date: string; // YYYY-MM-DD
  weekday_index: number; // 0 = Lunedì .. 6 = Domenica
  day_context: string;
  day_note: string | null;
  slot_type: MealSlot;
  slot_order: number;
  scheduled_time: string | null; // HH:MM
  recipe_id: string | null;
  servings: number;
  custom_title: string | null;
  custom_ingredients_json: Array<{ food_id: string; quantity: number; unit: Unit }> | null;
  notes: string | null;
  revision: number;
}

export interface MealLogItem {
  id: string;
  user_id: string;
  meal_log_id: string;
  food_id: string | null;
  food_name_snapshot: string;
  quantity: number;
  unit: Unit;
  kcal_snapshot: number;
  protein_g_snapshot: number;
  carbohydrate_g_snapshot: number;
  fat_g_snapshot: number;
  fibre_g_snapshot: number;
  estimated_cost_eur_snapshot: number | null;
}

export interface MealLog {
  id: string;
  user_id: string;
  log_date: string; // YYYY-MM-DD
  logged_at: string; // ISO UTC timestamp
  slot_type: MealSlot;
  status: MealLogStatus;
  source_kind: MealLogSourceKind;
  planned_meal_id: string | null;
  is_extra_portion: boolean;
  recipe_id: string | null;
  servings: number;
  title_snapshot: string;
  kcal_snapshot: number | null;
  protein_g_snapshot: number | null;
  carbohydrate_g_snapshot: number | null;
  fat_g_snapshot: number | null;
  fibre_g_snapshot: number | null;
  estimated_cost_eur_snapshot: number | null;
  is_estimate: boolean;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  items?: MealLogItem[];
}

export interface WaterEvent {
  id: string;
  user_id: string;
  event_date: string; // YYYY-MM-DD
  recorded_at: string; // ISO UTC
  amount_ml: number;
  reverses_event_id: string | null;
  client_mutation_id: string | null;
}

export interface DocumentRecord {
  id: string;
  user_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  storage_path: string | null;
  status:
    | 'uploading'
    | 'pending'
    | 'processing'
    | 'to_verify'
    | 'confirmed'
    | 'cancelled'
    | 'error'
    | 'unsupported'
    | 'uploaded';
  destination: string;
  parser_version: string | null;
  metadata_json: Record<string, unknown>;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface ImportJobRecord {
  id: string;
  user_id: string;
  document_id: string;
  parser_version: string;
  status: 'staged' | 'confirmed' | 'cancelled' | 'failed';
  week_start_date: string | null;
  applied_targets: boolean;
  preview_summary_json: Record<string, unknown>;
  result_summary_json: Record<string, unknown>;
  error_message: string | null;
  client_mutation_id: string | null;
  created_at: string;
}

export interface PendingMutation {
  mutation_id: string;
  user_id: string;
  mutation_type: string;
  payload: Record<string, unknown>;
  created_at: string;
  attempts: number;
  last_error: string | null;
}

// =============================================================================
// M2: NEGOZI, ACQUISTI DATATI, DISPENSA E BUDGET MENSILE
// =============================================================================

export type PurchaseKind = 'grocery' | 'restaurant' | 'refund' | 'adjustment';

export type PurchaseItemCategory = 'planned' | 'extra' | 'substitute' | 'unattributed';

export type PantryMovementReason =
  | 'purchase'
  | 'purchase_reversal'
  | 'manual_adjustment'
  | 'consumption'
  | 'waste'
  | 'initial_stock';

export interface Store {
  id: string;
  user_id: string;
  name: string;
  normalized_name: string;
  city: string | null;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface Purchase {
  id: string;
  user_id: string;
  /** Sempre data calendario locale YYYY-MM-DD (mai timestamp soggetto a slittamento fuso) */
  purchase_date: string;
  store_id: string | null;
  store_name_snapshot: string;
  purchase_kind: PurchaseKind;
  total_eur: number;
  linked_purchase_id: string | null;
  source_document_id: string | null;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface PurchaseItem {
  id: string;
  user_id: string;
  purchase_id: string;
  food_id: string | null;
  food_name_snapshot: string;
  item_category: PurchaseItemCategory;
  substituted_food_id: string | null;
  quantity: number | null;
  unit: Unit | null;
  package_count: number | null;
  package_size: number | null;
  /** null = sconosciuto; 0 = gratuito esplicito */
  unit_price_eur: number | null;
  line_total_eur: number;
  is_promo: boolean;
  linked_plan_week_start: string | null;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface PantryMovement {
  id: string;
  user_id: string;
  food_id: string;
  movement_date: string; // YYYY-MM-DD
  delta_quantity: number;
  unit: Unit;
  reason: PantryMovementReason;
  /** Costo per singola unità base (es. €/g o €/ml) al momento del carico acquisto */
  unit_cost_eur: number | null;
  purchase_item_id: string | null;
  notes: string | null;
  client_mutation_id: string | null;
  created_at: string;
}

export interface MonthlyBudget {
  id: string;
  user_id: string;
  month_key: string; // YYYY-MM
  limit_eur: number;
  warning_threshold_pct: number; // default 80
  include_restaurant_in_total: boolean;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface UserDataset {
  profile: Profile;
  targets: NutritionTarget[];
  foods: Food[];
  recipes: Recipe[];
  recipeIngredients: RecipeIngredient[];
  mealPlans: MealPlan[];
  plannedMeals: PlannedMeal[];
  mealLogs: MealLog[];
  waterEvents: WaterEvent[];
  documents: DocumentRecord[];
  importJobs: ImportJobRecord[];
  // M2
  stores: Store[];
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
  pantryMovements: PantryMovement[];
  monthlyBudgets: MonthlyBudget[];
  lastSyncedAt: string | null;
}
