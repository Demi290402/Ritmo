import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { DEFAULT_TIMEZONE, getTodayIsoDate } from '../domain/dates';
import { computePantryBalances, pantryAvailableMap, type PantryFoodBalance } from '../domain/shopping';
import type {
  BodyMeasurement,
  BodyPhoto,
  Comment,
  DayActivity,
  DayTemplate,
  DayTemplateBlock,
  DocumentRecord,
  Exercise,
  Food,
  FriendRequest,
  NutritionTarget,
  PantryMovementReason,
  Profile,
  Recipe,
  RecipeIngredient,
  SharedItem,
  SharingPreferences,
  SocialProfile,
  SocialSearchResult,
  ThemePreference,
  Unit,
  UserDataset,
  WorkoutSession,
  WorkoutSet,
} from '../domain/types';
import {
  cleanAuthCallbackUrl,
  getSupabaseClient,
  isSupabaseConfigured,
  mapAuthErrorToItalian,
} from '../data/supabaseClient';
import { LocalSandboxRepository } from '../data/localSandboxRepository';
import { SupabaseRepository } from '../data/supabaseRepository';
import type {
  AddExtraWorkoutSetInput,
  AiReceiptExtractionResult,
  ArchiveDocumentInput,
  ConfirmExcelImportOptions,
  ConfirmExcelImportResult,
  LogBodyMeasurementInput,
  LogCardioInput,
  LogMealInput,
  PublishSharedItemInput,
  RecordPurchaseInput,
  RitmoRepository,
  SaveMonthlyBudgetInput,
  SaveTargetInput,
  StartWorkoutSessionInput,
  UpdateMealLogPatch,
  UpdatePurchaseInput,
  UpdateWorkoutSessionPatch,
  UpdateWorkoutSetPatch,
  UploadBodyPhotoInput,
  UpsertDayActivityInput,
  UpsertDayTemplateInput,
  UpsertExerciseInput,
  UpsertFoodInput,
  UpsertRecipeInput,
  UpsertWorkoutTemplateInput,
} from '../data/repository';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import { clearUserLocalCache, generateUuid, getPendingMutationCount } from '../offline/idbStore';

export interface ActiveSessionUser {
  id: string;
  email: string;
  displayName: string;
  mode: 'supabase' | 'local_sandbox';
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'default' | 'error';
}

export const LOCAL_SANDBOX_ACCOUNTS: ActiveSessionUser[] = [
  {
    id: 'local-user-a',
    email: 'utente-a@locale.ritmo',
    displayName: 'Utente A (locale)',
    mode: 'local_sandbox',
  },
  {
    id: 'local-user-b',
    email: 'utente-b@locale.ritmo',
    displayName: 'Utente B (locale)',
    mode: 'local_sandbox',
  },
  {
    id: 'local-user-c',
    email: 'utente-c@locale.ritmo',
    displayName: 'Utente C (non amico)',
    mode: 'local_sandbox',
  },
];

const LOCAL_SESSION_KEY = 'ritmo_local_sandbox_user_v1';
const THEME_STORAGE_KEY = 'ritmo_theme_pref_v1';

