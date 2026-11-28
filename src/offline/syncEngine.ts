import type {
  LogBodyMeasurementInput,
  LogMealInput,
  RecordPurchaseInput,
  RitmoRepository,
  StartWorkoutSessionInput,
  UpdatePurchaseInput,
  UpdateWorkoutSessionPatch,
  UpdateWorkoutSetPatch,
  UpsertDayActivityInput,
} from '../data/repository';
import { formatEuro } from '../domain/format';
import type {
  PendingMutation,
  Purchase,
  SyncConflict,
  UserDataset,
} from '../domain/types';
import {
  enqueuePendingMutation,
  generateUuid,
  listPendingMutations,
  listSyncConflicts,
  putSyncConflict,
  removePendingMutation,
  removeSyncConflict,
  writeCachedDataset,
} from './idbStore';

export type OfflineMutationType =
  | 'log_meal'
  | 'add_water'
  | 'log_body_measurement'
  | 'start_workout_session'
  | 'update_workout_set'
  | 'update_workout_session'
  | 'upsert_day_activity'
  | 'record_purchase'
  | 'update_purchase';

export interface RevisionCheckResult {
  exists: boolean;
  conflict: boolean;
  reason?: string;
  server_revision?: number | null;
  server_purchase?: {
    id: string;
    purchase_date: string;
    store_name_snapshot: string;
    total_eur: number;
    notes: string | null;
    revision: number;
    updated_at: string;
  };
}

export interface FlushQueueOptions {
  userId: string;
  activeSessionUserId: string | null;
  isOnline: boolean;
  repository: RitmoRepository;
  checkPurchaseRevision?: (
    purchaseId: string,
    expectedRevision: number | null,
  ) => Promise<RevisionCheckResult>;
}

export interface FlushQueueResult {
  synced: number;
  conflicts: number;
  remaining: number;
  pausedForAuth: boolean;
  pausedOffline: boolean;
  errors: string[];
}

export function isNetworkLikeError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('fetch failed') ||
    msg.includes('offline')
  );
}

/**
 * Applica in modo ottimistico e deterministico una mutazione accodata offline
 * sul dataset locale cached (così riaperture offline preservano ogni modifica — O01, O02).
 */
