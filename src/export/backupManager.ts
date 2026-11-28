import { createEmptyUserDataset } from '../data/repository';
import { createDefaultSharingPreferences } from '../domain/social';
import type { UserDataset } from '../domain/types';
import type { PrivateMediaEntry } from '../offline/idbStore';

export const RITMO_BACKUP_SCHEMA = 'ritmo_backup';
export const RITMO_BACKUP_VERSION = 1;
export const MAX_BACKUP_MEDIA_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB

export interface BackupMediaPayload {
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  base64: string;
}

export interface RitmoBackupData {
  profile: Pick<
    UserDataset['profile'],
    | 'display_name'
    | 'timezone'
    | 'theme_preference'
    | 'height_cm'
    | 'birth_year'
    | 'activity_level'
    | 'descriptive_goal'
    | 'custom_day_categories_json'
    | 'reminder_preferences_json'
    | 'onboarding_completed_at'
  >;
  targets: UserDataset['targets'];
  foods: UserDataset['foods'];
  recipes: UserDataset['recipes'];
  recipeIngredients: UserDataset['recipeIngredients'];
  mealPlans: UserDataset['mealPlans'];
  plannedMeals: UserDataset['plannedMeals'];
  mealLogs: UserDataset['mealLogs'];
  waterEvents: UserDataset['waterEvents'];
  documents: UserDataset['documents'];
  importJobs: UserDataset['importJobs'];
  stores: UserDataset['stores'];
  purchases: UserDataset['purchases'];
  purchaseItems: UserDataset['purchaseItems'];
  pantryMovements: UserDataset['pantryMovements'];
  monthlyBudgets: UserDataset['monthlyBudgets'];
  exercises: UserDataset['exercises'];
  workoutTemplates: UserDataset['workoutTemplates'];
  workoutTemplateExercises: UserDataset['workoutTemplateExercises'];
  workoutSessions: UserDataset['workoutSessions'];
  workoutSets: UserDataset['workoutSets'];
  cardioLogs: UserDataset['cardioLogs'];
  bodyMeasurements: UserDataset['bodyMeasurements'];
  bodyPhotos: UserDataset['bodyPhotos'];
  dayTemplates: UserDataset['dayTemplates'];
  dayActivities: UserDataset['dayActivities'];
}

export interface RitmoBackupFile {
  schema: typeof RITMO_BACKUP_SCHEMA;
  version: number;
  exported_at: string;
  includes_media: boolean;
  media_declaration: string;
  excluded_by_design: string[];
  counts: BackupEntityCounts;
  data: RitmoBackupData;
  media: BackupMediaPayload[];
}

export interface BackupEntityCounts {
  targets: number;
  foods: number;
  recipes: number;
  plannedMeals: number;
  mealLogs: number;
  waterEvents: number;
  purchases: number;
  pantryMovements: number;
  monthlyBudgets: number;
  workoutTemplates: number;
  workoutSessions: number;
  cardioLogs: number;
  bodyMeasurements: number;
  bodyPhotos: number;
  dayTemplates: number;
  dayActivities: number;
  documents: number;
  mediaFiles: number;
}

export interface BackupRestorePreview {
  backup: RitmoBackupFile;
  versionMigratedFrom: number | null;
  warnings: string[];
  newCountsIfMerge: {
    foods: number;
    recipes: number;
    plannedMeals: number;
    mealLogs: number;
    purchases: number;
    workoutSessions: number;
    bodyMeasurements: number;
    dayActivities: number;
  };
}

