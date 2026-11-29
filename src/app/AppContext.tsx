import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  PendingMutation,
  Profile,
  PushSubscriptionRecord,
  Recipe,
  RecipeIngredient,
  SharedItem,
  SharingPreferences,
  SocialProfile,
  SocialSearchResult,
  SyncConflict,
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
  AiMealPlanExtractionInput,
  AiMealPlanExtractionResult,
  AiReceiptExtractionResult,
  AiWorkoutExtractionInput,
  AiWorkoutExtractionResult,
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
import { createVersionedBackup, type RitmoBackupFile } from '../export/backupManager';
import { buildUserExcelWorkbookBytes } from '../export/excelExporter';
import type { ExcelImportPreview } from '../import/excelPlanParser';
import {
  clearUserLocalCache,
  generateUuid,
  GUEST_LOCAL_USER_ID,
  listPendingMutations,
  listPrivateMediaEntries,
  listSyncConflicts,
  readCachedDataset,
  readGuestDatasetIfNonEmpty,
} from '../offline/idbStore';
import {
  applyWaitingServiceWorkerUpdate,
  getPushEnvironmentStatus,
  getWebPushPublicKey,
  isRunningStandalone,
  subscribeCurrentDevicePush,
  unsubscribeCurrentDevicePush,
  type BeforeInstallPromptEvent,
} from '../offline/pwaManager';
import {
  flushOfflineQueue,
  isNetworkLikeError,
  queueOfflineMutation,
  resolvePurchaseSyncConflict,
  type ConflictResolutionStrategy,
  type FlushQueueResult,
} from '../offline/syncEngine';