export function applyOptimisticMutationToDataset(
  dataset: UserDataset,
  mutation: PendingMutation,
): UserDataset {
  const now = mutation.created_at || new Date().toISOString();
  const next: UserDataset = { ...dataset };

  switch (mutation.mutation_type as OfflineMutationType) {
    case 'log_meal': {
      const input = mutation.payload.input as LogMealInput;
      if (next.mealLogs.some((m) => m.client_mutation_id === mutation.mutation_id)) return next;
      const logId = generateUuid();
      next.mealLogs = [
        {
          id: logId,
          user_id: mutation.user_id,
          log_date: input.log_date,
          logged_at: now,
          slot_type: input.slot_type,
          status: input.status,
          source_kind: input.source_kind,
          planned_meal_id: input.planned_meal_id ?? null,
          is_extra_portion: input.is_extra_portion ?? false,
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
          photo_storage_path: null,
          client_mutation_id: mutation.mutation_id,
          revision: 1,
          items: (input.items ?? []).map((it) => ({
            ...it,
            id: generateUuid(),
            user_id: mutation.user_id,
            meal_log_id: logId,
          })),
        },
        ...next.mealLogs,
      ];
      return next;
    }

    case 'add_water': {
      const dateIso = String(mutation.payload.dateIso);
      const amountMl = Number(mutation.payload.amountMl);
      const reversesEventId = (mutation.payload.reversesEventId as string | null) ?? null;
      if (next.waterEvents.some((w) => w.client_mutation_id === mutation.mutation_id)) return next;
      next.waterEvents = [
        ...next.waterEvents,
        {
          id: generateUuid(),
          user_id: mutation.user_id,
          event_date: dateIso,
          amount_ml: amountMl,
          recorded_at: now,
          reverses_event_id: reversesEventId,
          client_mutation_id: mutation.mutation_id,
        },
      ];
      return next;
    }

    case 'log_body_measurement': {
      const input = mutation.payload.input as LogBodyMeasurementInput;
      if (next.bodyMeasurements.some((m) => m.client_mutation_id === mutation.mutation_id)) {
        return next;
      }
      next.bodyMeasurements = [
        {
          id: generateUuid(),
          user_id: mutation.user_id,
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
          client_mutation_id: mutation.mutation_id,
          revision: 1,
          created_at: now,
          updated_at: now,
        },
        ...next.bodyMeasurements,
      ];
      return next;
    }

    case 'update_workout_set': {
      const setId = String(mutation.payload.setId);
      const patch = mutation.payload.patch as UpdateWorkoutSetPatch;
      next.workoutSets = next.workoutSets.map((s) =>
        s.id === setId
          ? {
              ...s,
              reps: patch.reps !== undefined ? patch.reps : s.reps,
              load_kg: patch.load_kg !== undefined ? patch.load_kg : s.load_kg,
              confirmed: patch.confirmed !== undefined ? patch.confirmed : s.confirmed,
              confirmed_at: patch.confirmed_at !== undefined ? patch.confirmed_at : s.confirmed_at,
              rest_seconds: patch.rest_seconds !== undefined ? patch.rest_seconds : s.rest_seconds,
              notes: patch.notes !== undefined ? patch.notes : s.notes,
              revision: s.revision + 1,
              updated_at: now,
            }
          : s,
      );
      return next;
    }

    case 'update_workout_session': {
      const sessionId = String(mutation.payload.sessionId);
      const patch = mutation.payload.patch as UpdateWorkoutSessionPatch;
      next.workoutSessions = next.workoutSessions.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              ...patch,
              revision: s.revision + 1,
              updated_at: now,
            }
          : s,
      );
      return next;
    }

    case 'upsert_day_activity': {
      const input = mutation.payload.input as UpsertDayActivityInput;
      const actId = input.id ?? generateUuid();
      const exists = next.dayActivities.some((a) => a.id === actId);
      if (exists) {
        next.dayActivities = next.dayActivities.map((a) =>
          a.id === actId
            ? {
                ...a,
                activity_date: input.activity_date,
                title: input.title,
                category: input.category,
                time_bucket: input.time_bucket,
                start_time: input.start_time ?? null,
                duration_minutes: input.duration_minutes ?? null,
                is_fixed: input.is_fixed ?? a.is_fixed,
                status: input.status ?? a.status,
                notes: input.notes ?? null,
                revision: a.revision + 1,
                updated_at: now,
              }
            : a,
        );
      } else {
        next.dayActivities = [
          ...next.dayActivities,
          {
            id: actId,
            user_id: mutation.user_id,
            activity_date: input.activity_date,
            title: input.title,
            category: input.category,
            time_bucket: input.time_bucket,
            start_time: input.start_time ?? null,
            duration_minutes: input.duration_minutes ?? null,
            is_fixed: input.is_fixed ?? false,
            parent_activity_id: input.parent_activity_id ?? null,
            is_priority: false,
            priority_rank: null,
            status: input.status ?? 'todo',
            completed_at: null,
            sort_order: input.sort_order ?? next.dayActivities.length,
            recurrence_rule: input.recurrence_rule ?? null,
            notes: input.notes ?? null,
            client_mutation_id: mutation.mutation_id,
            revision: 1,
            created_at: now,
            updated_at: now,
          },
        ];
      }
      return next;
    }

    case 'record_purchase': {
      const input = mutation.payload.input as RecordPurchaseInput;
      if (next.purchases.some((p) => p.client_mutation_id === mutation.mutation_id)) return next;
      const purchaseId = generateUuid();
      next.purchases = [
        {
          id: purchaseId,
          user_id: mutation.user_id,
          purchase_date: input.purchase_date,
          store_id: input.store_id ?? null,
          store_name_snapshot: input.store_name,
          purchase_kind: input.purchase_kind,
          total_eur: input.total_eur,
          linked_purchase_id: input.linked_purchase_id ?? null,
          source_document_id: input.source_document_id ?? null,
          notes: input.notes ?? null,
          client_mutation_id: mutation.mutation_id,
          revision: 1,
          created_at: now,
          updated_at: now,
        },
        ...next.purchases,
      ];
      return next;
    }

    case 'update_purchase': {
      const purchaseId = String(mutation.payload.purchaseId);
      const input = mutation.payload.input as UpdatePurchaseInput;
      next.purchases = next.purchases.map((p) =>
        p.id === purchaseId
          ? {
              ...p,
              purchase_date: input.purchase_date ?? p.purchase_date,
              store_name_snapshot: input.store_name ?? p.store_name_snapshot,
              purchase_kind: input.purchase_kind ?? p.purchase_kind,
              total_eur: input.total_eur !== undefined ? input.total_eur : p.total_eur,
              notes: input.notes !== undefined ? input.notes : p.notes,
              updated_at: now,
            }
          : p,
      );
      return next;
    }

    default:
      return next;
  }
}

