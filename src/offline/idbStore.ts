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
  UserBlock,
  UserDataset,
} from '../domain/types';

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
    value: {
      storage_path: string;
      blob: Blob;
      mime_type: string;
      created_at: string;
    };
  };
}

const DB_VERSION = 2;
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

export async function deletePrivateMediaBlob(userId: string, storagePath: string): Promise<void> {
  const db = await getUserDb(userId);
  await db.delete('private_media', storagePath);
}

/**
 * Cancella completamente la cache IndexedDB privata di un utente (logout/cambio account P07).
 * La semplice rimozione del token Auth non basta: chiude l'handle e rimuove il database per utente.
 */
export async function clearUserLocalCache(userId: string): Promise<void> {
  const dbName = getUserDbName(userId);
  const existing = openHandles.get(dbName);
  if (existing) {
    try {
      const db = await existing;
      db.close();
    } catch {
      // ignora errori di chiusura
    }
    openHandles.delete(dbName);
  }
  await deleteDB(dbName);
}

export function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback RFC4122 v4 deterministico via getRandomValues
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
