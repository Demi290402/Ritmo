import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  Comment,
  FriendRequest,
  Friendship,
  PendingMutation,
  Reaction,
  SharedItem,
  SharedRecipeItem,
  SharingPreferences,
  SocialProfile,
  SyncConflict,
  UserBlock,
  UserDataset,
} from '../domain/types';

export const GUEST_LOCAL_USER_ID = 'guest-local-device';

export interface LocalSocialHubState {
  socialProfiles: SocialProfile[];
  sharingPreferences: SharingPreferences[];
  friendRequests: FriendRequest[];
  friendships: Friendship[];
  blocks: UserBlock[];
  sharedItems: SharedItem[];
  sharedRecipeItems: SharedRecipeItem[];
  reactions: Reaction[];
  comments: Comment[];
}

interface RitmoLocalSocialHubDbSchema extends DBSchema {
  hub: {
    key: string;
    value: LocalSocialHubState;
  };
}

const SOCIAL_HUB_DB_NAME = 'ritmo_local_social_hub_v1';
let socialHubPromise: Promise<IDBPDatabase<RitmoLocalSocialHubDbSchema>> | null = null;

async function getSocialHubDb(): Promise<IDBPDatabase<RitmoLocalSocialHubDbSchema>> {
  if (!socialHubPromise) {
    socialHubPromise = openDB<RitmoLocalSocialHubDbSchema>(SOCIAL_HUB_DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('hub')) {
          db.createObjectStore('hub');
        }
      },
    });
  }
  return socialHubPromise;
}

export function createEmptySocialHubState(): LocalSocialHubState {
  return {
    socialProfiles: [],
    sharingPreferences: [],
    friendRequests: [],
    friendships: [],
    blocks: [],
    sharedItems: [],
    sharedRecipeItems: [],
    reactions: [],
    comments: [],
  };
}

export async function readLocalSocialHub(): Promise<LocalSocialHubState> {
  const db = await getSocialHubDb();
  const data = await db.get('hub', 'state');
  return data ?? createEmptySocialHubState();
}

export async function writeLocalSocialHub(state: LocalSocialHubState): Promise<void> {
  const db = await getSocialHubDb();
  await db.put('hub', state, 'state');
}

export async function clearLocalSocialHub(): Promise<void> {
  if (socialHubPromise) {
    try {
      const db = await socialHubPromise;
      db.close();
    } catch {
      // ignore
    }
    socialHubPromise = null;
  }
  await deleteDB(SOCIAL_HUB_DB_NAME);
}

export interface PrivateMediaEntry {
  storage_path: string;
  blob: Blob;
  mime_type: string;
  created_at: string;
}

interface RitmoUserDbSchema extends DBSchema {
  dataset: {
    key: string;
    value: UserDataset;
  };
  pending_mutations: {
    key: string;
    value: PendingMutation;
  };
  applied_mutations: {
    key: string;
    value: {
      mutation_id: string;
      mutation_type: string;
      result: unknown;
      applied_at: string;
    };
  };
  private_media: {
    key: string;
    value: PrivateMediaEntry;
  };
  sync_conflicts: {
    key: string;
    value: SyncConflict;
  };
}

const DB_VERSION = 3;
const openHandles = new Map<string, Promise<IDBPDatabase<RitmoUserDbSchema>>>();

export function getUserDbName(userId: string): string {
  // Isolamento stretto per utente in IndexedDB (P07)
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `ritmo_user_${safeId}`;
}

async function getUserDb(userId: string): Promise<IDBPDatabase<RitmoUserDbSchema>> {
  const dbName = getUserDbName(userId);
  let promise = openHandles.get(dbName);
  if (!promise) {
    promise = openDB<RitmoUserDbSchema>(dbName, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('dataset')) {
          db.createObjectStore('dataset');
        }
        if (!db.objectStoreNames.contains('pending_mutations')) {
          db.createObjectStore('pending_mutations', { keyPath: 'mutation_id' });
        }
        if (!db.objectStoreNames.contains('applied_mutations')) {
          db.createObjectStore('applied_mutations', { keyPath: 'mutation_id' });
        }
        if (!db.objectStoreNames.contains('private_media')) {
          db.createObjectStore('private_media', { keyPath: 'storage_path' });
        }
        if (!db.objectStoreNames.contains('sync_conflicts')) {
          db.createObjectStore('sync_conflicts', { keyPath: 'id' });
        }
      },
    });
    openHandles.set(dbName, promise);
  }
  return promise;
}

export async function readCachedDataset(userId: string): Promise<UserDataset | null> {
  const db = await getUserDb(userId);
  const data = await db.get('dataset', 'current');
  return data ?? null;
}

export async function writeCachedDataset(userId: string, dataset: UserDataset): Promise<void> {
  const db = await getUserDb(userId);
  await db.put('dataset', dataset, 'current');
}