export function computeBackupCounts(
  data: RitmoBackupData,
  mediaCount: number,
): BackupEntityCounts {
  return {
    targets: data.targets.length,
    foods: data.foods.length,
    recipes: data.recipes.length,
    plannedMeals: data.plannedMeals.length,
    mealLogs: data.mealLogs.length,
    waterEvents: data.waterEvents.length,
    purchases: data.purchases.length,
    pantryMovements: data.pantryMovements.length,
    monthlyBudgets: data.monthlyBudgets.length,
    workoutTemplates: data.workoutTemplates.length,
    workoutSessions: data.workoutSessions.length,
    cardioLogs: data.cardioLogs.length,
    bodyMeasurements: data.bodyMeasurements.length,
    bodyPhotos: data.bodyPhotos.length,
    dayTemplates: data.dayTemplates.length,
    dayActivities: data.dayActivities.length,
    documents: data.documents.length,
    mediaFiles: mediaCount,
  };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

/**
 * Crea un backup JSON versionato e ripristinabile dei soli dati del proprietario (E02).
 * Esclude sempre credenziali, token invito, sottoscrizioni push e interruttori sociali attivi (SPEC §13).
 */
export async function createVersionedBackup(options: {
  dataset: UserDataset;
  includeMedia: boolean;
  mediaEntries?: PrivateMediaEntry[];
}): Promise<RitmoBackupFile> {
  const { dataset, includeMedia, mediaEntries = [] } = options;

  const data: RitmoBackupData = {
    profile: {
      display_name: dataset.profile.display_name,
      timezone: dataset.profile.timezone,
      theme_preference: dataset.profile.theme_preference,
      height_cm: dataset.profile.height_cm,
      birth_year: dataset.profile.birth_year,
      activity_level: dataset.profile.activity_level,
      descriptive_goal: dataset.profile.descriptive_goal,
      custom_day_categories_json: dataset.profile.custom_day_categories_json,
      reminder_preferences_json: dataset.profile.reminder_preferences_json,
      onboarding_completed_at: dataset.profile.onboarding_completed_at,
    },
    targets: dataset.targets,
    foods: dataset.foods,
    recipes: dataset.recipes,
    recipeIngredients: dataset.recipeIngredients,
    mealPlans: dataset.mealPlans,
    plannedMeals: dataset.plannedMeals,
    mealLogs: dataset.mealLogs,
    waterEvents: dataset.waterEvents,
    documents: dataset.documents,
    importJobs: dataset.importJobs,
    stores: dataset.stores,
    purchases: dataset.purchases,
    purchaseItems: dataset.purchaseItems,
    pantryMovements: dataset.pantryMovements,
    monthlyBudgets: dataset.monthlyBudgets,
    exercises: dataset.exercises,
    workoutTemplates: dataset.workoutTemplates,
    workoutTemplateExercises: dataset.workoutTemplateExercises,
    workoutSessions: dataset.workoutSessions,
    workoutSets: dataset.workoutSets,
    cardioLogs: dataset.cardioLogs,
    bodyMeasurements: dataset.bodyMeasurements,
    bodyPhotos: dataset.bodyPhotos,
    dayTemplates: dataset.dayTemplates,
    dayActivities: dataset.dayActivities,
  };

  const media: BackupMediaPayload[] = [];
  let totalBytes = 0;
  let truncatedMedia = false;

  if (includeMedia) {
    for (const entry of mediaEntries) {
      if (totalBytes + entry.blob.size > MAX_BACKUP_MEDIA_TOTAL_BYTES) {
        truncatedMedia = true;
        continue;
      }
      const b64 = await blobToBase64(entry.blob);
      totalBytes += entry.blob.size;
      media.push({
        storage_path: entry.storage_path,
        mime_type: entry.mime_type,
        size_bytes: entry.blob.size,
        base64: b64,
      });
    }
  }

  const actuallyIncludesMedia = includeMedia && !truncatedMedia;
  const mediaDeclaration = !includeMedia
    ? 'Backup dati (media esclusi)'
    : truncatedMedia
      ? `Backup dati con media parziali (${media.length} file entro 25 MB)`
      : `Backup completo (dati + ${media.length} file media privati inclusi)`;

  return {
    schema: RITMO_BACKUP_SCHEMA,
    version: RITMO_BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    includes_media: actuallyIncludesMedia,
    media_declaration: mediaDeclaration,
    excluded_by_design: [
      'Credenziali, password e sessioni Auth',
      'Interruttori condivisione sociale e contenuti condivisi (restano spenti al ripristino)',
      'Token invito amici e sottoscrizioni Web Push dei dispositivi',
      'Dati privati di altri utenti o amici',
    ],
    counts: computeBackupCounts(data, media.length),
    data,
    media,
  };
}

function asArray<T>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

/**
 * Valida un file JSON di backup Ritmo e produce un'anteprima con controlli schema e diff (E02, E03).
 */
export function parseAndPreviewBackup(
  rawJsonText: string,
  currentDataset: UserDataset | null,
): BackupRestorePreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new Error('Il file selezionato non è un JSON valido.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Struttura JSON non riconosciuta come backup Ritmo.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schema !== RITMO_BACKUP_SCHEMA) {
    throw new Error(
      'Questo JSON non corrisponde allo schema versionato `ritmo_backup`. Se proviene da una versione precedente non verificata, non viene importato automaticamente senza adattatore dedicato.',
    );
  }

  const version = Number(obj.version ?? 0);
  if (!Number.isInteger(version) || version < 1 || version > RITMO_BACKUP_VERSION) {
    throw new Error(`Versione backup non supportata (trovata v${version}; supportata v${RITMO_BACKUP_VERSION}).`);
  }

  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('Il backup non contiene il blocco `data`.');
  }

  const rawData = obj.data as Record<string, unknown>;
  const empty = createEmptyUserDataset('preview');
  const rawProf = (rawData.profile ?? {}) as Partial<RitmoBackupData['profile']>;

  const normalizedData: RitmoBackupData = {
    profile: {
      display_name: typeof rawProf.display_name === 'string' ? rawProf.display_name : '',
      timezone: typeof rawProf.timezone === 'string' ? rawProf.timezone : empty.profile.timezone,
      theme_preference:
        rawProf.theme_preference === 'dark' || rawProf.theme_preference === 'system'
          ? rawProf.theme_preference
          : 'light',
      height_cm: typeof rawProf.height_cm === 'number' ? rawProf.height_cm : null,
      birth_year: typeof rawProf.birth_year === 'number' ? rawProf.birth_year : null,
      activity_level: typeof rawProf.activity_level === 'string' ? rawProf.activity_level : null,
      descriptive_goal: typeof rawProf.descriptive_goal === 'string' ? rawProf.descriptive_goal : null,
      custom_day_categories_json: Array.isArray(rawProf.custom_day_categories_json)
        ? (rawProf.custom_day_categories_json as string[])
        : empty.profile.custom_day_categories_json,
      reminder_preferences_json:
        rawProf.reminder_preferences_json && typeof rawProf.reminder_preferences_json === 'object'
          ? rawProf.reminder_preferences_json
          : empty.profile.reminder_preferences_json,
      onboarding_completed_at:
        typeof rawProf.onboarding_completed_at === 'string'
          ? rawProf.onboarding_completed_at
          : null,
    },
    targets: asArray(rawData.targets),
    foods: asArray(rawData.foods),
    recipes: asArray(rawData.recipes),
    recipeIngredients: asArray(rawData.recipeIngredients),
    mealPlans: asArray(rawData.mealPlans),
    plannedMeals: asArray(rawData.plannedMeals),
    mealLogs: asArray(rawData.mealLogs),
    waterEvents: asArray(rawData.waterEvents),
    documents: asArray(rawData.documents),
    importJobs: asArray(rawData.importJobs),
    stores: asArray(rawData.stores),
    purchases: asArray(rawData.purchases),
    purchaseItems: asArray(rawData.purchaseItems),
    pantryMovements: asArray(rawData.pantryMovements),
    monthlyBudgets: asArray(rawData.monthlyBudgets),
    exercises: asArray(rawData.exercises),
    workoutTemplates: asArray(rawData.workoutTemplates),
    workoutTemplateExercises: asArray(rawData.workoutTemplateExercises),
    workoutSessions: asArray(rawData.workoutSessions),
    workoutSets: asArray(rawData.workoutSets),
    cardioLogs: asArray(rawData.cardioLogs),
    bodyMeasurements: asArray(rawData.bodyMeasurements),
    bodyPhotos: asArray(rawData.bodyPhotos),
    dayTemplates: asArray(rawData.dayTemplates),
    dayActivities: asArray(rawData.dayActivities),
  };

  const media = asArray<BackupMediaPayload>(obj.media).filter(
    (m) => m && typeof m.storage_path === 'string' && typeof m.base64 === 'string',
  );

  const warnings: string[] = [];
  if (!obj.includes_media) {
    warnings.push(
      'Backup dati senza file media incorporati: verranno ripristinati tutti i dati e i riferimenti, non le immagini binarie.',
    );
  }
  warnings.push(
    'Per sicurezza, il ripristino non riattiva condivisioni Amici, token invito o sottoscrizioni Web Push.',
  );

  const cur = currentDataset ?? empty;
  const countNew = <T extends { id: string }>(incoming: T[], existing: T[]) => {
    const ids = new Set(existing.map((e) => e.id));
    return incoming.filter((item) => !ids.has(item.id)).length;
  };

  const backup: RitmoBackupFile = {
    schema: RITMO_BACKUP_SCHEMA,
    version,
    exported_at: typeof obj.exported_at === 'string' ? obj.exported_at : new Date().toISOString(),
    includes_media: Boolean(obj.includes_media),
    media_declaration:
      typeof obj.media_declaration === 'string'
        ? obj.media_declaration
        : obj.includes_media
          ? 'Backup completo con media'
          : 'Backup dati (media esclusi)',
    excluded_by_design: asArray<string>(obj.excluded_by_design),
    counts: computeBackupCounts(normalizedData, media.length),
    data: normalizedData,
    media,
  };

  return {
    backup,
    versionMigratedFrom: null,
    warnings,
    newCountsIfMerge: {
      foods: countNew(normalizedData.foods, cur.foods),
      recipes: countNew(normalizedData.recipes, cur.recipes),
      plannedMeals: countNew(normalizedData.plannedMeals, cur.plannedMeals),
      mealLogs: countNew(normalizedData.mealLogs, cur.mealLogs),
      purchases: countNew(normalizedData.purchases, cur.purchases),
      workoutSessions: countNew(normalizedData.workoutSessions, cur.workoutSessions),
      bodyMeasurements: countNew(normalizedData.bodyMeasurements, cur.bodyMeasurements),
      dayActivities: countNew(normalizedData.dayActivities, cur.dayActivities),
    },
  };
}