export interface ActiveSessionUser {
  id: string;
  email: string;
  displayName: string;
  mode: 'supabase' | 'local_sandbox' | 'guest_local';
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

const GUEST_USER: ActiveSessionUser = {
  id: GUEST_LOCAL_USER_ID,
  email: 'ospite@locale.ritmo',
  displayName: 'Ospite locale',
  mode: 'guest_local',
};

const LOCAL_SESSION_KEY = 'ritmo_local_sandbox_user_v1';
const GUEST_SESSION_KEY = 'ritmo_guest_session_v1';
const OFFLINE_SUPABASE_HINT_KEY = 'ritmo_offline_session_hint_v1';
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
  pendingMutations: PendingMutation[];
  pendingMutationsCount: number;
  syncConflicts: SyncConflict[];
  isSyncing: boolean;
  swUpdateAvailable: boolean;
  applySwUpdate: () => void;
  installPromptAvailable: boolean;
  isStandalone: boolean;
  triggerInstallPrompt: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  guestMergeCandidate: UserDataset | null;
  mergeGuestData: () => Promise<void>;
  discardGuestData: () => Promise<void>;
  deferGuestMerge: () => void;
  toasts: ToastItem[];
  showToast: (message: string, tone?: 'default' | 'error') => void;
  dismissToast: (id: string) => void;
  // Auth
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string, displayName: string) => Promise<string>;
  sendPasswordReset: (email: string) => Promise<void>;
  enterLocalSandbox: (accountId: string) => Promise<void>;
  enterGuestMode: () => Promise<void>;
  logout: (options?: { wipeLocalCache?: boolean }) => Promise<void>;
  // Sync & Conflicts (M5)
  syncNow: () => Promise<FlushQueueResult | null>;
  resolveConflict: (conflict: SyncConflict, strategy: ConflictResolutionStrategy) => Promise<void>;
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
  // M2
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
  // M3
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
  // M4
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
  requestAiMealPlanExtraction: (input: AiMealPlanExtractionInput) => Promise<AiMealPlanExtractionResult>;
  requestAiWorkoutExtraction: (input: AiWorkoutExtractionInput) => Promise<AiWorkoutExtractionResult>;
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
  // M5: Web Push, Export Excel, Backup JSON, Ripristino e Cancellazione
  subscribeDevicePush: (deviceLabel: string) => Promise<PushSubscriptionRecord>;
  unsubscribeDevicePush: (subscriptionId: string) => Promise<void>;
  sendTestPush: (subscriptionId?: string) => Promise<{ ok: boolean; sent: number; failed: number; message: string }>;
  exportExcelWorkbook: () => { fileName: string; bytes: Uint8Array };
  exportJsonBackup: (includeMedia: boolean) => Promise<{ fileName: string; backup: RitmoBackupFile; jsonText: string }>;
  restoreJsonBackup: (
    backup: RitmoBackupFile,
    mode: 'merge' | 'replace',
  ) => Promise<{ addedSummary: Record<string, number>; mediaRestored: number }>;
  purgeAppData: (confirmationPhrase: string) => Promise<{ purged_app_data: boolean; account_retained: boolean }>;
  deleteAccount: (
    confirmationPhrase: string,
    password?: string,
  ) => Promise<{ deleted_account: boolean; storage_files_removed: number; message: string }>;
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
  const [pendingMutations, setPendingMutations] = useState<PendingMutation[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [isStandalone, setIsStandalone] = useState(() => isRunningStandalone());
  const deferredInstallRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [installPromptAvailable, setInstallPromptAvailable] = useState(false);
  const [guestMergeCandidate, setGuestMergeCandidate] = useState<UserDataset | null>(null);
  const guestDeferredRef = useRef(false);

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

  // Monitor online/offline, PWA install prompt e aggiornamenti Service Worker (O06, N01)
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleSwUpdate = () => setSwUpdateAvailable(true);
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredInstallRef.current = e as BeforeInstallPromptEvent;
      setInstallPromptAvailable(true);
    };
    const handleAppInstalled = () => {
      deferredInstallRef.current = null;
      setInstallPromptAvailable(false);
      setIsStandalone(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('ritmo:sw-update-available', handleSwUpdate);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('ritmo:sw-update-available', handleSwUpdate);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const applySwUpdate = useCallback(() => {
    const triggered = applyWaitingServiceWorkerUpdate();
    if (!triggered) {
      window.location.reload();
    }
  }, []);

  const triggerInstallPrompt = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvt = deferredInstallRef.current;
    if (!promptEvt) return 'unavailable';
    await promptEvt.prompt();
    const choice = await promptEvt.userChoice;
    deferredInstallRef.current = null;
    setInstallPromptAvailable(false);
    if (choice.outcome === 'accepted') {
      setIsStandalone(true);
    }
    return choice.outcome;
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

  // Initialize Auth session (Supabase + offline reopen O01, Guest locale, o Local Sandbox)
  useEffect(() => {
    let mounted = true;
    const client = getSupabaseClient();

    async function init() {
      try {
        if (localStorage.getItem(GUEST_SESSION_KEY) === '1') {
          if (mounted) {
            setUser(GUEST_USER);
            setAuthLoading(false);
          }
          return;
        }

        if (client) {
          try {
            const { data } = await client.auth.getSession();
            cleanAuthCallbackUrl();
            if (mounted && data.session?.user) {
              const u = data.session.user;
              const sessionUser: ActiveSessionUser = {
                id: u.id,
                email: u.email ?? '',
                displayName:
                  (u.user_metadata?.full_name as string) ||
                  (u.user_metadata?.name as string) ||
                  u.email?.split('@')[0] ||
                  '',
                mode: 'supabase',
              };
              localStorage.setItem(
                OFFLINE_SUPABASE_HINT_KEY,
                JSON.stringify({
                  id: sessionUser.id,
                  email: sessionUser.email,
                  displayName: sessionUser.displayName,
                }),
              );
              setUser(sessionUser);
              setAuthLoading(false);
              return;
            }
          } catch {
            // O01: se l'utente riapre completamente offline con cache già salvata,
            // ripristina solo l'identità già autenticata con dataset locale presente (zero falsi stati vuoti).
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              const rawHint = localStorage.getItem(OFFLINE_SUPABASE_HINT_KEY);
              if (rawHint) {
                try {
                  const hint = JSON.parse(rawHint) as { id: string; email: string; displayName: string };
                  const cached = await readCachedDataset(hint.id);
                  if (mounted && cached) {
                    setUser({ ...hint, mode: 'supabase' });
                    setAuthLoading(false);
                    return;
                  }
                } catch {
                  // ignore
                }
              }
            }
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
            localStorage.removeItem(GUEST_SESSION_KEY);
            const sessionUser: ActiveSessionUser = {
              id: session.user.id,
              email: session.user.email ?? '',
              displayName:
                (session.user.user_metadata?.full_name as string) ||
                (session.user.user_metadata?.name as string) ||
                session.user.email?.split('@')[0] ||
                '',
              mode: 'supabase',
            };
            localStorage.setItem(
              OFFLINE_SUPABASE_HINT_KEY,
              JSON.stringify({
                id: sessionUser.id,
                email: sessionUser.email,
                displayName: sessionUser.displayName,
              }),
            );
            setUser(sessionUser);
          }
        } else if (event === 'SIGNED_OUT') {
          localStorage.removeItem(OFFLINE_SUPABASE_HINT_KEY);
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

  const refreshQueueState = useCallback(async (userId: string) => {
    const [pending, conflicts] = await Promise.all([
      listPendingMutations(userId),
      listSyncConflicts(userId),
    ]);
    setPendingMutations(pending);
    setSyncConflicts(conflicts);
  }, []);

  const refreshDataset = useCallback(async () => {
    if (!user) {
      setDataset(null);
      setPendingMutations([]);
      setSyncConflicts([]);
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
      await refreshQueueState(user.id);
    } catch (err) {
      // Fallback cache locale per utente (O01)
      const cached = await readCachedDataset(user.id);
      if (cached) {
        setDataset(cached);
        await refreshQueueState(user.id);
      } else {
        showToast(err instanceof Error ? err.message : 'Errore nel caricamento dati.', 'error');
      }
    } finally {
      setDataLoading(false);
    }
  }, [user, activeRepo, refreshQueueState, showToast]);

  useEffect(() => {
    void refreshDataset();
  }, [refreshDataset]);

  // Rileva dati ospite locali al login su un account reale/sandbox e propone anteprima unione (M5)
  useEffect(() => {
    if (!user || user.mode === 'guest_local' || guestDeferredRef.current) {
      setGuestMergeCandidate(null);
      return;
    }
    let active = true;
    void readGuestDatasetIfNonEmpty().then((guestDs) => {
      if (active && guestDs) {
        setGuestMergeCandidate(guestDs);
      }
    });
    return () => {
      active = false;
    };
  }, [user]);

  // Sincronizzazione coda offline (O02–O05)
  const syncNow = useCallback(async (): Promise<FlushQueueResult | null> => {
    if (!user) return null;
    if (isSyncing) return null;

    const currentPending = await listPendingMutations(user.id);
    if (currentPending.length === 0) {
      await refreshQueueState(user.id);
      return {
        synced: 0,
        conflicts: (await listSyncConflicts(user.id)).length,
        remaining: 0,
        pausedForAuth: false,
        pausedOffline: false,
        errors: [],
      };
    }

    setIsSyncing(true);
    try {
      // O05: su Supabase controlla che la sessione Auth attiva appartenga esattamente a user.id
      let activeSessionUserId: string | null = user.id;
      if (user.mode === 'supabase') {
        const client = getSupabaseClient();
        const { data } = client ? await client.auth.getSession() : { data: { session: null } };
        activeSessionUserId = data.session?.user?.id ?? null;
      }

      const result = await flushOfflineQueue({
        userId: user.id,
        activeSessionUserId,
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : isOnline,
        repository: activeRepo,
        checkPurchaseRevision: (purchaseId, expectedRevision) =>
          activeRepo.checkPurchaseRevision(user.id, purchaseId, expectedRevision),
      });

      await refreshDataset();

      if (result.pausedForAuth) {
        showToast(
          'Sessione scaduta: accedi di nuovo con il tuo account per sincronizzare la coda in sicurezza.',
          'error',
        );
      } else if (result.conflicts > 0) {
        showToast(
          `Rilevati ${result.conflicts} conflitti di sincronizzazione: apri «Risolvi» per scegliere la versione.`,
          'error',
        );
      } else if (result.synced > 0) {
        showToast(
          `${result.synced} operazion${result.synced === 1 ? 'e sincronizzata' : 'i sincronizzate'} senza duplicati.`,
        );
      }
      return result;
    } finally {
      setIsSyncing(false);
    }
  }, [user, isSyncing, isOnline, activeRepo, refreshDataset, refreshQueueState, showToast]);

  // Auto-sync al ritorno online o al focus della finestra (ARCHITETTURA §8)
  useEffect(() => {
    if (!user || !isOnline) return;
    void syncNow();
  }, [isOnline, user?.id]);

  useEffect(() => {
    if (!user) return;
    const handleFocus = () => {
      if (navigator.onLine) void syncNow();
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [user, syncNow]);

  const resolveConflict = useCallback(
    async (conflict: SyncConflict, strategy: ConflictResolutionStrategy) => {
      if (!user) return;
      await resolvePurchaseSyncConflict({
        userId: user.id,
        conflict,
        strategy,
        repository: activeRepo,
      });
      await refreshDataset();
      showToast(
        strategy === 'keep_local'
          ? 'Conflitto risolto: modifica locale applicata.'
          : strategy === 'keep_server'
            ? 'Conflitto risolto: mantenuta versione server.'
            : 'Conflitto risolto: registrata rettifica esplicita senza perdere importi.',
      );
    },
    [user, activeRepo, refreshDataset, showToast],
  );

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
    localStorage.removeItem(GUEST_SESSION_KEY);
    localStorage.setItem(LOCAL_SESSION_KEY, found.id);
    guestDeferredRef.current = false;
    setDataset(null);
    setUser(found);
  }, []);

  const enterGuestMode = useCallback(async () => {
    localStorage.removeItem(LOCAL_SESSION_KEY);
    localStorage.setItem(GUEST_SESSION_KEY, '1');
    setDataset(null);
    setUser(GUEST_USER);
  }, []);

  const mergeGuestData = useCallback(async () => {
    if (!user || !guestMergeCandidate || user.mode === 'guest_local') return;
    const guestMedia = await listPrivateMediaEntries(GUEST_LOCAL_USER_ID);
    const guestBackup = await createVersionedBackup({
      dataset: guestMergeCandidate,
      includeMedia: true,
      mediaEntries: guestMedia,
    });
    await activeRepo.restoreFromBackup(user.id, guestBackup, 'merge');
    await clearUserLocalCache(GUEST_LOCAL_USER_ID);
    setGuestMergeCandidate(null);
    await refreshDataset();
    showToast('Dati ospite uniti nel tuo account senza duplicati.');
  }, [user, guestMergeCandidate, activeRepo, refreshDataset, showToast]);

  const discardGuestData = useCallback(async () => {
    await clearUserLocalCache(GUEST_LOCAL_USER_ID);
    setGuestMergeCandidate(null);
    showToast('Dati ospite locali rimossi dal dispositivo.');
  }, [showToast]);

  const deferGuestMerge = useCallback(() => {
    guestDeferredRef.current = true;
    setGuestMergeCandidate(null);
  }, []);

  const logout = useCallback(
    async (options?: { wipeLocalCache?: boolean }) => {
      if (!user) return;
      const prevUser = user;
      const shouldWipe = options?.wipeLocalCache ?? prevUser.mode === 'supabase';
      if (prevUser.mode === 'supabase') {
        const client = getSupabaseClient();
        if (client) await client.auth.signOut();
        localStorage.removeItem(OFFLINE_SUPABASE_HINT_KEY);
      } else if (prevUser.mode === 'guest_local') {
        localStorage.removeItem(GUEST_SESSION_KEY);
      } else {
        localStorage.removeItem(LOCAL_SESSION_KEY);
      }
      if (shouldWipe) {
        await clearUserLocalCache(prevUser.id);
      }
      setUser(null);
      setDataset(null);
      setPendingMutations([]);
      setSyncConflicts([]);
      setGuestMergeCandidate(null);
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

  // Offline-aware: logMeal (O02)
  const logMeal = useCallback(
    async (input: LogMealInput, mutationId?: string) => {
      const u = requireUser();
      const mId = mutationId ?? generateUuid();
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(u.id, 'log_meal', { input }, {
          mutationId: mId,
          label: `Pasto: ${input.title_snapshot}`,
          currentDataset: dataset,
        });
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        showToast('Pasto salvato offline in coda: sarà sincronizzato al ritorno in rete.');
        return { deduplicated: false };
      }
      try {
        const res = await activeRepo.logMeal(u.id, mId, input);
        await refreshDataset();
        return { deduplicated: res.deduplicated };
      } catch (err) {
        if (isNetworkLikeError(err)) {
          const queued = await queueOfflineMutation(u.id, 'log_meal', { input }, {
            mutationId: mId,
            label: `Pasto: ${input.title_snapshot}`,
            currentDataset: dataset,
          });
          if (queued.nextDataset) setDataset(queued.nextDataset);
          await refreshQueueState(u.id);
          showToast('Rete assente: pasto salvato in coda offline.');
          return { deduplicated: false };
        }
        throw err;
      }
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState, showToast],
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

  // Offline-aware: addWater (O02)
  const addWater = useCallback(
    async (dateIso: string, amountMl: number, reversesEventId: string | null = null) => {
      const u = requireUser();
      const mId = generateUuid();
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'add_water',
          { dateIso, amountMl, reversesEventId },
          {
            mutationId: mId,
            label: `Acqua ${amountMl >= 0 ? '+' : ''}${amountMl} ml`,
            currentDataset: dataset,
          },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        return;
      }
      try {
        await activeRepo.recordWaterEvent(u.id, mId, dateIso, amountMl, reversesEventId);
        await refreshDataset();
      } catch (err) {
        if (isNetworkLikeError(err)) {
          const queued = await queueOfflineMutation(
            u.id,
            'add_water',
            { dateIso, amountMl, reversesEventId },
            {
              mutationId: mId,
              label: `Acqua ${amountMl >= 0 ? '+' : ''}${amountMl} ml`,
              currentDataset: dataset,
            },
          );
          if (queued.nextDataset) setDataset(queued.nextDataset);
          await refreshQueueState(u.id);
          return;
        }
        throw err;
      }
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState],
  );

  // Offline-aware: recordPurchase & updatePurchase (O02, O04 con expected_revision)
  const recordPurchase = useCallback(
    async (input: RecordPurchaseInput, mutationId?: string) => {
      const u = requireUser();
      const mId = mutationId ?? generateUuid();
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(u.id, 'record_purchase', { input }, {
          mutationId: mId,
          label: `Acquisto ${input.store_name}`,
          currentDataset: dataset,
        });
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        showToast('Acquisto salvato in coda offline.');
        return { deduplicated: false };
      }
      const res = await activeRepo.recordPurchase(u.id, mId, input);
      await refreshDataset();
      return { deduplicated: res.deduplicated };
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState, showToast],
  );

  const updatePurchase = useCallback(
    async (purchaseId: string, input: UpdatePurchaseInput) => {
      const u = requireUser();
      const existing = dataset?.purchases.find((p) => p.id === purchaseId);
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'update_purchase',
          { purchaseId, input },
          {
            entityId: purchaseId,
            expectedRevision: existing?.revision ?? null,
            label: `Modifica acquisto ${input.store_name ?? existing?.store_name_snapshot ?? ''}`,
            currentDataset: dataset,
          },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        showToast('Modifica acquisto salvata offline (verrà controllata per conflitti alla riconnessione).');
        return;
      }
      await activeRepo.updatePurchase(u.id, purchaseId, input);
      await refreshDataset();
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState, showToast],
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

  // M3 callbacks (con supporto offline O02 su serie, sessioni, misure e attività)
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
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'update_workout_session',
          { sessionId, patch },
          { entityId: sessionId, label: 'Aggiorna sessione allenamento', currentDataset: dataset },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        return;
      }
      await activeRepo.updateWorkoutSession(u.id, sessionId, patch);
      await refreshDataset();
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState],
  );

  const updateWorkoutSet = useCallback(
    async (setId: string, patch: UpdateWorkoutSetPatch) => {
      const u = requireUser();
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'update_workout_set',
          { setId, patch },
          { entityId: setId, label: 'Serie allenamento', currentDataset: dataset },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        const updatedSet = queued.nextDataset?.workoutSets.find((s) => s.id === setId);
        if (updatedSet) return updatedSet;
      }
      const saved = await activeRepo.updateWorkoutSet(u.id, setId, patch);
      await refreshDataset();
      return saved;
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState],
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
      const mId = mutationId ?? generateUuid();
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'log_body_measurement',
          { input },
          { mutationId: mId, label: `Misura corpo (${input.measure_date})`, currentDataset: dataset },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        showToast('Misura corpo salvata offline in coda.');
        const created = queued.nextDataset?.bodyMeasurements[0];
        if (created) return { measurement: created, deduplicated: false };
      }
      const res = await activeRepo.logBodyMeasurement(u.id, mId, input);
      await refreshDataset();
      return res;
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState, showToast],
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
      const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      if (offlineNow) {
        const queued = await queueOfflineMutation(
          u.id,
          'upsert_day_activity',
          { input },
          { label: `Attività: ${input.title}`, currentDataset: dataset },
        );
        if (queued.nextDataset) setDataset(queued.nextDataset);
        await refreshQueueState(u.id);
        const created = queued.nextDataset?.dayActivities[queued.nextDataset.dayActivities.length - 1];
        if (created) return created;
      }
      const saved = await activeRepo.upsertDayActivity(u.id, input);
      await refreshDataset();
      return saved;
    },
    [requireUser, dataset, activeRepo, refreshDataset, refreshQueueState],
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

  const requestAiMealPlanExtraction = useCallback(
    async (input: AiMealPlanExtractionInput) => {
      const u = requireUser();
      return activeRepo.requestAiMealPlanExtraction(u.id, input);
    },
    [requireUser, activeRepo],
  );

  const requestAiWorkoutExtraction = useCallback(
    async (input: AiWorkoutExtractionInput) => {
      const u = requireUser();
      return activeRepo.requestAiWorkoutExtraction(u.id, input);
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

  // M5 callbacks: Web Push, Export Excel, Backup JSON, Ripristino, Cancellazione
  const subscribeDevicePush = useCallback(
    async (deviceLabel: string) => {
      const u = requireUser();
      const envStatus = getPushEnvironmentStatus();
      const keys = await subscribeCurrentDevicePush(getWebPushPublicKey());
      const saved = await activeRepo.upsertPushSubscription(u.id, {
        endpoint: keys.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        device_label: deviceLabel.trim() || 'Questo dispositivo',
        platform: envStatus.platform,
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 380) : null,
      });
      await refreshDataset();
      return saved;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const unsubscribeDevicePush = useCallback(
    async (subscriptionId: string) => {
      const u = requireUser();
      await unsubscribeCurrentDevicePush().catch(() => null);
      await activeRepo.deletePushSubscription(u.id, subscriptionId);
      await refreshDataset();
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const sendTestPush = useCallback(
    async (subscriptionId?: string) => {
      const u = requireUser();
      return activeRepo.sendTestPushNotification(u.id, subscriptionId);
    },
    [requireUser, activeRepo],
  );

  const exportExcelWorkbook = useCallback(() => {
    if (!dataset) throw new Error('Nessun dato caricato da esportare.');
    const bytes = buildUserExcelWorkbookBytes(dataset);
    const dateSlug = todayIso.replace(/-/g, '');
    return { fileName: `Ritmo_Export_${dateSlug}.xlsx`, bytes };
  }, [dataset, todayIso]);

  const exportJsonBackup = useCallback(
    async (includeMedia: boolean) => {
      const u = requireUser();
      if (!dataset) throw new Error('Nessun dato caricato da salvare.');
      const mediaEntries = includeMedia ? await listPrivateMediaEntries(u.id) : [];
      const backup = await createVersionedBackup({
        dataset,
        includeMedia,
        mediaEntries,
      });
      const jsonText = JSON.stringify(backup, null, 2);
      const dateSlug = todayIso.replace(/-/g, '');
      const suffix = includeMedia ? 'completo' : 'solo_dati';
      return {
        fileName: `Ritmo_Backup_v${backup.version}_${suffix}_${dateSlug}.json`,
        backup,
        jsonText,
      };
    },
    [requireUser, dataset, todayIso],
  );

  const restoreJsonBackup = useCallback(
    async (backup: RitmoBackupFile, mode: 'merge' | 'replace') => {
      const u = requireUser();
      const res = await activeRepo.restoreFromBackup(u.id, backup, mode);
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const purgeAppData = useCallback(
    async (confirmationPhrase: string) => {
      const u = requireUser();
      const res = await activeRepo.purgeUserAppData(u.id, confirmationPhrase);
      await refreshDataset();
      return res;
    },
    [requireUser, activeRepo, refreshDataset],
  );

  const deleteAccount = useCallback(
    async (confirmationPhrase: string, password?: string) => {
      const u = requireUser();
      const res = await activeRepo.deleteUserAccount(u.id, { confirmationPhrase, password });
      if (u.mode === 'supabase') {
        const client = getSupabaseClient();
        if (client) await client.auth.signOut().catch(() => undefined);
        localStorage.removeItem(OFFLINE_SUPABASE_HINT_KEY);
      } else if (u.mode === 'guest_local') {
        localStorage.removeItem(GUEST_SESSION_KEY);
      } else {
        localStorage.removeItem(LOCAL_SESSION_KEY);
      }
      setUser(null);
      setDataset(null);
      setPendingMutations([]);
      setSyncConflicts([]);
      return res;
    },
    [requireUser, activeRepo],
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
    pendingMutations,
    pendingMutationsCount: pendingMutations.length,
    syncConflicts,
    isSyncing,
    swUpdateAvailable,
    applySwUpdate,
    installPromptAvailable,
    isStandalone,
    triggerInstallPrompt,
    guestMergeCandidate,
    mergeGuestData,
    discardGuestData,
    deferGuestMerge,
    toasts,
    showToast,
    dismissToast,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    enterLocalSandbox,
    enterGuestMode,
    logout,
    syncNow,
    resolveConflict,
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
    requestAiMealPlanExtraction,
    requestAiWorkoutExtraction,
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
    subscribeDevicePush,
    unsubscribeDevicePush,
    sendTestPush,
    exportExcelWorkbook,
    exportJsonBackup,
    restoreJsonBackup,
    purgeAppData,
    deleteAccount,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp deve essere usato dentro AppProvider.');
  return ctx;
}