export async function readAppliedMutation<T = unknown>(
  userId: string,
  mutationId: string,
): Promise<T | null> {
  const db = await getUserDb(userId);
  const record = await db.get('applied_mutations', mutationId);
  return record ? (record.result as T) : null;
}

export async function recordAppliedMutation(
  userId: string,
  mutationId: string,
  mutationType: string,
  result: unknown,
): Promise<void> {
  const db = await getUserDb(userId);
  await db.put('applied_mutations', {
    mutation_id: mutationId,
    mutation_type: mutationType,
    result,
    applied_at: new Date().toISOString(),
  });
}

export async function enqueuePendingMutation(mutation: PendingMutation): Promise<void> {
  const db = await getUserDb(mutation.user_id);
  await db.put('pending_mutations', mutation);
}

export async function listPendingMutations(userId: string): Promise<PendingMutation[]> {
  const db = await getUserDb(userId);
  const all = await db.getAll('pending_mutations');
  return all.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function removePendingMutation(userId: string, mutationId: string): Promise<void> {
  const db = await getUserDb(userId);
  await db.delete('pending_mutations', mutationId);
}

export async function getPendingMutationCount(userId: string): Promise<number> {
  const db = await getUserDb(userId);
  return db.count('pending_mutations');
}

export async function putSyncConflict(userId: string, conflict: SyncConflict): Promise<void> {
  const db = await getUserDb(userId);
  await db.put('sync_conflicts', conflict);
}

export async function listSyncConflicts(userId: string): Promise<SyncConflict[]> {
  const db = await getUserDb(userId);
  const all = await db.getAll('sync_conflicts');
  return all.sort((a, b) => b.detected_at.localeCompare(a.detected_at));
}

export async function removeSyncConflict(userId: string, conflictId: string): Promise<void> {
  const db = await getUserDb(userId);
  await db.delete('sync_conflicts', conflictId);
}

export async function putPrivateMediaBlob(
  userId: string,
  storagePath: string,
  blob: Blob,
  mimeType: string,
): Promise<void> {
  const db = await getUserDb(userId);
  await db.put('private_media', {
    storage_path: storagePath,
    blob,
    mime_type: mimeType,
    created_at: new Date().toISOString(),
  });
}

export async function getPrivateMediaBlob(
  userId: string,
  storagePath: string,
): Promise<{ blob: Blob; mime_type: string } | null> {
  const db = await getUserDb(userId);
  const rec = await db.get('private_media', storagePath);
  return rec ? { blob: rec.blob, mime_type: rec.mime_type } : null;
}

export async function listPrivateMediaEntries(userId: string): Promise<PrivateMediaEntry[]> {
  const db = await getUserDb(userId);
  return db.getAll('private_media');
}

export async function deletePrivateMediaBlob(userId: string, storagePath: string): Promise<void> {
  const db = await getUserDb(userId);
  await db.delete('private_media', storagePath);
}

/**
 * Verifica se l'archivio ospite locale contiene dati applicativi reali da proporre per l'unione al login.
 */
export async function countDatasetEntities(dataset: UserDataset | null): Promise<number> {
  if (!dataset) return 0;
  return (
    dataset.foods.length +
    dataset.recipes.length +
    dataset.plannedMeals.length +
    dataset.mealLogs.length +
    dataset.waterEvents.length +
    dataset.purchases.length +
    dataset.workoutTemplates.length +
    dataset.workoutSessions.length +
    dataset.cardioLogs.length +
    dataset.bodyMeasurements.length +
    dataset.dayActivities.length +
    dataset.targets.length
  );
}

export async function readGuestDatasetIfNonEmpty(): Promise<UserDataset | null> {
  const guestData = await readCachedDataset(GUEST_LOCAL_USER_ID);
  if (!guestData) return null;
  const total = await countDatasetEntities(guestData);
  return total > 0 ? guestData : null;
}

/**
 * Cancella completamente la cache IndexedDB privata di un utente (logout/cambio account P07).
 * Svuota immediatamente tutti gli object store (così nessun dato sopravvive anche se deleteDB è bloccato),
 * chiude l'handle e rimuove il database per utente con timeout di sicurezza anti-blocco browser.
 */
export async function clearUserLocalCache(userId: string): Promise<void> {
  const dbName = getUserDbName(userId);
  const existing = openHandles.get(dbName);
  if (existing) {
    try {
      const db = await existing;
      try {
        const stores = Array.from(db.objectStoreNames);
        if (stores.length > 0) {
          const tx = db.transaction(stores, 'readwrite');
          for (const storeName of stores) {
            tx.objectStore(storeName).clear();
          }
          await tx.done;
        }
      } catch {
        // ignora errori di clear se il DB è già in chiusura
      }
      db.close();
    } catch {
      // ignora errori di chiusura
    }
    openHandles.delete(dbName);
  }
  await Promise.race([
    deleteDB(dbName, {
      blocked() {
        // Evita attesa infinita se un altro tab/handle sta ancora chiudendo
      },
    }).catch(() => undefined),
    new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    }),
  ]);
}

export function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
