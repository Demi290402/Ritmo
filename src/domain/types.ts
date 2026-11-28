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
  reminder_preferences_json?: ReminderPreferences;
  custom_day_categories_json?: string[];
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface ReminderPreferences {
  meals_enabled: boolean;
  meal_times: Record<string, string>; // es. { colazione: '08:00', pranzo: '13:00', cena: '20:00' }
  water_enabled: boolean;
  water_times: string[]; // es. ['10:30', '15:30', '18:30']
  workout_enabled: boolean;
  workout_time: string;
  sunday_summary_enabled: boolean;
  sunday_summary_time: string;
  budget_alerts_enabled: boolean;
  discreet_lockscreen_text: boolean;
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
  photo_storage_path?: string | null;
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

export type PendingMutationStatus =
  | 'queued'
  | 'syncing'
  | 'conflict'
  | 'auth_required'
  | 'failed';

export interface PendingMutation {
  mutation_id: string;
  user_id: string;
  mutation_type: string;
  payload: Record<string, unknown>;
  entity_id?: string | null;
  expected_revision?: number | null;
  label?: string;
  status?: PendingMutationStatus;
  created_at: string;
  attempts: number;
  last_error: string | null;
}

export interface SyncConflict {
  id: string;
  user_id: string;
  mutation_id: string;
  entity_type: 'purchase' | 'meal_log' | 'budget' | 'day_activity';
  entity_id: string;
  entity_label: string;
  local_expected_revision: number | null;
  server_revision: number | null;
  local_summary: string;
  server_summary: string;
  local_payload: Record<string, unknown>;
  server_snapshot: Record<string, unknown> | null;
  detected_at: string;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string;
  platform: 'ios_pwa' | 'android_web' | 'desktop_web' | 'web';
  user_agent: string | null;
  is_active: boolean;
  failure_count: number;
  last_error: string | null;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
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

// =============================================================================
// M3: ALLENAMENTO, CORPO E GIORNATA
// =============================================================================

export type ExerciseLoadType =
  | 'external_total'
  | 'dumbbell_per_hand'
  | 'bodyweight'
  | 'assisted'
  | 'machine';

export type WorkoutSessionStatus = 'in_progress' | 'paused' | 'completed' | 'abandoned';

export type CardioActivityType =
  | 'running'
  | 'walking'
  | 'cycling'
  | 'rowing'
  | 'swimming'
  | 'mixed'
  | 'other';

export interface Exercise {
  id: string;
  user_id: string;
  name: string;
  normalized_name: string;
  muscle_group: string;
  load_type: ExerciseLoadType;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface WorkoutTemplate {
  id: string;
  user_id: string;
  name: string;
  /** 0 = Lunedì .. 6 = Domenica */
  weekdays: number[];
  estimated_minutes: number | null;
  notes: string | null;
  is_active: boolean;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface WorkoutTemplateExercise {
  id: string;
  user_id: string;
  template_id: string;
  exercise_id: string;
  sort_order: number;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  initial_load_kg: number | null;
  load_type: ExerciseLoadType;
  rest_seconds: number;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface WorkoutSession {
  id: string;
  user_id: string;
  template_id: string | null;
  template_name_snapshot: string;
  session_date: string; // YYYY-MM-DD
  started_at: string; // ISO UTC
  ended_at: string | null;
  status: WorkoutSessionStatus;
  rpe_1_10: number | null;
  rest_timer_end_at: string | null;
  rest_timer_duration_sec: number | null;
  rest_timer_paused_remaining_sec: number | null;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface WorkoutSet {
  id: string;
  user_id: string;
  session_id: string;
  exercise_id: string | null;
  exercise_name_snapshot: string;
  exercise_order: number;
  set_number: number;
  target_reps_label: string | null;
  load_type: ExerciseLoadType;
  reps: number | null;
  /** null = carico non indicato / corpo libero; 0 = esplicito zero kg */
  load_kg: number | null;
  confirmed: boolean;
  confirmed_at: string | null;
  rest_seconds: number;
  is_extra_set: boolean;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface CardioSegment {
  label: string;
  activity_type: 'running' | 'walking' | 'cycling' | 'rowing' | 'swimming' | 'other';
  distance_km: number;
  duration_seconds: number;
}

export interface CardioLog {
  id: string;
  user_id: string;
  log_date: string; // YYYY-MM-DD
  activity_type: CardioActivityType;
  distance_km: number;
  duration_seconds: number;
  segments_json: CardioSegment[];
  rpe_1_10: number | null;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export type BodyMeasurementSource = 'manual' | 'bia_inbody' | 'caliper' | 'professional';

export interface BodyMeasurement {
  id: string;
  user_id: string;
  measure_date: string; // YYYY-MM-DD
  measured_at: string; // ISO UTC
  source_kind: BodyMeasurementSource;
  device_name: string | null;
  conditions_note: string | null;
  weight_kg: number | null;
  body_fat_pct: number | null;
  measured_fat_mass_kg: number | null;
  measured_fat_free_mass_kg: number | null;
  skeletal_muscle_mass_kg: number | null;
  bmr_kcal: number | null;
  visceral_level: number | null;
  waist_cm: number | null;
  waist_site: string | null;
  neck_cm: number | null;
  chest_cm: number | null;
  hips_cm: number | null;
  arm_left_relaxed_cm: number | null;
  arm_right_relaxed_cm: number | null;
  arm_left_flexed_cm: number | null;
  arm_right_flexed_cm: number | null;
  thigh_left_cm: number | null;
  thigh_right_cm: number | null;
  calf_left_cm: number | null;
  calf_right_cm: number | null;
  notes: string | null;
  client_mutation_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export type BodyPhotoPose = 'front' | 'side' | 'back' | 'other';

export interface BodyPhoto {
  id: string;
  user_id: string;
  photo_date: string; // YYYY-MM-DD
  taken_at: string;
  pose_label: BodyPhotoPose;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  measurement_id: string | null;
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export type DayTimeBucket = 'morning' | 'afternoon' | 'evening' | 'inbox';
export type DayActivityStatus = 'todo' | 'done' | 'postponed';
export type DayTemplateKind = 'office' | 'home_study' | 'weekend' | 'custom';

export interface DayTemplateBlock {
  temp_id: string;
  title: string;
  category: string;
  time_bucket: DayTimeBucket;
  start_time: string | null; // HH:MM
  duration_minutes: number | null;
  is_fixed: boolean;
  parent_temp_id?: string | null;
  notes?: string | null;
}

export interface DayTemplate {
  id: string;
  user_id: string;
  name: string;
  template_kind: DayTemplateKind;
  blocks_json: DayTemplateBlock[];
  notes: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface DayActivity {
  id: string;
  user_id: string;
  activity_date: string | null; // YYYY-MM-DD oppure null se inbox generale
  title: string;
  category: string;
  time_bucket: DayTimeBucket;
  start_time: string | null; // HH:MM
  duration_minutes: number | null;
  is_fixed: boolean;
  parent_activity_id: string | null;
  is_priority: boolean;
  priority_rank: number | null;
  status: DayActivityStatus;
  completed_at: string | null;
  sort_order: number;
  recurrence_rule: string | null;
  notes: string | null;
  client_mutation_id: string | null;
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
  // M3
  exercises: Exercise[];
  workoutTemplates: WorkoutTemplate[];
  workoutTemplateExercises: WorkoutTemplateExercise[];
  workoutSessions: WorkoutSession[];
  workoutSets: WorkoutSet[];
  cardioLogs: CardioLog[];
  bodyMeasurements: BodyMeasurement[];
  bodyPhotos: BodyPhoto[];
  dayTemplates: DayTemplate[];
  dayActivities: DayActivity[];
  // M4
  socialProfile: SocialProfile | null;
  sharingPreferences: SharingPreferences;
  friendRequests: FriendRequest[];
  friendships: Friendship[];
  blocks: UserBlock[];
  sharedItems: SharedItem[];
  sharedRecipeItems: SharedRecipeItem[];
  reactions: Reaction[];
  comments: Comment[];
  // M5
  pushSubscriptions?: PushSubscriptionRecord[];
  lastSyncedAt: string | null;
}

// =============================================================================
// M4: PROFILO SOCIALE MINIMO, AMICI, CONDIVISIONI SELETTIVE E SCONTRINI
// =============================================================================

export type SharingCategory =
  | 'workouts_pr'
  | 'recipes_photos'
  | 'consistency'
  | 'weight_trend'
  | 'weekly_plan';

export interface SocialProfile {
  user_id: string;
  username: string;
  normalized_username: string;
  display_name: string;
  avatar_storage_path: string | null;
  friend_code: string;
  friend_code_rotated_at: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface SocialSearchResult {
  user_id: string;
  username: string;
  display_name: string;
}

export interface SharingPreferences {
  user_id: string;
  share_workouts_pr: boolean;
  share_recipes_photos: boolean;
  share_consistency: boolean;
  share_weight_trend: boolean;
  share_weekly_plan: boolean;
  revision: number;
  created_at: string;
  updated_at: string;
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export interface FriendRequest {
  id: string;
  requester_id: string;
  recipient_id: string;
  status: FriendRequestStatus;
  via_code: string | null;
  created_at: string;
  updated_at: string;
  other_username?: string;
  other_display_name?: string;
}

export interface Friendship {
  id: string;
  user_low_id: string;
  user_high_id: string;
  created_by: string;
  created_at: string;
  friend_user_id?: string;
  friend_username?: string;
  friend_display_name?: string;
}

export interface UserBlock {
  id: string;
  blocker_id: string;
  blocked_id: string;
  created_at: string;
  blocked_username?: string;
  blocked_display_name?: string;
}

export interface SharedItem {
  id: string;
  owner_id: string;
  owner_username?: string;
  owner_display_name?: string;
  category: SharingCategory;
  title: string;
  summary_text: string;
  payload_json: Record<string, unknown>;
  revoked_at: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface SharedRecipeIngredientSnapshot {
  food_name: string;
  quantity: number;
  unit: Unit;
  prep_state: PrepState;
  category: string;
  kcal_per_100: number;
  protein_g_per_100: number;
  carbohydrate_g_per_100: number;
  fat_g_per_100: number;
  fibre_g_per_100: number;
}

export interface SharedRecipeItem {
  id: string;
  shared_item_id: string;
  owner_id: string;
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
  created_at: string;
}

export interface Reaction {
  id: string;
  shared_item_id: string;
  user_id: string;
  reaction_type: 'applause';
  created_at: string;
}

export interface Comment {
  id: string;
  shared_item_id: string;
  author_id: string;
  author_username?: string;
  author_display_name?: string;
  body: string;
  created_at: string;
  updated_at: string;
}