/**
 * Accoda una mutazione offline in IndexedDB (isolata per utente) e aggiorna la cache locale.
 */
export async function queueOfflineMutation(
  userId: string,
  mutationType: OfflineMutationType,
  payload: Record<string, unknown>,
  options: {
    mutationId?: string;
    entityId?: string | null;
    expectedRevision?: number | null;
    label: string;
    currentDataset: UserDataset | null;
    persistOptimisticCache?: boolean;
  },
): Promise<{ mutation: PendingMutation; nextDataset: UserDataset | null }> {
  const mutation: PendingMutation = {
    mutation_id: options.mutationId ?? generateUuid(),
    user_id: userId,
    mutation_type: mutationType,
    payload,
    entity_id: options.entityId ?? null,
    expected_revision: options.expectedRevision ?? null,
    label: options.label,
    status: 'queued',
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
  };

  await enqueuePendingMutation(mutation);

  let nextDataset = options.currentDataset;
  if (nextDataset && options.persistOptimisticCache !== false) {
    nextDataset = applyOptimisticMutationToDataset(nextDataset, mutation);
    await writeCachedDataset(userId, nextDataset);
  }

  return { mutation, nextDataset };
}

/**
 * Crea un conflitto esplicito quando due dispositivi modificano lo stesso acquisto (O04).
 */
export function buildPurchaseConflict(
  userId: string,
  mutation: PendingMutation,
  serverPurchase: {
    id: string;
    purchase_date: string;
    store_name_snapshot: string;
    total_eur: number;
    notes: string | null;
    revision: number;
    updated_at: string;
  } | null,
): SyncConflict {
  const localInput = mutation.payload.input as UpdatePurchaseInput;
  const localStore = localInput.store_name ?? 'Negozio';
  const localTotal = localInput.total_eur !== undefined ? formatEuro(localInput.total_eur) : '—';
  const localDate = localInput.purchase_date ?? '—';

  const serverSummary = serverPurchase
    ? `${serverPurchase.store_name_snapshot} · ${formatEuro(serverPurchase.total_eur)} (${serverPurchase.purchase_date}, rev. ${serverPurchase.revision})`
    : 'Acquisto eliminato su un altro dispositivo.';

  return {
    id: generateUuid(),
    user_id: userId,
    mutation_id: mutation.mutation_id,
    entity_type: 'purchase',
    entity_id: String(mutation.payload.purchaseId ?? mutation.entity_id ?? ''),
    entity_label: `Acquisto ${serverPurchase?.store_name_snapshot ?? localStore}`,
    local_expected_revision: mutation.expected_revision ?? null,
    server_revision: serverPurchase?.revision ?? null,
    local_summary: `${localStore} · ${localTotal} (${localDate}, da rev. ${mutation.expected_revision ?? '?'})`,
    server_summary: serverSummary,
    local_payload: mutation.payload,
    server_snapshot: serverPurchase ? (serverPurchase as unknown as Record<string, unknown>) : null,
    detected_at: new Date().toISOString(),
  };
}