interface AppContextValue {
  user: ActiveSessionUser | null;
  authLoading: boolean;
  dataLoading: boolean;
  isOnline: boolean;
  isSupabaseConfigured: boolean;
  repositoryMode: 'supabase' | 'local_sandbox';
  dataset: UserDataset | null;
  foodsById: Map<string, Food>;
  recipesById: Map<string, Recipe>;
  ingredientsByRecipeId: Map<string, RecipeIngredient[]>;
  pantryBalances: Map<string, PantryFoodBalance>;
  pantryAvailableByFoodId: Map<string, number>;
  activeTarget: NutritionTarget | null;
  todayIso: string;
  timezone: string;
  themePreference: ThemePreference;
  pendingMutationsCount: number;
  toasts: ToastItem[];
  showToast: (message: string, tone?: 'default' | 'error') => void;
  dismissToast: (id: string) => void;
  // Auth
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<string>;
  sendPasswordReset: (email: string) => Promise<void>;
  enterLocalSandbox: (accountId: string) => Promise<void>;
  logout: (options?: { wipeLocalCache?: boolean }) => Promise<void>;
  // Data operations
  refreshDataset: () => Promise<void>;
  updateProfile: (patch: Partial<Profile>) => Promise<void>;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  saveTarget: (input: SaveTargetInput) => Promise<void>;
  upsertFood: (input: UpsertFoodInput) => Promise<Food>;
  deleteFood: (foodId: string) => Promise<void>;
  upsertRecipe: (input: UpsertRecipeInput) => Promise<void>;
  deleteRecipe: (recipeId: string) => Promise<void>;
  confirmExcelImport: (
    preview: ExcelImportPreview,
    options: ConfirmExcelImportOptions,
    mutationId?: string,
  ) => Promise<ConfirmExcelImportResult>;
  cancelExcelImport: (preview: ExcelImportPreview) => Promise<void>;
  deleteDocument: (documentId: string) => Promise<void>;
  updatePlannedMeal: (
    plannedMealId: string,
    patch: Parameters<RitmoRepository['updatePlannedMeal']>[2],
  ) => Promise<void>;
  addPlannedMeal: (input: Parameters<RitmoRepository['addPlannedMeal']>[1]) => Promise<void>;
  deletePlannedMeal: (plannedMealId: string) => Promise<void>;
  logMeal: (input: LogMealInput, mutationId?: string) => Promise<{ deduplicated: boolean }>;
  updateMealLog: (mealLogId: string, patch: UpdateMealLogPatch) => Promise<void>;
  deleteMealLog: (mealLogId: string) => Promise<void>;
  addWater: (dateIso: string, amountMl: number, reversesEventId?: string | null) => Promise<void>;
  // M2: Spesa, dispensa, budget e sostituzioni
  recordPurchase: (input: RecordPurchaseInput, mutationId?: string) => Promise<{ deduplicated: boolean }>;
  updatePurchase: (purchaseId: string, input: UpdatePurchaseInput) => Promise<void>;
  deletePurchase: (purchaseId: string) => Promise<void>;
  adjustPantryStock: (input: {
    food_id: string;
    movement_date: string;
    delta_quantity: number;
    unit: Unit;
    reason: PantryMovementReason;
    notes?: string | null;
  }) => Promise<void>;
  saveMonthlyBudget: (input: SaveMonthlyBudgetInput) => Promise<void>;
  applySubstituteToFutureMeals: (
    fromDateIso: string,
    originalFoodId: string,
    substituteFoodId: string,
  ) => Promise<{ updatedMealsCount: number }>;
  // M3: Allenamento, Corpo e Giornata
  upsertExercise: (input: UpsertExerciseInput) => Promise<Exercise>;
  upsertWorkoutTemplate: (input: UpsertWorkoutTemplateInput) => Promise<void>;
  deleteWorkoutTemplate: (templateId: string) => Promise<void>;
  startWorkoutSession: (
    input: StartWorkoutSessionInput,
    mutationId?: string,
  ) => Promise<{ session: WorkoutSession; deduplicated: boolean }>;
  updateWorkoutSession: (sessionId: string, patch: UpdateWorkoutSessionPatch) => Promise<void>;
  updateWorkoutSet: (setId: string, patch: UpdateWorkoutSetPatch) => Promise<WorkoutSet>;
  addExtraWorkoutSet: (input: AddExtraWorkoutSetInput) => Promise<WorkoutSet>;
  deleteWorkoutSet: (setId: string) => Promise<void>;
  deleteWorkoutSession: (sessionId: string) => Promise<void>;
  logCardio: (input: LogCardioInput, mutationId?: string) => Promise<{ deduplicated: boolean }>;
  deleteCardioLog: (logId: string) => Promise<void>;
  logBodyMeasurement: (
    input: LogBodyMeasurementInput,
    mutationId?: string,
  ) => Promise<{ measurement: BodyMeasurement; deduplicated: boolean }>;
  updateBodyMeasurement: (
    measurementId: string,
    input: Partial<LogBodyMeasurementInput>,
  ) => Promise<void>;
  deleteBodyMeasurement: (measurementId: string) => Promise<void>;
  uploadBodyPhoto: (input: UploadBodyPhotoInput) => Promise<BodyPhoto>;
  getBodyPhotoUrl: (storagePath: string) => Promise<string | null>;
  deleteBodyPhoto: (photoId: string) => Promise<void>;
  upsertDayTemplate: (input: UpsertDayTemplateInput) => Promise<DayTemplate>;
  deleteDayTemplate: (templateId: string) => Promise<void>;
  applyDayTemplate: (dateIso: string, blocks: DayTemplateBlock[]) => Promise<void>;
  upsertDayActivity: (input: UpsertDayActivityInput) => Promise<DayActivity>;
  deleteDayActivity: (activityId: string) => Promise<void>;
  setDayActivityPriority: (
    activityId: string,
    isPriority: boolean,
    replaceActivityId?: string | null,
  ) => Promise<void>;
  reorderDayActivities: (updates: Array<{ id: string; sort_order: number }>) => Promise<void>;
  // M4: Documenti avanzati, foto ricette/pasti, AI opzionale e Sociale
  archiveDocument: (input: ArchiveDocumentInput) => Promise<DocumentRecord>;
  updateDocumentMetadata: (
    documentId: string,
    patch: { status?: DocumentRecord['status']; metadata_json?: Record<string, unknown> },
  ) => Promise<DocumentRecord>;
  getDocumentDownloadUrl: (storagePath: string) => Promise<string | null>;
  uploadRecipePhoto: (recipeId: string, file: Blob, fileName: string, mimeType: string) => Promise<string>;
  removeRecipePhoto: (recipeId: string) => Promise<void>;
  uploadMealLogPhoto: (mealLogId: string, file: Blob, fileName: string, mimeType: string) => Promise<string>;
  removeMealLogPhoto: (mealLogId: string) => Promise<void>;
  getPrivateMediaUrl: (storagePath: string) => Promise<string | null>;
  requestAiReceiptExtraction: (documentId: string) => Promise<AiReceiptExtractionResult>;
  upsertSocialProfile: (input: { username: string; display_name: string }) => Promise<SocialProfile>;
  rotateFriendCode: () => Promise<SocialProfile>;
  updateSharingPreferences: (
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
  ) => Promise<void>;
  searchSocialProfiles: (query: string) => Promise<SocialSearchResult[]>;
  sendFriendRequestByUserId: (recipientUserId: string) => Promise<FriendRequest>;
  sendFriendRequestByCode: (friendCode: string) => Promise<FriendRequest>;
  respondFriendRequest: (requestId: string, action: 'accept' | 'reject' | 'cancel') => Promise<void>;
  removeFriendship: (otherUserId: string) => Promise<void>;
  blockUser: (blockedUserId: string) => Promise<void>;
  unblockUser: (blockedUserId: string) => Promise<void>;
  publishSharedItem: (input: PublishSharedItemInput) => Promise<SharedItem>;
  revokeSharedItem: (sharedItemId: string) => Promise<void>;
  toggleReaction: (sharedItemId: string) => Promise<{ active: boolean }>;
  addComment: (sharedItemId: string, body: string) => Promise<Comment>;
  updateComment: (commentId: string, body: string) => Promise<Comment>;
  deleteComment: (commentId: string) => Promise<void>;
  copySharedRecipe: (
    sharedItemId: string,
    mutationId?: string,
  ) => Promise<{
    recipe_id: string;
    ingredients_copied: number;
    new_foods_created: number;
    deduplicated: boolean;
  }>;
}