function reown<T extends { user_id: string }>(items: T[], targetUserId: string): T[] {
  return items.map((item) => ({ ...item, user_id: targetUserId }));
}

function mergeById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) {
    if (!map.has(item.id)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeByKey<T>(existing: T[], incoming: T[], keyFn: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of existing) map.set(keyFn(item), item);
  for (const item of incoming) {
    const k = keyFn(item);
    if (!map.has(k)) {
      map.set(k, item);
    }
  }
  return Array.from(map.values());
}

/**
 * Applica un backup validato in modalità `merge` (deduplicato per ID — E03) oppure `replace`.
 * Mantiene strettamente l'identità del proprietario target e lascia tutte le condivisioni sociali spente (SPEC §13).
 */
export function applyBackupToDataset(options: {
  targetUserId: string;
  currentDataset: UserDataset;
  backup: RitmoBackupFile;
  mode: 'merge' | 'replace';
}): { nextDataset: UserDataset; addedSummary: Record<string, number> } {
  const { targetUserId, currentDataset, backup, mode } = options;
  const src = backup.data;
  const now = new Date().toISOString();

  // Riassegna sempre user_id al proprietario autenticato (mai fiducia a ID nel file)
  const incomingTargets = reown(src.targets, targetUserId);
  const incomingFoods = reown(src.foods, targetUserId);
  const incomingRecipes = reown(src.recipes, targetUserId);
  const incomingRecipeIngs = reown(src.recipeIngredients, targetUserId);
  const incomingPlans = reown(src.mealPlans, targetUserId);
  const incomingPlannedMeals = reown(src.plannedMeals, targetUserId);
  const incomingMealLogs = src.mealLogs.map((ml) => ({
    ...ml,
    user_id: targetUserId,
    items: (ml.items ?? []).map((it) => ({ ...it, user_id: targetUserId })),
  }));
  const incomingWater = reown(src.waterEvents, targetUserId);
  const incomingDocs = reown(src.documents, targetUserId);
  const incomingJobs = reown(src.importJobs, targetUserId);
  const incomingStores = reown(src.stores, targetUserId);
  const incomingPurchases = reown(src.purchases, targetUserId);
  const incomingPurchaseItems = reown(src.purchaseItems, targetUserId);
  const incomingPantry = reown(src.pantryMovements, targetUserId);
  const incomingBudgets = reown(src.monthlyBudgets, targetUserId);
  const incomingExercises = reown(src.exercises, targetUserId);
  const incomingWorkoutTemplates = reown(src.workoutTemplates, targetUserId);
  const incomingWorkoutTemplateEx = reown(src.workoutTemplateExercises, targetUserId);
  const incomingSessions = reown(src.workoutSessions, targetUserId);
  const incomingSets = reown(src.workoutSets, targetUserId);
  const incomingCardio = reown(src.cardioLogs, targetUserId);
  const incomingBody = reown(src.bodyMeasurements, targetUserId);
  const incomingBodyPhotos = reown(src.bodyPhotos, targetUserId);
  const incomingDayTemplates = reown(src.dayTemplates, targetUserId);
  const incomingDayActivities = reown(src.dayActivities, targetUserId);

  const baseProfile: UserDataset['profile'] = {
    ...currentDataset.profile,
    id: targetUserId,
    display_name:
      mode === 'replace'
        ? src.profile.display_name || currentDataset.profile.display_name
        : currentDataset.profile.display_name || src.profile.display_name,
    timezone: src.profile.timezone || currentDataset.profile.timezone,
    height_cm:
      mode === 'replace'
        ? src.profile.height_cm
        : currentDataset.profile.height_cm ?? src.profile.height_cm,
    birth_year:
      mode === 'replace'
        ? src.profile.birth_year
        : currentDataset.profile.birth_year ?? src.profile.birth_year,
    activity_level:
      mode === 'replace'
        ? src.profile.activity_level
        : currentDataset.profile.activity_level ?? src.profile.activity_level,
    descriptive_goal:
      mode === 'replace'
        ? src.profile.descriptive_goal
        : currentDataset.profile.descriptive_goal ?? src.profile.descriptive_goal,
    custom_day_categories_json:
      mode === 'replace'
        ? src.profile.custom_day_categories_json
        : Array.from(
            new Set([
              ...(currentDataset.profile.custom_day_categories_json ?? []),
              ...(src.profile.custom_day_categories_json ?? []),
            ]),
          ),
    onboarding_completed_at:
      currentDataset.profile.onboarding_completed_at ?? src.profile.onboarding_completed_at ?? now,
    updated_at: now,
  };

  if (mode === 'replace') {
    const nextDataset: UserDataset = {
      ...createEmptyUserDataset(targetUserId, baseProfile.display_name),
      profile: baseProfile,
      targets: incomingTargets,
      foods: incomingFoods,
      recipes: incomingRecipes,
      recipeIngredients: incomingRecipeIngs,
      mealPlans: incomingPlans,
      plannedMeals: incomingPlannedMeals,
      mealLogs: incomingMealLogs,
      waterEvents: incomingWater,
      documents: incomingDocs,
      importJobs: incomingJobs,
      stores: incomingStores,
      purchases: incomingPurchases,
      purchaseItems: incomingPurchaseItems,
      pantryMovements: incomingPantry,
      monthlyBudgets: incomingBudgets,
      exercises: incomingExercises,
      workoutTemplates: incomingWorkoutTemplates,
      workoutTemplateExercises: incomingWorkoutTemplateEx,
      workoutSessions: incomingSessions,
      workoutSets: incomingSets,
      cardioLogs: incomingCardio,
      bodyMeasurements: incomingBody,
      bodyPhotos: incomingBodyPhotos,
      dayTemplates: incomingDayTemplates,
      dayActivities: incomingDayActivities,
      // Condivisioni sociali sempre spente al ripristino (SPEC §13)
      socialProfile: currentDataset.socialProfile,
      sharingPreferences: createDefaultSharingPreferences(targetUserId),
      friendRequests: currentDataset.friendRequests,
      friendships: currentDataset.friendships,
      blocks: currentDataset.blocks,
      sharedItems: [],
      sharedRecipeItems: [],
      reactions: [],
      comments: [],
      pushSubscriptions: currentDataset.pushSubscriptions ?? [],
      lastSyncedAt: now,
    };

    return {
      nextDataset,
      addedSummary: {
        foods: incomingFoods.length,
        recipes: incomingRecipes.length,
        plannedMeals: incomingPlannedMeals.length,
        mealLogs: incomingMealLogs.length,
        purchases: incomingPurchases.length,
        workoutSessions: incomingSessions.length,
        bodyMeasurements: incomingBody.length,
        dayActivities: incomingDayActivities.length,
      },
    };
  }

  // Modalità MERGE: unione idempotente per ID (ripetere il ripristino non crea duplicati — E03)
  const foods = mergeById(currentDataset.foods, incomingFoods);
  const recipes = mergeById(currentDataset.recipes, incomingRecipes);
  const plannedMeals = mergeById(currentDataset.plannedMeals, incomingPlannedMeals);
  const mealLogs = mergeById(currentDataset.mealLogs, incomingMealLogs);
  const purchases = mergeById(currentDataset.purchases, incomingPurchases);
  const workoutSessions = mergeById(currentDataset.workoutSessions, incomingSessions);
  const bodyMeasurements = mergeById(currentDataset.bodyMeasurements, incomingBody);
  const dayActivities = mergeById(currentDataset.dayActivities, incomingDayActivities);

  const nextDataset: UserDataset = {
    ...currentDataset,
    profile: baseProfile,
    targets: mergeById(currentDataset.targets, incomingTargets),
    foods,
    recipes,
    recipeIngredients: mergeById(currentDataset.recipeIngredients, incomingRecipeIngs),
    mealPlans: mergeById(currentDataset.mealPlans, incomingPlans),
    plannedMeals,
    mealLogs,
    waterEvents: mergeById(currentDataset.waterEvents, incomingWater),
    documents: mergeById(currentDataset.documents, incomingDocs),
    importJobs: mergeById(currentDataset.importJobs, incomingJobs),
    stores: mergeByKey(currentDataset.stores, incomingStores, (s) => s.normalized_name || s.id),
    purchases,
    purchaseItems: mergeById(currentDataset.purchaseItems, incomingPurchaseItems),
    pantryMovements: mergeById(currentDataset.pantryMovements, incomingPantry),
    monthlyBudgets: mergeByKey(currentDataset.monthlyBudgets, incomingBudgets, (b) => b.month_key),
    exercises: mergeByKey(currentDataset.exercises, incomingExercises, (e) => e.normalized_name || e.id),
    workoutTemplates: mergeById(currentDataset.workoutTemplates, incomingWorkoutTemplates),
    workoutTemplateExercises: mergeById(
      currentDataset.workoutTemplateExercises,
      incomingWorkoutTemplateEx,
    ),
    workoutSessions,
    workoutSets: mergeById(currentDataset.workoutSets, incomingSets),
    cardioLogs: mergeById(currentDataset.cardioLogs, incomingCardio),
    bodyMeasurements,
    bodyPhotos: mergeById(currentDataset.bodyPhotos, incomingBodyPhotos),
    dayTemplates: mergeById(currentDataset.dayTemplates, incomingDayTemplates),
    dayActivities,
    // Non riattiva condivisioni sociali o push (SPEC §13)
    sharingPreferences: currentDataset.sharingPreferences,
    lastSyncedAt: now,
  };

  return {
    nextDataset,
    addedSummary: {
      foods: foods.length - currentDataset.foods.length,
      recipes: recipes.length - currentDataset.recipes.length,
      plannedMeals: plannedMeals.length - currentDataset.plannedMeals.length,
      mealLogs: mealLogs.length - currentDataset.mealLogs.length,
      purchases: purchases.length - currentDataset.purchases.length,
      workoutSessions: workoutSessions.length - currentDataset.workoutSessions.length,
      bodyMeasurements: bodyMeasurements.length - currentDataset.bodyMeasurements.length,
      dayActivities: dayActivities.length - currentDataset.dayActivities.length,
    },
  };
}