/**
 * Esegue la coda offline in ordine cronologico rispettando:
 * - O03: idempotenza tramite `mutation_id` UUID preservato nei retry;
 * - O04: rilevazione conflitto di revisione sugli acquisti prima di sovrascrivere;
 * - O05: blocco sicuro se la sessione è scaduta o appartiene a un altro utente;
 * - rimozione dalla coda solo dopo conferma del repository/server.
 */
export async function flushOfflineQueue(options: FlushQueueOptions): Promise<FlushQueueResult> {
  const { userId, activeSessionUserId, isOnline, repository, checkPurchaseRevision } = options;
  const pending = await listPendingMutations(userId);

  if (pending.length === 0) {
    return {
      synced: 0,
      conflicts: (await listSyncConflicts(userId)).length,
      remaining: 0,
      pausedForAuth: false,
      pausedOffline: false,
      errors: [],
    };
  }

  if (!isOnline) {
    return {
      synced: 0,
      conflicts: (await listSyncConflicts(userId)).length,
      remaining: pending.length,
      pausedForAuth: false,
      pausedOffline: true,
      errors: [],
    };
  }

  // O05: se sessione scaduta o utente diverso, NON inviare e NON perdere la coda
  if (!activeSessionUserId || activeSessionUserId !== userId) {
    for (const m of pending) {
      await enqueuePendingMutation({
        ...m,
        status: 'auth_required',
        last_error: 'Sessione scaduta o utente diverso: riaccedi con l’account corretto per sincronizzare.',
      });
    }
    return {
      synced: 0,
      conflicts: (await listSyncConflicts(userId)).length,
      remaining: pending.length,
      pausedForAuth: true,
      pausedOffline: false,
      errors: ['Sessione non corrispondente: coda messa in pausa in sicurezza.'],
    };
  }

  let synced = 0;
  let conflictsCreated = 0;
  const errors: string[] = [];

  for (const m of pending) {
    // Non ritentare automaticamente una mutazione già bloccata su conflitto in attesa di scelta utente
    if (m.status === 'conflict') continue;

    await enqueuePendingMutation({ ...m, status: 'syncing', attempts: m.attempts + 1 });

    try {
      const mType = m.mutation_type as OfflineMutationType;
      if (mType === 'log_meal') {
        await repository.logMeal(userId, m.mutation_id, m.payload.input as LogMealInput);
      } else if (mType === 'add_water') {
        await repository.recordWaterEvent(
          userId,
          m.mutation_id,
          String(m.payload.dateIso),
          Number(m.payload.amountMl),
          (m.payload.reversesEventId as string | null) ?? null,
        );
      } else if (mType === 'log_body_measurement') {
        await repository.logBodyMeasurement(
          userId,
          m.mutation_id,
          m.payload.input as LogBodyMeasurementInput,
        );
      } else if (mType === 'start_workout_session') {
        await repository.startWorkoutSession(
          userId,
          m.mutation_id,
          m.payload.input as StartWorkoutSessionInput,
        );
      } else if (mType === 'update_workout_set') {
        await repository.updateWorkoutSet(
          userId,
          String(m.payload.setId),
          m.payload.patch as UpdateWorkoutSetPatch,
        );
      } else if (mType === 'update_workout_session') {
        await repository.updateWorkoutSession(
          userId,
          String(m.payload.sessionId),
          m.payload.patch as UpdateWorkoutSessionPatch,
        );
      } else if (mType === 'upsert_day_activity') {
        await repository.upsertDayActivity(
          userId,
          m.payload.input as UpsertDayActivityInput,
        );
      } else if (mType === 'record_purchase') {
        await repository.recordPurchase(
          userId,
          m.mutation_id,
          m.payload.input as RecordPurchaseInput,
        );
      } else if (mType === 'update_purchase') {
        const purchaseId = String(m.payload.purchaseId);
        // O04: controllo revisione prima di sovrascrivere acquisti/denaro
        if (checkPurchaseRevision && m.expected_revision !== null && m.expected_revision !== undefined) {
          const revCheck = await checkPurchaseRevision(purchaseId, m.expected_revision);
          if (revCheck.conflict) {
            const conflict = buildPurchaseConflict(userId, m, revCheck.server_purchase ?? null);
            await putSyncConflict(userId, conflict);
            await enqueuePendingMutation({
              ...m,
              status: 'conflict',
              last_error: 'Conflitto rilevato: acquisto modificato su un altro dispositivo.',
            });
            conflictsCreated += 1;
            continue;
          }
        }
        await repository.updatePurchase(
          userId,
          purchaseId,
          m.payload.input as UpdatePurchaseInput,
        );
      }

      // Conferma ricevuta: solo ora rimuove la mutazione dalla coda (ARCHITETTURA §8)
      await removePendingMutation(userId, m.mutation_id);
      synced += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore sincronizzazione.';
      if (msg.toLowerCase().includes('jwt') || msg.toLowerCase().includes('autenticazione')) {
        await enqueuePendingMutation({
          ...m,
          status: 'auth_required',
          last_error: 'Sessione scaduta: riaccedi per completare la sincronizzazione.',
        });
        return {
          synced,
          conflicts: (await listSyncConflicts(userId)).length,
          remaining: (await listPendingMutations(userId)).length,
          pausedForAuth: true,
          pausedOffline: false,
          errors: [...errors, msg],
        };
      }
      await enqueuePendingMutation({
        ...m,
        status: isNetworkLikeError(err) ? 'queued' : 'failed',
        last_error: msg,
      });
      errors.push(msg);
      if (isNetworkLikeError(err)) {
        break;
      }
    }
  }

  return {
    synced,
    conflicts: (await listSyncConflicts(userId)).length,
    remaining: (await listPendingMutations(userId)).length,
    pausedForAuth: false,
    pausedOffline: false,
    errors,
  };
}