const AppContext = createContext<AppContextValue | null>(null);

function applyThemeToDocument(pref: ThemePreference) {
  if (typeof document === 'undefined') return;
  const resolved =
    pref === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : pref;
  document.documentElement.setAttribute('data-theme', resolved);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ActiveSessionUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataset, setDataset] = useState<UserDataset | null>(null);
  const [pendingMutationsCount, setPendingMutationsCount] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_STORAGE_KEY) : null;
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'light';
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    const id = generateUuid();
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const localRepo = useMemo(() => new LocalSandboxRepository(), []);
  const supabaseRepo = useMemo(() => {
    const client = getSupabaseClient();
    return client ? new SupabaseRepository(client) : null;
  }, []);

  const activeRepo: RitmoRepository = useMemo(() => {
    if (user?.mode === 'supabase' && supabaseRepo) return supabaseRepo;
    return localRepo;
  }, [user, supabaseRepo, localRepo]);

  // Monitor online/offline state
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Apply theme preference
  useEffect(() => {
    applyThemeToDocument(themePreference);
    if (themePreference === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = () => applyThemeToDocument('system');
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    return undefined;
  }, [themePreference]);

  // Initialize Auth session (Supabase if configured, or restore explicit local sandbox session)
  useEffect(() => {
    let mounted = true;
    const client = getSupabaseClient();

    async function init() {
      try {
        if (client) {
          const { data } = await client.auth.getSession();
          cleanAuthCallbackUrl();
          if (mounted && data.session?.user) {
            const u = data.session.user;
            setUser({
              id: u.id,
              email: u.email ?? '',
              displayName:
                (u.user_metadata?.full_name as string) ||
                (u.user_metadata?.name as string) ||
                u.email?.split('@')[0] ||
                '',
              mode: 'supabase',
            });
            setAuthLoading(false);
            return;
          }
        }

        // Ripristina sessione sandbox locale solo se Supabase NON è configurato
        if (!client) {
          const savedLocalId = localStorage.getItem(LOCAL_SESSION_KEY);
          if (mounted && savedLocalId) {
            const found = LOCAL_SANDBOX_ACCOUNTS.find((a) => a.id === savedLocalId);
            if (found) {
              setUser(found);
            }
          }
        } else {
          localStorage.removeItem(LOCAL_SESSION_KEY);
        }
      } finally {
        if (mounted) setAuthLoading(false);
      }
    }

    init();

    if (client) {
      const { data: listener } = client.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          cleanAuthCallbackUrl();
          if (session?.user) {
            localStorage.removeItem(LOCAL_SESSION_KEY);
            setUser({
              id: session.user.id,
              email: session.user.email ?? '',
              displayName:
                (session.user.user_metadata?.full_name as string) ||
                (session.user.user_metadata?.name as string) ||
                session.user.email?.split('@')[0] ||
                '',
              mode: 'supabase',
            });
          }
        } else if (event === 'SIGNED_OUT') {
          setUser((prev) => (prev?.mode === 'supabase' ? null : prev));
          setDataset(null);
        }
      });
      return () => {
        mounted = false;
        listener.subscription.unsubscribe();
      };
    }

    return () => {
      mounted = false;
    };
  }, []);

  const refreshDataset = useCallback(async () => {
    if (!user) {
      setDataset(null);
      setPendingMutationsCount(0);
      return;
    }
    setDataLoading(true);
    try {
      const data = await activeRepo.loadDataset(user.id, user.displayName);
      setDataset(data);
      if (data.profile.theme_preference) {
        setThemePreferenceState(data.profile.theme_preference);
        localStorage.setItem(THEME_STORAGE_KEY, data.profile.theme_preference);
      }
      const pending = await getPendingMutationCount(user.id);
      setPendingMutationsCount(pending);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nel caricamento dati.', 'error');
    } finally {
      setDataLoading(false);
    }
  }, [user, activeRepo, showToast]);

  useEffect(() => {
    refreshDataset();
  }, [refreshDataset]);

  // Derived indexes
  const foodsById = useMemo(
    () => new Map((dataset?.foods ?? []).map((f) => [f.id, f])),
    [dataset?.foods],
  );

  const recipesById = useMemo(
    () => new Map((dataset?.recipes ?? []).map((r) => [r.id, r])),
    [dataset?.recipes],
  );

  const ingredientsByRecipeId = useMemo(() => {
    const map = new Map<string, RecipeIngredient[]>();
    for (const ing of dataset?.recipeIngredients ?? []) {
      const arr = map.get(ing.recipe_id) ?? [];
      arr.push(ing);
      map.set(ing.recipe_id, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.sort_order - b.sort_order);
    }
    return map;
  }, [dataset?.recipeIngredients]);

  const pantryBalances = useMemo(
    () => computePantryBalances(dataset?.pantryMovements ?? [], foodsById),
    [dataset?.pantryMovements, foodsById],
  );

  const pantryAvailableByFoodId = useMemo(
    () => pantryAvailableMap(pantryBalances),
    [pantryBalances],
  );

  const timezone = dataset?.profile.timezone || DEFAULT_TIMEZONE;
  const todayIso = useMemo(() => getTodayIsoDate(timezone), [timezone]);

  const activeTarget = useMemo(() => {
    const list = dataset?.targets ?? [];
    if (list.length === 0) return null;
    const eligible = list.filter((t) => t.valid_from <= todayIso);
    const pool = eligible.length > 0 ? eligible : list;
    return [...pool].sort(
      (a, b) => b.valid_from.localeCompare(a.valid_from) || b.version - a.version,
    )[0];
  }, [dataset?.targets, todayIso]);

  // Auth actions
  const signInWithGoogle = useCallback(async () => {
    const client = getSupabaseClient();
    if (!client) {
      throw new Error('Configura VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.');
    }
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/oggi`,
      },
    });
    if (error) throw new Error(mapAuthErrorToItalian(error.message));
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const client = getSupabaseClient();
    if (!client) {
      throw new Error('Supabase non configurato. Usa .env.local oppure la modalità locale di prova.');
    }
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(mapAuthErrorToItalian(error.message));
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName: string): Promise<string> => {
      const client = getSupabaseClient();
      if (!client) {
        throw new Error('Supabase non configurato.');
      }
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/oggi`,
          data: { full_name: displayName.trim() },
        },
      });
      if (error) throw new Error(mapAuthErrorToItalian(error.message));
      if (!data.session) {
        return 'Account creato. Controlla la tua email per confermare l’indirizzo prima di accedere.';
      }
      return 'Account creato e accesso effettuato.';
    },
    [],
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const client = getSupabaseClient();
    if (!client) {
      throw new Error('Supabase non configurato.');
    }
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/profilo`,
    });
    if (error) throw new Error(mapAuthErrorToItalian(error.message));
  }, []);

  const enterLocalSandbox = useCallback(async (accountId: string) => {
    const found = LOCAL_SANDBOX_ACCOUNTS.find((a) => a.id === accountId);
    if (!found) throw new Error('Account locale non valido.');
    localStorage.setItem(LOCAL_SESSION_KEY, found.id);
    setDataset(null);
    setUser(found);
  }, []);

  const logout = useCallback(
    async (options?: { wipeLocalCache?: boolean }) => {
      if (!user) return;
      const prevUser = user;
      const shouldWipe = options?.wipeLocalCache ?? prevUser.mode === 'supabase';
      if (prevUser.mode === 'supabase') {
        const client = getSupabaseClient();
        if (client) await client.auth.signOut();
      } else {
        localStorage.removeItem(LOCAL_SESSION_KEY);
      }
      // Su Supabase pulisce sempre IndexedDB dell'utente (P07); in sandbox locale su scelta esplicita
      if (shouldWipe) {
        await clearUserLocalCache(prevUser.id);
      }
      setUser(null);
      setDataset(null);
      setPendingMutationsCount(0);
    },
    [user],
  );

  // Mutations
  const requireUser = useCallback(() => {
    if (!user) throw new Error('Sessione utente non attiva.');
    return user;
  }, [user]);

  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      const u = requireUser();
      await activeRepo.updateProfile(u.id, patch);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const setThemePreference = useCallback(
    async (pref: ThemePreference) => {
      setThemePreferenceState(pref);
      localStorage.setItem(THEME_STORAGE_KEY, pref);
      if (user) {
        await activeRepo.updateProfile(user.id, { theme_preference: pref });
        await refreshDataset();
      }
    },
    [user, activeRepo, refreshDataset],
  );

  const saveTarget = useCallback(
    async (input: SaveTargetInput) => {
      const u = requireUser();
      await activeRepo.saveTarget(u.id, input);
      await refreshDataset();
      showToast('Obiettivi salvati con data di validità.');
    },
    [requireUser, activeRepo, refreshDataset, showToast],
  );

  const upsertFood = useCallback(
    async (input: UpsertFoodInput) => {
      const u = requireUser();
      const saved = await activeRepo.upsertFood(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteFood = useCallback(
    async (foodId: string) => {
      const u = requireUser();
      await activeRepo.deleteFood(u.id, foodId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const upsertRecipe = useCallback(
    async (input: UpsertRecipeInput) => {
      const u = requireUser();
      await activeRepo.upsertRecipe(u.id, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteRecipe = useCallback(
    async (recipeId: string) => {
      const u = requireUser();
      await activeRepo.deleteRecipe(u.id, recipeId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const confirmExcelImport = useCallback(
    async (
      preview: ExcelImportPreview,
      options: ConfirmExcelImportOptions,
      mutationId?: string,
    ) => {
      const u = requireUser();
      const res = await activeRepo.confirmExcelImport(
        u.id,
        mutationId ?? generateUuid(),
        preview,
        options,
      );
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const cancelExcelImport = useCallback(
    async (preview: ExcelImportPreview) => {
      const u = requireUser();
      await activeRepo.recordCancelledDocument(u.id, preview);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteDocument = useCallback(
    async (documentId: string) => {
      const u = requireUser();
      await activeRepo.deleteDocument(u.id, documentId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updatePlannedMeal = useCallback(
    async (
      plannedMealId: string,
      patch: Parameters<RitmoRepository['updatePlannedMeal']>[2],
    ) => {
      const u = requireUser();
      await activeRepo.updatePlannedMeal(u.id, plannedMealId, patch);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const addPlannedMeal = useCallback(
    async (input: Parameters<RitmoRepository['addPlannedMeal']>[1]) => {
      const u = requireUser();
      await activeRepo.addPlannedMeal(u.id, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deletePlannedMeal = useCallback(
    async (plannedMealId: string) => {
      const u = requireUser();
      await activeRepo.deletePlannedMeal(u.id, plannedMealId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const logMeal = useCallback(
    async (input: LogMealInput, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.logMeal(u.id, mutationId ?? generateUuid(), input);
      await refreshDataset();
      return { deduplicated: res.deduplicated };
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateMealLog = useCallback(
    async (mealLogId: string, patch: UpdateMealLogPatch) => {
      const u = requireUser();
      await activeRepo.updateMealLog(u.id, mealLogId, patch);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteMealLog = useCallback(
    async (mealLogId: string) => {
      const u = requireUser();
      await activeRepo.deleteMealLog(u.id, mealLogId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const addWater = useCallback(
    async (dateIso: string, amountMl: number, reversesEventId: string | null = null) => {
      const u = requireUser();
      await activeRepo.recordWaterEvent(u.id, generateUuid(), dateIso, amountMl, reversesEventId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const recordPurchase = useCallback(
    async (input: RecordPurchaseInput, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.recordPurchase(u.id, mutationId ?? generateUuid(), input);
      await refreshDataset();
      return { deduplicated: res.deduplicated };
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updatePurchase = useCallback(
    async (purchaseId: string, input: UpdatePurchaseInput) => {
      const u = requireUser();
      await activeRepo.updatePurchase(u.id, purchaseId, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deletePurchase = useCallback(
    async (purchaseId: string) => {
      const u = requireUser();
      await activeRepo.deletePurchase(u.id, purchaseId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const adjustPantryStock = useCallback(
    async (input: {
      food_id: string;
      movement_date: string;
      delta_quantity: number;
      unit: Unit;
      reason: PantryMovementReason;
      notes?: string | null;
    }) => {
      const u = requireUser();
      await activeRepo.adjustPantryStock(u.id, generateUuid(), input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const saveMonthlyBudget = useCallback(
    async (input: SaveMonthlyBudgetInput) => {
      const u = requireUser();
      await activeRepo.saveMonthlyBudget(u.id, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const applySubstituteToFutureMeals = useCallback(
    async (fromDateIso: string, originalFoodId: string, substituteFoodId: string) => {
      const u = requireUser();
      const res = await activeRepo.applySubstituteToFutureMeals(
        u.id,
        fromDateIso,
        originalFoodId,
        substituteFoodId,
      );
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  // M3 callbacks
  const upsertExercise = useCallback(
    async (input: UpsertExerciseInput) => {
      const u = requireUser();
      const ex = await activeRepo.upsertExercise(u.id, input);
      await refreshDataset();
      return ex;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const upsertWorkoutTemplate = useCallback(
    async (input: UpsertWorkoutTemplateInput) => {
      const u = requireUser();
      await activeRepo.upsertWorkoutTemplate(u.id, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteWorkoutTemplate = useCallback(
    async (templateId: string) => {
      const u = requireUser();
      await activeRepo.deleteWorkoutTemplate(u.id, templateId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const startWorkoutSession = useCallback(
    async (input: StartWorkoutSessionInput, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.startWorkoutSession(u.id, mutationId ?? generateUuid(), input);
      await refreshDataset();
      return { session: res.session, deduplicated: res.deduplicated };
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateWorkoutSession = useCallback(
    async (sessionId: string, patch: UpdateWorkoutSessionPatch) => {
      const u = requireUser();
      await activeRepo.updateWorkoutSession(u.id, sessionId, patch);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateWorkoutSet = useCallback(
    async (setId: string, patch: UpdateWorkoutSetPatch) => {
      const u = requireUser();
      const saved = await activeRepo.updateWorkoutSet(u.id, setId, patch);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const addExtraWorkoutSet = useCallback(
    async (input: AddExtraWorkoutSetInput) => {
      const u = requireUser();
      const saved = await activeRepo.addExtraWorkoutSet(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteWorkoutSet = useCallback(
    async (setId: string) => {
      const u = requireUser();
      await activeRepo.deleteWorkoutSet(u.id, setId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteWorkoutSession = useCallback(
    async (sessionId: string) => {
      const u = requireUser();
      await activeRepo.deleteWorkoutSession(u.id, sessionId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const logCardio = useCallback(
    async (input: LogCardioInput, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.logCardio(u.id, mutationId ?? generateUuid(), input);
      await refreshDataset();
      return { deduplicated: res.deduplicated };
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteCardioLog = useCallback(
    async (logId: string) => {
      const u = requireUser();
      await activeRepo.deleteCardioLog(u.id, logId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const logBodyMeasurement = useCallback(
    async (input: LogBodyMeasurementInput, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.logBodyMeasurement(u.id, mutationId ?? generateUuid(), input);
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateBodyMeasurement = useCallback(
    async (measurementId: string, input: Partial<LogBodyMeasurementInput>) => {
      const u = requireUser();
      await activeRepo.updateBodyMeasurement(u.id, measurementId, input);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteBodyMeasurement = useCallback(
    async (measurementId: string) => {
      const u = requireUser();
      await activeRepo.deleteBodyMeasurement(u.id, measurementId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const uploadBodyPhoto = useCallback(
    async (input: UploadBodyPhotoInput) => {
      const u = requireUser();
      const saved = await activeRepo.uploadBodyPhoto(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const getBodyPhotoUrl = useCallback(
    async (storagePath: string) => {
      const u = requireUser();
      return activeRepo.getBodyPhotoUrl(u.id, storagePath);
    },
    [requireUser, activeRepo],
  );

  const deleteBodyPhoto = useCallback(
    async (photoId: string) => {
      const u = requireUser();
      await activeRepo.deleteBodyPhoto(u.id, photoId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const upsertDayTemplate = useCallback(
    async (input: UpsertDayTemplateInput) => {
      const u = requireUser();
      const saved = await activeRepo.upsertDayTemplate(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteDayTemplate = useCallback(
    async (templateId: string) => {
      const u = requireUser();
      await activeRepo.deleteDayTemplate(u.id, templateId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const applyDayTemplate = useCallback(
    async (dateIso: string, blocks: DayTemplateBlock[]) => {
      const u = requireUser();
      await activeRepo.applyDayTemplate(u.id, dateIso, blocks);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const upsertDayActivity = useCallback(
    async (input: UpsertDayActivityInput) => {
      const u = requireUser();
      const saved = await activeRepo.upsertDayActivity(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteDayActivity = useCallback(
    async (activityId: string) => {
      const u = requireUser();
      await activeRepo.deleteDayActivity(u.id, activityId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const setDayActivityPriority = useCallback(
    async (activityId: string, isPriority: boolean, replaceActivityId: string | null = null) => {
      const u = requireUser();
      await activeRepo.setDayActivityPriority(u.id, activityId, isPriority, replaceActivityId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const reorderDayActivities = useCallback(
    async (updates: Array<{ id: string; sort_order: number }>) => {
      const u = requireUser();
      await activeRepo.reorderDayActivities(u.id, updates);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  // M4 callbacks
  const archiveDocument = useCallback(
    async (input: ArchiveDocumentInput) => {
      const u = requireUser();
      const doc = await activeRepo.archiveDocument(u.id, input);
      await refreshDataset();
      return doc;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateDocumentMetadata = useCallback(
    async (
      documentId: string,
      patch: { status?: DocumentRecord['status']; metadata_json?: Record<string, unknown> },
    ) => {
      const u = requireUser();
      const doc = await activeRepo.updateDocumentMetadata(u.id, documentId, patch);
      await refreshDataset();
      return doc;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const getDocumentDownloadUrl = useCallback(
    async (storagePath: string) => {
      const u = requireUser();
      return activeRepo.getDocumentDownloadUrl(u.id, storagePath);
    },
    [requireUser, activeRepo],
  );

  const uploadRecipePhoto = useCallback(
    async (recipeId: string, file: Blob, fileName: string, mimeType: string) => {
      const u = requireUser();
      const path = await activeRepo.uploadRecipePhoto(u.id, recipeId, file, fileName, mimeType);
      await refreshDataset();
      return path;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const removeRecipePhoto = useCallback(
    async (recipeId: string) => {
      const u = requireUser();
      await activeRepo.removeRecipePhoto(u.id, recipeId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const uploadMealLogPhoto = useCallback(
    async (mealLogId: string, file: Blob, fileName: string, mimeType: string) => {
      const u = requireUser();
      const path = await activeRepo.uploadMealLogPhoto(u.id, mealLogId, file, fileName, mimeType);
      await refreshDataset();
      return path;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const removeMealLogPhoto = useCallback(
    async (mealLogId: string) => {
      const u = requireUser();
      await activeRepo.removeMealLogPhoto(u.id, mealLogId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const getPrivateMediaUrl = useCallback(
    async (storagePath: string) => {
      const u = requireUser();
      return activeRepo.getPrivateMediaUrl(u.id, storagePath);
    },
    [requireUser, activeRepo],
  );

  const requestAiReceiptExtraction = useCallback(
    async (documentId: string) => {
      const u = requireUser();
      return activeRepo.requestAiReceiptExtraction(u.id, documentId);
    },
    [requireUser, activeRepo],
  );

  const upsertSocialProfile = useCallback(
    async (input: { username: string; display_name: string }) => {
      const u = requireUser();
      const prof = await activeRepo.upsertSocialProfile(u.id, input);
      await refreshDataset();
      return prof;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const rotateFriendCode = useCallback(async () => {
    const u = requireUser();
    const prof = await activeRepo.rotateFriendCode(u.id);
    await refreshDataset();
    return prof;
  }, [requireUser, activeRepo, refreshDataset]);

  const updateSharingPreferences = useCallback(
    async (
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
    ) => {
      const u = requireUser();
      await activeRepo.updateSharingPreferences(u.id, patch);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const searchSocialProfiles = useCallback(
    async (query: string) => {
      const u = requireUser();
      return activeRepo.searchSocialProfiles(u.id, query);
    },
    [requireUser, activeRepo],
  );

  const sendFriendRequestByUserId = useCallback(
    async (recipientUserId: string) => {
      const u = requireUser();
      const req = await activeRepo.sendFriendRequestByUserId(u.id, recipientUserId);
      await refreshDataset();
      return req;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const sendFriendRequestByCode = useCallback(
    async (friendCode: string) => {
      const u = requireUser();
      const req = await activeRepo.sendFriendRequestByCode(u.id, friendCode);
      await refreshDataset();
      return req;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const respondFriendRequest = useCallback(
    async (requestId: string, action: 'accept' | 'reject' | 'cancel') => {
      const u = requireUser();
      await activeRepo.respondFriendRequest(u.id, requestId, action);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const removeFriendship = useCallback(
    async (otherUserId: string) => {
      const u = requireUser();
      await activeRepo.removeFriendship(u.id, otherUserId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const blockUser = useCallback(
    async (blockedUserId: string) => {
      const u = requireUser();
      await activeRepo.blockUser(u.id, blockedUserId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const unblockUser = useCallback(
    async (blockedUserId: string) => {
      const u = requireUser();
      await activeRepo.unblockUser(u.id, blockedUserId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const publishSharedItem = useCallback(
    async (input: PublishSharedItemInput) => {
      const u = requireUser();
      const item = await activeRepo.publishSharedItem(u.id, input);
      await refreshDataset();
      return item;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const revokeSharedItem = useCallback(
    async (sharedItemId: string) => {
      const u = requireUser();
      await activeRepo.revokeSharedItem(u.id, sharedItemId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const toggleReaction = useCallback(
    async (sharedItemId: string) => {
      const u = requireUser();
      const res = await activeRepo.toggleReaction(u.id, sharedItemId);
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const addComment = useCallback(
    async (sharedItemId: string, body: string) => {
      const u = requireUser();
      const c = await activeRepo.addComment(u.id, sharedItemId, body);
      await refreshDataset();
      return c;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const updateComment = useCallback(
    async (commentId: string, body: string) => {
      const u = requireUser();
      const c = await activeRepo.updateComment(u.id, commentId, body);
      await refreshDataset();
      return c;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteComment = useCallback(
    async (commentId: string) => {
      const u = requireUser();
      await activeRepo.deleteComment(u.id, commentId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const copySharedRecipe = useCallback(
    async (sharedItemId: string, mutationId?: string) => {
      const u = requireUser();
      const res = await activeRepo.copySharedRecipe(u.id, sharedItemId, mutationId ?? generateUuid());
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const value: AppContextValue = {
    user,
    authLoading,
    dataLoading,
    isOnline,
    isSupabaseConfigured,
    repositoryMode: activeRepo.mode,
    dataset,
    foodsById,
    recipesById,
    ingredientsByRecipeId,
    pantryBalances,
    pantryAvailableByFoodId,
    activeTarget,
    todayIso,
    timezone,
    themePreference,
    pendingMutationsCount,
    toasts,
    showToast,
    dismissToast,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    enterLocalSandbox,
    logout,
    refreshDataset,
    updateProfile,
    setThemePreference,
    saveTarget,
    upsertFood,
    deleteFood,
    upsertRecipe,
    deleteRecipe,
    confirmExcelImport,
    cancelExcelImport,
    deleteDocument,
    updatePlannedMeal,
    addPlannedMeal,
    deletePlannedMeal,
    logMeal,
    updateMealLog,
    deleteMealLog,
    addWater,
    recordPurchase,
    updatePurchase,
    deletePurchase,
    adjustPantryStock,
    saveMonthlyBudget,
    applySubstituteToFutureMeals,
    upsertExercise,
    upsertWorkoutTemplate,
    deleteWorkoutTemplate,
    startWorkoutSession,
    updateWorkoutSession,
    updateWorkoutSet,
    addExtraWorkoutSet,
    deleteWorkoutSet,
    deleteWorkoutSession,
    logCardio,
    deleteCardioLog,
    logBodyMeasurement,
    updateBodyMeasurement,
    deleteBodyMeasurement,
    uploadBodyPhoto,
    getBodyPhotoUrl,
    deleteBodyPhoto,
    upsertDayTemplate,
    deleteDayTemplate,
    applyDayTemplate,
    upsertDayActivity,
    deleteDayActivity,
    setDayActivityPriority,
    reorderDayActivities,
    archiveDocument,
    updateDocumentMetadata,
    getDocumentDownloadUrl,
    uploadRecipePhoto,
    removeRecipePhoto,
    uploadMealLogPhoto,
    removeMealLogPhoto,
    getPrivateMediaUrl,
    requestAiReceiptExtraction,
    upsertSocialProfile,
    rotateFriendCode,
    updateSharingPreferences,
    searchSocialProfiles,
    sendFriendRequestByUserId,
    sendFriendRequestByCode,
    respondFriendRequest,
    removeFriendship,
    blockUser,
    unblockUser,
    publishSharedItem,
    revokeSharedItem,
    toggleReaction,
    addComment,
    updateComment,
    deleteComment,
    copySharedRecipe,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp deve essere usato dentro AppProvider.');
  return ctx;
}