export type ConflictResolutionStrategy =
  | 'keep_local'
  | 'keep_server'
  | 'save_both_adjustment';

/**
 * Risolve esplicitamente un conflitto di sincronizzazione senza perdere mai denaro o dati (O04).
 */
export async function resolvePurchaseSyncConflict(options: {
  userId: string;
  conflict: SyncConflict;
  strategy: ConflictResolutionStrategy;
  repository: RitmoRepository;
}): Promise<void> {
  const { userId, conflict, strategy, repository } = options;

  if (strategy === 'keep_local') {
    const purchaseId = String(conflict.local_payload.purchaseId ?? conflict.entity_id);
    const input = conflict.local_payload.input as UpdatePurchaseInput;
    await repository.updatePurchase(userId, purchaseId, input);
  } else if (strategy === 'save_both_adjustment') {
    const serverSnap = conflict.server_snapshot as Partial<Purchase> | null;
    const localInput = conflict.local_payload.input as UpdatePurchaseInput;
    const serverTotal = Number(serverSnap?.total_eur ?? 0);
    const localTotal = Number(localInput.total_eur ?? serverTotal);
    const diffEur = Number((localTotal - serverTotal).toFixed(2));
    const dateIso = localInput.purchase_date ?? serverSnap?.purchase_date ?? new Date().toISOString().slice(0, 10);
    const storeName = localInput.store_name ?? serverSnap?.store_name_snapshot ?? 'Rettifica';

    await repository.recordPurchase(
      userId,
      generateUuid(),
      {
        purchase_date: dateIso,
        store_name: storeName,
        purchase_kind: 'adjustment',
        total_eur: diffEur,
        linked_purchase_id: conflict.entity_id || null,
        notes: `Rettifica da conflitto offline (locale ${formatEuro(localTotal)} vs server ${formatEuro(serverTotal)})`,
        items: [
          {
            food_id: null,
            food_name_snapshot: `Rettifica conflitto (${storeName})`,
            item_category: 'unattributed',
            quantity: 1,
            unit: 'pz',
            line_total_eur: diffEur,
            add_to_pantry: false,
          },
        ],
      },
    );
  }
  // In tutti e 3 i casi (incluso 'keep_server'), rimuove il conflitto e la mutazione bloccata
  await removePendingMutation(userId, conflict.mutation_id);
  await removeSyncConflict(userId, conflict.id);
}
